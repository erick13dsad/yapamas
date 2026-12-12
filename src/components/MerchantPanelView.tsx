import React, { useRef, useState } from 'react';
import { IMAGES } from '../data/mockData';
import {
  type ManualPublicationInput,
  uploadPublicationPhoto,
} from '../services/yapamasFirestore';
import type {
  FoodCategory,
  PublicationMode,
  Reservation,
  SurplusItem,
  UserProfile,
} from '../types/yapamas';
import { ResilientImage } from './ResilientImage';

interface MerchantPanelViewProps {
  user: UserProfile;
  activeOffers: SurplusItem[];
  pendingPickups: Reservation[];
  completedPickups: Reservation[];
  loading: boolean;
  onCreatePublication: (input: ManualPublicationInput) => Promise<void>;
  onSeedSamples: () => Promise<void>;
  onConfirmPickup: (reservationId: string, expectedCode?: string) => Promise<void>;
}

const CATEGORY_OPTIONS: Array<{ value: FoodCategory; label: string; defaultImg: string }> = [
  { value: 'panaderia', label: 'Panadería', defaultImg: IMAGES.panFrances },
  { value: 'frutas', label: 'Frutas y Verduras', defaultImg: IMAGES.canastaFrutas },
  { value: 'comidas', label: 'Comida Preparada', defaultImg: IMAGES.menuCriollo },
  { value: 'lacteos', label: 'Lácteos', defaultImg: IMAGES.quesoYogurt },
];

export function MerchantPanelView({
  user,
  activeOffers,
  pendingPickups,
  completedPickups,
  loading,
  onCreatePublication,
  onSeedSamples,
  onConfirmPickup,
}: MerchantPanelViewProps) {
  const [producto, setProducto] = useState('');
  const [categoria, setCategoria] = useState<FoodCategory>('panaderia');
  const [cantidadTotal, setCantidadTotal] = useState(6);
  const [unidad, setUnidad] = useState('packs');
  const [pesoUnitarioG, setPesoUnitarioG] = useState(500);
  const [recogidaDesde, setRecogidaDesde] = useState('18:30');
  const [recogidaHasta, setRecogidaHasta] = useState('20:30');
  const [modalidad, setModalidad] = useState<PublicationMode>('VENTA');
  const [precioOriginal, setPrecioOriginal] = useState(16);
  const [precioRecuperativo, setPrecioRecuperativo] = useState(8);
  const [sanitaryConfirmed, setSanitaryConfirmed] = useState(true);

  const [photoUrl, setPhotoUrl] = useState<string>(IMAGES.panFrances);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoNote, setPhotoNote] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [publishFeedback, setPublishFeedback] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  const [pickupCodeInput, setPickupCodeInput] = useState('');
  const [pickupCodeMsg, setPickupCodeMsg] = useState<string | null>(null);
  const [pickupCodeErr, setPickupCodeErr] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleCategoryChange = (nextCat: FoodCategory) => {
    setCategoria(nextCat);
    const meta = CATEGORY_OPTIONS.find((c) => c.value === nextCat);
    if (meta && !photoNote) {
      setPhotoUrl(meta.defaultImg);
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setPublishError('La imagen debe pesar menos de 5 MB.');
      return;
    }

    setPublishError(null);
    setUploadingPhoto(true);
    setPhotoNote('Subiendo imagen a Firebase Storage...');
    try {
      const result = await uploadPublicationPhoto(user.uid, file, categoria);
      setPhotoUrl(result.url);
      setPhotoNote(
        result.uploadedToStorage
          ? 'Foto subida a Firebase Storage.'
          : 'Se usó una imagen referencial de la categoría.'
      );
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handlePublishSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPublishFeedback(null);
    setPublishError(null);

    if (!producto.trim()) {
      setPublishError('Ingresa el nombre del producto excedente.');
      return;
    }
    if (!sanitaryConfirmed) {
      setPublishError('Debes confirmar la declaración de condiciones de conservación.');
      return;
    }
    if (modalidad === 'VENTA' && precioRecuperativo > precioOriginal) {
      setPublishError('El precio recuperativo no puede superar el precio original.');
      return;
    }

    const catMeta = CATEGORY_OPTIONS.find((c) => c.value === categoria) || CATEGORY_OPTIONS[0];
    setSubmitting(true);
    try {
      await onCreatePublication({
        producto: producto.trim(),
        categoria,
        categoria_label: catMeta.label,
        modalidad,
        unidad,
        cantidad_total: Math.max(1, Math.floor(cantidadTotal)),
        peso_unitario_g: Math.max(10, Math.floor(pesoUnitarioG)),
        precio_original: modalidad === 'DONACION' ? Math.max(0, precioOriginal) : Math.max(1, precioOriginal),
        precio_recuperativo: modalidad === 'DONACION' ? 0 : Math.max(0.5, precioRecuperativo),
        recogida_desde: recogidaDesde,
        recogida_hasta: recogidaHasta,
        foto_url: photoUrl || catMeta.defaultImg,
        declaracion_conservacion: true,
      });
      setProducto('');
      setPhotoNote(null);
      setPublishFeedback('Excedente publicado en Firestore correctamente.');
    } catch (err) {
      setPublishError(
        err instanceof Error ? err.message : 'No pudimos guardar la publicación en Firestore.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickCodeConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setPickupCodeMsg(null);
    setPickupCodeErr(null);

    const norm = pickupCodeInput.trim().toUpperCase();
    const found = pendingPickups.find((p) => p.pickupCode.toUpperCase() === norm);
    if (!found) {
      setPickupCodeErr('Código no encontrado en tus entregas pendientes.');
      return;
    }

    setConfirmingId(found.id);
    try {
      await onConfirmPickup(found.id, norm);
      setPickupCodeInput('');
      setPickupCodeMsg(`Entrega ${found.pickupCode} confirmada y registrada en impacto.`);
    } catch (err) {
      setPickupCodeErr(
        err instanceof Error ? err.message : 'No pudimos confirmar la entrega.'
      );
    } finally {
      setConfirmingId(null);
    }
  };

  const handleCardConfirm = async (pickup: Reservation) => {
    setPickupCodeMsg(null);
    setPickupCodeErr(null);
    setConfirmingId(pickup.id);
    try {
      await onConfirmPickup(pickup.id, pickup.pickupCode);
      setPickupCodeMsg(`Entrega ${pickup.pickupCode} confirmada.`);
    } catch (err) {
      setPickupCodeErr(
        err instanceof Error ? err.message : 'No pudimos confirmar la entrega.'
      );
    } finally {
      setConfirmingId(null);
    }
  };

  const handleSeedClick = async () => {
    setSeeding(true);
    setPublishError(null);
    try {
      await onSeedSamples();
      setPublishFeedback('Se cargaron 6 publicaciones de prueba en Firestore.');
    } catch (err) {
      setPublishError(
        err instanceof Error ? err.message : 'No pudimos cargar las publicaciones de prueba.'
      );
    } finally {
      setSeeding(false);
    }
  };

  const ventaCount = pendingPickups.filter((p) => p.mode === 'VENTA').length;
  const donacionCount = pendingPickups.filter((p) => p.mode === 'DONACION').length;
  const recoveredValue = completedPickups
    .filter((p) => p.mode === 'VENTA')
    .reduce((sum, p) => sum + p.totalPrice, 0);
  const availableKg = Number(
    (
      activeOffers.reduce((sum, item) => sum + item.availableQty * item.unitWeightG, 0) / 1000
    ).toFixed(1)
  );

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-md md:gap-gutter-xl">
      {/* Top KPI Strip */}
      <section
        aria-label="Resumen del comercio"
        className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md lg:gap-gutter-lg items-stretch"
      >
        <div className="lg:col-span-5 flex flex-col justify-center gap-gutter-xs">
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface text-balance">
            Publica excedentes de tu comercio
          </h1>
          <p className="font-body text-body-md md:text-body-lg text-on-surface-variant text-pretty">
            Registra tus alimentos disponibles en venta recuperativa o donación solidaria para
            recogida directa en tienda.
          </p>
        </div>

        <div className="lg:col-span-7 grid grid-cols-2 md:grid-cols-3 gap-gutter-md items-stretch">
          <article className="hidden md:flex h-full p-gutter-md rounded-md bg-surface neu-raised flex-col justify-between gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">POR ENTREGAR HOY</span>
            <p className="font-headline text-headline-md text-primary tabular-nums">
              {pendingPickups.length} {pendingPickups.length === 1 ? 'reserva' : 'reservas'}
            </p>
            <span className="font-body text-body-md text-on-surface-variant">
              {ventaCount} ventas · {donacionCount} donaciones
            </span>
          </article>

          <article className="h-full p-gutter-md rounded-md bg-surface neu-raised flex flex-col justify-between gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">VALOR RECUPERADO</span>
            <p className="font-headline text-title-lg md:text-headline-md text-primary tabular-nums">
              S/ {recoveredValue.toFixed(2)}
            </p>
            <span className="hidden md:inline font-body text-body-md text-on-surface-variant">
              {completedPickups.length} entregas confirmadas
            </span>
          </article>

          <article className="h-full p-gutter-md rounded-md bg-surface neu-raised flex flex-col justify-between gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">STOCK EN CATÁLOGO</span>
            <p className="font-headline text-title-lg md:text-headline-md text-primary tabular-nums">
              {availableKg} kg
            </p>
            <span className="hidden md:inline font-body text-body-md text-on-surface-variant">
              {activeOffers.length} ofertas publicadas
            </span>
          </article>
        </div>
      </section>

      {/* Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg md:gap-gutter-xl items-start">
        {/* Left Column (7 cols): Manual Surplus Publisher */}
        <section
          id="publicar"
          aria-label="Publicación manual de excedentes"
          className="lg:col-span-7 p-gutter-md md:p-gutter-xl rounded-md bg-surface neu-raised flex flex-col gap-gutter-md md:gap-gutter-lg"
        >
          <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <div className="flex flex-col gap-gutter-xs">
              <h2 className="font-headline text-title-lg md:text-headline-md text-on-surface">
                Nueva publicación manual
              </h2>
              <p className="font-body text-body-md text-on-surface-variant">
                Completa los datos del excedente y súbelo al catálogo en tiempo real.
              </p>
            </div>
            <span className="h-7 inline-flex items-center gap-gutter-xs px-gutter-sm rounded-full bg-surface text-primary border border-outline-variant font-label text-label-sm neu-raised-sm">
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                storefront
              </span>
              <span>{user.comercioNombre || 'Mi Comercio'}</span>
            </span>
          </header>

          {/* Photo Upload Row */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-gutter-md items-center">
            <div className="md:col-span-5 rounded overflow-hidden neu-inset p-gutter-xs bg-surface">
              <ResilientImage
                src={photoUrl}
                alt="Fotografía del excedente alimentario"
                className="w-full h-36 md:h-40 object-cover rounded-sm"
              />
            </div>

            <div className="md:col-span-7 flex flex-col gap-gutter-sm">
              <div className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">
                  Foto del producto (opcional)
                </span>
                <p className="font-body text-body-md text-on-surface-variant">
                  Sube una foto real desde tu dispositivo (máx. 5 MB) o conserva la foto referencial
                  de la categoría.
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handlePhotoSelect(e)}
                className="hidden"
              />
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-gutter-md rounded bg-surface text-on-surface font-label text-label-sm neu-raised-sm inline-flex items-center gap-gutter-xs hover:text-primary disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">
                    photo_camera
                  </span>
                  <span>{uploadingPhoto ? 'Subiendo foto...' : 'Subir foto a Storage'}</span>
                </button>
                {photoNote && (
                  <span className="font-body text-label-sm text-primary">{photoNote}</span>
                )}
              </div>
            </div>
          </div>

          <form onSubmit={(e) => void handlePublishSubmit(e)} className="flex flex-col gap-gutter-md">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-gutter-md">
              <label className="md:col-span-7 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Producto</span>
                <input
                  type="text"
                  value={producto}
                  onChange={(e) => setProducto(e.target.value)}
                  placeholder="Ej. Pack Pan Francés (12 u.)"
                  maxLength={140}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                />
              </label>

              <label className="md:col-span-5 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Categoría</span>
                <select
                  value={categoria}
                  onChange={(e) => handleCategoryChange(e.target.value as FoodCategory)}
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                >
                  {CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-12 gap-gutter-md">
              <label className="col-span-1 md:col-span-4 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Cantidad</span>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={cantidadTotal}
                  onChange={(e) => setCantidadTotal(Math.max(1, Number(e.target.value)))}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                />
              </label>

              <label className="col-span-1 md:col-span-4 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Unidad</span>
                <select
                  value={unidad}
                  onChange={(e) => setUnidad(e.target.value)}
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                >
                  <option value="packs">Packs</option>
                  <option value="unidades">Unidades</option>
                  <option value="kg">Kilogramos (kg)</option>
                  <option value="porciones">Porciones</option>
                  <option value="canastas">Canastas</option>
                  <option value="cajas">Cajas</option>
                </select>
              </label>

              <label className="col-span-2 md:col-span-4 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Peso aprox. (g / u.)</span>
                <input
                  type="number"
                  min={10}
                  max={50000}
                  step={10}
                  value={pesoUnitarioG}
                  onChange={(e) => setPesoUnitarioG(Math.max(10, Number(e.target.value)))}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Recogida desde</span>
                <input
                  type="time"
                  value={recogidaDesde}
                  onChange={(e) => setRecogidaDesde(e.target.value)}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                />
              </label>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Recogida hasta</span>
                <input
                  type="time"
                  value={recogidaHasta}
                  onChange={(e) => setRecogidaHasta(e.target.value)}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                />
              </label>
            </div>

            {/* Mode Toggle */}
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-lg text-on-surface">
                Modalidad de publicación
              </span>
              <div className="grid grid-cols-2 gap-gutter-md">
                {(
                  [
                    { mode: 'VENTA' as PublicationMode, label: 'Venta recuperativa', icon: 'sell' },
                    {
                      mode: 'DONACION' as PublicationMode,
                      label: 'Donación solidaria',
                      icon: 'volunteer_activism',
                    },
                  ] as const
                ).map((opt) => {
                  const active = modalidad === opt.mode;
                  return (
                    <button
                      key={opt.mode}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setModalidad(opt.mode)}
                      className={`min-h-[48px] px-gutter-md py-gutter-sm rounded font-label text-label-sm md:text-label-lg inline-flex items-center justify-center gap-gutter-xs ${
                        active
                          ? 'bg-primary text-on-primary neu-primary'
                          : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                      }`}
                    >
                      <span
                        className={`material-symbols-outlined text-title-md ${
                          active ? 'text-on-primary' : 'text-primary'
                        }`}
                        aria-hidden="true"
                      >
                        {opt.icon}
                      </span>
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {modalidad === 'VENTA' ? (
              <div className="grid grid-cols-2 gap-gutter-md">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-lg text-on-surface">
                    Precio original (S/)
                  </span>
                  <input
                    type="number"
                    step="0.50"
                    min="1"
                    max="5000"
                    value={precioOriginal}
                    onChange={(e) => setPrecioOriginal(Number(e.target.value))}
                    required
                    className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                  />
                </label>
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-lg text-on-surface">
                    Precio recuperativo (S/)
                  </span>
                  <input
                    type="number"
                    step="0.50"
                    min="0.50"
                    max="5000"
                    value={precioRecuperativo}
                    onChange={(e) => setPrecioRecuperativo(Number(e.target.value))}
                    required
                    className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                  />
                </label>
              </div>
            ) : (
              <div className="p-gutter-md rounded bg-surface neu-inset flex items-start gap-gutter-sm">
                <span className="material-symbols-outlined text-primary text-title-lg" aria-hidden="true">
                  volunteer_activism
                </span>
                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-title text-title-md text-on-surface">
                    Donación gratuita para ollas comunes (S/ 0.00)
                  </span>
                  <p className="font-body text-body-md text-on-surface-variant">
                    Esta publicación aparecerá en el panel de donaciones para ollas comunes activas
                    en Lima Metropolitana.
                  </p>
                </div>
              </div>
            )}

            {/* Sanitary Declaration */}
            <label className="flex items-start gap-gutter-sm pt-gutter-xs cursor-pointer">
              <input
                type="checkbox"
                checked={sanitaryConfirmed}
                onChange={(e) => setSanitaryConfirmed(e.target.checked)}
                className="mt-1 rounded border-outline text-primary focus:ring-primary"
              />
              <span className="font-body text-body-md text-on-surface-variant">
                Confirmo que los alimentos son aptos para consumo humano y cumplen condiciones
                adecuadas de conservación. (Yapamas no certifica alimentos).
              </span>
            </label>

            {publishError && (
              <p className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset">
                {publishError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-xs">
              <span className="font-label text-label-lg text-primary" role="status">
                {publishFeedback || ''}
              </span>
              <button
                type="submit"
                disabled={submitting || uploadingPhoto}
                className="w-full sm:w-auto min-h-[48px] px-gutter-xl py-gutter-sm inline-flex items-center justify-center gap-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  publish
                </span>
                <span>{submitting ? 'Publicando...' : 'Publicar excedente'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Right Column (5 cols): Pending Pickups & Active Publications */}
        <div className="lg:col-span-5 flex flex-col gap-gutter-lg">
          {/* Pending Pickups */}
          <section
            id="reservas"
            aria-label="Reservas por confirmar entrega"
            className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md"
          >
            <header className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-headline text-title-lg text-on-surface">Entregas por confirmar</h2>
              <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-warning text-on-warning font-label text-label-sm tabular-nums">
                {pendingPickups.length} pendientes
              </span>
            </header>

            <form onSubmit={(e) => void handleQuickCodeConfirm(e)} className="flex gap-gutter-xs">
              <input
                type="text"
                value={pickupCodeInput}
                onChange={(e) => setPickupCodeInput(e.target.value)}
                placeholder="Ingresar código (ej. YAP-4829)"
                className="flex-1 min-h-[40px] px-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-code text-label-sm uppercase"
              />
              <button
                type="submit"
                disabled={Boolean(confirmingId)}
                className="min-h-[40px] px-gutter-md rounded bg-surface text-primary font-label text-label-sm neu-raised-sm disabled:opacity-60"
              >
                Validar
              </button>
            </form>
            {pickupCodeMsg && (
              <p className="font-label text-label-sm text-primary">{pickupCodeMsg}</p>
            )}
            {pickupCodeErr && (
              <p className="font-label text-label-sm text-danger">{pickupCodeErr}</p>
            )}

            <div className="flex flex-col gap-gutter-md">
              {pendingPickups.length > 0 ? (
                pendingPickups.map((pickup) => {
                  const busy = confirmingId === pickup.id;
                  return (
                    <article
                      key={pickup.id}
                      className="p-gutter-md rounded bg-surface neu-raised-sm flex flex-col gap-gutter-sm"
                    >
                      <div className="flex items-center justify-between gap-gutter-sm">
                        <span className="font-code text-code-md text-primary tabular-nums">
                          {pickup.pickupCode}
                        </span>
                        <span
                          className={`h-7 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm ${
                            pickup.mode === 'DONACION'
                              ? 'bg-success text-on-success'
                              : 'bg-surface text-primary border border-outline-variant'
                          }`}
                        >
                          {pickup.mode === 'DONACION'
                            ? 'Donación solidaria'
                            : `Venta · S/ ${pickup.totalPrice.toFixed(2)}`}
                        </span>
                      </div>
                      <p className="font-title text-title-md text-on-surface">
                        {pickup.requesterName} · {pickup.quantity} {pickup.unitLabel} {pickup.itemTitle}
                      </p>
                      <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs">
                        <span className="font-body text-body-md text-on-surface-variant">
                          Recoge {pickup.pickupWindow}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCardConfirm(pickup)}
                          className="min-h-[40px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary disabled:opacity-60"
                        >
                          {busy ? 'Confirmando...' : 'Confirmar entrega'}
                        </button>
                      </div>
                    </article>
                  );
                })
              ) : (
                <p className="font-body text-body-md text-on-surface-variant">
                  No tienes reservas pendientes por confirmar en este turno.
                </p>
              )}
            </div>
          </section>

          {/* Active Publications */}
          <section
            id="activas"
            aria-label="Publicaciones activas"
            className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md"
          >
            <header className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-headline text-title-lg text-on-surface">Tus publicaciones</h2>
              <span className="font-code text-code-md text-on-surface-variant tabular-nums">
                {activeOffers.length} registros
              </span>
            </header>

            {loading ? (
              <div className="h-24 rounded bg-surface neu-inset animate-pulse" />
            ) : activeOffers.length > 0 ? (
              <div className="flex flex-col gap-gutter-sm">
                {activeOffers.slice(0, 8).map((offer) => (
                  <div
                    key={offer.id}
                    className="p-gutter-sm rounded bg-surface neu-inset flex items-center justify-between gap-gutter-sm"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="font-title text-title-md text-on-surface truncate">
                        {offer.title}
                      </span>
                      <span className="font-body text-body-md text-on-surface-variant truncate">
                        {offer.availableQty}/{offer.totalQty} disp. ·{' '}
                        {offer.mode === 'DONACION'
                          ? 'Donación solidaria'
                          : `S/ ${offer.recuperativePrice.toFixed(2)}`}{' '}
                        · {offer.pickupWindow}
                      </span>
                    </div>
                    <span
                      className={`h-7 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm shrink-0 ${
                        offer.status === 'AVAILABLE'
                          ? 'bg-success text-on-success'
                          : offer.status === 'RESERVED'
                          ? 'bg-warning text-on-warning'
                          : 'bg-surface-variant text-on-surface-variant'
                      }`}
                    >
                      {offer.status === 'AVAILABLE'
                        ? 'Activa'
                        : offer.status === 'RESERVED'
                        ? 'Reservada'
                        : offer.status === 'COMPLETED'
                        ? 'Entregada'
                        : offer.status}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-gutter-sm">
                <p className="font-body text-body-md text-on-surface-variant">
                  Aún no has publicado excedentes con esta cuenta. Usa el formulario o carga un lote
                  inicial de prueba.
                </p>
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => void handleSeedClick()}
                  className="min-h-[44px] px-gutter-md rounded bg-surface text-primary font-label text-label-sm neu-raised-sm hover:brightness-95 disabled:opacity-60"
                >
                  {seeding ? 'Cargando en Firestore...' : 'Cargar 6 publicaciones de prueba'}
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
