/**
 * Script manual de limpieza de datos de demostración/prueba en Firestore para Yapamas.
 *
 * SEGURIDAD:
 * - Por defecto corre en modo SIMULACIÓN (--dry-run): solo muestra los documentos
 *   que serían eliminados y NO modifica nada en Firestore.
 * - Para ejecutar el borrado real debes pasar explícitamente `--confirm`.
 * - NUNCA borra usuarios reales, empresas reales, reservas reales ni el padrón oficial MIDIS.
 * - Únicamente identifica documentos creados por los antiguos seeds de demostración:
 *   1) `midis_ollas_padron`: documentos con `fuente == "DEMO_SEED_LIMA"` o IDs `OC-LIM-001`..`OC-LIM-008`
 *      (solo si NO están reclamados por un usuario real).
 *   2) `publications` y `public_publications`: publicaciones con los títulos exactos del seed antiguo
 *      Y foto de demostración alojada en `lh3.googleusercontent.com/aida/`.
 *
 * USO:
 *   # 1) Revisar qué se borraría (sin tocar la base de datos):
 *   ADMIN_ID_TOKEN="<firebase_id_token_de_admin>" npx tsx scripts/cleanupDemoData.ts
 *
 *   # 2) Confirmar y eliminar únicamente los datos demo encontrados:
 *   ADMIN_ID_TOKEN="<firebase_id_token_de_admin>" npx tsx scripts/cleanupDemoData.ts --confirm
 */

import fs from 'node:fs';
import path from 'node:path';

interface AppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

interface FsDoc {
  name: string;
  fields?: Record<string, Record<string, unknown>>;
}

const DEMO_OLLA_IDS = new Set([
  'OC-LIM-001',
  'OC-LIM-002',
  'OC-LIM-003',
  'OC-LIM-004',
  'OC-LIM-005',
  'OC-LIM-006',
  'OC-LIM-007',
  'OC-LIM-008',
]);

const LEGACY_SEED_TITLES = new Set([
  'Pack Pan Francés y Ciabatta del Día',
  'Caja Sorpresa de Frutas Frescas',
  'Menú Criollo: Seco de Pollo con Frejoles',
  'Empanadas de Carne y Pollo Artesanales',
  'Lote Panadería del Día (20 packs)',
  'Verduras y Tubérculos de Temporada (15 kg)',
]);

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as AppletConfig;
const dbPath = `projects/${config.projectId}/databases/${config.firestoreDatabaseId || '(default)'}`;
const baseUrl = `https://firestore.googleapis.com/v1/${dbPath}`;

const shouldCommit = process.argv.includes('--confirm');
const adminToken = process.env.ADMIN_ID_TOKEN?.trim();

if (!adminToken) {
  console.error(
    'Falta ADMIN_ID_TOKEN.\n' +
      'Ejemplo (simulación): ADMIN_ID_TOKEN="<token_admin>" npx tsx scripts/cleanupDemoData.ts\n' +
      'Ejemplo (borrado):    ADMIN_ID_TOKEN="<token_admin>" npx tsx scripts/cleanupDemoData.ts --confirm'
  );
  process.exit(1);
}

function docIdFromName(name: string): string {
  const parts = name.split('/');
  return parts[parts.length - 1] || '';
}

function strField(doc: FsDoc, key: string): string {
  const f = doc.fields?.[key];
  return f && typeof f.stringValue === 'string' ? f.stringValue : '';
}

async function listAllDocuments(col: string): Promise<FsDoc[]> {
  const docs: FsDoc[] = [];
  let pageToken = '';
  for (let page = 0; page < 20; page += 1) {
    const qs = new URLSearchParams({ pageSize: '500' });
    if (pageToken) qs.set('pageToken', pageToken);
    const res = await fetch(`${baseUrl}/documents/${col}?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (!res.ok) {
      throw new Error(`Error listando ${col} (HTTP ${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { documents?: FsDoc[]; nextPageToken?: string };
    if (Array.isArray(data.documents)) {
      docs.push(...data.documents);
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return docs;
}

function isDemoPublicationDoc(doc: FsDoc): boolean {
  const producto = strField(doc, 'producto');
  const fotoUrl = strField(doc, 'foto_url');
  return (
    LEGACY_SEED_TITLES.has(producto) &&
    fotoUrl.includes('googleusercontent.com/aida/')
  );
}

function isDemoOllaDoc(doc: FsDoc): boolean {
  const id = docIdFromName(doc.name);
  const fuente = strField(doc, 'fuente');
  const claimedBy = strField(doc, 'reclamado_por_uid');
  if (claimedBy) {
    // Never delete a record currently claimed by a real account
    return false;
  }
  return fuente === 'DEMO_SEED_LIMA' || DEMO_OLLA_IDS.has(id);
}

async function main() {
  console.log(
    shouldCommit
      ? 'Modo: ELIMINACIÓN REAL (--confirm)'
      : 'Modo: SIMULACIÓN (dry-run). Ningún documento será borrado sin --confirm.'
  );

  const [publications, publicPublications, midisOllas] = await Promise.all([
    listAllDocuments('publications'),
    listAllDocuments('public_publications'),
    listAllDocuments('midis_ollas_padron'),
  ]);

  const demoPubIds = new Set<string>();
  const toDelete: Array<{ collection: string; id: string; reason: string; fullName: string }> = [];

  for (const doc of publications) {
    if (isDemoPublicationDoc(doc)) {
      const id = docIdFromName(doc.name);
      demoPubIds.add(id);
      toDelete.push({
        collection: 'publications',
        id,
        reason: `Seed publicación: "${strField(doc, 'producto')}"`,
        fullName: doc.name,
      });
    }
  }

  for (const doc of publicPublications) {
    const id = docIdFromName(doc.name);
    if (demoPubIds.has(id) || isDemoPublicationDoc(doc)) {
      toDelete.push({
        collection: 'public_publications',
        id,
        reason: `Proyección pública de seed: "${strField(doc, 'producto')}"`,
        fullName: doc.name,
      });
    }
  }

  for (const doc of midisOllas) {
    if (isDemoOllaDoc(doc)) {
      const id = docIdFromName(doc.name);
      toDelete.push({
        collection: 'midis_ollas_padron',
        id,
        reason: `Seed olla demo (${strField(doc, 'nombre') || id})`,
        fullName: doc.name,
      });
    }
  }

  if (toDelete.length === 0) {
    console.log('No se encontraron documentos de demostración para eliminar. Base limpia.');
    return;
  }

  console.log(`Se identificaron ${toDelete.length} documentos demo:`);
  for (const item of toDelete) {
    console.log(`  - [${item.collection}/${item.id}] ${item.reason}`);
  }

  if (!shouldCommit) {
    console.log(
      '\nSimulación finalizada. Si deseas eliminar estos documentos, ejecuta el mismo comando con --confirm.'
    );
    return;
  }

  // Delete in batches of 400
  for (let i = 0; i < toDelete.length; i += 400) {
    const chunk = toDelete.slice(i, i + 400);
    const writes = chunk.map((item) => ({ delete: item.fullName }));
    const res = await fetch(`${baseUrl}/documents:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes }),
    });
    if (!res.ok) {
      throw new Error(`Error eliminando lote (HTTP ${res.status}): ${await res.text()}`);
    }
  }

  console.log(`Limpieza completada: ${toDelete.length} documentos demo eliminados.`);
}

main().catch((err) => {
  console.error('[cleanupDemoData] Error:', err);
  process.exit(1);
});
