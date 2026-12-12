import { auth } from '../firebase';

export interface RankedOrgSummary {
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

export interface DonationExplanationResult {
  ok: true;
  model: string;
  latencyMs: number;
  aiUsed: boolean;
  aiError: string | null;
  publicationId: string;
  pesoTotalKg: number;
  racionesReferenciales: number;
  racionesDeterministas: number;
  supuestoRacion: string;
  recomendacionRecogida: string;
  explicacion: string | null;
  explicacionDeterminista: string;
  priorizacion: RankedOrgSummary | null;
  rankingOllas: RankedOrgSummary[];
}

export async function explainDonationWithAI(
  publicationId: string,
  orgUid?: string
): Promise<DonationExplanationResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Debes iniciar sesión para consultar la explicación de donaciones.');
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch('/api/ia/explicar-donacion', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      publicationId,
      ...(orgUid ? { orgUid } : {}),
    }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<DonationExplanationResult> & {
    ok?: boolean;
    error?: string;
  };

  if (!res.ok || !data.ok) {
    throw new Error(
      data.error || 'No pudimos obtener la explicación y las raciones referenciales de esta donación.'
    );
  }

  return data as DonationExplanationResult;
}
