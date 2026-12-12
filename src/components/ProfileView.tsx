import React, { useState } from 'react';
import { LIMA_DISTRICTS } from '../data/mockData';
import { geocodeLimaAddressViaServer } from '../services/googleMapsClient';
import {
  lookupMidisOllaOnServer,
  requestEmpresaRoleOnServer,
  requestOrganizacionRoleOnServer,
} from '../services/roleApiClient';
import { searchMidisOllasByDistrict } from '../services/yapamasFirestore';
import type { MidisLookupResult, MidisOllaRecord, UserProfile } from '../types/yapamas';
import { normalizeMidisText } from '../utils/midisSanitizer';
import { AddressLocationPicker } from './AddressLocationPicker';

interface ProfileViewProps {
  user: UserProfile;
  isAdmin: boolean;
  onSaveBasicProfile: (input: { nombre: string; distrito: string; fotoUrl: string }) => Promise<void>;
  onRoleGranted: (newRole: 'empresa' | 'organizacion') => Promise<void>;
}

const BUSINESS_TYPES = [
  'Panadería',
  'Restaurante',
  'Bodega / Minimarket',
  'Frutería / Mercado',
  'Cafetería / Pastelería',
  'Supermercado / Mayorista',
];

function findDistrictCoords(name: string): { lat: number; lng: number } {
  const norm = normalizeMidisText(name);
  const match = LIMA_DISTRICTS.find((d) => normalizeMidisText(d.name) === norm);
  return match ? { lat: match.lat, lng: match.lng } : { lat: -12.1118, lng: -77.0125 };
}

export function ProfileView({
  user,
  isAdmin,
  onSaveBasicProfile,
  onRoleGranted,
}: ProfileViewProps) {
  // Basic editable citizen profile state (cannot touch roles or estado)
  const [nombre, setNombre] = useState(user.nombre);
  const [distrito, setDistrito] = useState(user.distrito);
  const [fotoUrl, setFotoUrl] = useState(user.fotoUrl || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  // "Quiero participar como" selector state
  const hasEmpresa = user.roles.includes('empresa');
  const hasOrganizacion = user.roles.includes('organizacion');
  const hasExtraRole = hasEmpresa || hasOrganizacion;

  const [enrollTab, setEnrollTab] = useState<'none' | 'empresa' | 'olla'>('none');
  const [enrollBusy, setEnrollBusy] = useState(false);
  const [enrollMsg, setEnrollMsg] = useState<string | null>(null);
  const [enrollErr, setEnrollErr] = useState<string | null>(null);

  // Empresa form state
  const initialCoords = findDistrictCoords(user.distrito);
  const [bizNombre, setBizNombre] = useState('');
  const [bizRubro, setBizRubro] = useState(BUSINESS_TYPES[0]);
  const [bizDistrito, setBizDistrito] = useState(user.distrito || 'Surquillo');
  const [bizDireccion, setBizDireccion] = useState('');
  const [bizLat, setBizLat] = useState(initialCoords.lat);
  const [bizLng, setBizLng] = useState(initialCoords.lng);
  const [bizLocationConfirmed, setBizLocationConfirmed] = useState(false);
  const [bizDeclaration, setBizDeclaration] = useState(false);

  // Olla común form state
  const [ollaCode, setOllaCode] = useState('');
  const [ollaSearchName, setOllaSearchName] = useState('');
  const [ollaDistrictFilter, setOllaDistrictFilter] = useState(user.distrito || 'Surquillo');
  const [searchingOlla, setSearchingOlla] = useState(false);
  const [geocodingOlla, setGeocodingOlla] = useState(false);
  const [lookupResult, setLookupResult] = useState<MidisLookupResult | null>(null);
  const [districtMatches, setDistrictMatches] = useState<MidisOllaRecord[]>([]);
  const [ollaDireccion, setOllaDireccion] = useState('');
  const [ollaLat, setOllaLat] = useState(initialCoords.lat);
  const [ollaLng, setOllaLng] = useState(initialCoords.lng);
  const [ollaLocationConfirmed, setOllaLocationConfirmed] = useState(false);
  const [repConfirmed, setRepConfirmed] = useState(false);

  const handleSaveBasic = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    setProfileErr(null);
    setSavingProfile(true);
    try {
      await onSaveBasicProfile({
        nombre: nombre.trim(),
        distrito,
        fotoUrl: fotoUrl.trim(),
      });
      setProfileMsg('Tus datos básicos se guardaron correctamente.');
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : 'No pudimos guardar tus datos.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDistrictChangeForBiz = (nextDistrict: string) => {
    setBizDistrito(nextDistrict);
    const coords = findDistrictCoords(nextDistrict);
    setBizLat(coords.lat);
    setBizLng(coords.lng);
    setBizLocationConfirmed(false);
  };

  const handleSubmitEmpresa = async (e: React.FormEvent) => {
    e.preventDefault();
    setEnrollMsg(null);
    setEnrollErr(null);

    if (!bizLocationConfirmed) {
      setEnrollErr(
        'Confirma la ubicación exacta de tu establecimiento seleccionando una dirección o arrastrando el pin en Google Maps.'
      );
      return;
    }

    if (!bizDeclaration) {
      setEnrollErr(
        'Debes aceptar la declaración de responsabilidad sobre las condiciones de conservación de los alimentos.'
      );
      return;
    }

    setEnrollBusy(true);
    try {
      await requestEmpresaRoleOnServer({
        nombre: bizNombre.trim(),
        rubro: bizRubro.trim(),
        distrito: bizDistrito,
        direccion: bizDireccion.trim(),
        lat: bizLat,
        lng: bizLng,
        declaracion_responsabilidad: true,
      });
      setEnrollMsg('¡Rol de empresa activado! Ya puedes publicar excedentes desde tu panel.');
      setEnrollTab('none');
      await onRoleGranted('empresa');
    } catch (err) {
      setEnrollErr(err instanceof Error ? err.message : 'No pudimos registrar tu empresa.');
    } finally {
      setEnrollBusy(false);
    }
  };

  const handleLookupOlla = async (overrideCode?: string) => {
    const codeToLookup = (overrideCode ?? ollaCode).trim();
    setEnrollErr(null);
    setEnrollMsg(null);
    setRepConfirmed(false);
    setDistrictMatches([]);

    if (!codeToLookup) {
      setLookupResult(null);
      setEnrollErr('Ingresa el código oficial de tu olla común (ej. X1501410001).');
      return;
    }

    setSearchingOlla(true);
    try {
      const res = await lookupMidisOllaOnServer(codeToLookup);
      setLookupResult(res);
      if (res.record) {
        setOllaCode(res.record.codigo_olla_comun);
        setOllaDireccion(res.record.direccion || `${res.record.distrito}, Lima, Perú`);

        if (
          typeof res.record.lat === 'number' &&
          typeof res.record.lng === 'number' &&
          !res.record.ubicacion_aproximada
        ) {
          setOllaLat(res.record.lat);
          setOllaLng(res.record.lng);
          setOllaLocationConfirmed(true);
        } else {
          // Padrón lacks exact coordinates -> geocode "dirección + distrito + Lima, Perú" server-side
          const fallback = findDistrictCoords(res.record.distrito);
          setOllaLat(res.record.lat ?? fallback.lat);
          setOllaLng(res.record.lng ?? fallback.lng);
          setOllaLocationConfirmed(false);
          setGeocodingOlla(true);
          try {
            const geo = await geocodeLimaAddressViaServer(
              res.record.direccion || res.record.nombre,
              res.record.distrito
            );
            setOllaLat(geo.lat);
            setOllaLng(geo.lng);
            setOllaLocationConfirmed(false);
          } finally {
            setGeocodingOlla(false);
          }
        }
      }
    } catch (err) {
      setLookupResult(null);
      setEnrollErr(err instanceof Error ? err.message : 'No pudimos consultar el padrón MIDIS.');
    } finally {
      setSearchingOlla(false);
    }
  };

  const handleSearchDistrictOllas = async () => {
    setEnrollErr(null);
    setLookupResult(null);
    setRepConfirmed(false);
    setSearchingOlla(true);
    try {
      const matches = await searchMidisOllasByDistrict(ollaDistrictFilter, ollaSearchName);
      setDistrictMatches(matches);
      if (matches.length === 0) {
        setEnrollErr(`No encontramos ollas activas en ${ollaDistrictFilter} con ese criterio.`);
      }
    } catch (err) {
      setDistrictMatches([]);
      setEnrollErr(err instanceof Error ? err.message : 'No pudimos buscar en el padrón MIDIS.');
    } finally {
      setSearchingOlla(false);
    }
  };

  const handleSubmitOlla = async (e: React.FormEvent) => {
    e.preventDefault();
    setEnrollMsg(null);
    setEnrollErr(null);

    if (!lookupResult || lookupResult.status !== 'available' || !lookupResult.record) {
      setEnrollErr('Primero valida un código MIDIS ACTIVO y disponible.');
      return;
    }
    if (!repConfirmed) {
      setEnrollErr('Debes confirmar la declaración de representante para vincular esta olla común.');
      return;
    }

    setEnrollBusy(true);
    try {
      await requestOrganizacionRoleOnServer({
        codigo_olla_comun: lookupResult.record.codigo_olla_comun,
        declaracion_representante: true,
        direccion: ollaDireccion.trim() || lookupResult.record.direccion,
        lat: ollaLat,
        lng: ollaLng,
        ubicacion_confirmada: ollaLocationConfirmed,
      });
      setEnrollMsg('¡Olla común vinculada! Ya tienes acceso al panel de donaciones.');
      setEnrollTab('none');
      await onRoleGranted('organizacion');
    } catch (err) {
      setEnrollErr(err instanceof Error ? err.message : 'No pudimos vincular esta olla común.');
    } finally {
      setEnrollBusy(false);
    }
  };

  return (
    <main className="flex-1 max-w-5xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-lg md:gap-gutter-xl">
      {/* Header */}
      <section className="flex flex-col gap-gutter-xs">
        <h1 className="font-display text-display-lg-mobile md:text-headline-lg text-on-surface">
          Mi perfil
        </h1>
        <p className="font-body text-body-md md:text-body-lg text-on-surface-variant">
          Administra tus datos básicos y los roles concedidos a tu cuenta en Lima Metropolitana.
        </p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Left (5 cols): Basic Profile Form + Granted Roles */}
        <section className="lg:col-span-5 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
          <header className="flex items-center gap-gutter-md pb-gutter-sm border-b border-outline-variant">
            {fotoUrl ? (
              <img
                src={fotoUrl}
                alt={user.nombre}
                className="w-14 h-14 rounded-full object-cover neu-raised-sm shrink-0"
              />
            ) : (
              <div className="w-14 h-14 rounded-full bg-primary text-on-primary flex items-center justify-center neu-primary shrink-0">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                  person
                </span>
              </div>
            )}
            <div className="min-w-0 flex flex-col gap-gutter-xs">
              <h2 className="font-title text-title-md text-on-surface truncate">{user.nombre}</h2>
              <p className="font-body text-label-sm text-on-surface-variant truncate">{user.email}</p>
            </div>
          </header>

          {/* Granted Roles Summary (read-only from server/Firestore) */}
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">
              ROLES CONCEDIDOS EN TU CUENTA
            </span>
            <div className="flex flex-wrap gap-gutter-xs">
              {user.roles.map((r) => (
                <span
                  key={r}
                  className="h-7 inline-flex items-center gap-gutter-xs px-gutter-sm rounded-full bg-surface text-primary border border-outline-variant font-label text-label-sm neu-raised-sm capitalize"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    {r === 'empresa'
                      ? 'storefront'
                      : r === 'organizacion'
                      ? 'volunteer_activism'
                      : 'person'}
                  </span>
                  <span>{r === 'organizacion' ? 'Olla común' : r}</span>
                </span>
              ))}
              {isAdmin && (
                <span className="h-7 inline-flex items-center gap-gutter-xs px-gutter-sm rounded-full bg-primary text-on-primary font-label text-label-sm">
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    admin_panel_settings
                  </span>
                  <span>Admin</span>
                </span>
              )}
            </div>
          </div>

          <form onSubmit={(e) => void handleSaveBasic(e)} className="flex flex-col gap-gutter-md pt-gutter-xs">
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-lg text-on-surface">Nombre completo</span>
              <input
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                maxLength={120}
                required
                className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-lg text-on-surface">Distrito habitual</span>
              <select
                value={distrito}
                onChange={(e) => setDistrito(e.target.value)}
                className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
              >
                {LIMA_DISTRICTS.map((d) => (
                  <option key={d.ubigeo} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-lg text-on-surface">URL de foto (opcional)</span>
              <input
                type="url"
                value={fotoUrl}
                onChange={(e) => setFotoUrl(e.target.value)}
                placeholder="https://..."
                maxLength={500}
                className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
              />
            </label>

            {profileMsg && (
              <p className="font-label text-label-sm text-primary p-gutter-sm rounded bg-surface neu-inset">
                {profileMsg}
              </p>
            )}
            {profileErr && (
              <p className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset">
                {profileErr}
              </p>
            )}

            <button
              type="submit"
              disabled={savingProfile}
              className="w-full min-h-[44px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
            >
              {savingProfile ? 'Guardando...' : 'Guardar datos básicos'}
            </button>
          </form>
        </section>

        {/* Right (7 cols): "Quiero participar como" */}
        <section className="lg:col-span-7 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
          <header className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-title-lg text-on-surface">
              Quiero participar como
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Además de tu cuenta de ciudadano, puedes solicitar como máximo un rol adicional:
              publicar excedentes como <strong>Empresa</strong> o recibir donaciones como{' '}
              <strong>Olla común</strong> del padrón MIDIS.
            </p>
          </header>

          {enrollMsg && (
            <p className="font-label text-label-sm text-primary p-gutter-sm rounded bg-surface neu-inset">
              {enrollMsg}
            </p>
          )}
          {enrollErr && (
            <p className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset">
              {enrollErr}
            </p>
          )}

          {hasExtraRole ? (
            <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
                <span className="font-title text-title-md text-on-surface">
                  {hasEmpresa
                    ? `Empresa activa: ${user.comercioNombre || 'Mi Establecimiento'}`
                    : `Olla común activa: ${user.ollaNombre || 'Organización'}`}
                </span>
                <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-success text-on-success font-label text-label-sm">
                  Rol concedido
                </span>
              </div>
              <p className="font-body text-body-md text-on-surface-variant">
                {hasEmpresa
                  ? `${user.comercioRuc || 'Alimentos'} · ${user.comercioDireccion || user.distrito}. Puedes cambiar entre tu vista Ciudadano y tu panel Empresa desde el menú superior.`
                  : `Código MIDIS ${user.ollaCodigo || ''} · ${user.ollaBeneficiarios || 0} beneficiarios en padrón. Puedes cambiar entre Ciudadano y Olla común desde el menú superior.`}
              </p>
            </div>
          ) : (
            <>
              {/* Two role request buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
                <button
                  type="button"
                  onClick={() => {
                    setEnrollTab('empresa');
                    setEnrollErr(null);
                    setEnrollMsg(null);
                  }}
                  aria-pressed={enrollTab === 'empresa'}
                  className={`p-gutter-md rounded-md text-left flex flex-col gap-gutter-xs transition-all ${
                    enrollTab === 'empresa'
                      ? 'bg-primary text-on-primary neu-primary'
                      : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                  }`}
                >
                  <div className="flex items-center gap-gutter-sm">
                    <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                      storefront
                    </span>
                    <span className="font-title text-title-md">Empresa</span>
                  </div>
                  <p
                    className={`font-body text-label-sm ${
                      enrollTab === 'empresa' ? 'text-on-primary/90' : 'text-on-surface-variant'
                    }`}
                  >
                    Panaderías, restaurantes, bodegas o mercados que publican excedentes.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setEnrollTab('olla');
                    setEnrollErr(null);
                    setEnrollMsg(null);
                  }}
                  aria-pressed={enrollTab === 'olla'}
                  className={`p-gutter-md rounded-md text-left flex flex-col gap-gutter-xs transition-all ${
                    enrollTab === 'olla'
                      ? 'bg-primary text-on-primary neu-primary'
                      : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                  }`}
                >
                  <div className="flex items-center gap-gutter-sm">
                    <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                      volunteer_activism
                    </span>
                    <span className="font-title text-title-md">Olla común</span>
                  </div>
                  <p
                    className={`font-body text-label-sm ${
                      enrollTab === 'olla' ? 'text-on-primary/90' : 'text-on-surface-variant'
                    }`}
                  >
                    Representantes verificados del padrón MIDIS para reservar donaciones.
                  </p>
                </button>
              </div>

              {/* EMPRESA ENROLLMENT FORM */}
              {enrollTab === 'empresa' && (
                <form
                  onSubmit={(e) => void handleSubmitEmpresa(e)}
                  className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-md"
                >
                  <h3 className="font-title text-title-md text-on-surface">
                    Registro de establecimiento (Empresa)
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-lg text-on-surface">
                        Nombre del establecimiento
                      </span>
                      <input
                        type="text"
                        value={bizNombre}
                        onChange={(e) => setBizNombre(e.target.value)}
                        placeholder="Ej. Panadería El Trigal"
                        maxLength={120}
                        required
                        className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                      />
                    </label>

                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-lg text-on-surface">Tipo de comercio</span>
                      <select
                        value={bizRubro}
                        onChange={(e) => setBizRubro(e.target.value)}
                        className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                      >
                        {BUSINESS_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-lg text-on-surface">Distrito</span>
                    <select
                      value={bizDistrito}
                      onChange={(e) => handleDistrictChangeForBiz(e.target.value)}
                      className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                    >
                      {LIMA_DISTRICTS.map((d) => (
                        <option key={d.ubigeo} value={d.name}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  {/* Google Places Autocomplete + Draggable Pin Picker */}
                  <AddressLocationPicker
                    label="Dirección exacta del establecimiento"
                    district={bizDistrito}
                    placeholder="Busca tu dirección en Google Places (ej. Jr. Dante 420, Surquillo)"
                    required={true}
                    pinTitle="Arrastra el pin a la ubicación exacta de tu establecimiento"
                    helperText="Selecciona una sugerencia de Places o arrastra el pin para confirmar tu ubicación exacta."
                    approximateNotice="Mueve el pin o pulsa 'Confirmar este pin' para guardar ubicacion_confirmada=true."
                    value={{
                      direccion: bizDireccion,
                      lat: bizLat,
                      lng: bizLng,
                      ubicacionConfirmada: bizLocationConfirmed,
                    }}
                    onChange={(next) => {
                      setBizDireccion(next.direccion);
                      setBizLat(next.lat);
                      setBizLng(next.lng);
                      setBizLocationConfirmed(next.ubicacionConfirmada);
                    }}
                  />

                  {/* Responsibility Declaration */}
                  <label className="flex items-start gap-gutter-sm p-gutter-sm rounded bg-surface neu-raised-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bizDeclaration}
                      onChange={(e) => setBizDeclaration(e.target.checked)}
                      className="mt-1 rounded border-outline text-primary focus:ring-primary"
                    />
                    <span className="font-body text-body-md text-on-surface">
                      Declaro bajo responsabilidad que el establecimiento mantiene condiciones
                      adecuadas de higiene, cadena de frío y conservación de los alimentos
                      excedentes ofrecidos en Yapamas.
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={enrollBusy || !bizDeclaration}
                    className="w-full min-h-[48px] px-gutter-lg rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
                  >
                    {enrollBusy ? 'Activando rol empresa...' : 'Registrar empresa y activar rol'}
                  </button>
                </form>
              )}

              {/* OLLA COMÚN ENROLLMENT FORM */}
              {enrollTab === 'olla' && (
                <form
                  onSubmit={(e) => void handleSubmitOlla(e)}
                  className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-md"
                >
                  <h3 className="font-title text-title-md text-on-surface">
                    Validación de Olla Común (Padrón MIDIS)
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-lg text-on-surface">
                        Código Olla Común (MIDIS)
                      </span>
                      <div className="flex gap-gutter-xs">
                        <input
                          type="text"
                          value={ollaCode}
                          onChange={(e) => {
                            setOllaCode(e.target.value);
                            setLookupResult(null);
                            setRepConfirmed(false);
                          }}
                          placeholder="Ej. X1501410001"
                          maxLength={40}
                          className="flex-1 min-w-0 min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-code text-code-md focus:ring-2 focus:ring-primary"
                        />
                        <button
                          type="button"
                          disabled={searchingOlla}
                          onClick={() => void handleLookupOlla()}
                          className="min-h-[44px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary shrink-0 disabled:opacity-60"
                        >
                          {searchingOlla ? '...' : 'Validar'}
                        </button>
                      </div>
                    </label>

                    <div className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-lg text-on-surface">
                        Buscar por distrito y nombre
                      </span>
                      <div className="flex gap-gutter-xs">
                        <select
                          value={ollaDistrictFilter}
                          onChange={(e) => setOllaDistrictFilter(e.target.value)}
                          className="w-28 min-h-[44px] px-gutter-xs rounded bg-surface text-on-surface border-0 neu-inset font-body text-label-sm"
                          aria-label="Distrito para búsqueda MIDIS"
                        >
                          {LIMA_DISTRICTS.map((d) => (
                            <option key={d.ubigeo} value={d.name}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={ollaSearchName}
                          onChange={(e) => setOllaSearchName(e.target.value)}
                          placeholder="Nombre"
                          className="flex-1 min-w-0 min-h-[44px] px-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md"
                        />
                        <button
                          type="button"
                          disabled={searchingOlla}
                          onClick={() => void handleSearchDistrictOllas()}
                          className="min-h-[44px] px-gutter-sm rounded bg-surface text-primary font-label text-label-sm neu-raised-sm shrink-0 disabled:opacity-60"
                        >
                          Buscar
                        </button>
                      </div>
                    </div>
                  </div>

                  {districtMatches.length > 0 && (
                    <div className="p-gutter-sm rounded bg-surface neu-raised-sm flex flex-col gap-gutter-xs max-h-44 overflow-y-auto">
                      {districtMatches.map((item) => {
                        const blocked = Boolean(item.reclamado_por_uid || item.revocada_por_admin);
                        return (
                          <button
                            key={item.codigo_olla_comun}
                            type="button"
                            onClick={() => void handleLookupOlla(item.codigo_olla_comun)}
                            className="w-full text-left p-gutter-xs rounded bg-surface neu-inset flex items-center justify-between gap-gutter-sm hover:text-primary"
                          >
                            <div className="min-w-0">
                              <p className="font-title text-label-lg text-on-surface truncate">
                                {item.nombre}
                              </p>
                              <p className="font-code text-label-sm text-on-surface-variant">
                                {item.codigo_olla_comun} · Ubigeo {item.ubigeo} ·{' '}
                                {item.beneficiarios_padron} benef.
                              </p>
                            </div>
                            <span
                              className={`h-6 px-gutter-xs rounded-full font-label text-label-sm inline-flex items-center shrink-0 ${
                                blocked
                                  ? 'bg-danger text-on-danger'
                                  : 'bg-success text-on-success'
                              }`}
                            >
                              {item.revocada_por_admin
                                ? 'Revocado'
                                : item.reclamado_por_uid
                                ? 'Reclamado'
                                : 'Disponible'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {lookupResult && (
                    <div className="p-gutter-md rounded bg-surface neu-raised-sm flex flex-col gap-gutter-sm">
                      <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
                        <span className="font-title text-title-md text-on-surface">
                          {lookupResult.record?.nombre || 'Resultado MIDIS'}
                        </span>
                        <span
                          className={`h-7 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm ${
                            lookupResult.status === 'available'
                              ? 'bg-success text-on-success'
                              : 'bg-danger text-on-danger'
                          }`}
                        >
                          {lookupResult.status === 'available'
                            ? 'ACTIVO · Disponible'
                            : lookupResult.status === 'already_claimed'
                            ? 'Código ya vinculado'
                            : lookupResult.status === 'revoked'
                            ? 'Código revocado'
                            : lookupResult.status === 'inactive'
                            ? 'INACTIVO'
                            : 'No encontrado'}
                        </span>
                      </div>

                      {lookupResult.record && (
                        <p className="font-body text-body-md text-on-surface-variant">
                          Código{' '}
                          <strong className="font-code text-primary">
                            {lookupResult.record.codigo_olla_comun}
                          </strong>{' '}
                          · Distrito <strong>{lookupResult.record.distrito}</strong> ·{' '}
                          <strong>{lookupResult.record.beneficiarios_padron} beneficiarios</strong>{' '}
                          · Ubigeo <span className="font-code">{lookupResult.record.ubigeo}</span>
                        </p>
                      )}

                      {lookupResult.status === 'available' ? (
                        <div className="flex flex-col gap-gutter-md pt-gutter-xs">
                          {geocodingOlla ? (
                            <p className="font-body text-label-sm text-primary">
                              Geocodificando dirección del padrón MIDIS en Lima, Perú...
                            </p>
                          ) : (
                            <AddressLocationPicker
                              label="Ubicación de la olla común (autocompletado y pin)"
                              district={lookupResult.record?.distrito || 'Lima'}
                              placeholder="Confirma o busca la dirección exacta de tu olla común"
                              pinTitle="Arrastra el pin a la ubicación exacta de la olla común"
                              helperText="Si el padrón no trae coordenadas exactas, calculamos una ubicación aproximada. Arrastra el pin para confirmarla ahora o podrás hacerlo luego desde tu panel."
                              approximateNotice="Ubicación aproximada obtenida del padrón. Si deseas, arrastra el pin para confirmarla ahora."
                              value={{
                                direccion: ollaDireccion,
                                lat: ollaLat,
                                lng: ollaLng,
                                ubicacionConfirmada: ollaLocationConfirmed,
                              }}
                              onChange={(next) => {
                                setOllaDireccion(next.direccion);
                                setOllaLat(next.lat);
                                setOllaLng(next.lng);
                                setOllaLocationConfirmed(next.ubicacionConfirmada);
                              }}
                            />
                          )}

                          <label className="flex items-start gap-gutter-sm pt-gutter-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={repConfirmed}
                              onChange={(e) => setRepConfirmed(e.target.checked)}
                              className="mt-1 rounded border-outline text-primary focus:ring-primary"
                            />
                            <span className="font-body text-body-md text-on-surface">
                              ¿Confirmas que eres representante de esta olla común? Esta declaración
                              quedará registrada.
                            </span>
                          </label>
                        </div>
                      ) : (
                        <p className="font-label text-label-sm text-danger">{lookupResult.message}</p>
                      )}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={
                      enrollBusy || lookupResult?.status !== 'available' || !repConfirmed
                    }
                    className="w-full min-h-[48px] px-gutter-lg rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
                  >
                    {enrollBusy ? 'Vinculando olla común...' : 'Confirmar y activar rol organización'}
                  </button>
                </form>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
