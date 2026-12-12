import { useMemo, useState } from 'react';
import {
  explainDonationWithAI,
  type DonationExplanationResult,
} from '../services/donationExplanationClient';
import type { MapBusinessPin, OrganizationRecord } from '../services/yapamasFirestore';
import type { Reservation, SurplusItem, UserProfile } from '../types/yapamas';
import { prioritizeDonationsDeterministically } from '../utils/donationPriority';
import { AddressLocationPicker } from './AddressLocationPicker';
import { LimaMapView } from './LimaMapView';
import { ResilientImage } from './ResilientImage';

interface OllaPanelViewProps {
  user: UserProfile;
  organization: OrganizationRecord | null;
  donations: SurplusItem[];
  businesses?: MapBusinessPin[];
  activeReservations: Reservation[];
  historyReservations: Reservation[];
  allReservations?: Reservation[];
  loading: boolean;
  onReserveDonation: (item: SurplusItem, quantity: number) => Promise<Reservation>;
  onCancelReservation: (reservationId: string) => Promise<void>;
  onConfirmOrganizationLocation?: (input: {
    direccion: string;
    lat: number;
    lng: number;
  }) => Promise<void>;
}

export function OllaPanelView({
  user,
  organization,
  donations,
  businesses = [],
  activeReservations,
  historyReservations,
  allReservations,
  loading,
  onReserveDonation,
  onCancelReservation,
  onConfirmOrganizationLocation,
}: OllaPanelViewProps) {
  const [draftDonation, setDraftDonation] = useState<SurplusItem | null>(null);
  const [draftQty, setDraftQty] = useState(1);
  const [reserving, setReserving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [confirmedDonationRes, setConfirmedDonationRes] = useState<Reservation | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Reservation | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'CONFIRMED' | 'PICKED_UP' | 'CANCELLED'>('ALL');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showPinEditor, setShowPinEditor] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  const [explainingId, setExplainingId] = useState<string | null>(null);
  const [aiExplanations, setAiExplanations] = useState<Record<string, DonationExplanationResult>>(
    {}
  );
  const [aiExplainErrors, setAiExplainErrors] = useState<Record<string, string>>({});
  const [pinDraft, setPinDraft] = useState<{
    direccion: string;
    lat: number;
    lng: number;
    ubicacionConfirmada: boolean;
  }>(() => ({
    direccion: organization?.direccion || user.ollaDireccion || `${user.distrito}, Lima, Perú`,
    lat: organization?.lat ?? user.ollaLat ?? -12.1118,
    lng: organization?.lng ?? user.ollaLng ?? -77.0125,
    ubicacionConfirmada: Boolean(
      organization?.ubicacion_confirmada ?? user.ollaUbicacionConfirmada ?? false
    ),
  }));

  const ollaCode = user.ollaCodigo || 'Sin código';
  const ollaName = user.ollaNombre || 'Olla Común';
  const beneficiaries = user.ollaBeneficiarios || 40;
  const isRevoked = user.estado === 'REVOCADO';
  const deliveredCount = historyReservations.length;
  const activeIds = new Set(activeReservations.map((r) => r.itemId));
  const isApproxLocation = Boolean(
    organization ? organization.ubicacion_aproximada : user.ollaUbicacionAproximada ?? true
  );
  const orgLat = organization?.lat ?? user.ollaLat ?? -12.1118;
  const orgLng = organization?.lng ?? user.ollaLng ?? -77.0125;

  const prioritizedDonations = useMemo(
    () =>
      prioritizeDonationsDeterministically(donations, {
        lat: orgLat,
        lng: orgLng,
        distrito: organization?.distrito || user.distrito,
        beneficiarios: beneficiaries,
        ubicacionAproximada: isApproxLocation,
      }),
    [donations, orgLat, orgLng, organization?.distrito, user.distrito, beneficiaries, isApproxLocation]
  );

  const handleExplainDonation = async (publicationId: string) => {
    setExplainingId(publicationId);
    setAiExplainErrors((prev) => {
      const next = { ...prev };
      delete next[publicationId];
      return next;
    });
    try {
      const result = await explainDonationWithAI(publicationId);
      setAiExplanations((prev) => ({ ...prev, [publicationId]: result }));
    } catch (err) {
      setAiExplainErrors((prev) => ({
        ...prev,
        [publicationId]:
          err instanceof Error
            ? err.message
            : 'No pudimos consultar la explicación IA para esta donación.',
      }));
    } finally {
      setExplainingId(null);
    }
  };

  const handleSaveConfirmedPin = async () => {
    if (!onConfirmOrganizationLocation) return;
    setFeedback(null);
    setErrorMsg(null);
    setSavingPin(true);
    try {
      await onConfirmOrganizationLocation({
        direccion: pinDraft.direccion.trim() || `${user.distrito}, Lima, Perú`,
        lat: pinDraft.lat,
        lng: pinDraft.lng,
      });
      setPinDraft((prev) => ({ ...prev, ubicacionConfirmada: true }));
      setShowPinEditor(false);
      setFeedback('Ubicación exacta de tu olla común confirmada. El ranking de cercanía ya usa tu pin.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos guardar la ubicación confirmada.'
      );
    } finally {
      setSavingPin(false);
    }
  };

  const openDonationSummary = (don: SurplusItem) => {
    setFeedback(null);
    setErrorMsg(null);
    setModalError(null);
    setConfirmedDonationRes(null);
    setDraftDonation(don);
    setDraftQty(Math.max(1, don.availableQty));
  };

  const handleConfirmDonationOrder = async () => {
    if (!draftDonation) return;
    setModalError(null);
    setReserving(true);
    try {
      const created = await onReserveDonation(draftDonation, draftQty);
      setConfirmedDonationRes(created);
      setFeedback(`Donación reservada con código ${created.pickupCode}.`);
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'No pudimos reservar esta donación.'
      );
    } finally {
      setReserving(false);
    }
  };

  const handleCancel = async (res: Reservation) => {
    setFeedback(null);
    setErrorMsg(null);
    setCancellingId(res.id);
    try {
      await onCancelReservation(res.id);
      setCancelTarget(null);
      setFeedback(`Reserva ${res.pickupCode} cancelada y stock liberado.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos cancelar la reserva.'
      );
    } finally {
      setCancellingId(null);
    }
  };

  const combinedReservations = useMemo(() => {
    const base = allReservations ?? [...activeReservations, ...historyReservations];
    return [...base].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  }, [allReservations, activeReservations, historyReservations]);

  const filteredOllaReservations = useMemo(() => {
    if (historyFilter === 'ALL') return combinedReservations;
    return combinedReservations.filter((r) => r.status === historyFilter);
  }, [combinedReservations, historyFilter]);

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

      {/* Approximate Location Confirmation Banner + Editor */}
      {!isRevoked && onConfirmOrganizationLocation && (
        <section
          aria-label="Confirmación de ubicación de la olla común"
          className="p-gutter-md rounded-md bg-surface neu-raised flex flex-col gap-gutter-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <div className="flex items-center gap-gutter-sm min-w-0">
              <span
                className={`material-symbols-outlined text-title-lg ${
                  isApproxLocation ? 'text-warning' : 'text-primary'
                }`}
                aria-hidden="true"
              >
                {isApproxLocation ? 'location_searching' : 'verified'}
              </span>
              <div className="min-w-0">
                <p className="font-title text-title-md text-on-surface">
                  {isApproxLocation
                    ? 'Ubicación aproximada del padrón MIDIS'
                    : 'Ubicación exacta confirmada en Google Maps'}
                </p>
                <p className="font-body text-label-sm text-on-surface-variant truncate">
                  {organization?.direccion || user.ollaDireccion || user.distrito} ({orgLat.toFixed(4)},{' '}
                  {orgLng.toFixed(4)})
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setPinDraft({
                  direccion:
                    organization?.direccion || user.ollaDireccion || `${user.distrito}, Lima, Perú`,
                  lat: orgLat,
                  lng: orgLng,
                  ubicacionConfirmada: !isApproxLocation,
                });
                setShowPinEditor((prev) => !prev);
              }}
              className="min-h-[40px] px-gutter-md rounded bg-surface text-primary font-label text-label-sm neu-raised-sm hover:brightness-95 shrink-0"
            >
              {showPinEditor
                ? 'Cerrar mapa'
                : isApproxLocation
                ? 'Confirmar pin exacto'
                : 'Ajustar ubicación'}
            </button>
          </div>

          {showPinEditor && (
            <div className="pt-gutter-sm border-t border-outline-variant flex flex-col gap-gutter-md">
              <AddressLocationPicker
                label="Dirección de tu olla común"
                district={organization?.distrito || user.distrito}
                value={pinDraft}
                onChange={setPinDraft}
                pinTitle="Arrastra este pin a la ubicación exacta de tu olla común"
                helperText="Busca tu dirección en Google Places o arrastra el pin para fijar ubicacion_confirmada=true."
              />
              <div className="flex justify-end gap-gutter-sm">
                <button
                  type="button"
                  onClick={() => setShowPinEditor(false)}
                  className="min-h-[42px] px-gutter-md rounded bg-surface text-on-surface font-label text-label-sm neu-raised-sm"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={savingPin}
                  onClick={() => void handleSaveConfirmedPin()}
                  className="min-h-[42px] px-gutter-lg rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
                >
                  {savingPin ? 'Guardando ubicación...' : 'Guardar ubicación confirmada'}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Nearby Donations, Businesses & Organization Interactive Map */}
      <LimaMapView
        items={prioritizedDonations
          .map((p) => p.item)
          .filter((d) => d.availableQty > 0 && d.status === 'AVAILABLE')}
        businesses={businesses}
        variant="donations"
        heightClassName="h-[320px] md:h-[360px]"
        referencePin={{
          lat: orgLat,
          lng: orgLng,
          label: ollaName,
          subtitle: organization?.direccion || user.distrito,
          approximate: isApproxLocation,
        }}
        onQuickReserve={
          !isRevoked
            ? (item) => {
                if (item.availableQty > 0 && item.status === 'AVAILABLE') {
                  openDonationSummary(item);
                }
              }
            : undefined
        }
      />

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
                Donaciones solidarias priorizadas
              </h2>
              <p className="font-body text-body-md text-on-surface-variant">
                Ranking determinista por cercanía (Haversine), distrito ({user.distrito}),
                beneficiarios y urgencia de recogida
                {isApproxLocation ? ' · distancia con ubicación aproximada' : ''}.
              </p>
            </div>
            <span className="font-code text-code-md text-primary tabular-nums shrink-0">
              {donations.filter((d) => d.availableQty > 0 && d.status === 'AVAILABLE').length} disponibles
            </span>
          </header>

          {loading ? (
            <div className="h-44 rounded-md bg-surface neu-inset animate-pulse" />
          ) : prioritizedDonations.length > 0 ? (
            <div className="flex flex-col gap-gutter-md">
              {prioritizedDonations.map((scored) => {
                const don = scored.item;
                const soldOut = don.availableQty <= 0 || don.status !== 'AVAILABLE';
                const alreadyMine = activeIds.has(don.id);
                const explanation = aiExplanations[don.id];
                const explainErr = aiExplainErrors[don.id];
                const isExplaining = explainingId === don.id;
                const displayRations =
                  explanation?.racionesReferenciales ?? scored.racionesDeterministas;

                return (
                  <article
                    key={don.id}
                    className="p-gutter-md rounded-md bg-surface neu-raised grid grid-cols-1 md:grid-cols-12 gap-gutter-md items-start"
                  >
                    <div className="md:col-span-4 rounded overflow-hidden">
                      <ResilientImage
                        src={don.imageUrl}
                        alt={don.imageAlt}
                        className="w-full h-36 object-cover"
                      />
                    </div>
                    <div className="md:col-span-8 flex flex-col justify-between gap-gutter-sm">
                      <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
                        <div className="flex items-center gap-gutter-xs flex-wrap">
                          <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-primary text-on-primary font-code text-label-sm tabular-nums">
                            #{scored.rank} · {scored.priorityScore.toFixed(0)}/100
                          </span>
                          <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-surface text-primary border border-outline-variant font-label text-label-sm neu-raised-sm">
                            {don.district} · {scored.distanceKm} km
                            {scored.ubicacionAproximada ? ' (aprox.)' : ''}
                          </span>
                        </div>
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

                      {/* Deterministic Priority Breakdown & Referential Rations */}
                      <div className="p-gutter-sm rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
                        <div className="flex items-center justify-between gap-gutter-xs flex-wrap">
                          <span className="font-label text-label-sm text-primary inline-flex items-center gap-gutter-xs">
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                              restaurant
                            </span>
                            <span>Priorización determinista y raciones referenciales</span>
                          </span>
                          <span className="font-code text-code-md text-primary tabular-nums">
                            ~{displayRations} raciones
                          </span>
                        </div>
                        <p className="font-body text-label-sm text-on-surface-variant">
                          {don.availableQty} {don.unit} disponibles · Cobertura referencial:{' '}
                          <span className="text-on-surface font-label">
                            {scored.coberturaBeneficiariosPct}%
                          </span>{' '}
                          de tus {beneficiaries} beneficiarios ·{' '}
                          <span className="font-code">
                            Prox {scored.puntajeProximidad}/55 · Dist {scored.puntajeDistrito}/20 ·
                            Urg {scored.puntajeUrgencia}/10
                          </span>
                        </p>

                        {explanation ? (
                          <div className="pt-gutter-xs mt-1 border-t border-outline-variant flex flex-col gap-1">
                            {explanation.aiUsed && explanation.explicacion ? (
                              <p className="font-body text-body-md text-on-surface">
                                {explanation.explicacion}
                              </p>
                            ) : (
                              <>
                                {explanation.aiError && (
                                  <p className="font-label text-label-sm text-warning">
                                    {explanation.aiError}
                                  </p>
                                )}
                                <p className="font-body text-body-md text-on-surface">
                                  {explanation.explicacionDeterminista}
                                </p>
                              </>
                            )}
                            <p className="font-body text-label-sm text-on-surface-variant">
                              {explanation.supuestoRacion} · {explanation.recomendacionRecogida}
                            </p>
                          </div>
                        ) : (
                          <div className="pt-1 flex items-center justify-between gap-gutter-xs flex-wrap">
                            <span className="font-body text-label-sm text-on-surface-variant">
                              {don.rationAssumption || 'Referencia base: ~300 g por ración.'}
                            </span>
                            <button
                              type="button"
                              disabled={isExplaining}
                              onClick={() => void handleExplainDonation(don.id)}
                              className="min-h-[34px] px-gutter-sm rounded bg-surface text-primary font-label text-label-sm neu-raised-sm hover:brightness-95 inline-flex items-center gap-1 disabled:opacity-60"
                            >
                              <span
                                className="material-symbols-outlined text-[16px]"
                                aria-hidden="true"
                              >
                                auto_awesome
                              </span>
                              <span>
                                {isExplaining
                                  ? 'Consultando Gemini...'
                                  : 'Explicar prioridad y raciones'}
                              </span>
                            </button>
                          </div>
                        )}

                        {explainErr && (
                          <p className="font-label text-label-sm text-danger" role="alert">
                            {explainErr}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-xs">
                        <div className="flex flex-col">
                          <span className="font-title text-title-md text-primary">
                            Donación gratuita (S/ 0.00)
                          </span>
                          {alreadyMine && !soldOut && (
                            <span className="font-label text-label-sm text-success">
                              Ya tienes una reserva activa · aún hay stock disponible
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={soldOut || isRevoked}
                          onClick={() => openDonationSummary(don)}
                          className={`w-full sm:w-auto min-h-[44px] px-gutter-lg rounded font-label text-label-lg disabled:opacity-60 ${
                            isRevoked
                              ? 'bg-danger text-on-danger'
                              : soldOut
                              ? 'bg-surface-variant text-on-surface-variant'
                              : 'bg-primary text-on-primary neu-primary hover:brightness-110'
                          }`}
                        >
                          <span>
                            {isRevoked
                              ? 'Acceso revocado'
                              : soldOut
                              ? alreadyMine
                                ? 'Reservada por ti'
                                : 'Sin stock'
                              : 'Pedir donación'}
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

        {/* Right (5 cols): Filterable Donation Orders & History */}
        <div id="recepcion" className="lg:col-span-5 flex flex-col gap-gutter-lg">
          <section
            aria-label="Pedidos de donaciones de la olla común"
            className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md"
          >
            <header className="flex items-center justify-between gap-gutter-sm flex-wrap">
              <h2 className="font-headline text-title-lg text-on-surface">
                Mis pedidos de donación
              </h2>
              <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-warning text-on-warning font-label text-label-sm tabular-nums">
                {activeReservations.length}{' '}
                {activeReservations.length === 1 ? 'por recoger' : 'por recoger'}
              </span>
            </header>

            <div className="flex flex-wrap gap-gutter-xs" role="group" aria-label="Filtrar pedidos por estado">
              {(
                [
                  { id: 'ALL', label: 'Todos' },
                  { id: 'CONFIRMED', label: 'Confirmado' },
                  { id: 'PICKED_UP', label: 'Recogido' },
                  { id: 'CANCELLED', label: 'Cancelado' },
                ] as const
              ).map((tab) => {
                const active = historyFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setHistoryFilter(tab.id)}
                    className={`min-h-[34px] px-gutter-sm rounded-full font-label text-label-sm ${
                      active
                        ? 'bg-primary text-on-primary neu-raised-sm'
                        : 'bg-surface text-on-surface-variant neu-inset hover:text-primary'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-gutter-md">
              {filteredOllaReservations.length > 0 ? (
                filteredOllaReservations.map((res) => {
                  const busy = cancellingId === res.id;
                  const statusLabel =
                    res.status === 'CONFIRMED'
                      ? 'Confirmado'
                      : res.status === 'PICKED_UP'
                      ? 'Recogido'
                      : 'Cancelado';
                  const statusClass =
                    res.status === 'CONFIRMED'
                      ? 'bg-warning text-on-warning'
                      : res.status === 'PICKED_UP'
                      ? 'bg-success text-on-success'
                      : 'bg-surface-variant text-on-surface-variant';
                  return (
                    <article
                      key={res.id}
                      className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-sm"
                    >
                      <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
                        <span className="font-code text-code-md text-primary tabular-nums">
                          {res.pickupCode}
                        </span>
                        <span
                          className={`h-6 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm ${statusClass}`}
                        >
                          {statusLabel}
                        </span>
                      </div>
                      <p className="font-title text-title-md text-on-surface">
                        {res.itemTitle} ({res.quantity} {res.unitLabel})
                      </p>
                      <p className="font-body text-body-md text-on-surface-variant">
                        {res.businessName} · {res.address}
                      </p>
                      <div className="flex items-center justify-between gap-gutter-xs flex-wrap font-code text-label-sm text-on-surface-variant tabular-nums">
                        <span>Recogida: {res.pickupWindow}</span>
                        <span>{res.createdAt}</span>
                      </div>
                      {res.status === 'CONFIRMED' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setCancelTarget(res)}
                          className="w-full min-h-[42px] px-gutter-md rounded bg-surface text-danger font-label text-label-sm neu-raised-sm disabled:opacity-60"
                        >
                          {busy ? 'Cancelando...' : 'Cancelar pedido'}
                        </button>
                      )}
                    </article>
                  );
                })
              ) : (
                <p className="font-body text-body-md text-on-surface-variant">
                  {combinedReservations.length === 0
                    ? 'Aún no tienes pedidos de donación registrados.'
                    : 'No hay pedidos con este estado.'}
                </p>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Two-Step Donation Order Summary Modal */}
      {draftDonation && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="olla-order-modal-title"
          className="fixed inset-0 z-50 bg-on-surface/40 flex items-center justify-center p-gutter-md"
        >
          <div className="w-full max-w-md p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col gap-gutter-md">
            {!confirmedDonationRes ? (
              <>
                <header className="flex items-start justify-between gap-gutter-md">
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm text-primary">
                      RESUMEN DEL PEDIDO DE DONACIÓN
                    </span>
                    <h2
                      id="olla-order-modal-title"
                      className="font-headline text-headline-md text-on-surface"
                    >
                      {draftDonation.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    disabled={reserving}
                    onClick={() => setDraftDonation(null)}
                    aria-label="Cerrar ventana"
                    className="w-11 h-11 inline-flex items-center justify-center rounded-full bg-surface text-on-surface neu-raised-sm hover:text-primary disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      close
                    </span>
                  </button>
                </header>

                <div className="flex items-center justify-between gap-gutter-md">
                  <span className="font-label text-label-lg text-on-surface">
                    Cantidad ({draftDonation.unit})
                  </span>
                  <div className="flex items-center gap-gutter-sm">
                    <button
                      type="button"
                      onClick={() => setDraftQty((q) => Math.max(1, q - 1))}
                      aria-label="Disminuir cantidad"
                      className="w-10 h-10 rounded-full bg-surface text-on-surface neu-raised-sm font-title text-title-lg"
                    >
                      -
                    </button>
                    <span className="w-8 text-center font-code text-title-lg text-on-surface tabular-nums">
                      {draftQty}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftQty((q) => Math.min(draftDonation.availableQty, q + 1))
                      }
                      aria-label="Aumentar cantidad"
                      className="w-10 h-10 rounded-full bg-surface text-on-surface neu-raised-sm font-title text-title-lg"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Establecimiento
                    </span>
                    <span className="font-title text-label-lg text-on-surface text-right">
                      {draftDonation.businessName}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant shrink-0">
                      Dirección
                    </span>
                    <span className="font-body text-label-sm text-on-surface-variant text-right">
                      {draftDonation.address} · {draftDonation.district}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Horario de recogida
                    </span>
                    <span className="font-code text-code-md text-on-surface tabular-nums">
                      {draftDonation.pickupWindow}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
                    <span className="font-label text-label-sm text-on-surface-variant">Total</span>
                    <span className="font-headline text-title-lg text-primary">
                      Gratis (S/ 0.00)
                    </span>
                  </div>
                </div>

                {modalError && (
                  <p
                    role="alert"
                    className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset"
                  >
                    {modalError}
                  </p>
                )}

                <div className="flex items-center gap-gutter-sm">
                  <button
                    type="button"
                    disabled={reserving}
                    onClick={() => setDraftDonation(null)}
                    className="min-h-[48px] px-gutter-lg rounded bg-surface text-on-surface font-label text-label-lg neu-raised-sm hover:text-primary disabled:opacity-60"
                  >
                    Volver
                  </button>
                  <button
                    type="button"
                    disabled={reserving}
                    onClick={() => void handleConfirmDonationOrder()}
                    className="flex-1 min-h-[48px] px-gutter-lg rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
                  >
                    {reserving ? 'Confirmando...' : 'Confirmar pedido'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <header className="flex items-start justify-between gap-gutter-md">
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm text-primary">
                      DONACIÓN CONFIRMADA
                    </span>
                    <h2
                      id="olla-order-modal-title"
                      className="font-headline text-headline-md text-on-surface"
                    >
                      Código de recogida
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDraftDonation(null)}
                    aria-label="Cerrar ventana"
                    className="w-11 h-11 inline-flex items-center justify-center rounded-full bg-surface text-on-surface neu-raised-sm hover:text-primary"
                  >
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      close
                    </span>
                  </button>
                </header>

                <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col items-center gap-gutter-xs text-center">
                  <span className="font-body text-body-md text-on-surface-variant">
                    Presenta este código al recoger en el comercio:
                  </span>
                  <span className="font-code text-headline-lg text-primary tabular-nums">
                    {confirmedDonationRes.pickupCode}
                  </span>
                </div>

                <p className="font-body text-body-md text-on-surface-variant">
                  {confirmedDonationRes.itemTitle} ({confirmedDonationRes.quantity}{' '}
                  {confirmedDonationRes.unitLabel}) · {confirmedDonationRes.businessName} · Horario:{' '}
                  {confirmedDonationRes.pickupWindow}
                </p>

                <button
                  type="button"
                  onClick={() => setDraftDonation(null)}
                  className="w-full min-h-[44px] px-gutter-lg rounded bg-primary text-on-primary font-label text-label-lg neu-primary"
                >
                  Listo, iré a recoger
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Explicit Cancel Confirmation Dialog */}
      {cancelTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="olla-cancel-title"
          className="fixed inset-0 z-50 bg-on-surface/40 flex items-center justify-center p-gutter-md"
        >
          <div className="w-full max-w-md p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col gap-gutter-md">
            <h2 id="olla-cancel-title" className="font-headline text-title-lg text-on-surface">
              ¿Cancelar este pedido de donación?
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Se cancelará la reserva <strong className="font-code">{cancelTarget.pickupCode}</strong>{' '}
              ({cancelTarget.itemTitle}) y las {cancelTarget.quantity} {cancelTarget.unitLabel}{' '}
              volverán a estar disponibles para otras ollas comunes.
            </p>
            <div className="flex items-center gap-gutter-sm">
              <button
                type="button"
                disabled={cancellingId === cancelTarget.id}
                onClick={() => setCancelTarget(null)}
                className="flex-1 min-h-[44px] px-gutter-md rounded bg-surface text-on-surface font-label text-label-lg neu-raised-sm"
              >
                Volver
              </button>
              <button
                type="button"
                disabled={cancellingId === cancelTarget.id}
                onClick={() => void handleCancel(cancelTarget)}
                className="flex-1 min-h-[44px] px-gutter-md rounded bg-danger text-on-danger font-label text-label-lg disabled:opacity-60"
              >
                {cancellingId === cancelTarget.id ? 'Cancelando...' : 'Sí, cancelar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
