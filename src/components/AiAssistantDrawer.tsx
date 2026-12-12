import { useState } from 'react';
import type { SurplusItem, UserRole } from '../types/yapamas';
import { ResilientImage } from './ResilientImage';

interface AiAssistantDrawerProps {
  open: boolean;
  role: UserRole;
  catalogItems: SurplusItem[];
  donationItems: SurplusItem[];
  onClose: () => void;
  onReserveItem: (item: SurplusItem, qty: number) => void;
  onApplyMerchantDraft: (draftText: string) => void;
}

interface AssistantMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  toolCall?: string;
  cards?: SurplusItem[];
  suggestedDraft?: string;
}

export function AiAssistantDrawer({
  open,
  role,
  catalogItems,
  donationItems,
  onClose,
  onReserveItem,
  onApplyMerchantDraft,
}: AiAssistantDrawerProps) {
  const [query, setQuery] = useState('');
  const [isListening, setIsListening] = useState(false);

  const initialGreeting: Record<UserRole, string> = {
    ciudadano:
      'Hola, soy el asistente de Yapamas. Puedo buscar ofertas por distrito, categoría o precio máximo (ej. "pan barato en Surquillo").',
    comercio:
      'Hola, dime qué excedente tienes hoy por texto o voz (ej. "tengo 30 panes y 8 pasteles, dona los pasteles") y preparo el borrador.',
    organizacion:
      'Hola, puedo listar las donaciones prioritarias cercanas a tu olla común y explicar sus raciones estimadas.',
    admin:
      'Hola, puedo resumir publicaciones activas y donaciones disponibles en Lima Metropolitana.',
  };

  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      id: 'welcome',
      sender: 'assistant',
      text: initialGreeting[role],
    },
  ]);

  if (!open) return null;

  const quickPrompts: Record<UserRole, string[]> = {
    ciudadano: ['Pan hasta S/ 10 en Surquillo', 'Comidas en Miraflores o San Isidro', 'Ofertas de frutas'],
    comercio: ['Tengo 30 panes y 8 pasteles, dona los pasteles', 'Publicar 15 empanadas a mitad de precio'],
    organizacion: ['Listar donaciones cercanas hoy', 'Ver donaciones de panadería'],
    admin: ['Ver ofertas activas en Lima'],
  };

  const runAssistantQuery = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();

    const userMsg: AssistantMessage = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text: trimmed,
    };

    let reply: AssistantMessage;

    if (role === 'comercio') {
      reply = {
        id: `a-${Date.now() + 1}`,
        sender: 'assistant',
        toolCall: 'crear_borrador_publicacion(items, modalidad)',
        text: 'He preparado un borrador a partir de tu instrucción. Revisa las cantidades y confirma antes de publicar (nunca publico automáticamente).',
        suggestedDraft: trimmed,
      };
    } else if (role === 'organizacion') {
      const matched = donationItems.filter((item) => {
        if (lower.includes('pan')) return item.category === 'panaderia';
        if (lower.includes('fruta')) return item.category === 'frutas';
        return item.availableQty > 0;
      });
      reply = {
        id: `a-${Date.now() + 1}`,
        sender: 'assistant',
        toolCall: 'listar_donaciones_cercanas()',
        text: `Encontré ${matched.length} donaciones priorizadas para tu olla común. Puedes reservar directamente desde estas tarjetas:`,
        cards: matched,
      };
    } else {
      const priceMatch = lower.match(/s\/?\s*(\d+)/);
      const maxPrice = priceMatch ? Number(priceMatch[1]) : Infinity;

      const matched = catalogItems.filter((item) => {
        if (item.availableQty <= 0) return false;
        const priceOk = item.recuperativePrice <= maxPrice;
        const catOk =
          (lower.includes('pan') && item.category === 'panaderia') ||
          (lower.includes('fruta') && item.category === 'frutas') ||
          ((lower.includes('comida') || lower.includes('menú') || lower.includes('menu')) &&
            item.category === 'comidas') ||
          ((lower.includes('lácteo') || lower.includes('lacteo') || lower.includes('queso')) &&
            item.category === 'lacteos') ||
          (!lower.includes('pan') &&
            !lower.includes('fruta') &&
            !lower.includes('comida') &&
            !lower.includes('menú') &&
            !lower.includes('menu') &&
            !lower.includes('lácteo') &&
            !lower.includes('lacteo') &&
            !lower.includes('queso'));

        const districtKeywords = ['surquillo', 'miraflores', 'barranco', 'san isidro', 'lince'];
        const mentionedDistricts = districtKeywords.filter((d) => lower.includes(d));
        const districtOk =
          mentionedDistricts.length === 0 ||
          mentionedDistricts.some((d) => item.district.toLowerCase().includes(d));

        return priceOk && catOk && districtOk;
      });

      reply = {
        id: `a-${Date.now() + 1}`,
        sender: 'assistant',
        toolCall: `buscar_publicaciones(${maxPrice < Infinity ? `precio_max=${maxPrice}` : 'filtro_activo'})`,
        text:
          matched.length > 0
            ? `Propongo ${matched.length} opciones disponibles. Elige una tarjeta para reservar con tu código de recogida:`
            : 'No encontré ofertas exactas con ese filtro. Prueba ampliando el precio máximo o cambiando el distrito.',
        cards: matched.slice(0, 3),
      };
    }

    setMessages((prev) => [...prev, userMsg, reply]);
    setQuery('');
  };

  const simulateVoice = () => {
    setIsListening(true);
    setTimeout(() => {
      setIsListening(false);
      const sampleVoice =
        role === 'comercio'
          ? 'Tengo 30 panes y 8 pasteles, dona los pasteles'
          : role === 'organizacion'
          ? 'Listar donaciones cercanas hoy'
          : 'Pan hasta S/ 10 en Surquillo';
      setQuery(sampleVoice);
    }, 600);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="assistant-title"
      className="fixed inset-0 z-50 bg-on-surface/40 flex justify-end"
    >
      <div className="w-full max-w-lg h-full bg-surface neu-raised flex flex-col">
        {/* Header */}
        <header className="px-gutter-lg py-gutter-md border-b border-outline-variant flex items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <div className="w-10 h-10 rounded bg-primary text-on-primary flex items-center justify-center neu-primary">
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                auto_awesome
              </span>
            </div>
            <div className="flex flex-col">
              <h2 id="assistant-title" className="font-headline text-title-lg text-on-surface">
                Asistente Yapamas
              </h2>
              <span className="font-body text-label-sm text-on-surface-variant">
                Propone acciones según tu rol · Tú siempre confirmas
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar asistente"
            className="w-11 h-11 rounded-full bg-surface text-on-surface neu-raised-sm inline-flex items-center justify-center hover:text-primary"
          >
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-gutter-lg flex flex-col gap-gutter-md">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col gap-gutter-sm ${
                msg.sender === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[90%] p-gutter-md rounded-md text-body-md ${
                  msg.sender === 'user'
                    ? 'bg-primary text-on-primary neu-primary'
                    : 'bg-surface text-on-surface neu-inset'
                }`}
              >
                {msg.toolCall && (
                  <p className="font-code text-label-sm text-primary pb-gutter-xs">
                    Función: {msg.toolCall}
                  </p>
                )}
                <p>{msg.text}</p>
              </div>

              {msg.suggestedDraft && (
                <button
                  type="button"
                  onClick={() => {
                    onApplyMerchantDraft(msg.suggestedDraft || '');
                    onClose();
                  }}
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg neu-primary inline-flex items-center gap-gutter-xs"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    edit_note
                  </span>
                  <span>Cargar borrador en formulario</span>
                </button>
              )}

              {msg.cards && msg.cards.length > 0 && (
                <div className="w-full flex flex-col gap-gutter-sm">
                  {msg.cards.map((item) => (
                    <article
                      key={item.id}
                      className="p-gutter-sm rounded-md bg-surface neu-raised-sm flex items-center gap-gutter-sm"
                    >
                      <ResilientImage
                        src={item.imageUrl}
                        alt={item.imageAlt}
                        className="w-16 h-16 rounded-sm object-cover shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <h3 className="font-title text-title-md text-on-surface truncate">
                          {item.title}
                        </h3>
                        <p className="font-body text-label-sm text-on-surface-variant truncate">
                          {item.businessName} · {item.district} ({item.distanceKm} km)
                        </p>
                        <div className="flex items-center gap-gutter-sm pt-gutter-xs">
                          <span className="font-title text-title-md text-primary tabular-nums">
                            {item.mode === 'DONACION' ? 'S/ 0.00' : `S/ ${item.recuperativePrice.toFixed(2)}`}
                          </span>
                          <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
                            {item.pickupWindow}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onReserveItem(item, 1)}
                        className="min-h-[40px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary shrink-0"
                      >
                        Reservar
                      </button>
                    </article>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Quick Prompts + Input */}
        <footer className="p-gutter-md border-t border-outline-variant flex flex-col gap-gutter-sm">
          <div className="flex flex-wrap gap-gutter-xs">
            {quickPrompts[role].map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => runAssistantQuery(prompt)}
                className="min-h-[36px] px-gutter-sm rounded-full bg-surface text-primary font-label text-label-sm neu-raised-sm hover:brightness-95"
              >
                {prompt}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              runAssistantQuery(query);
            }}
            className="flex items-center gap-gutter-sm"
          >
            <button
              type="button"
              onClick={simulateVoice}
              aria-label="Dictar por voz"
              className={`w-11 h-11 rounded-full inline-flex items-center justify-center shrink-0 ${
                isListening
                  ? 'bg-warning text-on-warning neu-raised-sm'
                  : 'bg-surface text-primary neu-raised-sm'
              }`}
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                mic
              </span>
            </button>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isListening ? 'Escuchando instrucción por voz...' : 'Escribe tu consulta en Lima...'
              }
              className="flex-1 min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
            />
            <button
              type="submit"
              className="min-h-[44px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-lg neu-primary shrink-0"
            >
              Enviar
            </button>
          </form>
        </footer>
      </div>
    </div>
  );
}
