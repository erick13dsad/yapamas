import {
  collection,
  doc,
  getDocs,
  query,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { MidisImportProgress } from '../types/yapamas';
import {
  MIDIS_IMPORT_BATCH_SIZE,
  MIDIS_JSON_ASSET_URL,
  normalizeMidisCode,
  sanitizeMidisRowBase,
  type RawMidisOllaRow,
  type SanitizedMidisOllaBase,
} from '../utils/midisSanitizer';

export { MIDIS_IMPORT_BATCH_SIZE, MIDIS_JSON_ASSET_URL };

export interface FirestoreMidisOllaPayload extends SanitizedMidisOllaBase {
  reclamado_por_uid: string | null;
  reclamado_en: Timestamp | null;
  revocada_por_admin: boolean;
}

/**
 * Admin-only batch importer for `ollas_lima_metropolitana.json`.
 * - Splits documents into batches of 500 (`writeBatch`)
 * - Uses `codigo_olla_comun` (string) as document ID
 * - Preserves `ubigeo` and `codigo_olla_comun` strictly as strings
 * - Preserves existing `reclamado_por_uid`, `reclamado_en`, and `revocada_por_admin` on re-import
 */
export async function importMidisPadronInBatches(options: {
  isAdmin: boolean;
  onProgress?: (progress: MidisImportProgress) => void;
}): Promise<{
  totalImported: number;
  totalSkipped: number;
  totalBatches: number;
  preservedClaims: number;
}> {
  if (!options.isAdmin || !auth.currentUser) {
    throw new Error('Operación restringida exclusivamente a cuentas administradoras.');
  }

  const response = await fetch(MIDIS_JSON_ASSET_URL);
  if (!response.ok) {
    throw new Error(`No pudimos cargar el archivo del padrón MIDIS (HTTP ${response.status}).`);
  }

  const rawRows = (await response.json()) as RawMidisOllaRow[];
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new Error('El archivo del padrón MIDIS no contiene registros válidos.');
  }

  // Preserve any existing claims or admin revocations so re-running never overwrites them
  const preservedMap = new Map<
    string,
    {
      reclamado_por_uid: string | null;
      reclamado_en: Timestamp | null;
      revocada_por_admin: boolean;
    }
  >();

  try {
    const [claimedSnap, revokedSnap] = await Promise.all([
      getDocs(query(collection(db, 'midis_ollas_padron'), where('reclamado_por_uid', '!=', null))),
      getDocs(query(collection(db, 'midis_ollas_padron'), where('revocada_por_admin', '==', true))),
    ]);

    claimedSnap.forEach((d) => {
      const data = d.data();
      preservedMap.set(d.id, {
        reclamado_por_uid: typeof data.reclamado_por_uid === 'string' ? data.reclamado_por_uid : null,
        reclamado_en: (data.reclamado_en as Timestamp | null) ?? null,
        revocada_por_admin: Boolean(data.revocada_por_admin),
      });
    });

    revokedSnap.forEach((d) => {
      const data = d.data();
      const prev = preservedMap.get(d.id);
      preservedMap.set(d.id, {
        reclamado_por_uid:
          prev?.reclamado_por_uid ??
          (typeof data.reclamado_por_uid === 'string' ? data.reclamado_por_uid : null),
        reclamado_en: prev?.reclamado_en ?? ((data.reclamado_en as Timestamp | null) ?? null),
        revocada_por_admin: true,
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'midis_ollas_padron');
  }

  const validDocs: FirestoreMidisOllaPayload[] = [];
  let totalSkipped = 0;

  for (const raw of rawRows) {
    const base = sanitizeMidisRowBase(raw);
    if (!base) {
      totalSkipped += 1;
      continue;
    }
    const preserved = preservedMap.get(normalizeMidisCode(base.codigo_olla_comun));
    validDocs.push({
      ...base,
      reclamado_por_uid: preserved?.reclamado_por_uid ?? null,
      reclamado_en: preserved?.reclamado_en ?? null,
      revocada_por_admin: preserved?.revocada_por_admin ?? false,
    });
  }

  const totalDocs = validDocs.length;
  const totalBatches = Math.ceil(totalDocs / MIDIS_IMPORT_BATCH_SIZE);
  let importedDocs = 0;

  for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
    const start = batchIndex * MIDIS_IMPORT_BATCH_SIZE;
    const chunk = validDocs.slice(start, start + MIDIS_IMPORT_BATCH_SIZE);
    const batch = writeBatch(db);

    for (const item of chunk) {
      // Document ID MUST equal codigo_olla_comun (string)
      const docRef = doc(db, 'midis_ollas_padron', String(item.codigo_olla_comun));
      batch.set(docRef, item);
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `midis_ollas_padron (batch ${batchIndex + 1}/${totalBatches})`
      );
    }

    importedDocs += chunk.length;
    options.onProgress?.({
      completedBatches: batchIndex + 1,
      totalBatches,
      importedDocs,
      totalDocs,
      currentBatchSize: chunk.length,
    });
  }

  return {
    totalImported: importedDocs,
    totalSkipped,
    totalBatches,
    preservedClaims: preservedMap.size,
  };
}
