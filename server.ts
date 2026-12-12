import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { type FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const GEMINI_MODEL = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();
const GEMINI_REQUEST_TIMEOUT_MS = 35_000;
const GEMINI_HEALTH_TIMEOUT_MS = 12_000;
const BOOTSTRAPPED_ADMIN_EMAIL = 'bonifaciorosalesgean@gmail.com';
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`TIMEOUT: ${label} excedió ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function safeParseAiJson<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw new Error('INVALID_JSON: Gemini devolvió una respuesta vacía.');
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch (err) {
    throw new Error(
      `INVALID_JSON: Gemini devolvió JSON inválido (${err instanceof Error ? err.message : 'parse error'}).`
    );
  }
}

interface ClassifiedGeminiError {
  status: number;
  errorCode: string;
  userMessage: string;
  summary: string;
}

function classifyGeminiError(err: unknown, context: 'photo' | 'donation' | 'assistant' | 'health'): ClassifiedGeminiError {
  const raw = err instanceof Error ? err.message : String(err || 'Error desconocido al contactar Gemini.');
  const upper = raw.toUpperCase();
  const summary = raw.replace(/\s+/g, ' ').trim().slice(0, 280);

  if (upper.includes('TIMEOUT')) {
    return {
      status: 504,
      errorCode: 'GEMINI_TIMEOUT',
      userMessage:
        context === 'photo'
          ? 'El análisis con IA tardó demasiado en responder. Puedes reintentar o completar el formulario manual.'
          : 'La consulta a Gemini tardó demasiado en responder. Intenta nuevamente en unos segundos.',
      summary,
    };
  }
  if (
    upper.includes('NOT_FOUND') ||
    upper.includes('404') ||
    upper.includes('IS NOT FOUND FOR API VERSION') ||
    upper.includes('MODEL NOT FOUND')
  ) {
    return {
      status: 502,
      errorCode: 'MODEL_NOT_FOUND',
      userMessage: `El modelo de IA configurado (${GEMINI_MODEL}) no está disponible en la API de Gemini. Ajusta GEMINI_MODEL en el servidor.`,
      summary,
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429') || upper.includes('QUOTA')) {
    return {
      status: 429,
      errorCode: 'QUOTA_EXHAUSTED',
      userMessage:
        context === 'photo'
          ? 'Se alcanzó el límite temporal de cuota de Gemini. Usa el formulario manual mientras tanto.'
          : 'Se alcanzó el límite temporal de consultas de Gemini. Intenta nuevamente en unos instantes.',
      summary,
    };
  }
  if (
    upper.includes('GEMINI_API_KEY') ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('UNAUTHENTICATED') ||
    upper.includes('401') ||
    upper.includes('403')
  ) {
    return {
      status: 502,
      errorCode: 'API_KEY_ERROR',
      userMessage:
        'La clave GEMINI_API_KEY no está configurada, es inválida o no tiene permisos en el servidor.',
      summary,
    };
  }
  if (upper.includes('INVALID_JSON')) {
    return {
      status: 502,
      errorCode: 'INVALID_AI_RESPONSE',
      userMessage:
        context === 'photo'
          ? 'Gemini devolvió un formato inesperado al analizar la foto. Puedes reintentar o usar el formulario manual.'
          : 'Gemini devolvió una respuesta incompleta. Intenta nuevamente.',
      summary,
    };
  }
  return {
    status: 502,
    errorCode: 'GEMINI_ERROR',
    userMessage:
      context === 'photo'
        ? 'No pudimos analizar la foto con Gemini en este momento. Puedes usar el formulario manual.'
        : 'No pudimos completar la consulta con Gemini en este momento.',
    summary,
  };
}

async function writeAiLogOnServer(
  authUser: VerifiedAuthUser,
  params: {
    prefix: string;
    businessId: string;
    endpoint: '/api/ia/analizar-foto' | '/api/ia/explicar-donacion' | '/api/ia/asistente';
    estado: 'SUCCESS' | 'ERROR' | 'FALLBACK_MANUAL';
    tieneAudio: boolean;
    itemsDetectados: number;
    pesoTotalKg: number;
    latencyMs: number;
    errorMensaje?: string;
  }
): Promise<string | null> {
  const logId = `${params.prefix}_${crypto.randomBytes(6).toString('hex')}`;
  const safeBusinessId = isValidDocId(params.businessId) ? params.businessId : authUser.uid;
  const safeLatency = Math.max(0, Math.min(120000, Math.round(params.latencyMs)));
  const safeItems = Math.max(0, Math.min(20, Math.round(params.itemsDetectados)));
  const safePeso = Number(Math.max(0, Math.min(10000, Number(params.pesoTotalKg) || 0)).toFixed(2));
  const safeErr = (params.errorMensaje ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);

  try {
    await fsCommitWrites(
      [
        {
          currentDocument: { exists: false },
          update: {
            name: fsDocName('ai_logs', logId),
            fields: encodeFsFields({
              uid: authUser.uid,
              business_id: safeBusinessId,
              endpoint: params.endpoint,
              modelo: GEMINI_MODEL.slice(0, 60),
              estado: params.estado,
              tiene_audio: Boolean(params.tieneAudio),
              items_detectados: safeItems,
              peso_total_estimado_kg: safePeso,
              latencia_ms: safeLatency,
              publicaciones_creadas: 0,
              error_mensaje: safeErr,
            }),
          },
          updateTransforms: [{ fieldPath: 'creado_en', setToServerValue: 'REQUEST_TIME' }],
        },
      ],
      authUser.token
    );
    return logId;
  } catch (logErr) {
    console.error(`[ai_logs] Failed to persist log (${params.endpoint}, ${params.estado}):`, logErr);
    return null;
  }
}

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/x-m4a',
  'audio/m4a',
]);

const ALLOWED_CATEGORIES = new Set(['panaderia', 'frutas', 'comidas', 'lacteos']);
const CATEGORY_LABELS: Record<string, string> = {
  panaderia: 'Panadería',
  frutas: 'Frutas y Verduras',
  comidas: 'Comida Preparada',
  lacteos: 'Lácteos',
};
const ALLOWED_UNITS = new Set(['unidades', 'packs', 'kg', 'porciones', 'canastas', 'cajas']);

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): { projectId: string; databaseId: string } {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw) as FirebaseAppletConfig;
  if (!parsed.projectId) {
    throw new Error('Missing projectId in firebase-applet-config.json');
  }
  return {
    projectId: parsed.projectId,
    databaseId: parsed.firestoreDatabaseId || '(default)',
  };
}

const { projectId: FIREBASE_PROJECT_ID, databaseId: FIRESTORE_DATABASE_ID } = loadFirebaseConfig();
const FIRESTORE_DB_PATH = `projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}`;
const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/${FIRESTORE_DB_PATH}`;

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`No se pudieron obtener certificados de Firebase Auth (HTTP ${res.status}).`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedCerts = (await res.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + maxAgeSec * 1000;
  return cachedCerts;
}

interface VerifiedAuthUser {
  uid: string;
  email: string;
  token: string;
}

type GrantedRole = 'ciudadano' | 'empresa' | 'organizacion';

interface VerifiedUserAccess {
  uid: string;
  email: string;
  exists: boolean;
  estado: 'ACTIVO' | 'REVOCADO';
  roles: GrantedRole[];
  hasLegacyRolOnly: boolean;
  isAdmin: boolean;
  rawUserDoc: Record<string, unknown> | null;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  const buf = Buffer.from(segment, 'base64url');
  return JSON.parse(buf.toString('utf8')) as Record<string, unknown>;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedAuthUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Token de autenticación con formato inválido.');
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = decodeBase64UrlJson(headerSeg);
  const payload = decodeBase64UrlJson(payloadSeg);

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Cabecera de token inválida.');
  }

  let certs = await getFirebasePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getFirebasePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Certificado de firma de Firebase no reconocido.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerSeg}.${payloadSeg}`);
  verifier.end();

  const signatureValid = verifier.verify(certPem, Buffer.from(sigSeg, 'base64url'));
  if (!signatureValid) {
    throw new Error('Firma del token de Firebase inválida.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;

  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Audiencia del token no corresponde a este proyecto.');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Emisor del token inválido.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length < 1 || payload.sub.length > 128) {
    throw new Error('Identificador de usuario inválido en el token.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Marca de tiempo del token inválida.');
  }
  if (payload.email_verified !== true) {
    throw new Error('Tu cuenta debe tener el correo verificado para realizar esta acción.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    token: idToken,
  };
}

async function extractVerifiedAuth(req: Request): Promise<VerifiedAuthUser> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new Error('AUTH_REQUIRED');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new Error('AUTH_REQUIRED');
  }
  return verifyFirebaseIdToken(token);
}

// --- Firestore REST API v1 Helpers (authenticated with verified caller ID token; zero Admin SDK IAM) ---
type FirestoreRestValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreRestValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreRestValue> } };

function decodeFsValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue.values)
      ? val.arrayValue.values.map((v) => decodeFsValue(v))
      : [];
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    const fields = val.mapValue.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFsValue(v);
    }
    return out;
  }
  return null;
}

function encodeFsValue(value: unknown): FirestoreRestValue {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((item) => encodeFsValue(item)) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, FirestoreRestValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function encodeFsFields(obj: Record<string, unknown>): Record<string, FirestoreRestValue> {
  const fields: Record<string, FirestoreRestValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFsValue(v);
    }
  }
  return fields;
}

function fsDocName(collectionPath: string, docId: string): string {
  return `${FIRESTORE_DB_PATH}/documents/${collectionPath}/${docId}`;
}

async function fsGetDoc(
  collectionPath: string,
  docId: string,
  idToken: string
): Promise<Record<string, unknown> | null> {
  const safeDocId = encodeURIComponent(docId);
  const url = `${FIRESTORE_BASE_URL}/documents/${collectionPath}/${safeDocId}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (res.status === 404) {
    return null;
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Firestore GET ${collectionPath}/${docId} failed (${res.status}): ${text.slice(0, 240)}`);
  }

  const json = (await res.json()) as { fields?: Record<string, FirestoreRestValue> };
  const decoded: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(json.fields || {})) {
    decoded[k] = decodeFsValue(v);
  }
  return decoded;
}

interface FsCommitWrite {
  update?: {
    name: string;
    fields: Record<string, FirestoreRestValue>;
  };
  updateMask?: {
    fieldPaths: string[];
  };
  updateTransforms?: Array<{
    fieldPath: string;
    setToServerValue: 'REQUEST_TIME';
  }>;
  currentDocument?: {
    exists: boolean;
  };
}

async function fsCommitWrites(writes: FsCommitWrite[], idToken: string): Promise<void> {
  const url = `${FIRESTORE_BASE_URL}/documents:commit`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let parsedMsg = text;
    try {
      const json = JSON.parse(text) as { error?: { message?: string; status?: string } };
      parsedMsg = json.error?.message || text;
    } catch {
      // keep raw text
    }
    throw new Error(parsedMsg || `Firestore commit failed (${res.status})`);
  }
}

interface FsQueryDoc {
  id: string;
  data: Record<string, unknown>;
}

async function fsRunQuery(
  collectionId: string,
  fieldFilter: { field: string; op: 'EQUAL' | 'IN'; value: unknown },
  pageLimit: number,
  idToken: string
): Promise<FsQueryDoc[]> {
  const url = `${FIRESTORE_BASE_URL}/documents:runQuery`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath: fieldFilter.field },
            op: fieldFilter.op,
            value: encodeFsValue(fieldFilter.value),
          },
        },
        limit: pageLimit,
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Firestore runQuery ${collectionId} failed (${res.status}): ${text.slice(0, 240)}`);
  }

  const rows = (await res.json()) as Array<{
    document?: { name?: string; fields?: Record<string, FirestoreRestValue> };
  }>;
  const docs: FsQueryDoc[] = [];
  for (const row of rows) {
    if (!row.document?.name) continue;
    const segments = row.document.name.split('/');
    const id = segments[segments.length - 1] || '';
    const decoded: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row.document.fields || {})) {
      decoded[k] = decodeFsValue(v);
    }
    docs.push({ id, data: decoded });
  }
  return docs;
}

type ServerNotificationRole = 'ciudadano' | 'empresa' | 'organizacion' | 'admin';
type ServerNotificationType =
  | 'NUEVA_DONACION_CERCANA'
  | 'RESERVA_CONFIRMADA'
  | 'RECORDATORIO_RECOGIDA'
  | 'DONACION_CANCELADA_O_VENCIDA'
  | 'NUEVA_RESERVA_VENTA'
  | 'NUEVA_RESERVA_DONACION'
  | 'RECOGIDA_CONFIRMADA'
  | 'STOCK_AGOTADO'
  | 'PUBLICACION_POR_VENCER_O_VENCIDA'
  | 'PUBLICACION_ACTUALIZADA_O_CANCELADA'
  | 'RESERVA_CANCELADA'
  | 'ROL_CONCEDIDO'
  | 'NUEVA_SOLICITUD_ROL';

interface NotificationWriteInput {
  destino_uid: string;
  rol_destino: ServerNotificationRole;
  tipo: ServerNotificationType;
  titulo: string;
  mensaje: string;
  publication_id?: string;
  reservation_id?: string;
  explicacion_ia?: string | null;
  raciones_estimadas?: number | null;
  distancia_km?: number | null;
}

function buildNotificationCommitWrite(input: NotificationWriteInput): FsCommitWrite {
  const notifId = `ntf_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
  const fieldsObj: Record<string, unknown> = {
    id: notifId,
    destino_uid: input.destino_uid,
    rol_destino: input.rol_destino,
    tipo: input.tipo,
    titulo: input.titulo.trim().slice(0, 140) || 'Notificación Yapamas',
    mensaje: input.mensaje.trim().slice(0, 500) || 'Tienes una actualización en Yapamas.',
    publication_id: input.publication_id ? String(input.publication_id).trim().slice(0, 128) : '',
    reservation_id: input.reservation_id ? String(input.reservation_id).trim().slice(0, 128) : '',
    leida: false,
  };

  if (typeof input.explicacion_ia === 'string' && input.explicacion_ia.trim().length > 0) {
    fieldsObj.explicacion_ia = input.explicacion_ia.trim().slice(0, 600);
  }
  if (typeof input.raciones_estimadas === 'number' && Number.isFinite(input.raciones_estimadas)) {
    fieldsObj.raciones_estimadas = Math.max(0, Math.min(50000, Math.round(input.raciones_estimadas)));
  }
  if (typeof input.distancia_km === 'number' && Number.isFinite(input.distancia_km)) {
    fieldsObj.distancia_km = Math.max(0, Math.min(500, Number(input.distancia_km.toFixed(1))));
  }

  return {
    currentDocument: { exists: false },
    update: {
      name: fsDocName('notifications', notifId),
      fields: encodeFsFields(fieldsObj),
    },
    updateTransforms: [{ fieldPath: 'creada_en', setToServerValue: 'REQUEST_TIME' }],
  };
}

function serverHaversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(1));
}

function normalizeSimpleText(val: unknown): string {
  return String(val ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

async function dispatchRoleGrantedNotifications(
  authUser: VerifiedAuthUser,
  grantedRole: 'empresa' | 'organizacion',
  entityName: string,
  district: string,
  extraDetail: string
): Promise<{ notifiedCount: number; warning?: string }> {
  try {
    const writes: FsCommitWrite[] = [
      buildNotificationCommitWrite({
        destino_uid: authUser.uid,
        rol_destino: 'ciudadano',
        tipo: 'ROL_CONCEDIDO',
        titulo:
          grantedRole === 'empresa'
            ? 'Rol Empresa activado en tu cuenta'
            : 'Rol Olla Común activado en tu cuenta',
        mensaje:
          grantedRole === 'empresa'
            ? `Tu establecimiento "${entityName}" (${district}) quedó activo. Ya puedes cambiar a la vista Empresa desde tu menú para publicar excedentes.`
            : `Tu olla común "${entityName}" (${district}) fue verificada con el padrón MIDIS. Ya puedes cambiar a la vista Olla común para reservar donaciones.`,
      }),
    ];

    let adminRecipients: Array<{ id: string; data: Record<string, unknown> }> = [];
    try {
      adminRecipients = await fsRunQuery(
        'admin_recipients',
        { field: 'activo', op: 'EQUAL', value: true },
        20,
        authUser.token
      );
    } catch (adminQueryErr) {
      console.error('[notifications] Failed reading admin_recipients:', adminQueryErr);
    }

    for (const adminDoc of adminRecipients) {
      const adminUid = typeof adminDoc.data.uid === 'string' ? adminDoc.data.uid : adminDoc.id;
      if (!isValidDocId(adminUid)) continue;
      writes.push(
        buildNotificationCommitWrite({
          destino_uid: adminUid,
          rol_destino: 'admin',
          tipo: 'NUEVA_SOLICITUD_ROL',
          titulo:
            grantedRole === 'empresa'
              ? `Nueva empresa registrada: ${entityName}`
              : `Nueva olla común vinculada: ${entityName}`,
          mensaje: `${authUser.email || authUser.uid} activó el rol ${grantedRole} en ${district} (${extraDetail}). Puedes revisar o revocar el acceso en Supervisión.`,
        })
      );
    }

    await fsCommitWrites(writes, authUser.token);
    return { notifiedCount: writes.length };
  } catch (notifErr) {
    const msg = notifErr instanceof Error ? notifErr.message : String(notifErr);
    console.error('[notifications] dispatchRoleGrantedNotifications failed:', msg);
    return {
      notifiedCount: 0,
      warning: `El rol se activó correctamente, pero no se pudo registrar la notificación en Firestore: ${msg}`,
    };
  }
}

const DONATION_PRIORITY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    recomendaciones: {
      type: Type.ARRAY,
      description: 'Lista de explicaciones breves y raciones estimadas para cada olla común priorizada.',
      items: {
        type: Type.OBJECT,
        properties: {
          org_uid: {
            type: Type.STRING,
            description: 'Identificador exacto de la olla común tal como fue proporcionado.',
          },
          explicacion_ia: {
            type: Type.STRING,
            description:
              'Explicación clara en español de Perú (1-2 frases, máx 240 caracteres) sobre por qué esta donación se prioriza para esta olla común considerando distancia, distrito, beneficiarios y horario de recogida.',
          },
          raciones_estimadas: {
            type: Type.INTEGER,
            description: 'Número entero realista de raciones alimentarias estimadas para este lote (aprox. 280-350g por ración).',
          },
        },
        required: ['org_uid', 'explicacion_ia', 'raciones_estimadas'],
      },
    },
  },
  required: ['recomendaciones'],
};

const EXPLICAR_DONACION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    explicacion: {
      type: Type.STRING,
      description:
        'Explicación clara, concreta y verificable en español de Perú (1-2 frases, máx 300 caracteres) basada únicamente en los factores deterministas entregados (distancia, distrito, beneficiarios, ventana de recogida y si la ubicación es aproximada).',
    },
    raciones_referenciales: {
      type: Type.INTEGER,
      description:
        'Cantidad entera estimada de raciones alimentarias referenciales que rinde el lote según su peso total en kg y tipo de alimento (~250-350g por ración).',
    },
    supuesto_racion: {
      type: Type.STRING,
      description:
        'Supuesto breve y transparente de la estimación de raciones (ej. "Referencia: ~300 g por ración de panadería/alimento listo").',
    },
    recomendacion_recogida: {
      type: Type.STRING,
      description:
        'Recomendación práctica breve (máx 180 caracteres) para coordinar la recogida y conservación del excedente.',
    },
  },
  required: ['explicacion', 'raciones_referenciales', 'supuesto_racion', 'recomendacion_recogida'],
};

interface RankedDonationOrganization {
  org_uid: string;
  nombre: string;
  distrito: string;
  beneficiarios_padron: number;
  lat: number;
  lng: number;
  ubicacion_aproximada: boolean;
  distance_km: number;
  same_district: boolean;
  puntaje_proximidad: number;
  puntaje_distrito: number;
  puntaje_beneficiarios: number;
  puntaje_urgencia: number;
  priority_score: number;
  cobertura_beneficiarios_pct: number;
  raciones_deterministas: number;
}

/**
 * Deterministic urgency score (0..10 pts) based on Peru local time (America/Lima, UTC-5)
 * relative to the publication's pickup deadline (`recogida_hasta` HH:MM).
 */
function computeLimaUrgencyScore(recogidaHasta: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(recogidaHasta.trim());
  if (!match) return 5;
  const endMins = Number(match[1]) * 60 + Number(match[2]);
  const nowUtcMs = Date.now();
  const limaDate = new Date(nowUtcMs - 5 * 60 * 60 * 1000);
  const limaMins = limaDate.getUTCHours() * 60 + limaDate.getUTCMinutes();
  const diffMins = endMins - limaMins;
  if (diffMins <= 60) return 10;
  if (diffMins <= 120) return 8;
  if (diffMins <= 240) return 6;
  if (diffMins <= 420) return 4;
  return 2;
}

/**
 * 100% deterministic donation prioritization scorer (never uses Gemini for distance or order):
 * - Proximity (Haversine): 0..55 pts
 * - Same district match:   0..20 pts
 * - Beneficiaries need:    0..15 pts
 * - Pickup urgency:        0..10 pts
 */
function scoreOrganizationForDonation(params: {
  pubLat: number;
  pubLng: number;
  pubDistrictNorm: string;
  recogidaHasta: string;
  pesoTotalKg: number;
  orgUid: string;
  orgData: Record<string, unknown>;
}): RankedDonationOrganization {
  const d = params.orgData;
  const orgLat = Number(d.lat ?? -12.1118);
  const orgLng = Number(d.lng ?? -77.0125);
  const orgDist = String(d.distrito || 'Lima');
  const beneficiaries = Math.max(1, Math.round(Number(d.beneficiarios_padron ?? 40)));
  const ubicacionAproximada = Boolean(d.ubicacion_aproximada ?? false);
  const distanceKm = Math.max(0.1, serverHaversineKm(params.pubLat, params.pubLng, orgLat, orgLng));
  const sameDistrict = normalizeSimpleText(orgDist) === params.pubDistrictNorm;

  const puntajeProximidad = Number(Math.max(0, Math.min(55, 55 - distanceKm * 6.5)).toFixed(2));
  const puntajeDistrito = sameDistrict ? 20 : 0;
  const puntajeBeneficiarios = Number(Math.min(15, (beneficiaries / 200) * 15).toFixed(2));
  const puntajeUrgencia = computeLimaUrgencyScore(params.recogidaHasta);
  const priorityScore = Number(
    (puntajeProximidad + puntajeDistrito + puntajeBeneficiarios + puntajeUrgencia).toFixed(2)
  );
  const racionesDeterministas = Math.max(1, Math.round((params.pesoTotalKg * 1000) / 300));
  const coberturaPct = Math.min(100, Math.round((racionesDeterministas / beneficiaries) * 100));

  return {
    org_uid: params.orgUid,
    nombre: String(d.nombre || 'Olla Común'),
    distrito: orgDist,
    beneficiarios_padron: beneficiaries,
    lat: orgLat,
    lng: orgLng,
    ubicacion_aproximada: ubicacionAproximada,
    distance_km: distanceKm,
    same_district: sameDistrict,
    puntaje_proximidad: puntajeProximidad,
    puntaje_distrito: puntajeDistrito,
    puntaje_beneficiarios: puntajeBeneficiarios,
    puntaje_urgencia: puntajeUrgencia,
    priority_score: priorityScore,
    cobertura_beneficiarios_pct: coberturaPct,
    raciones_deterministas: racionesDeterministas,
  };
}

function sortRankedOrganizationsDeterministically(
  items: RankedDonationOrganization[]
): RankedDonationOrganization[] {
  return [...items].sort((a, b) => {
    if (b.priority_score !== a.priority_score) return b.priority_score - a.priority_score;
    if (a.distance_km !== b.distance_km) return a.distance_km - b.distance_km;
    if (b.beneficiarios_padron !== a.beneficiarios_padron) {
      return b.beneficiarios_padron - a.beneficiarios_padron;
    }
    return a.org_uid.localeCompare(b.org_uid);
  });
}

function normalizeServerRoles(rawUserDoc: Record<string, unknown> | null): {
  roles: GrantedRole[];
  hasLegacyRolOnly: boolean;
} {
  if (!rawUserDoc) {
    return { roles: [], hasLegacyRolOnly: false };
  }

  if (Array.isArray(rawUserDoc.roles)) {
    const clean: GrantedRole[] = [];
    if (rawUserDoc.roles.includes('ciudadano')) {
      clean.push('ciudadano');
    }
    if (rawUserDoc.roles.includes('empresa')) {
      clean.push('empresa');
    } else if (rawUserDoc.roles.includes('organizacion')) {
      clean.push('organizacion');
    }
    return { roles: clean, hasLegacyRolOnly: false };
  }

  // Legacy doc before migration: do NOT grant extra privileges beyond ciudadano automatically
  // unless migrated via Admin migration script.
  return { roles: ['ciudadano'], hasLegacyRolOnly: true };
}

async function loadVerifiedUserAccess(authUser: VerifiedAuthUser): Promise<VerifiedUserAccess> {
  const [userDoc, adminDoc] = await Promise.all([
    fsGetDoc('users', authUser.uid, authUser.token).catch(() => null),
    fsGetDoc('admins', authUser.uid, authUser.token).catch(() => null),
  ]);

  const isBootstrappedAdmin =
    authUser.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
  const isAdmin = Boolean(adminDoc) || isBootstrappedAdmin;

  const { roles, hasLegacyRolOnly } = normalizeServerRoles(userDoc);
  const estado: 'ACTIVO' | 'REVOCADO' =
    userDoc && userDoc.estado === 'REVOCADO' ? 'REVOCADO' : 'ACTIVO';

  return {
    uid: authUser.uid,
    email: authUser.email,
    exists: Boolean(userDoc),
    estado,
    roles,
    hasLegacyRolOnly,
    isAdmin,
    rawUserDoc: userDoc,
  };
}

function isValidDocId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

function normalizeMidisCodeServer(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

function normalizeUbigeoServer(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length >= 6) return digits.slice(0, 6);
  return digits.padStart(6, '0');
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || process.env.API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY no está configurada en el servidor. Configúrala en Settings > Secrets o .env.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function stripDataUrlPrefix(value: string): string {
  const idx = value.indexOf(',');
  if (value.startsWith('data:') && idx !== -1) {
    return value.slice(idx + 1).trim();
  }
  return value.trim();
}

function normalizeMimeType(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.split(';')[0].trim().toLowerCase();
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeTimeHHMM(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const match = raw.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return fallback;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

interface RawGeminiItem {
  producto?: unknown;
  categoria?: unknown;
  cantidad_estimada?: unknown;
  unidad?: unknown;
  peso_unitario_g?: unknown;
  peso_total_estimado_kg?: unknown;
  precio_original_ref?: unknown;
  precio_recuperativo_sugerido?: unknown;
  descuento_sugerido_pct?: unknown;
  modalidad_sugerida?: unknown;
  recogida_desde?: unknown;
  recogida_hasta?: unknown;
  fecha_vencimiento?: unknown;
  confianza?: unknown;
  requiere_revision?: unknown;
  observaciones?: unknown;
}

interface SanitizedDraftItem {
  item_id: string;
  producto: string;
  categoria: 'panaderia' | 'frutas' | 'comidas' | 'lacteos';
  categoriaLabel: string;
  cantidad_estimada: number;
  unidad: string;
  peso_unitario_g: number;
  peso_total_estimado_kg: number;
  fecha_vencimiento: string | null;
  confianza: number;
  precio_original_ref: number;
  precio_recuperativo_sugerido: number;
  precio_min_sugerido: number;
  precio_max_sugerido: number;
  descuento_sugerido_pct: number;
  modalidad: 'VENTA' | 'DONACION';
  recogida_desde: string;
  recogida_hasta: string;
  requiere_revision: boolean;
  observaciones: string;
}

function sanitizeDetectedItems(rawItems: RawGeminiItem[]): SanitizedDraftItem[] {
  const limited = rawItems.slice(0, 8);
  const sanitized: SanitizedDraftItem[] = [];

  for (let i = 0; i < limited.length; i += 1) {
    const raw = limited[i];
    const producto =
      typeof raw.producto === 'string' && raw.producto.trim().length > 0
        ? raw.producto.trim().slice(0, 140)
        : '';
    if (!producto) continue;

    const rawCat = typeof raw.categoria === 'string' ? raw.categoria.trim().toLowerCase() : '';
    const categoria = (
      ALLOWED_CATEGORIES.has(rawCat) ? rawCat : 'panaderia'
    ) as SanitizedDraftItem['categoria'];

    const rawUnit = typeof raw.unidad === 'string' ? raw.unidad.trim().toLowerCase() : '';
    const unidad = ALLOWED_UNITS.has(rawUnit) ? rawUnit : 'unidades';

    const cantidad = Math.round(clampNumber(raw.cantidad_estimada, 1, 5000, 1));
    const pesoUnitarioG = Math.round(clampNumber(raw.peso_unitario_g, 10, 50000, 350));
    const pesoTotalKg = Number(((cantidad * pesoUnitarioG) / 1000).toFixed(2));

    // Strictly bound suggested recuperative price between 30% and 70% discount off original price
    const precioOriginalRef = roundMoney(clampNumber(raw.precio_original_ref, 1, 5000, 15));
    const precioMinSugerido = roundMoney(Math.max(0.5, precioOriginalRef * 0.3));
    const precioMaxSugerido = roundMoney(Math.max(precioMinSugerido, precioOriginalRef * 0.7));
    const defaultMid = roundMoney(precioOriginalRef * 0.5);

    const rawRec = Number(raw.precio_recuperativo_sugerido);
    const boundedRec = Number.isFinite(rawRec)
      ? roundMoney(Math.min(precioMaxSugerido, Math.max(precioMinSugerido, rawRec)))
      : defaultMid;

    const descuentoPct = Math.max(
      30,
      Math.min(70, Math.round(((precioOriginalRef - boundedRec) / precioOriginalRef) * 100))
    );

    const modalidad: 'VENTA' | 'DONACION' =
      raw.modalidad_sugerida === 'DONACION' ? 'DONACION' : 'VENTA';

    const confianza = Number(clampNumber(raw.confianza, 0.1, 0.99, 0.72).toFixed(2));
    const requiereRevision = Boolean(raw.requiere_revision) || confianza < 0.75;

    const fechaVenc =
      typeof raw.fecha_vencimiento === 'string' && raw.fecha_vencimiento.trim().length > 0
        ? raw.fecha_vencimiento.trim().slice(0, 40)
        : null;

    const observaciones =
      typeof raw.observaciones === 'string' && raw.observaciones.trim().length > 0
        ? raw.observaciones.trim().slice(0, 240)
        : 'Borrador estimado por IA. Confirma peso, cantidad y precio antes de publicar.';

    sanitized.push({
      item_id: `ai-item-${i + 1}-${Date.now()}`,
      producto,
      categoria,
      categoriaLabel: CATEGORY_LABELS[categoria],
      cantidad_estimada: cantidad,
      unidad,
      peso_unitario_g: pesoUnitarioG,
      peso_total_estimado_kg: pesoTotalKg,
      fecha_vencimiento: fechaVenc,
      confianza,
      precio_original_ref: precioOriginalRef,
      precio_recuperativo_sugerido: boundedRec,
      precio_min_sugerido: precioMinSugerido,
      precio_max_sugerido: precioMaxSugerido,
      descuento_sugerido_pct: descuentoPct,
      modalidad,
      recogida_desde: sanitizeTimeHHMM(raw.recogida_desde, '18:30'),
      recogida_hasta: sanitizeTimeHHMM(raw.recogida_hasta, '20:30'),
      requiere_revision: requiereRevision,
      observaciones,
    });
  }

  return sanitized;
}

const ANALYSIS_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    resumen_general: {
      type: Type.STRING,
      description:
        'Resumen breve en español de todos los excedentes alimentarios detectados en la foto y/o audio.',
    },
    transcripcion_audio: {
      type: Type.STRING,
      description:
        'Transcripción literal en español de la nota de voz del comercio si se envió audio; cadena vacía si no hubo audio.',
    },
    items: {
      type: Type.ARRAY,
      description:
        'Lista de 1 a 8 alimentos o lotes distintos detectados en la fotografía y/o nota de voz. Si hay varios productos distintos en la imagen, sepáralos como ítems independientes.',
      items: {
        type: Type.OBJECT,
        properties: {
          producto: {
            type: Type.STRING,
            description: 'Nombre claro y comercial en español de Perú (ej. Pan francés, Empanadas de carne).',
          },
          categoria: {
            type: Type.STRING,
            enum: ['panaderia', 'frutas', 'comidas', 'lacteos'],
            description: 'Categoría exacta del alimento.',
          },
          cantidad_estimada: {
            type: Type.INTEGER,
            description: 'Cantidad entera estimada según la unidad elegida (>= 1).',
          },
          unidad: {
            type: Type.STRING,
            enum: ['unidades', 'packs', 'kg', 'porciones', 'canastas', 'cajas'],
            description: 'Unidad de entrega más práctica para el comercio.',
          },
          peso_unitario_g: {
            type: Type.INTEGER,
            description:
              'Peso estimado en gramos por cada unidad/pack/porción/kg (ej. 45 para pan individual, 500 para pack, 1000 para kg).',
          },
          peso_total_estimado_kg: {
            type: Type.NUMBER,
            description: 'Peso total estimado en kilogramos para este ítem (cantidad * peso_unitario_g / 1000).',
          },
          precio_original_ref: {
            type: Type.NUMBER,
            description: 'Precio comercial referencial en soles peruanos (S/) por unidad/pack en Lima.',
          },
          precio_recuperativo_sugerido: {
            type: Type.NUMBER,
            description:
              'Precio recuperativo sugerido en soles (S/) con un descuento estrictamente entre 30% y 70% respecto a precio_original_ref.',
          },
          descuento_sugerido_pct: {
            type: Type.INTEGER,
            description: 'Porcentaje de descuento sugerido, entre 30 y 70.',
          },
          modalidad_sugerida: {
            type: Type.STRING,
            enum: ['VENTA', 'DONACION'],
            description: 'VENTA por defecto, o DONACION si el audio o contexto indica donación para olla común.',
          },
          recogida_desde: {
            type: Type.STRING,
            description: 'Hora sugerida de inicio de recogida en formato HH:MM (24h).',
          },
          recogida_hasta: {
            type: Type.STRING,
            description: 'Hora sugerida de fin de recogida en formato HH:MM (24h).',
          },
          fecha_vencimiento: {
            type: Type.STRING,
            description: 'Fecha de vencimiento si se ve en etiqueta o se dice en audio; si no, cadena vacía.',
          },
          confianza: {
            type: Type.NUMBER,
            description: 'Nivel de confianza de la detección entre 0.0 y 1.0.',
          },
          requiere_revision: {
            type: Type.BOOLEAN,
            description: 'true si la estimación de cantidad, peso o precio requiere revisión cuidadosa del comerciante.',
          },
          observaciones: {
            type: Type.STRING,
            description: 'Nota breve útil para el comerciante antes de aprobar el borrador.',
          },
        },
        required: [
          'producto',
          'categoria',
          'cantidad_estimada',
          'unidad',
          'peso_unitario_g',
          'peso_total_estimado_kg',
          'precio_original_ref',
          'precio_recuperativo_sugerido',
          'descuento_sugerido_pct',
          'modalidad_sugerida',
          'recogida_desde',
          'recogida_hasta',
          'fecha_vencimiento',
          'confianza',
          'requiere_revision',
          'observaciones',
        ],
      },
    },
  },
  required: ['resumen_general', 'transcripcion_audio', 'items'],
};

async function callGeminiWithRetry(
  ai: GoogleGenAI,
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await withTimeout(
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: { parts },
          config: {
            systemInstruction:
              'Eres el asistente de visión y audio de Yapamas en Lima, Perú. Analizas fotografías de excedentes alimentarios de comercios locales (panaderías, bodegas, mercados, restaurantes) y opcionalmente una nota de voz del comerciante. Tu trabajo es ÚNICAMENTE generar un borrador estructurado para revisión humana: separa cada producto distinto visible o mencionado en un elemento diferente de `items`, estima el peso unitario en gramos y el peso total en kilogramos con realismo, y sugiere un precio recuperativo en soles (S/) acotado estrictamente entre 30% y 70% de descuento sobre el precio original referencial. Si el audio menciona cantidades, precios, horarios o que desea donar, prioriza esos datos del comerciante. Responde únicamente JSON válido siguiendo el esquema.',
            responseMimeType: 'application/json',
            responseSchema: ANALYSIS_RESPONSE_SCHEMA,
          },
        }),
        GEMINI_REQUEST_TIMEOUT_MS,
        'Gemini analizar-foto'
      );
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('fetch failed');
      if (!isTransient || attempt === 1) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }
  throw lastError;
}

const LIMA_DISTRICT_CENTROIDS: Record<string, { lat: number; lng: number }> = {
  surquillo: { lat: -12.1118, lng: -77.0125 },
  miraflores: { lat: -12.1211, lng: -77.0297 },
  barranco: { lat: -12.1489, lng: -77.0219 },
  'san isidro': { lat: -12.0977, lng: -77.0365 },
  'san borja': { lat: -12.0942, lng: -77.0028 },
  'santiago de surco': { lat: -12.1453, lng: -76.9912 },
  'san juan de lurigancho': { lat: -11.9834, lng: -77.0056 },
  'san juan de miraflores': { lat: -12.1578, lng: -76.9708 },
  'villa el salvador': { lat: -12.2128, lng: -76.9419 },
  'villa maria del triunfo': { lat: -12.1636, lng: -76.9433 },
  'san martin de porres': { lat: -11.9992, lng: -77.0794 },
  comas: { lat: -11.9383, lng: -77.0494 },
  carabayllo: { lat: -11.8834, lng: -77.0342 },
  'los olivos': { lat: -11.9698, lng: -77.0706 },
  independencia: { lat: -11.9917, lng: -77.0558 },
  ate: { lat: -12.0267, lng: -76.9186 },
  'santa anita': { lat: -12.0439, lng: -76.9711 },
  'el agustino': { lat: -12.0422, lng: -77.0014 },
  chorrillos: { lat: -12.1772, lng: -77.0169 },
  lince: { lat: -12.0844, lng: -77.0347 },
  'jesus maria': { lat: -12.0752, lng: -77.0472 },
  'pueblo libre': { lat: -12.0764, lng: -77.0644 },
  'magdalena del mar': { lat: -12.0914, lng: -77.0711 },
  'san miguel': { lat: -12.0772, lng: -77.0928 },
  brena: { lat: -12.0589, lng: -77.0517 },
  'la victoria': { lat: -12.0694, lng: -77.0225 },
  'la molina': { lat: -12.0794, lng: -76.9422 },
  rimac: { lat: -12.0278, lng: -77.0342 },
  lima: { lat: -12.0464, lng: -77.0428 },
  'cercado de lima': { lat: -12.0464, lng: -77.0428 },
  lurigancho: { lat: -11.9767, lng: -76.8439 },
  pachacamac: { lat: -12.1753, lng: -76.8617 },
  puente_piedra: { lat: -11.8669, lng: -77.0772 },
  'puente piedra': { lat: -11.8669, lng: -77.0772 },
  ventanilla: { lat: -11.8781, lng: -77.1275 },
  callao: { lat: -12.0566, lng: -77.1181 },
};

function normalizeGeoKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getLimaDistrictCentroid(district: string): { lat: number; lng: number } {
  const key = normalizeGeoKey(district);
  if (key && LIMA_DISTRICT_CENTROIDS[key]) {
    return LIMA_DISTRICT_CENTROIDS[key];
  }
  for (const [k, coords] of Object.entries(LIMA_DISTRICT_CENTROIDS)) {
    if (key && (key.includes(k) || k.includes(key))) {
      return coords;
    }
  }
  return { lat: -12.1118, lng: -77.0125 };
}

function isInsideLimaBounds(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -13.0 && lat <= -11.0 && lng >= -78.0 && lng <= -76.0;
}

async function geocodeLimaAddressOnServer(
  rawAddress: string,
  rawDistrict: string
): Promise<{
  lat: number;
  lng: number;
  formattedAddress: string;
  source: 'google_geocoding_v4' | 'google_geocoding_rest' | 'district_fallback';
  quotaExceeded: boolean;
}> {
  const cleanAddress = rawAddress.trim().slice(0, 220);
  const cleanDistrict = rawDistrict.trim().slice(0, 80);
  const fallbackCoords = getLimaDistrictCentroid(cleanDistrict);
  const composedQuery = [cleanAddress, cleanDistrict, 'Lima, Perú']
    .filter((part) => part.length > 0)
    .join(', ');

  const serverMapsKey = (
    process.env.GOOGLE_MAPS_SERVER_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();
  const browserFallbackKey = (process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const mapsKey =
    serverMapsKey && !serverMapsKey.startsWith('MY_GOOGLE_MAPS')
      ? serverMapsKey
      : browserFallbackKey && !browserFallbackKey.startsWith('MY_GOOGLE_MAPS')
      ? browserFallbackKey
      : '';

  if (!serverMapsKey && browserFallbackKey && !browserFallbackKey.startsWith('MY_GOOGLE_MAPS')) {
    console.warn(
      '[maps] GOOGLE_MAPS_SERVER_API_KEY no está definida; usando VITE_GOOGLE_MAPS_API_KEY como respaldo temporal para Geocoding en servidor.'
    );
  }

  if (!mapsKey) {
    return {
      lat: fallbackCoords.lat,
      lng: fallbackCoords.lng,
      formattedAddress: composedQuery,
      source: 'district_fallback',
      quotaExceeded: false,
    };
  }

  // 1. Try Geocoding API v4 REST (modern endpoint with field mask + solution attribution)
  try {
    const encodedAddr = encodeURIComponent(composedQuery);
    const v4Url =
      `https://geocode.googleapis.com/v4/geocode/address/${encodedAddr}` +
      `?regionCode=pe&languageCode=es` +
      `&locationBias.rectangle.low.latitude=-12.35&locationBias.rectangle.low.longitude=-77.20` +
      `&locationBias.rectangle.high.latitude=-11.80&locationBias.rectangle.high.longitude=-76.75`;

    const v4Res = await fetch(v4Url, {
      method: 'GET',
      headers: {
        'X-Goog-Api-Key': mapsKey,
        'X-Goog-FieldMask': 'results.placeId,results.location,results.formattedAddress,results.granularity',
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
    });

    if (v4Res.status === 429) {
      return {
        lat: fallbackCoords.lat,
        lng: fallbackCoords.lng,
        formattedAddress: composedQuery,
        source: 'district_fallback',
        quotaExceeded: true,
      };
    }

    if (v4Res.ok) {
      const payload = (await v4Res.json()) as {
        results?: Array<{
          location?: { latitude?: number; longitude?: number };
          formattedAddress?: string;
        }>;
      };
      const first = payload.results?.[0];
      const lat = Number(first?.location?.latitude);
      const lng = Number(first?.location?.longitude);
      if (isInsideLimaBounds(lat, lng)) {
        return {
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          formattedAddress: first?.formattedAddress || composedQuery,
          source: 'google_geocoding_v4',
          quotaExceeded: false,
        };
      }
    }
  } catch (err) {
    console.warn('Geocoding v4 lookup warning:', err instanceof Error ? err.message : err);
  }

  // 2. Fallback to Geocoding REST JSON endpoint (supported across standard & GHP demo keys)
  try {
    const params = new URLSearchParams({
      address: composedQuery,
      region: 'pe',
      language: 'es',
      bounds: '-12.35,-77.20|-11.80,-76.75',
      key: mapsKey,
    });
    const restRes = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${params.toString()}`, {
      headers: {
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
    });

    if (restRes.status === 429) {
      return {
        lat: fallbackCoords.lat,
        lng: fallbackCoords.lng,
        formattedAddress: composedQuery,
        source: 'district_fallback',
        quotaExceeded: true,
      };
    }

    if (restRes.ok) {
      const data = (await restRes.json()) as {
        status?: string;
        results?: Array<{
          formatted_address?: string;
          geometry?: { location?: { lat?: number; lng?: number } };
        }>;
      };

      if (data.status === 'OVER_QUERY_LIMIT' || data.status === 'OVER_DAILY_LIMIT') {
        return {
          lat: fallbackCoords.lat,
          lng: fallbackCoords.lng,
          formattedAddress: composedQuery,
          source: 'district_fallback',
          quotaExceeded: true,
        };
      }

      const first = data.results?.[0];
      const lat = Number(first?.geometry?.location?.lat);
      const lng = Number(first?.geometry?.location?.lng);
      if (data.status === 'OK' && isInsideLimaBounds(lat, lng)) {
        return {
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          formattedAddress: first?.formatted_address || composedQuery,
          source: 'google_geocoding_rest',
          quotaExceeded: false,
        };
      }
    }
  } catch (err) {
    console.warn('Geocoding REST lookup warning:', err instanceof Error ? err.message : err);
  }

  return {
    lat: fallbackCoords.lat,
    lng: fallbackCoords.lng,
    formattedAddress: composedQuery,
    source: 'district_fallback',
    quotaExceeded: false,
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16mb' }));

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (!err) {
      next();
      return;
    }
    const e = err as { type?: string; status?: number; statusCode?: number; message?: string };
    if (e.type === 'entity.too.large' || e.status === 413 || e.statusCode === 413) {
      console.error('[express] Payload too large (413):', e.message);
      res.status(413).json({
        ok: false,
        fallbackToManual: true,
        errorCode: 'PAYLOAD_TOO_LARGE',
        error:
          'La foto o nota de voz supera el límite permitido (16 MB). Reduce el tamaño o elige otra imagen.',
      });
      return;
    }
    if (err instanceof SyntaxError && (e.status === 400 || e.statusCode === 400)) {
      console.error('[express] Malformed JSON body (400):', err.message);
      res.status(400).json({
        ok: false,
        errorCode: 'INVALID_JSON_BODY',
        error: 'El cuerpo de la solicitud no es un JSON válido.',
      });
      return;
    }
    next(err);
  });

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'yapamas-api', geminiModel: GEMINI_MODEL });
  });

  // =========================================================================
  // 0a. GET /api/ia/health
  // Admin-only OR local development diagnostic endpoint verifying Gemini connectivity
  // =========================================================================
  app.get('/api/ia/health', async (req: Request, res: Response) => {
    const isDev = process.env.NODE_ENV !== 'production';
    const remoteIp = req.ip || req.socket.remoteAddress || '';
    const isLocalhost =
      remoteIp === '127.0.0.1' ||
      remoteIp === '::1' ||
      remoteIp === '::ffff:127.0.0.1';

    if (!(isDev && isLocalhost)) {
      let authUser: VerifiedAuthUser;
      try {
        authUser = await extractVerifiedAuth(req);
      } catch (err) {
        const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
        res.status(401).json({
          ok: false,
          errorCode: code,
          error: 'Debes iniciar sesión como administrador para verificar el estado de Gemini.',
          model: GEMINI_MODEL,
        });
        return;
      }
      const access = await loadVerifiedUserAccess(authUser);
      if (!access.isAdmin) {
        res.status(403).json({
          ok: false,
          errorCode: 'ADMIN_REQUIRED',
          error: 'Solo administradores pueden consultar /api/ia/health en producción.',
          model: GEMINI_MODEL,
        });
        return;
      }
    }

    const startedAt = Date.now();
    const overrideModel =
      isDev && isLocalhost && typeof req.query.model === 'string' && req.query.model.trim().length > 0
        ? req.query.model.trim().slice(0, 80)
        : GEMINI_MODEL;

    try {
      const ai = getGeminiClient();
      const response = await withTimeout(
        ai.models.generateContent({
          model: overrideModel,
          contents: 'Responde únicamente con la palabra OK.',
        }),
        GEMINI_HEALTH_TIMEOUT_MS,
        'Gemini health check'
      );
      const reply = (response.text ?? '').trim();
      const latencyMs = Date.now() - startedAt;
      if (!reply) {
        res.status(502).json({
          ok: false,
          model: overrideModel,
          errorCode: 'EMPTY_RESPONSE',
          error: 'Gemini respondió vacío en la prueba mínima.',
          latencyMs,
        });
        return;
      }
      res.json({
        ok: true,
        model: overrideModel,
        reply: reply.slice(0, 120),
        latencyMs,
      });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const classified = classifyGeminiError(err, 'health');
      console.error(`[/api/ia/health] Gemini check failed (${overrideModel}):`, classified.summary);
      res.status(classified.status).json({
        ok: false,
        model: overrideModel,
        errorCode: classified.errorCode,
        error: classified.userMessage,
        errorDetail: classified.summary,
        latencyMs,
      });
    }
  });

  // =========================================================================
  // 0. POST /api/maps/geocodificar
  // Server-side Google Geocoding API proxy (avoids browser CORS & handles
  // approximate geocoding for MIDIS ollas comunes without coordinates)
  // =========================================================================
  app.post('/api/maps/geocodificar', async (req: Request, res: Response) => {
    try {
      await extractVerifiedAuth(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
      res.status(401).json({
        ok: false,
        errorCode: code,
        error:
          code === 'AUTH_REQUIRED'
            ? 'Debes iniciar sesión para geocodificar una dirección.'
            : err instanceof Error
            ? err.message
            : 'Token inválido.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const direccion = typeof body.direccion === 'string' ? body.direccion.trim().slice(0, 220) : '';
    const distrito = typeof body.distrito === 'string' ? body.distrito.trim().slice(0, 80) : '';

    if (!direccion && !distrito) {
      res.status(400).json({ ok: false, error: 'Envía una dirección o distrito de Lima.' });
      return;
    }

    const geo = await geocodeLimaAddressOnServer(direccion, distrito);
    if (geo.quotaExceeded) {
      res.status(429).json({
        ok: false,
        quotaExceeded: true,
        lat: geo.lat,
        lng: geo.lng,
        formattedAddress: geo.formattedAddress,
        source: geo.source,
        ubicacion_aproximada: true,
        error: 'Se superó la cuota de Google Maps Geocoding. Se usó una ubicación aproximada por distrito.',
      });
      return;
    }

    res.json({
      ok: true,
      lat: geo.lat,
      lng: geo.lng,
      formattedAddress: geo.formattedAddress,
      source: geo.source,
      ubicacion_aproximada: true,
    });
  });

  // =========================================================================
  // 1. POST /api/perfil/rol-empresa
  // Citizen requests the extra 'empresa' role (never reads rol/roles from client)
  // =========================================================================
  app.post('/api/perfil/rol-empresa', async (req: Request, res: Response) => {
    let authUser: VerifiedAuthUser;
    try {
      authUser = await extractVerifiedAuth(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
      res.status(401).json({
        ok: false,
        errorCode: code,
        error:
          code === 'AUTH_REQUIRED'
            ? 'Debes iniciar sesión para registrar tu empresa.'
            : err instanceof Error
            ? err.message
            : 'Token inválido.',
      });
      return;
    }

    // Read authoritative user roles from Firestore (NEVER from req.body)
    const access = await loadVerifiedUserAccess(authUser);
    if (!access.exists) {
      res.status(404).json({ ok: false, error: 'Tu perfil ciudadano aún no existe en Firestore.' });
      return;
    }
    if (access.estado !== 'ACTIVO') {
      res.status(403).json({ ok: false, error: 'Tu cuenta se encuentra revocada o restringida.' });
      return;
    }
    if (access.hasLegacyRolOnly) {
      res.status(409).json({
        ok: false,
        error: 'Tu cuenta requiere migración al nuevo modelo de roles por parte de administración.',
      });
      return;
    }
    if (access.roles.includes('empresa')) {
      res.status(409).json({ ok: false, error: 'Tu cuenta ya tiene el rol empresa concedido.' });
      return;
    }
    if (access.roles.includes('organizacion')) {
      res.status(409).json({
        ok: false,
        error: 'Tu cuenta ya tiene el rol organización. Solo se permite un rol adicional al de ciudadano.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const nombre = typeof body.nombre === 'string' ? body.nombre.trim().slice(0, 120) : '';
    const rubro = typeof body.rubro === 'string' ? body.rubro.trim().slice(0, 80) : '';
    const distrito = typeof body.distrito === 'string' ? body.distrito.trim().slice(0, 80) : '';
    const direccion = typeof body.direccion === 'string' ? body.direccion.trim().slice(0, 200) : '';
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const declaracionResponsabilidad = body.declaracion_responsabilidad === true;

    if (!nombre || !rubro || !distrito || !direccion) {
      res.status(400).json({
        ok: false,
        error: 'Completa el nombre del establecimiento, tipo/rubro, distrito y dirección.',
      });
      return;
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -13.0 || lat > -11.0 || lng < -78.0 || lng > -76.0) {
      res.status(400).json({
        ok: false,
        error: 'Ubica el pin de tu establecimiento dentro de Lima Metropolitana.',
      });
      return;
    }
    if (!declaracionResponsabilidad) {
      res.status(400).json({
        ok: false,
        error: 'Debes aceptar la declaración de responsabilidad sobre la conservación de alimentos.',
      });
      return;
    }

    const existingOrg = await fsGetDoc('organizations', authUser.uid, authUser.token).catch(() => null);
    if (existingOrg) {
      res.status(409).json({
        ok: false,
        error: 'Esta cuenta ya está vinculada a una olla común y no puede registrar una empresa.',
      });
      return;
    }

    const existingBiz = await fsGetDoc('businesses', authUser.uid, authUser.token).catch(() => null);
    if (existingBiz) {
      res.status(409).json({
        ok: false,
        error: 'Ya existe un registro de empresa asociado a esta cuenta.',
      });
      return;
    }

    try {
      await fsCommitWrites(
        [
          {
            currentDocument: { exists: false },
            update: {
              name: fsDocName('businesses', authUser.uid),
              fields: encodeFsFields({
                owner_uid: authUser.uid,
                nombre,
                rubro,
                distrito,
                direccion,
                lat,
                lng,
                ubicacion_confirmada: true,
                declaracion_responsabilidad: true,
                estado: 'ACTIVO',
              }),
            },
            updateTransforms: [
              { fieldPath: 'creado_en', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' },
            ],
          },
          {
            currentDocument: { exists: false },
            update: {
              name: fsDocName('public_businesses', authUser.uid),
              fields: encodeFsFields({
                nombre,
                rubro,
                distrito,
                direccion,
                lat,
                lng,
                estado: 'ACTIVO',
              }),
            },
            updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
          },
          {
            currentDocument: { exists: true },
            updateMask: { fieldPaths: ['roles'] },
            update: {
              name: fsDocName('users', authUser.uid),
              fields: encodeFsFields({
                roles: ['ciudadano', 'empresa'],
              }),
            },
            updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
          },
        ],
        authUser.token
      );

      await dispatchRoleGrantedNotifications(
        authUser,
        'empresa',
        nombre,
        distrito,
        `Rubro: ${rubro}`
      );

      res.json({
        ok: true,
        roles: ['ciudadano', 'empresa'],
        businessId: authUser.uid,
      });
    } catch (err) {
      console.error('[/api/perfil/rol-empresa] commit failed:', err);
      res.status(400).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No pudimos activar el rol empresa en este momento.',
      });
    }
  });

  // =========================================================================
  // 2. POST /api/perfil/olla/buscar
  // Verified citizen looks up a MIDIS olla común code on the server
  // =========================================================================
  app.post('/api/perfil/olla/buscar', async (req: Request, res: Response) => {
    let authUser: VerifiedAuthUser;
    try {
      authUser = await extractVerifiedAuth(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
      res.status(401).json({
        ok: false,
        errorCode: code,
        error:
          code === 'AUTH_REQUIRED'
            ? 'Debes iniciar sesión para consultar el padrón MIDIS.'
            : err instanceof Error
            ? err.message
            : 'Token inválido.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const codigo = normalizeMidisCodeServer(body.codigo_olla_comun);
    if (codigo.length < 3 || codigo.length > 40) {
      res.status(400).json({
        ok: false,
        status: 'not_found',
        record: null,
        message: 'Ingresa un código MIDIS válido (ej. X1501410001).',
      });
      return;
    }

    try {
      const padronDoc = await fsGetDoc('midis_ollas_padron', codigo, authUser.token);
      if (!padronDoc) {
        res.json({
          ok: true,
          status: 'not_found',
          record: null,
          message:
            'No encontramos ese código en el padrón MIDIS de Firestore. Verifica el código o solicita al administrador importar el padrón.',
        });
        return;
      }

      const record = {
        codigo_olla_comun: normalizeMidisCodeServer(padronDoc.codigo_olla_comun ?? codigo),
        nombre: String(padronDoc.nombre ?? 'Olla Común'),
        distrito: String(padronDoc.distrito ?? 'Lima'),
        direccion: String(padronDoc.direccion ?? ''),
        ubigeo: normalizeUbigeoServer(padronDoc.ubigeo ?? '150141'),
        estado: padronDoc.estado === 'INACTIVO' ? 'INACTIVO' : 'ACTIVO',
        beneficiarios_padron: Math.max(1, Number(padronDoc.beneficiarios_padron ?? 1)),
        lat: typeof padronDoc.lat === 'number' ? padronDoc.lat : null,
        lng: typeof padronDoc.lng === 'number' ? padronDoc.lng : null,
        ubicacion_aproximada: Boolean(padronDoc.ubicacion_aproximada ?? true),
        reclamado_por_uid:
          typeof padronDoc.reclamado_por_uid === 'string' && padronDoc.reclamado_por_uid.length > 0
            ? padronDoc.reclamado_por_uid
            : null,
        revocada_por_admin: Boolean(padronDoc.revocada_por_admin ?? false),
      };

      if (record.estado !== 'ACTIVO') {
        res.json({
          ok: true,
          status: 'inactive',
          record,
          message: 'Esta olla común figura como INACTIVA en el padrón MIDIS y no puede vincularse.',
        });
        return;
      }

      if (record.revocada_por_admin) {
        res.json({
          ok: true,
          status: 'revoked',
          record,
          message: 'Este código fue revocado por administración y se encuentra bloqueado.',
        });
        return;
      }

      if (record.reclamado_por_uid) {
        res.json({
          ok: true,
          status: 'already_claimed',
          record,
          message: 'Este código ya fue vinculado a otra cuenta. No se permiten duplicados.',
        });
        return;
      }

      res.json({
        ok: true,
        status: 'available',
        record,
        message: 'Olla común ACTIVA y disponible para vinculación con tu cuenta.',
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No pudimos consultar el padrón MIDIS.',
      });
    }
  });

  // =========================================================================
  // 3. POST /api/perfil/rol-organizacion
  // Citizen claims an active unclaimed MIDIS olla común with representative declaration
  // =========================================================================
  app.post('/api/perfil/rol-organizacion', async (req: Request, res: Response) => {
    let authUser: VerifiedAuthUser;
    try {
      authUser = await extractVerifiedAuth(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
      res.status(401).json({
        ok: false,
        errorCode: code,
        error:
          code === 'AUTH_REQUIRED'
            ? 'Debes iniciar sesión para vincular una olla común.'
            : err instanceof Error
            ? err.message
            : 'Token inválido.',
      });
      return;
    }

    const access = await loadVerifiedUserAccess(authUser);
    if (!access.exists) {
      res.status(404).json({ ok: false, error: 'Tu perfil ciudadano aún no existe en Firestore.' });
      return;
    }
    if (access.estado !== 'ACTIVO') {
      res.status(403).json({ ok: false, error: 'Tu cuenta se encuentra revocada o restringida.' });
      return;
    }
    if (access.hasLegacyRolOnly) {
      res.status(409).json({
        ok: false,
        error: 'Tu cuenta requiere migración al nuevo modelo de roles por parte de administración.',
      });
      return;
    }
    if (access.roles.includes('organizacion')) {
      res.status(409).json({ ok: false, error: 'Tu cuenta ya tiene el rol organización concedido.' });
      return;
    }
    if (access.roles.includes('empresa')) {
      res.status(409).json({
        ok: false,
        error: 'Tu cuenta ya tiene el rol empresa. Solo se permite un rol adicional al de ciudadano.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const codigo = normalizeMidisCodeServer(body.codigo_olla_comun);
    const declaracionRepresentante = body.declaracion_representante === true;

    if (codigo.length < 3 || codigo.length > 40) {
      res.status(400).json({ ok: false, error: 'Debes enviar un código MIDIS válido.' });
      return;
    }
    if (!declaracionRepresentante) {
      res.status(400).json({
        ok: false,
        error: 'Debes confirmar que eres representante de esta olla común para continuar.',
      });
      return;
    }

    const [existingBiz, existingOrg, padronDoc] = await Promise.all([
      fsGetDoc('businesses', authUser.uid, authUser.token).catch(() => null),
      fsGetDoc('organizations', authUser.uid, authUser.token).catch(() => null),
      fsGetDoc('midis_ollas_padron', codigo, authUser.token).catch(() => null),
    ]);

    if (existingBiz) {
      res.status(409).json({
        ok: false,
        error: 'Esta cuenta ya está vinculada a una empresa y no puede registrar una olla común.',
      });
      return;
    }
    if (existingOrg) {
      res.status(409).json({ ok: false, error: 'Esta cuenta ya tiene una organización registrada.' });
      return;
    }
    if (!padronDoc) {
      res.status(404).json({ ok: false, error: 'El código ingresado no existe en el padrón MIDIS.' });
      return;
    }
    if (String(padronDoc.estado) !== 'ACTIVO') {
      res.status(409).json({ ok: false, error: 'Esta olla común no está ACTIVA en el padrón MIDIS.' });
      return;
    }
    if (Boolean(padronDoc.revocada_por_admin)) {
      res.status(409).json({ ok: false, error: 'Este código fue revocado por administración.' });
      return;
    }
    if (typeof padronDoc.reclamado_por_uid === 'string' && padronDoc.reclamado_por_uid.length > 0) {
      res.status(409).json({ ok: false, error: 'Este código de olla común ya fue reclamado por otra cuenta.' });
      return;
    }

    const oficialCodigo = normalizeMidisCodeServer(padronDoc.codigo_olla_comun ?? codigo);
    const oficialUbigeo = normalizeUbigeoServer(padronDoc.ubigeo);
    const oficialDistrito = String(padronDoc.distrito || 'Lima').trim().slice(0, 80) || 'Lima';
    const oficialNombre = String(padronDoc.nombre || 'Olla Común').trim().slice(0, 160) || 'Olla Común';
    const submittedDireccion =
      typeof body.direccion === 'string' && body.direccion.trim().length > 0
        ? body.direccion.trim().slice(0, 250)
        : '';
    const oficialDireccion =
      submittedDireccion ||
      String(padronDoc.direccion || `${oficialDistrito}, Lima Metropolitana`).trim().slice(0, 250) ||
      `${oficialDistrito}, Lima Metropolitana`;
    const beneficiarios = Math.max(1, Math.min(5000, Math.round(Number(padronDoc.beneficiarios_padron || 1))));

    const submittedLat = Number(body.lat);
    const submittedLng = Number(body.lng);
    const submittedConfirmed = body.ubicacion_confirmada === true;

    let lat: number;
    let lng: number;
    let ubicacionConfirmada = false;
    let ubicacionAproximada = true;

    if (submittedConfirmed && isInsideLimaBounds(submittedLat, submittedLng)) {
      // Exact pin confirmed via Google Places Autocomplete / draggable pin
      lat = Number(submittedLat.toFixed(6));
      lng = Number(submittedLng.toFixed(6));
      ubicacionConfirmada = true;
      ubicacionAproximada = false;
    } else if (
      typeof padronDoc.lat === 'number' &&
      typeof padronDoc.lng === 'number' &&
      isInsideLimaBounds(padronDoc.lat, padronDoc.lng)
    ) {
      lat = Number(padronDoc.lat.toFixed(6));
      lng = Number(padronDoc.lng.toFixed(6));
      ubicacionAproximada = Boolean(padronDoc.ubicacion_aproximada ?? false);
      ubicacionConfirmada = !ubicacionAproximada;
    } else {
      // Padrón lacks coordinates -> geocode "dirección + distrito + Lima, Perú" server-side
      const geo = await geocodeLimaAddressOnServer(oficialDireccion, oficialDistrito);
      lat = geo.lat;
      lng = geo.lng;
      ubicacionConfirmada = false;
      ubicacionAproximada = true;
    }

    try {
      await fsCommitWrites(
        [
          {
            currentDocument: { exists: true },
            updateMask: { fieldPaths: ['reclamado_por_uid'] },
            update: {
              name: fsDocName('midis_ollas_padron', oficialCodigo),
              fields: encodeFsFields({
                reclamado_por_uid: authUser.uid,
              }),
            },
            updateTransforms: [{ fieldPath: 'reclamado_en', setToServerValue: 'REQUEST_TIME' }],
          },
          {
            currentDocument: { exists: false },
            update: {
              name: fsDocName('organizations', authUser.uid),
              fields: encodeFsFields({
                owner_uid: authUser.uid,
                codigo_olla_comun: oficialCodigo,
                nombre: oficialNombre,
                distrito: oficialDistrito,
                direccion: oficialDireccion,
                ubigeo: oficialUbigeo,
                beneficiarios_padron: beneficiarios,
                lat,
                lng,
                ubicacion_confirmada: ubicacionConfirmada,
                ubicacion_aproximada: ubicacionAproximada,
                declaracion_representante: true,
                estado: 'ACTIVO',
              }),
            },
            updateTransforms: [
              { fieldPath: 'fecha_declaracion', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' },
            ],
          },
          {
            currentDocument: { exists: false },
            update: {
              name: fsDocName('organizations_directory', authUser.uid),
              fields: encodeFsFields({
                org_uid: authUser.uid,
                nombre: oficialNombre,
                distrito: oficialDistrito,
                lat,
                lng,
                ubicacion_aproximada: ubicacionAproximada,
                beneficiarios_padron: beneficiarios,
                estado: 'ACTIVO',
              }),
            },
            updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
          },
          {
            currentDocument: { exists: true },
            updateMask: { fieldPaths: ['roles'] },
            update: {
              name: fsDocName('users', authUser.uid),
              fields: encodeFsFields({
                roles: ['ciudadano', 'organizacion'],
              }),
            },
            updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
          },
        ],
        authUser.token
      );

      await dispatchRoleGrantedNotifications(
        authUser,
        'organizacion',
        oficialNombre,
        oficialDistrito,
        `Código MIDIS ${oficialCodigo} · ${beneficiarios} benef.`
      );

      res.json({
        ok: true,
        roles: ['ciudadano', 'organizacion'],
        organizationId: authUser.uid,
        codigoOllaComun: oficialCodigo,
      });
    } catch (err) {
      console.error('[/api/perfil/rol-organizacion] commit failed:', err);
      res.status(400).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No pudimos vincular esta olla común en este momento.',
      });
    }
  });

  // =========================================================================
  // 4. POST /api/admin/revocar-rol
  // Admin-only endpoint to revoke or reactivate an extra role ('empresa' | 'organizacion')
  // =========================================================================
  app.post('/api/admin/revocar-rol', async (req: Request, res: Response) => {
    let authUser: VerifiedAuthUser;
    try {
      authUser = await extractVerifiedAuth(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
      res.status(401).json({
        ok: false,
        errorCode: code,
        error:
          code === 'AUTH_REQUIRED'
            ? 'Debes iniciar sesión como administrador.'
            : err instanceof Error
            ? err.message
            : 'Token inválido.',
      });
      return;
    }

    const access = await loadVerifiedUserAccess(authUser);
    if (!access.isAdmin) {
      res.status(403).json({
        ok: false,
        errorCode: 'ADMIN_REQUIRED',
        error: 'Solo administradores autorizados pueden revocar o reactivar roles.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
    const roleToManage = body.targetRole === 'empresa' || body.targetRole === 'organizacion' ? body.targetRole : null;
    const action = body.action === 'REACTIVAR' ? 'REACTIVAR' : 'REVOCAR';

    if (!targetUid || !isValidDocId(targetUid) || !roleToManage) {
      res.status(400).json({
        ok: false,
        error: 'Parámetros inválidos: se requiere targetUid válido y targetRole (empresa u organizacion).',
      });
      return;
    }

    const entityCollection = roleToManage === 'empresa' ? 'businesses' : 'organizations';
    const [targetUserDoc, entityDoc, pubBizDoc] = await Promise.all([
      fsGetDoc('users', targetUid, authUser.token).catch(() => null),
      fsGetDoc(entityCollection, targetUid, authUser.token).catch(() => null),
      roleToManage === 'empresa'
        ? fsGetDoc('public_businesses', targetUid, authUser.token).catch(() => null)
        : Promise.resolve(null),
    ]);

    if (!entityDoc) {
      res.status(404).json({ ok: false, error: 'No encontramos el registro de la entidad solicitada.' });
      return;
    }

    const nextEntityState: 'ACTIVO' | 'REVOCADO' = action === 'REVOCAR' ? 'REVOCADO' : 'ACTIVO';
    const nextUserRoles: GrantedRole[] =
      action === 'REVOCAR' ? ['ciudadano'] : ['ciudadano', roleToManage];

    const writes: FsCommitWrite[] = [];

    // Update business or organization doc
    if (roleToManage === 'empresa') {
      const bizFields: Record<string, unknown> = {
        estado: nextEntityState,
        declaracion_responsabilidad: true,
      };
      writes.push({
        currentDocument: { exists: true },
        updateMask: { fieldPaths: ['estado', 'declaracion_responsabilidad'] },
        update: {
          name: fsDocName('businesses', targetUid),
          fields: encodeFsFields(bizFields),
        },
        updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
      });

      if (pubBizDoc) {
        writes.push({
          currentDocument: { exists: true },
          updateMask: { fieldPaths: ['estado'] },
          update: {
            name: fsDocName('public_businesses', targetUid),
            fields: encodeFsFields({ estado: nextEntityState }),
          },
          updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
        });
      }
    } else {
      writes.push({
        currentDocument: { exists: true },
        updateMask: { fieldPaths: ['estado'] },
        update: {
          name: fsDocName('organizations', targetUid),
          fields: encodeFsFields({ estado: nextEntityState }),
        },
        updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
      });

      const dirDoc = await fsGetDoc('organizations_directory', targetUid, authUser.token).catch(() => null);
      if (dirDoc) {
        writes.push({
          currentDocument: { exists: true },
          updateMask: { fieldPaths: ['estado'] },
          update: {
            name: fsDocName('organizations_directory', targetUid),
            fields: encodeFsFields({ estado: nextEntityState }),
          },
          updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
        });
      }

      const codigo = normalizeMidisCodeServer(entityDoc.codigo_olla_comun);
      if (codigo.length >= 3) {
        const padronDoc = await fsGetDoc('midis_ollas_padron', codigo, authUser.token).catch(() => null);
        if (padronDoc) {
          writes.push({
            currentDocument: { exists: true },
            updateMask: { fieldPaths: ['revocada_por_admin'] },
            update: {
              name: fsDocName('midis_ollas_padron', codigo),
              fields: encodeFsFields({ revocada_por_admin: action === 'REVOCAR' }),
            },
          });
        }
      }
    }

    // Update user roles array (strip role on revoke; restore role on reactivate; remove legacy `rol` if present)
    if (targetUserDoc) {
      const existingFoto = typeof targetUserDoc.foto_url === 'string' ? targetUserDoc.foto_url : '';
      const userFieldPaths = ['roles', 'estado', 'foto_url'];
      if ('rol' in targetUserDoc) {
        userFieldPaths.push('rol'); // omitted from update.fields => atomically deleted
      }
      writes.push({
        currentDocument: { exists: true },
        updateMask: { fieldPaths: userFieldPaths },
        update: {
          name: fsDocName('users', targetUid),
          fields: encodeFsFields({
            roles: nextUserRoles,
            estado: 'ACTIVO',
            foto_url: existingFoto,
          }),
        },
        updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
      });
    }

    try {
      await fsCommitWrites(writes, authUser.token);
      res.json({
        ok: true,
        targetUid,
        roles: nextUserRoles,
        entityStatus: nextEntityState,
      });
    } catch (err) {
      console.error('[/api/admin/revocar-rol] commit failed:', err);
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No pudimos actualizar el rol del usuario.',
      });
    }
  });

  // =========================================================================
  // 5. POST /api/ia/analizar-foto
  // Authenticated + strict server-verified 'empresa' role check
  // =========================================================================
  app.post('/api/ia/analizar-foto', async (req: Request, res: Response) => {
    const startedAt = Date.now();

    // 1. Strict server-side Firebase ID token verification (guests CANNOT call AI endpoints)
    let authUser: VerifiedAuthUser;
    try {
      authUser = await extractVerifiedAuth(req);
    } catch (authErr) {
      const isMissing = authErr instanceof Error && authErr.message === 'AUTH_REQUIRED';
      res.status(401).json({
        ok: false,
        fallbackToManual: false,
        error: isMissing
          ? 'Debes iniciar sesión para utilizar el análisis con IA.'
          : authErr instanceof Error
          ? authErr.message
          : 'No pudimos verificar tu sesión de Firebase.',
        errorCode: isMissing ? 'AUTH_REQUIRED' : 'INVALID_TOKEN',
      });
      return;
    }

    // 2. Authoritative server-side role check from Firestore (NEVER read role from req.body)
    const access = await loadVerifiedUserAccess(authUser);
    if (!access.exists || access.estado !== 'ACTIVO' || !access.roles.includes('empresa')) {
      res.status(403).json({
        ok: false,
        fallbackToManual: false,
        error: 'Solo las cuentas con rol empresa activo pueden analizar excedentes con IA.',
        errorCode: 'ROLE_FORBIDDEN',
      });
      return;
    }

    const bizDoc = await fsGetDoc('businesses', authUser.uid, authUser.token).catch(() => null);
    if (!bizDoc || bizDoc.estado !== 'ACTIVO') {
      res.status(403).json({
        ok: false,
        fallbackToManual: false,
        error: 'Tu establecimiento no se encuentra activo para publicar excedentes.',
        errorCode: 'BUSINESS_INACTIVE',
      });
      return;
    }

    // 3. Validate request body
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawImage = typeof body.imageBase64 === 'string' ? stripDataUrlPrefix(body.imageBase64) : '';
    const imageMimeType = normalizeMimeType(body.imageMimeType);

    if (!rawImage || !imageMimeType || !ALLOWED_IMAGE_MIMES.has(imageMimeType)) {
      res.status(400).json({
        ok: false,
        fallbackToManual: true,
        error: 'Debes enviar una imagen válida (JPG, PNG o WebP) para analizar.',
        errorCode: 'INVALID_IMAGE',
        model: GEMINI_MODEL,
        latencyMs: Date.now() - startedAt,
      });
      return;
    }

    const normalizedImageMime = imageMimeType === 'image/jpg' ? 'image/jpeg' : imageMimeType;
    const imageBytes = Buffer.byteLength(rawImage, 'base64');
    if (imageBytes < 64 || imageBytes > 8 * 1024 * 1024) {
      res.status(400).json({
        ok: false,
        fallbackToManual: true,
        error: 'La foto excede el límite permitido de 8 MB o está vacía.',
        errorCode: 'IMAGE_SIZE_INVALID',
        model: GEMINI_MODEL,
        latencyMs: Date.now() - startedAt,
      });
      return;
    }

    const rawAudio = typeof body.audioBase64 === 'string' ? stripDataUrlPrefix(body.audioBase64) : '';
    const audioMimeType = normalizeMimeType(body.audioMimeType);
    let hasAudio = false;
    let normalizedAudioMime = '';

    if (rawAudio.length > 0) {
      if (!audioMimeType || !ALLOWED_AUDIO_MIMES.has(audioMimeType)) {
        res.status(400).json({
          ok: false,
          fallbackToManual: true,
          error: 'Formato de audio no compatible. Usa WebM, MP4, M4A, MP3, OGG o WAV.',
          errorCode: 'INVALID_AUDIO',
          model: GEMINI_MODEL,
          latencyMs: Date.now() - startedAt,
        });
        return;
      }
      const audioBytes = Buffer.byteLength(rawAudio, 'base64');
      if (audioBytes > 6 * 1024 * 1024) {
        res.status(400).json({
          ok: false,
          fallbackToManual: true,
          error: 'La nota de voz supera el límite de 6 MB.',
          errorCode: 'AUDIO_SIZE_INVALID',
          model: GEMINI_MODEL,
          latencyMs: Date.now() - startedAt,
        });
        return;
      }
      hasAudio = true;
      normalizedAudioMime =
        audioMimeType === 'audio/mp3'
          ? 'audio/mpeg'
          : audioMimeType === 'audio/x-m4a' || audioMimeType === 'audio/m4a'
          ? 'audio/mp4'
          : audioMimeType === 'audio/x-wav'
          ? 'audio/wav'
          : audioMimeType;
    }

    const contextNote =
      typeof body.contextNote === 'string' ? body.contextNote.trim().slice(0, 400) : '';
    const businessName = String(bizDoc.nombre || 'Comercio local').slice(0, 120);
    const businessRubro = String(bizDoc.rubro || 'Alimentos').slice(0, 80);
    const district = String(bizDoc.distrito || 'Lima').slice(0, 80);

    // 4. Call Gemini multimodal (photo + optional audio) with responseSchema
    try {
      const ai = getGeminiClient();

      const promptLines = [
        `Comercio: ${businessName} (Rubro: ${businessRubro}, Distrito: ${district}, Lima, Perú).`,
        'Analiza la fotografía adjunta y detecta TODOS los productos o lotes de excedentes alimentarios visibles (pueden ser varios ítems distintos en una sola foto).',
        hasAudio
          ? 'También se adjunta una nota de voz del comerciante: transcríbela en `transcripcion_audio` y usa sus cantidades, precios, horarios o intención de donación para completar los borradores.'
          : 'No se adjuntó nota de voz (`transcripcion_audio` debe ser cadena vacía).',
        contextNote ? `Nota escrita adicional del comerciante: "${contextNote}".` : '',
        'Reglas obligatorias:',
        '- Estima peso unitario en gramos (`peso_unitario_g`) y peso total en kg (`peso_total_estimado_kg`) para cada ítem.',
        '- Estima precio original referencial en soles peruanos (S/) y calcula un precio recuperativo sugerido con descuento estrictamente entre 30% y 70%.',
        '- Esto es solo un borrador para revisión del comercio.',
      ].filter(Boolean);

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
        {
          inlineData: {
            mimeType: normalizedImageMime,
            data: rawImage,
          },
        },
      ];

      if (hasAudio) {
        parts.push({
          inlineData: {
            mimeType: normalizedAudioMime,
            data: rawAudio,
          },
        });
      }

      parts.push({ text: promptLines.join('\n') });

      const response = await callGeminiWithRetry(ai, parts);
      const parsed = safeParseAiJson<{
        resumen_general?: unknown;
        transcripcion_audio?: unknown;
        items?: RawGeminiItem[];
      }>(response.text ?? '');

      const items = sanitizeDetectedItems(Array.isArray(parsed.items) ? parsed.items : []);
      const latencyMs = Date.now() - startedAt;

      if (items.length === 0) {
        const noItemsMsg =
          'No identificamos alimentos claros en esta fotografía. Puedes registrar tu excedente en el formulario manual.';
        const aiLogId = await writeAiLogOnServer(authUser, {
          prefix: 'foto',
          businessId: authUser.uid,
          endpoint: '/api/ia/analizar-foto',
          estado: 'FALLBACK_MANUAL',
          tieneAudio: hasAudio,
          itemsDetectados: 0,
          pesoTotalKg: 0,
          latencyMs,
          errorMensaje: 'NO_ITEMS_DETECTED: Sin alimentos claros en la fotografía.',
        });
        res.status(422).json({
          ok: false,
          fallbackToManual: true,
          error: noItemsMsg,
          errorCode: 'NO_ITEMS_DETECTED',
          model: GEMINI_MODEL,
          latencyMs,
          tieneAudio: hasAudio,
          aiLogId,
        });
        return;
      }

      const pesoTotalKg = Number(
        items.reduce((sum, item) => sum + item.peso_total_estimado_kg, 0).toFixed(2)
      );

      const aiLogId = await writeAiLogOnServer(authUser, {
        prefix: 'foto',
        businessId: authUser.uid,
        endpoint: '/api/ia/analizar-foto',
        estado: 'SUCCESS',
        tieneAudio: hasAudio,
        itemsDetectados: items.length,
        pesoTotalKg,
        latencyMs,
        errorMensaje: '',
      });

      res.json({
        ok: true,
        model: GEMINI_MODEL,
        latencyMs,
        tieneAudio: hasAudio,
        aiLogId,
        resumenGeneral:
          typeof parsed.resumen_general === 'string' && parsed.resumen_general.trim()
            ? parsed.resumen_general.trim().slice(0, 320)
            : `Se detectaron ${items.length} ${items.length === 1 ? 'producto' : 'productos'} (~${pesoTotalKg} kg).`,
        transcripcionAudio:
          hasAudio && typeof parsed.transcripcion_audio === 'string'
            ? parsed.transcripcion_audio.trim().slice(0, 500)
            : '',
        pesoTotalEstimadoKg: pesoTotalKg,
        items,
      });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const classified = classifyGeminiError(err, 'photo');
      console.error('[/api/ia/analizar-foto] Gemini failure:', classified.summary);

      const aiLogId = await writeAiLogOnServer(authUser, {
        prefix: 'foto',
        businessId: authUser.uid,
        endpoint: '/api/ia/analizar-foto',
        estado: 'ERROR',
        tieneAudio: hasAudio,
        itemsDetectados: 0,
        pesoTotalKg: 0,
        latencyMs,
        errorMensaje: `${classified.errorCode}: ${classified.summary}`,
      });

      res.status(classified.status).json({
        ok: false,
        fallbackToManual: true,
        error: classified.userMessage,
        errorDetail: classified.summary,
        errorCode: classified.errorCode,
        model: GEMINI_MODEL,
        latencyMs,
        tieneAudio: hasAudio,
        aiLogId,
      });
    }
  });

  // =========================================================================
  // 5b. POST /api/ia/explicar-donacion
  // Deterministic prioritization (Haversine + district + beneficiaries + urgency)
  // + Gemini explanation & referential rations + ai_logs audit entry.
  // =========================================================================
  app.post('/api/ia/explicar-donacion', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    let authUser: VerifiedAuthUser;
    try {
      authUser = await extractVerifiedAuth(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
      res.status(401).json({
        ok: false,
        errorCode: code,
        error: code === 'AUTH_REQUIRED' ? 'Debes iniciar sesión para consultar esta donación.' : 'Token inválido.',
      });
      return;
    }

    // Server-verified role check (NEVER accepts role from client)
    const access = await loadVerifiedUserAccess(authUser);
    const isEmpresa = access.roles.includes('empresa');
    const isOrg = access.roles.includes('organizacion');
    if (access.estado !== 'ACTIVO' || (!isEmpresa && !isOrg && !access.isAdmin)) {
      res.status(403).json({
        ok: false,
        errorCode: 'ROLE_FORBIDDEN',
        error: 'Solo organizaciones solidarias, empresas dueñas o administradores pueden consultar la explicación de donaciones.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const publicationId = typeof body.publicationId === 'string' ? body.publicationId.trim() : '';
    const requestedOrgUid =
      typeof body.orgUid === 'string' && isValidDocId(body.orgUid.trim()) ? body.orgUid.trim() : '';

    if (!publicationId || !isValidDocId(publicationId)) {
      res.status(400).json({ ok: false, error: 'publicationId inválido.' });
      return;
    }

    const pubDoc = await fsGetDoc('publications', publicationId, authUser.token).catch(() => null);
    if (!pubDoc) {
      res.status(404).json({ ok: false, error: 'Publicación no encontrada.' });
      return;
    }
    if (String(pubDoc.modalidad) !== 'DONACION') {
      res.status(400).json({ ok: false, error: 'Este endpoint aplica únicamente a publicaciones de DONACION.' });
      return;
    }
    if (isEmpresa && !access.isAdmin && !isOrg && String(pubDoc.owner_uid) !== authUser.uid) {
      res.status(403).json({
        ok: false,
        error: 'Solo puedes analizar tus propias publicaciones de donación.',
      });
      return;
    }

    const pubLat = Number(pubDoc.lat ?? -12.1118);
    const pubLng = Number(pubDoc.lng ?? -77.0125);
    const pubDistrict = String(pubDoc.district || 'Lima');
    const pubDistrictNorm = normalizeSimpleText(pubDistrict);
    const producto = String(pubDoc.producto || 'Excedente solidario');
    const categoriaLabel = String(pubDoc.categoria_label || 'Alimentos');
    const businessName = String(pubDoc.business_name || 'Comercio Yapamas');
    const businessId = isValidDocId(String(pubDoc.business_id || '')) ? String(pubDoc.business_id) : authUser.uid;
    const cantidadTotal = Math.max(1, Number(pubDoc.cantidad_total ?? 1));
    const cantidadReservada = Math.max(0, Number(pubDoc.cantidad_reservada ?? 0));
    const cantidadEntregada = Math.max(0, Number(pubDoc.cantidad_entregada ?? 0));
    const cantidadDisponible = Math.max(1, cantidadTotal - cantidadReservada - cantidadEntregada);
    const unidad = String(pubDoc.unidad || 'kg');
    const pesoUnitarioG = Math.max(10, Number(pubDoc.peso_unitario_g ?? 500));
    const pesoTotalKg = Number(((cantidadDisponible * pesoUnitarioG) / 1000).toFixed(2));
    const recogidaDesde = String(pubDoc.recogida_desde || '18:00');
    const recogidaHasta = String(pubDoc.recogida_hasta || '20:30');
    const recogidaWindow = `${recogidaDesde}–${recogidaHasta}`;
    const deterministicRations = Math.max(1, Math.round((pesoTotalKg * 1000) / 300));

    let rankedOrgs: RankedDonationOrganization[] = [];
    let targetOrg: RankedDonationOrganization | null = null;

    if (isEmpresa || access.isAdmin) {
      const orgDocs = await fsRunQuery(
        'organizations_directory',
        { field: 'estado', op: 'EQUAL', value: 'ACTIVO' },
        50,
        authUser.token
      ).catch(() => []);

      const scored = orgDocs
        .map((docItem) => {
          const d = docItem.data;
          const orgUid = typeof d.org_uid === 'string' && isValidDocId(d.org_uid) ? d.org_uid : docItem.id;
          return scoreOrganizationForDonation({
            pubLat,
            pubLng,
            pubDistrictNorm,
            recogidaHasta,
            pesoTotalKg,
            orgUid,
            orgData: d,
          });
        })
        .filter((o) => isValidDocId(o.org_uid));

      rankedOrgs = sortRankedOrganizationsDeterministically(scored).slice(0, 5);
      targetOrg =
        (requestedOrgUid ? rankedOrgs.find((o) => o.org_uid === requestedOrgUid) : null) ??
        rankedOrgs[0] ??
        null;
    } else if (isOrg) {
      const myOrgDoc = await fsGetDoc('organizations', authUser.uid, authUser.token).catch(() => null);
      if (!myOrgDoc || myOrgDoc.estado !== 'ACTIVO') {
        res.status(403).json({
          ok: false,
          error: 'Tu organización no se encuentra activa en Firestore.',
        });
        return;
      }
      targetOrg = scoreOrganizationForDonation({
        pubLat,
        pubLng,
        pubDistrictNorm,
        recogidaHasta,
        pesoTotalKg,
        orgUid: authUser.uid,
        orgData: myOrgDoc,
      });
      rankedOrgs = [targetOrg];
    }

    const deterministicExplanation = targetOrg
      ? `Puntaje determinista ${targetOrg.priority_score}/100 para ${targetOrg.nombre}: distancia ${
          targetOrg.ubicacion_aproximada ? 'aproximada ' : ''
        }de ${targetOrg.distance_km} km${
          targetOrg.same_district ? ` en el mismo distrito (${targetOrg.distrito})` : ` (${targetOrg.distrito})`
        }, ${targetOrg.beneficiarios_padron} beneficiarios empadronados y ventana ${recogidaWindow}.`
      : `Lote solidario de ~${pesoTotalKg} kg (${cantidadDisponible} ${unidad}) en ${pubDistrict} con ventana ${recogidaWindow}.`;

    const minRations = Math.max(1, Math.round((pesoTotalKg * 1000) / 500));
    const maxRations = Math.max(minRations + 1, Math.round((pesoTotalKg * 1000) / 180));

    let aiUsed = false;
    let aiError = '';
    let explicacion = '';
    let racionesReferenciales = deterministicRations;
    let supuestoRacion = 'Estimación referencial determinista: ~300 g por ración.';
    let recomendacionRecogida = `Coordinar recogida entre ${recogidaWindow} en ${businessName} (${pubDistrict}).`;

    try {
      const ai = getGeminiClient();
      const promptLines = [
        `Donación solidaria publicada en Yapamas (Lima, Perú):`,
        `- Comercio donante: ${businessName} (${pubDistrict})`,
        `- Producto: ${producto} (${categoriaLabel})`,
        `- Stock disponible: ${cantidadDisponible} ${unidad} (~${pesoTotalKg} kg totales, ${pesoUnitarioG} g por unidad)`,
        `- Ventana de recogida: ${recogidaWindow}`,
        targetOrg
          ? `- Olla común evaluada: ${targetOrg.nombre} (${targetOrg.distrito}), ${targetOrg.beneficiarios_padron} beneficiarios empadronados.`
          : `- No hay ollas comunes registradas en el directorio aún; enfócate en el rendimiento del lote.`,
        targetOrg
          ? `- Métricas deterministas (calculadas por Haversine en servidor; NO recalcules ni contradigas estas cifras): distancia = ${targetOrg.distance_km} km${
              targetOrg.ubicacion_aproximada ? ' (UBICACIÓN APROXIMADA del padrón)' : ' (ubicación confirmada)'
            }, mismo distrito = ${targetOrg.same_district ? 'sí' : 'no'}, puntaje total = ${
              targetOrg.priority_score
            }/100 (proximidad ${targetOrg.puntaje_proximidad}/55, distrito ${targetOrg.puntaje_distrito}/20, beneficiarios ${
              targetOrg.puntaje_beneficiarios
            }/15, urgencia ${targetOrg.puntaje_urgencia}/10).`
          : '',
        `Redacta una explicación breve y verificable de la prioridad (si la ubicación es aproximada, menciónalo brevemente) y estima las raciones referenciales entre ${minRations} y ${maxRations}.`,
      ].filter(Boolean);

      const aiRes = await withTimeout(
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: promptLines.join('\n'),
          config: {
            systemInstruction:
              'Eres el motor de explicación solidaria de Yapamas en Lima, Perú. NUNCA calcules ni cambies distancias ni puntajes: solo explica los datos deterministas recibidos con claridad y respeto, e indica raciones referenciales realistas (~250-350g por ración). Responde únicamente JSON válido.',
            responseMimeType: 'application/json',
            responseSchema: EXPLICAR_DONACION_SCHEMA,
          },
        }),
        GEMINI_REQUEST_TIMEOUT_MS,
        'Gemini explicar-donacion'
      );

      const parsed = safeParseAiJson<{
        explicacion?: unknown;
        raciones_referenciales?: unknown;
        supuesto_racion?: unknown;
        recomendacion_recogida?: unknown;
      }>(aiRes.text ?? '');

      const parsedExp = typeof parsed.explicacion === 'string' ? parsed.explicacion.trim().slice(0, 420) : '';
      if (!parsedExp) {
        throw new Error('INVALID_JSON: Gemini no incluyó una explicación válida.');
      }

      explicacion = parsedExp;
      racionesReferenciales = Math.round(
        clampNumber(parsed.raciones_referenciales, minRations, maxRations, deterministicRations)
      );
      supuestoRacion =
        typeof parsed.supuesto_racion === 'string' && parsed.supuesto_racion.trim()
          ? parsed.supuesto_racion.trim().slice(0, 220)
          : supuestoRacion;
      recomendacionRecogida =
        typeof parsed.recomendacion_recogida === 'string' && parsed.recomendacion_recogida.trim()
          ? parsed.recomendacion_recogida.trim().slice(0, 220)
          : recomendacionRecogida;
      aiUsed = true;
    } catch (err) {
      const classified = classifyGeminiError(err, 'donation');
      console.error('[/api/ia/explicar-donacion] Gemini error:', classified.summary);
      aiError = `${classified.userMessage} Se muestran los cálculos deterministas.`;
    }

    const latencyMs = Date.now() - startedAt;

    await writeAiLogOnServer(authUser, {
      prefix: 'exp',
      businessId,
      endpoint: '/api/ia/explicar-donacion',
      estado: aiUsed ? 'SUCCESS' : 'ERROR',
      tieneAudio: false,
      itemsDetectados: rankedOrgs.length,
      pesoTotalKg,
      latencyMs,
      errorMensaje: aiUsed ? '' : aiError,
    });

    res.json({
      ok: true,
      model: GEMINI_MODEL,
      latencyMs,
      aiUsed,
      aiError: aiUsed ? null : aiError,
      publicationId,
      pesoTotalKg,
      racionesReferenciales,
      racionesDeterministas: deterministicRations,
      supuestoRacion,
      recomendacionRecogida,
      explicacion: aiUsed ? explicacion : null,
      explicacionDeterminista: deterministicExplanation,
      priorizacion: targetOrg,
      rankingOllas: rankedOrgs,
    });
  });

  // =========================================================================
  // 5c. POST /api/ia/asistente
  // Role-limited Gemini Function Calling assistant:
  // - Reads roles ONLY from verified Firebase token + Firestore (never client input).
  // - Proposes actions (reservation / publication draft); NEVER mutates DB without user confirmation.
  // =========================================================================
  type AssistantEffectiveRole = 'ciudadano' | 'empresa' | 'organizacion' | 'admin';

  const ASSISTANT_TOOL_DECLARATIONS: Record<string, FunctionDeclaration> = {
    buscar_publicaciones_venta: {
      name: 'buscar_publicaciones_venta',
      description:
        'Busca publicaciones activas de VENTA recuperativa disponibles en Lima Metropolitana filtrando por distrito, categoría, precio máximo en soles o palabra clave.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          distrito: {
            type: Type.STRING,
            description: 'Distrito de Lima opcional (ej. Surquillo, Miraflores, Lince, Barranco).',
          },
          categoria: {
            type: Type.STRING,
            description: 'Categoría opcional: panaderia, frutas, comidas o lacteos.',
          },
          precio_max: {
            type: Type.NUMBER,
            description: 'Precio recuperativo máximo en soles peruanos (S/).',
          },
          texto: {
            type: Type.STRING,
            description: 'Palabra clave opcional del producto o comercio (ej. pan, empanadas, menú).',
          },
        },
      },
    },
    proponer_reserva_venta: {
      name: 'proponer_reserva_venta',
      description:
        'Prepara una PROPUESTA de reserva de una publicación de VENTA para que el ciudadano la confirme manualmente. Nunca reserva automáticamente.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          publication_id: {
            type: Type.STRING,
            description: 'ID exacto de la publicación de venta encontrada previamente.',
          },
          cantidad: {
            type: Type.INTEGER,
            description: 'Cantidad solicitada (entero >= 1).',
          },
        },
        required: ['publication_id', 'cantidad'],
      },
    },
    listar_donaciones_priorizadas: {
      name: 'listar_donaciones_priorizadas',
      description:
        'Lista las donaciones solidarias activas ordenadas de forma 100% determinista (Haversine + distrito + beneficiarios + urgencia) para la olla común autenticada.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          categoria: {
            type: Type.STRING,
            description: 'Categoría opcional: panaderia, frutas, comidas o lacteos.',
          },
          distrito: {
            type: Type.STRING,
            description: 'Distrito opcional para filtrar.',
          },
        },
      },
    },
    proponer_reserva_donacion: {
      name: 'proponer_reserva_donacion',
      description:
        'Prepara una PROPUESTA de reserva de una DONACION solidaria para que el representante de la olla común la confirme manualmente. Nunca reserva automáticamente.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          publication_id: {
            type: Type.STRING,
            description: 'ID exacto de la publicación de donación encontrada previamente.',
          },
        },
        required: ['publication_id'],
      },
    },
    proponer_borrador_publicacion: {
      name: 'proponer_borrador_publicacion',
      description:
        'Genera un BORRADOR estructurado de publicación de excedentes para que el comerciante lo revise y confirme antes de publicar. Nunca publica automáticamente.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          producto: { type: Type.STRING, description: 'Nombre claro del alimento o lote.' },
          categoria: {
            type: Type.STRING,
            description: 'Categoría: panaderia, frutas, comidas o lacteos.',
          },
          modalidad: {
            type: Type.STRING,
            description: 'VENTA (descuento 30%-70%) o DONACION (S/ 0.00 para ollas comunes).',
          },
          cantidad_total: { type: Type.INTEGER, description: 'Cantidad total de unidades o kg.' },
          unidad: { type: Type.STRING, description: 'Unidad (packs, porciones, bolsas, kg, cajas).' },
          peso_unitario_g: { type: Type.INTEGER, description: 'Peso aproximado por unidad en gramos.' },
          precio_original: { type: Type.NUMBER, description: 'Precio original referencial en S/.' },
          precio_recuperativo: {
            type: Type.NUMBER,
            description: 'Precio sugerido en S/ (0 si es DONACION; 30%-70% descuento si es VENTA).',
          },
          recogida_desde: { type: Type.STRING, description: 'Hora inicio HH:MM (ej. 18:30).' },
          recogida_hasta: { type: Type.STRING, description: 'Hora fin HH:MM (ej. 20:30).' },
        },
        required: ['producto', 'categoria', 'modalidad', 'cantidad_total', 'unidad'],
      },
    },
    consultar_mis_publicaciones: {
      name: 'consultar_mis_publicaciones',
      description: 'Lista las publicaciones recientes del comercio autenticado y su stock disponible.',
      parameters: { type: Type.OBJECT, properties: {} },
    },
    consultar_recogidas_pendientes: {
      name: 'consultar_recogidas_pendientes',
      description: 'Lista las reservas confirmadas pendientes de entrega en tienda para el comercio autenticado.',
      parameters: { type: Type.OBJECT, properties: {} },
    },
    consultar_mis_reservas: {
      name: 'consultar_mis_reservas',
      description: 'Lista las reservas activas e históricas del usuario autenticado con sus códigos de recogida.',
      parameters: { type: Type.OBJECT, properties: {} },
    },
    consultar_impacto_lima: {
      name: 'consultar_impacto_lima',
      description: 'Consulta las métricas reales acumuladas de impacto en Lima Metropolitana (kg rescatados, ahorro en S/, donaciones y distritos).',
      parameters: { type: Type.OBJECT, properties: {} },
    },
    resumir_estado_plataforma: {
      name: 'resumir_estado_plataforma',
      description: 'Solo administrador: resume conteos reales de publicaciones activas, comercios, ollas comunes activas e impacto.',
      parameters: { type: Type.OBJECT, properties: {} },
    },
  };

  const ROLE_TOOL_ALLOWLIST: Record<AssistantEffectiveRole, string[]> = {
    ciudadano: [
      'buscar_publicaciones_venta',
      'proponer_reserva_venta',
      'consultar_mis_reservas',
      'consultar_impacto_lima',
    ],
    empresa: [
      'proponer_borrador_publicacion',
      'consultar_mis_publicaciones',
      'consultar_recogidas_pendientes',
      'consultar_impacto_lima',
    ],
    organizacion: [
      'listar_donaciones_priorizadas',
      'proponer_reserva_donacion',
      'consultar_mis_reservas',
      'consultar_impacto_lima',
    ],
    admin: ['consultar_impacto_lima', 'resumir_estado_plataforma'],
  };

  app.post('/api/ia/asistente', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    let authUser: VerifiedAuthUser;
    try {
      authUser = await extractVerifiedAuth(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
      res.status(401).json({
        ok: false,
        errorCode: code,
        error: code === 'AUTH_REQUIRED' ? 'Debes iniciar sesión para usar el asistente.' : 'Token inválido.',
      });
      return;
    }

    const access = await loadVerifiedUserAccess(authUser);
    if (!access.exists || access.estado !== 'ACTIVO') {
      res.status(403).json({
        ok: false,
        errorCode: 'ACCOUNT_INACTIVE',
        error: 'Tu cuenta no se encuentra activa para usar el asistente.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 600) : '';
    if (!message) {
      res.status(400).json({ ok: false, error: 'Escribe una consulta para el asistente.' });
      return;
    }

    // Server determines granted roles ONLY from Firestore/Admin check.
    // An optional viewContext hint is strictly intersected with granted roles.
    const grantedRoles: AssistantEffectiveRole[] = [...access.roles];
    if (access.isAdmin && !grantedRoles.includes('admin')) {
      grantedRoles.push('admin');
    }
    const requestedContext =
      body.viewContext === 'ciudadano' ||
      body.viewContext === 'empresa' ||
      body.viewContext === 'organizacion' ||
      body.viewContext === 'admin'
        ? body.viewContext
        : null;

    const effectiveRole: AssistantEffectiveRole =
      requestedContext && grantedRoles.includes(requestedContext)
        ? requestedContext
        : grantedRoles.includes('ciudadano')
        ? 'ciudadano'
        : grantedRoles[0] ?? 'ciudadano';

    const allowedToolNames = new Set(ROLE_TOOL_ALLOWLIST[effectiveRole]);
    const roleTools: FunctionDeclaration[] = ROLE_TOOL_ALLOWLIST[effectiveRole].map(
      (name) => ASSISTANT_TOOL_DECLARATIONS[name]
    );

    const rawHistory = Array.isArray(body.history) ? body.history.slice(-6) : [];
    const sanitizedHistory = rawHistory
      .filter(
        (h): h is { role: 'user' | 'model'; text: string } =>
          Boolean(h) &&
          typeof h === 'object' &&
          ((h as Record<string, unknown>).role === 'user' ||
            (h as Record<string, unknown>).role === 'model') &&
          typeof (h as Record<string, unknown>).text === 'string' &&
          String((h as Record<string, unknown>).text).trim().length > 0
      )
      .map((h) => ({
        role: h.role,
        parts: [{ text: h.text.trim().slice(0, 500) }],
      }));

    const toolsUsed: string[] = [];
    const matchedPublicationsMap = new Map<string, Record<string, unknown>>();
    const proposedActions: Array<Record<string, unknown>> = [];

    const serializePublicationCard = (
      id: string,
      d: Record<string, unknown>,
      extra?: Record<string, unknown>
    ) => {
      const totalQty = Math.max(1, Number(d.cantidad_total ?? 1));
      const reservedQty = Math.max(0, Number(d.cantidad_reservada ?? 0));
      const deliveredQty = Math.max(0, Number(d.cantidad_entregada ?? 0));
      const availableQty = Math.max(0, totalQty - reservedQty - deliveredQty);
      const origPrice = Number(d.precio_original ?? 0);
      const recPrice = Number(d.precio_recuperativo ?? 0);
      const card = {
        id,
        title: String(d.producto || 'Excedente'),
        businessName: String(d.business_name || 'Comercio Yapamas'),
        district: String(d.district || 'Lima'),
        address: String(d.address || ''),
        category: String(d.categoria || 'panaderia'),
        categoryLabel: String(d.categoria_label || 'Alimentos'),
        mode: String(d.modalidad || 'VENTA'),
        unit: String(d.unidad || 'unidades'),
        availableQty,
        totalQty,
        unitWeightG: Math.max(10, Number(d.peso_unitario_g ?? 500)),
        originalPrice: origPrice,
        recuperativePrice: recPrice,
        pickupWindow: `${String(d.recogida_desde || '18:00')}–${String(d.recogida_hasta || '20:30')}`,
        imageUrl: String(d.foto_url || ''),
        lat: Number(d.lat ?? -12.1118),
        lng: Number(d.lng ?? -77.0125),
        status: String(d.estado || 'AVAILABLE'),
        ...extra,
      };
      matchedPublicationsMap.set(id, card);
      return card;
    };

    const executeRoleTool = async (
      name: string,
      rawArgs: Record<string, unknown>
    ): Promise<Record<string, unknown>> => {
      if (!allowedToolNames.has(name)) {
        return {
          error: `Acción denegada: la función "${name}" no está habilitada para el rol "${effectiveRole}".`,
        };
      }

      toolsUsed.push(name);

      if (name === 'buscar_publicaciones_venta') {
        const distritoFilter =
          typeof rawArgs.distrito === 'string' ? normalizeSimpleText(rawArgs.distrito) : '';
        const catFilter =
          typeof rawArgs.categoria === 'string' ? normalizeSimpleText(rawArgs.categoria) : '';
        const rawTextFilter =
          typeof rawArgs.texto === 'string' ? normalizeSimpleText(rawArgs.texto) : '';
        const maxPrice =
          typeof rawArgs.precio_max === 'number' && Number.isFinite(rawArgs.precio_max)
            ? rawArgs.precio_max
            : Infinity;

        const SEARCH_STOP_WORDS = new Set([
          'barato',
          'baratos',
          'barata',
          'baratas',
          'economico',
          'economicos',
          'economica',
          'economicas',
          'cerca',
          'de',
          'del',
          'en',
          'por',
          'con',
          'para',
          'el',
          'la',
          'los',
          'las',
          'un',
          'una',
          'unos',
          'unas',
          'hoy',
          'quiero',
          'busco',
          'buscar',
          'ver',
          'dame',
          'hay',
          'comida',
          'alimentos',
          'oferta',
          'ofertas',
          'descuento',
          'precio',
          'bajo',
          'lima',
        ]);
        const meaningfulTokens = rawTextFilter
          .split(/\s+/)
          .map((t) => t.trim())
          .filter((t) => t.length >= 2 && !SEARCH_STOP_WORDS.has(t));

        let pubDocs: Array<{ id: string; data: Record<string, unknown> }>;
        try {
          pubDocs = await fsRunQuery(
            'publications',
            { field: 'estado', op: 'EQUAL', value: 'AVAILABLE' },
            60,
            authUser.token
          );
        } catch (queryErr) {
          console.error('[asistente:buscar_publicaciones_venta] Firestore query failed:', queryErr);
          return {
            error: `No pudimos consultar el catálogo en Firestore: ${
              queryErr instanceof Error ? queryErr.message : 'error de lectura'
            }`,
          };
        }

        const availableSales = pubDocs.filter((docItem) => {
          const d = docItem.data;
          if (String(d.modalidad) !== 'VENTA') return false;
          const avail =
            Number(d.cantidad_total ?? 0) -
            Number(d.cantidad_reservada ?? 0) -
            Number(d.cantidad_entregada ?? 0);
          if (avail <= 0) return false;
          if (Number(d.precio_recuperativo ?? 0) > maxPrice) return false;
          if (catFilter && normalizeSimpleText(String(d.categoria || '')) !== catFilter) {
            return false;
          }
          if (meaningfulTokens.length > 0) {
            const hay = normalizeSimpleText(
              `${String(d.producto || '')} ${String(d.business_name || '')} ${String(d.categoria_label || '')}`
            );
            const matchedAny = meaningfulTokens.some((token) => hay.includes(token));
            if (!matchedAny) return false;
          }
          return true;
        });

        const exactDistrictMatches = distritoFilter
          ? availableSales.filter((docItem) =>
              normalizeSimpleText(String(docItem.data.district || '')).includes(distritoFilter)
            )
          : availableSales;

        const sorted = [...exactDistrictMatches].sort(
          (a, b) => Number(a.data.precio_recuperativo ?? 999) - Number(b.data.precio_recuperativo ?? 999)
        );
        const cards = sorted.slice(0, 6).map((docItem) => serializePublicationCard(docItem.id, docItem.data));

        const alternativasOtrosDistritos =
          distritoFilter && cards.length === 0 && availableSales.length > 0
            ? availableSales
                .slice(0, 3)
                .map((docItem) => {
                  const c = serializePublicationCard(docItem.id, docItem.data);
                  return {
                    publication_id: c.id,
                    producto: c.title,
                    comercio: c.businessName,
                    distrito: c.district,
                    precio_recuperativo: c.recuperativePrice,
                  };
                })
            : [];

        return {
          total_encontradas: cards.length,
          filtro_distrito: distritoFilter || null,
          sin_resultados_en_distrito: Boolean(distritoFilter && cards.length === 0),
          publicaciones: cards.map((c) => ({
            publication_id: c.id,
            producto: c.title,
            comercio: c.businessName,
            distrito: c.district,
            precio_recuperativo: c.recuperativePrice,
            precio_original: c.originalPrice,
            disponibles: c.availableQty,
            unidad: c.unit,
            horario: c.pickupWindow,
          })),
          ...(alternativasOtrosDistritos.length > 0
            ? {
                nota_alternativas:
                  'No hay coincidencias exactas en el distrito solicitado; estas opciones están en otros distritos de Lima (indícalo claramente al usuario).',
                alternativas_otros_distritos: alternativasOtrosDistritos,
              }
            : {}),
        };
      }

      if (name === 'proponer_reserva_venta') {
        const pubId = typeof rawArgs.publication_id === 'string' ? rawArgs.publication_id.trim() : '';
        const qty = Math.max(1, Math.min(20, Math.round(Number(rawArgs.cantidad ?? 1))));
        if (!pubId || !isValidDocId(pubId)) {
          return { error: 'publication_id inválido.' };
        }
        const pubDoc = await fsGetDoc('publications', pubId, authUser.token).catch(() => null);
        if (!pubDoc || String(pubDoc.modalidad) !== 'VENTA' || String(pubDoc.estado) !== 'AVAILABLE') {
          return { error: 'La publicación de venta ya no está disponible.' };
        }
        const avail = Math.max(
          0,
          Number(pubDoc.cantidad_total ?? 0) -
            Number(pubDoc.cantidad_reservada ?? 0) -
            Number(pubDoc.cantidad_entregada ?? 0)
        );
        if (avail <= 0) {
          return { error: 'No queda stock disponible para esta publicación.' };
        }
        const safeQty = Math.min(qty, avail);
        const card = serializePublicationCard(pubId, pubDoc);
        proposedActions.push({
          kind: 'PROPOSE_RESERVATION',
          modalidad: 'VENTA',
          publicationId: pubId,
          quantity: safeQty,
          totalPrice: Number((card.recuperativePrice * safeQty).toFixed(2)),
          item: card,
        });
        return {
          estado: 'PROPUESTA_LISTA_PARA_CONFIRMACION_HUMANA',
          mensaje: `Se generó la propuesta de reserva de ${safeQty} ${card.unit} de "${card.title}" por S/ ${(
            card.recuperativePrice * safeQty
          ).toFixed(2)}. El usuario debe pulsar "Confirmar reserva" para ejecutarla.`,
        };
      }

      if (name === 'listar_donaciones_priorizadas') {
        const myOrgDoc = await fsGetDoc('organizations', authUser.uid, authUser.token).catch(() => null);
        if (!myOrgDoc || myOrgDoc.estado !== 'ACTIVO') {
          return { error: 'Tu olla común no está activa en Firestore.' };
        }
        const catFilter =
          typeof rawArgs.categoria === 'string' ? normalizeSimpleText(rawArgs.categoria) : '';
        const distFilter =
          typeof rawArgs.distrito === 'string' ? normalizeSimpleText(rawArgs.distrito) : '';

        let pubDocs: Array<{ id: string; data: Record<string, unknown> }>;
        try {
          pubDocs = await fsRunQuery(
            'publications',
            { field: 'estado', op: 'EQUAL', value: 'AVAILABLE' },
            60,
            authUser.token
          );
        } catch (queryErr) {
          console.error('[asistente:listar_donaciones_priorizadas] Firestore query failed:', queryErr);
          return {
            error: `No pudimos consultar donaciones en Firestore: ${
              queryErr instanceof Error ? queryErr.message : 'error de lectura'
            }`,
          };
        }

        const ranked = pubDocs
          .filter((docItem) => {
            const d = docItem.data;
            if (String(d.modalidad) !== 'DONACION') return false;
            const avail =
              Number(d.cantidad_total ?? 0) -
              Number(d.cantidad_reservada ?? 0) -
              Number(d.cantidad_entregada ?? 0);
            if (avail <= 0) return false;
            if (catFilter && normalizeSimpleText(String(d.categoria || '')) !== catFilter) return false;
            if (distFilter && !normalizeSimpleText(String(d.district || '')).includes(distFilter)) {
              return false;
            }
            return true;
          })
          .map((docItem) => {
            const d = docItem.data;
            const avail = Math.max(
              1,
              Number(d.cantidad_total ?? 1) -
                Number(d.cantidad_reservada ?? 0) -
                Number(d.cantidad_entregada ?? 0)
            );
            const pesoKg = Number(((avail * Math.max(10, Number(d.peso_unitario_g ?? 500))) / 1000).toFixed(2));
            const score = scoreOrganizationForDonation({
              pubLat: Number(d.lat ?? -12.1118),
              pubLng: Number(d.lng ?? -77.0125),
              pubDistrictNorm: normalizeSimpleText(String(d.district || 'Lima')),
              recogidaHasta: String(d.recogida_hasta || '20:30'),
              pesoTotalKg: pesoKg,
              orgUid: authUser.uid,
              orgData: myOrgDoc,
            });
            const card = serializePublicationCard(docItem.id, d, {
              distanceKm: score.distance_km,
              priorityScore: score.priority_score,
              estimatedRations: score.raciones_deterministas,
              ubicacionAproximada: score.ubicacion_aproximada,
            });
            return { card, score };
          })
          .sort((a, b) => {
            if (b.score.priority_score !== a.score.priority_score) {
              return b.score.priority_score - a.score.priority_score;
            }
            return a.score.distance_km - b.score.distance_km;
          })
          .slice(0, 5);

        return {
          olla_comun: String(myOrgDoc.nombre || 'Olla Común'),
          ubicacion_aproximada: Boolean(myOrgDoc.ubicacion_aproximada ?? true),
          total_disponibles: ranked.length,
          donaciones: ranked.map(({ card, score }, idx) => ({
            rank: idx + 1,
            publication_id: card.id,
            producto: card.title,
            comercio: card.businessName,
            distrito: card.district,
            distancia_km: score.distance_km,
            puntaje_determinista: score.priority_score,
            raciones_referenciales: score.raciones_deterministas,
            horario: card.pickupWindow,
          })),
        };
      }

      if (name === 'proponer_reserva_donacion') {
        const pubId = typeof rawArgs.publication_id === 'string' ? rawArgs.publication_id.trim() : '';
        if (!pubId || !isValidDocId(pubId)) {
          return { error: 'publication_id inválido.' };
        }
        const pubDoc = await fsGetDoc('publications', pubId, authUser.token).catch(() => null);
        if (!pubDoc || String(pubDoc.modalidad) !== 'DONACION' || String(pubDoc.estado) !== 'AVAILABLE') {
          return { error: 'Esta donación ya no está disponible.' };
        }
        const card = serializePublicationCard(pubId, pubDoc);
        if (card.availableQty <= 0) {
          return { error: 'Esta donación ya fue reservada.' };
        }
        proposedActions.push({
          kind: 'PROPOSE_RESERVATION',
          modalidad: 'DONACION',
          publicationId: pubId,
          quantity: card.availableQty,
          totalPrice: 0,
          item: card,
        });
        return {
          estado: 'PROPUESTA_LISTA_PARA_CONFIRMACION_HUMANA',
          mensaje: `Se preparó la propuesta para reservar la donación "${card.title}" (${card.availableQty} ${card.unit}) de ${card.businessName}. El representante debe confirmarla manualmente.`,
        };
      }

      if (name === 'proponer_borrador_publicacion') {
        const producto =
          typeof rawArgs.producto === 'string' && rawArgs.producto.trim()
            ? rawArgs.producto.trim().slice(0, 120)
            : 'Excedente del día';
        const rawCat = typeof rawArgs.categoria === 'string' ? normalizeSimpleText(rawArgs.categoria) : 'panaderia';
        const categoria =
          rawCat === 'frutas' || rawCat === 'comidas' || rawCat === 'lacteos' ? rawCat : 'panaderia';
        const modalidad =
          typeof rawArgs.modalidad === 'string' && rawArgs.modalidad.toUpperCase() === 'DONACION'
            ? 'DONACION'
            : 'VENTA';
        const cantidad_total = Math.max(1, Math.min(500, Math.round(Number(rawArgs.cantidad_total ?? 5))));
        const unidad =
          typeof rawArgs.unidad === 'string' && rawArgs.unidad.trim()
            ? rawArgs.unidad.trim().slice(0, 24)
            : modalidad === 'DONACION'
            ? 'kg'
            : 'packs';
        const peso_unitario_g = Math.max(50, Math.min(20000, Math.round(Number(rawArgs.peso_unitario_g ?? 500))));
        const precio_original = Number(
          Math.max(2, Math.min(500, Number(rawArgs.precio_original ?? 16))).toFixed(2)
        );

        let precio_recuperativo = 0;
        let descuento_pct = 100;
        if (modalidad === 'VENTA') {
          const minPrice = Number(Math.max(0.5, precio_original * 0.3).toFixed(2));
          const maxPrice = Number(Math.max(minPrice, precio_original * 0.7).toFixed(2));
          const rawSuggested = Number(rawArgs.precio_recuperativo ?? precio_original * 0.5);
          precio_recuperativo = Number(clampNumber(rawSuggested, minPrice, maxPrice, precio_original * 0.5).toFixed(2));
          descuento_pct = Math.round(((precio_original - precio_recuperativo) / precio_original) * 100);
        }

        const recogida_desde =
          typeof rawArgs.recogida_desde === 'string' && /^\d{1,2}:\d{2}$/.test(rawArgs.recogida_desde.trim())
            ? rawArgs.recogida_desde.trim()
            : '18:30';
        const recogida_hasta =
          typeof rawArgs.recogida_hasta === 'string' && /^\d{1,2}:\d{2}$/.test(rawArgs.recogida_hasta.trim())
            ? rawArgs.recogida_hasta.trim()
            : '20:30';

        const draft = {
          producto,
          categoria,
          modalidad,
          cantidad_total,
          unidad,
          peso_unitario_g,
          precio_original,
          precio_recuperativo,
          descuento_pct,
          recogida_desde,
          recogida_hasta,
        };

        proposedActions.push({
          kind: 'PROPOSE_DRAFT_PUBLICATION',
          draft,
        });

        return {
          estado: 'BORRADOR_LISTO_PARA_REVISION_HUMANA',
          borrador: draft,
          mensaje:
            'Borrador preparado. El comerciante debe revisarlo y confirmar en el formulario antes de publicar.',
        };
      }

      if (name === 'consultar_mis_publicaciones') {
        const docs = await fsRunQuery(
          'publications',
          { field: 'owner_uid', op: 'EQUAL', value: authUser.uid },
          20,
          authUser.token
        ).catch(() => []);
        return {
          total: docs.length,
          publicaciones: docs.slice(0, 8).map((docItem) => {
            const d = docItem.data;
            const avail = Math.max(
              0,
              Number(d.cantidad_total ?? 0) -
                Number(d.cantidad_reservada ?? 0) -
                Number(d.cantidad_entregada ?? 0)
            );
            return {
              id: docItem.id,
              producto: String(d.producto || ''),
              modalidad: String(d.modalidad || 'VENTA'),
              estado: String(d.estado || 'AVAILABLE'),
              disponibles: avail,
              total: Number(d.cantidad_total ?? 0),
              precio_recuperativo: Number(d.precio_recuperativo ?? 0),
            };
          }),
        };
      }

      if (name === 'consultar_recogidas_pendientes') {
        const docs = await fsRunQuery(
          'reservations',
          { field: 'owner_uid', op: 'EQUAL', value: authUser.uid },
          25,
          authUser.token
        ).catch(() => []);
        const pending = docs.filter((d) => String(d.data.estado) === 'CONFIRMED');
        return {
          pendientes: pending.length,
          reservas: pending.slice(0, 8).map((docItem) => ({
            codigo_recogida: String(docItem.data.codigo_recogida || ''),
            producto: String(docItem.data.item_title || ''),
            solicitante: String(docItem.data.solicitante_nombre || ''),
            cantidad: Number(docItem.data.cantidad ?? 1),
            modalidad: String(docItem.data.modalidad || 'VENTA'),
            horario: String(docItem.data.pickup_window || ''),
          })),
        };
      }

      if (name === 'consultar_mis_reservas') {
        const docs = await fsRunQuery(
          'reservations',
          { field: 'solicitante_uid', op: 'EQUAL', value: authUser.uid },
          20,
          authUser.token
        ).catch(() => []);
        return {
          total: docs.length,
          reservas: docs.slice(0, 8).map((docItem) => ({
            codigo_recogida: String(docItem.data.codigo_recogida || ''),
            producto: String(docItem.data.item_title || ''),
            comercio: String(docItem.data.business_name || ''),
            estado: String(docItem.data.estado || ''),
            horario: String(docItem.data.pickup_window || ''),
            total_soles: Number(docItem.data.precio_total ?? 0),
          })),
        };
      }

      if (name === 'consultar_impacto_lima') {
        const [events, businesses] = await Promise.all([
          fsRunQuery(
            'impact_events',
            { field: 'tipo', op: 'IN', value: ['VENTA', 'DONACION'] },
            100,
            authUser.token
          ).catch(() => []),
          fsRunQuery(
            'public_businesses',
            { field: 'estado', op: 'EQUAL', value: 'ACTIVO' },
            100,
            authUser.token
          ).catch(() => []),
        ]);
        let kgTotal = 0;
        let ahorroTotal = 0;
        let donaciones = 0;
        let raciones = 0;
        const byDist = new Map<string, number>();
        for (const ev of events) {
          const kg = Number(ev.data.kg ?? 0);
          kgTotal += kg;
          ahorroTotal += Number(ev.data.ahorro ?? 0);
          if (String(ev.data.tipo) === 'DONACION') {
            donaciones += 1;
            raciones += Number(ev.data.raciones_estimadas ?? 0);
          }
          const dist = String(ev.data.distrito || 'Lima');
          byDist.set(dist, (byDist.get(dist) || 0) + kg);
        }
        return {
          kg_rescatados: Number(kgTotal.toFixed(1)),
          ahorro_ciudadano_soles: Number(ahorroTotal.toFixed(2)),
          donaciones_entregadas: donaciones,
          raciones_estimadas: raciones,
          comercios_activos: businesses.length,
          top_distritos: Array.from(byDist.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([distrito, kg]) => ({ distrito, kg: Number(kg.toFixed(1)) })),
        };
      }

      if (name === 'resumir_estado_plataforma') {
        const [pubs, biz, orgs] = await Promise.all([
          fsRunQuery(
            'publications',
            { field: 'estado', op: 'EQUAL', value: 'AVAILABLE' },
            100,
            authUser.token
          ).catch(() => []),
          fsRunQuery(
            'businesses',
            { field: 'estado', op: 'EQUAL', value: 'ACTIVO' },
            100,
            authUser.token
          ).catch(() => []),
          fsRunQuery(
            'organizations_directory',
            { field: 'estado', op: 'EQUAL', value: 'ACTIVO' },
            100,
            authUser.token
          ).catch(() => []),
        ]);
        const ventas = pubs.filter((p) => String(p.data.modalidad) === 'VENTA').length;
        const donaciones = pubs.filter((p) => String(p.data.modalidad) === 'DONACION').length;
        return {
          publicaciones_venta_activas: ventas,
          donaciones_activas: donaciones,
          comercios_activos: biz.length,
          ollas_comunes_activas: orgs.length,
        };
      }

      return { error: `Herramienta desconocida: ${name}` };
    };

    const roleSystemPrompt: Record<AssistantEffectiveRole, string> = {
      ciudadano:
        'Eres el asistente de Yapamas (Lima, Perú) para un CIUDADANO. Solo puedes buscar publicaciones de VENTA, consultar sus reservas, consultar impacto y PROPONER una reserva de venta (nunca confirmar ni crear reservas automáticamente). No puedes publicar ni ver datos de otros usuarios.',
      empresa:
        'Eres el asistente de Yapamas (Lima, Perú) para una EMPRESA/comercio. Solo puedes PROPONER borradores de publicación (nunca publicar automáticamente), consultar sus propias publicaciones, sus recogidas pendientes y el impacto en Lima.',
      organizacion:
        'Eres el asistente de Yapamas (Lima, Perú) para una OLLA COMÚN (organización). Solo puedes listar donaciones priorizadas determinísticamente, PROPONER reservas de donación (nunca reservar automáticamente), consultar sus reservas y el impacto en Lima.',
      admin:
        'Eres el asistente de supervisión de Yapamas (Lima, Perú) para un ADMINISTRADOR. Solo puedes resumir métricas reales de impacto y estado general de la plataforma. Nunca modifiques roles ni datos.',
    };

    try {
      const ai = getGeminiClient();
      const contents: Array<Record<string, unknown>> = [
        ...sanitizedHistory,
        { role: 'user', parts: [{ text: message }] },
      ];

      let finalReply = '';
      for (let round = 0; round < 2; round += 1) {
        const aiRes = await withTimeout(
          ai.models.generateContent({
            model: GEMINI_MODEL,
            contents: contents as never,
            config: {
              systemInstruction: `${roleSystemPrompt[effectiveRole]} Responde siempre en español de Perú, breve, claro y honesto. Usa las herramientas disponibles cuando necesites datos reales de Firestore y nunca inventes precios ni disponibilidad.`,
              tools: [{ functionDeclarations: roleTools }],
            },
          }),
          GEMINI_REQUEST_TIMEOUT_MS,
          'Gemini asistente'
        );

        const calls = aiRes.functionCalls;
        const modelContent = aiRes.candidates?.[0]?.content;

        if (!calls || calls.length === 0) {
          finalReply = (aiRes.text ?? '').trim();
          break;
        }

        if (modelContent) {
          contents.push(modelContent as unknown as Record<string, unknown>);
        }

        const responseParts: Array<Record<string, unknown>> = [];
        for (const fc of calls.slice(0, 4)) {
          const callName = String(fc.name || '');
          const callArgs =
            fc.args && typeof fc.args === 'object' ? (fc.args as Record<string, unknown>) : {};
          const toolOutput = await executeRoleTool(callName, callArgs);
          responseParts.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: callName,
              response: toolOutput,
            },
          });
        }

        contents.push({
          role: 'user',
          parts: responseParts,
        });

        if (round === 1) {
          const wrapRes = await withTimeout(
            ai.models.generateContent({
              model: GEMINI_MODEL,
              contents: contents as never,
              config: {
                systemInstruction: `${roleSystemPrompt[effectiveRole]} Resume claramente los resultados obtenidos en español de Perú.`,
              },
            }),
            GEMINI_REQUEST_TIMEOUT_MS,
            'Gemini asistente resumen'
          );
          finalReply = (wrapRes.text ?? '').trim();
        }
      }

      if (!finalReply) {
        finalReply =
          proposedActions.length > 0
            ? 'Preparé esta propuesta con los datos actuales de Yapamas. Revísala y confírmala si deseas continuar.'
            : 'Revisé los datos actuales de Yapamas. ¿Deseas refinar tu búsqueda o probar otra consulta?';
      }

      const latencyMs = Date.now() - startedAt;

      await writeAiLogOnServer(authUser, {
        prefix: 'ast',
        businessId: authUser.uid,
        endpoint: '/api/ia/asistente',
        estado: 'SUCCESS',
        tieneAudio: false,
        itemsDetectados: matchedPublicationsMap.size + proposedActions.length,
        pesoTotalKg: 0,
        latencyMs,
        errorMensaje: '',
      });

      res.json({
        ok: true,
        model: GEMINI_MODEL,
        latencyMs,
        role: effectiveRole,
        allowedTools: ROLE_TOOL_ALLOWLIST[effectiveRole],
        toolsUsed: Array.from(new Set(toolsUsed)),
        reply: finalReply,
        proposedActions,
        matchedItems: Array.from(matchedPublicationsMap.values()).slice(0, 6),
      });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const classified = classifyGeminiError(err, 'assistant');
      console.error('[/api/ia/asistente] Gemini failure:', classified.summary);

      await writeAiLogOnServer(authUser, {
        prefix: 'ast',
        businessId: authUser.uid,
        endpoint: '/api/ia/asistente',
        estado: 'ERROR',
        tieneAudio: false,
        itemsDetectados: 0,
        pesoTotalKg: 0,
        latencyMs,
        errorMensaje: `${classified.errorCode}: ${classified.summary}`,
      });

      res.status(classified.status).json({
        ok: false,
        error: classified.userMessage,
        errorDetail: classified.summary,
        errorCode: classified.errorCode,
        model: GEMINI_MODEL,
        latencyMs,
      });
    }
  });

  // =========================================================================
  // 6. POST /api/notificaciones/donacion-publicada
  // Deterministic ranking of active ollas comunes + Gemini AI explanation & rations
  // =========================================================================
  app.post('/api/notificaciones/donacion-publicada', async (req: Request, res: Response) => {
    let authUser: VerifiedAuthUser;
    try {
      authUser = await extractVerifiedAuth(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
      res.status(401).json({
        ok: false,
        errorCode: code,
        error: code === 'AUTH_REQUIRED' ? 'Debes iniciar sesión.' : 'Token inválido.',
      });
      return;
    }

    const access = await loadVerifiedUserAccess(authUser);
    if (!access.exists || access.estado !== 'ACTIVO' || !access.roles.includes('empresa')) {
      res.status(403).json({
        ok: false,
        errorCode: 'ROLE_FORBIDDEN',
        error: 'Solo cuentas con rol empresa activo pueden notificar donaciones publicadas.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const publicationId = typeof body.publicationId === 'string' ? body.publicationId.trim() : '';
    if (!publicationId || !isValidDocId(publicationId)) {
      res.status(400).json({ ok: false, error: 'publicationId inválido.' });
      return;
    }

    const pubDoc = await fsGetDoc('publications', publicationId, authUser.token).catch(() => null);
    if (!pubDoc) {
      res.status(404).json({ ok: false, error: 'Publicación no encontrada.' });
      return;
    }
    if (String(pubDoc.owner_uid) !== authUser.uid) {
      res.status(403).json({ ok: false, error: 'No eres el propietario de esta publicación.' });
      return;
    }
    if (String(pubDoc.modalidad) !== 'DONACION') {
      res.json({ ok: true, notifiedCount: 0, message: 'Solo las donaciones disparan alertas a ollas comunes.' });
      return;
    }

    const orgDocs = await fsRunQuery(
      'organizations_directory',
      { field: 'estado', op: 'EQUAL', value: 'ACTIVO' },
      50,
      authUser.token
    ).catch(() => []);

    if (orgDocs.length === 0) {
      res.json({ ok: true, notifiedCount: 0, aiUsed: false, rankedOrganizations: [] });
      return;
    }

    const pubLat = Number(pubDoc.lat ?? -12.1118);
    const pubLng = Number(pubDoc.lng ?? -77.0125);
    const pubDistrict = String(pubDoc.district || 'Lima');
    const pubDistrictNorm = normalizeSimpleText(pubDistrict);
    const producto = String(pubDoc.producto || 'Excedente solidario');
    const businessName = String(pubDoc.business_name || 'Comercio Yapamas');
    const cantidadTotal = Math.max(1, Number(pubDoc.cantidad_total ?? 1));
    const unidad = String(pubDoc.unidad || 'kg');
    const pesoUnitarioG = Math.max(10, Number(pubDoc.peso_unitario_g ?? 500));
    const pesoTotalKg = Number(((cantidadTotal * pesoUnitarioG) / 1000).toFixed(2));
    const recogidaHasta = String(pubDoc.recogida_hasta || '20:30');
    const recogidaWindow = `${String(pubDoc.recogida_desde || '18:00')}–${recogidaHasta}`;
    const deterministicRations = Math.max(1, Math.round((pesoTotalKg * 1000) / 300));

    // Shared 100% deterministic priority ranking: proximity (55%) + same district (20%) + beneficiaries (15%) + urgency (10%)
    const scoredOrgs = orgDocs
      .map((docItem) => {
        const d = docItem.data;
        const orgUid = typeof d.org_uid === 'string' && isValidDocId(d.org_uid) ? d.org_uid : docItem.id;
        return scoreOrganizationForDonation({
          pubLat,
          pubLng,
          pubDistrictNorm,
          recogidaHasta,
          pesoTotalKg,
          orgUid,
          orgData: d,
        });
      })
      .filter((o) => isValidDocId(o.org_uid));

    const ranked = sortRankedOrganizationsDeterministically(scoredOrgs).slice(0, 5);

    // Call Gemini to generate tailored explanation & estimated rations for the ranked ollas
    const aiMap = new Map<string, { explicacion_ia: string; raciones_estimadas: number }>();
    let aiUsed = false;

    try {
      const ai = getGeminiClient();
      const prompt = [
        `Donación publicada en Yapamas (Lima, Perú):`,
        `- Comercio: ${businessName} (${pubDistrict})`,
        `- Producto: ${producto}`,
        `- Cantidad: ${cantidadTotal} ${unidad} (~${pesoTotalKg} kg totales)`,
        `- Horario de recogida: ${recogidaWindow}`,
        ``,
        `Ollas comunes seleccionadas por el ranking determinista (en orden de prioridad):`,
        ...ranked.map(
          (o, idx) =>
            `${idx + 1}. org_uid="${o.org_uid}" | Nombre: ${o.nombre} | Distrito: ${o.distrito} | Distancia: ${o.distance_km} km${
              o.ubicacion_aproximada ? ' (ubicación aproximada)' : ''
            } | Beneficiarios padrón: ${o.beneficiarios_padron} | Puntaje determinista: ${o.priority_score}/100`
        ),
        ``,
        `Genera para cada org_uid una explicación clara y respetuosa (1-2 frases en español) indicando por qué se priorizó esta olla común (distancia, urgencia y capacidad de atención) y estima cuántas raciones alimentarias rinde el lote de ~${pesoTotalKg} kg.`,
      ].join('\n');

      const aiRes = await withTimeout(
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt,
          config: {
            systemInstruction:
              'Eres el motor de explicación solidaria de Yapamas en Lima, Perú. Redacta explicaciones breves, concretas y verificables basadas únicamente en el ranking determinista proporcionado y estima raciones realistas (~300g por ración). Responde solo JSON válido.',
            responseMimeType: 'application/json',
            responseSchema: DONATION_PRIORITY_SCHEMA,
          },
        }),
        GEMINI_REQUEST_TIMEOUT_MS,
        'Gemini donacion-publicada'
      );

      const parsed = safeParseAiJson<{
        recomendaciones?: Array<{
          org_uid?: unknown;
          explicacion_ia?: unknown;
          raciones_estimadas?: unknown;
        }>;
      }>(aiRes.text ?? '');

      if (Array.isArray(parsed.recomendaciones)) {
        for (const item of parsed.recomendaciones) {
          const uid = typeof item.org_uid === 'string' ? item.org_uid.trim() : '';
          const exp = typeof item.explicacion_ia === 'string' ? item.explicacion_ia.trim().slice(0, 500) : '';
          const rac = clampNumber(item.raciones_estimadas, 1, 50000, deterministicRations);
          if (uid && exp) {
            aiMap.set(uid, { explicacion_ia: exp, raciones_estimadas: Math.round(rac) });
          }
        }
        aiUsed = aiMap.size > 0;
      }
    } catch (geminiErr) {
      const classified = classifyGeminiError(geminiErr, 'donation');
      console.error('[/api/notificaciones/donacion-publicada] Gemini fallback used:', classified.summary);
    }

    const writes: FsCommitWrite[] = ranked.map((org, idx) => {
      const aiData = aiMap.get(org.org_uid);
      const raciones = aiData?.raciones_estimadas ?? deterministicRations;
      const explicacion =
        aiData?.explicacion_ia ??
        `Prioridad #${idx + 1} por cercanía (${org.distance_km} km${
          org.same_district ? `, mismo distrito ${org.distrito}` : ''
        }) y atención a ${org.beneficiarios_padron} beneficiarios empadronados.`;

      return buildNotificationCommitWrite({
        destino_uid: org.org_uid,
        rol_destino: 'organizacion',
        tipo: 'NUEVA_DONACION_CERCANA',
        titulo: `Nueva donación a ${org.distance_km} km: ${producto}`,
        mensaje: `${businessName} (${pubDistrict}) publicó ${cantidadTotal} ${unidad} (~${pesoTotalKg} kg) para recoger ${recogidaWindow}.`,
        publication_id: publicationId,
        explicacion_ia: explicacion,
        raciones_estimadas: raciones,
        distancia_km: org.distance_km,
      });
    });

    try {
      await fsCommitWrites(writes, authUser.token);
      res.json({
        ok: true,
        notifiedCount: writes.length,
        aiUsed,
        rankedOrganizations: ranked.map((o) => ({
          org_uid: o.org_uid,
          nombre: o.nombre,
          distance_km: o.distance_km,
          priority_score: o.priority_score,
        })),
      });
    } catch (err) {
      console.error('[/api/notificaciones/donacion-publicada] commit failed:', err);
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No pudimos enviar las notificaciones de donación.',
      });
    }
  });

  // =========================================================================
  // 7. POST /api/notificaciones/evento-reserva
  // Notifies both counterparty and requester on CREATED | CANCELLED | PICKED_UP
  // =========================================================================
  app.post('/api/notificaciones/evento-reserva', async (req: Request, res: Response) => {
    let authUser: VerifiedAuthUser;
    try {
      authUser = await extractVerifiedAuth(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
      res.status(401).json({
        ok: false,
        errorCode: code,
        error: code === 'AUTH_REQUIRED' ? 'Debes iniciar sesión.' : 'Token inválido.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const reservationId = typeof body.reservationId === 'string' ? body.reservationId.trim() : '';
    const eventType =
      body.eventType === 'CREATED' || body.eventType === 'CANCELLED' || body.eventType === 'PICKED_UP'
        ? body.eventType
        : null;

    if (!reservationId || !isValidDocId(reservationId) || !eventType) {
      res.status(400).json({ ok: false, error: 'reservationId o eventType inválido.' });
      return;
    }

    const resDoc = await fsGetDoc('reservations', reservationId, authUser.token).catch(() => null);
    if (!resDoc) {
      res.status(404).json({ ok: false, error: 'Reserva no encontrada.' });
      return;
    }

    const ownerUid = String(resDoc.owner_uid || '');
    const requesterUid = String(resDoc.solicitante_uid || '');
    const publicationId = String(resDoc.publication_id || '');
    const itemTitle = String(resDoc.item_title || 'Excedente');
    const businessName = String(resDoc.business_name || 'Comercio');
    const requesterName = String(resDoc.solicitante_nombre || 'Usuario');
    const pickupCode = String(resDoc.codigo_recogida || '');
    const pickupWindow = String(resDoc.pickup_window || 'Hoy');
    const cantidad = Math.max(1, Number(resDoc.cantidad ?? 1));
    const unidad = String(resDoc.unidad || 'unidades');
    const isDonation = String(resDoc.modalidad) === 'DONACION';
    const requesterRole: ServerNotificationRole = isDonation ? 'organizacion' : 'ciudadano';

    const writes: FsCommitWrite[] = [];

    if (eventType === 'CREATED') {
      if (authUser.uid !== requesterUid) {
        res.status(403).json({ ok: false, error: 'Solo el solicitante puede disparar la notificación de creación.' });
        return;
      }

      // 1. Notify requester (ciudadano or organizacion) with pickup code
      writes.push(
        buildNotificationCommitWrite({
          destino_uid: requesterUid,
          rol_destino: requesterRole,
          tipo: 'RESERVA_CONFIRMADA',
          titulo: isDonation
            ? `Reserva de donación confirmada · ${pickupCode}`
            : `Reserva confirmada · Código ${pickupCode}`,
          mensaje: `Reservaste ${cantidad} ${unidad} de ${itemTitle} en ${businessName}. Recoge de ${pickupWindow} mostrando tu código ${pickupCode}.`,
          publication_id: publicationId,
          reservation_id: reservationId,
        })
      );

      // 2. Notify owning empresa
      writes.push(
        buildNotificationCommitWrite({
          destino_uid: ownerUid,
          rol_destino: 'empresa',
          tipo: isDonation ? 'NUEVA_RESERVA_DONACION' : 'NUEVA_RESERVA_VENTA',
          titulo: isDonation
            ? `Una olla común reservó tu donación`
            : `Nueva reserva en tu publicación`,
          mensaje: `${requesterName} reservó ${cantidad} ${unidad} de ${itemTitle} (código ${pickupCode}, ventana ${pickupWindow}).`,
          publication_id: publicationId,
          reservation_id: reservationId,
        })
      );

      // 3. Check if publication stock just hit 0 -> STOCK_AGOTADO alert to empresa
      if (publicationId && isValidDocId(publicationId)) {
        const pubDoc = await fsGetDoc('publications', publicationId, authUser.token).catch(() => null);
        if (pubDoc) {
          const total = Number(pubDoc.cantidad_total ?? 0);
          const reserved = Number(pubDoc.cantidad_reservada ?? 0);
          const delivered = Number(pubDoc.cantidad_entregada ?? 0);
          if (total > 0 && reserved + delivered >= total) {
            writes.push(
              buildNotificationCommitWrite({
                destino_uid: ownerUid,
                rol_destino: 'empresa',
                tipo: 'STOCK_AGOTADO',
                titulo: `Stock agotado: ${itemTitle}`,
                mensaje: `Se reservaron todas las unidades disponibles (${total} ${unidad}) de ${itemTitle}. Confirma las entregas con el código de cada visitante.`,
                publication_id: publicationId,
                reservation_id: reservationId,
              })
            );
          }
        }
      }
    } else if (eventType === 'CANCELLED') {
      if (authUser.uid !== requesterUid) {
        res.status(403).json({ ok: false, error: 'Solo el solicitante puede notificar la cancelación de su reserva.' });
        return;
      }

      writes.push(
        buildNotificationCommitWrite({
          destino_uid: ownerUid,
          rol_destino: 'empresa',
          tipo: 'RESERVA_CANCELADA',
          titulo: `Reserva cancelada · ${pickupCode}`,
          mensaje: `${requesterName} canceló su reserva de ${cantidad} ${unidad} de ${itemTitle}. El stock volvió a quedar disponible en el catálogo.`,
          publication_id: publicationId,
          reservation_id: reservationId,
        })
      );
    } else if (eventType === 'PICKED_UP') {
      const access = await loadVerifiedUserAccess(authUser);
      if (!access.roles.includes('empresa') || authUser.uid !== ownerUid) {
        res.status(403).json({
          ok: false,
          error: 'Solo la empresa dueña puede notificar la confirmación de entrega.',
        });
        return;
      }

      // Notify requester
      writes.push(
        buildNotificationCommitWrite({
          destino_uid: requesterUid,
          rol_destino: requesterRole,
          tipo: 'RECOGIDA_CONFIRMADA',
          titulo: `Recogida confirmada · ${itemTitle}`,
          mensaje: `${businessName} confirmó la entrega de ${cantidad} ${unidad} de ${itemTitle} (código ${pickupCode}). ¡Gracias por rescatar alimentos!`,
          publication_id: publicationId,
          reservation_id: reservationId,
        })
      );

      // Notify empresa
      writes.push(
        buildNotificationCommitWrite({
          destino_uid: ownerUid,
          rol_destino: 'empresa',
          tipo: 'RECOGIDA_CONFIRMADA',
          titulo: `Entrega completada · ${pickupCode}`,
          mensaje: `Confirmaste la entrega de ${cantidad} ${unidad} de ${itemTitle} a ${requesterName}. El rescate ya suma en tu impacto.`,
          publication_id: publicationId,
          reservation_id: reservationId,
        })
      );
    }

    try {
      await fsCommitWrites(writes, authUser.token);
      res.json({ ok: true, notifiedCount: writes.length });
    } catch (err) {
      console.error('[/api/notificaciones/evento-reserva] commit failed:', err);
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No pudimos registrar las notificaciones de reserva.',
      });
    }
  });

  // =========================================================================
  // 8. POST /api/notificaciones/evento-publicacion
  // Notifies empresa + affected requesters on CANCELLED | EXPIRED | EXPIRING_SOON
  // =========================================================================
  app.post('/api/notificaciones/evento-publicacion', async (req: Request, res: Response) => {
    let authUser: VerifiedAuthUser;
    try {
      authUser = await extractVerifiedAuth(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'INVALID_TOKEN';
      res.status(401).json({
        ok: false,
        errorCode: code,
        error: code === 'AUTH_REQUIRED' ? 'Debes iniciar sesión.' : 'Token inválido.',
      });
      return;
    }

    const access = await loadVerifiedUserAccess(authUser);
    if (!access.exists || access.estado !== 'ACTIVO' || !access.roles.includes('empresa')) {
      res.status(403).json({
        ok: false,
        error: 'Solo empresas activas pueden emitir notificaciones sobre sus publicaciones.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const publicationId = typeof body.publicationId === 'string' ? body.publicationId.trim() : '';
    const eventType =
      body.eventType === 'CANCELLED' || body.eventType === 'EXPIRED' || body.eventType === 'EXPIRING_SOON'
        ? body.eventType
        : null;

    if (!publicationId || !isValidDocId(publicationId) || !eventType) {
      res.status(400).json({ ok: false, error: 'publicationId o eventType inválido.' });
      return;
    }

    const pubDoc = await fsGetDoc('publications', publicationId, authUser.token).catch(() => null);
    if (!pubDoc) {
      res.status(404).json({ ok: false, error: 'Publicación no encontrada.' });
      return;
    }
    if (String(pubDoc.owner_uid) !== authUser.uid) {
      res.status(403).json({ ok: false, error: 'No eres el propietario de esta publicación.' });
      return;
    }

    const producto = String(pubDoc.producto || 'Excedente');
    const businessName = String(pubDoc.business_name || 'Comercio');
    const pickupWindow = `${String(pubDoc.recogida_desde || '18:00')}–${String(pubDoc.recogida_hasta || '20:30')}`;
    const isDonation = String(pubDoc.modalidad) === 'DONACION';

    const ownerReservations = await fsRunQuery(
      'reservations',
      { field: 'owner_uid', op: 'EQUAL', value: authUser.uid },
      100,
      authUser.token
    ).catch(() => []);

    const affected = ownerReservations.filter(
      (r) => String(r.data.publication_id) === publicationId && String(r.data.estado) === 'CONFIRMED'
    );

    const writes: FsCommitWrite[] = [];

    // Notify owning empresa
    writes.push(
      buildNotificationCommitWrite({
        destino_uid: authUser.uid,
        rol_destino: 'empresa',
        tipo: 'PUBLICACION_POR_VENCER_O_VENCIDA',
        titulo:
          eventType === 'EXPIRING_SOON'
            ? `Publicación próxima a cerrar: ${producto}`
            : eventType === 'EXPIRED'
            ? `Publicación vencida: ${producto}`
            : `Publicación cancelada: ${producto}`,
        mensaje:
          eventType === 'EXPIRING_SOON'
            ? `Tu publicación "${producto}" cierra ventana ${pickupWindow}. Enviamos recordatorio a ${affected.length} ${affected.length === 1 ? 'reserva activa' : 'reservas activas'}.`
            : `La publicación "${producto}" fue marcada como ${eventType === 'EXPIRED' ? 'vencida' : 'cancelada'} y se notificó a ${affected.length} ${affected.length === 1 ? 'solicitante' : 'solicitantes'}.`,
        publication_id: publicationId,
      })
    );

    // Notify every active reservation holder
    for (const resItem of affected) {
      const targetUid = String(resItem.data.solicitante_uid || '');
      if (!isValidDocId(targetUid)) continue;
      const pickupCode = String(resItem.data.codigo_recogida || '');
      const targetRole: ServerNotificationRole = isDonation ? 'organizacion' : 'ciudadano';

      if (eventType === 'EXPIRING_SOON') {
        writes.push(
          buildNotificationCommitWrite({
            destino_uid: targetUid,
            rol_destino: targetRole,
            tipo: 'RECORDATORIO_RECOGIDA',
            titulo: `Recordatorio de recogida · ${pickupCode}`,
            mensaje: `Recuerda recoger "${producto}" en ${businessName} antes del cierre (${pickupWindow}). Presenta tu código ${pickupCode}.`,
            publication_id: publicationId,
            reservation_id: resItem.id,
          })
        );
      } else {
        writes.push(
          buildNotificationCommitWrite({
            destino_uid: targetUid,
            rol_destino: targetRole,
            tipo: isDonation ? 'DONACION_CANCELADA_O_VENCIDA' : 'PUBLICACION_ACTUALIZADA_O_CANCELADA',
            titulo: isDonation
              ? `Donación ${eventType === 'EXPIRED' ? 'vencida' : 'cancelada'}: ${producto}`
              : `Publicación ${eventType === 'EXPIRED' ? 'vencida' : 'cancelada'}: ${producto}`,
            mensaje: `${businessName} marcó "${producto}" como ${eventType === 'EXPIRED' ? 'vencida' : 'cancelada'}. Tu reserva ${pickupCode} ya no está disponible para recogida.`,
            publication_id: publicationId,
            reservation_id: resItem.id,
          })
        );
      }
    }

    try {
      await fsCommitWrites(writes, authUser.token);
      res.json({ ok: true, notifiedCount: writes.length });
    } catch (err) {
      console.error('[/api/notificaciones/evento-publicacion] commit failed:', err);
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No pudimos emitir las notificaciones de publicación.',
      });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ ok: false, error: 'Endpoint de API no encontrado.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Yapamas server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
