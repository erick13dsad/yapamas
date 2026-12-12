import { useState } from 'react';
import type {
  AiLogRecord,
  ImpactMetrics,
  ManagedEntity,
  MidisImportProgress,
  MidisLookupResult,
  MidisPadronStats,
} from '../types/yapamas';

import type {
  DemoMidisSeedResult,
  RoleMigrationSummary,
} from '../services/yapamasFirestore';

interface AdminPanelViewProps {
  impact: ImpactMetrics;
  entities: ManagedEntity[];
  loading: boolean;
  padronStats: MidisPadronStats | null;
  loadingPadron: boolean;
  aiLogs: AiLogRecord[];
  loadingAiLogs: boolean;
  onToggleEntityStatus: (entity: ManagedEntity, nextStatus: 'ACTIVO' | 'REVOCADO') => Promise<void>;
  onImportMidisPadron: (
    onProgress: (progress: MidisImportProgress) => void
  ) => Promise<{
    totalImported: number;
    totalSkipped: number;
    totalBatches: number;
    preservedClaims: number;
  }>;
  onLookupMidisCode: (code: string) => Promise<MidisLookupResult>;
  onReleaseMidisCode: (codigo: string, orgDocId?: string) => Promise<void>;
  onMigrateUserRoles: () => Promise<RoleMigrationSummary>;
  onSeedDemoMidisOllas?: () => Promise<DemoMidisSeedResult>;
}

export function AdminPanelView({
  impact,
  entities,
  loading,
  padronStats,
  loadingPadron,
  aiLogs,
  loadingAiLogs,
  onToggleEntityStatus,
  onImportMidisPadron,
  onLookupMidisCode,
  onReleaseMidisCode,
  onMigrateUserRoles,
  onSeedDemoMidisOllas,
}: AdminPanelViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [migratingRoles, setMigratingRoles] = useState(false);
  const [seedingDemoOllas, setSeedingDemoOllas] = useState(false);

  // Admin-only 500-batch importer state
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<MidisImportProgress | null>(null);

  // Admin MIDIS code inspector
  const [inspectCode, setInspectCode] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [inspected, setInspected] = useState<MidisLookupResult | null>(null);

  const handleToggle = async (ent: ManagedEntity) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusyId(ent.id);
    const nextStatus: 'ACTIVO' | 'REVOCADO' = ent.status === 'ACTIVO' ? 'REVOCADO' : 'ACTIVO';
    try {
      await onToggleEntityStatus(ent, nextStatus);
      setStatusMsg(
        nextStatus === 'REVOCADO'
          ? `Rol revocado para ${ent.name}. Su cuenta perdió acceso al panel correspondiente y volvió a ciudadano.`
          : `Rol reactivado para ${ent.name}.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos actualizar el rol de esta cuenta.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMigrateRoles = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setMigratingRoles(true);
    try {
      const res = await onMigrateUserRoles();
      setStatusMsg(
        `Migración completada: ${res.totalUsersChecked} usuarios revisados, ${res.migratedUsers} actualizados (${res.keptEmpresa} empresa, ${res.keptOrganizacion} organización, ${res.resetToCiudadanoOnly} solo ciudadano).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos ejecutar la migración de roles.'
      );
    } finally {
      setMigratingRoles(false);
    }
  };

  const handleReleaseCode = async (codigo: string, orgDocId?: string, label?: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusyId(`release:${codigo}`);
    try {
      await onReleaseMidisCode(codigo, orgDocId);
      setStatusMsg(
        `Código ${codigo} liberado en el padrón MIDIS${label ? ` (${label})` : ''}. Ahora puede volver a ser reclamado por un representante autorizado.`
      );
      if (inspected?.record?.codigo_olla_comun === codigo) {
        const refreshed = await onLookupMidisCode(codigo);
        setInspected(refreshed);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos liberar el código en el padrón MIDIS.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRunImport = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setImporting(true);
    setImportProgress(null);
    try {
      const summary = await onImportMidisPadron((progress) => {
        setImportProgress(progress);
      });
      setStatusMsg(
        `Padrón MIDIS importado: ${summary.totalImported.toLocaleString('es-PE')} ollas comunes en ${summary.totalBatches} lotes de 500 (id = codigo_olla_comun, ubigeo como string${summary.preservedClaims > 0 ? `, ${summary.preservedClaims} reclamos preservados` : ''}).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Error durante la importación por lotes del padrón.'
      );
    } finally {
      setImporting(false);
    }
  };

  const handleInspectCode = async () => {
    if (!inspectCode.trim()) return;
    setErrorMsg(null);
    setInspecting(true);
    try {
      const result = await onLookupMidisCode(inspectCode);
      setInspected(result);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos consultar ese código en Firestore.'
      );
    } finally {
      setInspecting(false);
    }
  };

  const handleSeedDemoOllas = async () => {
    if (!onSeedDemoMidisOllas) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setSeedingDemoOllas(true);
    try {
      const res = await onSeedDemoMidisOllas();
      setStatusMsg(
        `Seed de demostración listo: ${res.totalSeeded} ollas comunes de Lima (${res.codes.join(', ')}) cargadas en midis_ollas_padron${res.preservedClaims > 0 ? ` (${res.preservedClaims} reclamos preservados)` : ''}.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos cargar el seed de demostración.'
      );
    } finally {
      setSeedingDemoOllas(false);
    }
  };

  const progressPct =
    importProgress && importProgress.totalDocs > 0
      ? Math.round((importProgress.importedDocs / importProgress.totalDocs) * 100)
      : 0;

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-lg md:gap-gutter-xl">
      <section className="flex flex-col gap-gutter-xs">
        <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface">
          Administración e Impacto
        </h1>
        <p className="font-body text-body-md md:text-body-lg text-on-surface-variant max-w-prose">
          Supervisión en tiempo real de comercios, ollas comunes y padrón MIDIS de Lima Metropolitana.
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
          <span className="font-label text-label-sm text-on-surface-variant">PADRÓN MIDIS</span>
          <p className="font-headline text-headline-md text-primary tabular-nums">
            {loadingPadron ? '...' : (padronStats?.totalImported ?? 0).toLocaleString('es-PE')}
          </p>
        </article>
        <article className="p-gutter-md rounded-md bg-surface neu-raised flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">ENTIDADES ACTIVAS</span>
          <p className="font-headline text-headline-md text-primary tabular-nums">
            {entities.filter((e) => e.status === 'ACTIVO').length} / {entities.length}
          </p>
        </article>
      </section>

      {statusMsg && (
        <p
          className="font-label text-label-sm text-primary p-gutter-sm rounded bg-surface neu-inset"
          role="status"
        >
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p
          className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset"
          role="alert"
        >
          {errorMsg}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Access Management */}
        <section className="lg:col-span-7 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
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
                const releasing = Boolean(
                  ent.codigoOllaComun && busyId === `release:${ent.codigoOllaComun}`
                );
                const orgDocId = ent.id.startsWith('organizations:')
                  ? ent.id.slice('organizations:'.length)
                  : undefined;

                return (
                  <article
                    key={ent.id}
                    className="p-gutter-md rounded bg-surface neu-inset flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md"
                  >
                    <div className="flex flex-col gap-gutter-xs min-w-0">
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

                    <div className="flex items-center gap-gutter-xs shrink-0 flex-wrap">
                      <button
                        type="button"
                        disabled={busy || releasing}
                        onClick={() => void handleToggle(ent)}
                        className={`min-h-[40px] px-gutter-md rounded font-label text-label-sm disabled:opacity-60 ${
                          isActive
                            ? 'bg-surface text-danger neu-raised-sm'
                            : 'bg-primary text-on-primary neu-primary'
                        }`}
                      >
                        {busy ? 'Actualizando...' : isActive ? 'Revocar rol' : 'Reactivar rol'}
                      </button>

                      {ent.type === 'ORGANIZACION' && ent.codigoOllaComun && (
                        <button
                          type="button"
                          disabled={busy || releasing}
                          onClick={() =>
                            void handleReleaseCode(ent.codigoOllaComun!, orgDocId, ent.name)
                          }
                          className="min-h-[40px] px-gutter-sm rounded bg-surface text-on-surface-variant hover:text-primary neu-raised-sm font-label text-label-sm disabled:opacity-60"
                          title="Revoca esta cuenta y libera el código MIDIS para un nuevo representante"
                        >
                          {releasing ? 'Liberando...' : 'Liberar código'}
                        </button>
                      )}
                    </div>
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

        {/* MIDIS Registry Admin Importer & Inspector */}
        <section className="lg:col-span-5 p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-on-surface">
              Padrón MIDIS (Lima Metropolitana)
            </h2>
            <span className="font-code text-label-sm text-primary tabular-nums">
              {(padronStats?.totalImported ?? 0).toLocaleString('es-PE')} / 2,175
            </span>
          </header>

          <p className="font-body text-body-md text-on-surface-variant">
            Importación exclusiva de administrador desde{' '}
            <span className="font-code text-label-sm">ollas_lima_metropolitana.json</span> en lotes
            de 500 documentos (<span className="font-code text-label-sm">id = codigo_olla_comun</span>
            , <span className="font-code text-label-sm">ubigeo</span> y código siempre como string).
          </p>

          {/* Registry Counters */}
          <div className="grid grid-cols-3 gap-gutter-xs">
            <div className="p-gutter-sm rounded bg-surface neu-inset text-center">
              <span className="font-label text-label-sm text-on-surface-variant block">
                IMPORTADAS
              </span>
              <span className="font-headline text-title-lg text-primary tabular-nums">
                {loadingPadron ? '...' : (padronStats?.totalImported ?? 0).toLocaleString('es-PE')}
              </span>
            </div>
            <div className="p-gutter-sm rounded bg-surface neu-inset text-center">
              <span className="font-label text-label-sm text-on-surface-variant block">
                RECLAMADAS
              </span>
              <span className="font-headline text-title-lg text-on-surface tabular-nums">
                {loadingPadron ? '...' : padronStats?.totalClaimed ?? 0}
              </span>
            </div>
            <div className="p-gutter-sm rounded bg-surface neu-inset text-center">
              <span className="font-label text-label-sm text-on-surface-variant block">
                REVOCADAS
              </span>
              <span className="font-headline text-title-lg text-danger tabular-nums">
                {loadingPadron ? '...' : padronStats?.totalRevoked ?? 0}
              </span>
            </div>
          </div>

          {/* Admin-only Batch Import Action */}
          <div className="flex flex-col gap-gutter-xs">
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleRunImport()}
              className="w-full min-h-[44px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-lg neu-primary inline-flex items-center justify-center gap-gutter-xs hover:brightness-110 disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                cloud_upload
              </span>
              <span>
                {importing
                  ? 'Importando lotes de 500...'
                  : (padronStats?.totalImported ?? 0) >= 2175
                  ? 'Re-sincronizar padrón MIDIS (lotes de 500)'
                  : 'Importar padrón MIDIS (2,175 · lotes de 500)'}
              </span>
            </button>

            {importing && importProgress && (
              <div className="p-gutter-sm rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between font-code text-label-sm text-primary tabular-nums">
                  <span>
                    Lote {importProgress.completedBatches} de {importProgress.totalBatches}
                  </span>
                  <span>
                    {importProgress.importedDocs.toLocaleString('es-PE')} /{' '}
                    {importProgress.totalDocs.toLocaleString('es-PE')} ({progressPct}%)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-surface-container overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Code lookup inspector */}
          <div className="flex flex-col gap-gutter-xs pt-gutter-xs border-t border-outline-variant/40">
            <span className="font-label text-label-sm text-on-surface">
              Consultar estado de código en Firestore
            </span>
            <div className="flex gap-gutter-xs">
              <input
                type="text"
                value={inspectCode}
                onChange={(e) => setInspectCode(e.target.value)}
                placeholder="Ej. X1501410001"
                className="flex-1 min-w-0 min-h-[40px] px-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-code text-code-md focus:ring-2 focus:ring-primary"
              />
              <button
                type="button"
                disabled={inspecting}
                onClick={() => void handleInspectCode()}
                className="min-h-[40px] px-gutter-md rounded bg-surface text-primary neu-raised-sm font-label text-label-sm shrink-0 disabled:opacity-60"
              >
                {inspecting ? '...' : 'Verificar'}
              </button>
            </div>

            {inspected && (
              <div className="p-gutter-sm rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-xs flex-wrap">
                  <span className="font-code text-label-sm text-primary">
                    {inspected.record?.codigo_olla_comun || inspectCode.toUpperCase()}
                  </span>
                  <span
                    className={`h-6 inline-flex items-center px-gutter-xs rounded-full font-label text-label-sm ${
                      inspected.status === 'available'
                        ? 'bg-success text-on-success'
                        : 'bg-danger text-on-danger'
                    }`}
                  >
                    {inspected.status === 'available'
                      ? 'Disponible'
                      : inspected.status === 'already_claimed'
                      ? 'Reclamado'
                      : inspected.status === 'revoked'
                      ? 'Revocado'
                      : 'No encontrado'}
                  </span>
                </div>
                {inspected.record ? (
                  <>
                    <p className="font-title text-label-lg text-on-surface">
                      {inspected.record.nombre}
                    </p>
                    <p className="font-body text-label-sm text-on-surface-variant">
                      {inspected.record.distrito} · Ubigeo{' '}
                      <span className="font-code">{inspected.record.ubigeo}</span> ·{' '}
                      {inspected.record.beneficiarios_padron} benef.
                    </p>
                    {(inspected.status === 'already_claimed' || inspected.status === 'revoked') && (
                      <button
                        type="button"
                        disabled={busyId === `release:${inspected.record.codigo_olla_comun}`}
                        onClick={() =>
                          void handleReleaseCode(
                            inspected.record!.codigo_olla_comun,
                            inspected.record!.reclamado_por_uid || undefined,
                            inspected.record!.nombre
                          )
                        }
                        className="mt-gutter-xs min-h-[36px] px-gutter-sm rounded bg-surface text-danger neu-raised-sm font-label text-label-sm"
                      >
                        Liberar código en el padrón
                      </button>
                    )}
                  </>
                ) : (
                  <p className="font-body text-label-sm text-on-surface-variant">
                    {inspected.message}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Firestore Sample Preview */}
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">
              Muestra en Firestore ({padronStats?.sample.length ?? 0} registros)
            </span>
            {loadingPadron ? (
              <div className="h-24 rounded bg-surface neu-inset animate-pulse" />
            ) : padronStats && padronStats.sample.length > 0 ? (
              <div className="flex flex-col gap-gutter-xs max-h-64 overflow-y-auto">
                {padronStats.sample.map((o) => (
                  <div key={o.codigo_olla_comun} className="p-gutter-sm rounded bg-surface neu-inset">
                    <div className="flex items-center justify-between gap-gutter-xs">
                      <span className="font-code text-label-sm text-primary">
                        {o.codigo_olla_comun}
                      </span>
                      <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
                        {o.beneficiarios_padron} benef.
                      </span>
                    </div>
                    <p className="font-title text-label-lg text-on-surface truncate">{o.nombre}</p>
                    <div className="flex items-center justify-between gap-gutter-xs">
                      <p className="font-body text-label-sm text-on-surface-variant">
                        {o.distrito} · Ubigeo <span className="font-code">{o.ubigeo}</span>
                      </p>
                      {(o.reclamado_por_uid || o.revocada_por_admin) && (
                        <span className="font-label text-label-sm text-danger">
                          {o.revocada_por_admin ? 'Revocado' : 'Reclamado'}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="font-body text-label-sm text-on-surface-variant p-gutter-sm rounded bg-surface neu-inset">
                El padrón MIDIS aún no ha sido importado a Firestore. Pulsa el botón superior para
                cargar los 2,175 registros en lotes de 500.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* AI Analysis Audit Logs (ai_logs) */}
      <section className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
        <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-title-lg text-on-surface">
              Registro de análisis con Gemini (ai_logs)
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Auditoría de consultas a <span className="font-code text-label-sm">/api/ia/analizar-foto</span>,{' '}
              <span className="font-code text-label-sm">/api/ia/explicar-donacion</span> y{' '}
              <span className="font-code text-label-sm">/api/ia/asistente</span>.
            </p>
          </div>
          <span className="font-code text-label-sm text-primary tabular-nums">
            {aiLogs.length} registros recientes
          </span>
        </header>

        {loadingAiLogs ? (
          <div className="h-24 rounded bg-surface neu-inset animate-pulse" />
        ) : aiLogs.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-sm">
            {aiLogs.slice(0, 12).map((log) => (
              <article
                key={log.id}
                className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-xs"
              >
                <div className="flex items-center justify-between gap-gutter-xs flex-wrap">
                  <span
                    className={`h-6 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm ${
                      log.estado === 'SUCCESS'
                        ? 'bg-success text-on-success'
                        : log.estado === 'FALLBACK_MANUAL'
                        ? 'bg-warning text-on-warning'
                        : 'bg-danger text-on-danger'
                    }`}
                  >
                    {log.estado}
                  </span>
                  <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
                    {log.latenciaMs} ms
                  </span>
                </div>
                <span className="font-code text-[11px] text-primary">{log.endpoint}</span>
                <p className="font-title text-label-lg text-on-surface">
                  {log.itemsDetectados} {log.itemsDetectados === 1 ? 'ítem' : 'ítems'} · ~
                  {log.pesoTotalEstimadoKg.toFixed(2)} kg
                </p>
                <p className="font-body text-label-sm text-on-surface-variant">
                  {log.modelo} · {log.tieneAudio ? 'Con audio' : 'Solo foto/texto'} ·{' '}
                  {log.publicacionesCreadas} publicados
                </p>
                {log.errorMensaje && (
                  <p className="font-body text-label-sm text-danger truncate" title={log.errorMensaje}>
                    {log.errorMensaje}
                  </p>
                )}
                <span className="font-code text-label-sm text-on-surface-variant">{log.createdAt}</span>
              </article>
            ))}
          </div>
        ) : (
          <p className="font-body text-body-md text-on-surface-variant">
            Aún no hay análisis registrados en <span className="font-code">ai_logs</span>.
          </p>
        )}
      </section>

      {/* Demo Seed & Guided Testing Section */}
      {onSeedDemoMidisOllas && (
        <section className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
          <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <div className="flex flex-col gap-gutter-xs">
              <h2 className="font-headline text-title-lg text-on-surface">
                Seed de demostración (Lima Metropolitana)
              </h2>
              <p className="font-body text-body-md text-on-surface-variant">
                Carga 8 ollas comunes rápidas (<span className="font-code text-label-sm">OC-LIM-001</span> a{' '}
                <span className="font-code text-label-sm">OC-LIM-008</span>) mezclando coordenadas exactas
                y ubicaciones aproximadas para probar el registro de ollas, geocodificación y priorización
                de donaciones sin importar los 2,175 registros completos.
              </p>
            </div>
            <button
              type="button"
              disabled={seedingDemoOllas}
              onClick={() => void handleSeedDemoOllas()}
              className="min-h-[44px] px-gutter-lg rounded bg-primary text-on-primary font-label text-label-lg neu-primary inline-flex items-center gap-gutter-xs hover:brightness-110 disabled:opacity-60 shrink-0"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                dataset
              </span>
              <span>
                {seedingDemoOllas ? 'Cargando seed demo...' : 'Cargar 8 ollas demo en padrón'}
              </span>
            </button>
          </header>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
            <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-primary">
                CÓDIGOS CON UBICACIÓN CONFIRMADA
              </span>
              <p className="font-code text-label-sm text-on-surface">
                OC-LIM-001 (Surquillo) · OC-LIM-002 (Miraflores) · OC-LIM-005 (Ate) · OC-LIM-007 (Lince)
              </p>
            </div>
            <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-warning">
                CÓDIGOS CON UBICACIÓN APROXIMADA (GEOCODING)
              </span>
              <p className="font-code text-label-sm text-on-surface">
                OC-LIM-003 (SJL) · OC-LIM-004 (VES) · OC-LIM-006 (Comas) · OC-LIM-008 (Chorrillos)
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Role Hygiene & Migration Section */}
      <section className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md">
        <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-title-lg text-on-surface">
              Limpieza y migración del modelo de roles (users.roles)
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Deja a todos los usuarios existentes con <span className="font-code">["ciudadano"]</span>{' '}
              salvo quienes tengan un registro activo válido en <span className="font-code">businesses</span>{' '}
              u <span className="font-code">organizations</span>, y elimina el campo legado <span className="font-code">rol</span>.
            </p>
          </div>
          <button
            type="button"
            disabled={migratingRoles}
            onClick={() => void handleMigrateRoles()}
            className="min-h-[44px] px-gutter-lg rounded bg-primary text-on-primary font-label text-label-lg neu-primary inline-flex items-center gap-gutter-xs hover:brightness-110 disabled:opacity-60"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              admin_panel_settings
            </span>
            <span>{migratingRoles ? 'Migrando usuarios...' : 'Ejecutar migración de roles'}</span>
          </button>
        </header>

        <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-xs">
          <p className="font-title text-label-lg text-on-surface">
            Cómo asignar un administrador manualmente (nunca desde la app)
          </p>
          <p className="font-body text-label-sm text-on-surface-variant">
            1. Abre Firebase Console &gt; Firestore Database (<span className="font-code">ai-studio-896af995-eb5d-4301-817b-49f7af9423db</span>).{' '}
            2. En la colección <span className="font-code">admins</span>, crea un documento con ID igual al{' '}
            <span className="font-code">uid</span> del usuario y campo <span className="font-code">granted_at</span> (tipo Timestamp).{' '}
            También puedes ejecutar <span className="font-code">scripts/migrateRoles.ts</span> para limpiar cuentas de prueba.
          </p>
        </div>
      </section>
    </main>
  );
}
