export const MIDIS_JSON_ASSET_URL = '/assets/aistudio/ollas_lima_metropolitana_d5bf9901.json';
export const MIDIS_IMPORT_BATCH_SIZE = 500;

export interface RawMidisOllaRow {
  codigo_olla_comun: unknown;
  nombre: unknown;
  nombre_normalizado?: unknown;
  direccion?: unknown;
  departamento?: unknown;
  provincia?: unknown;
  distrito: unknown;
  distrito_normalizado?: unknown;
  ubigeo: unknown;
  estado?: unknown;
  beneficiarios_padron?: unknown;
  lat?: unknown;
  lng?: unknown;
  ubicacion_aproximada?: unknown;
  fuente?: unknown;
  importado_en?: unknown;
}

export interface SanitizedMidisOllaBase {
  codigo_olla_comun: string;
  nombre: string;
  nombre_normalizado: string;
  direccion: string;
  departamento: string;
  provincia: string;
  distrito: string;
  distrito_normalizado: string;
  ubigeo: string;
  estado: 'ACTIVO' | 'INACTIVO';
  beneficiarios_padron: number;
  lat: number | null;
  lng: number | null;
  ubicacion_aproximada: boolean;
  fuente: string;
  importado_en: string;
}

export function normalizeMidisText(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeMidisCode(rawCode: unknown): string {
  return String(rawCode ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

export function normalizeUbigeoString(rawUbigeo: unknown): string {
  const digits = String(rawUbigeo ?? '')
    .trim()
    .replace(/\D/g, '');
  return digits.padStart(6, '0').slice(0, 6);
}

/**
 * Enforces strict string types for `codigo_olla_comun` and `ubigeo` (never numbers),
 * plus field boundaries matching firestore.rules `isValidMidisOlla`.
 */
export function sanitizeMidisRowBase(raw: RawMidisOllaRow): SanitizedMidisOllaBase | null {
  const codigo = normalizeMidisCode(raw.codigo_olla_comun);
  if (codigo.length < 3 || codigo.length > 40) {
    return null;
  }

  const ubigeo = normalizeUbigeoString(raw.ubigeo);
  if (!/^[0-9]{6}$/.test(ubigeo)) {
    return null;
  }

  const nombre = String(raw.nombre ?? '').trim().slice(0, 160);
  if (!nombre) return null;

  const nombreNormalizado = normalizeMidisText(
    String(raw.nombre_normalizado ?? nombre)
  ).slice(0, 160);
  const distrito = String(raw.distrito ?? '').trim().slice(0, 80);
  if (!distrito) return null;

  const distritoNormalizado = normalizeMidisText(
    String(raw.distrito_normalizado ?? distrito)
  ).slice(0, 80);
  const direccion = String(raw.direccion ?? '').trim().slice(0, 250);
  const departamento = String(raw.departamento ?? 'LIMA').trim().slice(0, 60) || 'LIMA';
  const provincia = String(raw.provincia ?? 'LIMA').trim().slice(0, 60) || 'LIMA';
  const estado: 'ACTIVO' | 'INACTIVO' =
    String(raw.estado ?? 'ACTIVO').trim().toUpperCase() === 'INACTIVO' ? 'INACTIVO' : 'ACTIVO';

  const parsedBenef = Number(raw.beneficiarios_padron);
  const beneficiarios = Number.isFinite(parsedBenef)
    ? Math.max(1, Math.min(5000, Math.round(parsedBenef)))
    : 1;

  const latVal =
    raw.lat !== null && raw.lat !== undefined && raw.lat !== '' && Number.isFinite(Number(raw.lat))
      ? Number(raw.lat)
      : null;
  const lngVal =
    raw.lng !== null && raw.lng !== undefined && raw.lng !== '' && Number.isFinite(Number(raw.lng))
      ? Number(raw.lng)
      : null;

  const validLat = latVal !== null && latVal >= -13.0 && latVal <= -11.0 ? latVal : null;
  const validLng = lngVal !== null && lngVal >= -78.0 && lngVal <= -76.0 ? lngVal : null;

  const fuente = String(raw.fuente ?? 'Padrón MIDIS').trim().slice(0, 80) || 'Padrón MIDIS';
  const importadoEn =
    String(raw.importado_en ?? new Date().toISOString().slice(0, 10))
      .trim()
      .slice(0, 40) || '2026-12-12';

  return {
    codigo_olla_comun: codigo,
    nombre,
    nombre_normalizado: nombreNormalizado || normalizeMidisText(nombre),
    direccion,
    departamento,
    provincia,
    distrito,
    distrito_normalizado: distritoNormalizado || normalizeMidisText(distrito),
    ubigeo,
    estado,
    beneficiarios_padron: beneficiarios,
    lat: validLat,
    lng: validLng,
    ubicacion_aproximada: Boolean(raw.ubicacion_aproximada ?? true),
    fuente,
    importado_en: importadoEn,
  };
}
