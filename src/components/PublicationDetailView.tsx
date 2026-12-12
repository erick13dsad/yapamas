import { useEffect, useState } from 'react';
import type { Reservation, SurplusItem } from '../types/yapamas';
import { ResilientImage } from './ResilientImage';

interface PublicationDetailViewProps {
  item: SurplusItem | null;
  loading: boolean;
  isAuthenticated: boolean;
  resumedQuantity?: number | null;
  onClearResumedDraft?: () => void;
  onBackToCatalog: () => void;
  onRequireAuthForReserve: (item: SurplusItem, quantity: number) => void;
  onConfirmReservation: (item: SurplusItem, quantity: number) => Promise<Reservation>;
}

export function PublicationDetailView({
  item,
  loading,
  isAuthenticated,
  resumedQuantity,
  onClearResumedDraft,
  onBackToCatalog,
  onRequireAuthForReserve,
  onConfirmReservation,
}: PublicationDetailViewProps) {
  const [quantity, setQuantity] = useState(1);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [reserving, setReserving] = useState(false);
  const [reserveError, setReserveError] = useState<string | null>(null);
  const [confirmedReservation, setConfirmedReservation] = useState<Reservation | null>(null);

  useEffect(() => {
    if (item && isAuthenticated && resumedQuantity && resumedQuantity > 0) {
      setQuantity(Math.min(Math.max(1, resumedQuantity), Math.max(1, item.availableQty)));
      setReserveError(null);
      setConfirmedReservation(null);
      setShowConfirmModal(true);
      onClearResumedDraft?.();
    }
  }, [item, isAuthenticated, resumedQuantity, onClearResumedDraft]);

  if (loading) {
    return (
      <main className="flex-1 max-w-5xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section">
        <div className="h-96 rounded-lg bg-surface neu-inset animate-pulse" />
      </main>
    );
  }

  if (!item) {
    return (
      <main className="flex-1 max-w-3xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-xl flex flex-col items-center text-center gap-gutter-md">
        <div className="p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col items-center gap-gutter-md w-full">
          <span
            className="material-symbols-outlined text-display-lg text-on-surface-variant"
            aria-hidden="true"
          >
            inventory_2
          </span>
          <h1 className="font-headline text-headline-md text-on-surface">
            Publicación no disponible
          </h1>
          <p className="font-body text-body-md text-on-surface-variant max-w-md">
            Esta oferta ya fue reservada, entregada o retirada del catálogo disponible.
          </p>
          <button
            type="button"
            onClick={onBackToCatalog}
            className="min-h-[44px] px-gutter-lg rounded bg-primary text-on-primary font-label text-label-lg neu-primary"
          >
            Volver al catálogo
          </button>
        </div>
      </main>
    );
  }

  const soldOut = item.availableQty <= 0 || item.status !== 'AVAILABLE';
  const isLowStock = item.availableQty > 0 && item.availableQty <= 3;
  const savingsPerUnit = Math.max(0, item.originalPrice - item.recuperativePrice);

  const handleReserveClick = () => {
    if (soldOut) return;
    if (!isAuthenticated) {
      onRequireAuthForReserve(item, quantity);
      return;
    }
    setReserveError(null);
    setConfirmedReservation(null);
    setShowConfirmModal(true);
  };

  const handleConfirm = async () => {
    setReserving(true);
    setReserveError(null);
    try {
      const created = await onConfirmReservation(item, quantity);
      setConfirmedReservation(created);
    } catch (err) {
      setReserveError(
        err instanceof Error ? err.message : 'No pudimos completar tu reserva. Intenta de nuevo.'
      );
    } finally {
      setReserving(false);
    }
  };

  return (
    <main className="flex-1 max-w-5xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-lg">
      <div>
        <button
          type="button"
          onClick={onBackToCatalog}
          className="min-h-[40px] px-gutter-md rounded bg-surface text-on-surface neu-raised-sm hover:text-primary font-label text-label-lg inline-flex items-center gap-gutter-xs"
        >
          <span className="material-symbols-outlined text-title-md" aria-hidden="true">
            arrow_back
          </span>
          <span>Volver al catálogo</span>
        </button>
      </div>

      <article className="p-gutter-md md:p-gutter-xl rounded-lg bg-surface neu-raised grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Photo */}
        <div className="lg:col-span-6 relative rounded-md overflow-hidden">
          <ResilientImage
            src={item.imageUrl}
            alt={item.imageAlt}
            className="w-full h-72 md:h-96 object-cover"
          />
          <span
            role="status"
            className="absolute top-3 left-3 h-7 inline-flex items-center px-gutter-sm rounded-full bg-surface text-primary border border-outline-variant font-code text-code-md neu-raised-sm tabular-nums"
          >
            -{item.discountPercent}%
          </span>
          <span
            role="status"
            className={`absolute top-3 right-3 h-7 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm ${
              soldOut
                ? 'bg-surface-variant text-on-surface-variant'
                : isLowStock
                ? 'bg-warning text-on-warning'
                : 'bg-success text-on-success'
            }`}
          >
            {soldOut
              ? 'Agotado'
              : isLowStock
              ? `Últimas ${item.availableQty} u.`
              : `${item.availableQty} disponibles`}
          </span>
        </div>

        {/* Details & Reserve Box */}
        <div className="lg:col-span-6 flex flex-col gap-gutter-md">
          <header className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-primary uppercase">
              {item.categoryLabel} · {item.mode === 'DONACION' ? 'Donación solidaria' : 'Venta recuperativa'}
            </span>
            <h1 className="font-display text-display-lg-mobile md:text-headline-lg text-on-surface">
              {item.title}
            </h1>
          </header>

          <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
            <div className="flex items-center gap-gutter-xs">
              <span className="material-symbols-outlined text-primary text-title-md" aria-hidden="true">
                storefront
              </span>
              <span className="font-title text-title-md text-on-surface">{item.businessName}</span>
            </div>
            <p className="font-body text-body-md text-on-surface-variant">
              {item.address} · {item.district}
            </p>
            <div className="flex flex-wrap items-center gap-gutter-md pt-gutter-xs font-code text-code-md text-on-surface-variant tabular-nums">
              <span>Recogida en tienda: {item.pickupWindow}</span>
              <span>Peso aprox.: {item.unitWeightG} g / {item.unit}</span>
            </div>
          </div>

          <div className="flex items-baseline justify-between gap-gutter-md pt-gutter-xs border-t border-outline-variant">
            <div className="flex items-baseline gap-gutter-sm">
              <span className="font-headline text-headline-lg text-primary tabular-nums">
                S/ {item.recuperativePrice.toFixed(2)}
              </span>
              <span className="font-body text-body-lg text-on-surface-variant line-through tabular-nums">
                S/ {item.originalPrice.toFixed(2)}
              </span>
            </div>
            {savingsPerUnit > 0 && (
              <span className="font-label text-label-sm text-primary tabular-nums">
                Ahorras S/ {savingsPerUnit.toFixed(2)} por unidad
              </span>
            )}
          </div>

          {!soldOut && (
            <div className="flex items-center justify-between gap-gutter-md">
              <span className="font-label text-label-lg text-on-surface">
                Cantidad ({item.unit})
              </span>
              <div className="flex items-center gap-gutter-sm">
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  aria-label="Disminuir cantidad"
                  className="w-11 h-11 rounded-full bg-surface text-on-surface neu-raised-sm font-title text-title-lg"
                >
                  -
                </button>
                <span className="w-8 text-center font-code text-title-lg text-on-surface tabular-nums">
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.min(item.availableQty, q + 1))}
                  aria-label="Aumentar cantidad"
                  className="w-11 h-11 rounded-full bg-surface text-on-surface neu-raised-sm font-title text-title-lg"
                >
                  +
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={soldOut}
            onClick={handleReserveClick}
            className="w-full min-h-[48px] px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
          >
            {soldOut
              ? 'Sin stock disponible'
              : item.mode === 'DONACION'
              ? 'Pedir · Gratis'
              : `Pedir · S/ ${(item.recuperativePrice * quantity).toFixed(2)}`}
          </button>

          <p className="font-body text-label-sm text-on-surface-variant">
            Recogida directa en el establecimiento (sin delivery). Primero verás el resumen de tu
            pedido antes de confirmar.
          </p>
        </div>
      </article>

      {/* Two-Step Order Summary Modal (authenticated only) */}
      {showConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="detail-modal-title"
          className="fixed inset-0 z-50 bg-on-surface/40 flex items-center justify-center p-gutter-md"
        >
          <div className="w-full max-w-md p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col gap-gutter-md">
            {!confirmedReservation ? (
              <>
                <header className="flex items-start justify-between gap-gutter-md">
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm text-primary">
                      RESUMEN DEL PEDIDO
                    </span>
                    <h2
                      id="detail-modal-title"
                      className="font-headline text-headline-md text-on-surface"
                    >
                      {item.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    disabled={reserving}
                    onClick={() => setShowConfirmModal(false)}
                    aria-label="Cerrar ventana"
                    className="w-11 h-11 inline-flex items-center justify-center rounded-full bg-surface text-on-surface neu-raised-sm hover:text-primary disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      close
                    </span>
                  </button>
                </header>

                <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant">Producto</span>
                    <span className="font-title text-label-lg text-on-surface text-right">
                      {item.title}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant">Cantidad</span>
                    <span className="font-code text-code-md text-on-surface tabular-nums">
                      {quantity} {item.unit}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Establecimiento
                    </span>
                    <span className="font-body text-body-md text-on-surface text-right">
                      {item.businessName}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant shrink-0">
                      Dirección
                    </span>
                    <span className="font-body text-label-sm text-on-surface-variant text-right">
                      {item.address} · {item.district}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Horario de recogida
                    </span>
                    <span className="font-code text-code-md text-on-surface tabular-nums">
                      {item.pickupWindow}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-gutter-sm border-t border-outline-variant">
                  <span className="font-body text-body-md text-on-surface-variant">
                    {item.mode === 'DONACION' ? 'Total' : 'Total a pagar al recoger'}
                  </span>
                  <span className="font-headline text-headline-md text-primary tabular-nums">
                    {item.mode === 'DONACION'
                      ? 'Gratis'
                      : `S/ ${(item.recuperativePrice * quantity).toFixed(2)}`}
                  </span>
                </div>

                {reserveError && (
                  <p
                    role="alert"
                    className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset"
                  >
                    {reserveError}
                  </p>
                )}

                <div className="flex items-center gap-gutter-sm">
                  <button
                    type="button"
                    disabled={reserving}
                    onClick={() => setShowConfirmModal(false)}
                    className="min-h-[48px] px-gutter-lg rounded bg-surface text-on-surface font-label text-label-lg neu-raised-sm hover:text-primary disabled:opacity-60"
                  >
                    Volver
                  </button>
                  <button
                    type="button"
                    disabled={reserving}
                    onClick={() => void handleConfirm()}
                    className="flex-1 min-h-[48px] px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
                  >
                    {reserving ? 'Confirmando pedido...' : 'Confirmar pedido'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <header className="flex items-start justify-between gap-gutter-md">
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm text-primary">PEDIDO CONFIRMADO</span>
                    <h2
                      id="detail-modal-title"
                      className="font-headline text-headline-md text-on-surface"
                    >
                      Código de recogida
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowConfirmModal(false)}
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
                    Muestra este código en el establecimiento:
                  </span>
                  <span className="font-code text-headline-lg text-primary tabular-nums">
                    {confirmedReservation.pickupCode}
                  </span>
                </div>

                <div className="flex flex-col gap-gutter-xs">
                  <p className="font-title text-title-md text-on-surface">
                    {confirmedReservation.itemTitle} ({confirmedReservation.quantity}{' '}
                    {confirmedReservation.unitLabel})
                  </p>
                  <p className="font-body text-body-md text-on-surface-variant">
                    {confirmedReservation.businessName} · {confirmedReservation.address}
                  </p>
                  <div className="flex items-center justify-between pt-gutter-xs">
                    <span className="font-code text-code-md text-on-surface-variant tabular-nums">
                      Recogida: {confirmedReservation.pickupWindow}
                    </span>
                    <span className="font-title text-title-lg text-primary tabular-nums">
                      {confirmedReservation.mode === 'DONACION'
                        ? 'Gratis'
                        : `S/ ${confirmedReservation.totalPrice.toFixed(2)}`}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowConfirmModal(false)}
                  className="w-full min-h-[44px] px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg neu-primary"
                >
                  Listo, iré a recoger
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
