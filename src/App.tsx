import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminPanelView } from './components/AdminPanelView';
import { AppShell } from './components/AppShell';
import { AuthViews } from './components/AuthViews';
import { CitizenCatalogView } from './components/CitizenCatalogView';
import { ImpactView } from './components/ImpactView';
import { MerchantPanelView } from './components/MerchantPanelView';
import { OllaPanelView } from './components/OllaPanelView';
import { ReservationsView } from './components/ReservationsView';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { importMidisPadronInBatches } from './services/midisPadronImporter';
import {
  type BusinessRecord,
  cancelReservationTransaction,
  confirmPickupTransaction,
  createManualPublicationInFirestore,
  loadAdminManagedEntities,
  loadImpactSummary,
  loadMidisPadronStats,
  loadUserProfileBundle,
  lookupMidisOllaByCode,
  type ManualPublicationInput,
  mapPublicationDocToSurplusItem,
  mapReservationDoc,
  type RegisterProfileInput,
  registerUserProfileInFirestore,
  releaseMidisCodeClaimInFirestore,
  reservePublicationTransaction,
  seedSamplePublicationsInFirestore,
  signInWithGoogle,
  signOutUser,
  switchAdminActiveRole,
  toggleManagedEntityStatusInFirestore,
} from './services/yapamasFirestore';
import type {
  AppRoute,
  ImpactMetrics,
  ManagedEntity,
  MidisImportProgress,
  MidisPadronStats,
  Reservation,
  SurplusItem,
  UserProfile,
  UserRole,
} from './types/yapamas';

const EMPTY_IMPACT: ImpactMetrics = {
  kgRescued: 0,
  citizenSavingsSoles: 0,
  donationsDelivered: 0,
  potentialBeneficiaries: 0,
  estimatedRations: 0,
  participatingBusinesses: 0,
};

function defaultRouteForRole(role: UserRole): AppRoute {
  if (role === 'comercio') return 'comercio';
  if (role === 'organizacion') return 'olla';
  if (role === 'admin') return 'admin';
  return 'catalogo';
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [loadingProfile, setLoadingProfile] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [business, setBusiness] = useState<BusinessRecord | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [route, setRoute] = useState<AppRoute>('catalogo');

  // Real Firestore collections
  const [publicPublications, setPublicPublications] = useState<SurplusItem[]>([]);
  const [loadingPublications, setLoadingPublications] = useState(true);
  const [merchantOwnPublications, setMerchantOwnPublications] = useState<SurplusItem[]>([]);
  const [loadingMerchantPubs, setLoadingMerchantPubs] = useState(false);
  const [reservations, setReservations] = useState<Reservation[]>([]);

  const [impact, setImpact] = useState<ImpactMetrics>(EMPTY_IMPACT);
  const [impactByDistrict, setImpactByDistrict] = useState<
    Array<{ district: string; kg: number; ratio: number }>
  >([]);
  const [loadingImpact, setLoadingImpact] = useState(false);

  const [managedEntities, setManagedEntities] = useState<ManagedEntity[]>([]);
  const [loadingEntities, setLoadingEntities] = useState(false);
  const [padronStats, setPadronStats] = useState<MidisPadronStats | null>(null);
  const [loadingPadron, setLoadingPadron] = useState(false);

  const refreshProfileBundle = useCallback(async (uid: string, resetRoute = false) => {
    setLoadingProfile(true);
    try {
      const bundle = await loadUserProfileBundle(uid);
      setProfile(bundle.profile);
      setBusiness(bundle.business);
      setIsAdmin(bundle.isAdmin);
      if (bundle.profile && resetRoute) {
        setRoute(defaultRouteForRole(bundle.profile.rol));
      }
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'No pudimos cargar tu perfil de usuario.'
      );
    } finally {
      setLoadingProfile(false);
    }
  }, []);

  // 1. Firebase Auth state listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      setAuthReady(true);
      setAuthError(null);

      if (fbUser) {
        void refreshProfileBundle(fbUser.uid, true);
      } else {
        setProfile(null);
        setBusiness(null);
        setIsAdmin(false);
        setPublicPublications([]);
        setMerchantOwnPublications([]);
        setReservations([]);
        setManagedEntities([]);
        setPadronStats(null);
      }
    });
    return unsubscribe;
  }, [refreshProfileBundle]);

  // 2. Real-time listener: Active publications (Catalog + Donations), gated on authReady & profile
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;

    setLoadingPublications(true);
    const q = query(
      collection(db, 'publications'),
      where('estado', 'in', ['AVAILABLE', 'RESERVED']),
      limit(50)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const mapped = snapshot.docs.map((d) =>
          mapPublicationDocToSurplusItem(d.id, d.data(), profile.distrito)
        );
        setPublicPublications(mapped);
        setLoadingPublications(false);
      },
      (error) => {
        setLoadingPublications(false);
        handleFirestoreError(error, OperationType.LIST, 'publications');
      }
    );

    return unsubscribe;
  }, [authReady, firebaseUser, profile]);

  // 3. Real-time listener: Merchant's own publications (when role === 'comercio')
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile || profile.rol !== 'comercio') {
      setMerchantOwnPublications([]);
      return;
    }

    setLoadingMerchantPubs(true);
    const q = query(
      collection(db, 'publications'),
      where('owner_uid', '==', profile.uid),
      limit(50)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const mapped = snapshot.docs.map((d) =>
          mapPublicationDocToSurplusItem(d.id, d.data(), profile.distrito)
        );
        setMerchantOwnPublications(mapped);
        setLoadingMerchantPubs(false);
      },
      (error) => {
        setLoadingMerchantPubs(false);
        handleFirestoreError(error, OperationType.LIST, 'publications');
      }
    );

    return unsubscribe;
  }, [authReady, firebaseUser, profile]);

  // 4. Real-time listener: Role-scoped reservations
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;

    const field = profile.rol === 'comercio' ? 'owner_uid' : 'solicitante_uid';
    const q = query(collection(db, 'reservations'), where(field, '==', profile.uid), limit(50));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const mapped = snapshot.docs.map((d) => mapReservationDoc(d.id, d.data()));
        setReservations(mapped);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'reservations');
      }
    );

    return unsubscribe;
  }, [authReady, firebaseUser, profile]);

  // 5. On-demand Impact Summary & Admin Entities loader
  const refreshImpact = useCallback(async () => {
    if (!authReady || !firebaseUser || !profile) return;
    setLoadingImpact(true);
    try {
      const res = await loadImpactSummary();
      setImpact(res.metrics);
      setImpactByDistrict(res.byDistrict);
    } finally {
      setLoadingImpact(false);
    }
  }, [authReady, firebaseUser, profile]);

  const refreshManagedEntities = useCallback(async () => {
    if (!authReady || !firebaseUser || !isAdmin) return;
    setLoadingEntities(true);
    try {
      const list = await loadAdminManagedEntities();
      setManagedEntities(list);
    } finally {
      setLoadingEntities(false);
    }
  }, [authReady, firebaseUser, isAdmin]);

  const refreshPadronStats = useCallback(async () => {
    if (!authReady || !firebaseUser || !isAdmin) return;
    setLoadingPadron(true);
    try {
      const stats = await loadMidisPadronStats();
      setPadronStats(stats);
    } finally {
      setLoadingPadron(false);
    }
  }, [authReady, firebaseUser, isAdmin]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;
    if (route === 'impacto' || route === 'admin') {
      void refreshImpact();
    }
    if (route === 'admin' && isAdmin) {
      void refreshManagedEntities();
      void refreshPadronStats();
    }
  }, [
    authReady,
    firebaseUser,
    profile,
    route,
    isAdmin,
    refreshImpact,
    refreshManagedEntities,
    refreshPadronStats,
  ]);

  // Derived collections
  const catalogItems = useMemo(
    () => publicPublications.filter((p) => p.mode === 'VENTA'),
    [publicPublications]
  );

  const donationItems = useMemo(
    () =>
      publicPublications
        .filter((p) => p.mode === 'DONACION')
        .sort((a, b) => a.distanceKm - b.distanceKm),
    [publicPublications]
  );

  const pendingPickups = useMemo(
    () => reservations.filter((r) => r.status === 'CONFIRMED'),
    [reservations]
  );

  const completedPickups = useMemo(
    () => reservations.filter((r) => r.status === 'PICKED_UP'),
    [reservations]
  );

  // Handlers
  const handleGoogleSignIn = async () => {
    setAuthError(null);
    await signInWithGoogle();
  };

  const handleCompleteRegistration = async (input: RegisterProfileInput) => {
    await registerUserProfileInFirestore(input);
    await refreshProfileBundle(input.uid, true);
  };

  const handleSignOut = async () => {
    await signOutUser();
  };

  const handleSwitchRole = async (nextRole: UserRole) => {
    if (!profile || !isAdmin) return;
    await switchAdminActiveRole(profile.uid, nextRole, profile);
    await refreshProfileBundle(profile.uid, false);
    setRoute(defaultRouteForRole(nextRole));
  };

  const handleCreatePublication = async (input: ManualPublicationInput) => {
    if (!profile || !business) {
      throw new Error('No encontramos un comercio activo vinculado a tu cuenta.');
    }
    await createManualPublicationInFirestore(profile.uid, business, input);
  };

  const handleSeedSamples = async () => {
    if (!profile || !business) {
      throw new Error('Activa el rol Comercio para cargar publicaciones de prueba.');
    }
    await seedSamplePublicationsInFirestore(profile.uid, business);
  };

  const handleConfirmReservation = async (
    item: SurplusItem,
    quantity: number
  ): Promise<Reservation> => {
    if (!profile) {
      throw new Error('Debes iniciar sesión para reservar.');
    }
    return reservePublicationTransaction(item.id, quantity, profile);
  };

  const handleReserveDonation = async (item: SurplusItem): Promise<Reservation> => {
    if (!profile) {
      throw new Error('Debes iniciar sesión para reservar donaciones.');
    }
    return reservePublicationTransaction(item.id, Math.max(1, item.availableQty), profile);
  };

  const handleConfirmPickup = async (reservationId: string, expectedCode?: string) => {
    await confirmPickupTransaction(reservationId, expectedCode);
    if (route === 'impacto' || route === 'admin') {
      void refreshImpact();
    }
  };

  const handleCancelReservation = async (reservationId: string) => {
    await cancelReservationTransaction(reservationId);
  };

  const handleToggleEntityStatus = async (
    entityId: string,
    nextStatus: 'ACTIVO' | 'REVOCADO'
  ) => {
    await toggleManagedEntityStatusInFirestore(entityId, nextStatus);
    await Promise.all([refreshManagedEntities(), refreshPadronStats()]);
    if (profile) {
      await refreshProfileBundle(profile.uid, false);
    }
  };

  const handleImportMidisPadron = async (onProgress: (progress: MidisImportProgress) => void) => {
    const result = await importMidisPadronInBatches({
      isAdmin,
      onProgress,
    });
    await refreshPadronStats();
    return result;
  };

  const handleReleaseMidisCode = async (codigo: string, orgDocId?: string) => {
    await releaseMidisCodeClaimInFirestore(codigo, orgDocId);
    await Promise.all([refreshManagedEntities(), refreshPadronStats()]);
    if (profile) {
      await refreshProfileBundle(profile.uid, false);
    }
  };

  // Loading state while auth/profile resolves
  if (!authReady || (firebaseUser && loadingProfile && !profile)) {
    return (
      <main className="min-h-screen flex items-center justify-center px-gutter-md">
        <section className="w-full max-w-sm p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col items-center gap-gutter-md text-center">
          <div className="w-12 h-12 rounded bg-primary text-on-primary flex items-center justify-center neu-primary">
            <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
              eco
            </span>
          </div>
          <p className="font-title text-title-lg text-on-surface">Conectando con Yapamas...</p>
          <p className="font-body text-body-md text-on-surface-variant">
            Verificando sesión y cargando datos de Lima Metropolitana.
          </p>
        </section>
      </main>
    );
  }

  // Unauthenticated or incomplete profile onboarding
  if (!firebaseUser || !profile) {
    return (
      <AuthViews
        firebaseUser={firebaseUser}
        authError={authError}
        onGoogleSignIn={handleGoogleSignIn}
        onCompleteRegistration={handleCompleteRegistration}
        onSignOut={handleSignOut}
      />
    );
  }

  return (
    <AppShell
      route={route}
      user={profile}
      isAdmin={isAdmin}
      pendingCount={pendingPickups.length}
      donationsCount={donationItems.filter((d) => d.availableQty > 0 && d.status === 'AVAILABLE').length}
      onNavigate={setRoute}
      onSwitchRole={handleSwitchRole}
      onSignOut={handleSignOut}
    >
      {profile.estado === 'REVOCADO' && (
        <div className="max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin pt-gutter-md">
          <div
            role="alert"
            className="p-gutter-md rounded-md bg-surface neu-inset border border-danger flex items-center gap-gutter-sm"
          >
            <span className="material-symbols-outlined text-danger text-title-lg" aria-hidden="true">
              block
            </span>
            <p className="font-body text-body-md text-on-surface">
              El acceso de esta cuenta fue revocado por administración. Algunas acciones de
              escritura están restringidas.
            </p>
          </div>
        </div>
      )}

      {route === 'catalogo' && (
        <CitizenCatalogView
          items={catalogItems}
          loading={loadingPublications}
          canSeedSamples={Boolean(business)}
          onSeedSamples={business ? handleSeedSamples : undefined}
          onConfirmReservation={handleConfirmReservation}
        />
      )}

      {route === 'reservas' && (
        <ReservationsView
          role={profile.rol}
          reservations={reservations}
          onConfirmPickup={handleConfirmPickup}
          onCancelReservation={handleCancelReservation}
        />
      )}

      {route === 'impacto' && (
        <ImpactView
          impact={impact}
          byDistrict={impactByDistrict}
          loading={loadingImpact}
        />
      )}

      {route === 'comercio' && (
        <MerchantPanelView
          user={profile}
          activeOffers={merchantOwnPublications}
          pendingPickups={pendingPickups}
          completedPickups={completedPickups}
          loading={loadingMerchantPubs}
          onCreatePublication={handleCreatePublication}
          onSeedSamples={handleSeedSamples}
          onConfirmPickup={handleConfirmPickup}
        />
      )}

      {route === 'olla' && (
        <OllaPanelView
          user={profile}
          donations={donationItems}
          activeReservations={pendingPickups}
          historyReservations={completedPickups}
          loading={loadingPublications}
          onReserveDonation={handleReserveDonation}
          onConfirmReception={handleConfirmPickup}
        />
      )}

      {route === 'admin' && isAdmin && (
        <AdminPanelView
          impact={impact}
          entities={managedEntities}
          loading={loadingEntities}
          padronStats={padronStats}
          loadingPadron={loadingPadron}
          onToggleEntityStatus={handleToggleEntityStatus}
          onImportMidisPadron={handleImportMidisPadron}
          onLookupMidisCode={lookupMidisOllaByCode}
          onReleaseMidisCode={handleReleaseMidisCode}
        />
      )}
    </AppShell>
  );
}
