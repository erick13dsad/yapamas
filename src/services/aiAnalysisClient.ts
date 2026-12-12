import { auth } from '../firebase';
import type { AiDetectedItemDraft, AiPhotoAnalysisResult } from '../types/yapamas';
import { createAiLogInFirestore } from './yapamasFirestore';

export interface AnalyzePhotoRequest {
  uid: string;
  businessId: string;
  businessName: string;
  businessRubro: string;
  district: string;
  imageFile?: File | null;
  imageUrl?: string;
  audioBlob?: Blob | null;
  contextNote?: string;
}

export interface AnalyzePhotoResponse {
  ok: boolean;
  data?: AiPhotoAnalysisResult;
  error?: string;
  fallbackToManual: boolean;
  logId: string | null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo multimedia.'));
    reader.readAsDataURL(blob);
  });
}

async function resolveImagePayload(
  imageFile?: File | null,
  imageUrl?: string
): Promise<{ base64: string; mimeType: string }> {
  if (imageFile) {
    const base64 = await blobToBase64(imageFile);
    return {
      base64,
      mimeType: imageFile.type || 'image/jpeg',
    };
  }

  if (imageUrl) {
    const res = await fetch(imageUrl);
    if (!res.ok) {
      throw new Error('No se pudo leer la fotografía seleccionada para el análisis.');
    }
    const blob = await res.blob();
    const base64 = await blobToBase64(blob);
    return {
      base64,
      mimeType: blob.type || 'image/jpeg',
    };
  }

  throw new Error('Selecciona o toma una fotografía antes de analizar con Gemini.');
}

interface ApiSuccessBody {
  ok: true;
  model: string;
  latencyMs: number;
  tieneAudio: boolean;
  resumenGeneral: string;
  transcripcionAudio: string;
  pesoTotalEstimadoKg: number;
  items: AiDetectedItemDraft[];
}

interface ApiErrorBody {
  ok: false;
  fallbackToManual?: boolean;
  error?: string;
  errorDetail?: string;
  model?: string;
  latencyMs?: number;
  tieneAudio?: boolean;
}

export async function analyzeSurplusPhotoWithAI(
  req: AnalyzePhotoRequest
): Promise<AnalyzePhotoResponse> {
  const startedAt = Date.now();
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return {
      ok: false,
      fallbackToManual: false,
      error: 'Debes iniciar sesión para usar el análisis con IA.',
      logId: null,
    };
  }

  const hasAudio = Boolean(req.audioBlob && req.audioBlob.size > 0);

  try {
    const [idToken, imagePayload, audioPayload] = await Promise.all([
      currentUser.getIdToken(),
      resolveImagePayload(req.imageFile, req.imageUrl),
      hasAudio && req.audioBlob
        ? blobToBase64(req.audioBlob).then((base64) => ({
            base64,
            mimeType: req.audioBlob?.type || 'audio/webm',
          }))
        : Promise.resolve(null),
    ]);

    const response = await fetch('/api/ia/analizar-foto', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        imageBase64: imagePayload.base64,
        imageMimeType: imagePayload.mimeType,
        audioBase64: audioPayload?.base64 || '',
        audioMimeType: audioPayload?.mimeType || '',
        contextNote: req.contextNote?.trim() || '',
        businessName: req.businessName,
        businessRubro: req.businessRubro,
        district: req.district,
      }),
    });

    const json = (await response.json().catch(() => ({}))) as ApiSuccessBody | ApiErrorBody;

    if (!response.ok || !json || !json.ok) {
      const errBody = json as ApiErrorBody;
      const errMessage =
        errBody?.error ||
        'No pudimos completar el análisis con Gemini. Usa el formulario manual.';
      const latencyMs = errBody?.latencyMs ?? Date.now() - startedAt;
      const fallback = errBody?.fallbackToManual ?? true;

      const logId = await createAiLogInFirestore({
        uid: req.uid,
        businessId: req.businessId,
        modelo: errBody?.model || 'gemini-4-hydrogen',
        estado: fallback ? 'FALLBACK_MANUAL' : 'ERROR',
        tieneAudio: hasAudio,
        itemsDetectados: 0,
        pesoTotalEstimadoKg: 0,
        latenciaMs: latencyMs,
        errorMensaje: errBody?.errorDetail || errMessage,
      });

      return {
        ok: false,
        fallbackToManual: fallback,
        error: errMessage,
        logId,
      };
    }

    const logId = await createAiLogInFirestore({
      uid: req.uid,
      businessId: req.businessId,
      modelo: json.model || 'gemini-4-hydrogen',
      estado: 'SUCCESS',
      tieneAudio: json.tieneAudio,
      itemsDetectados: json.items.length,
      pesoTotalEstimadoKg: json.pesoTotalEstimadoKg,
      latenciaMs: json.latencyMs,
      errorMensaje: '',
    });

    return {
      ok: true,
      fallbackToManual: false,
      logId,
      data: {
        model: json.model,
        latencyMs: json.latencyMs,
        tieneAudio: json.tieneAudio,
        resumenGeneral: json.resumenGeneral,
        transcripcionAudio: json.transcripcionAudio,
        pesoTotalEstimadoKg: json.pesoTotalEstimadoKg,
        items: json.items,
        logId,
      },
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const errMsg =
      err instanceof Error
        ? err.message
        : 'Error de conexión con el servidor de análisis IA.';

    const logId = await createAiLogInFirestore({
      uid: req.uid,
      businessId: req.businessId,
      modelo: 'gemini-4-hydrogen',
      estado: 'FALLBACK_MANUAL',
      tieneAudio: hasAudio,
      itemsDetectados: 0,
      pesoTotalEstimadoKg: 0,
      latenciaMs: latencyMs,
      errorMensaje: errMsg,
    });

    return {
      ok: false,
      fallbackToManual: true,
      error: `${errMsg} Puedes continuar con el formulario manual.`,
      logId,
    };
  }
}
