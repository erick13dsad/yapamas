export type GrantedUserRole = 'ciudadano' | 'empresa' | 'organizacion';
export type UserRole = GrantedUserRole | 'admin';

export type AppRoute =
  | 'catalogo'
  | 'publicacion'
  | 'perfil'
  | 'reservas'
  | 'impacto'
  | 'comercio'
  | 'olla'
  | 'admin'
  | 'login'
  | 'registro';

export type PendingProtectedAction =
  | { type: 'reserve'; item: SurplusItem; quantity: number; returnPath: string }
  | { type: 'navigate'; returnPath: string };

export type FoodCategory = 'panaderia' | 'frutas' | 'comidas' | 'lacteos';

export type PublicationMode = 'VENTA' | 'DONACION';

export interface UserProfile {
  uid: string;
  nombre: string;
  email: string;
  fotoUrl: string;
  roles: GrantedUserRole[];
  distrito: string;
  estado: 'ACTIVO' | 'REVOCADO';
  comercioNombre?: string;
  comercioRuc?: string;
  comercioDireccion?: string;
  comercioLat?: number;
  comercioLng?: number;
  ollaCodigo?: string;
  ollaNombre?: string;
  ollaDireccion?: string;
  ollaBeneficiarios?: number;
  ollaLat?: number;
  ollaLng?: number;
  ollaUbicacionConfirmada?: boolean;
  ollaUbicacionAproximada?: boolean;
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
  status: 'AVAILABLE' | 'RESERVED' | 'COMPLETED' | 'EXPIRED' | 'CANCELLED';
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
  createdAtMs: number;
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
  peso_total_estimado_kg: number;
  fecha_vencimiento: string | null;
  confianza: number;
  precio_original_ref: number;
  precio_recuperativo_sugerido: number;
  precio_min_sugerido: number;
  precio_max_sugerido: number;
  descuento_sugerido_pct: number;
  modalidad: PublicationMode;
  recogida_desde: string;
  recogida_hasta: string;
  requiere_revision: boolean;
  observaciones: string;
}

export interface AiPhotoAnalysisResult {
  model: string;
  latencyMs: number;
  tieneAudio: boolean;
  resumenGeneral: string;
  transcripcionAudio: string;
  pesoTotalEstimadoKg: number;
  items: AiDetectedItemDraft[];
  logId: string | null;
}

export interface AiLogRecord {
  id: string;
  uid: string;
  businessId: string;
  endpoint: '/api/ia/analizar-foto' | '/api/ia/explicar-donacion' | '/api/ia/asistente';
  modelo: string;
  estado: 'SUCCESS' | 'ERROR' | 'FALLBACK_MANUAL';
  tieneAudio: boolean;
  itemsDetectados: number;
  pesoTotalEstimadoKg: number;
  latenciaMs: number;
  publicacionesCreadas: number;
  errorMensaje: string;
  createdAt: string;
}

export interface ImpactMetrics {
  kgRescued: number;
  citizenSavingsSoles: number;
  donationsDelivered: number;
  potentialBeneficiaries: number;
  estimatedRations: number;
  participatingBusinesses: number;
}

export interface ImpactBreakdown {
  ventasCount: number;
  donacionesCount: number;
  kgVenta: number;
  kgDonacion: number;
}

export interface ImpactRecentEvent {
  id: string;
  tipo: 'VENTA' | 'DONACION';
  kg: number;
  ahorro: number;
  racionesEstimadas: number;
  distrito: string;
  fechaLabel: string;
  fechaMs: number;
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

export type NotificationType =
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

export interface AppNotification {
  id: string;
  destinoUid: string;
  rolDestino: UserRole;
  tipo: NotificationType;
  titulo: string;
  mensaje: string;
  publicationId: string;
  reservationId: string;
  explicacionIa?: string;
  racionesEstimadas?: number;
  distanciaKm?: number;
  leida: boolean;
  creadaEnMs: number;
  creadaEnLabel: string;
}
