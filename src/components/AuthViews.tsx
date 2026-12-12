import type { User as FirebaseUser } from 'firebase/auth';
import React, { useState } from 'react';
import { LIMA_DISTRICTS } from '../data/mockData';
import {
  lookupMidisOllaByCode,
  searchMidisOllasByDistrict,
  type RegisterProfileInput,
} from '../services/yapamasFirestore';
import type { MidisLookupResult, MidisOllaRecord } from '../types/yapamas';
import { normalizeMidisText } from '../utils/midisSanitizer';

interface AuthViewsProps {
  firebaseUser: FirebaseUser | null;
  authError: string | null;
  pendingMessage?: string | null;
  onGoogleSignIn: () => Promise<void>;
  onCompleteRegistration: (input: RegisterProfileInput) => Promise<void>;
  onSignOut: () => Promise<void>;
  onBackToCatalog: () => void;
}

export function AuthViews({
  firebaseUser,
  authError,
  pendingMessage,
  onGoogleSignIn,
  onCompleteRegistration,
  onSignOut,
  onBackToCatalog,
}: AuthViewsProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // Registration state (post-Google sign-in onboarding)
  const [regRole, setRegRole] = useState<'ciudadano' | 'comercio' | 'olla'>('ciudadano');
  const [fullName, setFullName] = useState(firebaseUser?.displayName || '');
  const [district, setDistrict] = useState('Surquillo');

  // Comercio fields
  const [bizName, setBizName] = useState('');
  const [bizRubro, setBizRubro] = useState('');
  const [bizAddress, setBizAddress] = useState('');

  // Olla común fields (live Firestore MIDIS registry validation)
  const [ollaCodeInput, setOllaCodeInput] = useState('');
  const [ollaNameInput, setOllaNameInput] = useState('');
  const [searchingPadron, setSearchingPadron] = useState(false);
  const [lookupResult, setLookupResult] = useState<MidisLookupResult | null>(null);
  const [districtMatches, setDistrictMatches] = useState<MidisOllaRecord[]>([]);
  const [representativeConfirmed, setRepresentativeConfirmed] = useState(false);

  const handleGoogleClick = async () => {
    setLocalError(null);
    setSigningIn(true);
    try {
      await onGoogleSignIn();
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'No pudimos completar el inicio de sesión con Google.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const syncDistrictOption = (midisDistrict: string) => {
    const norm = normalizeMidisText(midisDistrict);
    const matchedOption = LIMA_DISTRICTS.find((d) => normalizeMidisText(d.name) === norm);
    if (matchedOption) {
      setDistrict(matchedOption.name);
    }
  };

  const handleSearchByCode = async (overrideCode?: string) => {
    const codeToCheck = (overrideCode ?? ollaCodeInput).trim();
    setLocalError(null);
    setRepresentativeConfirmed(false);
    setDistrictMatches([]);

    if (!codeToCheck) {
      setLookupResult(null);
      setLocalError('Ingresa tu código de olla común MIDIS (ej. X1501410001).');
      return;
    }

    setSearchingPadron(true);
    try {
      const result = await lookupMidisOllaByCode(codeToCheck);
      setLookupResult(result);
      if (result.record) {
        setOllaCodeInput(result.record.codigo_olla_comun);
        setOllaNameInput(result.record.nombre);
        syncDistrictOption(result.record.distrito);
      }
    } catch (err) {
      setLookupResult(null);
      setLocalError(
        err instanceof Error
          ? err.message
          : 'No pudimos consultar el padrón MIDIS en Firestore.'
      );
    } finally {
      setSearchingPadron(false);
    }
  };

  const handleSearchByDistrictName = async () => {
    setLocalError(null);
    setLookupResult(null);
    setRepresentativeConfirmed(false);
    setSearchingPadron(true);
    try {
      const matches = await searchMidisOllasByDistrict(district, ollaNameInput);
      setDistrictMatches(matches);
      if (matches.length === 0) {
        setLocalError(
          `No encontramos ollas activas en ${district} con ese nombre. Verifica el distrito o busca por código exacto.`
        );
      }
    } catch (err) {
      setDistrictMatches([]);
      setLocalError(
        err instanceof Error
          ? err.message
          : 'No pudimos buscar en el padrón MIDIS de este distrito.'
      );
    } finally {
      setSearchingPadron(false);
    }
  };

  const canSubmitOlla =
    lookupResult?.status === 'available' &&
    Boolean(lookupResult.record) &&
    representativeConfirmed;

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setLocalError(null);

    if (regRole === 'olla') {
      if (!lookupResult || lookupResult.status !== 'available' || !lookupResult.record) {
        setLocalError(
          lookupResult?.message ||
            'Debes validar un código ACTIVO y disponible en el padrón MIDIS antes de continuar.'
        );
        return;
      }
      if (!representativeConfirmed) {
        setLocalError('Debes confirmar la declaración de representante para continuar.');
        return;
      }
    }

    setSubmitting(true);
    try {
      await onCompleteRegistration({
        uid: firebaseUser.uid,
        nombre: fullName || firebaseUser.displayName || 'Usuario Yapamas',
        email: firebaseUser.email || 'usuario@yapamas.pe',
        rol: regRole === 'olla' ? 'organizacion' : regRole,
        distrito: district,
        comercioNombre: regRole === 'comercio' ? bizName : undefined,
        comercioRubro: regRole === 'comercio' ? bizRubro : undefined,
        comercioDireccion: regRole === 'comercio' ? bizAddress : undefined,
        ollaCodigo: regRole === 'olla' ? lookupResult?.record?.codigo_olla_comun : undefined,
        declaracionRepresentante: regRole === 'olla' ? representativeConfirmed : undefined,
      });
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'No pudimos guardar tu perfil en Firestore.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  // Screen 1: Sign-in with Google (Firebase Auth)
  if (!firebaseUser) {
    return (
      <main className="min-h-screen flex items-center justify-center px-gutter-md py-gutter-xl md:p-page-margin">
        <section className="w-full max-w-md p-gutter-lg md:p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col gap-gutter-md md:gap-gutter-lg">
          <header className="flex flex-col items-center text-center gap-gutter-sm">
            <div className="w-11 h-11 md:w-12 md:h-12 rounded bg-primary text-on-primary flex items-center justify-center neu-primary">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                eco
              </span>
            </div>
            <div className="flex flex-col gap-gutter-xs">
              <h1 className="font-display text-display-lg-mobile md:text-headline-lg text-on-surface">
                Inicia sesión en Yapamas
              </h1>
              <p className="font-body text-body-md text-on-surface-variant">
                Rescatamos alimentos y conectamos oportunidades en Lima Metropolitana.
              </p>
            </div>
          </header>

          {pendingMessage && (
            <div className="p-gutter-sm rounded bg-surface neu-inset border border-primary/40">
              <p className="font-label text-label-sm text-primary text-center">{pendingMessage}</p>
            </div>
          )}

          <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
            <p className="font-title text-title-md text-on-surface">
              Acceso seguro con tu cuenta Google
            </p>
            <p className="font-body text-body-md text-on-surface-variant">
              Al ingresar por primera vez podrás registrar tu perfil como Ciudadano, Comercio u Olla
              Común en Lima Metropolitana.
            </p>
          </div>

          {(authError || localError) && (
            <p className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset text-center">
              {localError || authError}
            </p>
          )}

          <button
            type="button"
            disabled={signingIn}
            onClick={() => void handleGoogleClick()}
            className="w-full min-h-[48px] px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg neu-primary inline-flex items-center justify-center gap-gutter-sm hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
          >
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              account_circle
            </span>
            <span>{signingIn ? 'Conectando con Google...' : 'Continuar con Google'}</span>
          </button>

          <footer className="flex flex-col items-center gap-gutter-xs text-center pt-gutter-xs">
            <button
              type="button"
              onClick={onBackToCatalog}
              className="font-label text-label-sm text-primary hover:underline"
            >
              Volver al catálogo público
            </button>
            <p className="font-body text-label-sm text-on-surface-variant">
              Recogida directa en el establecimiento (sin delivery) · ODS 2 y ODS 12
            </p>
          </footer>
        </section>
      </main>
    );
  }

  // Screen 2: Complete Profile & Role Selection (saved to Firestore)
  return (
    <main className="min-h-screen flex items-center justify-center px-gutter-md py-gutter-lg md:p-page-margin">
      <section className="w-full max-w-xl p-gutter-lg md:p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col gap-gutter-md md:gap-gutter-lg">
        <header className="flex flex-col items-center text-center gap-gutter-sm">
          <div className="w-11 h-11 md:w-12 md:h-12 rounded bg-primary text-on-primary flex items-center justify-center neu-primary">
            <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
              eco
            </span>
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <h1 className="font-display text-display-lg-mobile md:text-headline-lg text-on-surface">
              Completa tu cuenta en Yapamas
            </h1>
            <p className="font-body text-body-md text-on-surface-variant">
              Conectado como <strong>{firebaseUser.email}</strong>. Elige tu rol en Lima Metropolitana.
            </p>
          </div>
        </header>

        {/* Role Selector (never admin from frontend) */}
        <div className="flex flex-col gap-gutter-xs">
          <span className="font-label text-label-lg text-on-surface">Tipo de cuenta</span>
          <div className="grid grid-cols-3 gap-gutter-xs md:gap-gutter-sm" role="group" aria-label="Seleccionar rol">
            {(
              [
                { id: 'ciudadano', label: 'Ciudadano', icon: 'person' },
                { id: 'comercio', label: 'Comercio', icon: 'storefront' },
                { id: 'olla', label: 'Olla común', icon: 'volunteer_activism' },
              ] as const
            ).map((opt) => {
              const active = regRole === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setRegRole(opt.id);
                    setLocalError(null);
                  }}
                  aria-pressed={active}
                  className={`min-h-[44px] px-gutter-xs md:px-gutter-sm py-gutter-xs rounded font-label text-label-sm md:text-label-lg inline-flex items-center justify-center gap-gutter-xs ${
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

        <form onSubmit={(e) => void handleRegisterSubmit(e)} className="flex flex-col gap-gutter-md">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-lg text-on-surface">
                {regRole === 'olla' ? 'Nombre del representante' : 'Nombre completo'}
              </span>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={regRole === 'olla' ? 'Ej. Rosa Quispe' : 'Ej. Lucía Mendoza'}
                maxLength={120}
                required
                className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-lg text-on-surface">Distrito en Lima</span>
              <select
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
              >
                {LIMA_DISTRICTS.map((d) => (
                  <option key={d.ubigeo} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Comercio Extra Fields */}
          {regRole === 'comercio' && (
            <div className="flex flex-col gap-gutter-md p-gutter-md rounded bg-surface neu-inset">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-lg text-on-surface">Nombre del comercio</span>
                  <input
                    type="text"
                    value={bizName}
                    onChange={(e) => setBizName(e.target.value)}
                    placeholder="Ej. Panadería El Trigal"
                    maxLength={120}
                    required
                    className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                  />
                </label>
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-lg text-on-surface">Rubro o RUC</span>
                  <input
                    type="text"
                    value={bizRubro}
                    onChange={(e) => setBizRubro(e.target.value)}
                    placeholder="Panadería / Restaurante"
                    maxLength={80}
                    required
                    className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Dirección del establecimiento</span>
                <input
                  type="text"
                  value={bizAddress}
                  onChange={(e) => setBizAddress(e.target.value)}
                  placeholder="Ej. Jr. Dante 420, Surquillo"
                  maxLength={200}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                />
              </label>
            </div>
          )}

          {/* Olla Común Extra Fields (MIDIS Registry Verification) */}
          {regRole === 'olla' && (
            <div className="flex flex-col gap-gutter-sm">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-lg text-on-surface">
                    Código Olla Común (MIDIS)
                  </span>
                  <div className="flex gap-gutter-xs">
                    <input
                      type="text"
                      value={ollaCodeInput}
                      onChange={(e) => {
                        setOllaCodeInput(e.target.value);
                        setLookupResult(null);
                        setRepresentativeConfirmed(false);
                      }}
                      placeholder="Ej. X1501410001"
                      maxLength={40}
                      className="flex-1 min-w-0 min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-code text-code-md focus:ring-2 focus:ring-primary"
                    />
                    <button
                      type="button"
                      disabled={searchingPadron}
                      onClick={() => void handleSearchByCode()}
                      className="min-h-[44px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary shrink-0 disabled:opacity-60"
                    >
                      {searchingPadron ? '...' : 'Validar'}
                    </button>
                  </div>
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-lg text-on-surface">
                    Buscar por nombre y distrito
                  </span>
                  <div className="flex gap-gutter-xs">
                    <input
                      type="text"
                      value={ollaNameInput}
                      onChange={(e) => setOllaNameInput(e.target.value)}
                      placeholder="Ej. Mujeres Unidas"
                      className="flex-1 min-w-0 min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                    />
                    <button
                      type="button"
                      disabled={searchingPadron}
                      onClick={() => void handleSearchByDistrictName()}
                      className="min-h-[44px] px-gutter-sm rounded bg-surface text-primary font-label text-label-sm neu-raised-sm shrink-0 disabled:opacity-60"
                    >
                      Buscar
                    </button>
                  </div>
                </label>
              </div>

              {/* District search helper results */}
              {districtMatches.length > 0 && (
                <div className="p-gutter-sm rounded bg-surface neu-inset flex flex-col gap-gutter-xs max-h-48 overflow-y-auto">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Selecciona tu olla común en {district} para validar su código:
                  </span>
                  {districtMatches.map((item) => {
                    const claimed = Boolean(item.reclamado_por_uid);
                    const revoked = Boolean(item.revocada_por_admin);
                    return (
                      <button
                        key={item.codigo_olla_comun}
                        type="button"
                        onClick={() => void handleSearchByCode(item.codigo_olla_comun)}
                        className="w-full text-left p-gutter-xs rounded bg-surface neu-raised-sm flex items-center justify-between gap-gutter-sm hover:text-primary"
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
                            claimed || revoked
                              ? 'bg-danger text-on-danger'
                              : 'bg-success text-on-success'
                          }`}
                        >
                          {revoked ? 'Revocado' : claimed ? 'Reclamado' : 'Disponible'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Validation result card */}
              {lookupResult ? (
                <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
                    <span className="font-title text-title-md text-on-surface">
                      {lookupResult.record?.nombre || 'Resultado de búsqueda'}
                    </span>
                    <span
                      className={`h-7 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm ${
                        lookupResult.status === 'available'
                          ? 'bg-success text-on-success'
                          : 'bg-danger text-on-danger'
                      }`}
                    >
                      {lookupResult.status === 'available'
                        ? 'Validada con el padrón · ACTIVO'
                        : lookupResult.status === 'already_claimed'
                        ? 'Código ya reclamado'
                        : lookupResult.status === 'revoked'
                        ? 'Código revocado'
                        : lookupResult.status === 'inactive'
                        ? 'Olla INACTIVA'
                        : 'No encontrada'}
                    </span>
                  </div>

                  {lookupResult.record && (
                    <p className="font-body text-body-md text-on-surface-variant">
                      Código{' '}
                      <strong className="font-code text-primary">
                        {lookupResult.record.codigo_olla_comun}
                      </strong>{' '}
                      · Ubigeo{' '}
                      <strong className="font-code">{lookupResult.record.ubigeo}</strong> ·{' '}
                      {lookupResult.record.distrito} · {lookupResult.record.beneficiarios_padron}{' '}
                      beneficiarios
                      {lookupResult.record.direccion ? ` · ${lookupResult.record.direccion}` : ''}
                    </p>
                  )}

                  {lookupResult.status === 'available' ? (
                    <label className="flex items-start gap-gutter-sm pt-gutter-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={representativeConfirmed}
                        onChange={(e) => setRepresentativeConfirmed(e.target.checked)}
                        className="mt-1 rounded border-outline text-primary focus:ring-primary"
                      />
                      <span className="font-body text-body-md text-on-surface">
                        ¿Confirmas que eres representante de esta olla común? Esta declaración
                        quedará registrada y bloqueará el código para evitar duplicados.
                      </span>
                    </label>
                  ) : (
                    <p className="font-label text-label-sm text-danger">{lookupResult.message}</p>
                  )}
                </div>
              ) : (
                <p className="font-body text-label-sm text-on-surface-variant p-gutter-sm rounded bg-surface neu-inset">
                  Ingresa tu código oficial MIDIS (ej. <span className="font-code">X1501410001</span>{' '}
                  en Surquillo o <span className="font-code">X1501030004</span> en Ate) y pulsa
                  Validar, o busca por nombre en tu distrito.
                </p>
              )}
            </div>
          )}

          {localError && (
            <p className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset">
              {localError}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || (regRole === 'olla' && !canSubmitOlla)}
            className="w-full min-h-[48px] mt-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
          >
            <span>{submitting ? 'Guardando cuenta...' : 'Crear cuenta y entrar'}</span>
          </button>
        </form>

        <footer className="text-center">
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="font-label text-label-sm text-on-surface-variant hover:text-primary"
          >
            Usar otra cuenta de Google
          </button>
        </footer>
      </section>
    </main>
  );
}
