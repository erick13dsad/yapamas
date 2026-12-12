import type { ImpactMetrics } from '../types/yapamas';

interface ImpactViewProps {
  impact: ImpactMetrics;
  byDistrict: Array<{ district: string; kg: number; ratio: number }>;
  loading?: boolean;
}

export function ImpactView({ impact, byDistrict, loading }: ImpactViewProps) {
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

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-lg md:gap-gutter-xl">
      <section className="flex flex-col gap-gutter-xs">
        <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface text-balance">
          Impacto en Lima Metropolitana
        </h1>
        <p className="font-body text-body-md md:text-body-lg text-on-surface-variant max-w-prose">
          Métricas reales calculadas desde Firestore por cada recogida confirmada en establecimiento
          y entrega solidaria a ollas comunes.
        </p>
      </section>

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
            <p className="font-headline text-headline-lg text-primary tabular-nums">
              {loading ? '...' : card.value}
            </p>
            <p className="font-body text-body-md text-on-surface-variant">{card.detail}</p>
          </article>
        ))}
      </section>

      {/* District Breakdown & ODS Alignment */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch">
        <article className="lg:col-span-7 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
          <h2 className="font-headline text-title-lg text-on-surface">
            Rescate acumulado por distrito
          </h2>
          {byDistrict.length > 0 ? (
            <div className="flex flex-col gap-gutter-md">
              {byDistrict.map((row) => (
                <div key={row.district} className="flex flex-col gap-gutter-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-title text-title-md text-on-surface">{row.district}</span>
                    <span className="font-code text-code-md text-primary tabular-nums">
                      {row.kg.toFixed(1)} kg
                    </span>
                  </div>
                  <div className="h-3 rounded-full bg-surface neu-inset overflow-hidden">
                    <div
                      className="h-full rounded-full bg-primary"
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
              Trazabilidad y compromiso
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Yapamas conecta comercios con ciudadanos y ollas comunes validadas en el padrón
              MIDIS. No realizamos cálculo de huella de carbono ni intermediación logística: toda
              recogida es directa en local.
            </p>
          </div>
          <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-primary">ALINEACIÓN ODS</span>
            <p className="font-title text-title-md text-on-surface">
              ODS 2 Hambre Cero · ODS 12 Producción y Consumo Responsables
            </p>
          </div>
        </article>
      </section>
    </main>
  );
}
