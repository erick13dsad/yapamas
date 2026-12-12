import { doc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { AppNotification, NotificationType, UserRole } from '../types/yapamas';

async function getVerifiedIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Debes iniciar sesión para continuar.');
  }
  return user.getIdToken();
}

function formatNotificationTime(val: unknown): { ms: number; label: string } {
  if (val instanceof Timestamp) {
    const date = val.toDate();
    const diffMin = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
    if (diffMin < 1) {
      return { ms: date.getTime(), label: 'Hace un momento' };
    }
    if (diffMin < 60) {
      return { ms: date.getTime(), label: `Hace ${diffMin} min` };
    }
    if (diffMin < 1440) {
      const hrs = Math.floor(diffMin / 60);
      return { ms: date.getTime(), label: `Hace ${hrs} h` };
    }
    const label =
      date.toLocaleDateString('es-PE', { day: '2-digit', month: 'short' }) +
      ' · ' +
      date.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false });
    return { ms: date.getTime(), label };
  }
  return { ms: Date.now(), label: 'Ahora' };
}

export function mapNotificationDoc(
  docId: string,
  data: Record<string, unknown>
): AppNotification {
  const { ms, label } = formatNotificationTime(data.creada_en);
  const rawRole = String(data.rol_destino || 'ciudadano');
  const rolDestino: UserRole =
    rawRole === 'empresa' || rawRole === 'organizacion' || rawRole === 'admin'
      ? rawRole
      : 'ciudadano';

  return {
    id: String(data.id || docId),
    destinoUid: String(data.destino_uid || ''),
    rolDestino,
    tipo: (String(data.tipo || 'RESERVA_CONFIRMADA') as NotificationType),
    titulo: String(data.titulo || 'Notificación'),
    mensaje: String(data.mensaje || ''),
    publicationId: typeof data.publication_id === 'string' ? data.publication_id : '',
    reservationId: typeof data.reservation_id === 'string' ? data.reservation_id : '',
    explicacionIa:
      typeof data.explicacion_ia === 'string' && data.explicacion_ia.trim().length > 0
        ? data.explicacion_ia.trim()
        : undefined,
    racionesEstimadas:
      typeof data.raciones_estimadas === 'number' && Number.isFinite(data.raciones_estimadas)
        ? data.raciones_estimadas
        : undefined,
    distanciaKm:
      typeof data.distancia_km === 'number' && Number.isFinite(data.distancia_km)
        ? data.distancia_km
        : undefined,
    leida: Boolean(data.leida),
    creadaEnMs: ms,
    creadaEnLabel: label,
  };
}

/**
 * Only updates the `leida` field on the user's own notification.
 * Creating or deleting notifications from the client is strictly forbidden.
 */
export async function markNotificationAsReadInFirestore(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { leida: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export async function markAllNotificationsAsReadInFirestore(
  notificationIds: string[]
): Promise<void> {
  if (notificationIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const id of notificationIds.slice(0, 100)) {
      batch.update(doc(db, 'notifications', id), { leida: true });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'notifications');
  }
}

export interface ServerNotificationResult {
  ok: boolean;
  notifiedCount: number;
  aiUsed?: boolean;
  error?: string;
}

export async function notifyDonationPublishedOnServer(
  publicationId: string
): Promise<ServerNotificationResult> {
  try {
    const idToken = await getVerifiedIdToken();
    const res = await fetch('/api/notificaciones/donacion-publicada', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ publicationId }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      notifiedCount?: number;
      aiUsed?: boolean;
      error?: string;
    };
    if (!res.ok || !payload.ok) {
      const errorMsg = payload.error || `Error HTTP ${res.status} al notificar donación.`;
      console.error('[notifications] donacion-publicada failed:', errorMsg);
      return { ok: false, notifiedCount: 0, error: errorMsg };
    }
    return {
      ok: true,
      notifiedCount: Number(payload.notifiedCount ?? 0),
      aiUsed: Boolean(payload.aiUsed),
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Error de red al notificar donación.';
    console.error('[notifications] notifyDonationPublishedOnServer failed:', err);
    return { ok: false, notifiedCount: 0, error: errorMsg };
  }
}

export async function notifyReservationEventOnServer(
  reservationId: string,
  eventType: 'CREATED' | 'CANCELLED' | 'PICKED_UP'
): Promise<ServerNotificationResult> {
  try {
    const idToken = await getVerifiedIdToken();
    const res = await fetch('/api/notificaciones/evento-reserva', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ reservationId, eventType }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      notifiedCount?: number;
      error?: string;
    };
    if (!res.ok || !payload.ok) {
      const errorMsg = payload.error || `Error HTTP ${res.status} al notificar reserva (${eventType}).`;
      console.error(`[notifications] evento-reserva (${eventType}) failed:`, errorMsg);
      return { ok: false, notifiedCount: 0, error: errorMsg };
    }
    return {
      ok: true,
      notifiedCount: Number(payload.notifiedCount ?? 0),
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Error de red al notificar reserva.';
    console.error(`[notifications] notifyReservationEventOnServer (${eventType}) failed:`, err);
    return { ok: false, notifiedCount: 0, error: errorMsg };
  }
}

export async function notifyPublicationEventOnServer(
  publicationId: string,
  eventType: 'CANCELLED' | 'EXPIRED' | 'EXPIRING_SOON'
): Promise<ServerNotificationResult> {
  try {
    const idToken = await getVerifiedIdToken();
    const res = await fetch('/api/notificaciones/evento-publicacion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ publicationId, eventType }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      notifiedCount?: number;
      error?: string;
    };
    if (!res.ok || !payload.ok) {
      const errorMsg = payload.error || `Error HTTP ${res.status} al notificar publicación (${eventType}).`;
      console.error(`[notifications] evento-publicacion (${eventType}) failed:`, errorMsg);
      return { ok: false, notifiedCount: 0, error: errorMsg };
    }
    return {
      ok: true,
      notifiedCount: Number(payload.notifiedCount ?? 0),
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Error de red al notificar publicación.';
    console.error(`[notifications] notifyPublicationEventOnServer (${eventType}) failed:`, err);
    return { ok: false, notifiedCount: 0, error: errorMsg };
  }
}
