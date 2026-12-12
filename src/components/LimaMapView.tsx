import { useState } from 'react';
import type { SurplusItem } from '../types/yapamas';
import { ResilientImage } from './ResilientImage';

interface LimaMapViewProps {
  items: SurplusItem[];
  onSelectReserve: (item: SurplusItem) => void;
}

// Convert Lima Metropolitana lat/lng bounds to SVG viewport coordinates (0..800 x 0..420)
function projectToSvg(lat: number, lng: number): { x: number; y: number } {
  const minLat = -12.165;
  const maxLat = -12.065;
  const minLng = -77.055;
  const maxLng = -76.995;

  const x = ((lng - minLng) / (maxLng - minLng)) * 720 + 40;
  const y = ((maxLat - lat) / (maxLat - minLat)) * 340 + 40;
  return {
    x: Math.max(48, Math.min(752, x)),
    y: Math.max(42, Math.min(378, y)),
  };
}

const DISTRICT_LABELS = [
  { name: 'Lince', lat: -12.0846, lng: -77.0338 },
  { name: 'San Isidro', lat: -12.0977, lng: -77.0365 },
  { name: 'Surquillo', lat: -12.1118, lng: -77.0125 },
  { name: 'Miraflores', lat: -12.1211, lng: -77.0297 },
  { name: 'Barranco', lat: -12.1436, lng: -77.0209 },
];

export function LimaMapView({ items, onSelectReserve }: LimaMapViewProps) {
  const [selectedId, setSelectedId] = useState<string>(items[0]?.id || '');
  const selectedItem = items.find((i) => i.id === selectedId) || items[0] || null;

  return (
    <section
      aria-label="Mapa de comercios en Lima Metropolitana"
      className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch"
    >
      {/* Interactive Lima Map */}
      <div className="lg:col-span-8 p-gutter-md rounded-md bg-surface neu-raised flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
          <div className="flex items-center gap-gutter-xs">
            <span className="material-symbols-outlined text-primary text-title-lg" aria-hidden="true">
              location_on
            </span>
            <h2 className="font-title text-title-md text-on-surface">
              Mapa de excedentes · Lima Centro-Sur
            </h2>
          </div>
          <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
            {items.length} puntos activos
          </span>
        </div>

        <div className="relative rounded overflow-hidden neu-inset bg-surface-variant">
          <svg
            viewBox="0 0 800 420"
            className="w-full h-[300px] md:h-[380px] select-none"
            role="img"
            aria-label="Mapa interactivo de distritos de Lima Metropolitana"
          >
            {/* Subtle urban grid */}
            <defs>
              <pattern id="lima-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path
                  d="M 40 0 L 0 0 0 40"
                  fill="none"
                  stroke="#C8C6C5"
                  strokeWidth="0.7"
                  strokeOpacity="0.6"
                />
              </pattern>
            </defs>
            <rect width="800" height="420" fill="#E7E5E4" />
            <rect width="800" height="420" fill="url(#lima-grid)" />

            {/* Costa Verde coastline */}
            <path
              d="M 0 180 Q 130 245 210 310 T 430 420 L 0 420 Z"
              fill="#A2F0EF"
              fillOpacity="0.32"
            />
            <path
              d="M 0 180 Q 130 245 210 310 T 430 420"
              fill="none"
              stroke="#096969"
              strokeWidth="2"
              strokeOpacity="0.4"
            />

            {/* Main Lima avenues (Vía Expresa / Angamos / Arequipa) */}
            <line x1="310" y1="0" x2="365" y2="420" stroke="#ACABAA" strokeWidth="3" strokeDasharray="6 4" />
            <line x1="250" y1="0" x2="305" y2="420" stroke="#C8C6C5" strokeWidth="2" />
            <line x1="120" y1="210" x2="760" y2="195" stroke="#ACABAA" strokeWidth="2.5" />
            <line x1="140" y1="125" x2="740" y2="115" stroke="#C8C6C5" strokeWidth="2" />

            {/* District Labels */}
            {DISTRICT_LABELS.map((d) => {
              const pos = projectToSvg(d.lat, d.lng);
              return (
                <text
                  key={d.name}
                  x={pos.x}
                  y={pos.y - 24}
                  textAnchor="middle"
                  fill="#474746"
                  fontSize="12"
                  fontWeight="600"
                  fontFamily="Instrument Sans, sans-serif"
                  opacity="0.78"
                >
                  {d.name}
                </text>
              );
            })}

            {/* Business Markers */}
            {items.map((item) => {
              const { x, y } = projectToSvg(item.lat, item.lng);
              const isSelected = selectedItem?.id === item.id;
              return (
                <g
                  key={item.id}
                  transform={`translate(${x}, ${y})`}
                  onClick={() => setSelectedId(item.id)}
                  className="cursor-pointer"
                  role="button"
                  tabIndex={0}
                  aria-label={`${item.businessName}: ${item.title}`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedId(item.id);
                    }
                  }}
                >
                  {isSelected && (
                    <circle r="22" fill="#006666" fillOpacity="0.18" stroke="#006666" strokeWidth="1.5" />
                  )}
                  <circle
                    r={isSelected ? 15 : 12}
                    fill={isSelected ? '#006666' : '#FFFFFF'}
                    stroke="#006666"
                    strokeWidth="2.5"
                  />
                  <text
                    y="4"
                    textAnchor="middle"
                    fill={isSelected ? '#FFFFFF' : '#006666'}
                    fontSize="10"
                    fontWeight="700"
                    fontFamily="Red Hat Mono, monospace"
                  >
                    {item.mode === 'DONACION' ? 'S/0' : `${Math.round(item.recuperativePrice)}`}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <p className="font-body text-label-sm text-on-surface-variant">
          Toca un pin en el mapa para ver el horario de recogida y reservar directamente en tienda.
        </p>
      </div>

      {/* Selected Pin Card */}
      <div className="lg:col-span-4 flex flex-col">
        {selectedItem ? (
          <article className="h-full p-gutter-md rounded-md bg-surface neu-raised flex flex-col justify-between gap-gutter-md">
            <div className="flex flex-col gap-gutter-md">
              <div className="relative rounded overflow-hidden">
                <ResilientImage
                  src={selectedItem.imageUrl}
                  alt={selectedItem.imageAlt}
                  className="w-full h-44 object-cover"
                />
                <span className="absolute top-3 left-3 h-7 inline-flex items-center px-gutter-sm rounded-full bg-surface text-primary border border-outline-variant font-code text-code-md neu-raised-sm tabular-nums">
                  -{selectedItem.discountPercent}%
                </span>
                <span className="absolute top-3 right-3 h-7 inline-flex items-center px-gutter-sm rounded-full bg-success text-on-success font-label text-label-sm">
                  {selectedItem.availableQty} disp.
                </span>
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <h3 className="font-title text-title-lg text-on-surface">{selectedItem.title}</h3>
                <p className="font-body text-body-md text-on-surface-variant">
                  {selectedItem.businessName} · {selectedItem.district} ({selectedItem.distanceKm} km)
                </p>
                <p className="font-body text-label-sm text-on-surface-variant">
                  Dirección: {selectedItem.address}
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-gutter-md">
              <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
                <div className="flex items-baseline gap-gutter-sm">
                  <span className="font-title text-title-lg text-primary tabular-nums">
                    S/ {selectedItem.recuperativePrice.toFixed(2)}
                  </span>
                  <span className="font-body text-body-md text-on-surface-variant line-through tabular-nums">
                    S/ {selectedItem.originalPrice.toFixed(2)}
                  </span>
                </div>
                <span className="font-code text-code-md text-on-surface-variant tabular-nums">
                  {selectedItem.pickupWindow}
                </span>
              </div>

              <button
                type="button"
                onClick={() => onSelectReserve(selectedItem)}
                disabled={selectedItem.availableQty <= 0}
                className="w-full min-h-[44px] px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-50"
              >
                {selectedItem.availableQty > 0 ? 'Reservar ahora' : 'Agotado'}
              </button>
            </div>
          </article>
        ) : (
          <div className="h-full p-gutter-xl rounded-md bg-surface neu-inset flex flex-col items-center justify-center text-center gap-gutter-sm">
            <span className="material-symbols-outlined text-headline-lg text-on-surface-variant" aria-hidden="true">
              location_off
            </span>
            <p className="font-body text-body-md text-on-surface-variant">
              No hay puntos disponibles con los filtros actuales.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
