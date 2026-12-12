import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = 'gemini-4-hydrogen';
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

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
}

function loadFirebaseProjectId(): string {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw) as FirebaseAppletConfig;
  if (!parsed.projectId) {
    throw new Error('Missing projectId in firebase-applet-config.json');
  }
  return parsed.projectId;
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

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
    throw new Error('Tu cuenta debe tener el correo verificado para usar el análisis con IA.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
  };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY no está configurada en el servidor. Completa la publicación usando el formulario manual.'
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
    const precioMinSugerido = roundMoney(Math.max(0.5, precioOriginalRef * 0.3)); // 70% discount floor
    const precioMaxSugerido = roundMoney(Math.max(precioMinSugerido, precioOriginalRef * 0.7)); // 30% discount ceiling
    const defaultMid = roundMoney(precioOriginalRef * 0.5); // 50% default discount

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
      return await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: { parts },
        config: {
          systemInstruction:
            'Eres el asistente de visión y audio de Yapamas en Lima, Perú. Analizas fotografías de excedentes alimentarios de comercios locales (panaderías, bodegas, mercados, restaurantes) y opcionalmente una nota de voz del comerciante. Tu trabajo es ÚNICAMENTE generar un borrador estructurado para revisión humana: separa cada producto distinto visible o mencionado en un elemento diferente de `items`, estima el peso unitario en gramos y el peso total en kilogramos con realismo, y sugiere un precio recuperativo en soles (S/) acotado estrictamente entre 30% y 70% de descuento sobre el precio original referencial. Si el audio menciona cantidades, precios, horarios o que desea donar, prioriza esos datos del comerciante. Responde únicamente JSON válido siguiendo el esquema.',
          responseMimeType: 'application/json',
          responseSchema: ANALYSIS_RESPONSE_SCHEMA,
        },
      });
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

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'yapamas-api' });
  });

  app.post('/api/ia/analizar-foto', async (req: Request, res: Response) => {
    const startedAt = Date.now();

    // 1. Strict server-side Firebase ID token verification (guests CANNOT call AI endpoints)
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        ok: false,
        fallbackToManual: false,
        error: 'Debes iniciar sesión para utilizar el análisis con IA.',
        errorCode: 'AUTH_REQUIRED',
      });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    try {
      await verifyFirebaseIdToken(token);
    } catch (authErr) {
      res.status(401).json({
        ok: false,
        fallbackToManual: false,
        error:
          authErr instanceof Error
            ? authErr.message
            : 'No pudimos verificar tu sesión de Firebase.',
        errorCode: 'INVALID_TOKEN',
      });
      return;
    }

    // 2. Validate request body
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
    const businessName =
      typeof body.businessName === 'string' ? body.businessName.trim().slice(0, 120) : 'Comercio local';
    const businessRubro =
      typeof body.businessRubro === 'string' ? body.businessRubro.trim().slice(0, 80) : 'Alimentos';
    const district =
      typeof body.district === 'string' ? body.district.trim().slice(0, 80) : 'Lima';

    // 3. Call Gemini multimodal (photo + optional audio) with responseSchema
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
      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('Gemini devolvió una respuesta vacía.');
      }

      const parsed = JSON.parse(rawText) as {
        resumen_general?: unknown;
        transcripcion_audio?: unknown;
        items?: RawGeminiItem[];
      };

      const items = sanitizeDetectedItems(Array.isArray(parsed.items) ? parsed.items : []);
      const latencyMs = Date.now() - startedAt;

      if (items.length === 0) {
        res.status(422).json({
          ok: false,
          fallbackToManual: true,
          error:
            'No identificamos alimentos claros en esta fotografía. Puedes registrar tu excedente en el formulario manual.',
          errorCode: 'NO_ITEMS_DETECTED',
          model: GEMINI_MODEL,
          latencyMs,
          tieneAudio: hasAudio,
        });
        return;
      }

      const pesoTotalKg = Number(
        items.reduce((sum, item) => sum + item.peso_total_estimado_kg, 0).toFixed(2)
      );

      res.json({
        ok: true,
        model: GEMINI_MODEL,
        latencyMs,
        tieneAudio: hasAudio,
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
      const rawMessage = err instanceof Error ? err.message : 'Error inesperado al contactar Gemini.';
      const status =
        rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('PERMISSION_DENIED')
          ? 502
          : rawMessage.includes('RESOURCE_EXHAUSTED') || rawMessage.includes('429')
          ? 429
          : 502;

      const userFriendlyError = rawMessage.includes('GEMINI_API_KEY')
        ? 'El servicio de IA no está configurado en este entorno. Usa el formulario manual para publicar.'
        : rawMessage.includes('RESOURCE_EXHAUSTED') || rawMessage.includes('429')
        ? 'Se alcanzó el límite temporal de consultas de Gemini. Usa el formulario manual mientras tanto.'
        : rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('PERMISSION_DENIED')
        ? 'La clave de Gemini API no es válida o no tiene permisos. Verifica Settings > Secrets o usa el formulario manual.'
        : 'No pudimos analizar la foto con Gemini en este momento. Se habilitó el formulario manual.';

      console.error('[/api/ia/analizar-foto] Gemini failure:', rawMessage);

      res.status(status).json({
        ok: false,
        fallbackToManual: true,
        error: userFriendlyError,
        errorDetail: rawMessage.slice(0, 260),
        errorCode: status === 429 ? 'QUOTA_EXHAUSTED' : 'GEMINI_ERROR',
        model: GEMINI_MODEL,
        latencyMs,
        tieneAudio: hasAudio,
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
