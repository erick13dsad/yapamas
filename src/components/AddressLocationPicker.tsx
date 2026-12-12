import React, { useEffect, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';
import {
  dispatchGmpQuotaExceeded,
  geocodeLimaAddressViaServer,
  GMP_ATTRIBUTION_IDS,
  GMP_MAP_ID,
  isGoogleMapsQuotaError,
} from '../services/googleMapsClient';
import { GoogleMapsWrapper } from './GoogleMapsWrapper';

export interface LocationValue {
  direccion: string;
  lat: number;
  lng: number;
  ubicacionConfirmada: boolean;
}

interface AddressLocationPickerProps {
  label?: string;
  district: string;
  value: LocationValue;
  onChange: (next: LocationValue) => void;
  placeholder?: string;
  required?: boolean;
  helperText?: string;
  pinTitle?: string;
  approximateNotice?: string;
}

function clampLimaLat(lat: number): number {
  return Number(Math.max(-12.95, Math.min(-11.05, lat)).toFixed(6));
}

function clampLimaLng(lng: number): number {
  return Number(Math.max(-77.95, Math.min(-76.05, lng)).toFixed(6));
}

function MapCameraSync({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    map.panTo({ lat, lng });
  }, [map, lat, lng]);
  return null;
}

function InteractiveGoogleLocationPicker({
  label,
  district,
  value,
  onChange,
  placeholder,
  required,
  helperText,
  pinTitle,
  approximateNotice,
}: AddressLocationPickerProps) {
  const placesLib = useMapsLibrary('places');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [resolvingPlace, setResolvingPlace] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const { suggestions, isLoading, error, retry, resetSession } = useAutocompleteSuggestions(
    value.direccion,
    dropdownOpen
  );

  const handleSelectSuggestion = async (
    suggestion: google.maps.places.AutocompleteSuggestion
  ) => {
    if (!placesLib || !suggestion.placePrediction) return;
    setResolvingPlace(true);
    setStatusMessage(null);
    setDropdownOpen(false);
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['location', 'formattedAddress', 'displayName'],
      });
      const loc = place.location;
      const formatted =
        place.formattedAddress ||
        place.displayName ||
        suggestion.placePrediction.text.text ||
        value.direccion;
      if (loc) {
        const nextLat = clampLimaLat(loc.lat());
        const nextLng = clampLimaLng(loc.lng());
        onChange({
          direccion: formatted.slice(0, 220),
          lat: nextLat,
          lng: nextLng,
          ubicacionConfirmada: true,
        });
        setStatusMessage('Dirección verificada con Google Places. Puedes arrastrar el pin para mayor precisión.');
      } else {
        onChange({
          ...value,
          direccion: formatted.slice(0, 220),
        });
      }
      resetSession();
    } catch (err) {
      if (isGoogleMapsQuotaError(err)) {
        dispatchGmpQuotaExceeded();
      }
      setStatusMessage('No pudimos cargar los detalles del lugar; arrastra el pin directamente en el mapa.');
    } finally {
      setResolvingPlace(false);
    }
  };

  const handleServerGeocodeLookup = async () => {
    setGeocoding(true);
    setStatusMessage(null);
    setDropdownOpen(false);
    try {
      const res = await geocodeLimaAddressViaServer(value.direccion, district);
      onChange({
        direccion: value.direccion || res.formattedAddress,
        lat: clampLimaLat(res.lat),
        lng: clampLimaLng(res.lng),
        ubicacionConfirmada: false,
      });
      setStatusMessage(
        res.source === 'district_fallback'
          ? 'Se ubicó aproximadamente en el distrito. Arrastra el pin para confirmar la ubicación exacta.'
          : 'Dirección geocodificada. Arrastra el pin o pulsa "Confirmar ubicación" para fijarla.'
      );
    } finally {
      setGeocoding(false);
    }
  };

  const handlePinMoved = (lat: number, lng: number) => {
    onChange({
      ...value,
      lat: clampLimaLat(lat),
      lng: clampLimaLng(lng),
      ubicacionConfirmada: true,
    });
    setStatusMessage('Ubicación exacta confirmada con el pin en el mapa.');
  };

  return (
    <div className="flex flex-col gap-gutter-sm">
      {/* Address Autocomplete Field */}
      <div className="relative flex flex-col gap-gutter-xs">
        <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
          <span className="font-label text-label-lg text-on-surface">
            {label || 'Dirección exacta (con autocompletado)'}
          </span>
          <span
            className={`h-6 inline-flex items-center gap-gutter-xs px-gutter-sm rounded-full font-label text-label-sm ${
              value.ubicacionConfirmada
                ? 'bg-success text-on-success'
                : 'bg-warning text-on-warning'
            }`}
          >
            <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
              {value.ubicacionConfirmada ? 'verified' : 'location_searching'}
            </span>
            <span>
              {value.ubicacionConfirmada ? 'Ubicación confirmada' : 'Ubicación aproximada'}
            </span>
          </span>
        </div>

        <div className="flex gap-gutter-xs">
          <input
            type="text"
            value={value.direccion}
            onChange={(e) => {
              setDropdownOpen(true);
              onChange({
                ...value,
                direccion: e.target.value,
              });
            }}
            onFocus={() => setDropdownOpen(true)}
            placeholder={placeholder || 'Ej. Jr. Dante 420, Surquillo'}
            maxLength={220}
            required={required}
            autoComplete="off"
            className="flex-1 min-w-0 min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
          />
          <button
            type="button"
            disabled={geocoding || resolvingPlace}
            onClick={() => void handleServerGeocodeLookup()}
            title="Ubicar dirección en el mapa"
            className="min-h-[44px] px-gutter-sm rounded bg-surface text-primary font-label text-label-sm neu-raised-sm hover:brightness-95 shrink-0 inline-flex items-center gap-gutter-xs disabled:opacity-60"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              my_location
            </span>
            <span className="hidden sm:inline">{geocoding ? 'Ubicando...' : 'Ubicar'}</span>
          </button>
        </div>

        {/* Places API (New) Suggestions Dropdown */}
        {dropdownOpen && (suggestions.length > 0 || isLoading || error) && (
          <div className="z-30 rounded bg-surface neu-raised border border-outline-variant overflow-hidden">
            {isLoading && (
              <p className="px-gutter-md py-gutter-sm font-body text-label-sm text-on-surface-variant">
                Buscando direcciones en Lima...
              </p>
            )}
            {error && !isLoading && (
              <div className="px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm">
                <span className="font-body text-label-sm text-on-surface-variant">
                  Autocompletado no disponible ahora. Puedes usar &ldquo;Ubicar&rdquo; o mover el pin.
                </span>
                <button
                  type="button"
                  onClick={retry}
                  className="font-label text-label-sm text-primary underline shrink-0"
                >
                  Reintentar
                </button>
              </div>
            )}
            {suggestions.length > 0 && (
              <ul className="divide-y divide-outline-variant/40 max-h-52 overflow-y-auto">
                {suggestions.map((suggestion) => {
                  const pred = suggestion.placePrediction;
                  if (!pred) return null;
                  return (
                    <li key={pred.placeId || pred.text.text}>
                      <button
                        type="button"
                        onClick={() => void handleSelectSuggestion(suggestion)}
                        className="w-full text-left px-gutter-md py-gutter-sm hover:bg-surface-variant/60 flex items-start gap-gutter-xs"
                      >
                        <span
                          className="material-symbols-outlined text-primary text-title-md shrink-0 mt-0.5"
                          aria-hidden="true"
                        >
                          location_on
                        </span>
                        <span className="font-body text-body-md text-on-surface">
                          {pred.text.text}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Draggable Google Maps Pin Picker */}
      <div className="flex flex-col gap-gutter-xs">
        <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
          <span className="font-body text-label-sm text-on-surface-variant">
            {helperText || 'Arrastra el pin o haz clic en el mapa para confirmar la ubicación exacta.'}
          </span>
          <span className="font-code text-label-sm text-primary tabular-nums">
            {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
          </span>
        </div>

        <div className="h-64 w-full rounded overflow-hidden border border-outline-variant bg-surface-variant">
          <GoogleMap
            mapId={GMP_MAP_ID}
            internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
            defaultCenter={{ lat: value.lat, lng: value.lng }}
            defaultZoom={15}
            gestureHandling="greedy"
            streetViewControl={false}
            mapTypeControl={false}
            onClick={(ev) => {
              const latLng = ev.detail.latLng;
              if (latLng) {
                handlePinMoved(latLng.lat, latLng.lng);
              }
            }}
          >
            <MapCameraSync lat={value.lat} lng={value.lng} />
            <AdvancedMarker
              position={{ lat: value.lat, lng: value.lng }}
              draggable={true}
              title={pinTitle || 'Arrastra este pin a tu dirección exacta'}
              onDragEnd={(ev) => {
                const nextLat = ev.latLng?.lat();
                const nextLng = ev.latLng?.lng();
                if (typeof nextLat === 'number' && typeof nextLng === 'number') {
                  handlePinMoved(nextLat, nextLng);
                }
              }}
            >
              <Pin
                background={value.ubicacionConfirmada ? '#006666' : '#B45309'}
                borderColor="#FFFFFF"
                glyphColor="#FFFFFF"
                scale={1.2}
              />
            </AdvancedMarker>
          </GoogleMap>
        </div>

        {!value.ubicacionConfirmada && (
          <div className="flex items-center justify-between gap-gutter-sm flex-wrap p-gutter-sm rounded bg-surface neu-raised-sm">
            <span className="font-body text-label-sm text-on-surface-variant">
              {approximateNotice ||
                'Ubicación aproximada. Arrastra el pin o confirma que el punto es correcto.'}
            </span>
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...value,
                  ubicacionConfirmada: true,
                })
              }
              className="min-h-[34px] px-gutter-sm rounded bg-primary text-on-primary font-label text-label-sm neu-primary shrink-0"
            >
              Confirmar este pin
            </button>
          </div>
        )}

        {statusMessage && (
          <p className="font-body text-label-sm text-primary">{statusMessage}</p>
        )}
      </div>
    </div>
  );
}

function ManualLocationFallback({
  label,
  district,
  value,
  onChange,
  placeholder,
  required,
}: AddressLocationPickerProps) {
  const [geocoding, setGeocoding] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const handleGeocode = async () => {
    setGeocoding(true);
    setNote(null);
    try {
      const res = await geocodeLimaAddressViaServer(value.direccion, district);
      onChange({
        direccion: value.direccion || res.formattedAddress,
        lat: clampLimaLat(res.lat),
        lng: clampLimaLng(res.lng),
        ubicacionConfirmada: false,
      });
      setNote('Coordenadas aproximadas actualizadas según el distrito y dirección.');
    } finally {
      setGeocoding(false);
    }
  };

  return (
    <div className="flex flex-col gap-gutter-sm">
      <label className="flex flex-col gap-gutter-xs">
        <span className="font-label text-label-lg text-on-surface">
          {label || 'Dirección exacta'}
        </span>
        <div className="flex gap-gutter-xs">
          <input
            type="text"
            value={value.direccion}
            onChange={(e) => onChange({ ...value, direccion: e.target.value })}
            placeholder={placeholder || 'Ej. Jr. Dante 420, Surquillo'}
            maxLength={220}
            required={required}
            className="flex-1 min-w-0 min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
          />
          <button
            type="button"
            disabled={geocoding}
            onClick={() => void handleGeocode()}
            className="min-h-[44px] px-gutter-sm rounded bg-surface text-primary font-label text-label-sm neu-raised-sm shrink-0"
          >
            {geocoding ? '...' : 'Ubicar'}
          </button>
        </div>
      </label>

      <div className="p-gutter-sm rounded bg-surface neu-raised-sm flex flex-col gap-gutter-xs">
        <p className="font-body text-label-sm text-on-surface-variant">
          El mapa interactivo de Google Maps no está disponible en este momento. Puedes ingresar o
          confirmar tus coordenadas de Lima manualmente:
        </p>
        <div className="grid grid-cols-2 gap-gutter-sm">
          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface">Latitud</span>
            <input
              type="number"
              step="0.0001"
              min={-13}
              max={-11}
              value={value.lat}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) {
                  onChange({ ...value, lat: clampLimaLat(n), ubicacionConfirmada: true });
                }
              }}
              className="min-h-[40px] px-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-label-sm"
            />
          </label>
          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface">Longitud</span>
            <input
              type="number"
              step="0.0001"
              min={-78}
              max={-76}
              value={value.lng}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) {
                  onChange({ ...value, lng: clampLimaLng(n), ubicacionConfirmada: true });
                }
              }}
              className="min-h-[40px] px-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-label-sm"
            />
          </label>
        </div>
        {!value.ubicacionConfirmada && (
          <button
            type="button"
            onClick={() => onChange({ ...value, ubicacionConfirmada: true })}
            className="self-start min-h-[34px] px-gutter-sm rounded bg-primary text-on-primary font-label text-label-sm neu-primary"
          >
            Confirmar coordenadas
          </button>
        )}
        {note && <p className="font-body text-label-sm text-primary">{note}</p>}
      </div>
    </div>
  );
}

export function AddressLocationPicker(props: AddressLocationPickerProps) {
  return (
    <GoogleMapsWrapper fallback={<ManualLocationFallback {...props} />}>
      <InteractiveGoogleLocationPicker {...props} />
    </GoogleMapsWrapper>
  );
}
