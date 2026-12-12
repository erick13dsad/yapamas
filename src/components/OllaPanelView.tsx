import { useState } from 'react';
import type { Reservation, SurplusItem, UserProfile } from '../types/yapamas';
import { ResilientImage } from './ResilientImage';

interface OllaPanelViewProps {
  user: UserProfile;
  donations: SurplusItem[];
  activeReservations: Reservation[];
  historyReservations: Reservation[];
  loading: boolean;
  onReserveDonation: (item: SurplusItem) => Promise<Reservation>;
  onConfirmReception: (reservationId: string) => Promise<void>;
}

export function OllaPanelView({
  user,
  donations,
  activeReservations,
  historyReservations,
  loading,
  onReserveDonation,
  onConfirmReception,
}: OllaPanelViewProps) {
  const [reservingId, setReservingId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const ollaCode = user.ollaCodigo || 'Sin código';
  const ollaName = user.ollaNombre || 'Olla Común';
  const beneficiaries = user.ollaBeneficiarios || 0;
  const isRevoked = user.estado === 'REVOCADO';
  const deliveredCount = historyReservations.length;
  const activeIds = new Set(activeReservations.map((r) => r.itemId));

  const handleReserve = async (don: SurplusItem) => {
    setFeedback(null);
    setErrorMsg(null);
    setReservingId(don.id);
    try {
      const created = await onReserveDonation(don);
      setFeedback(`Donación reservada con código ${created.pickupCode}.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos reservar esta donación.'
      );
    } finally {
      setReservingId(null);
    }
  };

  const handleConfirm = async (res: Reservation) => {
    setFeedback(null);
    setErrorMsg(null);
    setConfirmingId(res.id);
    try {
      await onConfirmReception(res.id);
      setFeedback(`Recepción confirmada para ${res.itemTitle}.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos confirmar la recepción.'
      );
    } finally {
      setConfirmingId(null);
    }
  };

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-md md:gap-gutter-xl">
      {/* Organization Profile Card */}
      <section
        id="perfil-olla"
        aria-label="Perfil de la organización"
        className="p-gutter-md md:p-gutter-xl rounded-md bg-surface neu-raised grid grid-cols-1 lg:grid-cols-12 gap-gutter-md lg:gap-gutter-xl items-center"
      >
        <div className="lg:col-span-6 flex flex-col gap-gutter-xs md:gap-gutter-sm">
          <div className="flex items-center justify-between lg:justify-start gap-gutter-sm flex-wrap">
            <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-surface text-primary border border-outline-variant font-code text-code-md neu-raised-sm tabular-nums">
              {ollaCode}
            </span>
            <span className="font-body text-body-md text-on-surface-variant">
              Representante: {user.nombre}
            </span>
          </div>
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface">
            {ollaName}
          </h1>
          <p className="font-body text-body-md md:text-body-lg text-on-surface-variant">
            {user.distrito}, Lima Metropolitana · Declaración de representante registrada en Firestore.
          </p>
        </div>

        <div className="lg:col-span-6 grid grid-cols-3 gap-gutter-xs md:gap-gutter-md items-stretch">
          <div className="p-gutter-sm md:p-gutter-md rounded bg-surface neu-inset flex flex-col justify-between gap-gutter-xs text-center md:text-left">
            <span className="font-label text-label-sm text-on-surface-variant">BENEFICIARIOS</span>
            <p className="font-headline text-title-lg md:text-headline-md text-primary tabular-nums">
              {beneficiaries}
            </p>
            <span className="hidden md:inline font-body text-body-md text-on-surface-variant">
              en padrón
            </span>
          </div>
          <div className="p-gutter-sm md:p-gutter-md rounded bg-surface neu-inset flex flex-col justify-between gap-gutter-xs text-center md:text-left">
            <span className="font-label text-label-sm text-on-surface-variant">RECIBIDAS</span>
            <p className="font-headline text-title-lg md:text-headline-md text-primary tabular-nums">
              {deliveredCount}
            </p>
            <span className="hidden md:inline font-body text-body-md text-on-surface-variant">
              entregas confirmadas
            </span>
          </div>
          <div className="p-gutter-sm md:p-gutter-md rounded bg-surface neu-inset flex flex-col justify-between gap-gutter-xs text-center md:text-left">
            <span className="font-label text-label-sm text-on-surface-variant">POR RECOGER</span>
            <p className="font-headline text-title-lg md:text-headline-md text-primary tabular-nums">
              {activeReservations.length}
            </p>
            <span className="hidden md:inline font-body text-body-md text-on-surface-variant">
              reservas activas
            </span>
          </div>
        </div>
      </section>

      {feedback && (
        <p className="font-label text-label-sm text-primary p-gutter-sm rounded bg-surface neu-inset" role="status">
          {feedback}
        </p>
      )}
      {errorMsg && (
        <p className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset" role="alert">
          {errorMsg}
        </p>
      )}

      {/* Main Grid: Available Donations + Active Reservations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg md:gap-gutter-xl items-start">
        {/* Left (7 cols): Donation Alerts */}
        <section
          id="donaciones"
          aria-label="Donaciones solidarias disponibles"
          className="lg:col-span-7 flex flex-col gap-gutter-md"
        >
          <header className="flex items-center justify-between gap-gutter-md">
            <div className="flex flex-col gap-gutter-xs">
              <h2 className="font-headline text-title-lg md:text-headline-md text-on-surface">
                Donaciones solidarias cercanas
              </h2>
              <p className="font-body text-body-md text-on-surface-variant">
                Ordenadas por distancia referencial a {user.distrito}.
              </p>
            </div>
            <span className="font-code text-code-md text-primary tabular-nums shrink-0">
              {donations.filter((d) => d.availableQty > 0 && d.status === 'AVAILABLE').length} disponibles
            </span>
          </header>

          {loading ? (
            <div className="h-44 rounded-md bg-surface neu-inset animate-pulse" />
          ) : donations.length > 0 ? (
            <div className="flex flex-col gap-gutter-md">
              {donations.map((don) => {
                const soldOut = don.availableQty <= 0 || don.status !== 'AVAILABLE';
                const alreadyMine = activeIds.has(don.id);
                const busy = reservingId === don.id;
                return (
                  <article
                    key={don.id}
                    className="p-gutter-md rounded-md bg-surface neu-raised grid grid-cols-1 md:grid-cols-12 gap-gutter-md items-center"
                  >
                    <div className="md:col-span-4 rounded overflow-hidden">
                      <ResilientImage
                        src={don.imageUrl}
                        alt={don.imageAlt}
                        className="w-full h-36 object-cover"
                      />
                    </div>
                    <div className="md:col-span-8 flex flex-col justify-between gap-gutter-sm">
                      <div className="flex items-center justify-between gap-gutter-sm">
                        <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-surface text-primary border border-outline-variant font-label text-label-sm neu-raised-sm">
                          {don.priorityLabel || `${don.district} · ${don.distanceKm} km`}
                        </span>
                        <span className="font-code text-code-md text-on-surface-variant tabular-nums">
                          {don.pickupWindow}
                        </span>
                      </div>

                      <div className="flex flex-col gap-gutter-xs">
                        <h3 className="font-title text-title-lg text-on-surface">{don.title}</h3>
                        <p className="font-body text-body-md text-on-surface-variant">
                          {don.businessName} · {don.address}
                        </p>
                      </div>

                      {/* Referential Rations Info */}
                      <div className="p-gutter-sm rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
                        <div className="flex items-center justify-between gap-gutter-xs">
                          <span className="font-label text-label-sm text-primary inline-flex items-center gap-gutter-xs">
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                              restaurant
                            </span>
                            <span>Cercanía y raciones referenciales</span>
                          </span>
                          <span className="font-code text-code-md text-primary tabular-nums">
                            ~{don.estimatedRations || 20} raciones
                          </span>
                        </div>
                        <p className="font-body text-label-sm text-on-surface-variant">
                          {don.availableQty} {don.unit} disponibles ·{' '}
                          <span className="text-on-surface">
                            {don.rationAssumption || 'Estimación referencial: ~300 g por ración.'}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-xs">
                        <span className="font-title text-title-md text-primary">
                          Donación gratuita (S/ 0.00)
                        </span>
                        <button
                          type="button"
                          disabled={soldOut || alreadyMine || busy || isRevoked}
                          onClick={() => void handleReserve(don)}
                          className={`w-full sm:w-auto min-h-[44px] px-gutter-lg rounded font-label text-label-lg disabled:opacity-60 ${
                            isRevoked
                              ? 'bg-danger text-on-danger'
                              : soldOut || alreadyMine
                              ? 'bg-success text-on-success'
                              : 'bg-primary text-on-primary neu-primary hover:brightness-110'
                          }`}
                        >
                          <span>
                            {isRevoked
                              ? 'Acceso revocado'
                              : busy
                              ? 'Reservando...'
                              : alreadyMine
                              ? 'Reservada por ti'
                              : soldOut
                              ? 'Ya reservada'
                              : 'Reservar donación'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <section className="p-gutter-xl rounded-md bg-surface neu-inset text-center flex flex-col items-center gap-gutter-sm">
              <span className="material-symbols-outlined text-display-lg text-on-surface-variant" aria-hidden="true">
                volunteer_activism
              </span>
              <p className="font-title text-title-md text-on-surface">
                No hay donaciones solidarias activas ahora
              </p>
              <p className="font-body text-body-md text-on-surface-variant max-w-md">
                Cuando un comercio publique excedentes en modalidad Donación aparecerán aquí en
                tiempo real.
              </p>
            </section>
          )}
        </section>

        {/* Right (5 cols): Active Reservations & Reception Confirmation */}
        <div id="recepcion" className="lg:col-span-5 flex flex-col gap-gutter-lg">
          <section
            aria-label="Reservas activas por recoger"
            className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md"
          >
            <header className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-headline text-title-lg text-on-surface">
                Por recoger y confirmar
              </h2>
              <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-warning text-on-warning font-label text-label-sm tabular-nums">
                {activeReservations.length}{' '}
                {activeReservations.length === 1 ? 'activa' : 'activas'}
              </span>
            </header>

            <div className="flex flex-col gap-gutter-md">
              {activeReservations.length > 0 ? (
                activeReservations.map((res) => {
                  const busy = confirmingId === res.id;
                  return (
                    <article
                      key={res.id}
                      className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-sm"
                    >
                      <div className="flex items-center justify-between gap-gutter-sm">
                        <span className="font-code text-code-md text-primary tabular-nums">
                          {res.pickupCode}
                        </span>
                        <span className="font-code text-code-md text-on-surface-variant tabular-nums">
                          {res.pickupWindow}
                        </span>
                      </div>
                      <p className="font-title text-title-md text-on-surface">
                        {res.itemTitle} · {res.businessName}
                      </p>
                      <p className="font-body text-body-md text-on-surface-variant">
                        Presenta el código al recoger y confirma la recepción aquí.
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleConfirm(res)}
                        className="w-full min-h-[44px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
                      >
                        {busy ? 'Confirmando...' : 'Confirmar recepción'}
                      </button>
                    </article>
                  );
                })
              ) : (
                <p className="font-body text-body-md text-on-surface-variant">
                  No tienes donaciones pendientes por confirmar.
                </p>
              )}
            </div>
          </section>

          <section
            aria-label="Historial de recepciones"
            className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md"
          >
            <h2 className="font-headline text-title-lg text-on-surface">Historial reciente</h2>
            {historyReservations.length > 0 ? (
              <div className="flex flex-col gap-gutter-sm">
                {historyReservations.map((hist) => (
                  <div
                    key={hist.id}
                    className="p-gutter-sm rounded bg-surface neu-inset flex items-center justify-between gap-gutter-sm"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="font-title text-title-md text-on-surface truncate">
                        {hist.itemTitle}
                      </span>
                      <span className="font-body text-body-md text-on-surface-variant truncate">
                        {hist.createdAt} · {hist.businessName}
                      </span>
                    </div>
                    <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-success text-on-success font-label text-label-sm shrink-0">
                      Recibido
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="font-body text-body-md text-on-surface-variant">
                Aún no registras recepciones confirmadas.
              </p>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
