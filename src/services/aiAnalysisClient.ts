import { auth } from '../firebase';
import type { AiDetectedItemDraft, AiPhotoAnalysisResult } from '../types/yapamas';
import type { ProcessedImageResult } from '../utils/imageProcessor';
import { createAiLogInFirestore } from './yapamasFirestore';

export interface AnalyzePhotoRequest {
  uid: string;
  businessId: string;
  businessName: string;
  businessRubro: string;
  district: string;
  processedImage?: ProcessedImageResult | null;
  imageFile?: File | null;
  audioBlob?: Blob | null;
  contextNote?: string;
}

export interface AnalyzePhotoResponse {
  ok: boolean;
  data?: AiPhotoAnalysisResult;
  error?: string;
  errorCode?: string;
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
  processedImage?: ProcessedImageResult | null,
  imageFile?: File | null
): Promise<{ base64: string; mimeType: string }> {
  if (processedImage?.base64) {
    return {
      base64: processedImage.base64,
      mimeType: processedImage.mimeType,
    };
  }

  if (imageFile) {
    const base64 = await blobToBase64(imageFile);
    return {
      base64,
      mimeType: imageFile.type || 'image/jpeg',
    };
  }

  throw new Error('Selecciona o toma una fotografía antes de analizar con Gemini.');
}

interface ApiSuccessBody {
  ok: true;
  model: string;
  latencyMs: number;
  tieneAudio: boolean;
  aiLogId?: string | null;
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
  errorCode?: string;
  model?: string;
  latencyMs?: number;
  tieneAudio?: boolean;
  aiLogId?: string | null;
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
      errorCode: 'AUTH_REQUIRED',
      logId: null,
    };
  }

  const hasAudio = Boolean(req.audioBlob && req.audioBlob.size > 0);

  try {
    const [idToken, imagePayload, audioPayload] = await Promise.all([
      currentUser.getIdToken(),
      resolveImagePayload(req.processedImage, req.imageFile),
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

    const json = (await response.json().catch(() => null)) as ApiSuccessBody | ApiErrorBody | null;

    if (!response.ok || !json || !json.ok) {
      const errBody = (json ?? {}) as ApiErrorBody;
      const errMessage =
        response.status === 413
          ? errBody.error ||
            'La imagen o nota de voz es demasiado pesada (HTTP 413). Toma otra foto más liviana.'
          : errBody.error ||
            `No pudimos completar el análisis con Gemini (HTTP ${response.status}).`;
      const latencyMs = errBody.latencyMs ?? Date.now() - startedAt;
      const isAuthFailure = response.status === 401 || response.status === 403;
      const fallback = isAuthFailure ? false : Boolean(errBody.fallbackToManual ?? true);

      let logId = errBody.aiLogId ?? null;
      if (!logId && !isAuthFailure) {
        logId = await createAiLogInFirestore({
          uid: req.uid,
          businessId: req.businessId,
          modelo: errBody.model || 'server',
          estado: errBody.errorCode === 'NO_ITEMS_DETECTED' ? 'FALLBACK_MANUAL' : 'ERROR',
          tieneAudio: hasAudio,
          itemsDetectados: 0,
          pesoTotalEstimadoKg: 0,
          latenciaMs: latencyMs,
          errorMensaje: errBody.errorDetail || errMessage,
        });
      }

      console.error('[/api/ia/analizar-foto] Error:', {
        status: response.status,
        errorCode: errBody.errorCode,
        errorDetail: errBody.errorDetail,
      });

      return {
        ok: false,
        fallbackToManual: fallback,
        error: errMessage,
        errorCode: errBody.errorCode || `HTTP_${response.status}`,
        logId,
      };
    }

    const logId =
      json.aiLogId ??
      (await createAiLogInFirestore({
        uid: req.uid,
        businessId: req.businessId,
        modelo: json.model || 'gemini',
        estado: 'SUCCESS',
        tieneAudio: json.tieneAudio,
        itemsDetectados: json.items.length,
        pesoTotalEstimadoKg: json.pesoTotalEstimadoKg,
        latenciaMs: json.latencyMs,
        errorMensaje: '',
      }));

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
    console.error('[analyzeSurplusPhotoWithAI] Network/client failure:', err);

    const logId = await createAiLogInFirestore({
      uid: req.uid,
      businessId: req.businessId,
      modelo: 'client-network-error',
      estado: 'ERROR',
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
      errorCode: 'NETWORK_ERROR',
      logId,
    };
  }
}
