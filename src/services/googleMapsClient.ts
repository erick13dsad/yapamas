import { auth } from '../firebase';

const rawMapsKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

export const GOOGLE_MAPS_API_KEY =
  rawMapsKey && rawMapsKey !== 'MY_GOOGLE_MAPS_API_KEY' ? rawMapsKey : '';

export const HAS_GOOGLE_MAPS_KEY = GOOGLE_MAPS_API_KEY.length > 10;

// Mandatory Google Maps Platform attribution & Map ID for AdvancedMarkerElement
export const GMP_ATTRIBUTION_IDS: string[] = ['gmp_mcp_codeassist_v1_aistudio'];
export const GMP_MAP_ID = 'DEMO_MAP_ID';

export const LIMA_DEFAULT_CENTER = { lat: -12.1118, lng: -77.0125 };

export const LIMA_BOUNDS_RECT = {
  south: -12.35,
  west: -77.2,
  north: -11.8,
  east: -76.75,
};

export const GMP_QUOTA_DOCS_URL =
  'https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors';

export function isGoogleMapsQuotaError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === 'string'
      ? err
      : JSON.stringify(err ?? '');
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('OverQuotaMapError') ||
    msg.includes('QuotaExceededError')
  );
}

export function dispatchGmpQuotaExceeded(): void {
  if (typeof window !== 'undefined') {
    window.__gmpQuotaExceeded = true;
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

export function dispatchGmpMapUnavailable(): void {
  if (typeof window !== 'undefined') {
    window.__gmpMapUnavailable = true;
    window.dispatchEvent(new CustomEvent('gmp-map-unavailable'));
  }
}

export interface ServerGeocodeResult {
  ok: boolean;
  lat: number;
  lng: number;
  formattedAddress: string;
  source: 'google_geocoding_v4' | 'google_geocoding_rest' | 'district_fallback';
  ubicacionAproximada: boolean;
  quotaExceeded?: boolean;
}

/**
 * Calls server-side /api/maps/geocodificar proxy so Geocoding REST API never hits
 * browser CORS limits and handles approximate geocoding for MIDIS ollas comunes.
 */
export async function geocodeLimaAddressViaServer(
  direccion: string,
  distrito: string
): Promise<ServerGeocodeResult> {
  const user = auth.currentUser;
  if (!user) {
    return {
      ok: false,
      lat: LIMA_DEFAULT_CENTER.lat,
      lng: LIMA_DEFAULT_CENTER.lng,
      formattedAddress: `${direccion}, ${distrito}, Lima, Perú`,
      source: 'district_fallback',
      ubicacionAproximada: true,
    };
  }

  const token = await user.getIdToken();
  const res = await fetch('/api/maps/geocodificar', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ direccion, distrito }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    lat?: number;
    lng?: number;
    formattedAddress?: string;
    source?: 'google_geocoding_v4' | 'google_geocoding_rest' | 'district_fallback';
    ubicacion_aproximada?: boolean;
    quotaExceeded?: boolean;
  };

  if (res.status === 429 || data.quotaExceeded) {
    dispatchGmpQuotaExceeded();
  }

  return {
    ok: Boolean(data.ok),
    lat: typeof data.lat === 'number' ? data.lat : LIMA_DEFAULT_CENTER.lat,
    lng: typeof data.lng === 'number' ? data.lng : LIMA_DEFAULT_CENTER.lng,
    formattedAddress: data.formattedAddress || `${direccion}, ${distrito}, Lima, Perú`,
    source: data.source || 'district_fallback',
    ubicacionAproximada: data.ubicacion_aproximada ?? true,
    quotaExceeded: res.status === 429 || Boolean(data.quotaExceeded),
  };
}
