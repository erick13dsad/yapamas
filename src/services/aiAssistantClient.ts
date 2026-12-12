import { auth } from '../firebase';
import type { FoodCategory, PublicationMode, UserRole } from '../types/yapamas';

export interface AssistantCardItem {
  id: string;
  title: string;
  businessName: string;
  district: string;
  address: string;
  category: FoodCategory;
  categoryLabel: string;
  mode: PublicationMode;
  unit: string;
  availableQty: number;
  totalQty: number;
  unitWeightG: number;
  originalPrice: number;
  recuperativePrice: number;
  pickupWindow: string;
  imageUrl: string;
  lat: number;
  lng: number;
  status: 'AVAILABLE' | 'RESERVED' | 'COMPLETED' | 'EXPIRED' | 'CANCELLED';
  distanceKm?: number;
  priorityScore?: number;
  estimatedRations?: number;
  ubicacionAproximada?: boolean;
}

export interface AssistantPublicationDraft {
  producto: string;
  categoria: FoodCategory;
  modalidad: PublicationMode;
  cantidad_total: number;
  unidad: string;
  peso_unitario_g: number;
  precio_original: number;
  precio_recuperativo: number;
  descuento_pct: number;
  recogida_desde: string;
  recogida_hasta: string;
}

export type AssistantProposedAction =
  | {
      kind: 'PROPOSE_RESERVATION';
      modalidad: PublicationMode;
      publicationId: string;
      quantity: number;
      totalPrice: number;
      item: AssistantCardItem;
    }
  | {
      kind: 'PROPOSE_DRAFT_PUBLICATION';
      draft: AssistantPublicationDraft;
    };

export interface AssistantResponse {
  ok: true;
  model: string;
  latencyMs: number;
  role: UserRole;
  allowedTools: string[];
  toolsUsed: string[];
  reply: string;
  proposedActions: AssistantProposedAction[];
  matchedItems: AssistantCardItem[];
}

export async function queryRoleAssistant(params: {
  message: string;
  viewContext: UserRole;
  history: Array<{ role: 'user' | 'model'; text: string }>;
}): Promise<AssistantResponse> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Debes iniciar sesión para usar el asistente IA.');
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch('/api/ia/asistente', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      message: params.message,
      viewContext: params.viewContext,
      history: params.history,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<AssistantResponse> & {
    ok?: boolean;
    error?: string;
  };

  if (!res.ok || !data.ok) {
    throw new Error(
      data.error || 'No pudimos obtener respuesta del asistente IA. Intenta nuevamente.'
    );
  }

  return data as AssistantResponse;
}
