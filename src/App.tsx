import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminPanelView } from './components/AdminPanelView';
import { AppShell } from './components/AppShell';
import { AuthViews } from './components/AuthViews';
import { CitizenCatalogView } from './components/CitizenCatalogView';
import { ImpactView } from './components/ImpactView';
import { MerchantPanelView } from './components/MerchantPanelView';
import { OllaPanelView } from './components/OllaPanelView';
import { PublicationDetailView } from './components/PublicationDetailView';
import { ReservationsView } from './components/ReservationsView';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { importMidisPadronInBatches } from './services/midisPadronImporter';
import {
  type BusinessRecord,
  cancelReservationTransaction,
  confirmPickupTransaction,
  createManualPublicationInFirestore,
  getPublicPublicationById,
  loadAdminManagedEntities,
  loadImpactSummary,
  loadMidisPadronStats,
  loadRecentAiLogs,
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
  syncPublicProjectionsForSignedInUser,
  toggleManagedEntityStatusInFirestore,
} from './services/yapamasFirestore';
import type {
  AiLogRecord,
  AppRoute,
  ImpactMetrics,
  ManagedEntity,
  MidisImportProgress,
  MidisPadronStats,
  PendingProtectedAction,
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

interface ParsedLocation {
  route: AppRoute;
  publicationId: string | null;
  pathname: string;
}

function parsePathname(rawPathname: string): ParsedLocation {
  const cleaned = rawPathname.replace(/\/+$/, '') || '/';
  if (cleaned === '/') {
    return { route: 'catalogo', publicationId: null, pathname: '/' };
  }
  if (cleaned.startsWith('/publicacion/')) {
    const id = decodeURIComponent(cleaned.slice('/publicacion/'.length).split('/')[0] || '');
    return id
      ? { route: 'publicacion', publicationId: id, pathname: `/publicacion/${encodeURIComponent(id)}` }
      : { route: 'catalogo', publicationId: null, pathname: '/' };
  }
  if (cleaned === '/login') {
    return { route: 'login', publicationId: null, pathname: '/login' };
  }
  if (cleaned === '/registro') {
    return { route: 'registro', publicationId: null, pathname: '/registro' };
  }
  if (cleaned === '/mis-reservas') {
    return { route: 'reservas', publicationId: null, pathname: '/mis-reservas' };
  }
  if (cleaned === '/impacto') {
    return { route: 'impacto', publicationId: null, pathname: '/impacto' };
  }
  if (cleaned === '/comercio' || cleaned.startsWith('/comercio/')) {
    return { route: 'comercio', publicationId: null, pathname: cleaned };
  }
  if (cleaned === '/organizacion' || cleaned.startsWith('/organizacion/')) {
    return { route: 'olla', publicationId: null, pathname: cleaned };
  }
  if (cleaned === '/admin' || cleaned.startsWith('/admin/')) {
    return { route: 'admin', publicationId: null, pathname: cleaned };
  }
  return { route: 'catalogo', publicationId: null, pathname: '/' };
}

function pathForRoute(route: AppRoute, publicationId?: string | null): string {
  switch (route) {
    case 'catalogo':
      return '/';
    case 'publicacion':
      return publicationId ? `/publicacion/${encodeURIComponent(publicationId)}` : '/';
    case 'login':
      return '/login';
    case 'registro':
      return '/registro';
    case 'reservas':
      return '/mis-reservas';
    case 'impacto':
      return '/impacto';
    case 'comercio':
      return '/comercio';
    case 'olla':
      return '/organizacion';
    case 'admin':
      return '/admin';
  }
}

function defaultPathForRole(role: UserRole): string {
  if (role === 'comercio') return '/comercio';
  if (role === 'organizacion') return '/organizacion';
  if (role === 'admin') return '/admin';
  return '/';
}

function isPublicRoute(route: AppRoute): boolean {
  return (
    route === 'catalogo' ||
    route === 'publicacion' ||
    route === 'login' ||
    route === 'registro'
  );
}

function canRoleAccessRoute(route: AppRoute, profile: UserProfile, isAdmin: boolean): boolean {
  if (isPublicRoute(route)) return true;
  if (route === 'reservas' || route === 'impacto') return true;
  if (route === 'comercio') return profile.rol === 'comercio';
  if (route === 'olla') return profile.rol === 'organizacion';
  if (route === 'admin') return isAdmin;
  return false;
}

export default function App() {
  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');
  const parsedLoc = useMemo(() => parsePathname(pathname), [pathname]);
  const route = parsedLoc.route;

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [loadingProfile, setLoadingProfile] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [business, setBusiness] = useState<BusinessRecord | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  // Pending action preserved across login / onboarding
  const [pendingAction, setPendingAction] = useState<PendingProtectedAction | null>(null);
  const [resumedReserveDraft, setResumedReserveDraft] = useState<{
    item: SurplusItem;
    quantity: number;
  } | null>(null);

  // Public AVAILABLE catalog (readable WITHOUT authentication from public_publications)
  const [publicCatalogItems, setPublicCatalogItems] = useState<SurplusItem[]>([]);
  const [loadingPublicCatalog, setLoadingPublicCatalog] = useState(true);

  // Detail item fallback (for direct URL load of /publicacion/:id)
  const [directDetailItem, setDirectDetailItem] = useState<SurplusItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Authenticated collections
  const [authPublications, setAuthPublications] = useState<SurplusItem[]>([]);
  const [loadingAuthPublications, setLoadingAuthPublications] = useState(false);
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
  const [aiLogs, setAiLogs] = useState<AiLogRecord[]>([]);
  const [loadingAiLogs, setLoadingAiLogs] = useState(false);

  const hasSyncedProjectionRef = useRef<string | null>(null);

  const navigateToPath = useCallback((nextPath: string, replace = false) => {
    const normalized = nextPath || '/';
    if (window.location.pathname !== normalized) {
      if (replace) {
        window.history.replaceState({}, '', normalized);
      } else {
        window.history.pushState({}, '', normalized);
      }
    }
    setPathname(normalized);
  }, []);

  // Sync browser back/forward navigation
  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname || '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const refreshProfileBundle = useCallback(async (uid: string) => {
    setLoadingProfile(true);
    try {
      const bundle = await loadUserProfileBundle(uid);
      setProfile(bundle.profile);
      setBusiness(bundle.business);
      setIsAdmin(bundle.isAdmin);
      return bundle;
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'No pudimos cargar tu perfil de usuario.'
      );
      return null;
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
        void refreshProfileBundle(fbUser.uid);
      } else {
        hasSyncedProjectionRef.current = null;
        setProfile(null);
        setBusiness(null);
        setIsAdmin(false);
        setAuthPublications([]);
        setMerchantOwnPublications([]);
        setReservations([]);
        setManagedEntities([]);
        setPadronStats(null);
        setAiLogs([]);
      }
    });
    return unsubscribe;
  }, [refreshProfileBundle]);

  // 2. Public real-time catalog listener (works WITHOUT session; reads ONLY AVAILABLE public_publications)
  useEffect(() => {
    setLoadingPublicCatalog(true);
    const refDistrict = profile?.distrito || 'Surquillo';
    const q = query(
      collection(db, 'public_publications'),
      where('estado', '==', 'AVAILABLE'),
      limit(50)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const mapped = snapshot.docs.map((d) =>
          mapPublicationDocToSurplusItem(d.id, d.data(), refDistrict)
        );
        setPublicCatalogItems(mapped);
        setLoadingPublicCatalog(false);
      },
      (error) => {
        setLoadingPublicCatalog(false);
        console.warn('Public catalog listener error:', error);
      }
    );

    return unsubscribe;
  }, [profile?.distrito]);

  // 3. Direct public publication detail loader for /publicacion/:id
  useEffect(() => {
    if (route !== 'publicacion' || !parsedLoc.publicationId) {
      setDirectDetailItem(null);
      return;
    }
    const id = parsedLoc.publicationId;
    const fromLive =
      publicCatalogItems.find((i) => i.id === id) ||
      authPublications.find((i) => i.id === id) ||
      null;
    if (fromLive) {
      setDirectDetailItem(fromLive);
      setLoadingDetail(false);
      return;
    }

    let cancelled = false;
    setLoadingDetail(true);
    void getPublicPublicationById(id, profile?.distrito || 'Surquillo').then((found) => {
      if (!cancelled) {
        setDirectDetailItem(found);
        setLoadingDetail(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [route, parsedLoc.publicationId, publicCatalogItems, authPublications, profile?.distrito]);

  // 4. Silent backfill of pre-existing Etapa 2 publications into public_publications when merchant/admin logs in
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;
    if (!isAdmin && profile.rol !== 'comercio') return;
    if (hasSyncedProjectionRef.current === profile.uid) return;
    hasSyncedProjectionRef.current = profile.uid;
    void syncPublicProjectionsForSignedInUser(profile.uid, isAdmin);
  }, [authReady, firebaseUser, profile, isAdmin]);

  // 5. Authenticated publications listener (donations & full authenticated catalog)
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;

    setLoadingAuthPublications(true);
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
        setAuthPublications(mapped);
        setLoadingAuthPublications(false);
      },
      (error) => {
        setLoadingAuthPublications(false);
        handleFirestoreError(error, OperationType.LIST, 'publications');
      }
    );

    return unsubscribe;
  }, [authReady, firebaseUser, profile]);

  // 6. Merchant's own publications listener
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

  // 7. Role-scoped reservations listener (authenticated only)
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

  // 8. Route Guards & Post-Auth Redirect / Pending Action Resumption
  useEffect(() => {
    if (!authReady) return;
    if (firebaseUser && loadingProfile) return;

    // Guest attempting a private route -> save destination and redirect to /login
    if (!firebaseUser) {
      if (!isPublicRoute(route)) {
        setPendingAction((prev) => prev ?? { type: 'navigate', returnPath: parsedLoc.pathname });
        navigateToPath('/login', true);
      }
      return;
    }

    // Authenticated via Google, but hasn't finished onboarding profile yet
    if (firebaseUser && !profile) {
      if (route !== 'registro' && route !== 'login') {
        navigateToPath('/registro', true);
      }
      return;
    }

    // Fully authenticated with Firestore profile
    if (profile) {
      // First priority: resume a pending protected action (e.g., reservation or private URL)
      if (pendingAction) {
        if (pendingAction.type === 'reserve') {
          setResumedReserveDraft({
            item: pendingAction.item,
            quantity: pendingAction.quantity,
          });
          const target = pendingAction.returnPath || '/';
          setPendingAction(null);
          navigateToPath(target, true);
          return;
        }
        if (pendingAction.type === 'navigate') {
          const targetParsed = parsePathname(pendingAction.returnPath);
          const allowed = canRoleAccessRoute(targetParsed.route, profile, isAdmin);
          const target = allowed ? pendingAction.returnPath : defaultPathForRole(profile.rol);
          setPendingAction(null);
          navigateToPath(target, true);
          return;
        }
      }

      // Leaving /login or /registro after login -> redirect by role
      if (route === 'login' || route === 'registro') {
        navigateToPath(defaultPathForRole(profile.rol), true);
        return;
      }

      // Role guard on private routes (citizen can NEVER view comercio/organizacion/admin)
      if (!canRoleAccessRoute(route, profile, isAdmin)) {
        navigateToPath(defaultPathForRole(profile.rol), true);
      }
    }
  }, [
    authReady,
    firebaseUser,
    loadingProfile,
    profile,
    isAdmin,
    route,
    parsedLoc.pathname,
    pendingAction,
    navigateToPath,
  ]);

  // 9. On-demand Impact Summary & Admin data loaders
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

  const refreshAiLogs = useCallback(async () => {
    if (!authReady || !firebaseUser || !isAdmin || !profile) return;
    setLoadingAiLogs(true);
    try {
      const logs = await loadRecentAiLogs(true, profile.uid);
      setAiLogs(logs);
    } finally {
      setLoadingAiLogs(false);
    }
  }, [authReady, firebaseUser, isAdmin, profile]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;
    if (route === 'impacto' || route === 'admin') {
      void refreshImpact();
    }
    if (route === 'admin' && isAdmin) {
      void refreshManagedEntities();
      void refreshPadronStats();
      void refreshAiLogs();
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
    refreshAiLogs,
  ]);

  // Derived collections:
  // Public catalog uses public_publications (AVAILABLE, VENTA); if signed-in and public_publications is still backfilling, fallback to authPublications AVAILABLE VENTA.
  const catalogItems = useMemo(() => {
    const publicSales = publicCatalogItems.filter(
      (p) => p.mode === 'VENTA' && p.status === 'AVAILABLE' && p.availableQty > 0
    );
    if (publicSales.length > 0 || !profile) {
      return publicSales;
    }
    return authPublications.filter(
      (p) => p.mode === 'VENTA' && p.status === 'AVAILABLE' && p.availableQty > 0
    );
  }, [publicCatalogItems, authPublications, profile]);

  const donationItems = useMemo(
    () =>
      authPublications
        .filter((p) => p.mode === 'DONACION')
        .sort((a, b) => a.distanceKm - b.distanceKm),
    [authPublications]
  );

  const pendingPickups = useMemo(
    () => reservations.filter((r) => r.status === 'CONFIRMED'),
    [reservations]
  );

  const completedPickups = useMemo(
    () => reservations.filter((r) => r.status === 'PICKED_UP'),
    [reservations]
  );

  // Navigation helper enforcing guards cleanly
  const handleNavigateRoute = useCallback(
    (nextRoute: AppRoute) => {
      const targetPath = pathForRoute(nextRoute);
      if (!isPublicRoute(nextRoute) && !profile) {
        setPendingAction({ type: 'navigate', returnPath: targetPath });
        navigateToPath('/login');
        return;
      }
      if (profile && !canRoleAccessRoute(nextRoute, profile, isAdmin)) {
        navigateToPath(defaultPathForRole(profile.rol));
        return;
      }
      navigateToPath(targetPath);
    },
    [profile, isAdmin, navigateToPath]
  );

  const handleOpenDetail = useCallback(
    (item: SurplusItem) => {
      navigateToPath(pathForRoute('publicacion', item.id));
    },
    [navigateToPath]
  );

  const handleOpenLogin = useCallback(() => {
    setPendingAction(null);
    navigateToPath('/login');
  }, [navigateToPath]);

  const handleRequireAuthForReserve = useCallback(
    (item: SurplusItem, quantity: number) => {
      setPendingAction({
        type: 'reserve',
        item,
        quantity,
        returnPath: window.location.pathname || '/',
      });
      navigateToPath('/login');
    },
    [navigateToPath]
  );

  const handleBackToCatalog = useCallback(() => {
    setPendingAction(null);
    navigateToPath('/');
  }, [navigateToPath]);

  const handleClearResumedReserveDraft = useCallback(() => {
    setResumedReserveDraft(null);
  }, []);

  // Auth & Firestore handlers
  const handleGoogleSignIn = async () => {
    setAuthError(null);
    await signInWithGoogle();
  };

  const handleCompleteRegistration = async (input: RegisterProfileInput) => {
    await registerUserProfileInFirestore(input);
    await refreshProfileBundle(input.uid);
  };

  const handleSignOut = async () => {
    setPendingAction(null);
    setResumedReserveDraft(null);
    await signOutUser();
    navigateToPath('/', true);
  };

  const handleSwitchRole = async (nextRole: UserRole) => {
    if (!profile || !isAdmin) return;
    await switchAdminActiveRole(profile.uid, nextRole, profile);
    await refreshProfileBundle(profile.uid);
    navigateToPath(defaultPathForRole(nextRole));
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
      await refreshProfileBundle(profile.uid);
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
      await refreshProfileBundle(profile.uid);
    }
  };

  const pendingMessage = useMemo(() => {
    if (!pendingAction) return null;
    if (pendingAction.type === 'reserve') {
      return `Inicia sesión o regístrate para continuar tu reserva de "${pendingAction.item.title}".`;
    }
    return 'Inicia sesión para acceder a esta sección privada de Yapamas.';
  }, [pendingAction]);

  // Show Auth screen only when explicitly on /login or /registro (or while completing onboarding)
  if (route === 'login' || route === 'registro') {
    if (firebaseUser && loadingProfile && !profile) {
      return (
        <main className="min-h-screen flex items-center justify-center px-gutter-md">
          <section className="w-full max-w-sm p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col items-center gap-gutter-md text-center">
            <div className="w-12 h-12 rounded bg-primary text-on-primary flex items-center justify-center neu-primary">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                eco
              </span>
            </div>
            <p className="font-title text-title-lg text-on-surface">Verificando tu cuenta...</p>
          </section>
        </main>
      );
    }

    return (
      <AuthViews
        firebaseUser={firebaseUser}
        authError={authError}
        pendingMessage={pendingMessage}
        onGoogleSignIn={handleGoogleSignIn}
        onCompleteRegistration={handleCompleteRegistration}
        onSignOut={handleSignOut}
        onBackToCatalog={handleBackToCatalog}
      />
    );
  }

  return (
    <AppShell
      route={route}
      user={profile}
      isAdmin={isAdmin}
      pendingCount={pendingPickups.length}
      donationsCount={
        donationItems.filter((d) => d.availableQty > 0 && d.status === 'AVAILABLE').length
      }
      onNavigate={handleNavigateRoute}
      onOpenLogin={handleOpenLogin}
      onSwitchRole={handleSwitchRole}
      onSignOut={handleSignOut}
    >
      {profile?.estado === 'REVOCADO' && (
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

      {/* PUBLIC ROUTE: / */}
      {route === 'catalogo' && (
        <CitizenCatalogView
          items={catalogItems}
          loading={loadingPublicCatalog && (!profile || loadingAuthPublications)}
          isAuthenticated={Boolean(profile)}
          canSeedSamples={Boolean(business)}
          onSeedSamples={business ? handleSeedSamples : undefined}
          onOpenDetail={handleOpenDetail}
          onRequireAuthForReserve={handleRequireAuthForReserve}
          resumedReserveDraft={resumedReserveDraft}
          onClearResumedReserveDraft={handleClearResumedReserveDraft}
          onConfirmReservation={handleConfirmReservation}
        />
      )}

      {/* PUBLIC ROUTE: /publicacion/:id */}
      {route === 'publicacion' && (
        <PublicationDetailView
          item={directDetailItem}
          loading={loadingDetail}
          isAuthenticated={Boolean(profile)}
          resumedQuantity={
            resumedReserveDraft && resumedReserveDraft.item.id === parsedLoc.publicationId
              ? resumedReserveDraft.quantity
              : null
          }
          onClearResumedDraft={handleClearResumedReserveDraft}
          onBackToCatalog={handleBackToCatalog}
          onRequireAuthForReserve={handleRequireAuthForReserve}
          onConfirmReservation={handleConfirmReservation}
        />
      )}

      {/* PRIVATE ROUTE: /mis-reservas */}
      {route === 'reservas' && profile && (
        <ReservationsView
          role={profile.rol}
          reservations={reservations}
          onConfirmPickup={handleConfirmPickup}
          onCancelReservation={handleCancelReservation}
        />
      )}

      {/* PRIVATE ROUTE: /impacto */}
      {route === 'impacto' && profile && (
        <ImpactView
          impact={impact}
          byDistrict={impactByDistrict}
          loading={loadingImpact}
        />
      )}

      {/* PRIVATE ROUTE (ROLE: comercio): /comercio/* */}
      {route === 'comercio' && profile && profile.rol === 'comercio' && (
        <MerchantPanelView
          user={profile}
          businessId={business?.id}
          activeOffers={merchantOwnPublications}
          pendingPickups={pendingPickups}
          completedPickups={completedPickups}
          loading={loadingMerchantPubs}
          onCreatePublication={handleCreatePublication}
          onSeedSamples={handleSeedSamples}
          onConfirmPickup={handleConfirmPickup}
        />
      )}

      {/* PRIVATE ROUTE (ROLE: organizacion): /organizacion/* */}
      {route === 'olla' && profile && profile.rol === 'organizacion' && (
        <OllaPanelView
          user={profile}
          donations={donationItems}
          activeReservations={pendingPickups}
          historyReservations={completedPickups}
          loading={loadingAuthPublications}
          onReserveDonation={handleReserveDonation}
          onConfirmReception={handleConfirmPickup}
        />
      )}

      {/* PRIVATE ROUTE (ROLE: admin): /admin/* */}
      {route === 'admin' && profile && isAdmin && (
        <AdminPanelView
          impact={impact}
          entities={managedEntities}
          loading={loadingEntities}
          padronStats={padronStats}
          loadingPadron={loadingPadron}
          aiLogs={aiLogs}
          loadingAiLogs={loadingAiLogs}
          onToggleEntityStatus={handleToggleEntityStatus}
          onImportMidisPadron={handleImportMidisPadron}
          onLookupMidisCode={lookupMidisOllaByCode}
          onReleaseMidisCode={handleReleaseMidisCode}
        />
      )}
    </AppShell>
  );
}
