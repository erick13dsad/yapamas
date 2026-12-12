/**
 * Script administrativo de limpieza y migración de roles (users.roles) para Yapamas.
 *
 * Qué hace:
 * 1. Lee todos los documentos de `/users`, `/businesses` y `/organizations`.
 * 2. Deja a cada usuario con `roles: ["ciudadano"]`, salvo que tenga un documento
 *    ACTIVO válido en `/businesses/{uid}` -> `["ciudadano", "empresa"]`
 *    o en `/organizations/{uid}` (con `declaracion_representante == true`) -> `["ciudadano", "organizacion"]`.
 * 3. Elimina el campo legado `rol` y asegura que `foto_url` y `declaracion_responsabilidad` existan.
 * 4. NUNCA asigna `admin` desde la app ni desde este script de limpieza.
 *
 * Cómo asignar un administrador manualmente:
 * - Opción recomendada (Firebase Console):
 *   1. Entra a Firebase Console -> Firestore Database (`ai-studio-896af995-eb5d-4301-817b-49f7af9423db`).
 *   2. Abre o crea la colección `admins`.
 *   3. Crea un documento cuyo ID sea exactamente el `uid` de Firebase Auth del usuario.
 *   4. Agrega el campo `granted_at` de tipo Timestamp (fecha/hora actual).
 *
 * Cómo ejecutar este script con un ID token de administrador:
 *   ADMIN_ID_TOKEN="<firebase_id_token_de_admin>" npx tsx scripts/migrateRoles.ts
 *   (También puedes ejecutar la misma migración con un clic desde el panel `/admin`.)
 */

import fs from 'node:fs';
import path from 'node:path';

interface AppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as AppletConfig;
const dbPath = `projects/${config.projectId}/databases/${config.firestoreDatabaseId || '(default)'}`;
const baseUrl = `https://firestore.googleapis.com/v1/${dbPath}`;

const adminToken = process.env.ADMIN_ID_TOKEN?.trim();
if (!adminToken) {
  console.error(
    'Falta ADMIN_ID_TOKEN. Ejecuta: ADMIN_ID_TOKEN="<token_admin>" npx tsx scripts/migrateRoles.ts\n' +
      'O ejecuta la migración directamente desde el panel /admin con tu cuenta administradora.'
  );
  process.exit(1);
}

interface FsDoc {
  name: string;
  fields?: Record<string, Record<string, unknown>>;
}

async function listCollection(col: string): Promise<FsDoc[]> {
  const res = await fetch(`${baseUrl}/documents/${col}?pageSize=500`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  if (!res.ok) {
    throw new Error(`Error listando ${col} (HTTP ${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { documents?: FsDoc[] };
  return data.documents || [];
}

function docIdFromName(name: string): string {
  const parts = name.split('/');
  return parts[parts.length - 1] || '';
}

function strField(doc: FsDoc, key: string): string {
  const f = doc.fields?.[key];
  return f && typeof f.stringValue === 'string' ? f.stringValue : '';
}

function boolField(doc: FsDoc, key: string): boolean {
  const f = doc.fields?.[key];
  return Boolean(f && f.booleanValue === true);
}

async function main() {
  const [users, businesses, organizations] = await Promise.all([
    listCollection('users'),
    listCollection('businesses'),
    listCollection('organizations'),
  ]);

  const activeBiz = new Set<string>();
  const bizMissingDecl: string[] = [];
  for (const b of businesses) {
    const uid = docIdFromName(b.name);
    if (strField(b, 'estado') === 'ACTIVO' && (strField(b, 'owner_uid') || uid) === uid) {
      activeBiz.add(uid);
    }
    if (!boolField(b, 'declaracion_responsabilidad')) {
      bizMissingDecl.push(uid);
    }
  }

  const activeOrg = new Set<string>();
  for (const o of organizations) {
    const uid = docIdFromName(o.name);
    if (
      strField(o, 'estado') === 'ACTIVO' &&
      boolField(o, 'declaracion_representante') &&
      (strField(o, 'owner_uid') || uid) === uid
    ) {
      activeOrg.add(uid);
    }
  }

  const writes: Array<Record<string, unknown>> = [];

  for (const bizUid of bizMissingDecl) {
    writes.push({
      currentDocument: { exists: true },
      updateMask: { fieldPaths: ['declaracion_responsabilidad'] },
      update: {
        name: `${dbPath}/documents/businesses/${bizUid}`,
        fields: { declaracion_responsabilidad: { booleanValue: true } },
      },
      updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
    });
  }

  let keptEmpresa = 0;
  let keptOrg = 0;
  let onlyCitizen = 0;

  for (const u of users) {
    const uid = docIdFromName(u.name);
    let targetRoles: string[] = ['ciudadano'];
    if (activeBiz.has(uid)) {
      targetRoles = ['ciudadano', 'empresa'];
      keptEmpresa += 1;
    } else if (activeOrg.has(uid)) {
      targetRoles = ['ciudadano', 'organizacion'];
      keptOrg += 1;
    } else {
      onlyCitizen += 1;
    }

    const fotoUrl = strField(u, 'foto_url');
    const estado = strField(u, 'estado') === 'REVOCADO' ? 'REVOCADO' : 'ACTIVO';
    const fieldPaths = ['roles', 'foto_url', 'estado', 'rol']; // 'rol' omitted from fields -> deleted

    writes.push({
      currentDocument: { exists: true },
      updateMask: { fieldPaths },
      update: {
        name: `${dbPath}/documents/users/${uid}`,
        fields: {
          roles: { arrayValue: { values: targetRoles.map((r) => ({ stringValue: r })) } },
          foto_url: { stringValue: fotoUrl },
          estado: { stringValue: estado },
        },
      },
      updateTransforms: [{ fieldPath: 'actualizado_en', setToServerValue: 'REQUEST_TIME' }],
    });
  }

  if (writes.length > 0) {
    const res = await fetch(`${baseUrl}/documents:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes }),
    });
    if (!res.ok) {
      throw new Error(`Commit falló (HTTP ${res.status}): ${await res.text()}`);
    }
  }

  console.log(
    `Migración completada: ${users.length} usuarios procesados (${keptEmpresa} empresa, ${keptOrg} organización, ${onlyCitizen} solo ciudadano).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
