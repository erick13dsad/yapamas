export type UserRole = 'ciudadano' | 'comercio' | 'organizacion' | 'admin';

export type AppRoute =
  | 'catalogo'
  | 'reservas'
  | 'impacto'
  | 'comercio'
  | 'olla'
  | 'admin'
  | 'login'
  | 'registro';

export type FoodCategory = 'panaderia' | 'frutas' | 'comidas' | 'lacteos';

export type PublicationMode = 'VENTA' | 'DONACION';

export interface UserProfile {
  uid: string;
  nombre: string;
  email: string;
  rol: UserRole;
  distrito: string;
  estado: 'ACTIVO' | 'REVOCADO';
  comercioNombre?: string;
  comercioRuc?: string;
  comercioDireccion?: string;
  ollaCodigo?: string;
  ollaNombre?: string;
  ollaBeneficiarios?: number;
}

export interface SurplusItem {
  id: string;
  businessId: string;
  businessName: string;
  district: string;
  address: string;
  distanceKm: number;
  lat: number;
  lng: number;
  title: string;
  category: FoodCategory;
  categoryLabel: string;
  mode: PublicationMode;
  unit: string;
  totalQty: number;
  availableQty: number;
  unitWeightG: number;
  originalPrice: number;
  recuperativePrice: number;
  discountPercent: number;
  pickupWindow: string;
  imageUrl: string;
  imageAlt: string;
  status: 'AVAILABLE' | 'RESERVED' | 'COMPLETED' | 'EXPIRED';
  aiConfidence?: number;
  requiresReview?: boolean;
  priorityLabel?: string;
  estimatedRations?: number;
  rationAssumption?: string;
  aiExplanation?: string;
}

export interface Reservation {
  id: string;
  itemId: string;
  itemTitle: string;
  businessName: string;
  address: string;
  district: string;
  pickupWindow: string;
  requesterName: string;
  requesterType: 'CIUDADANO' | 'ORGANIZACION';
  beneficiariesCount?: number;
  distanceKm?: number;
  quantity: number;
  unitLabel: string;
  totalPrice: number;
  mode: PublicationMode;
  pickupCode: string;
  status: 'CONFIRMED' | 'PICKED_UP' | 'CANCELLED';
  createdAt: string;
}

export interface MidisOllaRecord {
  codigo_olla_comun: string;
  nombre: string;
  nombre_normalizado?: string;
  distrito: string;
  distrito_normalizado?: string;
  departamento?: string;
  provincia?: string;
  direccion: string;
  ubigeo: string;
  estado: 'ACTIVO' | 'INACTIVO';
  beneficiarios_padron: number;
  lat: number | null;
  lng: number | null;
  ubicacion_aproximada: boolean;
  fuente?: string;
  importado_en?: string;
  reclamado_por_uid?: string | null;
  revocada_por_admin?: boolean;
}

export type MidisLookupStatus =
  | 'available'
  | 'already_claimed'
  | 'revoked'
  | 'inactive'
  | 'not_found';

export interface MidisLookupResult {
  status: MidisLookupStatus;
  record: MidisOllaRecord | null;
  message: string;
}

export interface MidisImportProgress {
  completedBatches: number;
  totalBatches: number;
  importedDocs: number;
  totalDocs: number;
  currentBatchSize: number;
}

export interface MidisPadronStats {
  totalImported: number;
  totalClaimed: number;
  totalRevoked: number;
  sample: MidisOllaRecord[];
}

export interface AiDetectedItemDraft {
  item_id: string;
  producto: string;
  categoria: FoodCategory;
  categoriaLabel: string;
  cantidad_estimada: number;
  unidad: string;
  peso_unitario_g: number;
  fecha_vencimiento: string | null;
  confianza: number;
  precio_original_ref: number;
  precio_recuperativo_sugerido: number;
  modalidad: PublicationMode;
  requiere_revision: boolean;
  observaciones: string;
}

export interface ImpactMetrics {
  kgRescued: number;
  citizenSavingsSoles: number;
  donationsDelivered: number;
  potentialBeneficiaries: number;
  estimatedRations: number;
  participatingBusinesses: number;
}

export interface ManagedEntity {
  id: string;
  name: string;
  type: 'COMERCIO' | 'ORGANIZACION';
  district: string;
  codeOrRuc: string;
  ubigeo?: string;
  codigoOllaComun?: string;
  ownerUid?: string;
  status: 'ACTIVO' | 'REVOCADO';
  detail: string;
}
