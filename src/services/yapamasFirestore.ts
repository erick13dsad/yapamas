import { signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  deleteField,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { IMAGES, LIMA_DISTRICTS } from '../data/mockData';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  storage,
} from '../firebase';
import type {
  AiLogRecord,
  FoodCategory,
  GrantedUserRole,
  ImpactBreakdown,
  ImpactMetrics,
  ImpactRecentEvent,
  ManagedEntity,
  MidisLookupResult,
  MidisOllaRecord,
  MidisPadronStats,
  PublicationMode,
  Reservation,
  SurplusItem,
  UserProfile,
} from '../types/yapamas';
import {
  normalizeMidisCode,
  normalizeMidisText,
  normalizeUbigeoString,
} from '../utils/midisSanitizer';

export interface BusinessRecord {
  id: string;
  owner_uid: string;
  nombre: string;
  rubro: string;
  distrito: string;
  direccion: string;
  lat: number;
  lng: number;
  ubicacion_confirmada: boolean;
  declaracion_responsabilidad: boolean;
  estado: 'ACTIVO' | 'REVOCADO';
}

export interface OrganizationRecord {
  id: string;
  owner_uid: string;
  codigo_olla_comun: string;
  nombre: string;
  distrito: string;
  direccion: string;
  ubigeo: string;
  beneficiarios_padron: number;
  lat: number;
  lng: number;
  ubicacion_confirmada: boolean;
  ubicacion_aproximada: boolean;
  declaracion_representante: boolean;
  estado: 'ACTIVO' | 'REVOCADO';
}

export interface ManualPublicationInput {
  producto: string;
  categoria: FoodCategory;
  categoria_label: string;
  modalidad: PublicationMode;
  unidad: string;
  cantidad_total: number;
  peso_unitario_g: number;
  precio_original: number;
  precio_recuperativo: number;
  recogida_desde: string;
  recogida_hasta: string;
  foto_url: string;
  declaracion_conservacion: boolean;
}

const DEFAULT_IMAGES_BY_CATEGORY: Record<FoodCategory, string> = {
  panaderia: IMAGES.panFrances,
  frutas: IMAGES.canastaFrutas,
  comidas: IMAGES.menuCriollo,
  lacteos: IMAGES.quesoYogurt,
};

function clampStr(value: string, max: number, fallback = ''): string {
  const clean = value.trim();
  if (!clean) return fallback;
  return clean.slice(0, max);
}

function getDistrictCoords(district: string): { lat: number; lng: number; ubigeo: string } {
  const normTarget = normalizeMidisText(district);
  const match = LIMA_DISTRICTS.find((d) => normalizeMidisText(d.name) === normTarget);
  return match
    ? { lat: match.lat, lng: match.lng, ubigeo: String(match.ubigeo) }
    : { lat: -12.1118, lng: -77.0125, ubigeo: '150141' };
}

export function mapMidisPadronDoc(
  docId: string,
  data: Record<string, unknown>
): MidisOllaRecord {
  const codigo = normalizeMidisCode(data.codigo_olla_comun ?? docId);
  const ubigeo = normalizeUbigeoString(data.ubigeo ?? '150141');
  return {
    codigo_olla_comun: codigo,
    nombre: String(data.nombre ?? 'Olla Común'),
    nombre_normalizado: data.nombre_normalizado ? String(data.nombre_normalizado) : undefined,
    distrito: String(data.distrito ?? 'Lima'),
    distrito_normalizado: data.distrito_normalizado ? String(data.distrito_normalizado) : undefined,
    departamento: data.departamento ? String(data.departamento) : 'LIMA',
    provincia: data.provincia ? String(data.provincia) : 'LIMA',
    direccion: String(data.direccion ?? ''),
    ubigeo,
    estado: data.estado === 'INACTIVO' ? 'INACTIVO' : 'ACTIVO',
    beneficiarios_padron: Math.max(1, Number(data.beneficiarios_padron ?? 1)),
    lat: typeof data.lat === 'number' ? data.lat : null,
    lng: typeof data.lng === 'number' ? data.lng : null,
    ubicacion_aproximada: Boolean(data.ubicacion_aproximada ?? true),
    fuente: data.fuente ? String(data.fuente) : 'Padrón MIDIS',
    importado_en: data.importado_en ? String(data.importado_en) : undefined,
    reclamado_por_uid:
      typeof data.reclamado_por_uid === 'string' && data.reclamado_por_uid.length > 0
        ? data.reclamado_por_uid
        : null,
    revocada_por_admin: Boolean(data.revocada_por_admin ?? false),
  };
}

export async function lookupMidisOllaByCode(rawCode: string): Promise<MidisLookupResult> {
  const code = normalizeMidisCode(rawCode);
  if (code.length < 3) {
    return {
      status: 'not_found',
      record: null,
      message: 'Ingresa un código MIDIS válido (ej. X1501410001).',
    };
  }

  try {
    const snap = await getDoc(doc(db, 'midis_ollas_padron', code));
    if (!snap.exists()) {
      return {
        status: 'not_found',
        record: null,
        message:
          'No encontramos ese código en el padrón MIDIS de Firestore. Verifica el código o solicita al administrador importar el padrón.',
      };
    }

    const record = mapMidisPadronDoc(snap.id, snap.data());

    if (record.estado !== 'ACTIVO') {
      return {
        status: 'inactive',
        record,
        message: 'Esta olla común figura como INACTIVA en el padrón MIDIS y no puede registrarse.',
      };
    }

    if (record.revocada_por_admin) {
      return {
        status: 'revoked',
        record,
        message:
          'Este código fue revocado por administración. Solicita revisión al administrador para rehabilitarlo.',
      };
    }

    if (record.reclamado_por_uid) {
      return {
        status: 'already_claimed',
        record,
        message:
          'Este código ya fue reclamado por otra cuenta. No se permiten registros duplicados con el mismo código MIDIS.',
      };
    }

    return {
      status: 'available',
      record,
      message: 'Olla común ACTIVA y disponible para vinculación con el padrón MIDIS.',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `midis_ollas_padron/${code}`);
  }
}

export async function searchMidisOllasByDistrict(
  district: string,
  nameQuery = ''
): Promise<MidisOllaRecord[]> {
  const normDistrict = normalizeMidisText(district);
  if (!normDistrict) return [];

  try {
    const q = query(
      collection(db, 'midis_ollas_padron'),
      where('estado', '==', 'ACTIVO'),
      where('distrito_normalizado', '==', normDistrict),
      limit(60)
    );
    const snap = await getDocs(q);
    const normName = normalizeMidisText(nameQuery);

    const results: MidisOllaRecord[] = [];
    snap.forEach((d) => {
      const rec = mapMidisPadronDoc(d.id, d.data());
      if (
        !normName ||
        normalizeMidisText(rec.nombre).includes(normName) ||
        rec.codigo_olla_comun.includes(normName)
      ) {
        results.push(rec);
      }
    });
    return results.slice(0, 15);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'midis_ollas_padron');
  }
}

export async function loadMidisPadronStats(): Promise<MidisPadronStats> {
  try {
    const colRef = collection(db, 'midis_ollas_padron');
    const [totalCountSnap, claimedCountSnap, revokedCountSnap, sampleSnap] = await Promise.all([
      getCountFromServer(colRef),
      getCountFromServer(query(colRef, where('reclamado_por_uid', '!=', null))),
      getCountFromServer(query(colRef, where('revocada_por_admin', '==', true))),
      getDocs(query(colRef, where('estado', '==', 'ACTIVO'), limit(8))),
    ]);

    const sample: MidisOllaRecord[] = [];
    sampleSnap.forEach((d) => {
      sample.push(mapMidisPadronDoc(d.id, d.data()));
    });

    return {
      totalImported: totalCountSnap.data().count,
      totalClaimed: claimedCountSnap.data().count,
      totalRevoked: revokedCountSnap.data().count,
      sample,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'midis_ollas_padron');
  }
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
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

function formatFirestoreDate(val: unknown): string {
  if (val instanceof Timestamp) {
    const d = val.toDate();
    return d.toLocaleDateString('es-PE', { day: '2-digit', month: 'short' }) +
      ' · ' +
      d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return 'Reciente';
}

function generatePickupCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `YAP-${suffix}`;
}

export function isBootstrappedAdminEmail(email?: string | null): boolean {
  return Boolean(email && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase());
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  return signOut(auth);
}

export async function loadUserProfileBundle(uid: string): Promise<{
  profile: UserProfile | null;
  business: BusinessRecord | null;
  organization: OrganizationRecord | null;
  isAdmin: boolean;
}> {
  let userSnap;
  try {
    userSnap = await getDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }

  let isAdminFlag = isBootstrappedAdminEmail(auth.currentUser?.email);
  if (!isAdminFlag) {
    try {
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      isAdminFlag = adminSnap.exists();
    } catch {
      isAdminFlag = false;
    }
  }

  if (!userSnap.exists()) {
    return { profile: null, business: null, organization: null, isAdmin: isAdminFlag };
  }

  const u = userSnap.data();
  let business: BusinessRecord | null = null;
  let organization: OrganizationRecord | null = null;

  try {
    const bizSnap = await getDoc(doc(db, 'businesses', uid));
    if (bizSnap.exists()) {
      const b = bizSnap.data();
      business = {
        id: bizSnap.id,
        owner_uid: String(b.owner_uid),
        nombre: String(b.nombre),
        rubro: String(b.rubro),
        distrito: String(b.distrito),
        direccion: String(b.direccion),
        lat: Number(b.lat),
        lng: Number(b.lng),
        ubicacion_confirmada: Boolean(b.ubicacion_confirmada),
        declaracion_responsabilidad: Boolean(b.declaracion_responsabilidad ?? true),
        estado: b.estado === 'REVOCADO' ? 'REVOCADO' : 'ACTIVO',
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `businesses/${uid}`);
  }

  try {
    const orgSnap = await getDoc(doc(db, 'organizations', uid));
    if (orgSnap.exists()) {
      const o = orgSnap.data();
      const ubicacionConfirmada =
        typeof o.ubicacion_confirmada === 'boolean'
          ? o.ubicacion_confirmada
          : typeof o.ubicacion_aproximada === 'boolean'
          ? !o.ubicacion_aproximada
          : false;
      const ubicacionAproximada =
        typeof o.ubicacion_aproximada === 'boolean'
          ? o.ubicacion_aproximada
          : !ubicacionConfirmada;
      organization = {
        id: orgSnap.id,
        owner_uid: String(o.owner_uid),
        codigo_olla_comun: String(o.codigo_olla_comun),
        nombre: String(o.nombre),
        distrito: String(o.distrito),
        direccion: String(o.direccion),
        ubigeo: String(o.ubigeo),
        beneficiarios_padron: Number(o.beneficiarios_padron),
        lat: Number(o.lat),
        lng: Number(o.lng),
        ubicacion_confirmada: ubicacionConfirmada,
        ubicacion_aproximada: ubicacionAproximada,
        declaracion_representante: Boolean(o.declaracion_representante),
        estado: o.estado === 'REVOCADO' ? 'REVOCADO' : 'ACTIVO',
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `organizations/${uid}`);
  }

  const parsedRoles: GrantedUserRole[] = ['ciudadano'];
  if (Array.isArray(u.roles)) {
    if (u.roles.includes('empresa') && business?.estado === 'ACTIVO') {
      parsedRoles.push('empresa');
    } else if (u.roles.includes('organizacion') && organization?.estado === 'ACTIVO') {
      parsedRoles.push('organizacion');
    }
  }

  const profile: UserProfile = {
    uid: String(u.uid),
    nombre: String(u.nombre),
    email: String(u.email),
    fotoUrl: typeof u.foto_url === 'string' ? u.foto_url : '',
    roles: parsedRoles,
    distrito: String(u.distrito),
    estado: u.estado === 'REVOCADO' ? 'REVOCADO' : 'ACTIVO',
    comercioNombre: business?.estado === 'ACTIVO' ? business.nombre : undefined,
    comercioRuc: business?.estado === 'ACTIVO' ? business.rubro : undefined,
    comercioDireccion: business?.estado === 'ACTIVO' ? business.direccion : undefined,
    comercioLat: business?.estado === 'ACTIVO' ? business.lat : undefined,
    comercioLng: business?.estado === 'ACTIVO' ? business.lng : undefined,
    ollaCodigo: organization?.estado === 'ACTIVO' ? organization.codigo_olla_comun : undefined,
    ollaNombre: organization?.estado === 'ACTIVO' ? organization.nombre : undefined,
    ollaDireccion: organization?.estado === 'ACTIVO' ? organization.direccion : undefined,
    ollaBeneficiarios: organization?.estado === 'ACTIVO' ? organization.beneficiarios_padron : undefined,
    ollaLat: organization?.estado === 'ACTIVO' ? organization.lat : undefined,
    ollaLng: organization?.estado === 'ACTIVO' ? organization.lng : undefined,
    ollaUbicacionConfirmada:
      organization?.estado === 'ACTIVO' ? organization.ubicacion_confirmada : undefined,
    ollaUbicacionAproximada:
      organization?.estado === 'ACTIVO' ? organization.ubicacion_aproximada : undefined,
  };

  return { profile, business, organization, isAdmin: isAdminFlag };
}

export interface RegisterCitizenInput {
  uid: string;
  nombre: string;
  email: string;
  distrito: string;
  fotoUrl?: string;
}

/**
 * Registration ALWAYS creates a citizen-only account (`roles: ['ciudadano']`).
 * No role parameter is accepted from the client.
 */
export async function registerCitizenProfileInFirestore(
  input: RegisterCitizenInput
): Promise<void> {
  const userRef = doc(db, 'users', input.uid);
  try {
    await setDoc(userRef, {
      uid: input.uid,
      nombre: clampStr(input.nombre, 120, 'Ciudadano Yapamas'),
      email: clampStr(input.email, 160, 'usuario@yapamas.pe'),
      foto_url: clampStr(input.fotoUrl || '', 500, ''),
      roles: ['ciudadano'],
      distrito: clampStr(input.distrito, 80, 'Surquillo'),
      estado: 'ACTIVO',
      creado_en: serverTimestamp(),
      actualizado_en: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${input.uid}`);
  }
}

/**
 * Users can ONLY edit their basic citizen profile fields (nombre, distrito, foto_url).
 * Firestore Security Rules strictly block edits to roles or estado.
 */
export async function updateBasicCitizenProfileInFirestore(
  uid: string,
  input: { nombre: string; distrito: string; fotoUrl: string }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      nombre: clampStr(input.nombre, 120, 'Ciudadano Yapamas'),
      distrito: clampStr(input.distrito, 80, 'Surquillo'),
      foto_url: clampStr(input.fotoUrl || '', 500, ''),
      actualizado_en: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function uploadPublicationPhoto(
  uid: string,
  file: File,
  fallbackCategory: FoodCategory
): Promise<{ url: string; uploadedToStorage: boolean }> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
  const storageRef = ref(storage, `publications/${uid}/${Date.now()}_${safeName}`);
  try {
    await uploadBytes(storageRef, file, { contentType: file.type || 'image/jpeg' });
    const url = await getDownloadURL(storageRef);
    return { url, uploadedToStorage: true };
  } catch (err) {
    console.warn('Storage upload fallback triggered:', err);
    return {
      url: DEFAULT_IMAGES_BY_CATEGORY[fallbackCategory],
      uploadedToStorage: false,
    };
  }
}

export function mapPublicationDocToSurplusItem(
  docId: string,
  data: Record<string, unknown>,
  refDistrict = 'Surquillo',
  refOrigin?: { lat: number; lng: number } | null
): SurplusItem {
  const refCoords =
    refOrigin && Number.isFinite(refOrigin.lat) && Number.isFinite(refOrigin.lng)
      ? refOrigin
      : getDistrictCoords(refDistrict);
  const lat = Number(data.lat ?? -12.1118);
  const lng = Number(data.lng ?? -77.0125);
  const totalQty = Number(data.cantidad_total ?? 1);
  const reservedQty = Number(data.cantidad_reservada ?? 0);
  const deliveredQty = Number(data.cantidad_entregada ?? 0);
  const availableQty = Math.max(0, totalQty - reservedQty - deliveredQty);
  const orig = Number(data.precio_original ?? 0);
  const rec = Number(data.precio_recuperativo ?? 0);
  const mode = (data.modalidad === 'DONACION' ? 'DONACION' : 'VENTA') as PublicationMode;
  const discount =
    mode === 'DONACION'
      ? 100
      : orig > 0
      ? Math.max(0, Math.min(100, Math.round(((orig - rec) / orig) * 100)))
      : 0;
  const weightG = Number(data.peso_unitario_g ?? 500);
  const distanceKm = haversineKm(refCoords.lat, refCoords.lng, lat, lng);
  const category = (
    ['panaderia', 'frutas', 'comidas', 'lacteos'].includes(String(data.categoria))
      ? data.categoria
      : 'panaderia'
  ) as FoodCategory;

  const from = String(data.recogida_desde || '18:00');
  const to = String(data.recogida_hasta || '20:00');
  const unit = String(data.unidad || 'unidades');
  const producto = String(data.producto || 'Excedente');

  return {
    id: docId,
    businessId: String(data.business_id || ''),
    businessName: String(data.business_name || 'Comercio local'),
    district: String(data.district || 'Surquillo'),
    address: String(data.address || 'Lima Metropolitana'),
    distanceKm: Math.max(0.2, distanceKm),
    lat,
    lng,
    title: producto,
    category,
    categoryLabel: String(data.categoria_label || 'Alimentos'),
    mode,
    unit,
    totalQty,
    availableQty,
    unitWeightG: weightG,
    originalPrice: orig,
    recuperativePrice: rec,
    discountPercent: discount,
    pickupWindow: `${from}–${to}`,
    imageUrl: String(data.foto_url || DEFAULT_IMAGES_BY_CATEGORY[category]),
    imageAlt: producto,
    status: (data.estado as SurplusItem['status']) || 'AVAILABLE',
    priorityLabel:
      mode === 'DONACION' ? `${distanceKm <= 1.2 ? 'Cercano' : data.district} · ${Math.max(0.2, distanceKm)} km` : undefined,
    estimatedRations:
      mode === 'DONACION' ? Math.max(1, Math.round((totalQty * weightG) / 300)) : undefined,
    rationAssumption:
      mode === 'DONACION'
        ? 'Estimación referencial: ~300 g por ración alimentaria.'
        : undefined,
    aiExplanation:
      mode === 'DONACION'
        ? `Disponible en ${String(data.district || 'Lima')} (${Math.max(0.2, distanceKm)} km) para recogida directa en tienda.`
        : undefined,
  };
}

export function mapReservationDoc(docId: string, data: Record<string, unknown>): Reservation {
  return {
    id: docId,
    itemId: String(data.publication_id || ''),
    itemTitle: String(data.item_title || ''),
    businessName: String(data.business_name || ''),
    address: String(data.address || ''),
    district: String(data.district || ''),
    pickupWindow: String(data.pickup_window || ''),
    requesterName: String(data.solicitante_nombre || 'Usuario'),
    requesterType: data.tipo === 'ORGANIZACION' ? 'ORGANIZACION' : 'CIUDADANO',
    quantity: Number(data.cantidad ?? 1),
    unitLabel: String(data.unidad || 'u.'),
    totalPrice: Number(data.precio_total ?? 0),
    mode: data.modalidad === 'DONACION' ? 'DONACION' : 'VENTA',
    pickupCode: String(data.codigo_recogida || 'YAP-0000'),
    status:
      data.estado === 'PICKED_UP'
        ? 'PICKED_UP'
        : data.estado === 'CANCELLED'
        ? 'CANCELLED'
        : 'CONFIRMED',
    createdAt: formatFirestoreDate(data.creado_en),
  };
}

export async function getPublicPublicationById(
  publicationId: string,
  refDistrict = 'Surquillo'
): Promise<SurplusItem | null> {
  const cleanId = publicationId.trim();
  if (!cleanId) return null;
  try {
    const pubSnap = await getDoc(doc(db, 'public_publications', cleanId));
    if (pubSnap.exists()) {
      const data = pubSnap.data();
      if (data.estado === 'AVAILABLE') {
        return mapPublicationDocToSurplusItem(pubSnap.id, data, refDistrict);
      }
    }
    if (auth.currentUser) {
      const authSnap = await getDoc(doc(db, 'publications', cleanId));
      if (authSnap.exists()) {
        return mapPublicationDocToSurplusItem(authSnap.id, authSnap.data(), refDistrict);
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Mirrors any pre-existing Etapa 2 publications & businesses into the
 * PII-free `public_publications` and `public_businesses` collections so
 * unauthenticated visitors immediately see AVAILABLE offers on "/".
 */
export async function syncPublicProjectionsForSignedInUser(
  uid: string,
  isAdmin: boolean
): Promise<void> {
  try {
    const pubQuery = isAdmin
      ? query(collection(db, 'publications'), where('estado', 'in', ['AVAILABLE', 'RESERVED']), limit(50))
      : query(collection(db, 'publications'), where('owner_uid', '==', uid), limit(50));

    const bizQuery = isAdmin
      ? query(collection(db, 'businesses'), where('estado', '==', 'ACTIVO'), limit(50))
      : query(collection(db, 'businesses'), where('owner_uid', '==', uid), limit(10));

    const [pubsSnap, bizSnap] = await Promise.all([getDocs(pubQuery), getDocs(bizQuery)]);

    const batch = writeBatch(db);
    let pendingWrites = 0;

    for (const bDoc of bizSnap.docs) {
      const existingPubBiz = await getDoc(doc(db, 'public_businesses', bDoc.id));
      if (!existingPubBiz.exists()) {
        const b = bDoc.data();
        batch.set(doc(db, 'public_businesses', bDoc.id), {
          nombre: String(b.nombre),
          rubro: String(b.rubro),
          distrito: String(b.distrito),
          direccion: String(b.direccion),
          lat: Number(b.lat),
          lng: Number(b.lng),
          estado: b.estado === 'REVOCADO' ? 'REVOCADO' : 'ACTIVO',
          actualizado_en: serverTimestamp(),
        });
        pendingWrites += 1;
      }
    }

    for (const pDoc of pubsSnap.docs) {
      const existingPub = await getDoc(doc(db, 'public_publications', pDoc.id));
      if (!existingPub.exists()) {
        const p = pDoc.data();
        batch.set(doc(db, 'public_publications', pDoc.id), {
          business_id: String(p.business_id),
          business_name: String(p.business_name),
          district: String(p.district),
          address: String(p.address),
          lat: Number(p.lat),
          lng: Number(p.lng),
          producto: String(p.producto),
          categoria: String(p.categoria),
          categoria_label: String(p.categoria_label),
          modalidad: p.modalidad === 'DONACION' ? 'DONACION' : 'VENTA',
          unidad: String(p.unidad),
          cantidad_total: Number(p.cantidad_total),
          cantidad_reservada: Number(p.cantidad_reservada),
          cantidad_entregada: Number(p.cantidad_entregada),
          peso_unitario_g: Number(p.peso_unitario_g),
          precio_original: Number(p.precio_original),
          precio_recuperativo: Number(p.precio_recuperativo),
          recogida_desde: String(p.recogida_desde),
          recogida_hasta: String(p.recogida_hasta),
          foto_url: String(p.foto_url || ''),
          estado: String(p.estado || 'AVAILABLE'),
          actualizado_en: serverTimestamp(),
        });
        pendingWrites += 1;
      }
    }

    if (pendingWrites > 0) {
      await batch.commit();
    }
  } catch (err) {
    console.warn('Public catalog projection sync skipped:', err);
  }
}

export async function createManualPublicationInFirestore(
  ownerUid: string,
  business: BusinessRecord,
  input: ManualPublicationInput
): Promise<string> {
  const pubRef = doc(collection(db, 'publications'));
  const publicPubRef = doc(db, 'public_publications', pubRef.id);
  const orig = Math.max(0, Math.min(5000, Number(input.precio_original || 0)));
  const rec =
    input.modalidad === 'DONACION'
      ? 0
      : Math.max(0, Math.min(orig, Number(input.precio_recuperativo || 0)));

  const commonPublicFields = {
    business_id: business.id,
    business_name: clampStr(business.nombre, 120, 'Comercio'),
    district: clampStr(business.distrito, 80, 'Surquillo'),
    address: clampStr(business.direccion, 200, 'Lima'),
    lat: business.lat,
    lng: business.lng,
    producto: clampStr(input.producto, 140, 'Excedente del día'),
    categoria: input.categoria,
    categoria_label: clampStr(input.categoria_label, 60, 'Alimentos'),
    modalidad: input.modalidad,
    unidad: clampStr(input.unidad, 30, 'unidades'),
    cantidad_total: Math.max(1, Math.min(5000, Math.floor(Number(input.cantidad_total || 1)))),
    cantidad_reservada: 0,
    cantidad_entregada: 0,
    peso_unitario_g: Math.max(10, Math.min(50000, Math.floor(Number(input.peso_unitario_g || 500)))),
    precio_original: orig,
    precio_recuperativo: rec,
    recogida_desde: clampStr(input.recogida_desde, 10, '18:00'),
    recogida_hasta: clampStr(input.recogida_hasta, 10, '20:30'),
    foto_url: clampStr(
      input.foto_url || DEFAULT_IMAGES_BY_CATEGORY[input.categoria],
      1000,
      DEFAULT_IMAGES_BY_CATEGORY[input.categoria]
    ),
    estado: 'AVAILABLE' as const,
    actualizado_en: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(pubRef, {
    ...commonPublicFields,
    owner_uid: ownerUid,
    declaracion_conservacion: true,
    creado_en: serverTimestamp(),
  });
  batch.set(publicPubRef, commonPublicFields);

  try {
    await batch.commit();
    return pubRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `publications/${pubRef.id}`);
  }
}

export async function seedSamplePublicationsInFirestore(
  ownerUid: string,
  business: BusinessRecord
): Promise<{ total: number; donationIds: string[] }> {
  const samples: ManualPublicationInput[] = [
    {
      producto: 'Pack Pan Francés (12 u.)',
      categoria: 'panaderia',
      categoria_label: 'Panadería',
      modalidad: 'VENTA',
      unidad: 'packs',
      cantidad_total: 6,
      peso_unitario_g: 540,
      precio_original: 15.0,
      precio_recuperativo: 7.5,
      recogida_desde: '19:00',
      recogida_hasta: '21:00',
      foto_url: IMAGES.panFrances,
      declaracion_conservacion: true,
    },
    {
      producto: 'Canasta Frutas de Estación (2 kg)',
      categoria: 'frutas',
      categoria_label: 'Frutas y Verduras',
      modalidad: 'VENTA',
      unidad: 'canastas',
      cantidad_total: 4,
      peso_unitario_g: 2000,
      precio_original: 18.0,
      precio_recuperativo: 9.0,
      recogida_desde: '18:30',
      recogida_hasta: '20:30',
      foto_url: IMAGES.canastaFrutas,
      declaracion_conservacion: true,
    },
    {
      producto: 'Menú Criollo: Arroz c/ Pollo',
      categoria: 'comidas',
      categoria_label: 'Comida Preparada',
      modalidad: 'VENTA',
      unidad: 'porciones',
      cantidad_total: 3,
      peso_unitario_g: 480,
      precio_original: 22.0,
      precio_recuperativo: 10.0,
      recogida_desde: '16:00',
      recogida_hasta: '18:00',
      foto_url: IMAGES.menuCriollo,
      declaracion_conservacion: true,
    },
    {
      producto: 'Pack Yogurt Natural y Queso Fresco',
      categoria: 'lacteos',
      categoria_label: 'Lácteos',
      modalidad: 'VENTA',
      unidad: 'packs',
      cantidad_total: 5,
      peso_unitario_g: 750,
      precio_original: 24.0,
      precio_recuperativo: 11.0,
      recogida_desde: '19:00',
      recogida_hasta: '21:00',
      foto_url: IMAGES.quesoYogurt,
      declaracion_conservacion: true,
    },
    {
      producto: 'Pan francés del día (12 kg)',
      categoria: 'panaderia',
      categoria_label: 'Panadería',
      modalidad: 'DONACION',
      unidad: 'kg',
      cantidad_total: 12,
      peso_unitario_g: 1000,
      precio_original: 60.0,
      precio_recuperativo: 0,
      recogida_desde: '19:00',
      recogida_hasta: '21:00',
      foto_url: IMAGES.panExcedente,
      declaracion_conservacion: true,
    },
    {
      producto: 'Frutas y verduras surtidas (15 kg)',
      categoria: 'frutas',
      categoria_label: 'Frutas y Verduras',
      modalidad: 'DONACION',
      unidad: 'kg',
      cantidad_total: 15,
      peso_unitario_g: 1000,
      precio_original: 72.0,
      precio_recuperativo: 0,
      recogida_desde: '18:30',
      recogida_hasta: '20:30',
      foto_url: IMAGES.canastaFrutas,
      declaracion_conservacion: true,
    },
  ];

  const batch = writeBatch(db);
  batch.set(doc(db, 'public_businesses', business.id), {
    nombre: clampStr(business.nombre, 120, 'Panadería El Trigal'),
    rubro: clampStr(business.rubro || 'Panadería', 80, 'Panadería'),
    distrito: clampStr(business.distrito, 80, 'Surquillo'),
    direccion: clampStr(business.direccion, 200, 'Jr. Dante 420, Surquillo'),
    lat: business.lat,
    lng: business.lng,
    estado: business.estado,
    actualizado_en: serverTimestamp(),
  });

  const donationIds: string[] = [];

  for (const s of samples) {
    const refDoc = doc(collection(db, 'publications'));
    const publicRefDoc = doc(db, 'public_publications', refDoc.id);
    if (s.modalidad === 'DONACION') {
      donationIds.push(refDoc.id);
    }
    const commonPublic = {
      business_id: business.id,
      business_name: clampStr(business.nombre, 120, 'Panadería El Trigal'),
      district: clampStr(business.distrito, 80, 'Surquillo'),
      address: clampStr(business.direccion, 200, 'Jr. Dante 420, Surquillo'),
      lat: business.lat,
      lng: business.lng,
      producto: s.producto,
      categoria: s.categoria,
      categoria_label: s.categoria_label,
      modalidad: s.modalidad,
      unidad: s.unidad,
      cantidad_total: s.cantidad_total,
      cantidad_reservada: 0,
      cantidad_entregada: 0,
      peso_unitario_g: s.peso_unitario_g,
      precio_original: s.precio_original,
      precio_recuperativo: s.precio_recuperativo,
      recogida_desde: s.recogida_desde,
      recogida_hasta: s.recogida_hasta,
      foto_url: s.foto_url,
      estado: 'AVAILABLE' as const,
      actualizado_en: serverTimestamp(),
    };

    batch.set(refDoc, {
      ...commonPublic,
      owner_uid: ownerUid,
      declaracion_conservacion: true,
      creado_en: serverTimestamp(),
    });
    batch.set(publicRefDoc, commonPublic);
  }

  try {
    await batch.commit();
    return { total: samples.length, donationIds };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'publications');
  }
}

export async function reservePublicationTransaction(
  publicationId: string,
  requestedQty: number,
  user: UserProfile
): Promise<Reservation> {
  if (!auth.currentUser) {
    throw new Error('Debes iniciar sesión para realizar una reserva.');
  }

  const pubRef = doc(db, 'publications', publicationId);
  const publicPubRef = doc(db, 'public_publications', publicationId);
  const resId = `${publicationId}_${user.uid}`;
  const resRef = doc(db, 'reservations', resId);
  const pickupCode = generatePickupCode();

  try {
    return await runTransaction(db, async (tx) => {
      const [pubSnap, publicPubSnap, existingRes] = await Promise.all([
        tx.get(pubRef),
        tx.get(publicPubRef),
        tx.get(resRef),
      ]);
      if (!pubSnap.exists()) {
        throw new Error('La publicación ya no existe.');
      }

      if (existingRes.exists()) {
        throw new Error('Ya registraste una reserva para esta publicación (no se permiten duplicados).');
      }

      const p = pubSnap.data();
      if (p.estado !== 'AVAILABLE') {
        throw new Error('Esta publicación ya no está disponible para reservar.');
      }

      const total = Number(p.cantidad_total);
      const reserved = Number(p.cantidad_reservada);
      const delivered = Number(p.cantidad_entregada);
      const available = total - reserved - delivered;
      const qty = Math.max(1, Math.floor(requestedQty));

      if (qty > available) {
        throw new Error(`Stock insuficiente: solo quedan ${available} disponibles.`);
      }

      const newReserved = reserved + qty;
      const remainingAfter = total - newReserved - delivered;
      const nextStatus = remainingAfter === 0 ? 'RESERVED' : 'AVAILABLE';

      const modalidad: PublicationMode = p.modalidad === 'DONACION' ? 'DONACION' : 'VENTA';
      if (modalidad === 'DONACION' && !user.roles.includes('organizacion')) {
        throw new Error('Solo cuentas con rol organización (olla común verificada) pueden reservar donaciones.');
      }
      if (modalidad === 'VENTA' && !user.roles.includes('ciudadano')) {
        throw new Error('Tu cuenta requiere el rol ciudadano activo para reservar ofertas de venta.');
      }

      const origPrice = Number(p.precio_original);
      const recPrice = modalidad === 'DONACION' ? 0 : Number(p.precio_recuperativo);
      const totalPrice = modalidad === 'DONACION' ? 0 : Number((recPrice * qty).toFixed(2));
      const pickupWindow = `${String(p.recogida_desde)}–${String(p.recogida_hasta)}`;
      const requesterName =
        modalidad === 'DONACION'
          ? clampStr(user.ollaNombre || user.nombre, 120, 'Olla Común')
          : clampStr(user.nombre, 120, 'Ciudadano');
      const requesterType: 'CIUDADANO' | 'ORGANIZACION' =
        modalidad === 'DONACION' ? 'ORGANIZACION' : 'CIUDADANO';

      tx.set(resRef, {
        publication_id: publicationId,
        owner_uid: String(p.owner_uid),
        solicitante_uid: user.uid,
        solicitante_nombre: requesterName,
        tipo: requesterType,
        business_name: clampStr(String(p.business_name), 120, 'Comercio'),
        address: clampStr(String(p.address), 200, 'Lima'),
        district: clampStr(String(p.district), 80, 'Surquillo'),
        item_title: clampStr(String(p.producto), 160, 'Alimento'),
        pickup_window: clampStr(pickupWindow, 40, 'Hoy'),
        cantidad: qty,
        unidad: clampStr(String(p.unidad), 30, 'unidades'),
        precio_total: totalPrice,
        precio_original: origPrice,
        precio_recuperativo: recPrice,
        peso_unitario_g: Number(p.peso_unitario_g || 500),
        modalidad,
        codigo_recogida: pickupCode,
        estado: 'CONFIRMED',
        creado_en: serverTimestamp(),
        actualizado_en: serverTimestamp(),
      });

      tx.update(pubRef, {
        cantidad_reservada: newReserved,
        estado: nextStatus,
        actualizado_en: serverTimestamp(),
      });

      if (publicPubSnap.exists()) {
        tx.update(publicPubRef, {
          cantidad_reservada: newReserved,
          estado: nextStatus,
          actualizado_en: serverTimestamp(),
        });
      }

      return {
        id: resId,
        itemId: publicationId,
        itemTitle: String(p.producto),
        businessName: String(p.business_name),
        address: String(p.address),
        district: String(p.district),
        pickupWindow,
        requesterName,
        requesterType,
        quantity: qty,
        unitLabel: String(p.unidad),
        totalPrice,
        mode: modalidad,
        pickupCode,
        status: 'CONFIRMED',
        createdAt: 'Hoy · Ahora',
      };
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(error, OperationType.WRITE, `reservations/${resId}`);
    }
    throw error;
  }
}

export async function cancelReservationTransaction(reservationId: string): Promise<void> {
  const resRef = doc(db, 'reservations', reservationId);
  try {
    await runTransaction(db, async (tx) => {
      const resSnap = await tx.get(resRef);
      if (!resSnap.exists()) throw new Error('Reserva no encontrada.');
      const r = resSnap.data();
      if (r.estado !== 'CONFIRMED') throw new Error('Solo se pueden cancelar reservas activas.');

      const pubId = String(r.publication_id);
      const pubRef = doc(db, 'publications', pubId);
      const publicPubRef = doc(db, 'public_publications', pubId);
      const [pubSnap, publicPubSnap] = await Promise.all([tx.get(pubRef), tx.get(publicPubRef)]);
      if (!pubSnap.exists()) throw new Error('Publicación asociada no encontrada.');
      const p = pubSnap.data();

      const qty = Number(r.cantidad);
      const newReserved = Math.max(0, Number(p.cantidad_reservada) - qty);

      tx.update(resRef, {
        estado: 'CANCELLED',
        actualizado_en: serverTimestamp(),
      });

      tx.update(pubRef, {
        cantidad_reservada: newReserved,
        estado: 'AVAILABLE',
        actualizado_en: serverTimestamp(),
      });

      if (publicPubSnap.exists()) {
        tx.update(publicPubRef, {
          cantidad_reservada: newReserved,
          estado: 'AVAILABLE',
          actualizado_en: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(error, OperationType.UPDATE, `reservations/${reservationId}`);
    }
    throw error;
  }
}

export async function confirmPickupTransaction(
  reservationId: string,
  expectedCode?: string
): Promise<{ pickupCode: string; itemTitle: string }> {
  const resRef = doc(db, 'reservations', reservationId);
  const impactRef = doc(db, 'impact_events', reservationId);

  try {
    return await runTransaction(db, async (tx) => {
      const resSnap = await tx.get(resRef);
      if (!resSnap.exists()) throw new Error('Reserva no encontrada.');
      const r = resSnap.data();
      if (r.estado !== 'CONFIRMED') throw new Error('Esta reserva ya fue procesada.');

      if (expectedCode) {
        const cleanInput = expectedCode.trim().toUpperCase();
        const actualCode = String(r.codigo_recogida).toUpperCase();
        if (cleanInput !== actualCode) {
          throw new Error('El código de recogida no coincide con esta reserva.');
        }
      }

      const pubId = String(r.publication_id);
      const pubRef = doc(db, 'publications', pubId);
      const publicPubRef = doc(db, 'public_publications', pubId);
      const [pubSnap, publicPubSnap] = await Promise.all([tx.get(pubRef), tx.get(publicPubRef)]);
      if (!pubSnap.exists()) throw new Error('Publicación asociada no encontrada.');
      const p = pubSnap.data();

      const qty = Number(r.cantidad);
      const total = Number(p.cantidad_total);
      const newReserved = Math.max(0, Number(p.cantidad_reservada) - qty);
      const newDelivered = Number(p.cantidad_entregada) + qty;
      const remainingAvail = total - newReserved - newDelivered;

      const nextPubStatus =
        newDelivered >= total ? 'COMPLETED' : remainingAvail === 0 ? 'RESERVED' : 'AVAILABLE';

      const weightKg = Number(((qty * Number(r.peso_unitario_g || 500)) / 1000).toFixed(2));
      const savings =
        r.modalidad === 'VENTA'
          ? Number(
              (
                Math.max(0, Number(r.precio_original) - Number(r.precio_recuperativo)) * qty
              ).toFixed(2)
            )
          : 0;
      const estRations =
        r.modalidad === 'DONACION' ? Math.max(1, Math.round((weightKg * 1000) / 300)) : 0;

      tx.update(resRef, {
        estado: 'PICKED_UP',
        actualizado_en: serverTimestamp(),
      });

      tx.update(pubRef, {
        cantidad_reservada: newReserved,
        cantidad_entregada: newDelivered,
        estado: nextPubStatus,
        actualizado_en: serverTimestamp(),
      });

      if (publicPubSnap.exists()) {
        tx.update(publicPubRef, {
          cantidad_reservada: newReserved,
          cantidad_entregada: newDelivered,
          estado: nextPubStatus,
          actualizado_en: serverTimestamp(),
        });
      }

      tx.set(impactRef, {
        reservation_id: reservationId,
        publication_id: pubId,
        owner_uid: String(r.owner_uid),
        solicitante_uid: String(r.solicitante_uid),
        kg: weightKg,
        ahorro: savings,
        raciones_estimadas: estRations,
        tipo: r.modalidad === 'DONACION' ? 'DONACION' : 'VENTA',
        distrito: clampStr(String(r.district || 'Surquillo'), 80, 'Surquillo'),
        fecha: serverTimestamp(),
      });

      return {
        pickupCode: String(r.codigo_recogida),
        itemTitle: String(r.item_title),
      };
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(error, OperationType.WRITE, `reservations/${reservationId}`);
    }
    throw error;
  }
}

export async function loadImpactSummary(): Promise<{
  metrics: ImpactMetrics;
  byDistrict: Array<{ district: string; kg: number; ratio: number }>;
  breakdown: ImpactBreakdown;
  recentEvents: ImpactRecentEvent[];
}> {
  try {
    const [eventsSnap, bizSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'impact_events'), where('tipo', 'in', ['VENTA', 'DONACION']), limit(200))
      ),
      getDocs(query(collection(db, 'public_businesses'), where('estado', '==', 'ACTIVO'), limit(100))),
    ]);

    // Optionally read active validated ollas beneficiaries (readable by empresa & admin)
    let directoryBeneficiaries = 0;
    try {
      const orgDirSnap = await getDocs(
        query(collection(db, 'organizations_directory'), where('estado', '==', 'ACTIVO'), limit(100))
      );
      orgDirSnap.forEach((d) => {
        directoryBeneficiaries += Math.max(0, Number(d.data().beneficiarios_padron || 0));
      });
    } catch {
      // Citizens do not have list permission on organizations_directory; fallback below applies cleanly
    }

    let kgRescued = 0;
    let citizenSavingsSoles = 0;
    let donationsDelivered = 0;
    let ventasCount = 0;
    let kgVenta = 0;
    let kgDonacion = 0;
    let estimatedRations = 0;
    const districtMap = new Map<string, number>();
    const recentEvents: ImpactRecentEvent[] = [];

    eventsSnap.forEach((d) => {
      const e = d.data();
      const kg = Number(e.kg || 0);
      const ahorro = Number(e.ahorro || 0);
      const raciones = Number(e.raciones_estimadas || 0);
      const tipo: 'VENTA' | 'DONACION' = e.tipo === 'DONACION' ? 'DONACION' : 'VENTA';
      const dist = String(e.distrito || 'Surquillo');
      const fechaMs = e.fecha instanceof Timestamp ? e.fecha.toMillis() : 0;

      kgRescued += kg;
      citizenSavingsSoles += ahorro;
      if (tipo === 'DONACION') {
        donationsDelivered += 1;
        kgDonacion += kg;
        estimatedRations += raciones;
      } else {
        ventasCount += 1;
        kgVenta += kg;
      }
      districtMap.set(dist, (districtMap.get(dist) || 0) + kg);
      recentEvents.push({
        id: d.id,
        tipo,
        kg: Number(kg.toFixed(2)),
        ahorro: Number(ahorro.toFixed(2)),
        racionesEstimadas: raciones,
        distrito: dist,
        fechaLabel: formatFirestoreDate(e.fecha),
        fechaMs,
      });
    });

    recentEvents.sort((a, b) => b.fechaMs - a.fechaMs);

    const maxKg = Math.max(1, ...Array.from(districtMap.values()));
    const byDistrict = Array.from(districtMap.entries())
      .map(([district, kg]) => ({
        district,
        kg: Number(kg.toFixed(1)),
        ratio: Math.max(10, Math.round((kg / maxKg) * 100)),
      }))
      .sort((a, b) => b.kg - a.kg);

    const potentialBeneficiaries =
      directoryBeneficiaries > 0
        ? directoryBeneficiaries
        : donationsDelivered > 0
        ? donationsDelivered * 45
        : 0;

    return {
      metrics: {
        kgRescued: Number(kgRescued.toFixed(1)),
        citizenSavingsSoles: Number(citizenSavingsSoles.toFixed(2)),
        donationsDelivered,
        potentialBeneficiaries,
        estimatedRations,
        participatingBusinesses: bizSnap.size,
      },
      byDistrict,
      breakdown: {
        ventasCount,
        donacionesCount: donationsDelivered,
        kgVenta: Number(kgVenta.toFixed(1)),
        kgDonacion: Number(kgDonacion.toFixed(1)),
      },
      recentEvents: recentEvents.slice(0, 8),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'impact_events');
  }
}

export async function loadAdminManagedEntities(): Promise<ManagedEntity[]> {
  try {
    const [bizSnap, orgSnap] = await Promise.all([
      getDocs(query(collection(db, 'businesses'), where('estado', 'in', ['ACTIVO', 'REVOCADO']), limit(50))),
      getDocs(query(collection(db, 'organizations'), where('estado', 'in', ['ACTIVO', 'REVOCADO']), limit(50))),
    ]);

    const list: ManagedEntity[] = [];
    bizSnap.forEach((d) => {
      const b = d.data();
      list.push({
        id: `businesses:${d.id}`,
        name: String(b.nombre),
        type: 'COMERCIO',
        district: String(b.distrito),
        codeOrRuc: String(b.rubro),
        ownerUid: String(b.owner_uid || d.id),
        status: b.estado === 'REVOCADO' ? 'REVOCADO' : 'ACTIVO',
        detail: String(b.direccion),
      });
    });
    orgSnap.forEach((d) => {
      const o = d.data();
      const codigo = normalizeMidisCode(o.codigo_olla_comun);
      const ubigeo = normalizeUbigeoString(o.ubigeo);
      list.push({
        id: `organizations:${d.id}`,
        name: String(o.nombre),
        type: 'ORGANIZACION',
        district: String(o.distrito),
        codeOrRuc: codigo,
        codigoOllaComun: codigo,
        ubigeo,
        ownerUid: String(o.owner_uid || d.id),
        status: o.estado === 'REVOCADO' ? 'REVOCADO' : 'ACTIVO',
        detail: `${Number(o.beneficiarios_padron || 0)} beneficiarios · Ubigeo ${ubigeo} · Declaración registrada`,
      });
    });

    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'businesses');
  }
}

export async function toggleManagedEntityStatusInFirestore(
  compositeId: string,
  nextStatus: 'ACTIVO' | 'REVOCADO'
): Promise<void> {
  const [colName, docId] = compositeId.split(':');
  if (!colName || !docId || (colName !== 'businesses' && colName !== 'organizations')) return;

  try {
    const entityRef = doc(db, colName, docId);
    const entitySnap = await getDoc(entityRef);
    if (!entitySnap.exists()) return;

    const data = entitySnap.data();
    const ownerUid = String(data.owner_uid || docId);
    const userRef = doc(db, 'users', ownerUid);
    const userSnap = await getDoc(userRef);

    const batch = writeBatch(db);
    batch.update(entityRef, {
      estado: nextStatus,
      actualizado_en: serverTimestamp(),
    });

    if (userSnap.exists()) {
      batch.update(userRef, {
        estado: nextStatus,
        actualizado_en: serverTimestamp(),
      });
    }

    if (colName === 'businesses') {
      const pubBizRef = doc(db, 'public_businesses', docId);
      const pubBizSnap = await getDoc(pubBizRef);
      if (pubBizSnap.exists()) {
        batch.update(pubBizRef, {
          estado: nextStatus,
          actualizado_en: serverTimestamp(),
        });
      }
    }

    if (colName === 'organizations' && data.codigo_olla_comun) {
      const codigo = normalizeMidisCode(data.codigo_olla_comun);
      const padronRef = doc(db, 'midis_ollas_padron', codigo);
      const padronSnap = await getDoc(padronRef);
      if (padronSnap.exists()) {
        batch.update(padronRef, {
          revocada_por_admin: nextStatus === 'REVOCADO',
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${colName}/${docId}`);
  }
}

/**
 * Admin-only action: revokes the current organization account (if provided) and
 * releases the MIDIS code in `midis_ollas_padron` so a verified replacement
 * representative can claim it again.
 */
export async function releaseMidisCodeClaimInFirestore(
  rawCode: string,
  orgDocId?: string
): Promise<void> {
  const codigo = normalizeMidisCode(rawCode);
  if (codigo.length < 3) return;

  try {
    const padronRef = doc(db, 'midis_ollas_padron', codigo);
    const padronSnap = await getDoc(padronRef);
    if (!padronSnap.exists()) {
      throw new Error(`El código ${codigo} no existe en el padrón MIDIS importado.`);
    }

    const batch = writeBatch(db);
    batch.update(padronRef, {
      reclamado_por_uid: null,
      reclamado_en: null,
      revocada_por_admin: false,
    });

    if (orgDocId) {
      const orgRef = doc(db, 'organizations', orgDocId);
      const orgSnap = await getDoc(orgRef);
      if (orgSnap.exists()) {
        batch.update(orgRef, {
          estado: 'REVOCADO',
          actualizado_en: serverTimestamp(),
        });
        const ownerUid = String(orgSnap.data().owner_uid || orgDocId);
        const userRef = doc(db, 'users', ownerUid);
        const userSnap = await getDoc(userRef);
        if (userSnap.exists()) {
          const uData = userSnap.data();
          batch.update(userRef, {
            roles: ['ciudadano'],
            estado: 'ACTIVO',
            foto_url: typeof uData.foto_url === 'string' ? uData.foto_url : '',
            rol: deleteField(),
            actualizado_en: serverTimestamp(),
          });
        }
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `midis_ollas_padron/${codigo}`);
  }
}

export interface RoleMigrationSummary {
  totalUsersChecked: number;
  migratedUsers: number;
  keptEmpresa: number;
  keptOrganizacion: number;
  resetToCiudadanoOnly: number;
}

/**
 * Admin-only migration utility: resets all existing /users documents to
 * `roles: ['ciudadano']` unless they have a valid ACTIVO record in /businesses/{uid}
 * or /organizations/{uid}, strips legacy `rol`, and backfills missing `foto_url`
 * and `declaracion_responsabilidad` fields.
 */
export async function migrateLegacyUserRolesInFirestore(): Promise<RoleMigrationSummary> {
  try {
    const [usersSnap, bizSnap, orgSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), limit(500))),
      getDocs(query(collection(db, 'businesses'), where('estado', 'in', ['ACTIVO', 'REVOCADO']), limit(500))),
      getDocs(query(collection(db, 'organizations'), where('estado', 'in', ['ACTIVO', 'REVOCADO']), limit(500))),
    ]);

    const activeBusinessUids = new Set<string>();
    const businessesNeedingDecl: string[] = [];
    bizSnap.forEach((d) => {
      const b = d.data();
      if (b.estado === 'ACTIVO' && String(b.owner_uid || d.id) === d.id) {
        activeBusinessUids.add(d.id);
      }
      if (b.declaracion_responsabilidad !== true) {
        businessesNeedingDecl.push(d.id);
      }
    });

    const activeOrgUids = new Set<string>();
    orgSnap.forEach((d) => {
      const o = d.data();
      if (o.estado === 'ACTIVO' && o.declaracion_representante === true && String(o.owner_uid || d.id) === d.id) {
        activeOrgUids.add(d.id);
      }
    });

    const summary: RoleMigrationSummary = {
      totalUsersChecked: usersSnap.size,
      migratedUsers: 0,
      keptEmpresa: 0,
      keptOrganizacion: 0,
      resetToCiudadanoOnly: 0,
    };

    const batch = writeBatch(db);
    let pendingWrites = 0;

    for (const bizId of businessesNeedingDecl) {
      batch.update(doc(db, 'businesses', bizId), {
        declaracion_responsabilidad: true,
        actualizado_en: serverTimestamp(),
      });
      pendingWrites += 1;
    }

    usersSnap.forEach((uDoc) => {
      const data = uDoc.data();
      const uid = uDoc.id;

      let targetRoles: GrantedUserRole[] = ['ciudadano'];
      if (activeBusinessUids.has(uid)) {
        targetRoles = ['ciudadano', 'empresa'];
        summary.keptEmpresa += 1;
      } else if (activeOrgUids.has(uid)) {
        targetRoles = ['ciudadano', 'organizacion'];
        summary.keptOrganizacion += 1;
      } else {
        summary.resetToCiudadanoOnly += 1;
      }

      const currentRoles = Array.isArray(data.roles) ? data.roles : [];
      const needsUpdate =
        'rol' in data ||
        typeof data.foto_url !== 'string' ||
        currentRoles.length !== targetRoles.length ||
        currentRoles.some((r, idx) => r !== targetRoles[idx]);

      if (needsUpdate) {
        batch.update(doc(db, 'users', uid), {
          roles: targetRoles,
          foto_url: typeof data.foto_url === 'string' ? data.foto_url : '',
          estado: data.estado === 'REVOCADO' ? 'REVOCADO' : 'ACTIVO',
          rol: deleteField(),
          actualizado_en: serverTimestamp(),
        });
        summary.migratedUsers += 1;
        pendingWrites += 1;
      }
    });

    if (pendingWrites > 0) {
      await batch.commit();
    }

    return summary;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'users');
  }
}

export interface CreateAiLogInput {
  uid: string;
  businessId: string;
  modelo: string;
  estado: 'SUCCESS' | 'ERROR' | 'FALLBACK_MANUAL';
  tieneAudio: boolean;
  itemsDetectados: number;
  pesoTotalEstimadoKg: number;
  latenciaMs: number;
  errorMensaje?: string;
}

export async function createAiLogInFirestore(input: CreateAiLogInput): Promise<string | null> {
  if (!auth.currentUser || auth.currentUser.uid !== input.uid) {
    return null;
  }

  const logRef = doc(collection(db, 'ai_logs'));
  try {
    await setDoc(logRef, {
      uid: input.uid,
      business_id: clampStr(input.businessId || input.uid, 128, input.uid),
      endpoint: '/api/ia/analizar-foto',
      modelo: clampStr(input.modelo || 'gemini-4-hydrogen', 60, 'gemini-4-hydrogen'),
      estado: input.estado,
      tiene_audio: Boolean(input.tieneAudio),
      items_detectados: Math.max(0, Math.min(20, Math.floor(Number(input.itemsDetectados || 0)))),
      peso_total_estimado_kg: Number(
        Math.max(0, Math.min(10000, Number(input.pesoTotalEstimadoKg || 0))).toFixed(2)
      ),
      latencia_ms: Math.max(0, Math.min(300000, Math.round(Number(input.latenciaMs || 0)))),
      publicaciones_creadas: 0,
      error_mensaje: clampStr(input.errorMensaje || '', 300, ''),
      creado_en: serverTimestamp(),
    });
    return logRef.id;
  } catch (err) {
    console.warn('Could not persist ai_logs entry:', err);
    return null;
  }
}

export async function updateAiLogPublishedCount(
  logId: string,
  publishedCount: number
): Promise<void> {
  if (!logId || !auth.currentUser) return;
  const safeCount = Math.max(0, Math.min(20, Math.floor(publishedCount)));
  try {
    await updateDoc(doc(db, 'ai_logs', logId), {
      publicaciones_creadas: safeCount,
    });
  } catch (err) {
    console.warn('Could not update ai_logs publicaciones_creadas:', err);
  }
}

export async function loadRecentAiLogs(isAdmin: boolean, uid: string): Promise<AiLogRecord[]> {
  if (!auth.currentUser) return [];
  try {
    const q = isAdmin
      ? query(collection(db, 'ai_logs'), limit(25))
      : query(collection(db, 'ai_logs'), where('uid', '==', uid), limit(20));

    const snap = await getDocs(q);
    const rows: Array<{ sortMs: number; record: AiLogRecord }> = [];

    snap.forEach((d) => {
      const data = d.data();
      const ts = data.creado_en instanceof Timestamp ? data.creado_en.toMillis() : 0;
      rows.push({
        sortMs: ts,
        record: {
          id: d.id,
          uid: String(data.uid || ''),
          businessId: String(data.business_id || ''),
          endpoint:
            data.endpoint === '/api/ia/asistente'
              ? '/api/ia/asistente'
              : data.endpoint === '/api/ia/explicar-donacion'
              ? '/api/ia/explicar-donacion'
              : '/api/ia/analizar-foto',
          modelo: String(data.modelo || 'gemini-4-hydrogen'),
          estado:
            data.estado === 'SUCCESS'
              ? 'SUCCESS'
              : data.estado === 'FALLBACK_MANUAL'
              ? 'FALLBACK_MANUAL'
              : 'ERROR',
          tieneAudio: Boolean(data.tiene_audio),
          itemsDetectados: Number(data.items_detectados ?? 0),
          pesoTotalEstimadoKg: Number(data.peso_total_estimado_kg ?? 0),
          latenciaMs: Number(data.latencia_ms ?? 0),
          publicacionesCreadas: Number(data.publicaciones_creadas ?? 0),
          errorMensaje: String(data.error_mensaje || ''),
          createdAt: formatFirestoreDate(data.creado_en),
        },
      });
    });

    rows.sort((a, b) => b.sortMs - a.sortMs);
    return rows.map((r) => r.record);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'ai_logs');
  }
}

/**
 * Allows the owning empresa to mark an active publication as EXPIRED or CANCELLED
 * atomically in both `publications` and `public_publications`.
 */
export async function updatePublicationStatusByMerchant(
  publicationId: string,
  nextStatus: 'CANCELLED' | 'EXPIRED'
): Promise<void> {
  const pubRef = doc(db, 'publications', publicationId);
  const publicPubRef = doc(db, 'public_publications', publicationId);

  try {
    await runTransaction(db, async (tx) => {
      const [pubSnap, publicPubSnap] = await Promise.all([tx.get(pubRef), tx.get(publicPubRef)]);
      if (!pubSnap.exists()) throw new Error('Publicación no encontrada.');
      const p = pubSnap.data();
      if (p.estado === 'COMPLETED' || p.estado === 'CANCELLED') {
        throw new Error('Esta publicación ya finalizó y no puede modificarse.');
      }

      tx.update(pubRef, {
        estado: nextStatus,
        actualizado_en: serverTimestamp(),
      });

      if (publicPubSnap.exists()) {
        tx.update(publicPubRef, {
          cantidad_reservada: Number(p.cantidad_reservada ?? 0),
          cantidad_entregada: Number(p.cantidad_entregada ?? 0),
          estado: nextStatus,
          actualizado_en: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(error, OperationType.UPDATE, `publications/${publicationId}`);
    }
    throw error;
  }
}

/**
 * Silently ensures `admin_recipients` and `organizations_directory` projections are
 * populated for pre-existing accounts so server notification triggers route accurately.
 */
export async function ensureNotificationDirectoriesSynced(
  uid: string,
  isAdmin: boolean,
  isOrganization: boolean
): Promise<void> {
  try {
    if (isAdmin) {
      const adminRecRef = doc(db, 'admin_recipients', uid);
      const snap = await getDoc(adminRecRef);
      if (!snap.exists()) {
        await setDoc(adminRecRef, {
          uid,
          activo: true,
          actualizado_en: serverTimestamp(),
        });
      }

      // Backfill existing organizations into organizations_directory
      const orgSnap = await getDocs(
        query(collection(db, 'organizations'), where('estado', 'in', ['ACTIVO', 'REVOCADO']), limit(50))
      );
      const batch = writeBatch(db);
      let writes = 0;
      for (const orgDoc of orgSnap.docs) {
        const dirRef = doc(db, 'organizations_directory', orgDoc.id);
        const dirSnap = await getDoc(dirRef);
        if (!dirSnap.exists()) {
          const o = orgDoc.data();
          batch.set(dirRef, {
            org_uid: orgDoc.id,
            nombre: clampStr(String(o.nombre || 'Olla Común'), 160, 'Olla Común'),
            distrito: clampStr(String(o.distrito || 'Lima'), 80, 'Lima'),
            lat: Number(o.lat ?? -12.1118),
            lng: Number(o.lng ?? -77.0125),
            ubicacion_aproximada: Boolean(o.ubicacion_aproximada ?? true),
            beneficiarios_padron: Math.max(1, Math.min(5000, Math.round(Number(o.beneficiarios_padron ?? 40)))),
            estado: o.estado === 'REVOCADO' ? 'REVOCADO' : 'ACTIVO',
            actualizado_en: serverTimestamp(),
          });
          writes += 1;
        }
      }
      if (writes > 0) {
        await batch.commit();
      }
    } else if (isOrganization) {
      const dirRef = doc(db, 'organizations_directory', uid);
      const dirSnap = await getDoc(dirRef);
      if (!dirSnap.exists()) {
        const orgSnap = await getDoc(doc(db, 'organizations', uid));
        if (orgSnap.exists() && orgSnap.data().estado === 'ACTIVO') {
          const o = orgSnap.data();
          await setDoc(dirRef, {
            org_uid: uid,
            nombre: clampStr(String(o.nombre || 'Olla Común'), 160, 'Olla Común'),
            distrito: clampStr(String(o.distrito || 'Lima'), 80, 'Lima'),
            lat: Number(o.lat ?? -12.1118),
            lng: Number(o.lng ?? -77.0125),
            ubicacion_aproximada: Boolean(o.ubicacion_aproximada ?? true),
            beneficiarios_padron: Math.max(1, Math.min(5000, Math.round(Number(o.beneficiarios_padron ?? 40)))),
            estado: 'ACTIVO',
            actualizado_en: serverTimestamp(),
          });
        }
      }
    }
  } catch (err) {
    console.warn('Notification directories sync skipped:', err);
  }
}

/**
 * Allows an active organization representative to confirm their exact pin location
 * via Google Maps, clearing `ubicacion_aproximada` and updating `organizations_directory`
 * so server Haversine donation ranking uses the exact coordinates.
 */
export async function confirmOrganizationLocationInFirestore(
  uid: string,
  input: { direccion: string; lat: number; lng: number }
): Promise<void> {
  const cleanLat = Number(Math.max(-12.95, Math.min(-11.05, input.lat)).toFixed(6));
  const cleanLng = Number(Math.max(-77.95, Math.min(-76.05, input.lng)).toFixed(6));
  const cleanAddress = clampStr(input.direccion, 250, 'Lima Metropolitana');

  const orgRef = doc(db, 'organizations', uid);
  const dirRef = doc(db, 'organizations_directory', uid);

  try {
    const dirSnap = await getDoc(dirRef);
    const batch = writeBatch(db);
    batch.update(orgRef, {
      direccion: cleanAddress,
      lat: cleanLat,
      lng: cleanLng,
      ubicacion_confirmada: true,
      ubicacion_aproximada: false,
      actualizado_en: serverTimestamp(),
    });
    if (dirSnap.exists()) {
      batch.update(dirRef, {
        lat: cleanLat,
        lng: cleanLng,
        ubicacion_aproximada: false,
        actualizado_en: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `organizations/${uid}`);
  }
}

export interface MapBusinessPin {
  id: string;
  nombre: string;
  rubro: string;
  distrito: string;
  direccion: string;
  lat: number;
  lng: number;
}

export interface MapOrganizationPin {
  org_uid: string;
  nombre: string;
  distrito: string;
  lat: number;
  lng: number;
  beneficiarios_padron: number;
  ubicacion_aproximada: boolean;
}

/**
 * Loads active businesses from PII-free `public_businesses` for map display.
 */
export async function loadPublicBusinessesForMap(): Promise<MapBusinessPin[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'public_businesses'), where('estado', '==', 'ACTIVO'), limit(50))
    );
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          nombre: String(data.nombre || 'Comercio Yapamas'),
          rubro: String(data.rubro || 'Alimentos'),
          distrito: String(data.distrito || 'Lima'),
          direccion: String(data.direccion || ''),
          lat: Number(data.lat ?? -12.1118),
          lng: Number(data.lng ?? -77.0125),
        };
      })
      .filter((b) => Number.isFinite(b.lat) && Number.isFinite(b.lng));
  } catch {
    return [];
  }
}

/**
 * Loads active organizations from PII-free `organizations_directory` (accessible to empresa & admin)
 * including `ubicacion_aproximada` so approximate locations are clearly badged on the map.
 */
export async function loadActiveOrganizationsDirectoryForMap(): Promise<MapOrganizationPin[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'organizations_directory'), where('estado', '==', 'ACTIVO'), limit(50))
    );
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          org_uid: String(data.org_uid || d.id),
          nombre: String(data.nombre || 'Olla Común'),
          distrito: String(data.distrito || 'Lima'),
          lat: Number(data.lat ?? -12.1118),
          lng: Number(data.lng ?? -77.0125),
          beneficiarios_padron: Math.max(1, Math.round(Number(data.beneficiarios_padron ?? 40))),
          ubicacion_aproximada: Boolean(data.ubicacion_aproximada ?? true),
        };
      })
      .filter((o) => Number.isFinite(o.lat) && Number.isFinite(o.lng));
  } catch {
    return [];
  }
}

export interface DemoMidisSeedResult {
  totalSeeded: number;
  preservedClaims: number;
  codes: string[];
}

const DEMO_LIMA_OLLAS: Array<{
  codigo: string;
  nombre: string;
  direccion: string;
  distrito: string;
  ubigeo: string;
  beneficiarios: number;
  lat: number | null;
  lng: number | null;
  aproximada: boolean;
}> = [
  {
    codigo: 'OC-LIM-001',
    nombre: 'Olla Común Virgen del Carmen de Surquillo',
    direccion: 'Jr. San Diego 318, Surquillo',
    distrito: 'Surquillo',
    ubigeo: '150141',
    beneficiarios: 65,
    lat: -12.1112,
    lng: -77.0185,
    aproximada: false,
  },
  {
    codigo: 'OC-LIM-002',
    nombre: 'Olla Común Vecinos Solidarios Miraflores',
    direccion: 'Calle Cantuarias 245, Miraflores',
    distrito: 'Miraflores',
    ubigeo: '150122',
    beneficiarios: 48,
    lat: -12.1191,
    lng: -77.0345,
    aproximada: false,
  },
  {
    codigo: 'OC-LIM-003',
    nombre: 'Olla Común Nuevo Amanecer SJL',
    direccion: 'Mz. B Lt. 14 A.H. Bayóvar, San Juan de Lurigancho',
    distrito: 'San Juan de Lurigancho',
    ubigeo: '150132',
    beneficiarios: 95,
    lat: null,
    lng: null,
    aproximada: true,
  },
  {
    codigo: 'OC-LIM-004',
    nombre: 'Olla Común Manos Unidas VES',
    direccion: 'Sector 2 Grupo 15 Mz. F, Villa El Salvador',
    distrito: 'Villa El Salvador',
    ubigeo: '150142',
    beneficiarios: 82,
    lat: null,
    lng: null,
    aproximada: true,
  },
  {
    codigo: 'OC-LIM-005',
    nombre: 'Olla Común Corazón de Ate',
    direccion: 'Av. Nicolás Ayllón 5120, Ate',
    distrito: 'Ate',
    ubigeo: '150103',
    beneficiarios: 74,
    lat: -12.0272,
    lng: -76.9182,
    aproximada: false,
  },
  {
    codigo: 'OC-LIM-006',
    nombre: 'Olla Común Esperanza de Comas',
    direccion: 'Jr. Puno 410 Collique, Comas',
    distrito: 'Comas',
    ubigeo: '150110',
    beneficiarios: 68,
    lat: null,
    lng: null,
    aproximada: true,
  },
  {
    codigo: 'OC-LIM-007',
    nombre: 'Olla Común Santa Rosa de Lince',
    direccion: 'Jr. Bernardo Alcedo 520, Lince',
    distrito: 'Lince',
    ubigeo: '150116',
    beneficiarios: 52,
    lat: -12.0842,
    lng: -77.0361,
    aproximada: false,
  },
  {
    codigo: 'OC-LIM-008',
    nombre: 'Olla Común Brisas de Chorrillos',
    direccion: 'Av. Defensores del Morro 1820, Chorrillos',
    distrito: 'Chorrillos',
    ubigeo: '150108',
    beneficiarios: 79,
    lat: null,
    lng: null,
    aproximada: true,
  },
];

/**
 * Admin-only quick demo seed: populates 8 representative Lima Metropolitana ollas comunes
 * (`OC-LIM-001`..`OC-LIM-008`) in `midis_ollas_padron`, mixing confirmed coordinates and
 * approximate (null-coordinate) entries to test automatic geocoding and approximate map badges.
 * Idempotently preserves existing claims if a code was already claimed.
 */
export async function seedDemoMidisOllasInFirestore(): Promise<DemoMidisSeedResult> {
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  let preservedClaims = 0;

  try {
    for (const row of DEMO_LIMA_OLLAS) {
      const refDoc = doc(db, 'midis_ollas_padron', row.codigo);
      const existingSnap = await getDoc(refDoc);
      const existing = existingSnap.exists() ? existingSnap.data() : null;
      const reclaimedUid =
        existing && typeof existing.reclamado_por_uid === 'string' && existing.reclamado_por_uid
          ? existing.reclamado_por_uid
          : null;
      const reclaimedAt =
        reclaimedUid && existing?.reclamado_en ? existing.reclamado_en : null;
      const revokedByAdmin = Boolean(existing?.revocada_por_admin ?? false);
      if (reclaimedUid) preservedClaims += 1;

      const normalizeText = (v: string) =>
        v
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase()
          .trim();

      batch.set(refDoc, {
        codigo_olla_comun: row.codigo,
        nombre: row.nombre,
        nombre_normalizado: normalizeText(row.nombre),
        direccion: row.direccion,
        departamento: 'LIMA',
        provincia: 'LIMA',
        distrito: row.distrito,
        distrito_normalizado: normalizeText(row.distrito),
        ubigeo: row.ubigeo,
        estado: 'ACTIVO',
        beneficiarios_padron: row.beneficiarios,
        lat: row.lat,
        lng: row.lng,
        ubicacion_aproximada: row.aproximada,
        fuente: 'DEMO_SEED_LIMA',
        importado_en: nowIso,
        reclamado_por_uid: reclaimedUid,
        reclamado_en: reclaimedAt,
        revocada_por_admin: revokedByAdmin,
      });
    }

    await batch.commit();
    return {
      totalSeeded: DEMO_LIMA_OLLAS.length,
      preservedClaims,
      codes: DEMO_LIMA_OLLAS.map((o) => o.codigo),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'midis_ollas_padron');
  }
}




