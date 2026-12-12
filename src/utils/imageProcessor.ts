export interface ProcessedImageResult {
  blob: Blob;
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  sizeBytes: number;
}

const MAX_DIMENSION_PX = 1600;
const JPEG_QUALITY = 0.8;
const MAX_INPUT_BYTES = 25 * 1024 * 1024; // 25 MB raw cap before browser resize
const MAX_OUTPUT_BYTES = 4.8 * 1024 * 1024; // stay safely under 5 MB Storage rule

function isHeicOrHeif(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return (
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    name.endsWith('.heic') ||
    name.endsWith('.heif')
  );
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'));
    img.src = objectUrl;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('No pudimos leer la imagen procesada.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Validates, decodes, resizes (max side 1600px), and converts a user-selected
 * photo to JPEG (quality ~0.8) so it uploads reliably to Firebase Storage and
 * fits cleanly within Express & Gemini API limits.
 */
export async function processPublicationImage(file: File): Promise<ProcessedImageResult> {
  if (!file || file.size === 0) {
    throw new Error('El archivo seleccionado está vacío. Elige otra fotografía.');
  }

  if (file.size > MAX_INPUT_BYTES) {
    throw new Error('La fotografía supera los 25 MB. Toma otra foto o selecciona una más liviana.');
  }

  const mime = (file.type || '').toLowerCase();
  const looksLikeImage =
    mime.startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name || '');

  if (!looksLikeImage) {
    throw new Error(
      'Formato de archivo no compatible. Selecciona una imagen (JPG, PNG o WebP).'
    );
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    let img: HTMLImageElement;
    try {
      img = await loadImageElement(objectUrl);
    } catch {
      if (isHeicOrHeif(file)) {
        throw new Error(
          'Tu navegador no puede abrir fotos en formato HEIC/HEIF. Toma otra foto en formato JPG/PNG o cambia la cámara a "Más compatible".'
        );
      }
      throw new Error(
        'No pudimos leer esta imagen porque el formato no es compatible o el archivo está dañado. Por favor, elige otra foto (JPG, PNG o WebP).'
      );
    }

    const srcWidth = img.naturalWidth || img.width;
    const srcHeight = img.naturalHeight || img.height;
    if (!srcWidth || !srcHeight) {
      throw new Error('La imagen no tiene dimensiones válidas. Por favor, elige otra foto.');
    }

    const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(srcWidth, srcHeight));
    const targetWidth = Math.max(1, Math.round(srcWidth * scale));
    const targetHeight = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No pudimos inicializar el procesador de imágenes en tu navegador.');
    }

    // White background prevents black transparency artifacts when converting PNG/WebP to JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const encodeAtQuality = (quality: number): Promise<Blob> =>
      new Promise((resolve, reject) => {
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('No pudimos convertir la foto a JPEG.'));
              return;
            }
            resolve(blob);
          },
          'image/jpeg',
          quality
        );
      });

    let jpegBlob = await encodeAtQuality(JPEG_QUALITY);
    if (jpegBlob.size > MAX_OUTPUT_BYTES) {
      jpegBlob = await encodeAtQuality(0.65);
    }
    if (jpegBlob.size > MAX_OUTPUT_BYTES) {
      throw new Error(
        'Incluso después de optimizarla, la imagen supera el límite de 5 MB. Toma otra foto más liviana.'
      );
    }

    const dataUrl = await blobToDataUrl(jpegBlob);
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

    return {
      blob: jpegBlob,
      dataUrl,
      base64,
      mimeType: 'image/jpeg',
      width: targetWidth,
      height: targetHeight,
      sizeBytes: jpegBlob.size,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
