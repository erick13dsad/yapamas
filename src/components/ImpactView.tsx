import type { ImpactBreakdown, ImpactMetrics, ImpactRecentEvent } from '../types/yapamas';

interface ImpactViewProps {
  impact: ImpactMetrics;
  byDistrict: Array<{ district: string; kg: number; ratio: number }>;
  breakdown?: ImpactBreakdown;
  recentEvents?: ImpactRecentEvent[];
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  onNavigateToCatalog?: () => void;
}

export function ImpactView({
  impact,
  byDistrict,
  breakdown = { ventasCount: 0, donacionesCount: 0, kgVenta: 0, kgDonacion: 0 },
  recentEvents = [],
  loading = false,
  error = null,
  onRefresh,
  onNavigateToCatalog,
}: ImpactViewProps) {
  const metricCards = [
    {
      label: 'ALIMENTOS RECUPERADOS',
      value: `${impact.kgRescued.toFixed(1)} kg`,
      detail: 'Excedentes rescatados en Lima Metropolitana',
      icon: 'scale',
    },
    {
      label: 'AHORRO CIUDADANO',
      value: `S/ ${impact.citizenSavingsSoles.toFixed(2)}`,
      detail: 'Diferencia entre precio original y recuperativo',
      icon: 'savings',
    },
    {
      label: 'DONACIONES ENTREGADAS',
      value: `${impact.donationsDelivered}`,
      detail: 'Entregas solidarias confirmadas con ollas comunes',
      icon: 'volunteer_activism',
    },
    {
      label: 'RACIONES ESTIMADAS',
      value: `${impact.estimatedRations}`,
      detail: 'Estimación referencial según peso y porciones',
      icon: 'restaurant',
    },
    {
      label: 'BENEFICIARIOS POTENCIALES',
      value: `${impact.potentialBeneficiaries}`,
      detail: 'Personas en ollas comunes validadas con el padrón',
      icon: 'groups',
    },
    {
      label: 'COMERCIOS PARTICIPANTES',
      value: `${impact.participatingBusinesses}`,
      detail: 'Panaderías, mercados y cocinas locales activas',
      icon: 'storefront',
    },
  ];

  const totalModalKg = breakdown.kgVenta + breakdown.kgDonacion;
  const ventaPct = totalModalKg > 0 ? Math.round((breakdown.kgVenta / totalModalKg) * 100) : 0;
  const donacionPct = totalModalKg > 0 ? Math.max(0, 100 - ventaPct) : 0;
  const totalDeliveries = breakdown.ventasCount + breakdown.donacionesCount;

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-lg md:gap-gutter-xl">
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface text-balance">
            Impacto en Lima Metropolitana
          </h1>
          <p className="font-body text-body-md md:text-body-lg text-on-surface-variant max-w-prose">
            Métricas reales calculadas desde Firestore por cada recogida confirmada en
            establecimiento y entrega solidaria a ollas comunes.
          </p>
        </div>

        {onRefresh && (
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="self-start sm:self-auto min-h-[44px] px-gutter-md rounded bg-surface text-primary font-label text-label-sm neu-raised-sm hover:brightness-95 disabled:opacity-60 inline-flex items-center gap-gutter-xs shrink-0"
          >
            <span
              className={`material-symbols-outlined text-title-md ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            >
              refresh
            </span>
            <span>{loading ? 'Actualizando...' : 'Actualizar métricas'}</span>
          </button>
        )}
      </section>

      {error && (
        <div
          role="alert"
          className="p-gutter-md rounded-md bg-surface neu-inset border border-danger flex flex-wrap items-center justify-between gap-gutter-sm"
        >
          <div className="flex items-center gap-gutter-sm min-w-0">
            <span className="material-symbols-outlined text-danger text-title-lg shrink-0" aria-hidden="true">
              error_outline
            </span>
            <p className="font-body text-body-md text-on-surface">{error}</p>
          </div>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="min-h-[38px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary shrink-0"
            >
              Reintentar
            </button>
          )}
        </div>
      )}

      {/* 6 Core Metrics */}
      <section
        aria-label="Indicadores de impacto"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md md:gap-gutter-lg"
      >
        {metricCards.map((card) => (
          <article
            key={card.label}
            className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col justify-between gap-gutter-sm"
          >
            <div className="flex items-center justify-between gap-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant">{card.label}</span>
              <span className="material-symbols-outlined text-primary text-title-lg" aria-hidden="true">
                {card.icon}
              </span>
            </div>
            {loading ? (
              <div className="h-9 w-28 rounded bg-surface-variant animate-pulse" aria-hidden="true" />
            ) : (
              <p className="font-headline text-headline-lg text-primary tabular-nums">
                {card.value}
              </p>
            )}
            <p className="font-body text-body-md text-on-surface-variant">{card.detail}</p>
          </article>
        ))}
      </section>

      {/* Modality Split (Venta Recuperativa vs Donación Solidaria) */}
      <section className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div>
            <h2 className="font-headline text-title-lg text-on-surface">
              Distribución por modalidad de rescate
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Comparativa real entre ventas recuperativas ciudadanas y donaciones a ollas comunes.
            </p>
          </div>
          <span className="font-code text-code-md text-primary tabular-nums">
            {totalDeliveries} {totalDeliveries === 1 ? 'entrega confirmada' : 'entregas confirmadas'}
          </span>
        </div>

        {loading ? (
          <div className="h-16 rounded bg-surface neu-inset animate-pulse" />
        ) : totalModalKg > 0 ? (
          <div className="flex flex-col gap-gutter-sm">
            <div className="h-4 rounded-full bg-surface neu-inset overflow-hidden flex">
              {ventaPct > 0 && (
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{ width: `${ventaPct}%` }}
                  title={`Venta recuperativa: ${ventaPct}%`}
                />
              )}
              {donacionPct > 0 && (
                <div
                  className="h-full bg-success transition-all duration-300"
                  style={{ width: `${donacionPct}%` }}
                  title={`Donación solidaria: ${donacionPct}%`}
                />
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
              <div className="p-gutter-sm rounded bg-surface neu-inset flex items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-xs">
                  <span className="w-3 h-3 rounded-full bg-primary shrink-0" aria-hidden="true" />
                  <span className="font-label text-label-sm text-on-surface">
                    Venta recuperativa ({breakdown.ventasCount})
                  </span>
                </div>
                <span className="font-code text-label-sm text-primary tabular-nums">
                  {breakdown.kgVenta.toFixed(1)} kg · {ventaPct}%
                </span>
              </div>
              <div className="p-gutter-sm rounded bg-surface neu-inset flex items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-xs">
                  <span className="w-3 h-3 rounded-full bg-success shrink-0" aria-hidden="true" />
                  <span className="font-label text-label-sm text-on-surface">
                    Donación a ollas ({breakdown.donacionesCount})
                  </span>
                </div>
                <span className="font-code text-label-sm text-success tabular-nums">
                  {breakdown.kgDonacion.toFixed(1)} kg · {donacionPct}%
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
            <p className="font-body text-body-md text-on-surface-variant">
              Todavía no hay recogidas confirmadas. Cuando un comercio valide un código de recogida,
              la distribución entre ventas y donaciones aparecerá aquí al instante.
            </p>
            {onNavigateToCatalog && (
              <button
                type="button"
                onClick={onNavigateToCatalog}
                className="min-h-[40px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary shrink-0"
              >
                Explorar catálogo
              </button>
            )}
          </div>
        )}
      </section>

      {/* District Breakdown, Recent Activity & ODS Alignment */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch">
        <article className="lg:col-span-7 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
          <h2 className="font-headline text-title-lg text-on-surface">
            Rescate acumulado por distrito
          </h2>
          {loading ? (
            <div className="flex flex-col gap-gutter-sm">
              <div className="h-10 rounded bg-surface neu-inset animate-pulse" />
              <div className="h-10 rounded bg-surface neu-inset animate-pulse" />
              <div className="h-10 rounded bg-surface neu-inset animate-pulse" />
            </div>
          ) : byDistrict.length > 0 ? (
            <div className="flex flex-col gap-gutter-md">
              {byDistrict.map((row) => (
                <div key={row.district} className="flex flex-col gap-gutter-xs">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-title text-title-md text-on-surface">{row.district}</span>
                    <span className="font-code text-code-md text-primary tabular-nums">
                      {row.kg.toFixed(1)} kg
                    </span>
                  </div>
                  <div className="h-3 rounded-full bg-surface neu-inset overflow-hidden">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{ width: `${row.ratio}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="font-body text-body-md text-on-surface-variant">
              Aún no se registran entregas confirmadas por distrito. Al validar un código de
              recogida en tienda, el impacto se acumulará aquí automáticamente.
            </p>
          )}
        </article>

        <article className="lg:col-span-5 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col justify-between gap-gutter-md">
          <div className="flex flex-col gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-on-surface">
              Entregas recientes registradas
            </h2>
            {loading ? (
              <div className="h-28 rounded bg-surface neu-inset animate-pulse" />
            ) : recentEvents.length > 0 ? (
              <ul className="flex flex-col gap-gutter-xs max-h-64 overflow-y-auto">
                {recentEvents.map((ev) => (
                  <li
                    key={ev.id}
                    className="p-gutter-sm rounded bg-surface neu-inset flex items-center justify-between gap-gutter-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-gutter-xs flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded-full font-label text-[11px] ${
                            ev.tipo === 'DONACION'
                              ? 'bg-success text-on-success'
                              : 'bg-primary text-on-primary'
                          }`}
                        >
                          {ev.tipo === 'DONACION' ? 'Donación' : 'Venta'}
                        </span>
                        <span className="font-title text-label-lg text-on-surface truncate">
                          {ev.distrito}
                        </span>
                      </div>
                      <p className="font-code text-[11px] text-on-surface-variant pt-0.5">
                        {ev.fechaLabel}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-code text-label-sm text-primary tabular-nums">
                        {ev.kg.toFixed(1)} kg
                      </p>
                      <p className="font-body text-[11px] text-on-surface-variant tabular-nums">
                        {ev.tipo === 'DONACION'
                          ? `~${ev.racionesEstimadas} raciones`
                          : `Ahorro S/ ${ev.ahorro.toFixed(2)}`}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="font-body text-body-md text-on-surface-variant">
                Las entregas confirmadas aparecerán en esta bitácora en tiempo real con su distrito,
                peso y ahorro o raciones estimadas.
              </p>
            )}
          </div>

          <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-primary">TRAZABILIDAD Y ODS</span>
            <p className="font-title text-title-md text-on-surface">
              ODS 2 Hambre Cero · ODS 12 Consumo Responsable
            </p>
            <p className="font-body text-label-sm text-on-surface-variant">
              Recogida directa en establecimiento, sin delivery ni cálculo especulativo de huella de
              carbono.
            </p>
          </div>
        </article>
      </section>
    </main>
  );
}
