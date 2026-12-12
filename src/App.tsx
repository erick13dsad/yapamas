import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminPanelView } from './components/AdminPanelView';
import { AiAssistantDrawer } from './components/AiAssistantDrawer';
import { AppShell } from './components/AppShell';
import { AuthViews } from './components/AuthViews';
import { CitizenCatalogView } from './components/CitizenCatalogView';
import { ImpactView } from './components/ImpactView';
import { MerchantPanelView } from './components/MerchantPanelView';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { OllaPanelView } from './components/OllaPanelView';
import { ProfileView } from './components/ProfileView';
import { PublicationDetailView } from './components/PublicationDetailView';
import { ReservationsView } from './components/ReservationsView';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type { AssistantPublicationDraft } from './services/aiAssistantClient';
import { GMP_QUOTA_DOCS_URL } from './services/googleMapsClient';
import { importMidisPadronInBatches } from './services/midisPadronImporter';
import {
  mapNotificationDoc,
  markAllNotificationsAsReadInFirestore,
  markNotificationAsReadInFirestore,
  notifyDonationPublishedOnServer,
  notifyPublicationEventOnServer,
  notifyReservationEventOnServer,
} from './services/notificationsClient';
import { adminRevokeOrRestoreRoleOnServer } from './services/roleApiClient';
import {
  type BusinessRecord,
  cancelReservationTransaction,
  confirmOrganizationLocationInFirestore,
  confirmPickupTransaction,
  createManualPublicationInFirestore,
  ensureNotificationDirectoriesSynced,
  getPublicPublicationById,
  loadActiveOrganizationsDirectoryForMap,
  loadAdminManagedEntities,
  loadImpactSummary,
  loadMidisPadronStats,
  loadPublicBusinessesForMap,
  loadRecentAiLogs,
  loadUserProfileBundle,
  lookupMidisOllaByCode,
  type ManualPublicationInput,
  type MapBusinessPin,
  type MapOrganizationPin,
  mapPublicationDocToSurplusItem,
  mapReservationDoc,
  migrateLegacyUserRolesInFirestore,
  type OrganizationRecord,
  type RegisterCitizenInput,
  registerCitizenProfileInFirestore,
  releaseMidisCodeClaimInFirestore,
  reservePublicationTransaction,
  signInWithGoogle,
  signOutUser,
  syncPublicProjectionsForSignedInUser,
  updateBasicCitizenProfileInFirestore,
  updatePublicationStatusByMerchant,
} from './services/yapamasFirestore';
import type {
  AiLogRecord,
  AppNotification,
  AppRoute,
  ImpactBreakdown,
  ImpactMetrics,
  ImpactRecentEvent,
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

const EMPTY_BREAKDOWN: ImpactBreakdown = {
  ventasCount: 0,
  donacionesCount: 0,
  kgVenta: 0,
  kgDonacion: 0,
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
  if (cleaned === '/perfil') {
    return { route: 'perfil', publicationId: null, pathname: '/perfil' };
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
    case 'perfil':
      return '/perfil';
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
  if (role === 'empresa') return '/comercio';
  if (role === 'organizacion') return '/organizacion';
  if (role === 'admin') return '/admin';
  return '/';
}

function primaryRoleForAccount(profile: UserProfile, isAdmin: boolean): UserRole {
  if (isAdmin) return 'admin';
  if (profile.roles.includes('empresa')) return 'empresa';
  if (profile.roles.includes('organizacion')) return 'organizacion';
  return 'ciudadano';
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
  if (route === 'perfil' || route === 'reservas' || route === 'impacto') return true;
  if (route === 'comercio') return profile.estado === 'ACTIVO' && profile.roles.includes('empresa');
  if (route === 'olla') return profile.estado === 'ACTIVO' && profile.roles.includes('organizacion');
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
  const [organization, setOrganization] = useState<OrganizationRecord | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [activeViewRole, setActiveViewRole] = useState<UserRole>('ciudadano');
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(
    () => Boolean(typeof window !== 'undefined' && window.__gmpQuotaExceeded)
  );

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
  const [impactBreakdown, setImpactBreakdown] = useState<ImpactBreakdown>(EMPTY_BREAKDOWN);
  const [impactRecentEvents, setImpactRecentEvents] = useState<ImpactRecentEvent[]>([]);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [loadingImpact, setLoadingImpact] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [managedEntities, setManagedEntities] = useState<ManagedEntity[]>([]);
  const [loadingEntities, setLoadingEntities] = useState(false);
  const [padronStats, setPadronStats] = useState<MidisPadronStats | null>(null);
  const [loadingPadron, setLoadingPadron] = useState(false);
  const [aiLogs, setAiLogs] = useState<AiLogRecord[]>([]);
  const [loadingAiLogs, setLoadingAiLogs] = useState(false);

  // Real-time notifications inbox filtered by destino_uid + activeViewRole
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loadingNotifications, setLoadingNotifications] = useState(false);
  const [notificationsError, setNotificationsError] = useState<string | null>(null);
  const [notificationWarning, setNotificationWarning] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  // Role-scoped Gemini AI Assistant drawer & merchant draft handoff
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState<AssistantPublicationDraft | null>(null);

  // Map layers: public businesses & active organizations directory
  const [mapBusinesses, setMapBusinesses] = useState<MapBusinessPin[]>([]);
  const [mapOrganizations, setMapOrganizations] = useState<MapOrganizationPin[]>([]);

  const hasSyncedProjectionRef = useRef<string | null>(null);
  const hasSyncedDirectoriesRef = useRef<string | null>(null);

  // Compute strictly granted roles (NEVER includes roles the user does not have)
  const grantedRoles = useMemo<UserRole[]>(() => {
    if (!profile) return [];
    const list: UserRole[] = [...profile.roles];
    if (isAdmin && !list.includes('admin')) {
      list.push('admin');
    }
    return list;
  }, [profile, isAdmin]);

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

  // Listen for Case A Google Maps Demo Key quota exceeded events
  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  const refreshProfileBundle = useCallback(async (uid: string) => {
    setLoadingProfile(true);
    try {
      const bundle = await loadUserProfileBundle(uid);
      setProfile(bundle.profile);
      setBusiness(bundle.business?.estado === 'ACTIVO' ? bundle.business : null);
      setOrganization(bundle.organization?.estado === 'ACTIVO' ? bundle.organization : null);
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

  // Keep activeViewRole strictly inside grantedRoles (if a role is revoked by admin, immediately drop back to ciudadano!)
  useEffect(() => {
    if (!profile) {
      setActiveViewRole('ciudadano');
      return;
    }
    if (!grantedRoles.includes(activeViewRole)) {
      setActiveViewRole(primaryRoleForAccount(profile, isAdmin));
    }
  }, [profile, isAdmin, grantedRoles, activeViewRole]);

  // Keep activeViewRole synchronized with explicit panel routes
  useEffect(() => {
    if (!profile) return;
    if (route === 'comercio' && grantedRoles.includes('empresa')) {
      setActiveViewRole('empresa');
    } else if (route === 'olla' && grantedRoles.includes('organizacion')) {
      setActiveViewRole('organizacion');
    } else if (route === 'admin' && grantedRoles.includes('admin')) {
      setActiveViewRole('admin');
    }
  }, [route, profile, grantedRoles]);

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
        hasSyncedDirectoriesRef.current = null;
        setProfile(null);
        setBusiness(null);
        setOrganization(null);
        setIsAdmin(false);
        setActiveViewRole('ciudadano');
        setAuthPublications([]);
        setMerchantOwnPublications([]);
        setReservations([]);
        setManagedEntities([]);
        setPadronStats(null);
        setAiLogs([]);
        setNotifications([]);
        setNotificationsOpen(false);
        setAssistantOpen(false);
        setAssistantDraft(null);
      }
    });
    return unsubscribe;
  }, [refreshProfileBundle]);

  // 1b. Live Firestore listener on users/{uid} so admin role revocation takes effect immediately in active sessions
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const unsubscribe = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      (snap) => {
        if (snap.exists()) {
          void refreshProfileBundle(firebaseUser.uid);
        }
      },
      (err) => {
        console.warn('User profile live listener warning:', err);
      }
    );
    return unsubscribe;
  }, [authReady, firebaseUser, refreshProfileBundle]);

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
        setCatalogError(null);
        setLoadingPublicCatalog(false);
      },
      (error) => {
        setLoadingPublicCatalog(false);
        setCatalogError(
          'No pudimos sincronizar el catálogo público en este momento. Verifica tu conexión e intenta recargar.'
        );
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

  // 4. Silent backfill of pre-existing publications into public_publications when empresa/admin logs in
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;
    if (!isAdmin && !profile.roles.includes('empresa')) return;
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

    const orgOrigin =
      organization && Number.isFinite(organization.lat) && Number.isFinite(organization.lng)
        ? { lat: organization.lat, lng: organization.lng }
        : null;

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const mapped = snapshot.docs.map((d) =>
          mapPublicationDocToSurplusItem(d.id, d.data(), profile.distrito, orgOrigin)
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
  }, [authReady, firebaseUser, profile, organization]);

  // 6. Empresa's own publications listener (ONLY when user actually has 'empresa' role)
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile || !profile.roles.includes('empresa')) {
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

  // 7. View-scoped reservations listener (authenticated only)
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;

    const viewingAsEmpresa = activeViewRole === 'empresa' && profile.roles.includes('empresa');
    const field = viewingAsEmpresa ? 'owner_uid' : 'solicitante_uid';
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
  }, [authReady, firebaseUser, profile, activeViewRole]);

  // 7b. Real-time notifications listener filtered by destino_uid AND activeViewRole
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) {
      setNotifications([]);
      setNotificationsError(null);
      setLoadingNotifications(false);
      return;
    }

    setLoadingNotifications(true);
    setNotificationsError(null);
    const q = query(
      collection(db, 'notifications'),
      where('destino_uid', '==', profile.uid),
      where('rol_destino', '==', activeViewRole),
      limit(50)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const mapped = snapshot.docs
          .map((d) => mapNotificationDoc(d.id, d.data()))
          .sort((a, b) => b.creadaEnMs - a.creadaEnMs);
        setNotifications(mapped);
        setNotificationsError(null);
        setLoadingNotifications(false);
      },
      (error) => {
        setLoadingNotifications(false);
        console.error('[Yapamas] Notifications listener error:', error);
        setNotificationsError(
          'No pudimos sincronizar tu buzón de notificaciones. Revisa los permisos o recarga la página.'
        );
      }
    );

    return unsubscribe;
  }, [authReady, firebaseUser, profile, activeViewRole]);

  // 7c. Ensure admin_recipients & organizations_directory projections stay synced
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;
    const isOrg = profile.roles.includes('organizacion');
    if (!isAdmin && !isOrg) return;
    const syncKey = `${profile.uid}:${isAdmin ? 'A' : ''}:${isOrg ? 'O' : ''}`;
    if (hasSyncedDirectoriesRef.current === syncKey) return;
    hasSyncedDirectoriesRef.current = syncKey;
    void ensureNotificationDirectoriesSynced(profile.uid, isAdmin, isOrg);
  }, [authReady, firebaseUser, profile, isAdmin]);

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

    // Authenticated via Google, but hasn't finished citizen registration yet
    if (firebaseUser && !profile) {
      if (route !== 'registro' && route !== 'login') {
        navigateToPath('/registro', true);
      }
      return;
    }

    // Fully authenticated with Firestore profile
    if (profile) {
      const primaryRole = primaryRoleForAccount(profile, isAdmin);
      const defaultPath = defaultPathForRole(primaryRole);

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
          const target = allowed ? pendingAction.returnPath : defaultPath;
          setPendingAction(null);
          navigateToPath(target, true);
          return;
        }
      }

      if (route === 'login' || route === 'registro') {
        setActiveViewRole(primaryRole);
        navigateToPath(defaultPath, true);
        return;
      }

      // Strict role guard on private routes (citizen can NEVER enter /comercio/*, /organizacion/*, or /admin/*)
      if (!canRoleAccessRoute(route, profile, isAdmin)) {
        setActiveViewRole('ciudadano');
        navigateToPath('/', true);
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
    setImpactError(null);
    try {
      const res = await loadImpactSummary();
      setImpact(res.metrics);
      setImpactByDistrict(res.byDistrict);
      setImpactBreakdown(res.breakdown);
      setImpactRecentEvents(res.recentEvents);
    } catch (err) {
      setImpactError(
        err instanceof Error
          ? err.message
          : 'No pudimos cargar las métricas de impacto desde Firestore.'
      );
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
    void loadPublicBusinessesForMap()
      .then(setMapBusinesses)
      .catch((err) => console.error('[Yapamas] Error cargando comercios para el mapa:', err));
  }, [route]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) {
      setMapOrganizations([]);
      return;
    }
    if (profile.roles.includes('empresa') || isAdmin) {
      void loadActiveOrganizationsDirectoryForMap()
        .then(setMapOrganizations)
        .catch((err) => console.error('[Yapamas] Error cargando ollas para el mapa:', err));
    } else {
      setMapOrganizations([]);
    }
  }, [authReady, firebaseUser, profile, isAdmin, route]);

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

  // Derived collections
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
        navigateToPath('/');
        return;
      }
      navigateToPath(targetPath);
    },
    [profile, isAdmin, navigateToPath]
  );

  const handleSelectViewRole = useCallback(
    (nextRole: UserRole) => {
      if (!grantedRoles.includes(nextRole)) return;
      setActiveViewRole(nextRole);
      navigateToPath(defaultPathForRole(nextRole));
    },
    [grantedRoles, navigateToPath]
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

  const handleClearAssistantDraft = useCallback(() => {
    setAssistantDraft(null);
  }, []);

  const handleApplyMerchantDraft = useCallback(
    (draft: AssistantPublicationDraft) => {
      if (!profile || !profile.roles.includes('empresa')) return;
      setAssistantDraft(draft);
      setActiveViewRole('empresa');
      navigateToPath('/comercio');
    },
    [profile, navigateToPath]
  );

  // Auth & Firestore handlers
  const handleGoogleSignIn = async () => {
    setAuthError(null);
    await signInWithGoogle();
  };

  const handleCompleteRegistration = async (input: RegisterCitizenInput) => {
    await registerCitizenProfileInFirestore(input);
    await auth.currentUser?.getIdToken(true);
    await refreshProfileBundle(input.uid);
  };

  const handleSaveBasicProfile = async (input: {
    nombre: string;
    distrito: string;
    fotoUrl: string;
  }) => {
    if (!profile) return;
    await updateBasicCitizenProfileInFirestore(profile.uid, input);
    await refreshProfileBundle(profile.uid);
  };

  const handleRoleGranted = async (newRole: 'empresa' | 'organizacion') => {
    if (!firebaseUser) return;
    await auth.currentUser?.getIdToken(true);
    await refreshProfileBundle(firebaseUser.uid);
    setActiveViewRole(newRole);
    navigateToPath(defaultPathForRole(newRole));
  };

  const handleConfirmOrganizationLocation = async (input: {
    direccion: string;
    lat: number;
    lng: number;
  }) => {
    if (!profile || !profile.roles.includes('organizacion')) return;
    await confirmOrganizationLocationInFirestore(profile.uid, input);
    await refreshProfileBundle(profile.uid);
  };

  const handleSignOut = async () => {
    setPendingAction(null);
    setResumedReserveDraft(null);
    await signOutUser();
    navigateToPath('/', true);
  };

  const reportNotificationIssue = useCallback((context: string, result: { ok: boolean; error?: string }) => {
    if (!result.ok) {
      const msg = result.error || `No se pudo enviar la notificación (${context}).`;
      console.error(`[Yapamas] Notification dispatch failed (${context}):`, msg);
      setNotificationWarning(msg);
    }
  }, []);

  const handleCreatePublication = async (input: ManualPublicationInput) => {
    if (!profile || !profile.roles.includes('empresa') || !business || business.estado !== 'ACTIVO') {
      throw new Error('Solo cuentas con rol empresa activo pueden crear publicaciones.');
    }
    const pubId = await createManualPublicationInFirestore(profile.uid, business, input);
    if (input.modalidad === 'DONACION') {
      const notifyRes = await notifyDonationPublishedOnServer(pubId);
      reportNotificationIssue('donacion-publicada', notifyRes);
    }
  };

  const handleConfirmReservation = async (
    item: SurplusItem,
    quantity: number
  ): Promise<Reservation> => {
    if (!profile) {
      throw new Error('Debes iniciar sesión para reservar.');
    }
    const reservation = await reservePublicationTransaction(item.id, quantity, profile);
    void notifyReservationEventOnServer(reservation.id, 'CREATED').then((res) =>
      reportNotificationIssue('reserva-creada', res)
    );
    return reservation;
  };

  const handleReserveDonation = async (
    item: SurplusItem,
    quantity?: number
  ): Promise<Reservation> => {
    if (!profile || !profile.roles.includes('organizacion')) {
      throw new Error('Solo organizaciones (ollas comunes verificadas) pueden reservar donaciones.');
    }
    const qty = Math.min(
      Math.max(1, quantity ?? Math.max(1, item.availableQty)),
      Math.max(1, item.availableQty)
    );
    const reservation = await reservePublicationTransaction(item.id, qty, profile);
    void notifyReservationEventOnServer(reservation.id, 'CREATED').then((res) =>
      reportNotificationIssue('donacion-reservada', res)
    );
    return reservation;
  };

  const handleConfirmProposedReservation = async (
    item: SurplusItem,
    quantity: number
  ): Promise<Reservation> => {
    if (item.mode === 'DONACION') {
      return handleReserveDonation(item, quantity);
    }
    return handleConfirmReservation(item, quantity);
  };

  const handleConfirmPickup = async (reservationId: string, expectedCode?: string) => {
    if (!profile || !profile.roles.includes('empresa')) {
      throw new Error('Solo la empresa dueña puede confirmar entregas de sus publicaciones.');
    }
    await confirmPickupTransaction(reservationId, expectedCode);
    void notifyReservationEventOnServer(reservationId, 'PICKED_UP').then((res) =>
      reportNotificationIssue('recogida-confirmada', res)
    );
    if (route === 'impacto' || route === 'admin') {
      void refreshImpact();
    }
  };

  const handleCancelReservation = async (reservationId: string) => {
    await cancelReservationTransaction(reservationId);
    void notifyReservationEventOnServer(reservationId, 'CANCELLED').then((res) =>
      reportNotificationIssue('reserva-cancelada', res)
    );
  };

  const handleMerchantPublicationAction = async (
    publicationId: string,
    action: 'EXPIRING_SOON' | 'EXPIRED' | 'CANCELLED'
  ) => {
    if (!profile || !profile.roles.includes('empresa')) return;
    if (action === 'CANCELLED' || action === 'EXPIRED') {
      await updatePublicationStatusByMerchant(publicationId, action);
    }
    const notifyRes = await notifyPublicationEventOnServer(publicationId, action);
    reportNotificationIssue(`publicacion-${action}`, notifyRes);
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    await markNotificationAsReadInFirestore(notificationId);
  };

  const handleMarkAllNotificationsRead = async () => {
    const unreadIds = notifications.filter((n) => !n.leida).map((n) => n.id);
    if (unreadIds.length === 0) return;
    await markAllNotificationsAsReadInFirestore(unreadIds);
  };

  const handleSelectNotification = (item: AppNotification) => {
    if (!item.leida) {
      void markNotificationAsReadInFirestore(item.id);
    }
    setNotificationsOpen(false);

    if (item.tipo === 'NUEVA_SOLICITUD_ROL' && isAdmin) {
      navigateToPath('/admin');
      return;
    }
    if (item.tipo === 'ROL_CONCEDIDO') {
      navigateToPath('/perfil');
      return;
    }
    if (item.tipo === 'NUEVA_DONACION_CERCANA' || item.tipo === 'DONACION_CANCELADA_O_VENCIDA') {
      if (profile?.roles.includes('organizacion')) {
        setActiveViewRole('organizacion');
        navigateToPath('/organizacion');
        return;
      }
    }
    if (item.tipo === 'STOCK_AGOTADO' || item.tipo === 'PUBLICACION_POR_VENCER_O_VENCIDA') {
      if (profile?.roles.includes('empresa')) {
        setActiveViewRole('empresa');
        navigateToPath('/comercio');
        return;
      }
    }
    if (item.reservationId) {
      navigateToPath('/mis-reservas');
      return;
    }
    if (item.publicationId) {
      navigateToPath(`/publicacion/${encodeURIComponent(item.publicationId)}`);
      return;
    }
    navigateToPath('/');
  };

  const handleToggleEntityStatus = async (
    entity: ManagedEntity,
    nextStatus: 'ACTIVO' | 'REVOCADO'
  ) => {
    const targetUid =
      entity.ownerUid ||
      entity.id.replace(/^businesses:/, '').replace(/^organizations:/, '');
    const targetRole: 'empresa' | 'organizacion' =
      entity.type === 'ORGANIZACION' ? 'organizacion' : 'empresa';

    await adminRevokeOrRestoreRoleOnServer({
      targetUid,
      targetRole,
      action: nextStatus === 'REVOCADO' ? 'REVOCAR' : 'REACTIVAR',
    });

    await Promise.all([refreshManagedEntities(), refreshPadronStats()]);
    if (profile && profile.uid === targetUid) {
      await auth.currentUser?.getIdToken(true);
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

  const handleMigrateUserRoles = async () => {
    const summary = await migrateLegacyUserRolesInFirestore();
    await refreshManagedEntities();
    if (profile) {
      await refreshProfileBundle(profile.uid);
    }
    return summary;
  };

  const pendingMessage = useMemo(() => {
    if (!pendingAction) return null;
    if (pendingAction.type === 'reserve') {
      return `Inicia sesión o regístrate para continuar tu reserva de "${pendingAction.item.title}".`;
    }
    return 'Inicia sesión para acceder a esta sección privada de Yapamas.';
  }, [pendingAction]);

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.leida).length,
    [notifications]
  );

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
      activeViewRole={activeViewRole}
      grantedRoles={grantedRoles}
      pendingCount={pendingPickups.length}
      donationsCount={
        donationItems.filter((d) => d.availableQty > 0 && d.status === 'AVAILABLE').length
      }
      unreadNotificationsCount={unreadNotificationsCount}
      onNavigate={handleNavigateRoute}
      onOpenLogin={handleOpenLogin}
      onOpenNotifications={() => setNotificationsOpen(true)}
      onOpenAssistant={profile ? () => setAssistantOpen(true) : undefined}
      onSelectViewRole={handleSelectViewRole}
      onSignOut={handleSignOut}
    >
      {catalogError && route === 'catalogo' && (
        <div className="max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin pt-gutter-md">
          <div
            role="alert"
            className="p-gutter-md rounded-md bg-surface neu-inset border border-danger flex flex-wrap items-center justify-between gap-gutter-sm"
          >
            <div className="flex items-center gap-gutter-sm min-w-0">
              <span className="material-symbols-outlined text-danger text-title-lg shrink-0" aria-hidden="true">
                wifi_off
              </span>
              <p className="font-body text-body-md text-on-surface">{catalogError}</p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[38px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary shrink-0"
            >
              Recargar
            </button>
          </div>
        </div>
      )}

      {gmpQuotaExceeded && (
        <div
          role="alert"
          className="sticky top-0 z-40 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin pt-gutter-sm"
        >
          <div className="p-gutter-sm md:p-gutter-md rounded-md bg-warning text-on-warning flex items-center justify-between gap-gutter-sm shadow-sm">
            <div className="flex items-center gap-gutter-sm min-w-0">
              <span className="material-symbols-outlined text-title-lg shrink-0" aria-hidden="true">
                warning
              </span>
              <p className="font-body text-label-sm md:text-body-md">
                Se alcanzó temporalmente la cuota de Google Maps Platform. Puedes seguir usando la
                lista del catálogo y tus paneles sin interrupciones, o revisar la{' '}
                <a
                  href={GMP_QUOTA_DOCS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-label"
                >
                  guía de cuotas de Google Maps en AI Studio
                </a>
                .
              </p>
            </div>
            <button
              type="button"
              onClick={() => setGmpQuotaExceeded(false)}
              aria-label="Ocultar aviso de cuota de Google Maps"
              className="w-8 h-8 rounded-full inline-flex items-center justify-center hover:bg-black/10 shrink-0"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                close
              </span>
            </button>
          </div>
        </div>
      )}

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

      {notificationWarning && (
        <div className="max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin pt-gutter-sm">
          <div
            role="status"
            className="p-gutter-sm md:p-gutter-md rounded-md bg-surface neu-inset border border-warning flex items-center justify-between gap-gutter-sm"
          >
            <p className="font-body text-label-sm md:text-body-md text-on-surface">
              Aviso de notificaciones: {notificationWarning}
            </p>
            <button
              type="button"
              onClick={() => setNotificationWarning(null)}
              className="font-label text-label-sm text-primary shrink-0"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}

      {/* PUBLIC ROUTE: / */}
      {route === 'catalogo' && (
        <CitizenCatalogView
          items={catalogItems}
          businesses={mapBusinesses}
          loading={loadingPublicCatalog && (!profile || loadingAuthPublications)}
          isAuthenticated={Boolean(profile)}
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

      {/* PRIVATE ROUTE: /perfil (Citizen profile + "Quiero participar como") */}
      {route === 'perfil' && profile && (
        <ProfileView
          user={profile}
          isAdmin={isAdmin}
          onSaveBasicProfile={handleSaveBasicProfile}
          onRoleGranted={handleRoleGranted}
        />
      )}

      {/* PRIVATE ROUTE: /mis-reservas */}
      {route === 'reservas' && profile && (
        <ReservationsView
          role={activeViewRole}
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
          breakdown={impactBreakdown}
          recentEvents={impactRecentEvents}
          loading={loadingImpact}
          error={impactError}
          onRefresh={() => void refreshImpact()}
          onNavigateToCatalog={() => handleNavigateRoute('catalogo')}
        />
      )}

      {/* PRIVATE ROUTE (ROLE: empresa): /comercio/* */}
      {route === 'comercio' && profile && profile.roles.includes('empresa') && (
        <MerchantPanelView
          user={profile}
          businessId={business?.id}
          business={business}
          organizations={mapOrganizations}
          activeOffers={merchantOwnPublications}
          pendingPickups={pendingPickups}
          completedPickups={completedPickups}
          loading={loadingMerchantPubs}
          assistantDraft={assistantDraft}
          onClearAssistantDraft={handleClearAssistantDraft}
          onCreatePublication={handleCreatePublication}
          onConfirmPickup={handleConfirmPickup}
          onPublicationAction={handleMerchantPublicationAction}
        />
      )}

      {/* PRIVATE ROUTE (ROLE: organizacion): /organizacion/* */}
      {route === 'olla' && profile && profile.roles.includes('organizacion') && (
        <OllaPanelView
          user={profile}
          organization={organization}
          donations={donationItems}
          businesses={mapBusinesses}
          activeReservations={pendingPickups}
          historyReservations={completedPickups}
          allReservations={reservations}
          loading={loadingAuthPublications}
          onReserveDonation={handleReserveDonation}
          onCancelReservation={handleCancelReservation}
          onConfirmOrganizationLocation={handleConfirmOrganizationLocation}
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
          onMigrateUserRoles={handleMigrateUserRoles}
        />
      )}

      {profile && (
        <NotificationsDrawer
          open={notificationsOpen}
          activeViewRole={activeViewRole}
          notifications={notifications}
          loading={loadingNotifications}
          error={notificationsError}
          onClose={() => setNotificationsOpen(false)}
          onMarkRead={handleMarkNotificationRead}
          onMarkAllRead={handleMarkAllNotificationsRead}
          onSelectNotification={handleSelectNotification}
        />
      )}

      {profile && (
        <AiAssistantDrawer
          open={assistantOpen}
          role={activeViewRole}
          onClose={() => setAssistantOpen(false)}
          onConfirmProposedReservation={handleConfirmProposedReservation}
          onOpenPublicationDetail={handleOpenDetail}
          onApplyMerchantDraft={handleApplyMerchantDraft}
        />
      )}
    </AppShell>
  );
}
