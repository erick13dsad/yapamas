import { useEffect, useMemo, useState } from 'react';
import { CATEGORY_META, LIMA_DISTRICTS } from '../data/mockData';
import type { MapBusinessPin } from '../services/yapamasFirestore';
import type { FoodCategory, Reservation, SurplusItem } from '../types/yapamas';
import { LimaMapView } from './LimaMapView';
import { ResilientImage } from './ResilientImage';

interface CitizenCatalogViewProps {
  items: SurplusItem[];
  businesses?: MapBusinessPin[];
  loading: boolean;
  isAuthenticated: boolean;
  onOpenDetail: (item: SurplusItem) => void;
  onRequireAuthForReserve: (item: SurplusItem, quantity: number) => void;
  resumedReserveDraft?: { item: SurplusItem; quantity: number } | null;
  onClearResumedReserveDraft?: () => void;
  onConfirmReservation: (item: SurplusItem, quantity: number) => Promise<Reservation>;
}

export function CitizenCatalogView({
  items,
  businesses = [],
  loading,
  isAuthenticated,
  onOpenDetail,
  onRequireAuthForReserve,
  resumedReserveDraft,
  onClearResumedReserveDraft,
  onConfirmReservation,
}: CitizenCatalogViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [priceLimit, setPriceLimit] = useState<'all' | '10' | '15'>('all');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('all');
  const [activeCategory, setActiveCategory] = useState<'todos' | FoodCategory>('todos');
  const [showMap, setShowMap] = useState(false);
  const [mapFallbackNotice, setMapFallbackNotice] = useState(false);
  const [cardQtyById, setCardQtyById] = useState<Record<string, number>>({});

  // Two-step modal state: summary -> confirmed (nothing created until "Confirmar pedido")
  const [draftItem, setDraftItem] = useState<SurplusItem | null>(null);
  const [draftQty, setDraftQty] = useState(1);
  const [reserving, setReserving] = useState(false);
  const [reserveError, setReserveError] = useState<string | null>(null);
  const [confirmedReservation, setConfirmedReservation] = useState<Reservation | null>(null);

  const availableItems = useMemo(
    () => items.filter((i) => i.mode === 'VENTA' && i.status === 'AVAILABLE' && i.availableQty > 0),
    [items]
  );

  // Resume pending reservation immediately after user logs in
  useEffect(() => {
    if (isAuthenticated && resumedReserveDraft) {
      const liveMatch =
        items.find((i) => i.id === resumedReserveDraft.item.id) || resumedReserveDraft.item;
      setDraftItem(liveMatch);
      setDraftQty(
        Math.min(Math.max(1, resumedReserveDraft.quantity), Math.max(1, liveMatch.availableQty))
      );
      setReserveError(null);
      setConfirmedReservation(null);
      onClearResumedReserveDraft?.();
    }
  }, [isAuthenticated, resumedReserveDraft, items, onClearResumedReserveDraft]);

  const totalKgAvailable = useMemo(() => {
    const grams = availableItems.reduce((acc, item) => acc + item.availableQty * item.unitWeightG, 0);
    return Number((grams / 1000).toFixed(1));
  }, [availableItems]);

  const activeBusinessCount = useMemo(() => {
    return new Set(availableItems.map((i) => i.businessId || i.businessName)).size;
  }, [availableItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const maxPrice = priceLimit === 'all' ? Infinity : Number(priceLimit);

    return availableItems.filter((item) => {
      const matchCat = activeCategory === 'todos' || item.category === activeCategory;
      const matchPrice = item.recuperativePrice <= maxPrice;
      const matchDistrict =
        selectedDistrict === 'all' || item.district.toLowerCase() === selectedDistrict.toLowerCase();
      const matchQuery =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.businessName.toLowerCase().includes(q) ||
        item.district.toLowerCase().includes(q) ||
        item.categoryLabel.toLowerCase().includes(q);
      return matchCat && matchPrice && matchDistrict && matchQuery;
    });
  }, [availableItems, searchQuery, priceLimit, selectedDistrict, activeCategory]);

  const getCardQty = (item: SurplusItem) => {
    const raw = cardQtyById[item.id] ?? 1;
    return Math.min(Math.max(1, raw), Math.max(1, item.availableQty));
  };

  const setCardQty = (item: SurplusItem, nextQty: number) => {
    const clamped = Math.min(Math.max(1, nextQty), Math.max(1, item.availableQty));
    setCardQtyById((prev) => ({ ...prev, [item.id]: clamped }));
  };

  const openReserveModal = (item: SurplusItem, explicitQty?: number) => {
    const qty = Math.min(
      Math.max(1, explicitQty ?? getCardQty(item)),
      Math.max(1, item.availableQty)
    );
    if (!isAuthenticated) {
      onRequireAuthForReserve(item, qty);
      return;
    }
    setDraftItem(item);
    setDraftQty(qty);
    setReserveError(null);
    setConfirmedReservation(null);
  };

  const handleConfirm = async () => {
    if (!draftItem) return;
    setReserving(true);
    setReserveError(null);
    try {
      const res = await onConfirmReservation(draftItem, draftQty);
      setConfirmedReservation(res);
    } catch (err) {
      setReserveError(
        err instanceof Error ? err.message : 'No pudimos completar tu pedido. Intenta de nuevo.'
      );
    } finally {
      setReserving(false);
    }
  };

  const closeModal = () => {
    setDraftItem(null);
    setConfirmedReservation(null);
    setReserveError(null);
  };

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-md md:gap-gutter-xl">
      {/* Hero + Compact KPI Strip */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md lg:gap-gutter-lg items-center">
        <div className="lg:col-span-8 flex flex-col gap-gutter-xs md:gap-gutter-sm">
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface text-balance">
            Rescata alimentos cerca de ti
          </h1>
          <p className="font-body text-body-md md:text-body-lg text-on-surface-variant max-w-prose text-pretty">
            Excedentes frescos de panaderías, mercados y cocinas locales a precios recuperativos.
            Reserva en línea y recoge directo en tienda.
          </p>
        </div>

        <article className="hidden md:flex lg:col-span-4 p-gutter-lg rounded-md bg-surface neu-raised flex-col gap-gutter-xs">
          <header className="flex items-center justify-between gap-gutter-sm">
            <h2 className="font-title text-title-md text-on-surface">Rescate hoy en Lima</h2>
            <span className="material-symbols-outlined text-primary text-title-lg" aria-hidden="true">
              volunteer_activism
            </span>
          </header>
          <div className="flex items-baseline justify-between gap-gutter-md pt-gutter-xs">
            <div>
              <p className="font-headline text-headline-md text-primary tabular-nums">
                {totalKgAvailable} kg
              </p>
              <p className="font-body text-body-md text-on-surface-variant">alimentos disponibles</p>
            </div>
            <div className="text-right">
              <p className="font-headline text-title-lg text-on-surface tabular-nums">
                {activeBusinessCount}
              </p>
              <p className="font-body text-body-md text-on-surface-variant">comercios activos</p>
            </div>
          </div>
        </article>
      </section>

      {/* Search & Filter Controls */}
      <section
        aria-label="Búsqueda y filtros"
        className="p-gutter-md md:p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-gutter-md items-end">
          <div className="md:col-span-5">
            <label className="flex flex-col gap-gutter-xs w-full">
              <span className="font-label text-label-lg text-on-surface">
                Buscar producto o comercio
              </span>
              <div className="relative flex items-center">
                <span
                  className="material-symbols-outlined absolute left-3 text-on-surface-variant text-title-lg pointer-events-none"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Pan francés, frutas, menú, Surquillo..."
                  className="w-full min-h-[44px] pl-10 pr-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                />
              </div>
            </label>
          </div>

          <div className="grid grid-cols-2 md:col-span-4 gap-gutter-sm">
            <label className="flex flex-col gap-gutter-xs w-full">
              <span className="font-label text-label-lg text-on-surface">Precio máximo</span>
              <select
                value={priceLimit}
                onChange={(e) => setPriceLimit(e.target.value as 'all' | '10' | '15')}
                className="w-full min-h-[44px] px-gutter-sm md:px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
              >
                <option value="all">Cualquier precio</option>
                <option value="10">Hasta S/ 10.00</option>
                <option value="15">Hasta S/ 15.00</option>
              </select>
            </label>

            <label className="flex flex-col gap-gutter-xs w-full">
              <span className="font-label text-label-lg text-on-surface">Distrito</span>
              <select
                value={selectedDistrict}
                onChange={(e) => setSelectedDistrict(e.target.value)}
                className="w-full min-h-[44px] px-gutter-sm md:px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
              >
                <option value="all">Todos</option>
                {LIMA_DISTRICTS.map((d) => (
                  <option key={d.ubigeo} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="md:col-span-3 flex gap-gutter-sm justify-end">
            <button
              type="button"
              onClick={() => {
                setMapFallbackNotice(false);
                setShowMap((prev) => !prev);
              }}
              aria-pressed={showMap}
              className={`w-full min-h-[44px] px-gutter-md py-gutter-sm rounded font-label text-label-lg inline-flex items-center justify-center gap-gutter-xs focus-visible:outline-2 focus-visible:outline-primary ${
                showMap
                  ? 'bg-primary text-on-primary neu-primary'
                  : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
              }`}
            >
              <span
                className={`material-symbols-outlined text-title-lg ${
                  showMap ? 'text-on-primary' : 'text-primary'
                }`}
                aria-hidden="true"
              >
                {showMap ? 'grid_view' : 'map'}
              </span>
              <span>{showMap ? 'Ver catálogo' : 'Ver en mapa'}</span>
            </button>
          </div>
        </div>

        {/* Category Filter Chips */}
        <div className="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-xs">
          <div
            className="flex items-center gap-gutter-sm overflow-x-auto py-gutter-xs max-w-full"
            role="group"
            aria-label="Filtrar por categoría"
          >
            {CATEGORY_META.map((cat) => {
              const selected = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategory(cat.id)}
                  aria-pressed={selected}
                  className={`shrink-0 min-h-[40px] px-gutter-md py-gutter-xs rounded-full font-label text-label-lg inline-flex items-center gap-gutter-xs focus-visible:outline-2 focus-visible:outline-primary ${
                    selected
                      ? 'bg-primary text-on-primary neu-raised-sm'
                      : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                  }`}
                >
                  {cat.id !== 'todos' && (
                    <span
                      className={`material-symbols-outlined text-title-md ${
                        selected ? 'text-on-primary' : 'text-primary'
                      }`}
                      aria-hidden="true"
                    >
                      {cat.icon}
                    </span>
                  )}
                  <span>
                    {cat.id === 'todos' ? `Todos (${availableItems.length})` : cat.label}
                  </span>
                </button>
              );
            })}
          </div>

          <span className="font-code text-code-md text-on-surface-variant tabular-nums">
            {filteredItems.length}{' '}
            {filteredItems.length === 1 ? 'oferta disponible' : 'ofertas disponibles'}
          </span>
        </div>
      </section>

      {mapFallbackNotice && (
        <div
          role="status"
          className="p-gutter-md rounded-md bg-surface neu-inset flex items-center justify-between gap-gutter-sm"
        >
          <div className="flex items-center gap-gutter-sm">
            <span className="material-symbols-outlined text-primary text-title-lg" aria-hidden="true">
              info
            </span>
            <p className="font-body text-body-md text-on-surface">
              El mapa de Google Maps no pudo cargarse ahora; mostramos la lista completa del catálogo en su lugar.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMapFallbackNotice(false)}
            className="font-label text-label-sm text-primary shrink-0"
          >
            Entendido
          </button>
        </div>
      )}

      {/* Catalog Grid or Google Maps View */}
      {loading ? (
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-lg">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-80 p-gutter-md rounded-md bg-surface neu-inset animate-pulse flex flex-col justify-between"
            >
              <div className="w-full h-44 rounded bg-surface-variant" />
              <div className="h-5 w-2/3 rounded bg-surface-variant" />
              <div className="h-10 w-full rounded bg-surface-variant" />
            </div>
          ))}
        </section>
      ) : showMap ? (
        <LimaMapView
          items={filteredItems}
          businesses={businesses}
          variant="catalog"
          onOpenDetail={onOpenDetail}
          onQuickReserve={openReserveModal}
          onMapError={() => {
            setShowMap(false);
            setMapFallbackNotice(true);
          }}
        />
      ) : filteredItems.length > 0 ? (
        <section
          aria-label="Ofertas de excedentes alimentarios"
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-lg md:gap-gutter-xl items-stretch"
        >
          {filteredItems.map((item) => {
            const isLowStock = item.availableQty > 0 && item.availableQty <= 3;
            const soldOut = item.availableQty <= 0 || item.status !== 'AVAILABLE';
            return (
              <article
                key={item.id}
                className="h-full p-gutter-md rounded-md bg-surface neu-raised flex flex-col justify-between gap-gutter-md"
              >
                <div className="flex flex-col gap-gutter-md">
                  <button
                    type="button"
                    onClick={() => onOpenDetail(item)}
                    className="text-left flex flex-col gap-gutter-md focus-visible:outline-2 focus-visible:outline-primary rounded"
                  >
                    <div className="relative rounded overflow-hidden w-full">
                      <ResilientImage
                        src={item.imageUrl}
                        alt={item.imageAlt}
                        className="w-full h-44 md:h-48 object-cover"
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
                          : `${item.availableQty} disp.`}
                      </span>
                    </div>

                    <header className="flex flex-col gap-gutter-xs">
                      <h3 className="font-title text-title-lg text-on-surface hover:text-primary transition-colors">
                        {item.title}
                      </h3>
                      <p className="font-body text-body-md text-on-surface-variant">
                        {item.businessName} · {item.district} ({item.distanceKm} km)
                      </p>
                    </header>
                  </button>
                </div>

                <div className="flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
                    <div className="flex items-baseline gap-gutter-sm">
                      <span className="font-title text-title-lg text-primary tabular-nums">
                        S/ {item.recuperativePrice.toFixed(2)}
                      </span>
                      <span className="font-body text-body-md text-on-surface-variant line-through tabular-nums">
                        S/ {item.originalPrice.toFixed(2)}
                      </span>
                    </div>
                    <span className="font-code text-code-md text-on-surface-variant tabular-nums">
                      {item.pickupWindow}
                    </span>
                  </div>

                  <footer className="flex items-center gap-gutter-sm">
                    {!soldOut && (
                      <div
                        className="flex items-center gap-1 p-1 rounded bg-surface neu-inset shrink-0"
                        aria-label={`Cantidad para ${item.title}`}
                      >
                        <button
                          type="button"
                          onClick={() => setCardQty(item, getCardQty(item) - 1)}
                          aria-label="Disminuir cantidad"
                          className="w-9 h-9 rounded bg-surface text-on-surface neu-raised-sm font-title text-title-md"
                        >
                          -
                        </button>
                        <span className="w-7 text-center font-code text-label-lg text-on-surface tabular-nums">
                          {getCardQty(item)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCardQty(item, getCardQty(item) + 1)}
                          aria-label="Aumentar cantidad"
                          className="w-9 h-9 rounded bg-surface text-on-surface neu-raised-sm font-title text-title-md"
                        >
                          +
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={soldOut}
                      onClick={() => openReserveModal(item, getCardQty(item))}
                      className="flex-1 min-h-[44px] px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
                    >
                      <span>{soldOut ? 'Sin stock' : 'Pedir'}</span>
                    </button>
                  </footer>
                </div>
              </article>
            );
          })}
        </section>
      ) : (
        <section className="p-gutter-xl rounded-md bg-surface neu-inset flex flex-col items-center justify-center text-center gap-gutter-sm">
          <span
            className="material-symbols-outlined text-display-lg text-on-surface-variant"
            aria-hidden="true"
          >
            search_off
          </span>
          <h2 className="font-title text-title-lg text-on-surface">
            {availableItems.length === 0
              ? 'Aún no hay alimentos disponibles'
              : 'No encontramos ofertas con ese filtro'}
          </h2>
          <p className="font-body text-body-md text-on-surface-variant max-w-md">
            {availableItems.length === 0
              ? 'Cuando una empresa publique excedentes aparecerán aquí en tiempo real.'
              : 'Prueba limpiando la búsqueda o seleccionando todas las categorías disponibles en Lima.'}
          </p>
          {availableItems.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-xs">
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setPriceLimit('all');
                  setSelectedDistrict('all');
                  setActiveCategory('todos');
                }}
                className="min-h-[44px] px-gutter-lg rounded bg-primary text-on-primary font-label text-label-lg neu-primary"
              >
                Limpiar filtros
              </button>
            </div>
          )}
        </section>
      )}

      {/* Two-Step Order Summary -> Confirmed Pickup Code Modal */}
      {draftItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-title"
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
                    <h2 id="modal-title" className="font-headline text-headline-md text-on-surface">
                      {draftItem.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    disabled={reserving}
                    onClick={closeModal}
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
                      {draftItem.title}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Cantidad
                    </span>
                    <span className="font-code text-code-md text-on-surface tabular-nums">
                      {draftQty} {draftItem.unit}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Establecimiento
                    </span>
                    <span className="font-body text-body-md text-on-surface text-right">
                      {draftItem.businessName}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant shrink-0">
                      Dirección
                    </span>
                    <span className="font-body text-label-sm text-on-surface-variant text-right">
                      {draftItem.address} · {draftItem.district}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Horario de recogida
                    </span>
                    <span className="font-code text-code-md text-on-surface tabular-nums">
                      {draftItem.pickupWindow}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-gutter-sm border-t border-outline-variant">
                  <span className="font-body text-body-md text-on-surface-variant">
                    {draftItem.mode === 'DONACION' ? 'Total' : 'Total a pagar al recoger'}
                  </span>
                  <span className="font-headline text-headline-md text-primary tabular-nums">
                    {draftItem.mode === 'DONACION'
                      ? 'Gratis'
                      : `S/ ${(draftItem.recuperativePrice * draftQty).toFixed(2)}`}
                  </span>
                </div>

                <p className="font-body text-label-sm text-on-surface-variant">
                  Tu pedido recién se registrará cuando pulses «Confirmar pedido».
                </p>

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
                    onClick={closeModal}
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
                    <h2 id="modal-title" className="font-headline text-headline-md text-on-surface">
                      Código de recogida
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={closeModal}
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
                  onClick={closeModal}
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
