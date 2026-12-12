import React, { useEffect, useRef, useState } from 'react';
import { analyzeSurplusPhotoWithAI } from '../services/aiAnalysisClient';
import type { AssistantPublicationDraft } from '../services/aiAssistantClient';
import {
  explainDonationWithAI,
  type DonationExplanationResult,
} from '../services/donationExplanationClient';
import {
  type BusinessRecord,
  type ManualPublicationInput,
  type MapOrganizationPin,
  updateAiLogPublishedCount,
  uploadPublicationPhoto,
} from '../services/yapamasFirestore';
import type {
  AiDetectedItemDraft,
  AiPhotoAnalysisResult,
  FoodCategory,
  PublicationMode,
  Reservation,
  SurplusItem,
  UserProfile,
} from '../types/yapamas';
import {
  processPublicationImage,
  type ProcessedImageResult,
} from '../utils/imageProcessor';
import { LimaMapView } from './LimaMapView';
import { ResilientImage } from './ResilientImage';

interface MerchantPanelViewProps {
  user: UserProfile;
  businessId?: string;
  business?: BusinessRecord | null;
  organizations?: MapOrganizationPin[];
  activeOffers: SurplusItem[];
  pendingPickups: Reservation[];
  completedPickups: Reservation[];
  loading: boolean;
  assistantDraft?: AssistantPublicationDraft | null;
  onClearAssistantDraft?: () => void;
  onCreatePublication: (input: ManualPublicationInput) => Promise<void>;
  onConfirmPickup: (reservationId: string, expectedCode?: string) => Promise<void>;
  onPublicationAction?: (
    publicationId: string,
    action: 'EXPIRING_SOON' | 'EXPIRED' | 'CANCELLED'
  ) => Promise<void>;
}

interface EditableDraftItem extends AiDetectedItemDraft {
  published?: boolean;
}

const CATEGORY_OPTIONS: Array<{ value: FoodCategory; label: string }> = [
  { value: 'panaderia', label: 'Panadería' },
  { value: 'frutas', label: 'Frutas y Verduras' },
  { value: 'comidas', label: 'Comida Preparada' },
  { value: 'lacteos', label: 'Lácteos' },
];

const SCAN_STAGE_MESSAGES = [
  'Analizando imagen…',
  'Identificando productos…',
  'Estimando cantidades y pesos…',
  'Sugiriendo precios…',
];

function computePriceBounds(originalPrice: number) {
  const orig = Number.isFinite(originalPrice) && originalPrice > 0 ? originalPrice : 10;
  const min = Math.round(Math.max(0.5, orig * 0.3) * 100) / 100; // 70% discount
  const max = Math.round(Math.max(min, orig * 0.7) * 100) / 100; // 30% discount
  return { min, max };
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function MerchantPanelView({
  user,
  businessId,
  business,
  organizations = [],
  activeOffers,
  pendingPickups,
  completedPickups,
  loading,
  assistantDraft,
  onClearAssistantDraft,
  onCreatePublication,
  onConfirmPickup,
  onPublicationAction,
}: MerchantPanelViewProps) {
  const [publisherMode, setPublisherMode] = useState<'ai' | 'manual'>('ai');

  // Photo state (zero stock defaults — only merchant-uploaded photos)
  const [photoUrl, setPhotoUrl] = useState<string>('');
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string>('');
  const [processedImage, setProcessedImage] = useState<ProcessedImageResult | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [photoUploadFailed, setPhotoUploadFailed] = useState(false);
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  // Audio input state (live mic recorder + audio file upload)
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string | null>(null);
  const [audioLabel, setAudioLabel] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [contextNote, setContextNote] = useState('');

  // AI Draft state (multi-item) + scanning stage animation
  const [analyzing, setAnalyzing] = useState(false);
  const [scanStageIdx, setScanStageIdx] = useState(0);
  const [aiResult, setAiResult] = useState<AiPhotoAnalysisResult | null>(null);
  const [draftItems, setDraftItems] = useState<EditableDraftItem[]>([]);
  const [activeDraftIdx, setActiveDraftIdx] = useState(0);
  const [aiPublishedCount, setAiPublishedCount] = useState(0);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);

  // Manual / active form fields
  const [producto, setProducto] = useState('');
  const [categoria, setCategoria] = useState<FoodCategory>('panaderia');
  const [cantidadTotal, setCantidadTotal] = useState(6);
  const [unidad, setUnidad] = useState('packs');
  const [pesoUnitarioG, setPesoUnitarioG] = useState(500);
  const [recogidaDesde, setRecogidaDesde] = useState('18:30');
  const [recogidaHasta, setRecogidaHasta] = useState('20:30');
  const [modalidad, setModalidad] = useState<PublicationMode>('VENTA');
  const [precioOriginal, setPrecioOriginal] = useState(16);
  const [precioRecuperativo, setPrecioRecuperativo] = useState(8);
  const [sanitaryConfirmed, setSanitaryConfirmed] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [publishFeedback, setPublishFeedback] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  const [pickupCodeInput, setPickupCodeInput] = useState('');
  const [pickupCodeMsg, setPickupCodeMsg] = useState<string | null>(null);
  const [pickupCodeErr, setPickupCodeErr] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [offerActionId, setOfferActionId] = useState<string | null>(null);
  const [offerActionMsg, setOfferActionMsg] = useState<string | null>(null);
  const [explainingDonationId, setExplainingDonationId] = useState<string | null>(null);
  const [donationExplanations, setDonationExplanations] = useState<
    Record<string, DonationExplanationResult>
  >({});
  const [donationExplainErrors, setDonationExplainErrors] = useState<Record<string, string>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const audioFileInputRef = useRef<HTMLInputElement>(null);
  const productInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // Cleanup media streams on unmount
  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  // Rotate scan stage label while Gemini processes photo
  useEffect(() => {
    if (!analyzing) {
      setScanStageIdx(0);
      return;
    }
    setScanStageIdx(0);
    const interval = window.setInterval(() => {
      setScanStageIdx((prev) => (prev + 1) % SCAN_STAGE_MESSAGES.length);
    }, 1600);
    return () => window.clearInterval(interval);
  }, [analyzing]);

  // Pre-fill manual form when merchant confirms an AI Assistant proposed publication draft
  useEffect(() => {
    if (!assistantDraft) return;
    setPublisherMode('manual');
    setAiResult(null);
    setDraftItems([]);
    setFallbackNotice(null);
    setPublishError(null);
    setProducto(assistantDraft.producto);
    setCategoria(assistantDraft.categoria);
    setModalidad(assistantDraft.modalidad);
    setCantidadTotal(assistantDraft.cantidad_total);
    setUnidad(assistantDraft.unidad);
    setPesoUnitarioG(assistantDraft.peso_unitario_g);
    setPrecioOriginal(assistantDraft.precio_original);
    setPrecioRecuperativo(
      assistantDraft.modalidad === 'DONACION' ? 0 : assistantDraft.precio_recuperativo
    );
    setRecogidaDesde(assistantDraft.recogida_desde);
    setRecogidaHasta(assistantDraft.recogida_hasta);
    setPublishFeedback(
      'Borrador cargado desde el Asistente IA. Revisa los datos, adjunta una foto si deseas y confirma para publicar.'
    );
    onClearAssistantDraft?.();
    window.setTimeout(() => productInputRef.current?.focus(), 80);
  }, [assistantDraft, onClearAssistantDraft]);

  const hasActiveDraft = draftItems.length > 0;
  const activeDraft = hasActiveDraft ? draftItems[activeDraftIdx] ?? draftItems[0] : null;
  const unpublishedDrafts = draftItems.filter((d) => !d.published);

  // Sync form fields from a draft item
  const loadDraftIntoForm = (draft: EditableDraftItem) => {
    setProducto(draft.producto);
    setCategoria(draft.categoria);
    setCantidadTotal(draft.cantidad_estimada);
    setUnidad(draft.unidad);
    setPesoUnitarioG(draft.peso_unitario_g);
    setRecogidaDesde(draft.recogida_desde);
    setRecogidaHasta(draft.recogida_hasta);
    setModalidad(draft.modalidad);
    setPrecioOriginal(draft.precio_original_ref);
    setPrecioRecuperativo(draft.precio_recuperativo_sugerido);
  };

  // Patch the currently selected AI draft item whenever the merchant edits a form field
  const patchActiveDraft = (patch: Partial<EditableDraftItem>) => {
    if (!hasActiveDraft) return;
    setDraftItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== activeDraftIdx) return item;
        const next = { ...item, ...patch };
        next.peso_total_estimado_kg = Number(
          ((next.cantidad_estimada * next.peso_unitario_g) / 1000).toFixed(2)
        );
        const bounds = computePriceBounds(next.precio_original_ref);
        next.precio_min_sugerido = bounds.min;
        next.precio_max_sugerido = bounds.max;
        next.descuento_sugerido_pct =
          next.precio_original_ref > 0
            ? Math.max(
                0,
                Math.min(
                  100,
                  Math.round(
                    ((next.precio_original_ref - next.precio_recuperativo_sugerido) /
                      next.precio_original_ref) *
                      100
                  )
                )
              )
            : 0;
        return next;
      })
    );
  };

  const handleSelectDraftTab = (index: number) => {
    if (index < 0 || index >= draftItems.length) return;
    setActiveDraftIdx(index);
    loadDraftIntoForm(draftItems[index]);
    setPublishError(null);
  };

  const handleRemoveDraftItem = (index: number) => {
    setDraftItems((prev) => {
      const next = prev.filter((_, idx) => idx !== index);
      if (next.length === 0) {
        setAiResult(null);
        setActiveDraftIdx(0);
      } else {
        const nextIdx = Math.min(index, next.length - 1);
        setActiveDraftIdx(nextIdx);
        loadDraftIntoForm(next[nextIdx]);
      }
      return next;
    });
  };

  const handleDiscardAllDrafts = () => {
    setAiResult(null);
    setDraftItems([]);
    setActiveDraftIdx(0);
    setAiPublishedCount(0);
    setFallbackNotice(null);
    setProducto('');
  };

  const handleCategoryChange = (nextCat: FoodCategory) => {
    const meta = CATEGORY_OPTIONS.find((c) => c.value === nextCat);
    setCategoria(nextCat);
    patchActiveDraft({
      categoria: nextCat,
      categoriaLabel: meta?.label || 'Alimentos',
    });
  };

  const handleClearPhoto = () => {
    setPhotoUrl('');
    setPhotoPreviewUrl('');
    setProcessedImage(null);
    setSelectedFileName('');
    setUploadProgress(0);
    setPhotoUploadFailed(false);
    setPhotoNote(null);
    setPhotoError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  const uploadProcessedImageToStorage = async (
    processed: ProcessedImageResult,
    fileName: string
  ) => {
    setUploadingPhoto(true);
    setUploadProgress(5);
    setPhotoUploadFailed(false);
    setPhotoError(null);
    setPhotoNote('Subiendo imagen optimizada a Firebase Storage...');

    try {
      const result = await uploadPublicationPhoto(user.uid, processed.blob, fileName, (pct) => {
        setUploadProgress(pct);
      });
      setPhotoUrl(result.url);
      setPhotoUploadFailed(false);
      const sizeKb = Math.max(1, Math.round(processed.sizeBytes / 1024));
      setPhotoNote(
        `Foto guardada en Storage (${processed.width}×${processed.height} px · ${sizeKb} KB JPEG).`
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo subir la fotografía a Firebase Storage.';
      console.error('[MerchantPanelView] Storage upload error:', err);
      setPhotoUrl('');
      setPhotoUploadFailed(true);
      setPhotoNote(null);
      setPhotoError(msg);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setPublishError(null);
    setFallbackNotice(null);
    setPhotoError(null);
    setPhotoNote('Optimizando fotografía (máx. 1600 px JPEG)...');
    setUploadingPhoto(true);
    setUploadProgress(0);
    setPhotoUploadFailed(false);

    let processed: ProcessedImageResult;
    try {
      processed = await processPublicationImage(file);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No pudimos procesar esta fotografía. Intenta con otra imagen JPG, PNG o WebP.';
      console.error('[MerchantPanelView] Image processing error:', err);
      setUploadingPhoto(false);
      setPhotoNote(null);
      setPhotoError(msg);
      return;
    }

    setProcessedImage(processed);
    setSelectedFileName(file.name || 'excedente.jpg');
    setPhotoPreviewUrl(processed.dataUrl);
    await uploadProcessedImageToStorage(processed, file.name || 'excedente.jpg');
  };

  // --- Audio Recording & Upload ---
  const stopAudioRecording = () => {
    if (recordingTimerRef.current) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    setIsRecording(false);
  };

  const startAudioRecording = async () => {
    setAudioError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setAudioError('Tu navegador no admite grabación de micrófono. Puedes adjuntar un archivo de audio.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const preferredMimes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const supportedMime =
        typeof MediaRecorder !== 'undefined'
          ? preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || ''
          : '';

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };
      recorder.onstop = () => {
        const finalMime = recorder.mimeType || supportedMime || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: finalMime });
        if (blob.size > 0) {
          if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
          setAudioBlob(blob);
          setAudioPreviewUrl(URL.createObjectURL(blob));
          setAudioLabel(`Nota de voz grabada (${Math.max(1, Math.round(blob.size / 1024))} KB)`);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => {
          if (prev >= 59) {
            stopAudioRecording();
            return 60;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      setAudioError(
        'No pudimos acceder al micrófono. Revisa permisos o adjunta un archivo de audio.'
      );
      stopAudioRecording();
    }
  };

  const handleAudioFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAudioError(null);
    if (file.size > 6 * 1024 * 1024) {
      setAudioError('El archivo de audio debe pesar menos de 6 MB.');
      return;
    }
    if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    setAudioBlob(file);
    setAudioPreviewUrl(URL.createObjectURL(file));
    setAudioLabel(`Audio adjunto: ${file.name.slice(0, 32)}`);
  };

  const handleClearAudio = () => {
    if (isRecording) stopAudioRecording();
    if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    setAudioBlob(null);
    setAudioPreviewUrl(null);
    setAudioLabel(null);
    setAudioError(null);
    if (audioFileInputRef.current) audioFileInputRef.current.value = '';
  };

  // --- Gemini Multimodal Analysis ---
  const handleAnalyzeWithGemini = async () => {
    if (!processedImage) {
      setPhotoError('Primero selecciona o toma una fotografía de los alimentos para analizar con Gemini.');
      return;
    }
    if (isRecording) {
      stopAudioRecording();
    }
    setPublishError(null);
    setPublishFeedback(null);
    setFallbackNotice(null);
    setAnalyzing(true);

    try {
      const result = await analyzeSurplusPhotoWithAI({
        uid: user.uid,
        businessId: businessId || user.uid,
        businessName: user.comercioNombre || 'Comercio Yapamas',
        businessRubro: user.comercioRuc || 'Alimentos',
        district: user.distrito || 'Surquillo',
        processedImage,
        audioBlob,
        contextNote,
      });

      if (!result.ok || !result.data || result.data.items.length === 0) {
        const msg =
          result.error ||
          'No pudimos completar el análisis con Gemini. Usa el formulario manual para publicar.';
        setAiResult(null);
        setDraftItems([]);
        if (result.fallbackToManual) {
          setFallbackNotice(msg);
          setPublisherMode('manual');
          window.setTimeout(() => productInputRef.current?.focus(), 60);
        } else {
          setPublishError(msg);
        }
        return;
      }

      const editableItems: EditableDraftItem[] = result.data.items.map((item) => ({
        ...item,
        published: false,
      }));
      setAiResult(result.data);
      setDraftItems(editableItems);
      setActiveDraftIdx(0);
      setAiPublishedCount(0);
      loadDraftIntoForm(editableItems[0]);
      setPublisherMode('ai');
    } finally {
      setAnalyzing(false);
    }
  };

  // --- Publish Single Draft or Manual Form ---
  const buildManualPayloadFromCurrentForm = (): ManualPublicationInput => {
    const catMeta = CATEGORY_OPTIONS.find((c) => c.value === categoria) || CATEGORY_OPTIONS[0];
    return {
      producto: producto.trim(),
      categoria,
      categoria_label: catMeta.label,
      modalidad,
      unidad,
      cantidad_total: Math.max(1, Math.floor(cantidadTotal)),
      peso_unitario_g: Math.max(10, Math.floor(pesoUnitarioG)),
      precio_original: modalidad === 'DONACION' ? Math.max(0, precioOriginal) : Math.max(1, precioOriginal),
      precio_recuperativo: modalidad === 'DONACION' ? 0 : Math.max(0.5, precioRecuperativo),
      recogida_desde: recogidaDesde,
      recogida_hasta: recogidaHasta,
      foto_url: photoUrl,
      declaracion_conservacion: true,
    };
  };

  const handlePublishSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPublishFeedback(null);
    setPublishError(null);

    if (uploadingPhoto) {
      setPublishError('Espera a que termine la subida de la fotografía antes de publicar.');
      return;
    }
    if (photoUploadFailed) {
      setPublishError(
        'La fotografía no se pudo subir a Firebase Storage. Reintenta la subida o quítala antes de publicar para no dejar la oferta incompleta.'
      );
      return;
    }
    if (!producto.trim()) {
      setPublishError('Ingresa el nombre del producto excedente.');
      return;
    }
    if (!sanitaryConfirmed) {
      setPublishError('Debes confirmar la declaración de condiciones de conservación.');
      return;
    }
    if (modalidad === 'VENTA' && precioRecuperativo > precioOriginal) {
      setPublishError('El precio recuperativo no puede superar el precio original.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreatePublication(buildManualPayloadFromCurrentForm());

      if (hasActiveDraft && activeDraft) {
        const nextPublished = aiPublishedCount + 1;
        setAiPublishedCount(nextPublished);
        if (aiResult?.logId) {
          void updateAiLogPublishedCount(aiResult.logId, nextPublished);
        }

        const updatedDrafts = draftItems.map((d, idx) =>
          idx === activeDraftIdx ? { ...d, published: true } : d
        );
        setDraftItems(updatedDrafts);

        const nextUnpublishedIdx = updatedDrafts.findIndex((d) => !d.published);
        if (nextUnpublishedIdx >= 0) {
          setActiveDraftIdx(nextUnpublishedIdx);
          loadDraftIntoForm(updatedDrafts[nextUnpublishedIdx]);
          setPublishFeedback(
            `Borrador "${producto.trim()}" publicado. Revisa el siguiente ítem detectado.`
          );
        } else {
          setPublishFeedback(
            `Todos los borradores revisados (${nextPublished}) fueron publicados en el catálogo.`
          );
        }
      } else {
        setProducto('');
        setPhotoNote(null);
        setPublishFeedback('Excedente publicado en Firestore correctamente.');
      }
    } catch (err) {
      setPublishError(
        err instanceof Error ? err.message : 'No pudimos guardar la publicación en Firestore.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublishAllDrafts = async () => {
    if (unpublishedDrafts.length === 0) return;
    setPublishFeedback(null);
    setPublishError(null);

    if (uploadingPhoto) {
      setPublishError('Espera a que termine la subida de la fotografía antes de publicar.');
      return;
    }
    if (photoUploadFailed) {
      setPublishError(
        'La fotografía no se pudo subir a Firebase Storage. Reintenta la subida o quítala antes de publicar.'
      );
      return;
    }
    if (!sanitaryConfirmed) {
      setPublishError('Debes confirmar la declaración de condiciones de conservación.');
      return;
    }

    for (const item of unpublishedDrafts) {
      if (!item.producto.trim()) {
        setPublishError('Todos los borradores deben tener un nombre de producto.');
        return;
      }
      if (item.modalidad === 'VENTA' && item.precio_recuperativo_sugerido > item.precio_original_ref) {
        setPublishError(
          `En "${item.producto}", el precio recuperativo no puede superar el precio original.`
        );
        return;
      }
    }

    setSubmitting(true);
    let newlyPublished = 0;
    try {
      const updated = [...draftItems];
      for (let idx = 0; idx < updated.length; idx += 1) {
        const d = updated[idx];
        if (d.published) continue;
        const catMeta = CATEGORY_OPTIONS.find((c) => c.value === d.categoria) || CATEGORY_OPTIONS[0];
        await onCreatePublication({
          producto: d.producto.trim(),
          categoria: d.categoria,
          categoria_label: catMeta.label,
          modalidad: d.modalidad,
          unidad: d.unidad,
          cantidad_total: Math.max(1, Math.floor(d.cantidad_estimada)),
          peso_unitario_g: Math.max(10, Math.floor(d.peso_unitario_g)),
          precio_original:
            d.modalidad === 'DONACION'
              ? Math.max(0, d.precio_original_ref)
              : Math.max(1, d.precio_original_ref),
          precio_recuperativo:
            d.modalidad === 'DONACION' ? 0 : Math.max(0.5, d.precio_recuperativo_sugerido),
          recogida_desde: d.recogida_desde,
          recogida_hasta: d.recogida_hasta,
          foto_url: photoUrl,
          declaracion_conservacion: true,
        });
        updated[idx] = { ...d, published: true };
        newlyPublished += 1;
      }

      const totalPublished = aiPublishedCount + newlyPublished;
      setAiPublishedCount(totalPublished);
      setDraftItems(updated);
      if (aiResult?.logId) {
        void updateAiLogPublishedCount(aiResult.logId, totalPublished);
      }
      setPublishFeedback(
        `Se publicaron ${newlyPublished} ${
          newlyPublished === 1 ? 'borrador' : 'borradores'
        } revisados en Firestore.`
      );
    } catch (err) {
      setPublishError(
        err instanceof Error ? err.message : 'No pudimos publicar todos los borradores.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickCodeConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setPickupCodeMsg(null);
    setPickupCodeErr(null);

    const norm = pickupCodeInput.trim().toUpperCase();
    const found = pendingPickups.find((p) => p.pickupCode.toUpperCase() === norm);
    if (!found) {
      setPickupCodeErr('Código no encontrado en tus entregas pendientes.');
      return;
    }

    setConfirmingId(found.id);
    try {
      await onConfirmPickup(found.id, norm);
      setPickupCodeInput('');
      setPickupCodeMsg(`Entrega ${found.pickupCode} confirmada y registrada en impacto.`);
    } catch (err) {
      setPickupCodeErr(
        err instanceof Error ? err.message : 'No pudimos confirmar la entrega.'
      );
    } finally {
      setConfirmingId(null);
    }
  };

  const handleCardConfirm = async (pickup: Reservation) => {
    setPickupCodeMsg(null);
    setPickupCodeErr(null);
    setConfirmingId(pickup.id);
    try {
      await onConfirmPickup(pickup.id, pickup.pickupCode);
      setPickupCodeMsg(`Entrega ${pickup.pickupCode} confirmada.`);
    } catch (err) {
      setPickupCodeErr(
        err instanceof Error ? err.message : 'No pudimos confirmar la entrega.'
      );
    } finally {
      setConfirmingId(null);
    }
  };

  const ventaCount = pendingPickups.filter((p) => p.mode === 'VENTA').length;
  const donacionCount = pendingPickups.filter((p) => p.mode === 'DONACION').length;
  const recoveredValue = completedPickups
    .filter((p) => p.mode === 'VENTA')
    .reduce((sum, p) => sum + p.totalPrice, 0);
  const availableKg = Number(
    (
      activeOffers.reduce((sum, item) => sum + item.availableQty * item.unitWeightG, 0) / 1000
    ).toFixed(1)
  );

  const currentTotalWeightKg = Number(((cantidadTotal * pesoUnitarioG) / 1000).toFixed(2));
  const currentPriceBounds = computePriceBounds(precioOriginal);
  const currentDiscountPct =
    precioOriginal > 0
      ? Math.max(0, Math.min(100, Math.round(((precioOriginal - precioRecuperativo) / precioOriginal) * 100)))
      : 0;
  const isPriceInsideRecommendedBand =
    modalidad === 'DONACION' ||
    (precioRecuperativo >= currentPriceBounds.min && precioRecuperativo <= currentPriceBounds.max);

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md md:px-page-margin py-gutter-md md:py-section flex flex-col gap-gutter-md md:gap-gutter-xl">
      {/* Top KPI Strip */}
      <section
        aria-label="Resumen del comercio"
        className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md lg:gap-gutter-lg items-stretch"
      >
        <div className="lg:col-span-5 flex flex-col justify-center gap-gutter-xs">
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface text-balance">
            Publica excedentes en segundos
          </h1>
          <p className="font-body text-body-md md:text-body-lg text-on-surface-variant text-pretty">
            Sube una foto o graba una nota de voz y Gemini genera un borrador editable con ítems,
            peso estimado y precio sugerido (30%–70% de descuento).
          </p>
        </div>

        <div className="lg:col-span-7 grid grid-cols-2 md:grid-cols-3 gap-gutter-md items-stretch">
          <article className="hidden md:flex h-full p-gutter-md rounded-md bg-surface neu-raised flex-col justify-between gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">POR ENTREGAR HOY</span>
            <p className="font-headline text-headline-md text-primary tabular-nums">
              {pendingPickups.length} {pendingPickups.length === 1 ? 'reserva' : 'reservas'}
            </p>
            <span className="font-body text-body-md text-on-surface-variant">
              {ventaCount} ventas · {donacionCount} donaciones
            </span>
          </article>

          <article className="h-full p-gutter-md rounded-md bg-surface neu-raised flex flex-col justify-between gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">VALOR RECUPERADO</span>
            <p className="font-headline text-title-lg md:text-headline-md text-primary tabular-nums">
              S/ {recoveredValue.toFixed(2)}
            </p>
            <span className="hidden md:inline font-body text-body-md text-on-surface-variant">
              {completedPickups.length} entregas confirmadas
            </span>
          </article>

          <article className="h-full p-gutter-md rounded-md bg-surface neu-raised flex flex-col justify-between gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">STOCK EN CATÁLOGO</span>
            <p className="font-headline text-title-lg md:text-headline-md text-primary tabular-nums">
              {availableKg} kg
            </p>
            <span className="hidden md:inline font-body text-body-md text-on-surface-variant">
              {activeOffers.length} ofertas publicadas
            </span>
          </article>
        </div>
      </section>

      {/* Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg md:gap-gutter-xl items-start">
        {/* Left Column (7 cols): AI-Assisted & Manual Surplus Publisher */}
        <section
          id="publicar"
          aria-label="Publicar excedente con Gemini AI o formulario manual"
          className="lg:col-span-7 p-gutter-md md:p-gutter-xl rounded-md bg-surface neu-raised flex flex-col gap-gutter-md md:gap-gutter-lg"
        >
          <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <div className="flex flex-col gap-gutter-xs">
              <h2 className="font-headline text-title-lg md:text-headline-md text-on-surface">
                {publisherMode === 'ai' ? 'Nueva publicación con IA' : 'Nueva publicación manual'}
              </h2>
              <p className="font-body text-body-md text-on-surface-variant">
                {publisherMode === 'ai'
                  ? 'Paso 1: Foto y audio opcional · Paso 2: Revisa el borrador y confirma'
                  : 'Completa los datos directamente y publícalo en el catálogo en tiempo real.'}
              </p>
            </div>

            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                disabled={analyzing}
                onClick={() => setPublisherMode('ai')}
                aria-pressed={publisherMode === 'ai'}
                className={`h-8 inline-flex items-center gap-gutter-xs px-gutter-sm rounded-full font-label text-label-sm disabled:opacity-60 ${
                  publisherMode === 'ai'
                    ? 'bg-primary text-on-primary neu-primary'
                    : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                }`}
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  auto_awesome
                </span>
                <span>Gemini Vision</span>
              </button>
              <button
                type="button"
                disabled={analyzing}
                onClick={() => setPublisherMode('manual')}
                aria-pressed={publisherMode === 'manual'}
                className={`h-8 inline-flex items-center gap-gutter-xs px-gutter-sm rounded-full font-label text-label-sm disabled:opacity-60 ${
                  publisherMode === 'manual'
                    ? 'bg-primary text-on-primary neu-primary'
                    : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                }`}
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  edit_note
                </span>
                <span>Manual</span>
              </button>
            </div>
          </header>

          {/* Fallback notice when Gemini fails */}
          {fallbackNotice && (
            <div
              role="alert"
              className="p-gutter-md rounded bg-surface neu-inset border border-warning flex items-start gap-gutter-sm"
            >
              <span className="material-symbols-outlined text-warning text-title-lg shrink-0" aria-hidden="true">
                warning
              </span>
              <div className="flex flex-col gap-gutter-xs">
                <span className="font-title text-title-md text-on-surface">
                  Formulario manual habilitado
                </span>
                <p className="font-body text-body-md text-on-surface-variant">{fallbackNotice}</p>
              </div>
            </div>
          )}

          {/* Photo + Audio Capture & AI Analysis Card */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-gutter-md items-stretch">
            <div className="md:col-span-5 flex flex-col gap-gutter-sm">
              <div className="relative rounded overflow-hidden neu-inset p-gutter-xs bg-surface">
                {photoPreviewUrl ? (
                  <ResilientImage
                    src={photoPreviewUrl}
                    alt="Fotografía del excedente alimentario"
                    className="w-full h-48 object-cover rounded-sm"
                  />
                ) : (
                  <div className="w-full h-48 rounded-sm bg-surface-variant/70 border border-dashed border-outline flex flex-col items-center justify-center gap-gutter-xs px-gutter-md text-center">
                    <span
                      className="material-symbols-outlined text-headline-lg text-primary"
                      aria-hidden="true"
                    >
                      add_a_photo
                    </span>
                    <span className="font-title text-title-md text-on-surface">
                      Adjunta una foto real
                    </span>
                    <span className="font-body text-label-sm text-on-surface-variant">
                      JPG, PNG o WebP · Se optimiza automáticamente antes de subir
                    </span>
                  </div>
                )}

                {/* Luminous green (#22C55E) scanning overlay during Gemini analysis */}
                {analyzing && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="absolute inset-1 rounded-sm overflow-hidden pointer-events-none flex flex-col items-center justify-end p-gutter-sm"
                  >
                    <div className="absolute inset-0 yapamas-scan-glow" />
                    {/* Viewfinder corners */}
                    <span
                      className="absolute top-2.5 left-2.5 w-5 h-5 border-t-[3px] border-l-[3px] border-[#22C55E] rounded-tl-sm"
                      aria-hidden="true"
                    />
                    <span
                      className="absolute top-2.5 right-2.5 w-5 h-5 border-t-[3px] border-r-[3px] border-[#22C55E] rounded-tr-sm"
                      aria-hidden="true"
                    />
                    <span
                      className="absolute bottom-2.5 left-2.5 w-5 h-5 border-b-[3px] border-l-[3px] border-[#22C55E] rounded-bl-sm"
                      aria-hidden="true"
                    />
                    <span
                      className="absolute bottom-2.5 right-2.5 w-5 h-5 border-b-[3px] border-r-[3px] border-[#22C55E] rounded-br-sm"
                      aria-hidden="true"
                    />
                    {/* Sweeping scan beam */}
                    <div className="yapamas-scan-beam" aria-hidden="true" />
                    {/* Stage label */}
                    <div className="relative z-10 px-gutter-sm py-1.5 rounded-full bg-slate-950/80 border border-[#22C55E]/60 text-white font-label text-label-sm flex items-center gap-gutter-xs">
                      <span
                        className="w-2 h-2 rounded-full bg-[#22C55E] animate-pulse shrink-0"
                        aria-hidden="true"
                      />
                      <span>{SCAN_STAGE_MESSAGES[scanStageIdx]}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Gallery / standard picker (no forced capture so mobile users can pick gallery OR camera) */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handlePhotoSelect(e)}
                className="hidden"
              />
              {/* Optional direct rear-camera trigger for mobile */}
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => void handlePhotoSelect(e)}
                className="hidden"
              />

              <div className="grid grid-cols-2 gap-gutter-xs">
                <button
                  type="button"
                  disabled={uploadingPhoto || analyzing}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[40px] px-gutter-sm rounded bg-surface text-on-surface font-label text-label-sm neu-raised-sm inline-flex items-center justify-center gap-gutter-xs hover:text-primary disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">
                    photo_library
                  </span>
                  <span>{uploadingPhoto ? `Subiendo ${uploadProgress}%` : 'Galería / archivo'}</span>
                </button>
                <button
                  type="button"
                  disabled={uploadingPhoto || analyzing}
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-[40px] px-gutter-sm rounded bg-surface text-on-surface font-label text-label-sm neu-raised-sm inline-flex items-center justify-center gap-gutter-xs hover:text-primary disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">
                    photo_camera
                  </span>
                  <span>Tomar foto</span>
                </button>
              </div>

              {/* Real upload progress bar */}
              {uploadingPhoto && (
                <div className="flex flex-col gap-1" role="progressbar" aria-valuenow={uploadProgress} aria-valuemin={0} aria-valuemax={100}>
                  <div className="w-full h-2 rounded-full bg-surface neu-inset overflow-hidden">
                    <div
                      className="h-full bg-[#22C55E] transition-all duration-200"
                      style={{ width: `${Math.max(8, uploadProgress)}%` }}
                    />
                  </div>
                  <span className="font-code text-label-sm text-on-surface-variant tabular-nums">
                    Subiendo a Storage: {uploadProgress}%
                  </span>
                </div>
              )}

              {photoPreviewUrl && !uploadingPhoto && (
                <div className="flex items-center justify-between gap-gutter-xs">
                  {photoUploadFailed && processedImage ? (
                    <button
                      type="button"
                      disabled={analyzing}
                      onClick={() => void uploadProcessedImageToStorage(processedImage, selectedFileName)}
                      className="font-label text-label-sm text-primary hover:underline disabled:opacity-60"
                    >
                      Reintentar subida
                    </button>
                  ) : (
                    <span className="font-body text-label-sm text-primary truncate">
                      {photoNote || ''}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={handleClearPhoto}
                    className="font-label text-label-sm text-on-surface-variant hover:text-danger shrink-0 disabled:opacity-60"
                  >
                    Quitar foto
                  </button>
                </div>
              )}

              {photoError && (
                <p role="alert" className="font-body text-label-sm text-danger p-gutter-xs rounded bg-surface neu-inset">
                  {photoError}
                </p>
              )}
            </div>

            {/* Right subcolumn: Voice input + AI summary or manual tip */}
            <div className="md:col-span-7 flex flex-col justify-between gap-gutter-sm">
              {publisherMode === 'ai' ? (
                <>
                  {/* Voice & Context Box */}
                  <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-sm">
                    <div className="flex items-center justify-between gap-gutter-xs">
                      <span className="font-label text-label-sm text-primary">
                        NOTA DE VOZ / CONTEXTO (OPCIONAL)
                      </span>
                      {isRecording && (
                        <span className="font-code text-label-sm text-danger tabular-nums">
                          ● REC {formatDuration(recordingSeconds)}
                        </span>
                      )}
                    </div>

                    <p className="font-body text-label-sm text-on-surface-variant">
                      Dicta cantidades, precios o si deseas donar (ej. &ldquo;Tengo 12 panes y 6
                      empanadas, recoger hasta las 9 pm&rdquo;).
                    </p>

                    <input
                      ref={audioFileInputRef}
                      type="file"
                      accept="audio/*"
                      onChange={handleAudioFileSelect}
                      className="hidden"
                    />

                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      <button
                        type="button"
                        disabled={analyzing}
                        onClick={() =>
                          isRecording ? stopAudioRecording() : void startAudioRecording()
                        }
                        className={`min-h-[38px] px-gutter-sm rounded font-label text-label-sm inline-flex items-center gap-gutter-xs ${
                          isRecording
                            ? 'bg-danger text-on-danger neu-raised-sm'
                            : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                        }`}
                      >
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                          {isRecording ? 'stop_circle' : 'mic'}
                        </span>
                        <span>{isRecording ? 'Detener voz' : 'Grabar audio'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={analyzing || isRecording}
                        onClick={() => audioFileInputRef.current?.click()}
                        className="min-h-[38px] px-gutter-sm rounded bg-surface text-on-surface font-label text-label-sm neu-raised-sm inline-flex items-center gap-gutter-xs hover:text-primary disabled:opacity-60"
                      >
                        <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">
                          audio_file
                        </span>
                        <span>Subir audio</span>
                      </button>

                      {audioBlob && (
                        <button
                          type="button"
                          onClick={handleClearAudio}
                          className="min-h-[38px] px-gutter-sm rounded bg-surface text-danger font-label text-label-sm neu-raised-sm"
                        >
                          Quitar
                        </button>
                      )}
                    </div>

                    {audioLabel && audioPreviewUrl && (
                      <div className="flex flex-col gap-gutter-xs pt-gutter-xs">
                        <span className="font-label text-label-sm text-primary">{audioLabel}</span>
                        <audio controls src={audioPreviewUrl} className="w-full h-9" />
                      </div>
                    )}

                    {audioError && (
                      <p className="font-body text-label-sm text-danger">{audioError}</p>
                    )}

                    <input
                      type="text"
                      value={contextNote}
                      onChange={(e) => setContextNote(e.target.value)}
                      maxLength={400}
                      placeholder="Nota breve escrita (opcional): ej. 2 bandejas, venta o donación..."
                      className="min-h-[38px] px-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border border-outline-variant/60 font-body text-label-sm focus:ring-2 focus:ring-primary"
                    />
                  </div>

                  {/* Analyze Trigger */}
                  <button
                    type="button"
                    disabled={analyzing || uploadingPhoto || !processedImage}
                    onClick={() => void handleAnalyzeWithGemini()}
                    className="w-full min-h-[46px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-lg neu-primary inline-flex items-center justify-center gap-gutter-xs hover:brightness-110 disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                      auto_awesome
                    </span>
                    <span>
                      {analyzing
                        ? SCAN_STAGE_MESSAGES[scanStageIdx]
                        : !processedImage
                        ? 'Primero sube o toma una foto'
                        : audioBlob
                        ? 'Analizar foto + audio (generar borrador)'
                        : 'Analizar foto con Gemini (generar borrador)'}
                    </span>
                  </button>
                </>
              ) : (
                <div className="p-gutter-md rounded bg-surface neu-inset flex flex-col justify-center gap-gutter-xs h-full">
                  <span className="font-label text-label-sm text-primary">MODO MANUAL ACTIVO</span>
                  <p className="font-body text-body-md text-on-surface">
                    Registra el producto, peso aproximado, precio recuperativo o donación solidaria
                    directamente en el formulario.
                  </p>
                  <p className="font-body text-label-sm text-on-surface-variant">
                    También puedes volver a <strong>Gemini Vision</strong> en cualquier momento para
                    generar borradores desde una fotografía.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* AI Generated Draft Summary + Multi-Item Selector (Draft Only — Never Auto-Published) */}
          {aiResult && hasActiveDraft && (
            <div className="yapamas-fade-in p-gutter-md rounded bg-surface neu-inset flex flex-col gap-gutter-sm border border-primary/25">
              <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                <div className="flex items-center gap-gutter-xs flex-wrap">
                  <span className="font-label text-label-sm text-primary">
                    BORRADOR IA · {draftItems.length}{' '}
                    {draftItems.length === 1 ? 'ÍTEM DETECTADO' : 'ÍTEMS DETECTADOS'}
                  </span>
                  <span className="font-code text-label-sm text-on-surface tabular-nums">
                    ~
                    {draftItems
                      .reduce((sum, item) => sum + item.peso_total_estimado_kg, 0)
                      .toFixed(2)}{' '}
                    kg est.
                  </span>
                  {activeDraft && (
                    <span className="font-code text-label-sm text-primary tabular-nums">
                      {Math.round(activeDraft.confianza * 100)}% conf.
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleDiscardAllDrafts}
                  className="font-label text-label-sm text-on-surface-variant hover:text-danger"
                >
                  Descartar borrador
                </button>
              </div>

              <p className="font-body text-body-md text-on-surface">{aiResult.resumenGeneral}</p>

              {aiResult.transcripcionAudio && (
                <p className="font-body text-label-sm text-on-surface-variant italic">
                  Audio transcrito: &ldquo;{aiResult.transcripcionAudio}&rdquo;
                </p>
              )}

              <p className="font-body text-label-sm text-on-surface-variant">
                La IA solo genera un borrador. Revisa cada ítem, ajusta peso o precio y pulsa
                publicar para confirmar.
              </p>

              {/* Multi-item draft chips */}
              <div className="flex flex-wrap gap-gutter-xs pt-gutter-xs">
                {draftItems.map((draft, idx) => {
                  const isSelected = idx === activeDraftIdx;
                  return (
                    <div
                      key={draft.item_id}
                      className={`inline-flex items-center rounded-full pl-gutter-sm pr-1 py-1 gap-gutter-xs ${
                        isSelected
                          ? 'bg-primary text-on-primary neu-primary'
                          : draft.published
                          ? 'bg-success text-on-success'
                          : 'bg-surface text-on-surface neu-raised-sm'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectDraftTab(idx)}
                        className="font-label text-label-sm inline-flex items-center gap-gutter-xs"
                      >
                        <span>
                          {idx + 1}. {draft.producto.slice(0, 26)}
                          {draft.producto.length > 26 ? '…' : ''}
                        </span>
                        <span className="font-code opacity-90">
                          ({draft.peso_total_estimado_kg} kg)
                        </span>
                        {draft.published ? (
                          <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                            check_circle
                          </span>
                        ) : draft.requiere_revision ? (
                          <span
                            className="material-symbols-outlined text-label-lg text-warning"
                            title="Requiere revisión del comerciante"
                            aria-hidden="true"
                          >
                            priority_high
                          </span>
                        ) : null}
                      </button>
                      {!draft.published && draftItems.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Quitar ${draft.producto}`}
                          onClick={() => handleRemoveDraftItem(idx)}
                          className="w-6 h-6 rounded-full inline-flex items-center justify-center hover:bg-black/10"
                        >
                          <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                            close
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {activeDraft && (
                <p className="font-body text-label-sm text-on-surface-variant">
                  <strong>Observación IA:</strong> {activeDraft.observaciones}
                  {activeDraft.fecha_vencimiento
                    ? ` · Vencimiento detectado: ${activeDraft.fecha_vencimiento}`
                    : ''}
                </p>
              )}
            </div>
          )}

          {/* Editable Draft / Manual Form */}
          <form onSubmit={(e) => void handlePublishSubmit(e)} className="flex flex-col gap-gutter-md">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-gutter-md">
              <label className="md:col-span-7 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Producto</span>
                <input
                  ref={productInputRef}
                  type="text"
                  value={producto}
                  onChange={(e) => {
                    setProducto(e.target.value);
                    patchActiveDraft({ producto: e.target.value });
                  }}
                  placeholder="Ej. Pack Pan Francés (12 u.)"
                  maxLength={140}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                />
              </label>

              <label className="md:col-span-5 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Categoría</span>
                <select
                  value={categoria}
                  onChange={(e) => handleCategoryChange(e.target.value as FoodCategory)}
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                >
                  {CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-12 gap-gutter-md">
              <label className="col-span-1 md:col-span-4 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Cantidad</span>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={cantidadTotal}
                  onChange={(e) => {
                    const val = Math.max(1, Number(e.target.value));
                    setCantidadTotal(val);
                    patchActiveDraft({ cantidad_estimada: val });
                  }}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                />
              </label>

              <label className="col-span-1 md:col-span-4 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Unidad</span>
                <select
                  value={unidad}
                  onChange={(e) => {
                    setUnidad(e.target.value);
                    patchActiveDraft({ unidad: e.target.value });
                  }}
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-body text-body-md focus:ring-2 focus:ring-primary"
                >
                  <option value="packs">Packs</option>
                  <option value="unidades">Unidades</option>
                  <option value="kg">Kilogramos (kg)</option>
                  <option value="porciones">Porciones</option>
                  <option value="canastas">Canastas</option>
                  <option value="cajas">Cajas</option>
                </select>
              </label>

              <label className="col-span-2 md:col-span-4 flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-label text-label-lg text-on-surface">Peso (g / u.)</span>
                  <span className="font-code text-label-sm text-primary tabular-nums">
                    Total ~{currentTotalWeightKg} kg
                  </span>
                </div>
                <input
                  type="number"
                  min={10}
                  max={50000}
                  step={10}
                  value={pesoUnitarioG}
                  onChange={(e) => {
                    const val = Math.max(10, Number(e.target.value));
                    setPesoUnitarioG(val);
                    patchActiveDraft({ peso_unitario_g: val });
                  }}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Recogida desde</span>
                <input
                  type="time"
                  value={recogidaDesde}
                  onChange={(e) => {
                    setRecogidaDesde(e.target.value);
                    patchActiveDraft({ recogida_desde: e.target.value });
                  }}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                />
              </label>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-lg text-on-surface">Recogida hasta</span>
                <input
                  type="time"
                  value={recogidaHasta}
                  onChange={(e) => {
                    setRecogidaHasta(e.target.value);
                    patchActiveDraft({ recogida_hasta: e.target.value });
                  }}
                  required
                  className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                />
              </label>
            </div>

            {/* Mode Toggle */}
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-lg text-on-surface">
                Modalidad de publicación
              </span>
              <div className="grid grid-cols-2 gap-gutter-md">
                {(
                  [
                    { mode: 'VENTA' as PublicationMode, label: 'Venta recuperativa', icon: 'sell' },
                    {
                      mode: 'DONACION' as PublicationMode,
                      label: 'Donación solidaria',
                      icon: 'volunteer_activism',
                    },
                  ] as const
                ).map((opt) => {
                  const active = modalidad === opt.mode;
                  return (
                    <button
                      key={opt.mode}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setModalidad(opt.mode);
                        patchActiveDraft({ modalidad: opt.mode });
                      }}
                      className={`min-h-[48px] px-gutter-md py-gutter-sm rounded font-label text-label-sm md:text-label-lg inline-flex items-center justify-center gap-gutter-xs ${
                        active
                          ? 'bg-primary text-on-primary neu-primary'
                          : 'bg-surface text-on-surface neu-raised-sm hover:text-primary'
                      }`}
                    >
                      <span
                        className={`material-symbols-outlined text-title-md ${
                          active ? 'text-on-primary' : 'text-primary'
                        }`}
                        aria-hidden="true"
                      >
                        {opt.icon}
                      </span>
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {modalidad === 'VENTA' ? (
              <div className="flex flex-col gap-gutter-xs">
                <div className="grid grid-cols-2 gap-gutter-md">
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-lg text-on-surface">
                      Precio original (S/)
                    </span>
                    <input
                      type="number"
                      step="0.50"
                      min="1"
                      max="5000"
                      value={precioOriginal}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setPrecioOriginal(val);
                        patchActiveDraft({ precio_original_ref: val });
                      }}
                      required
                      className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                    />
                  </label>
                  <label className="flex flex-col gap-gutter-xs">
                    <div className="flex items-center justify-between gap-gutter-xs">
                      <span className="font-label text-label-lg text-on-surface">
                        Precio recuperativo (S/)
                      </span>
                      <span
                        className={`font-code text-label-sm tabular-nums ${
                          isPriceInsideRecommendedBand ? 'text-primary' : 'text-warning'
                        }`}
                      >
                        -{currentDiscountPct}%
                      </span>
                    </div>
                    <input
                      type="number"
                      step="0.50"
                      min="0.50"
                      max="5000"
                      value={precioRecuperativo}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setPrecioRecuperativo(val);
                        patchActiveDraft({ precio_recuperativo_sugerido: val });
                      }}
                      required
                      className="min-h-[44px] px-gutter-md py-gutter-sm rounded bg-surface text-on-surface border-0 neu-inset font-code text-code-md tabular-nums focus:ring-2 focus:ring-primary"
                    />
                  </label>
                </div>

                {/* Bounded 30%-70% discount guidance bar */}
                <div className="flex flex-wrap items-center justify-between gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface neu-inset">
                  <span className="font-body text-label-sm text-on-surface-variant">
                    Precio sugerido acotado (30%–70% desc.):{' '}
                    <strong className="font-code text-primary">
                      S/ {currentPriceBounds.min.toFixed(2)} – S/ {currentPriceBounds.max.toFixed(2)}
                    </strong>
                  </span>
                  {!isPriceInsideRecommendedBand && (
                    <button
                      type="button"
                      onClick={() => {
                        const mid = Math.round(precioOriginal * 0.5 * 100) / 100;
                        const clamped = Math.min(
                          currentPriceBounds.max,
                          Math.max(currentPriceBounds.min, mid)
                        );
                        setPrecioRecuperativo(clamped);
                        patchActiveDraft({ precio_recuperativo_sugerido: clamped });
                      }}
                      className="font-label text-label-sm text-primary underline"
                    >
                      Ajustar al rango
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-gutter-md rounded bg-surface neu-inset flex items-start gap-gutter-sm">
                <span className="material-symbols-outlined text-primary text-title-lg" aria-hidden="true">
                  volunteer_activism
                </span>
                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-title text-title-md text-on-surface">
                    Donación gratuita para ollas comunes (S/ 0.00)
                  </span>
                  <p className="font-body text-body-md text-on-surface-variant">
                    Esta publicación aparecerá en el panel de donaciones para ollas comunes activas
                    en Lima Metropolitana.
                  </p>
                </div>
              </div>
            )}

            {/* Sanitary Declaration */}
            <label className="flex items-start gap-gutter-sm pt-gutter-xs cursor-pointer">
              <input
                type="checkbox"
                checked={sanitaryConfirmed}
                onChange={(e) => setSanitaryConfirmed(e.target.checked)}
                className="mt-1 rounded border-outline text-primary focus:ring-primary"
              />
              <span className="font-body text-body-md text-on-surface-variant">
                Confirmo que los alimentos son aptos para consumo humano y cumplen condiciones
                adecuadas de conservación. (Yapamas no certifica alimentos).
              </span>
            </label>

            {publishError && (
              <p className="font-label text-label-sm text-danger p-gutter-sm rounded bg-surface neu-inset">
                {publishError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-xs">
              <span className="font-label text-label-lg text-primary" role="status">
                {publishFeedback || ''}
              </span>

              <div className="flex flex-wrap items-center gap-gutter-sm w-full sm:w-auto justify-end">
                {hasActiveDraft && unpublishedDrafts.length > 1 && (
                  <button
                    type="button"
                    disabled={submitting || uploadingPhoto || analyzing || photoUploadFailed}
                    onClick={() => void handlePublishAllDrafts()}
                    className="w-full sm:w-auto min-h-[48px] px-gutter-md py-gutter-sm inline-flex items-center justify-center gap-gutter-xs rounded bg-surface text-primary font-label text-label-lg neu-raised-sm hover:brightness-95 disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                      done_all
                    </span>
                    <span>Publicar todos ({unpublishedDrafts.length})</span>
                  </button>
                )}

                <button
                  type="submit"
                  disabled={
                    submitting ||
                    uploadingPhoto ||
                    analyzing ||
                    photoUploadFailed ||
                    Boolean(hasActiveDraft && activeDraft?.published)
                  }
                  className="w-full sm:w-auto min-h-[48px] px-gutter-xl py-gutter-sm inline-flex items-center justify-center gap-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg neu-primary hover:brightness-110 disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    publish
                  </span>
                  <span>
                    {submitting
                      ? 'Publicando...'
                      : hasActiveDraft
                      ? activeDraft?.published
                        ? 'Ítem ya publicado'
                        : 'Confirmar y publicar borrador'
                      : 'Publicar excedente'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </section>

        {/* Right Column (5 cols): Pending Pickups & Active Publications */}
        <div className="lg:col-span-5 flex flex-col gap-gutter-lg">
          {/* Pending Pickups */}
          <section
            id="reservas"
            aria-label="Reservas por confirmar entrega"
            className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md"
          >
            <header className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-headline text-title-lg text-on-surface">Entregas por confirmar</h2>
              <span className="h-7 inline-flex items-center px-gutter-sm rounded-full bg-warning text-on-warning font-label text-label-sm tabular-nums">
                {pendingPickups.length} pendientes
              </span>
            </header>

            <form onSubmit={(e) => void handleQuickCodeConfirm(e)} className="flex gap-gutter-xs">
              <input
                type="text"
                value={pickupCodeInput}
                onChange={(e) => setPickupCodeInput(e.target.value)}
                placeholder="Ingresar código (ej. YAP-4829)"
                className="flex-1 min-h-[40px] px-gutter-sm rounded bg-surface text-on-surface placeholder:text-on-surface-variant border-0 neu-inset font-code text-label-sm uppercase"
              />
              <button
                type="submit"
                disabled={Boolean(confirmingId)}
                className="min-h-[40px] px-gutter-md rounded bg-surface text-primary font-label text-label-sm neu-raised-sm disabled:opacity-60"
              >
                Validar
              </button>
            </form>
            {pickupCodeMsg && (
              <p className="font-label text-label-sm text-primary">{pickupCodeMsg}</p>
            )}
            {pickupCodeErr && (
              <p className="font-label text-label-sm text-danger">{pickupCodeErr}</p>
            )}

            <div className="flex flex-col gap-gutter-md">
              {pendingPickups.length > 0 ? (
                pendingPickups.map((pickup) => {
                  const busy = confirmingId === pickup.id;
                  return (
                    <article
                      key={pickup.id}
                      className="p-gutter-md rounded bg-surface neu-raised-sm flex flex-col gap-gutter-sm"
                    >
                      <div className="flex items-center justify-between gap-gutter-sm">
                        <span className="font-code text-code-md text-primary tabular-nums">
                          {pickup.pickupCode}
                        </span>
                        <span
                          className={`h-7 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm ${
                            pickup.mode === 'DONACION'
                              ? 'bg-success text-on-success'
                              : 'bg-surface text-primary border border-outline-variant'
                          }`}
                        >
                          {pickup.mode === 'DONACION'
                            ? 'Donación solidaria'
                            : `Venta · S/ ${pickup.totalPrice.toFixed(2)}`}
                        </span>
                      </div>
                      <p className="font-title text-title-md text-on-surface">
                        {pickup.requesterName} · {pickup.quantity} {pickup.unitLabel} {pickup.itemTitle}
                      </p>
                      <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs">
                        <span className="font-body text-body-md text-on-surface-variant">
                          Recoge {pickup.pickupWindow}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCardConfirm(pickup)}
                          className="min-h-[40px] px-gutter-md rounded bg-primary text-on-primary font-label text-label-sm neu-primary disabled:opacity-60"
                        >
                          {busy ? 'Confirmando...' : 'Confirmar entrega'}
                        </button>
                      </div>
                    </article>
                  );
                })
              ) : (
                <p className="font-body text-body-md text-on-surface-variant">
                  No tienes reservas pendientes por confirmar en este turno.
                </p>
              )}
            </div>
          </section>

          {/* Active Publications */}
          <section
            id="activas"
            aria-label="Publicaciones activas"
            className="p-gutter-lg rounded-md bg-surface neu-raised flex flex-col gap-gutter-md"
          >
            <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm">
                <h2 className="font-headline text-title-lg text-on-surface">Tus publicaciones</h2>
                <span className="font-code text-code-md text-on-surface-variant tabular-nums">
                  {activeOffers.length} registros
                </span>
              </div>
            </header>

            {offerActionMsg && (
              <p className="font-label text-label-sm text-primary">{offerActionMsg}</p>
            )}

            {loading ? (
              <div className="h-24 rounded bg-surface neu-inset animate-pulse" />
            ) : activeOffers.length > 0 ? (
              <div className="flex flex-col gap-gutter-sm">
                {activeOffers.slice(0, 8).map((offer) => {
                  const canManage =
                    Boolean(onPublicationAction) &&
                    (offer.status === 'AVAILABLE' || offer.status === 'RESERVED');
                  const busy = offerActionId === offer.id;
                  return (
                    <div
                      key={offer.id}
                      className="p-gutter-sm rounded bg-surface neu-inset flex flex-col gap-gutter-xs"
                    >
                      <div className="flex items-center justify-between gap-gutter-sm">
                        <div className="flex flex-col min-w-0">
                          <span className="font-title text-title-md text-on-surface truncate">
                            {offer.title}
                          </span>
                          <span className="font-body text-body-md text-on-surface-variant truncate">
                            {offer.availableQty}/{offer.totalQty} disp. ·{' '}
                            {offer.mode === 'DONACION'
                              ? 'Donación solidaria'
                              : `S/ ${offer.recuperativePrice.toFixed(2)}`}{' '}
                            · {offer.pickupWindow}
                          </span>
                        </div>
                        <span
                          className={`h-7 inline-flex items-center px-gutter-sm rounded-full font-label text-label-sm shrink-0 ${
                            offer.status === 'AVAILABLE'
                              ? 'bg-success text-on-success'
                              : offer.status === 'RESERVED'
                              ? 'bg-warning text-on-warning'
                              : 'bg-surface-variant text-on-surface-variant'
                          }`}
                        >
                          {offer.status === 'AVAILABLE'
                            ? 'Activa'
                            : offer.status === 'RESERVED'
                            ? 'Reservada'
                            : offer.status === 'COMPLETED'
                            ? 'Entregada'
                            : offer.status === 'CANCELLED'
                            ? 'Cancelada'
                            : offer.status === 'EXPIRED'
                            ? 'Vencida'
                            : offer.status}
                        </span>
                      </div>

                      {canManage && onPublicationAction && (
                        <div className="flex flex-wrap items-center justify-end gap-gutter-xs pt-gutter-xs border-t border-outline-variant/50">
                          {offer.mode === 'DONACION' && (
                            <button
                              type="button"
                              disabled={explainingDonationId === offer.id}
                              onClick={async () => {
                                setExplainingDonationId(offer.id);
                                setDonationExplainErrors((prev) => {
                                  const next = { ...prev };
                                  delete next[offer.id];
                                  return next;
                                });
                                try {
                                  const res = await explainDonationWithAI(offer.id);
                                  setDonationExplanations((prev) => ({ ...prev, [offer.id]: res }));
                                } catch (err) {
                                  setDonationExplainErrors((prev) => ({
                                    ...prev,
                                    [offer.id]:
                                      err instanceof Error
                                        ? err.message
                                        : 'No pudimos consultar el ranking de ollas comunes.',
                                  }));
                                } finally {
                                  setExplainingDonationId(null);
                                }
                              }}
                              className="min-h-[30px] px-gutter-sm rounded bg-surface text-success font-label text-label-sm neu-raised-sm hover:brightness-95 disabled:opacity-60 inline-flex items-center gap-1"
                            >
                              <span
                                className="material-symbols-outlined text-[15px]"
                                aria-hidden="true"
                              >
                                volunteer_activism
                              </span>
                              <span>
                                {explainingDonationId === offer.id
                                  ? 'Analizando...'
                                  : 'Ollas priorizadas'}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setOfferActionId(offer.id);
                              setOfferActionMsg(null);
                              try {
                                await onPublicationAction(offer.id, 'EXPIRING_SOON');
                                setOfferActionMsg(
                                  `Recordatorio enviado para "${offer.title}".`
                                );
                              } finally {
                                setOfferActionId(null);
                              }
                            }}
                            className="min-h-[30px] px-gutter-sm rounded bg-surface text-primary font-label text-label-sm neu-raised-sm hover:brightness-95 disabled:opacity-60"
                          >
                            Recordar recogida
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setOfferActionId(offer.id);
                              setOfferActionMsg(null);
                              try {
                                await onPublicationAction(offer.id, 'CANCELLED');
                                setOfferActionMsg(
                                  `"${offer.title}" cancelada y notificada a reservas activas.`
                                );
                              } finally {
                                setOfferActionId(null);
                              }
                            }}
                            className="min-h-[30px] px-gutter-sm rounded bg-surface text-danger font-label text-label-sm neu-raised-sm hover:brightness-95 disabled:opacity-60"
                          >
                            Cancelar
                          </button>
                        </div>
                      )}

                      {donationExplainErrors[offer.id] && (
                        <p className="font-label text-label-sm text-danger" role="alert">
                          {donationExplainErrors[offer.id]}
                        </p>
                      )}

                      {donationExplanations[offer.id] && (
                        <div className="p-gutter-sm rounded bg-surface border border-outline-variant flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-gutter-xs flex-wrap">
                            <span className="font-label text-label-sm text-primary">
                              Ranking determinista de ollas · ~
                              {donationExplanations[offer.id].racionesReferenciales} raciones
                              referenciales
                            </span>
                            <span className="font-code text-[11px] text-on-surface-variant">
                              {donationExplanations[offer.id].aiUsed ? 'Gemini + Haversine' : 'Solo determinista'}
                            </span>
                          </div>
                          {donationExplanations[offer.id].aiUsed &&
                          donationExplanations[offer.id].explicacion ? (
                            <p className="font-body text-label-sm text-on-surface">
                              {donationExplanations[offer.id].explicacion}
                            </p>
                          ) : (
                            <p className="font-body text-label-sm text-on-surface-variant">
                              {donationExplanations[offer.id].aiError ||
                                donationExplanations[offer.id].explicacionDeterminista}
                            </p>
                          )}
                          {donationExplanations[offer.id].rankingOllas.length > 0 ? (
                            <ul className="flex flex-col gap-1 pt-1">
                              {donationExplanations[offer.id].rankingOllas.slice(0, 3).map((org, idx) => (
                                <li
                                  key={org.org_uid}
                                  className="font-body text-label-sm text-on-surface-variant flex items-center justify-between gap-2 flex-wrap"
                                >
                                  <span className="text-on-surface font-label">
                                    #{idx + 1} {org.nombre} ({org.distrito})
                                    {org.ubicacion_aproximada ? ' · Ubic. aprox.' : ''}
                                  </span>
                                  <span className="font-code text-primary tabular-nums">
                                    {org.distance_km} km · {org.priority_score}/100
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="font-body text-label-sm text-on-surface-variant">
                              Aún no hay ollas comunes registradas en el directorio activo.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="font-body text-body-md text-on-surface-variant">
                Aún no has publicado excedentes con esta cuenta. Sube una fotografía para analizar con
                Gemini Vision o registra un producto en modo manual.
              </p>
            )}
          </section>

          {/* Business Location, Active Publications & Nearby Ollas Map */}
          <LimaMapView
            items={activeOffers.filter((o) => o.status === 'AVAILABLE' || o.status === 'RESERVED')}
            organizations={organizations}
            variant="merchant"
            heightClassName="h-[300px]"
            referencePin={{
              lat: business?.lat ?? user.comercioLat ?? -12.1118,
              lng: business?.lng ?? user.comercioLng ?? -77.0125,
              label: business?.nombre || user.comercioNombre || 'Mi establecimiento',
              subtitle: business?.direccion || user.comercioDireccion || user.distrito,
              approximate: business ? !business.ubicacion_confirmada : false,
            }}
          />
        </div>
      </div>
    </main>
  );
}
