import type { User as FirebaseUser } from 'firebase/auth';
import React, { useState } from 'react';
import { LIMA_DISTRICTS } from '../data/mockData';
import type { RegisterCitizenInput } from '../services/yapamasFirestore';

interface AuthViewsProps {
  firebaseUser: FirebaseUser | null;
  authError: string | null;
  pendingMessage?: string | null;
  onGoogleSignIn: () => Promise<void>;
  onCompleteRegistration: (input: RegisterCitizenInput) => Promise<void>;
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

  // Citizen-only registration state (NEVER accepts or renders a role selector)
  const [fullName, setFullName] = useState(firebaseUser?.displayName || '');
  const [district, setDistrict] = useState('Surquillo');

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

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setLocalError(null);
    setSubmitting(true);
    try {
      await onCompleteRegistration({
        uid: firebaseUser.uid,
        nombre: fullName || firebaseUser.displayName || 'Ciudadano Yapamas',
        email: firebaseUser.email || 'usuario@yapamas.pe',
        distrito: district,
        fotoUrl: firebaseUser.photoURL || '',
      });
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'No pudimos crear tu cuenta en Firestore.'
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
              Todas las cuentas nuevas inician como ciudadano. Desde tu perfil podrás solicitar
              participar como empresa u olla común verificada.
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

  // Screen 2: Citizen-Only Account Completion (NO role selection allowed)
  return (
    <main className="min-h-screen flex items-center justify-center px-gutter-md py-gutter-lg md:p-page-margin">
      <section className="w-full max-w-lg p-gutter-lg md:p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col gap-gutter-md md:gap-gutter-lg">
        <header className="flex flex-col items-center text-center gap-gutter-sm">
          <div className="w-11 h-11 md:w-12 md:h-12 rounded bg-primary text-on-primary flex items-center justify-center neu-primary">
            <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
              eco
            </span>
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <h1 className="font-display text-display-lg-mobile md:text-headline-lg text-on-surface">
              Completa tu cuenta ciudadana
            </h1>
            <p className="font-body text-body-md text-on-surface-variant">
              Conectado como <strong>{firebaseUser.email}</strong>. Tu cuenta se creará como
              ciudadano en Lima Metropolitana.
            </p>
          </div>
        </header>

        <form onSubmit={(e) => void handleRegisterSubmit(e)} className="flex flex-col gap-gutter-md">
          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-lg text-on-surface">Nombre completo</span>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ej. Lucía Mendoza"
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

          <div className="p-gutter-sm rounded bg-surface neu-inset">
            <p className="font-body text-label-sm text-on-surface-variant">
              ¿Representas una empresa de alimentos o una olla común? Primero ingresa como ciudadano
              y activa tu rol desde <strong>Mi perfil</strong>.
            </p>
          </div>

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
            <span>{submitting ? 'Creando cuenta...' : 'Crear cuenta y entrar'}</span>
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
