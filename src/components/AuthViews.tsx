import type { User as FirebaseUser } from 'firebase/auth';
import React, { useState } from 'react';
import { LIMA_DISTRICTS, MIDIS_OLLAS_MOCK } from '../data/mockData';
import type { RegisterProfileInput } from '../services/yapamasFirestore';
import type { MidisOllaRecord } from '../types/yapamas';

interface AuthViewsProps {
  firebaseUser: FirebaseUser | null;
  authError: string | null;
  onGoogleSignIn: () => Promise<void>;
  onCompleteRegistration: (input: RegisterProfileInput) => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function AuthViews({
  firebaseUser,
  authError,
  onGoogleSignIn,
  onCompleteRegistration,
  onSignOut,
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

  // Olla común fields
  const [ollaCodeInput, setOllaCodeInput] = useState('');
  const [ollaNameInput, setOllaNameInput] = useState('');
  const [matchedOlla, setMatchedOlla] = useState<MidisOllaRecord | null>(null);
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

  const handleSearchOllaPadron = () => {
    setLocalError(null);
    const codeNorm = ollaCodeInput.trim().toUpperCase();
    const nameNorm = ollaNameInput.trim().toLowerCase();

    let found = MIDIS_OLLAS_MOCK.find((o) => o.codigo_olla_comun.toUpperCase() === codeNorm);
    if (!found && nameNorm) {
      found = MIDIS_OLLAS_MOCK.find(
        (o) =>
          o.nombre.toLowerCase().includes(nameNorm) &&
          o.distrito.toLowerCase() === district.toLowerCase()
      );
    }

    if (!found) {
      setMatchedOlla(null);
      setLocalError(
        'No encontramos ese código ACTIVO en el padrón de muestra. Prueba con OC-150141-042 o OC-150141-089.'
      );
      return;
    }

    setMatchedOlla(found);
    setOllaNameInput(found.nombre);
    setDistrict(found.distrito);
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setLocalError(null);

    if (regRole === 'olla') {
      if (!matchedOlla) {
        setLocalError('Primero busca tu código de olla común en el padrón.');
        return;
      }
      if (!representativeConfirmed) {
        setLocalError('Debes confirmar la declaración de representación para continuar.');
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
        ollaCodigo: regRole === 'olla' ? matchedOlla?.codigo_olla_comun : undefined,
        ollaNombre: regRole === 'olla' ? matchedOlla?.nombre : undefined,
        ollaDireccion: regRole === 'olla' ? matchedOlla?.direccion : undefined,
        ollaUbigeo: regRole === 'olla' ? matchedOlla?.ubigeo : undefined,
        ollaBeneficiarios: regRole === 'olla' ? matchedOlla?.beneficiarios_padron : undefined,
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

          <footer className="text-center pt-gutter-xs">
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

          {/* Olla Común Extra Fields */}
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
                      onChange={(e) => setOllaCodeInput(e.target.value)}
                      placeholder="Ej. OC-150141-042"
                      className="flex-1 min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-code text-code-md focus:ring-2 focus:ring-primary"
                    />
                    <button
                      type="button"
                      onClick={handleSearchOllaPadron}
                      className="min-h-[44px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary shrink-0"
                    >
                      Buscar
                    </button>
                  </div>
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-lg text-on-surface">
                    Nombre de la organización
                  </span>
                  <input
                    type="text"
                    value={ollaNameInput}
                    onChange={(e) => setOllaNameInput(e.target.value)}
                    placeholder="Ej. Olla Común Santa Rosa"
                    className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                  />
                </label>
              </div>

              {matchedOlla ? (
                <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
                    <span className="font-title text-title-md text-on-surface">
                      {matchedOlla.nombre}
                    </span>
                    <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-success text-on-success font-label text-label-sm">
                      Validada con el padrón · {matchedOlla.estado}
                    </span>
                  </div>
                  <p className="font-body text-body-md text-on-surface-variant">
                    {matchedOlla.distrito} · {matchedOlla.beneficiarios_padron} beneficiarios ·{' '}
                    {matchedOlla.direccion}
                  </p>
                  <label className="flex items-start gap-gutter-sm pt-gutter-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={representativeConfirmed}
                      onChange={(e) => setRepresentativeConfirmed(e.target.checked)}
                      className="mt-1 rounded border-outline text-primary focus:ring-primary"
                    />
                    <span className="font-body text-body-md text-on-surface">
                      ¿Confirmas que eres representante de esta olla común? Esta declaración quedará
                      registrada.
                    </span>
                  </label>
                </div>
              ) : (
                <p className="font-body text-label-sm text-on-surface-variant p-gutter-sm rounded bg-surface neu-inset">
                  Ingresa tu código MIDIS (ej. OC-150141-042 o OC-150141-089) y pulsa Buscar. La
                  importación del padrón completo de 2,175 ollas se conecta en Etapa 3.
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
            disabled={submitting}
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
