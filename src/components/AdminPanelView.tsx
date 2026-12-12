import { useState } from 'react';
import { MIDIS_OLLAS_MOCK } from '../data/mockData';
import type { ImpactMetrics, ManagedEntity } from '../types/yapamas';

interface AdminPanelViewProps {
  impact: ImpactMetrics;
  entities: ManagedEntity[];
  loading: boolean;
  onToggleEntityStatus: (entityId: string, nextStatus: 'ACTIVO' | 'REVOCADO') => Promise<void>;
}

export function AdminPanelView({
  impact,
  entities,
  loading,
  onToggleEntityStatus,
}: AdminPanelViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleToggle = async (ent: ManagedEntity) => {
    setErrorMsg(null);
    setBusyId(ent.id);
    const nextStatus: 'ACTIVO' | 'REVOCADO' = ent.status === 'ACTIVO' ? 'REVOCADO' : 'ACTIVO';
    try {
      await onToggleEntityStatus(ent.id, nextStatus);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos actualizar el estado de esta cuenta.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-lg md:gap-gutter-xl">
      <section className="flex flex-col gap-gutter-xs">
        <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface">
          Administración e Impacto
        </h1>
        <p className="font-body text-body-md md:text-body-lg text-on-surface-variant max-w-prose">
          Supervisión en tiempo real de comercios y ollas comunes registradas en Firestore.
        </p>
      </section>

      {/* Summary KPIs */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-md">
        <article className="p-gutter-md rounded-md bg-surface neu-raised flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">KG RECUPERADOS</span>
          <p className="font-headline text-headline-md text-primary tabular-nums">
            {impact.kgRescued.toFixed(1)} kg
          </p>
        </article>
        <article className="p-gutter-md rounded-md bg-surface neu-raised flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">AHORRO TOTAL</span>
          <p className="font-headline text-headline-md text-primary tabular-nums">
            S/ {impact.citizenSavingsSoles.toFixed(2)}
          </p>
        </article>
        <article className="p-gutter-md rounded-md bg-surface neu-raised flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">DONACIONES</span>
          <p className="font-headline text-headline-md text-primary tabular-nums">
            {impact.donationsDelivered}
          </p>
        </article>
        <article className="p-gutter-md rounded-md bg-surface neu-raised flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">ENTIDADES ACTIVAS</span>
          <p className="font-headline text-headline-md text-primary tabular-nums">
            {entities.filter((e) => e.status === 'ACTIVO').length} / {entities.length}
          </p>
        </article>
      </section>

      {errorMsg && (
        <p className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset" role="alert">
          {errorMsg}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Access Management */}
        <section className="lg:col-span-8 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-on-surface">
              Control de accesos (Comercios y Ollas Comunes)
            </h2>
            <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
              {entities.length} registros
            </span>
          </header>

          {loading ? (
            <div className="h-32 rounded bg-surface neu-inset animate-pulse" />
          ) : entities.length > 0 ? (
            <div className="flex flex-col gap-gutter-sm">
              {entities.map((ent) => {
                const isActive = ent.status === 'ACTIVO';
                const busy = busyId === ent.id;
                return (
                  <article
                    key={ent.id}
                    className="p-gutter-md rounded bg-surface neu-inset flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md"
                  >
                    <div className="flex flex-col gap-gutter-xs">
                      <div className="flex items-center gap-gutter-sm flex-wrap">
                        <span className="font-title text-title-md text-on-surface">{ent.name}</span>
                        <span className="font-code text-label-sm text-primary">{ent.codeOrRuc}</span>
                        <span
                          className={`h-6 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm ${
                            isActive
                              ? 'bg-success text-on-success'
                              : 'bg-danger text-on-danger'
                          }`}
                        >
                          {ent.status}
                        </span>
                      </div>
                      <p className="font-body text-body-md text-on-surface-variant">
                        {ent.type === 'ORGANIZACION' ? 'Olla común' : 'Comercio'} · {ent.district} ·{' '}
                        {ent.detail}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggle(ent)}
                      className={`min-h-[40px] px-gutter-md rounded font-label text-label-sm shrink-0 disabled:opacity-60 ${
                        isActive
                          ? 'bg-surface text-danger neu-raised-sm'
                          : 'bg-primary text-on-primary neu-primary'
                      }`}
                    >
                      {busy ? 'Actualizando...' : isActive ? 'Revocar acceso' : 'Reactivar'}
                    </button>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="font-body text-body-md text-on-surface-variant">
              Aún no hay comercios u ollas comunes registradas en Firestore.
            </p>
          )}
        </section>

        {/* MIDIS Registry Preview */}
        <section className="lg:col-span-4 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
          <h2 className="font-headline text-title-lg text-on-surface">
            Padrón MIDIS (Muestra)
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Códigos de ollas activas en Lima Metropolitana (ubigeo 1501xx). La importación completa
            por lotes (2,175 ollas) se conecta en la Etapa 3.
          </p>
          <div className="flex flex-col gap-gutter-xs">
            {MIDIS_OLLAS_MOCK.map((o) => (
              <div key={o.codigo_olla_comun} className="p-gutter-sm rounded bg-surface neu-inset">
                <div className="flex items-center justify-between">
                  <span className="font-code text-label-sm text-primary">{o.codigo_olla_comun}</span>
                  <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
                    {o.beneficiarios_padron} benef.
                  </span>
                </div>
                <p className="font-title text-title-md text-on-surface">{o.nombre}</p>
                <p className="font-body text-label-sm text-on-surface-variant">
                  {o.distrito} · Ubigeo {o.ubigeo}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
