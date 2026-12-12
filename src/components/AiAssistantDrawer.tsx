import { useEffect, useRef, useState } from 'react';
import {
  queryRoleAssistant,
  type AssistantCardItem,
  type AssistantProposedAction,
  type AssistantPublicationDraft,
} from '../services/aiAssistantClient';
import type { Reservation, SurplusItem, UserRole } from '../types/yapamas';
import { ResilientImage } from './ResilientImage';

interface AiAssistantDrawerProps {
  open: boolean;
  role: UserRole;
  onClose: () => void;
  onConfirmProposedReservation: (
    item: SurplusItem,
    qty: number
  ) => Promise<Reservation>;
  onOpenPublicationDetail: (item: SurplusItem) => void;
  onApplyMerchantDraft: (draft: AssistantPublicationDraft) => void;
}

interface AssistantMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  toolsUsed?: string[];
  matchedItems?: AssistantCardItem[];
  proposedActions?: AssistantProposedAction[];
  isError?: boolean;
}

const ROLE_META: Record<
  UserRole,
  { label: string; scope: string; greeting: string; quickPrompts: string[] }
> = {
  ciudadano: {
    label: 'Ciudadano',
    scope: 'Búsqueda de ventas · Propuesta de reserva · Mis reservas · Impacto',
    greeting:
      'Hola, soy el asistente de Yapamas. Busco ofertas de venta recuperativa en Lima y puedo proponerte una reserva para que tú la confirmes.',
    quickPrompts: [
      'Busca pan o empanadas hasta S/ 10',
      '¿Cuáles son mis reservas activas?',
      '¿Cuánto alimento hemos rescatado en Lima?',
    ],
  },
  empresa: {
    label: 'Empresa',
    scope: 'Borrador de publicación · Mis publicaciones · Recogidas pendientes · Impacto',
    greeting:
      'Hola, descríbeme tus excedentes de hoy y prepararé un borrador estructurado para que lo revises y confirmes antes de publicar.',
    quickPrompts: [
      'Tengo 12 packs de pan a S/ 8 (antes S/ 16) de 18:30 a 20:30',
      'Prepara una donación de 10 kg de frutas para ollas comunes',
      '¿Qué recogidas pendientes tengo hoy?',
    ],
  },
  organizacion: {
    label: 'Olla común',
    scope: 'Donaciones priorizadas · Propuesta de reserva · Mis reservas · Impacto',
    greeting:
      'Hola, puedo listar las donaciones priorizadas para tu olla común según cercanía y proponerte una reserva para que tú la confirmes.',
    quickPrompts: [
      'Lista las donaciones priorizadas cercanas hoy',
      '¿Hay donaciones de panadería o frutas disponibles?',
      'Resumen de mis reservas de donación',
    ],
  },
  admin: {
    label: 'Admin',
    scope: 'Resumen de plataforma · Métricas de impacto (solo lectura)',
    greeting:
      'Hola, puedo resumir en tiempo real el estado de publicaciones, comercios, ollas comunes e impacto acumulado en Lima Metropolitana.',
    quickPrompts: [
      'Resume el estado actual de la plataforma',
      '¿Qué distritos lideran el rescate de alimentos?',
    ],
  },
};

function toSurplusItem(card: AssistantCardItem): SurplusItem {
  const discountPercent =
    card.mode === 'DONACION'
      ? 100
      : card.originalPrice > 0
      ? Math.round(((card.originalPrice - card.recuperativePrice) / card.originalPrice) * 100)
      : 50;

  return {
    id: card.id,
    businessId: card.id,
    businessName: card.businessName,
    district: card.district,
    address: card.address,
    distanceKm: card.distanceKm ?? 0.8,
    lat: card.lat,
    lng: card.lng,
    title: card.title,
    category: card.category,
    categoryLabel: card.categoryLabel,
    mode: card.mode,
    unit: card.unit,
    totalQty: card.totalQty,
    availableQty: card.availableQty,
    unitWeightG: card.unitWeightG,
    originalPrice: card.originalPrice,
    recuperativePrice: card.recuperativePrice,
    discountPercent,
    pickupWindow: card.pickupWindow,
    imageUrl: card.imageUrl,
    imageAlt: card.title,
    status: card.status,
    estimatedRations: card.estimatedRations,
  };
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function createSpeechRecognition(): BrowserSpeechRecognition | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export function AiAssistantDrawer({
  open,
  role,
  onClose,
  onConfirmProposedReservation,
  onOpenPublicationDetail,
  onApplyMerchantDraft,
}: AiAssistantDrawerProps) {
  const meta = ROLE_META[role];
  const [queryText, setQueryText] = useState('');
  const [sending, setSending] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const [confirmedMap, setConfirmedMap] = useState<Record<string, string>>({});
  const [confirmErrorMap, setConfirmErrorMap] = useState<Record<string, string>>({});
  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      id: `welcome-${role}`,
      sender: 'assistant',
      text: meta.greeting,
    },
  ]);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  // Reset conversation cleanly when the user switches active granted role
  useEffect(() => {
    setMessages([
      {
        id: `welcome-${role}`,
        sender: 'assistant',
        text: ROLE_META[role].greeting,
      },
    ]);
    setConfirmedMap({});
    setConfirmErrorMap({});
    setVoiceNote(null);
  }, [role]);

  useEffect(() => {
    if (open) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, sending]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore teardown errors
      }
    };
  }, []);

  if (!open) return null;

  const runAssistantQuery = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    setVoiceNote(null);
    const userMsg: AssistantMessage = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text: trimmed,
    };

    const historyPayload = messages
      .filter((m) => !m.id.startsWith('welcome-') && !m.isError)
      .slice(-6)
      .map((m) => ({
        role: m.sender === 'user' ? ('user' as const) : ('model' as const),
        text: m.text,
      }));

    setMessages((prev) => [...prev, userMsg]);
    setQueryText('');
    setSending(true);

    try {
      const response = await queryRoleAssistant({
        message: trimmed,
        viewContext: role,
        history: historyPayload,
      });

      const assistantMsg: AssistantMessage = {
        id: `a-${Date.now()}`,
        sender: 'assistant',
        text: response.reply,
        toolsUsed: response.toolsUsed,
        matchedItems: response.matchedItems,
        proposedActions: response.proposedActions,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : 'No pudimos contactar al asistente IA en este momento.';
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: 'assistant',
          text: errMsg,
          isError: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const toggleVoiceDictation = () => {
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    const recognition = createSpeechRecognition();
    if (!recognition) {
      setVoiceNote(
        'Tu navegador no soporta dictado directo por voz; escribe tu consulta en el campo de texto.'
      );
      return;
    }

    setVoiceNote(null);
    recognition.lang = 'es-PE';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setQueryText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => {
      setVoiceNote('No se pudo capturar audio del micrófono. Revisa los permisos o escribe tu consulta.');
      setIsListening(false);
    };
    recognition.onend = () => {
      setIsListening(false);
    };

    try {
      recognitionRef.current = recognition;
      setIsListening(true);
      recognition.start();
    } catch {
      setIsListening(false);
      setVoiceNote('No se pudo iniciar el micrófono.');
    }
  };

  const handleConfirmReservationProposal = async (
    actionKey: string,
    item: AssistantCardItem,
    qty: number
  ) => {
    setConfirmingKey(actionKey);
    setConfirmErrorMap((prev) => {
      const next = { ...prev };
      delete next[actionKey];
      return next;
    });
    try {
      const created = await onConfirmProposedReservation(toSurplusItem(item), qty);
      setConfirmedMap((prev) => ({
        ...prev,
        [actionKey]: `Reserva confirmada · Código ${created.pickupCode}`,
      }));
    } catch (err) {
      setConfirmErrorMap((prev) => ({
        ...prev,
        [actionKey]:
          err instanceof Error ? err.message : 'No pudimos confirmar esta reserva.',
      }));
    } finally {
      setConfirmingKey(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="assistant-title"
      className="fixed inset-0 z-50 bg-on-surface/40 flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg h-full bg-surface neu-raised flex flex-col">
        {/* Header */}
        <header className="px-gutter-md sm:px-gutter-lg py-gutter-md border-b border-outline-variant flex items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <div className="w-10 h-10 rounded bg-primary text-on-primary flex items-center justify-center neu-primary shrink-0">
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                auto_awesome
              </span>
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-gutter-xs flex-wrap">
                <h2 id="assistant-title" className="font-headline text-title-lg text-on-surface">
                  Asistente Yapamas
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-surface text-primary border border-outline-variant font-code text-[11px]">
                  Rol: {meta.label}
                </span>
              </div>
              <span className="font-body text-label-sm text-on-surface-variant truncate">
                {meta.scope}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar asistente"
            className="w-11 h-11 rounded-full bg-surface text-on-surface neu-raised-sm inline-flex items-center justify-center hover:text-primary shrink-0"
          >
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {/* Human-in-the-loop safety strip */}
        <div className="px-gutter-md sm:px-gutter-lg py-2 bg-surface border-b border-outline-variant flex items-center gap-gutter-xs text-label-sm font-body text-on-surface-variant">
          <span className="material-symbols-outlined text-primary text-[16px] shrink-0" aria-hidden="true">
            verified_user
          </span>
          <span>
            Herramientas verificadas en el servidor según tu rol. El asistente solo propone; tú
            siempre confirmas.
          </span>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col gap-gutter-sm ${
                msg.sender === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[92%] p-gutter-md rounded-md text-body-md ${
                  msg.sender === 'user'
                    ? 'bg-primary text-on-primary neu-primary'
                    : msg.isError
                    ? 'bg-surface text-danger border border-danger neu-inset'
                    : 'bg-surface text-on-surface neu-inset'
                }`}
              >
                {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                  <div className="flex flex-wrap gap-1 pb-gutter-xs">
                    {msg.toolsUsed.map((toolName) => (
                      <span
                        key={toolName}
                        className="px-2 py-0.5 rounded bg-surface-variant text-primary font-code text-[11px]"
                      >
                        {toolName}()
                      </span>
                    ))}
                  </div>
                )}
                <p className="whitespace-pre-line">{msg.text}</p>
              </div>

              {/* Explicit Confirmation Proposal Cards */}
              {msg.proposedActions && msg.proposedActions.length > 0 && (
                <div className="w-full flex flex-col gap-gutter-sm">
                  {msg.proposedActions.map((action, idx) => {
                    const actionKey = `${msg.id}-act-${idx}`;
                    if (action.kind === 'PROPOSE_DRAFT_PUBLICATION') {
                      const d = action.draft;
                      const applied = Boolean(confirmedMap[actionKey]);
                      return (
                        <article
                          key={actionKey}
                          className="p-gutter-md rounded-md bg-surface neu-raised border border-primary/40 flex flex-col gap-gutter-xs"
                        >
                          <div className="flex items-center justify-between gap-gutter-xs flex-wrap">
                            <span className="font-label text-label-sm text-primary uppercase">
                              Borrador propuesto ({d.modalidad})
                            </span>
                            <span className="font-code text-label-sm text-on-surface-variant">
                              {d.recogida_desde}–{d.recogida_hasta}
                            </span>
                          </div>
                          <h3 className="font-title text-title-md text-on-surface">
                            {d.producto}
                          </h3>
                          <p className="font-body text-label-sm text-on-surface-variant">
                            {d.cantidad_total} {d.unidad} (~{d.peso_unitario_g} g c/u) ·{' '}
                            {d.modalidad === 'DONACION'
                              ? 'Donación gratuita (S/ 0.00)'
                              : `S/ ${d.precio_recuperativo.toFixed(2)} (antes S/ ${d.precio_original.toFixed(2)} · -${d.descuento_pct}%)`}
                          </p>
                          <button
                            type="button"
                            disabled={applied}
                            onClick={() => {
                              onApplyMerchantDraft(d);
                              setConfirmedMap((prev) => ({
                                ...prev,
                                [actionKey]: 'Borrador cargado en el formulario de publicación.',
                              }));
                              onClose();
                            }}
                            className="mt-1 min-h-[42px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 inline-flex items-center justify-center gap-gutter-xs disabled:opacity-60"
                          >
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                              edit_note
                            </span>
                            <span>
                              {applied
                                ? 'Borrador cargado'
                                : 'Revisar y cargar borrador en formulario'}
                            </span>
                          </button>
                        </article>
                      );
                    }

                    // PROPOSE_RESERVATION
                    const item = action.item;
                    const busy = confirmingKey === actionKey;
                    const doneMsg = confirmedMap[actionKey];
                    const errMsg = confirmErrorMap[actionKey];
                    return (
                      <article
                        key={actionKey}
                        className="p-gutter-md rounded-md bg-surface neu-raised border border-primary/40 flex flex-col gap-gutter-sm"
                      >
                        <div className="flex items-center justify-between gap-gutter-xs">
                          <span className="font-label text-label-sm text-primary uppercase">
                            Propuesta de reserva ({action.modalidad})
                          </span>
                          <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
                            {item.pickupWindow}
                          </span>
                        </div>
                        <div className="flex items-center gap-gutter-sm">
                          <ResilientImage
                            src={item.imageUrl}
                            alt={item.title}
                            className="w-14 h-14 rounded object-cover shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <h3 className="font-title text-title-md text-on-surface truncate">
                              {item.title}
                            </h3>
                            <p className="font-body text-label-sm text-on-surface-variant truncate">
                              {item.businessName} · {item.district}
                            </p>
                            <p className="font-title text-title-md text-primary tabular-nums">
                              {action.modalidad === 'DONACION'
                                ? `S/ 0.00 (${action.quantity} ${item.unit})`
                                : `S/ ${action.totalPrice.toFixed(2)} (${action.quantity} ${item.unit})`}
                            </p>
                          </div>
                        </div>

                        {doneMsg ? (
                          <p className="font-label text-label-sm text-success p-2 rounded bg-surface neu-inset" role="status">
                            {doneMsg}
                          </p>
                        ) : (
                          <div className="flex items-center gap-gutter-xs flex-wrap">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleConfirmReservationProposal(
                                  actionKey,
                                  item,
                                  action.quantity
                                )
                              }
                              className="flex-1 min-h-[42px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
                            >
                              {busy ? 'Confirmando...' : 'Confirmar reserva'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onOpenPublicationDetail(toSurplusItem(item));
                                onClose();
                              }}
                              className="min-h-[42px] px-gutter-sm rounded bg-surface text-primary font-label text-label-sm neu-raised-sm"
                            >
                              Ver detalle
                            </button>
                          </div>
                        )}

                        {errMsg && (
                          <p className="font-label text-label-sm text-danger" role="alert">
                            {errMsg}
                          </p>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}

              {/* Matched Publications List (when no explicit proposal yet) */}
              {msg.matchedItems &&
                msg.matchedItems.length > 0 &&
                (!msg.proposedActions || msg.proposedActions.length === 0) && (
                  <div className="w-full flex flex-col gap-gutter-sm">
                    {msg.matchedItems.map((item) => {
                      const cardKey = `${msg.id}-card-${item.id}`;
                      const doneMsg = confirmedMap[cardKey];
                      const busy = confirmingKey === cardKey;
                      const errMsg = confirmErrorMap[cardKey];
                      const canReserve =
                        (role === 'ciudadano' && item.mode === 'VENTA') ||
                        (role === 'organizacion' && item.mode === 'DONACION');

                      return (
                        <article
                          key={cardKey}
                          className="p-gutter-sm rounded-md bg-surface neu-raised-sm flex flex-col gap-gutter-xs"
                        >
                          <div className="flex items-center gap-gutter-sm">
                            <ResilientImage
                              src={item.imageUrl}
                              alt={item.title}
                              className="w-14 h-14 rounded-sm object-cover shrink-0"
                            />
                            <div className="flex-1 min-w-0">
                              <h3 className="font-title text-title-md text-on-surface truncate">
                                {item.title}
                              </h3>
                              <p className="font-body text-label-sm text-on-surface-variant truncate">
                                {item.businessName} · {item.district}
                                {typeof item.distanceKm === 'number'
                                  ? ` · ${item.distanceKm} km${
                                      item.ubicacionAproximada ? ' (aprox.)' : ''
                                    }`
                                  : ''}
                              </p>
                              <div className="flex items-center gap-gutter-sm pt-0.5 flex-wrap">
                                <span className="font-title text-title-md text-primary tabular-nums">
                                  {item.mode === 'DONACION'
                                    ? 'S/ 0.00'
                                    : `S/ ${item.recuperativePrice.toFixed(2)}`}
                                </span>
                                <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
                                  {item.pickupWindow}
                                </span>
                                {typeof item.priorityScore === 'number' && (
                                  <span className="font-code text-[11px] text-success">
                                    Prioridad {item.priorityScore}/100
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {doneMsg ? (
                            <p className="font-label text-label-sm text-success" role="status">
                              {doneMsg}
                            </p>
                          ) : (
                            <div className="flex items-center justify-end gap-gutter-xs">
                              {item.mode === 'VENTA' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onOpenPublicationDetail(toSurplusItem(item));
                                    onClose();
                                  }}
                                  className="min-h-[36px] px-gutter-sm rounded bg-surface text-primary font-label text-label-sm neu-raised-sm"
                                >
                                  Ver detalle
                                </button>
                              )}
                              {canReserve && item.availableQty > 0 && item.status === 'AVAILABLE' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleConfirmReservationProposal(
                                      cardKey,
                                      item,
                                      item.mode === 'DONACION' ? item.availableQty : 1
                                    )
                                  }
                                  className="min-h-[36px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary disabled:opacity-60"
                                >
                                  {busy ? 'Reservando...' : 'Confirmar reserva'}
                                </button>
                              )}
                            </div>
                          )}
                          {errMsg && (
                            <p className="font-label text-label-sm text-danger" role="alert">
                              {errMsg}
                            </p>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
            </div>
          ))}

          {sending && (
            <div className="self-start p-gutter-md rounded-md bg-surface neu-inset flex items-center gap-gutter-sm">
              <span
                className="material-symbols-outlined text-primary text-title-md animate-spin"
                aria-hidden="true"
              >
                progress_activity
              </span>
              <span className="font-body text-body-md text-on-surface-variant">
                Consultando herramientas de {meta.label} con Gemini...
              </span>
            </div>
          )}
          <div ref={scrollEndRef} />
        </div>

        {/* Quick Prompts + Input */}
        <footer className="p-gutter-md border-t border-outline-variant flex flex-col gap-gutter-sm">
          {voiceNote && (
            <p className="font-body text-label-sm text-warning" role="status">
              {voiceNote}
            </p>
          )}

          <div className="flex flex-wrap gap-gutter-xs">
            {meta.quickPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={sending}
                onClick={() => void runAssistantQuery(prompt)}
                className="min-h-[34px] px-gutter-sm rounded-full bg-surface text-primary font-label text-label-sm neu-raised-sm hover:brightness-95 disabled:opacity-50 text-left"
              >
                {prompt}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAssistantQuery(queryText);
            }}
            className="flex items-center gap-gutter-xs sm:gap-gutter-sm"
          >
            <button
              type="button"
              disabled={sending}
              onClick={toggleVoiceDictation}
              aria-label={isListening ? 'Detener dictado por voz' : 'Dictar por voz'}
              className={`w-11 h-11 rounded-full inline-flex items-center justify-center shrink-0 ${
                isListening
                  ? 'bg-warning text-on-warning neu-raised-sm'
                  : 'bg-surface text-primary neu-raised-sm'
              }`}
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                {isListening ? 'mic_off' : 'mic'}
              </span>
            </button>
            <input
              type="text"
              value={queryText}
              disabled={sending}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder={
                isListening
                  ? 'Escuchando dictado en español...'
                  : 'Escribe tu consulta en Lima...'
              }
              className="flex-1 min-w-0 min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
            />
            <button
              type="submit"
              disabled={sending || !queryText.trim()}
              className="min-h-[44px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-lg neu-primary shrink-0 disabled:opacity-50"
            >
              {sending ? '...' : 'Enviar'}
            </button>
          </form>
        </footer>
      </div>
    </div>
  );
}
