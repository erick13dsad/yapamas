import React, { useEffect, useRef, useState } from 'react';
import type { AppRoute, UserProfile, UserRole } from '../types/yapamas';

interface AppShellProps {
  route: AppRoute;
  user: UserProfile | null;
  activeViewRole: UserRole;
  grantedRoles: UserRole[];
  pendingCount: number;
  donationsCount: number;
  unreadNotificationsCount: number;
  onNavigate: (route: AppRoute) => void;
  onOpenLogin: () => void;
  onOpenNotifications: () => void;
  onOpenAssistant?: () => void;
  onSelectViewRole: (role: UserRole) => void;
  onSignOut: () => Promise<void>;
  children: React.ReactNode;
}

const ROLE_LABELS: Record<UserRole, { label: string; icon: string }> = {
  ciudadano: { label: 'Ciudadano', icon: 'person' },
  empresa: { label: 'Empresa', icon: 'storefront' },
  organizacion: { label: 'Olla común', icon: 'volunteer_activism' },
  admin: { label: 'Admin', icon: 'admin_panel_settings' },
};

export function AppShell({
  route,
  user,
  activeViewRole,
  grantedRoles,
  pendingCount,
  donationsCount,
  unreadNotificationsCount,
  onNavigate,
  onOpenLogin,
  onOpenNotifications,
  onOpenAssistant,
  onSelectViewRole,
  onSignOut,
  children,
}: AppShellProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    if (menuOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const isAuthScreen = route === 'login' || route === 'registro';
  if (isAuthScreen) {
    return <>{children}</>;
  }

  const brandConfig: Record<
    UserRole,
    { icon: string; title: string; subtitle: string; mobileTitle: string; mobileSub: string }
  > = {
    ciudadano: {
      icon: 'eco',
      title: 'Yapamas',
      subtitle: 'Lima Metropolitana · Venta recuperativa',
      mobileTitle: 'Yapamas',
      mobileSub: `${user?.distrito || 'Lima'} · Venta recuperativa`,
    },
    empresa: {
      icon: 'storefront',
      title: 'Yapamas Empresa',
      subtitle: `${user?.comercioNombre || 'Mi Empresa'} · ${user?.distrito || 'Lima'}`,
      mobileTitle: user?.comercioNombre || 'Mi Empresa',
      mobileSub: `Empresa activa · ${user?.distrito || 'Lima'}`,
    },
    organizacion: {
      icon: 'volunteer_activism',
      title: 'Yapamas Olla Común',
      subtitle: `${user?.ollaNombre || 'Olla Común'} · ${user?.distrito || 'Lima'}`,
      mobileTitle: user?.ollaNombre || 'Olla Común',
      mobileSub: `${user?.ollaCodigo || 'Padrón MIDIS'} · ${user?.distrito || 'Lima'}`,
    },
    admin: {
      icon: 'admin_panel_settings',
      title: 'Yapamas Admin',
      subtitle: 'Lima Metropolitana · Supervisión e impacto',
      mobileTitle: 'Yapamas Admin',
      mobileSub: 'Control e impacto',
    },
  };

  const brand = user ? brandConfig[activeViewRole] : brandConfig.ciudadano;

  const navItemsByRole: Record<
    UserRole,
    Array<{ id: AppRoute; label: string; mobileLabel: string; icon: string }>
  > = {
    ciudadano: [
      { id: 'catalogo', label: 'Catálogo', mobileLabel: 'Catálogo', icon: 'storefront' },
      { id: 'reservas', label: 'Mis reservas', mobileLabel: 'Reservas', icon: 'receipt_long' },
      { id: 'impacto', label: 'Impacto', mobileLabel: 'Impacto', icon: 'monitoring' },
    ],
    empresa: [
      { id: 'comercio', label: 'Publicar', mobileLabel: 'Publicar', icon: 'add_box' },
      {
        id: 'reservas',
        label: `Entregas (${pendingCount})`,
        mobileLabel: 'Entregas',
        icon: 'qr_code_scanner',
      },
      { id: 'impacto', label: 'Impacto', mobileLabel: 'Impacto', icon: 'monitoring' },
    ],
    organizacion: [
      {
        id: 'olla',
        label: `Donaciones (${donationsCount})`,
        mobileLabel: 'Donaciones',
        icon: 'notifications_active',
      },
      { id: 'reservas', label: 'Mis reservas', mobileLabel: 'Reservas', icon: 'fact_check' },
      { id: 'impacto', label: 'Impacto', mobileLabel: 'Impacto', icon: 'monitoring' },
    ],
    admin: [
      { id: 'admin', label: 'Supervisión', mobileLabel: 'Control', icon: 'admin_panel_settings' },
      { id: 'impacto', label: 'Impacto', mobileLabel: 'Impacto', icon: 'monitoring' },
      { id: 'catalogo', label: 'Catálogo', mobileLabel: 'Catálogo', icon: 'storefront' },
    ],
  };

  // Unauthenticated visitors only see the public catalog (never empresa/organizacion/admin)
  const navItems = user
    ? navItemsByRole[activeViewRole]
    : [{ id: 'catalogo' as AppRoute, label: 'Catálogo', mobileLabel: 'Catálogo', icon: 'storefront' }];

  return (
    <div className="min-h-screen flex flex-col pb-24 md:pb-0">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 bg-surface border-b border-outline-variant">
        <div className="max-w-7xl mx-auto px-gutter-md md:px-page-margin py-gutter-sm md:py-gutter-md flex items-center justify-between gap-gutter-sm md:gap-gutter-md">
          {/* Brand */}
          <button
            type="button"
            onClick={() => onNavigate(navItems[0].id)}
            className="flex items-center gap-gutter-sm md:gap-gutter-md text-left min-w-0 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 rounded"
          >
            <div className="w-10 h-10 md:w-11 md:h-11 rounded bg-primary text-on-primary flex items-center justify-center neu-primary shrink-0">
              <span className="material-symbols-outlined text-title-lg md:text-headline-md" aria-hidden="true">
                {brand.icon}
              </span>
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-headline text-title-md md:text-title-lg text-on-surface truncate">
                <span className="md:hidden">{brand.mobileTitle}</span>
                <span className="hidden md:inline">{brand.title}</span>
              </span>
              <span className="font-body text-label-sm text-on-surface-variant truncate">
                <span className="md:hidden">{brand.mobileSub}</span>
                <span className="hidden md:inline">{brand.subtitle}</span>
              </span>
            </div>
          </button>

          {/* Desktop Navigation */}
          <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-gutter-sm">
            {navItems.map((item) => {
              const active =
                route === item.id || (item.id === 'catalogo' && route === 'publicacion');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[44px] px-gutter-md py-gutter-sm rounded font-label text-label-lg inline-flex items-center gap-gutter-xs whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 ${
                    active
                      ? 'bg-surface text-primary neu-inset'
                      : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Status + Login CTA (Guest) OR User Menu (Signed-in) */}
          <div className="flex items-center gap-gutter-xs sm:gap-gutter-sm relative shrink-0" ref={menuRef}>
            {!user ? (
              <button
                type="button"
                onClick={onOpenLogin}
                className="min-h-[44px] px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-sm md:text-label-lg neu-primary inline-flex items-center gap-gutter-xs whitespace-nowrap hover:brightness-110 active:scale-[0.98]"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  login
                </span>
                <span className="sm:hidden">Ingresar</span>
                <span className="hidden sm:inline">Iniciar sesión / Registrarse</span>
              </button>
            ) : (
              <>
                {activeViewRole === 'ciudadano' && (
                  <div className="hidden lg:inline-flex min-h-[40px] px-gutter-md py-gutter-xs rounded-full bg-surface neu-raised-sm items-center gap-gutter-xs">
                    <span className="material-symbols-outlined text-primary text-title-md" aria-hidden="true">
                      location_on
                    </span>
                    <span className="font-label text-label-lg text-on-surface whitespace-nowrap">
                      {user.distrito}
                    </span>
                  </div>
                )}

                {activeViewRole === 'empresa' && (
                  <span className="hidden lg:inline-flex h-8 items-center gap-gutter-xs px-gutter-md rounded-full bg-surface text-primary border border-outline-variant font-label text-label-sm neu-raised-sm whitespace-nowrap">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                      verified
                    </span>
                    <span>Empresa activa</span>
                  </span>
                )}

                {activeViewRole === 'organizacion' && (
                  <span className="hidden lg:inline-flex h-8 items-center gap-gutter-xs px-gutter-md rounded-full bg-success text-on-success font-label text-label-sm whitespace-nowrap">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                      verified
                    </span>
                    <span>Validada · Padrón MIDIS</span>
                  </span>
                )}

                {onOpenAssistant && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenAssistant();
                    }}
                    aria-label="Abrir asistente IA de Yapamas"
                    className="min-w-[44px] h-11 px-gutter-xs xl:px-gutter-sm inline-flex items-center justify-center gap-gutter-xs rounded-full xl:rounded bg-surface text-primary neu-raised-sm hover:brightness-95 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
                    title="Asistente IA (limitado por rol)"
                  >
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      auto_awesome
                    </span>
                    <span className="hidden xl:inline font-label text-label-sm whitespace-nowrap">
                      Asistente
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenNotifications();
                  }}
                  aria-label={
                    unreadNotificationsCount > 0
                      ? `Notificaciones (${unreadNotificationsCount} sin leer)`
                      : 'Notificaciones'
                  }
                  className="relative w-11 h-11 inline-flex items-center justify-center rounded-full bg-surface text-on-surface neu-raised-sm hover:text-primary focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
                >
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    {unreadNotificationsCount > 0 ? 'notifications_active' : 'notifications'}
                  </span>
                  {unreadNotificationsCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-danger text-on-danger font-code text-[11px] font-semibold inline-flex items-center justify-center tabular-nums">
                      {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  aria-expanded={menuOpen}
                  aria-label="Menú de cuenta"
                  className="w-11 h-11 inline-flex items-center justify-center rounded-full bg-surface text-on-surface neu-raised-sm hover:text-primary focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 overflow-hidden"
                >
                  {user.fotoUrl ? (
                    <img
                      src={user.fotoUrl}
                      alt={user.nombre}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      person
                    </span>
                  )}
                </button>

                {menuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-14 w-72 p-gutter-md rounded-md bg-surface neu-raised border border-outline-variant flex flex-col gap-gutter-sm z-50"
                  >
                    <div className="pb-gutter-sm border-b border-outline-variant flex flex-col gap-gutter-xs">
                      <span className="font-title text-title-md text-on-surface truncate">{user.nombre}</span>
                      <span className="font-body text-label-sm text-on-surface-variant truncate">{user.email}</span>
                      <span className="font-code text-label-sm text-primary uppercase">
                        Roles: {grantedRoles.join(' + ')}
                      </span>
                    </div>

                    {/* Profile button (for basic edits & "Quiero participar como") */}
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onNavigate('perfil');
                      }}
                      className={`w-full min-h-[40px] px-gutter-sm rounded font-label text-label-sm inline-flex items-center gap-gutter-xs ${
                        route === 'perfil'
                          ? 'bg-primary text-on-primary neu-primary'
                          : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                      }`}
                    >
                      <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                        manage_accounts
                      </span>
                      <span>Mi perfil y participación</span>
                    </button>

                    {/* View switcher ONLY for roles actually granted to this user */}
                    {grantedRoles.length > 1 && (
                      <div className="pt-gutter-xs flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">
                          Cambiar vista (tus roles concedidos)
                        </span>
                        <div className="grid grid-cols-2 gap-gutter-xs">
                          {grantedRoles.map((roleKey) => {
                            const meta = ROLE_LABELS[roleKey];
                            const active = activeViewRole === roleKey;
                            return (
                              <button
                                key={roleKey}
                                type="button"
                                onClick={() => {
                                  onSelectViewRole(roleKey);
                                  setMenuOpen(false);
                                }}
                                className={`min-h-[40px] px-gutter-sm rounded font-label text-label-sm inline-flex items-center gap-gutter-xs ${
                                  active
                                    ? 'bg-primary text-on-primary neu-primary'
                                    : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                                }`}
                              >
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                                  {meta.icon}
                                </span>
                                <span>{meta.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="pt-gutter-sm border-t border-outline-variant flex items-center justify-between gap-gutter-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          void onSignOut();
                        }}
                        className="w-full min-h-[40px] px-gutter-sm rounded bg-surface text-danger font-label text-label-sm neu-raised-sm inline-flex items-center justify-center gap-gutter-xs"
                      >
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                          logout
                        </span>
                        <span>Cerrar sesión</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 flex flex-col">{children}</div>

      {/* Desktop Footer */}
      <footer className="hidden md:block border-t border-outline-variant bg-surface">
        <div className="max-w-7xl mx-auto px-page-margin py-gutter-lg flex items-center justify-between gap-gutter-md">
          <p className="font-body text-body-md text-on-surface-variant">
            Yapamas · Recogida directa en el establecimiento (sin delivery).
          </p>
          <p className="font-code text-code-md text-on-surface-variant tabular-nums">
            ODS 2 Hambre Cero · ODS 12 Consumo Responsable
          </p>
        </div>
      </footer>

      {/* Mobile Sticky Bottom Navigation */}
      <nav
        aria-label="Navegación móvil"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-surface border-t border-outline-variant px-gutter-md py-gutter-xs"
      >
        {user ? (
          <div className="grid grid-cols-3 gap-gutter-xs">
            {navItems.map((item) => {
              const active =
                route === item.id || (item.id === 'catalogo' && route === 'publicacion');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[48px] rounded flex flex-col items-center justify-center gap-gutter-xs ${
                    active ? 'bg-surface text-primary neu-inset' : 'bg-surface text-on-surface'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className="font-label text-label-sm">{item.mobileLabel}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-gutter-xs">
            <button
              type="button"
              onClick={() => onNavigate('catalogo')}
              aria-current={route === 'catalogo' || route === 'publicacion' ? 'page' : undefined}
              className={`min-h-[48px] rounded flex flex-col items-center justify-center gap-gutter-xs ${
                route === 'catalogo' || route === 'publicacion'
                  ? 'bg-surface text-primary neu-inset'
                  : 'bg-surface text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                storefront
              </span>
              <span className="font-label text-label-sm">Catálogo</span>
            </button>
            <button
              type="button"
              onClick={onOpenLogin}
              className="min-h-[48px] rounded bg-surface text-primary flex flex-col items-center justify-center gap-gutter-xs"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                login
              </span>
              <span className="font-label text-label-sm">Ingresar</span>
            </button>
          </div>
        )}
      </nav>
    </div>
  );
}
