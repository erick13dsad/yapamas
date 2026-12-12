import React, { useEffect, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  GMP_ATTRIBUTION_IDS,
  GMP_MAP_ID,
  LIMA_DEFAULT_CENTER,
} from '../services/googleMapsClient';
import type { MapBusinessPin, MapOrganizationPin } from '../services/yapamasFirestore';
import type { SurplusItem } from '../types/yapamas';
import { GoogleMapsWrapper } from './GoogleMapsWrapper';
import { ResilientImage } from './ResilientImage';

export interface ReferenceMapPin {
  lat: number;
  lng: number;
  label: string;
  subtitle?: string;
  approximate?: boolean;
}

type SelectedEntity =
  | { kind: 'publication'; id: string }
  | { kind: 'business'; id: string }
  | { kind: 'organization'; id: string }
  | null;

interface LimaMapViewProps {
  items: SurplusItem[];
  businesses?: MapBusinessPin[];
  organizations?: MapOrganizationPin[];
  variant?: 'catalog' | 'donations' | 'merchant';
  referencePin?: ReferenceMapPin | null;
  heightClassName?: string;
  onOpenDetail?: (item: SurplusItem) => void;
  onQuickReserve?: (item: SurplusItem) => void;
  onMapError?: () => void;
  fallbackContent?: React.ReactNode;
}

function FitMapBounds({
  pointsKey,
  points,
}: {
  pointsKey: string;
  points: Array<{ lat: number; lng: number }>;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map || points.length === 0 || typeof google === 'undefined' || !google.maps) return;
    if (points.length === 1) {
      map.panTo(points[0]);
      map.setZoom(15);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    for (const pt of points) {
      bounds.extend(pt);
    }
    map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
    const listener = google.maps.event.addListenerOnce(map, 'idle', () => {
      const currentZoom = map.getZoom();
      if (typeof currentZoom === 'number' && currentZoom > 16) {
        map.setZoom(15);
      }
    });
    return () => {
      google.maps.event.removeListener(listener);
    };
  }, [map, pointsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

function GoogleMapInteractiveCanvas({
  items,
  businesses = [],
  organizations = [],
  variant = 'catalog',
  referencePin,
  heightClassName = 'h-[360px] md:h-[420px]',
  onOpenDetail,
  onQuickReserve,
}: LimaMapViewProps) {
  const [showPublications, setShowPublications] = useState(true);
  const [showBusinesses, setShowBusinesses] = useState(true);
  const [showOrganizations, setShowOrganizations] = useState(true);
  const [selectedEntity, setSelectedEntity] = useState<SelectedEntity>(() =>
    items[0]
      ? { kind: 'publication', id: items[0].id }
      : organizations[0]
      ? { kind: 'organization', id: organizations[0].org_uid }
      : businesses[0]
      ? { kind: 'business', id: businesses[0].id }
      : null
  );

  useEffect(() => {
    if (selectedEntity?.kind === 'publication' && items.some((i) => i.id === selectedEntity.id)) {
      return;
    }
    if (
      selectedEntity?.kind === 'business' &&
      businesses.some((b) => b.id === selectedEntity.id)
    ) {
      return;
    }
    if (
      selectedEntity?.kind === 'organization' &&
      organizations.some((o) => o.org_uid === selectedEntity.id)
    ) {
      return;
    }
    if (items[0]) {
      setSelectedEntity({ kind: 'publication', id: items[0].id });
    } else if (organizations[0]) {
      setSelectedEntity({ kind: 'organization', id: organizations[0].org_uid });
    } else if (businesses[0]) {
      setSelectedEntity({ kind: 'business', id: businesses[0].id });
    } else {
      setSelectedEntity(null);
    }
  }, [items, businesses, organizations, selectedEntity]);

  const selectedPublication =
    selectedEntity?.kind === 'publication'
      ? items.find((i) => i.id === selectedEntity.id) ?? null
      : null;
  const selectedBusiness =
    selectedEntity?.kind === 'business'
      ? businesses.find((b) => b.id === selectedEntity.id) ?? null
      : null;
  const selectedOrganization =
    selectedEntity?.kind === 'organization'
      ? organizations.find((o) => o.org_uid === selectedEntity.id) ?? null
      : null;

  const visibleItems = showPublications ? items : [];
  const visibleBusinesses = showBusinesses ? businesses : [];
  const visibleOrganizations = showOrganizations ? organizations : [];

  const allPoints: Array<{ lat: number; lng: number }> = [];
  if (referencePin && Number.isFinite(referencePin.lat) && Number.isFinite(referencePin.lng)) {
    allPoints.push({ lat: referencePin.lat, lng: referencePin.lng });
  }
  for (const item of visibleItems) {
    if (Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
      allPoints.push({ lat: item.lat, lng: item.lng });
    }
  }
  for (const biz of visibleBusinesses) {
    if (Number.isFinite(biz.lat) && Number.isFinite(biz.lng)) {
      allPoints.push({ lat: biz.lat, lng: biz.lng });
    }
  }
  for (const org of visibleOrganizations) {
    if (Number.isFinite(org.lat) && Number.isFinite(org.lng)) {
      allPoints.push({ lat: org.lat, lng: org.lng });
    }
  }

  const initialCenter = allPoints[0] ?? LIMA_DEFAULT_CENTER;
  const pointsKey = allPoints.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join('|');

  const headerTitle =
    variant === 'donations'
      ? 'Mapa de donaciones, comercios y tu olla común · Lima'
      : variant === 'merchant'
      ? 'Mapa de tu comercio, publicaciones y ollas cercanas'
      : 'Mapa de publicaciones y comercios · Lima Metropolitana';

  const hasLayerToggles = businesses.length > 0 || organizations.length > 0;
  const hasApproxOrg =
    Boolean(referencePin?.approximate) || organizations.some((o) => o.ubicacion_aproximada);

  return (
    <section
      aria-label={headerTitle}
      className="rounded-md bg-surface neu-raised overflow-hidden flex flex-col"
    >
      <div className="px-gutter-md py-gutter-sm border-b border-outline-variant flex items-center justify-between gap-gutter-sm flex-wrap">
        <div className="flex items-center gap-gutter-xs">
          <span className="material-symbols-outlined text-primary text-title-lg" aria-hidden="true">
            map
          </span>
          <span className="font-title text-title-md text-on-surface">{headerTitle}</span>
        </div>

        <div className="flex items-center gap-gutter-xs flex-wrap">
          {hasLayerToggles ? (
            <>
              <button
                type="button"
                aria-pressed={showPublications}
                onClick={() => setShowPublications((v) => !v)}
                className={`h-8 px-2.5 rounded-full font-label text-label-sm inline-flex items-center gap-1 transition-colors ${
                  showPublications
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface text-on-surface-variant neu-inset'
                }`}
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  inventory_2
                </span>
                <span>Publicaciones ({items.length})</span>
              </button>
              {businesses.length > 0 && (
                <button
                  type="button"
                  aria-pressed={showBusinesses}
                  onClick={() => setShowBusinesses((v) => !v)}
                  className={`h-8 px-2.5 rounded-full font-label text-label-sm inline-flex items-center gap-1 transition-colors ${
                    showBusinesses
                      ? 'bg-on-surface text-surface'
                      : 'bg-surface text-on-surface-variant neu-inset'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    storefront
                  </span>
                  <span>Comercios ({businesses.length})</span>
                </button>
              )}
              {organizations.length > 0 && (
                <button
                  type="button"
                  aria-pressed={showOrganizations}
                  onClick={() => setShowOrganizations((v) => !v)}
                  className={`h-8 px-2.5 rounded-full font-label text-label-sm inline-flex items-center gap-1 transition-colors ${
                    showOrganizations
                      ? 'bg-success text-on-success'
                      : 'bg-surface text-on-surface-variant neu-inset'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    volunteer_activism
                  </span>
                  <span>Ollas comunes ({organizations.length})</span>
                </button>
              )}
            </>
          ) : (
            <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
              {items.length} {items.length === 1 ? 'publicación' : 'publicaciones'}
            </span>
          )}
        </div>
      </div>

      {/* Real Google Map (explicit CSS height + mapId + internalUsageAttributionIds) */}
      <div className={`relative w-full ${heightClassName} bg-surface-variant`}>
        <GoogleMap
          mapId={GMP_MAP_ID}
          internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
          defaultCenter={initialCenter}
          defaultZoom={13}
          gestureHandling="greedy"
          streetViewControl={false}
          mapTypeControl={false}
        >
          <FitMapBounds pointsKey={pointsKey} points={allPoints} />

          {/* Reference Pin (Olla Común or Merchant Business location) */}
          {referencePin && (
            <AdvancedMarker
              position={{ lat: referencePin.lat, lng: referencePin.lng }}
              title={
                referencePin.approximate
                  ? `${referencePin.label} (Ubicación aproximada)`
                  : referencePin.label
              }
              zIndex={45}
            >
              <div className="flex flex-col items-center">
                <div
                  className={`px-2 py-0.5 mb-1 rounded-full font-label text-label-sm shadow whitespace-nowrap flex items-center gap-1 ${
                    referencePin.approximate
                      ? 'bg-warning text-on-warning border border-dashed border-white'
                      : 'bg-on-surface text-surface'
                  }`}
                >
                  <span>{referencePin.label}</span>
                  {referencePin.approximate && (
                    <span className="font-code text-[11px]">· Ubicación aproximada</span>
                  )}
                </div>
                <div
                  className={
                    referencePin.approximate
                      ? 'p-1 rounded-full border-2 border-dashed border-amber-700 bg-amber-500/20'
                      : ''
                  }
                >
                  <Pin
                    background={referencePin.approximate ? '#B45309' : '#0F172A'}
                    borderColor="#FFFFFF"
                    glyphColor="#FFFFFF"
                    scale={1.1}
                  />
                </div>
              </div>
            </AdvancedMarker>
          )}

          {/* Active Businesses Layer */}
          {visibleBusinesses.map((biz) => {
            const isSelected = selectedBusiness?.id === biz.id;
            return (
              <AdvancedMarker
                key={`biz-${biz.id}`}
                position={{ lat: biz.lat, lng: biz.lng }}
                title={`${biz.nombre} · ${biz.rubro} (${biz.distrito})`}
                zIndex={isSelected ? 48 : 15}
                onClick={() => setSelectedEntity({ kind: 'business', id: biz.id })}
              >
                <div
                  className={`px-2 py-1 rounded-md font-label text-[11px] shadow-md border flex items-center gap-1 cursor-pointer whitespace-nowrap transition-transform ${
                    isSelected
                      ? 'bg-on-surface text-surface border-white scale-110'
                      : 'bg-surface text-on-surface border-outline-variant hover:scale-105'
                  }`}
                >
                  <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                    storefront
                  </span>
                  <span className="max-w-[110px] truncate">{biz.nombre}</span>
                </div>
              </AdvancedMarker>
            );
          })}

          {/* Organizations (Ollas Comunes) Layer — with explicit approximate location markers */}
          {visibleOrganizations.map((org) => {
            const isSelected = selectedOrganization?.org_uid === org.org_uid;
            const isApprox = org.ubicacion_aproximada;
            return (
              <AdvancedMarker
                key={`org-${org.org_uid}`}
                position={{ lat: org.lat, lng: org.lng }}
                title={
                  isApprox
                    ? `${org.nombre} · Ubicación aproximada (${org.distrito})`
                    : `${org.nombre} (${org.distrito})`
                }
                zIndex={isSelected ? 49 : 25}
                onClick={() => setSelectedEntity({ kind: 'organization', id: org.org_uid })}
              >
                <div
                  className={`px-2.5 py-1 rounded-full font-label text-[11px] shadow-md flex items-center gap-1 cursor-pointer whitespace-nowrap transition-transform ${
                    isApprox
                      ? isSelected
                        ? 'bg-warning text-on-warning border-2 border-dashed border-white scale-110'
                        : 'bg-amber-100 text-amber-900 border-2 border-dashed border-amber-700 hover:scale-105'
                      : isSelected
                      ? 'bg-success text-on-success border-2 border-white scale-110'
                      : 'bg-emerald-50 text-emerald-900 border-2 border-emerald-700 hover:scale-105'
                  }`}
                >
                  <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                    {isApprox ? 'location_searching' : 'volunteer_activism'}
                  </span>
                  <span className="max-w-[120px] truncate">{org.nombre}</span>
                  {isApprox && <span className="font-code text-[10px]">(aprox.)</span>}
                </div>
              </AdvancedMarker>
            );
          })}

          {/* Publication Markers */}
          {visibleItems.map((item, idx) => {
            const isSelected = selectedPublication?.id === item.id;
            const sameCoordOffset =
              items.length > 1
                ? {
                    lat: item.lat + Math.cos(idx * 1.4) * (variant === 'merchant' ? 0.00035 : 0.00018),
                    lng: item.lng + Math.sin(idx * 1.4) * (variant === 'merchant' ? 0.00035 : 0.00018),
                  }
                : { lat: item.lat, lng: item.lng };

            const pillLabel =
              item.mode === 'DONACION'
                ? 'Donación'
                : `S/ ${item.recuperativePrice.toFixed(item.recuperativePrice % 1 === 0 ? 0 : 1)}`;

            return (
              <AdvancedMarker
                key={item.id}
                position={sameCoordOffset}
                title={`${item.title} · ${item.businessName}`}
                zIndex={isSelected ? 52 : 30}
                onClick={() => setSelectedEntity({ kind: 'publication', id: item.id })}
              >
                <div
                  className={`px-2.5 py-1 rounded-full font-code text-label-sm font-semibold shadow-md border-2 transition-transform cursor-pointer whitespace-nowrap ${
                    isSelected
                      ? 'bg-primary text-on-primary border-white scale-110'
                      : item.mode === 'DONACION'
                      ? 'bg-success text-on-success border-white hover:scale-105'
                      : 'bg-surface text-primary border-primary hover:scale-105'
                  }`}
                >
                  {pillLabel}
                </div>
              </AdvancedMarker>
            );
          })}
        </GoogleMap>
      </div>

      {/* Compact Map Legend (explicitly explains approximate location indicator) */}
      <div className="px-gutter-md py-2 bg-surface border-t border-outline-variant flex items-center gap-gutter-md flex-wrap text-label-sm font-body text-on-surface-variant">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-primary inline-block" aria-hidden="true" />
          <span>Publicación venta</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-success inline-block" aria-hidden="true" />
          <span>Donación / Olla confirmada</span>
        </span>
        {(businesses.length > 0 || variant === 'merchant') && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-on-surface inline-block" aria-hidden="true" />
            <span>Comercio</span>
          </span>
        )}
        {hasApproxOrg && (
          <span className="inline-flex items-center gap-1.5 text-amber-800 font-label">
            <span
              className="w-3 h-3 rounded-full bg-amber-100 border-2 border-dashed border-amber-700 inline-block"
              aria-hidden="true"
            />
            <span>Olla común con ubicación aproximada (pendiente de confirmar pin)</span>
          </span>
        )}
      </div>

      {/* Selected Marker Preview Card */}
      {selectedPublication ? (
        <div className="p-gutter-md bg-surface border-t border-outline-variant flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-md min-w-0">
            <ResilientImage
              src={selectedPublication.imageUrl}
              alt={selectedPublication.imageAlt}
              className="w-16 h-16 rounded object-cover shrink-0"
            />
            <div className="min-w-0 flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-primary truncate">
                {selectedPublication.businessName} · {selectedPublication.district} ·{' '}
                {selectedPublication.distanceKm} km
                {referencePin?.approximate ? ' (aprox.)' : ''}
              </span>
              <h3 className="font-title text-title-md text-on-surface truncate">
                {selectedPublication.title}
              </h3>
              <span className="font-body text-body-md text-on-surface-variant">
                {selectedPublication.mode === 'DONACION'
                  ? `Donación gratuita · ~${selectedPublication.estimatedRations || 20} raciones referenciales · Recoge ${selectedPublication.pickupWindow}`
                  : `S/ ${selectedPublication.recuperativePrice.toFixed(2)} (antes S/ ${selectedPublication.originalPrice.toFixed(2)}) · Recoge ${selectedPublication.pickupWindow}`}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-gutter-xs shrink-0 flex-wrap">
            {onOpenDetail && (
              <button
                type="button"
                onClick={() => onOpenDetail(selectedPublication)}
                className="min-h-[42px] px-gutter-md rounded bg-surface text-primary font-label text-label-lg neu-raised-sm hover:brightness-95"
              >
                Ver detalle
              </button>
            )}
            {onQuickReserve &&
              selectedPublication.availableQty > 0 &&
              selectedPublication.status === 'AVAILABLE' && (
                <button
                  type="button"
                  onClick={() => onQuickReserve(selectedPublication)}
                  className="min-h-[42px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110"
                >
                  {selectedPublication.mode === 'DONACION' ? 'Reservar donación' : 'Reservar'}
                </button>
              )}
          </div>
        </div>
      ) : selectedOrganization ? (
        <div className="p-gutter-md bg-surface border-t border-outline-variant flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <div
              className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 ${
                selectedOrganization.ubicacion_aproximada
                  ? 'bg-amber-100 text-amber-800 border-2 border-dashed border-amber-700'
                  : 'bg-success/15 text-success'
              }`}
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                {selectedOrganization.ubicacion_aproximada ? 'location_searching' : 'volunteer_activism'}
              </span>
            </div>
            <div className="min-w-0 flex flex-col gap-0.5">
              <div className="flex items-center gap-gutter-xs flex-wrap">
                <h3 className="font-title text-title-md text-on-surface truncate">
                  {selectedOrganization.nombre}
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-full font-label text-[11px] ${
                    selectedOrganization.ubicacion_aproximada
                      ? 'bg-amber-100 text-amber-900 border border-dashed border-amber-700'
                      : 'bg-success/15 text-success'
                  }`}
                >
                  {selectedOrganization.ubicacion_aproximada
                    ? 'Ubicación aproximada'
                    : 'Ubicación confirmada'}
                </span>
              </div>
              <p className="font-body text-body-md text-on-surface-variant">
                {selectedOrganization.distrito}, Lima · {selectedOrganization.beneficiarios_padron}{' '}
                beneficiarios empadronados
              </p>
              {selectedOrganization.ubicacion_aproximada && (
                <p className="font-body text-label-sm text-amber-800">
                  Coordenadas estimadas del padrón MIDIS hasta que el representante confirme su pin exacto.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : selectedBusiness ? (
        <div className="p-gutter-md bg-surface border-t border-outline-variant flex items-center gap-gutter-sm">
          <div className="w-11 h-11 rounded-full bg-surface neu-inset flex items-center justify-center shrink-0 text-primary">
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              storefront
            </span>
          </div>
          <div className="min-w-0 flex flex-col gap-0.5">
            <span className="font-label text-label-sm text-primary">
              Comercio aliado · {selectedBusiness.rubro}
            </span>
            <h3 className="font-title text-title-md text-on-surface truncate">
              {selectedBusiness.nombre}
            </h3>
            <p className="font-body text-body-md text-on-surface-variant truncate">
              {selectedBusiness.direccion ? `${selectedBusiness.direccion} · ` : ''}
              {selectedBusiness.distrito}
            </p>
          </div>
        </div>
      ) : (
        <div className="p-gutter-md bg-surface border-t border-outline-variant">
          <p className="font-body text-body-md text-on-surface-variant">
            {referencePin
              ? `${referencePin.label}${referencePin.approximate ? ' (Ubicación aproximada)' : ''}${
                  referencePin.subtitle ? ` · ${referencePin.subtitle}` : ''
                }. Pulsa cualquier marcador para ver su información.`
              : 'Pulsa cualquier marcador en el mapa para ver el comercio, publicación u olla común.'}
          </p>
        </div>
      )}
    </section>
  );
}

export function LimaMapView(props: LimaMapViewProps) {
  const defaultFallback = (
    <section className="p-gutter-md rounded-md bg-surface neu-inset flex items-center gap-gutter-sm">
      <span className="material-symbols-outlined text-on-surface-variant text-title-lg" aria-hidden="true">
        map
      </span>
      <p className="font-body text-body-md text-on-surface-variant">
        El mapa interactivo no está disponible ahora. Puedes consultar todos los excedentes y
        donaciones directamente en la lista.
      </p>
    </section>
  );

  return (
    <GoogleMapsWrapper
      onUnavailable={props.onMapError}
      fallback={props.fallbackContent ?? defaultFallback}
    >
      <GoogleMapInteractiveCanvas {...props} />
    </GoogleMapsWrapper>
  );
}
