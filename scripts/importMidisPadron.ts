/**
 * Admin-only CLI script to validate and import the MIDIS Lima Metropolitana
 * Ollas Comunes registry (`ollas_lima_metropolitana.json`) into Firestore
 * in batches of 500 documents with document ID = `codigo_olla_comun` (string)
 * and `ubigeo` always preserved as a 6-digit string.
 *
 * Usage:
 *   - Dry run / strict schema validation:
 *       npx tsx scripts/importMidisPadron.ts --dry-run
 *   - Live Firestore import (requires FIREBASE_ADMIN_ID_TOKEN from an admin account):
 *       FIREBASE_ADMIN_ID_TOKEN="<id_token>" npx tsx scripts/importMidisPadron.ts
 *
 * Note: In AI Studio / browser, the same 500-batch importer runs directly
 * from Panel Admin -> "Importar padrón MIDIS (lotes de 500)" using the
 * authenticated admin's Firebase session (`src/services/midisPadronImporter.ts`).
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  MIDIS_IMPORT_BATCH_SIZE,
  sanitizeMidisRowBase,
  type RawMidisOllaRow,
  type SanitizedMidisOllaBase,
} from '../src/utils/midisSanitizer';

const JSON_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/ollas_lima_metropolitana_d5bf9901.json'
);
const FIREBASE_CONFIG_PATH = path.resolve(process.cwd(), 'firebase-applet-config.json');

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
}

function toFirestoreFields(doc: SanitizedMidisOllaBase): Record<string, FirestoreValue> {
  return {
    codigo_olla_comun: { stringValue: String(doc.codigo_olla_comun) },
    nombre: { stringValue: doc.nombre },
    nombre_normalizado: { stringValue: doc.nombre_normalizado },
    direccion: { stringValue: doc.direccion },
    departamento: { stringValue: doc.departamento },
    provincia: { stringValue: doc.provincia },
    distrito: { stringValue: doc.distrito },
    distrito_normalizado: { stringValue: doc.distrito_normalizado },
    ubigeo: { stringValue: String(doc.ubigeo) },
    estado: { stringValue: doc.estado },
    beneficiarios_padron: { integerValue: String(doc.beneficiarios_padron) },
    lat: doc.lat === null ? { nullValue: null } : { doubleValue: doc.lat },
    lng: doc.lng === null ? { nullValue: null } : { doubleValue: doc.lng },
    ubicacion_aproximada: { booleanValue: doc.ubicacion_aproximada },
    fuente: { stringValue: doc.fuente },
    importado_en: { stringValue: doc.importado_en },
    reclamado_por_uid: { nullValue: null },
    reclamado_en: { nullValue: null },
    revocada_por_admin: { booleanValue: false },
  };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const raw = JSON.parse(fs.readFileSync(JSON_PATH, 'utf-8')) as RawMidisOllaRow[];
  const sanitized: SanitizedMidisOllaBase[] = [];
  let skipped = 0;

  for (const row of raw) {
    const parsed = sanitizeMidisRowBase(row);
    if (parsed) {
      sanitized.push(parsed);
    } else {
      skipped += 1;
    }
  }

  const totalBatches = Math.ceil(sanitized.length / MIDIS_IMPORT_BATCH_SIZE);
  console.log(
    `[MIDIS Importer] Validated ${sanitized.length} rows (${skipped} skipped) across ${totalBatches} batches of ${MIDIS_IMPORT_BATCH_SIZE}.`
  );

  if (dryRun) {
    const sample = sanitized[0];
    console.log('[MIDIS Importer] Dry-run sample:', {
      id: sample.codigo_olla_comun,
      codigo_type: typeof sample.codigo_olla_comun,
      ubigeo: sample.ubigeo,
      ubigeo_type: typeof sample.ubigeo,
      distrito: sample.distrito,
      beneficiarios_padron: sample.beneficiarios_padron,
    });
    return;
  }

  const idToken = process.env.FIREBASE_ADMIN_ID_TOKEN;
  if (!idToken) {
    throw new Error(
      'Falta FIREBASE_ADMIN_ID_TOKEN. Usa --dry-run para validar o ejecuta la importación desde el Panel Admin en la app.'
    );
  }

  const fbConfig = JSON.parse(fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf-8')) as {
    projectId: string;
    firestoreDatabaseId?: string;
  };
  const databaseId = fbConfig.firestoreDatabaseId || '(default)';
  const baseDocPrefix = `projects/${fbConfig.projectId}/databases/${databaseId}/documents`;
  const commitUrl = `https://firestore.googleapis.com/v1/${baseDocPrefix}:commit`;

  for (let i = 0; i < totalBatches; i++) {
    const chunk = sanitized.slice(i * MIDIS_IMPORT_BATCH_SIZE, (i + 1) * MIDIS_IMPORT_BATCH_SIZE);
    const writes = chunk.map((item) => ({
      update: {
        name: `${baseDocPrefix}/midis_ollas_padron/${item.codigo_olla_comun}`,
        fields: toFirestoreFields(item),
      },
    }));

    const res = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ writes }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Batch ${i + 1}/${totalBatches} failed (${res.status}): ${body}`);
    }

    console.log(`[MIDIS Importer] Batch ${i + 1}/${totalBatches} committed (${chunk.length} docs).`);
  }

  console.log('[MIDIS Importer] Import complete.');
}

main().catch((err) => {
  console.error('[MIDIS Importer] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
