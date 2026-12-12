import React, { useMemo, useState } from 'react';
import type { Reservation, UserRole } from '../types/yapamas';

interface ReservationsViewProps {
  role: UserRole;
  reservations: Reservation[];
  onConfirmPickup: (reservationId: string, expectedCode?: string) => Promise<void>;
  onCancelReservation: (reservationId: string) => Promise<void>;
}

type StatusFilter = 'ALL' | 'CONFIRMED' | 'PICKED_UP' | 'CANCELLED';

function getStatusMeta(status: Reservation['status']): { label: string; badgeClass: string } {
  if (status === 'CONFIRMED') {
    return { label: 'Confirmado', badgeClass: 'bg-warning text-on-warning' };
  }
  if (status === 'PICKED_UP') {
    return { label: 'Recogido', badgeClass: 'bg-success text-on-success' };
  }
  return { label: 'Cancelado', badgeClass: 'bg-surface-variant text-on-surface-variant' };
}

export function ReservationsView({
  role,
  reservations,
  onConfirmPickup,
  onCancelReservation,
}: ReservationsViewProps) {
  const [codeInput, setCodeInput] = useState('');
  const [codeFeedback, setCodeFeedback] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [cancelTarget, setCancelTarget] = useState<Reservation | null>(null);

  const sortedReservations = useMemo(
    () => [...reservations].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)),
    [reservations]
  );

  const activeList = useMemo(
    () => sortedReservations.filter((r) => r.status === 'CONFIRMED'),
    [sortedReservations]
  );

  const counts = useMemo(
    () => ({
      ALL: sortedReservations.length,
      CONFIRMED: sortedReservations.filter((r) => r.status === 'CONFIRMED').length,
      PICKED_UP: sortedReservations.filter((r) => r.status === 'PICKED_UP').length,
      CANCELLED: sortedReservations.filter((r) => r.status === 'CANCELLED').length,
    }),
    [sortedReservations]
  );

  const visibleList = useMemo(() => {
    if (statusFilter === 'ALL') return sortedReservations;
    return sortedReservations.filter((r) => r.status === statusFilter);
  }, [sortedReservations, statusFilter]);

  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeFeedback(null);
    setCodeError(null);

    const norm = codeInput.trim().toUpperCase();
    const match = activeList.find((r) => r.pickupCode.toUpperCase() === norm);
    if (!match) {
      setCodeError('No encontramos un pedido pendiente con ese código.');
      return;
    }

    setBusyId(match.id);
    try {
      await onConfirmPickup(match.id, norm);
      setCodeInput('');
      setCodeFeedback(`Entrega confirmada para ${match.pickupCode} (${match.itemTitle}).`);
    } catch (err) {
      setCodeError(
        err instanceof Error ? err.message : 'No pudimos confirmar el código.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCard = async (res: Reservation) => {
    setCodeFeedback(null);
    setCodeError(null);
    setBusyId(res.id);
    try {
      await onConfirmPickup(res.id, role === 'empresa' ? res.pickupCode : undefined);
      setCodeFeedback(`Entrega ${res.pickupCode} confirmada.`);
    } catch (err) {
      setCodeError(
        err instanceof Error ? err.message : 'No pudimos confirmar la entrega.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCancel = async (res: Reservation) => {
    setCodeFeedback(null);
    setCodeError(null);
    setBusyId(res.id);
    try {
      await onCancelReservation(res.id);
      setCancelTarget(null);
      setCodeFeedback(`Pedido ${res.pickupCode} cancelado y stock liberado.`);
    } catch (err) {
      setCodeError(
        err instanceof Error ? err.message : 'No pudimos cancelar el pedido.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const filterChips: Array<{ id: StatusFilter; label: string }> = [
    { id: 'ALL', label: `Todos (${counts.ALL})` },
    { id: 'CONFIRMED', label: `Confirmado (${counts.CONFIRMED})` },
    { id: 'PICKED_UP', label: `Recogido (${counts.PICKED_UP})` },
    { id: 'CANCELLED', label: `Cancelado (${counts.CANCELLED})` },
  ];

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-lg">
      <section className="flex flex-col gap-gutter-xs">
        <h1 className="font-display text-display-lg-mobile md:text-headline-lg text-on-surface">
          {role === 'empresa'
            ? 'Gestión de entregas'
            : role === 'organizacion'
            ? 'Mis reservas de donaciones'
            : 'Mis pedidos'}
        </h1>
        <p className="font-body text-body-md md:text-body-lg text-on-surface-variant">
          {role === 'empresa'
            ? 'Verifica el código de recogida en tienda para confirmar entregas y registrar impacto.'
            : 'Consulta tus pedidos ordenados por fecha, presenta tu código de recogida o cancela pedidos pendientes.'}
        </p>
      </section>

      {role === 'empresa' && (
        <form
          onSubmit={(e) => void handleCodeSubmit(e)}
          className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col md:flex-row items-stretch md:items-end gap-gutter-md"
        >
          <label className="flex-1 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-lg text-on-surface">
              Validar código de recogida en caja
            </span>
            <input
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="Ej. YAP-4829"
              className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-code text-code-md uppercase focus:ring-2 focus:ring-primary"
            />
          </label>
          <button
            type="submit"
            disabled={Boolean(busyId)}
            className="min-h-[44px] px-gutter-xl rounded bg-primary text-on-primary font-label text-label-lg neu-primary disabled:opacity-60"
          >
            Confirmar código
          </button>
        </form>
      )}

      {codeFeedback && (
        <p
          className="font-label text-label-sm text-primary p-gutter-sm rounded bg-surface neu-inset"
          role="status"
        >
          {codeFeedback}
        </p>
      )}
      {codeError && (
        <p
          className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset"
          role="alert"
        >
          {codeError}
        </p>
      )}

      {/* Status Filter Chips */}
      <section
        aria-label="Filtrar pedidos por estado"
        className="flex flex-wrap items-center justify-between gap-gutter-sm"
      >
        <div className="flex flex-wrap items-center gap-gutter-xs" role="group">
          {filterChips.map((chip) => {
            const selected = statusFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setStatusFilter(chip.id)}
                className={`min-h-[40px] px-gutter-md rounded-full font-label text-label-sm transition-colors ${
                  selected
                    ? 'bg-primary text-on-primary neu-raised-sm'
                    : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
        <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
          Ordenados del más reciente al más antiguo
        </span>
      </section>

      {/* Unified Chronological List */}
      <section className="p-gutter-md md:p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
        {visibleList.length > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-md">
            {visibleList.map((res) => {
              const busy = busyId === res.id;
              const statusMeta = getStatusMeta(res.status);
              const priceLabel =
                res.mode === 'DONACION' ? 'Gratis' : `S/ ${res.totalPrice.toFixed(2)}`;

              return (
                <article
                  key={res.id}
                  className="p-gutter-md rounded bg-surface neu-inset flex flex-col justify-between gap-gutter-sm"
                >
                  <div className="flex flex-col gap-gutter-xs">
                    <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
                      <span className="font-code text-title-md text-primary tabular-nums">
                        {res.pickupCode}
                      </span>
                      <div className="flex items-center gap-gutter-xs flex-wrap">
                        <span className="h-6 inline-flex items-center px-gutter-sm rounded-full bg-surface text-primary border border-outline-variant font-code text-label-sm tabular-nums">
                          {res.mode === 'DONACION' ? 'Donación · Gratis' : priceLabel}
                        </span>
                        <span
                          className={`h-6 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>
                    </div>

                    <h2 className="font-title text-title-md text-on-surface">
                      {res.itemTitle} ({res.quantity} {res.unitLabel})
                    </h2>

                    <p className="font-body text-body-md text-on-surface-variant">
                      {role === 'empresa'
                        ? `Solicitante: ${res.requesterName}`
                        : `${res.businessName} · ${res.address}`}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-gutter-xs pt-gutter-xs border-t border-outline-variant/60 font-code text-label-sm text-on-surface-variant tabular-nums">
                      <span>Recogida: {res.pickupWindow}</span>
                      <span>{res.createdAt}</span>
                    </div>
                  </div>

                  {res.status === 'CONFIRMED' && (
                    <div className="flex items-center justify-end gap-gutter-sm pt-gutter-xs">
                      {role === 'empresa' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirmCard(res)}
                          className="min-h-[42px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary hover:brightness-110 disabled:opacity-60"
                        >
                          {busy ? 'Confirmando...' : 'Confirmar entrega'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setCancelTarget(res)}
                          className="min-h-[42px] px-gutter-md rounded bg-surface text-danger font-label text-label-sm neu-raised-sm hover:brightness-95 disabled:opacity-60"
                        >
                          {busy ? 'Cancelando...' : 'Cancelar pedido'}
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="py-gutter-xl px-gutter-md flex flex-col items-center text-center gap-gutter-sm">
            <span
              className="material-symbols-outlined text-display-lg text-on-surface-variant"
              aria-hidden="true"
            >
              receipt_long
            </span>
            <h2 className="font-title text-title-md text-on-surface">
              {sortedReservations.length === 0
                ? role === 'empresa'
                  ? 'Aún no tienes pedidos ni entregas registradas'
                  : 'Aún no tienes pedidos realizados'
                : 'No hay pedidos en este estado'}
            </h2>
            <p className="font-body text-body-md text-on-surface-variant max-w-md">
              {sortedReservations.length === 0
                ? role === 'empresa'
                  ? 'Cuando un ciudadano o una olla común reserve una publicación, aparecerá aquí con su código de recogida.'
                  : 'Cuando confirmes un pedido en el catálogo o de una donación, aparecerá aquí con su código de recogida.'
                : 'Prueba cambiando el filtro superior para ver tus demás pedidos.'}
            </p>
          </div>
        )}
      </section>

      {/* Explicit Cancel Confirmation Modal */}
      {cancelTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-order-title"
          className="fixed inset-0 z-50 bg-on-surface/40 flex items-center justify-center p-gutter-md"
        >
          <div className="w-full max-w-md p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col gap-gutter-md">
            <h2 id="cancel-order-title" className="font-headline text-title-lg text-on-surface">
              ¿Cancelar este pedido?
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Se cancelará el pedido <strong className="font-code">{cancelTarget.pickupCode}</strong>{' '}
              ({cancelTarget.itemTitle} · {cancelTarget.quantity} {cancelTarget.unitLabel}) y el
              stock volverá a estar disponible en el catálogo.
            </p>
            <div className="flex items-center gap-gutter-sm">
              <button
                type="button"
                disabled={busyId === cancelTarget.id}
                onClick={() => setCancelTarget(null)}
                className="flex-1 min-h-[44px] px-gutter-md rounded bg-surface text-on-surface font-label text-label-lg neu-raised-sm"
              >
                Volver
              </button>
              <button
                type="button"
                disabled={busyId === cancelTarget.id}
                onClick={() => void handleConfirmCancel(cancelTarget)}
                className="flex-1 min-h-[44px] px-gutter-md rounded bg-danger text-on-danger font-label text-label-lg disabled:opacity-60"
              >
                {busyId === cancelTarget.id ? 'Cancelando...' : 'Sí, cancelar pedido'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
