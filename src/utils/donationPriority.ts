import type { SurplusItem } from '../types/yapamas';

export interface DeterministicDonationScore {
  item: SurplusItem;
  distanceKm: number;
  sameDistrict: boolean;
  puntajeProximidad: number;
  puntajeDistrito: number;
  puntajeBeneficiarios: number;
  puntajeUrgencia: number;
  priorityScore: number;
  racionesDeterministas: number;
  coberturaBeneficiariosPct: number;
  ubicacionAproximada: boolean;
  rank: number;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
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

function parsePickupEnd(pickupWindow: string): string {
  const parts = pickupWindow.split(/[–-]/);
  return (parts[parts.length - 1] || '20:30').trim();
}

function computeUrgencyScore(recogidaHasta: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(recogidaHasta);
  if (!match) return 5;
  const endMins = Number(match[1]) * 60 + Number(match[2]);
  const limaDate = new Date(Date.now() - 5 * 60 * 60 * 1000);
  const limaMins = limaDate.getUTCHours() * 60 + limaDate.getUTCMinutes();
  const diffMins = endMins - limaMins;
  if (diffMins <= 60) return 10;
  if (diffMins <= 120) return 8;
  if (diffMins <= 240) return 6;
  if (diffMins <= 420) return 4;
  return 2;
}

/**
 * Deterministic donation prioritization mirroring server.ts:
 * - Proximity (Haversine): 0..55 pts
 * - Same district:         0..20 pts
 * - Beneficiaries need:    0..15 pts
 * - Pickup urgency:        0..10 pts
 */
export function prioritizeDonationsDeterministically(
  donations: SurplusItem[],
  orgContext: {
    lat: number;
    lng: number;
    distrito: string;
    beneficiarios: number;
    ubicacionAproximada: boolean;
  }
): DeterministicDonationScore[] {
  const orgDistNorm = normalizeText(orgContext.distrito || 'Lima');
  const beneficiaries = Math.max(1, Math.round(orgContext.beneficiarios || 40));

  const scored = donations.map((item) => {
    const distanceKm = Math.max(0.1, haversineKm(item.lat, item.lng, orgContext.lat, orgContext.lng));
    const sameDistrict = normalizeText(item.district) === orgDistNorm;
    const puntajeProximidad = Number(Math.max(0, Math.min(55, 55 - distanceKm * 6.5)).toFixed(1));
    const puntajeDistrito = sameDistrict ? 20 : 0;
    const puntajeBeneficiarios = Number(Math.min(15, (beneficiaries / 200) * 15).toFixed(1));
    const puntajeUrgencia = computeUrgencyScore(parsePickupEnd(item.pickupWindow));
    const priorityScore = Number(
      (puntajeProximidad + puntajeDistrito + puntajeBeneficiarios + puntajeUrgencia).toFixed(1)
    );
    const totalGrams = Math.max(1, item.availableQty || item.totalQty) * (item.unitWeightG || 500);
    const racionesDeterministas = Math.max(1, Math.round(totalGrams / 300));
    const coberturaBeneficiariosPct = Math.min(100, Math.round((racionesDeterministas / beneficiaries) * 100));

    return {
      item: {
        ...item,
        distanceKm,
      },
      distanceKm,
      sameDistrict,
      puntajeProximidad,
      puntajeDistrito,
      puntajeBeneficiarios,
      puntajeUrgencia,
      priorityScore,
      racionesDeterministas,
      coberturaBeneficiariosPct,
      ubicacionAproximada: orgContext.ubicacionAproximada,
      rank: 0,
    };
  });

  scored.sort((a, b) => {
    const aAvail = a.item.availableQty > 0 && a.item.status === 'AVAILABLE' ? 1 : 0;
    const bAvail = b.item.availableQty > 0 && b.item.status === 'AVAILABLE' ? 1 : 0;
    if (bAvail !== aAvail) return bAvail - aAvail;
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    return a.item.id.localeCompare(b.item.id);
  });

  return scored.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));
}
