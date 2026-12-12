import React, { useEffect, useState } from 'react';
import type { AppNotification, NotificationType, UserRole } from '../types/yapamas';

interface NotificationsDrawerProps {
  open: boolean;
  activeViewRole: UserRole;
  notifications: AppNotification[];
  loading: boolean;
  error?: string | null;
  onClose: () => void;
  onMarkRead: (notificationId: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onSelectNotification: (notification: AppNotification) => void;
}

const ROLE_DISPLAY: Record<UserRole, string> = {
  ciudadano: 'Ciudadano',
  empresa: 'Empresa',
  organizacion: 'Olla común',
  admin: 'Administración',
};

const NOTIFICATION_META: Record<
  NotificationType,
  { icon: string; toneClass: string; badge: string }
> = {
  NUEVA_DONACION_CERCANA: {
    icon: 'volunteer_activism',
    toneClass: 'text-success',
    badge: 'Donación priorizada',
  },
  RESERVA_CONFIRMADA: {
    icon: 'confirmation_number',
    toneClass: 'text-primary',
    badge: 'Reserva',
  },
  RECORDATORIO_RECOGIDA: {
    icon: 'schedule',
    toneClass: 'text-warning',
    badge: 'Recordatorio',
  },
  DONACION_CANCELADA_O_VENCIDA: {
    icon: 'event_busy',
    toneClass: 'text-danger',
    badge: 'Donación',
  },
  NUEVA_RESERVA_VENTA: {
    icon: 'shopping_bag',
    toneClass: 'text-primary',
    badge: 'Venta',
  },
  NUEVA_RESERVA_DONACION: {
    icon: 'volunteer_activism',
    toneClass: 'text-success',
    badge: 'Donación',
  },
  RECOGIDA_CONFIRMADA: {
    icon: 'task_alt',
    toneClass: 'text-success',
    badge: 'Entrega',
  },
  STOCK_AGOTADO: {
    icon: 'inventory_2',
    toneClass: 'text-warning',
    badge: 'Stock',
  },
  PUBLICACION_POR_VENCER_O_VENCIDA: {
    icon: 'hourglass_bottom',
    toneClass: 'text-warning',
    badge: 'Publicación',
  },
  PUBLICACION_ACTUALIZADA_O_CANCELADA: {
    icon: 'info',
    toneClass: 'text-danger',
    badge: 'Actualización',
  },
  RESERVA_CANCELADA: {
    icon: 'cancel',
    toneClass: 'text-on-surface-variant',
    badge: 'Cancelada',
  },
  ROL_CONCEDIDO: {
    icon: 'verified_user',
    toneClass: 'text-primary',
    badge: 'Rol activado',
  },
  NUEVA_SOLICITUD_ROL: {
    icon: 'admin_panel_settings',
    toneClass: 'text-primary',
    badge: 'Supervisión',
  },
};

export function NotificationsDrawer({
  open,
  activeViewRole,
  notifications,
  loading,
  error,
  onClose,
  onMarkRead,
  onMarkAllRead,
  onSelectNotification,
}: NotificationsDrawerProps) {
  const [markingAll, setMarkingAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setActionError(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const unreadCount = notifications.filter((n) => !n.leida).length;

  const handleMarkAll = async () => {
    if (unreadCount === 0 || markingAll) return;
    setActionError(null);
    setMarkingAll(true);
    try {
      await onMarkAllRead();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No pudimos marcar las notificaciones como leídas.'
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const handleMarkOne = async (id: string) => {
    setActionError(null);
    try {
      await onMarkRead(id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No pudimos marcar la notificación como leída.'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Buzón de notificaciones"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-md h-full bg-surface neu-raised border-l border-outline-variant flex flex-col">
        {/* Drawer Header */}
        <header className="px-gutter-lg py-gutter-md border-b border-outline-variant flex flex-col gap-gutter-sm">
          <div className="flex items-center justify-between gap-gutter-sm">
            <div className="flex items-center gap-gutter-sm min-w-0">
              <div className="w-10 h-10 rounded bg-primary text-on-primary neu-primary flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  notifications
                </span>
              </div>
              <div className="flex flex-col min-w-0">
                <h2 className="font-headline text-title-lg text-on-surface truncate">
                  Notificaciones
                </h2>
                <span className="font-body text-label-sm text-on-surface-variant truncate">
                  Vista activa: <strong className="text-primary">{ROLE_DISPLAY[activeViewRole]}</strong>
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar notificaciones"
              className="w-10 h-10 rounded-full bg-surface text-on-surface neu-raised-sm inline-flex items-center justify-center hover:text-primary shrink-0"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                close
              </span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
              {unreadCount === 0
                ? 'Todo al día'
                : `${unreadCount} sin leer de ${notifications.length}`}
            </span>

            {unreadCount > 0 && (
              <button
                type="button"
                disabled={markingAll}
                onClick={() => void handleMarkAll()}
                className="min-h-[34px] px-gutter-sm rounded bg-surface text-primary font-label text-label-sm neu-raised-sm inline-flex items-center gap-gutter-xs hover:brightness-95 disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                  done_all
                </span>
                <span>{markingAll ? 'Marcando...' : 'Marcar todas como leídas'}</span>
              </button>
            )}
          </div>
        </header>

        {/* Notifications List */}
        <div className="flex-1 overflow-y-auto p-gutter-md flex flex-col gap-gutter-sm">
          {(error || actionError) && (
            <p
              role="alert"
              className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset border border-danger/30"
            >
              {actionError || error}
            </p>
          )}
          {loading ? (
            <div className="flex flex-col gap-gutter-sm">
              <div className="h-24 rounded-md bg-surface neu-inset animate-pulse" />
              <div className="h-24 rounded-md bg-surface neu-inset animate-pulse" />
            </div>
          ) : notifications.length === 0 ? (
            <div className="my-auto p-gutter-xl rounded-md bg-surface neu-inset flex flex-col items-center text-center gap-gutter-sm">
              <div className="w-12 h-12 rounded-full bg-surface neu-raised-sm flex items-center justify-center text-on-surface-variant">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                  notifications_none
                </span>
              </div>
              <h3 className="font-title text-title-md text-on-surface">
                Sin notificaciones en {ROLE_DISPLAY[activeViewRole]}
              </h3>
              <p className="font-body text-body-md text-on-surface-variant text-pretty">
                Aquí recibirás avisos en tiempo real de tus reservas, entregas, donaciones
                priorizadas y actualizaciones de tu cuenta.
              </p>
            </div>
          ) : (
            notifications.map((item) => {
              const meta = NOTIFICATION_META[item.tipo] || {
                icon: 'notifications',
                toneClass: 'text-primary',
                badge: 'Aviso',
              };
              return (
                <article
                  key={item.id}
                  onClick={() => onSelectNotification(item)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectNotification(item);
                    }
                  }}
                  className={`p-gutter-md rounded-md text-left cursor-pointer transition-all flex flex-col gap-gutter-xs focus-visible:outline-2 focus-visible:outline-primary ${
                    item.leida
                      ? 'bg-surface neu-inset opacity-85 hover:opacity-100'
                      : 'bg-surface neu-raised-sm border-l-4 border-primary'
                  }`}
                >
                  <div className="flex items-start justify-between gap-gutter-sm">
                    <div className="flex items-center gap-gutter-xs min-w-0">
                      <span
                        className={`material-symbols-outlined text-title-md shrink-0 ${meta.toneClass}`}
                        aria-hidden="true"
                      >
                        {meta.icon}
                      </span>
                      <span className="font-label text-label-sm text-on-surface-variant uppercase truncate">
                        {meta.badge}
                      </span>
                      {!item.leida && (
                        <span
                          className="w-2 h-2 rounded-full bg-primary shrink-0"
                          aria-label="No leída"
                        />
                      )}
                    </div>
                    <span className="font-code text-label-sm text-on-surface-variant shrink-0 tabular-nums">
                      {item.creadaEnLabel}
                    </span>
                  </div>

                  <h3 className="font-title text-title-md text-on-surface">{item.titulo}</h3>
                  <p className="font-body text-body-md text-on-surface-variant text-pretty">
                    {item.mensaje}
                  </p>

                  {/* Optional Gemini AI priority & estimated rations block for donations */}
                  {(item.explicacionIa ||
                    typeof item.racionesEstimadas === 'number' ||
                    typeof item.distanciaKm === 'number') && (
                    <div className="mt-gutter-xs p-gutter-sm rounded bg-surface neu-inset flex flex-col gap-gutter-xs border border-primary/20">
                      <div className="flex flex-wrap items-center gap-gutter-sm">
                        {typeof item.distanciaKm === 'number' && (
                          <span className="font-code text-label-sm text-primary tabular-nums inline-flex items-center gap-1">
                            <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                              location_on
                            </span>
                            {item.distanciaKm} km
                          </span>
                        )}
                        {typeof item.racionesEstimadas === 'number' && item.racionesEstimadas > 0 && (
                          <span className="font-code text-label-sm text-success tabular-nums inline-flex items-center gap-1">
                            <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                              restaurant
                            </span>
                            ~{item.racionesEstimadas} raciones est.
                          </span>
                        )}
                      </div>
                      {item.explicacionIa && (
                        <p className="font-body text-label-sm text-on-surface">
                          <span className="font-label text-primary">Prioridad IA: </span>
                          {item.explicacionIa}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs">
                    <span className="font-label text-label-sm text-primary inline-flex items-center gap-1">
                      <span>Ver detalle</span>
                      <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                        arrow_forward
                      </span>
                    </span>

                    {!item.leida && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleMarkOne(item.id);
                        }}
                        className="min-h-[30px] px-gutter-sm rounded bg-surface text-on-surface-variant font-label text-label-sm neu-raised-sm hover:text-primary"
                      >
                        Marcar leída
                      </button>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
