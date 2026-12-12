import React, { useState } from 'react';
import type { Reservation, UserRole } from '../types/yapamas';

interface ReservationsViewProps {
  role: UserRole;
  reservations: Reservation[];
  onConfirmPickup: (reservationId: string, expectedCode?: string) => Promise<void>;
  onCancelReservation: (reservationId: string) => Promise<void>;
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

  const activeList = reservations.filter((r) => r.status === 'CONFIRMED');
  const historyList = reservations.filter((r) => r.status !== 'CONFIRMED');

  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeFeedback(null);
    setCodeError(null);

    const norm = codeInput.trim().toUpperCase();
    const match = activeList.find((r) => r.pickupCode.toUpperCase() === norm);
    if (!match) {
      setCodeError('No encontramos una reserva pendiente con ese código.');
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
      await onConfirmPickup(res.id, role === 'comercio' ? res.pickupCode : undefined);
      setCodeFeedback(`Entrega ${res.pickupCode} confirmada.`);
    } catch (err) {
      setCodeError(
        err instanceof Error ? err.message : 'No pudimos confirmar la entrega.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelCard = async (res: Reservation) => {
    setCodeFeedback(null);
    setCodeError(null);
    setBusyId(res.id);
    try {
      await onCancelReservation(res.id);
      setCodeFeedback(`Reserva ${res.pickupCode} cancelada y stock liberado.`);
    } catch (err) {
      setCodeError(
        err instanceof Error ? err.message : 'No pudimos cancelar la reserva.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-lg">
      <section className="flex flex-col gap-gutter-xs">
        <h1 className="font-display text-display-lg-mobile md:text-headline-lg text-on-surface">
          {role === 'comercio'
            ? 'Gestión de entregas'
            : role === 'organizacion'
            ? 'Reservas y recepciones de olla común'
            : 'Mis reservas y códigos de recogida'}
        </h1>
        <p className="font-body text-body-md md:text-body-lg text-on-surface-variant">
          {role === 'comercio'
            ? 'Verifica el código de recogida en tienda para actualizar stock e impacto en Firestore.'
            : 'Recogida directa en el establecimiento presentando tu código.'}
        </p>
      </section>

      {role === 'comercio' && (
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
        <p className="font-label text-label-sm text-primary p-gutter-sm rounded bg-surface neu-inset" role="status">
          {codeFeedback}
        </p>
      )}
      {codeError && (
        <p className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset" role="alert">
          {codeError}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-start">
        {/* Active Reservations */}
        <section className="lg:col-span-7 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-on-surface">Pendientes de recogida</h2>
            <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-warning text-on-warning font-label text-label-sm tabular-nums">
              {activeList.length} {activeList.length === 1 ? 'activa' : 'activas'}
            </span>
          </header>

          {activeList.length > 0 ? (
            <div className="flex flex-col gap-gutter-md">
              {activeList.map((res) => {
                const busy = busyId === res.id;
                return (
                  <article
                    key={res.id}
                    className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-sm"
                  >
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <span className="font-code text-code-md text-primary tabular-nums">
                        {res.pickupCode}
                      </span>
                      <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-surface text-primary border border-outline-variant font-label text-label-sm">
                        {res.mode === 'DONACION'
                          ? 'Donación solidaria'
                          : `Venta · S/ ${res.totalPrice.toFixed(2)}`}
                      </span>
                    </div>

                    <div className="flex flex-col gap-gutter-xs">
                      <h3 className="font-title text-title-md text-on-surface">
                        {res.itemTitle} ({res.quantity} {res.unitLabel})
                      </h3>
                      <p className="font-body text-body-md text-on-surface-variant">
                        {role === 'comercio'
                          ? `${res.requesterName} · Recoge ${res.pickupWindow}`
                          : `${res.businessName} · ${res.address}`}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs">
                      <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
                        Horario: {res.pickupWindow}
                      </span>

                      {role === 'ciudadano' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCancelCard(res)}
                          className="min-h-[40px] px-gutter-md rounded bg-surface text-danger font-label text-label-sm neu-raised-sm disabled:opacity-60"
                        >
                          {busy ? 'Cancelando...' : 'Cancelar reserva'}
                        </button>
                      ) : (
                        <div className="flex items-center gap-gutter-xs">
                          {role === 'organizacion' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleCancelCard(res)}
                              className="min-h-[40px] px-gutter-sm rounded bg-surface text-danger font-label text-label-sm neu-raised-sm disabled:opacity-60"
                            >
                              Cancelar
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleConfirmCard(res)}
                            className="min-h-[40px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary disabled:opacity-60"
                          >
                            {busy
                              ? 'Confirmando...'
                              : role === 'organizacion'
                              ? 'Confirmar recepción'
                              : 'Confirmar entrega'}
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="font-body text-body-md text-on-surface-variant py-gutter-md">
              No hay reservas pendientes por recoger en este momento.
            </p>
          )}
        </section>

        {/* History */}
        <section className="lg:col-span-5 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
          <h2 className="font-headline text-title-lg text-on-surface">Historial reciente</h2>
          {historyList.length > 0 ? (
            <div className="flex flex-col gap-gutter-sm">
              {historyList.map((res) => (
                <div
                  key={res.id}
                  className="p-gutter-sm rounded bg-surface neu-inset flex items-center justify-between gap-gutter-sm"
                >
                  <div className="flex flex-col min-w-0">
                    <span className="font-title text-title-md text-on-surface truncate">
                      {res.itemTitle}
                    </span>
                    <span className="font-body text-body-md text-on-surface-variant truncate">
                      {res.createdAt} · {res.businessName}
                    </span>
                  </div>
                  <span
                    className={`h-7 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm shrink-0 ${
                      res.status === 'PICKED_UP'
                        ? 'bg-success text-on-success'
                        : 'bg-surface-variant text-on-surface-variant'
                    }`}
                  >
                    {res.status === 'PICKED_UP' ? 'Entregado' : 'Cancelada'}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="font-body text-body-md text-on-surface-variant">
              Aún no registras entregas completadas.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
