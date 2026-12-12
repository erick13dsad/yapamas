import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAPPED_ADMIN_EMAIL = 'bonifaciorosalesgean@gmail.com';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function formatFriendlyFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  const lower = raw.toLowerCase();
  const isRead = operationType === OperationType.GET || operationType === OperationType.LIST;
  const prefix = isRead ? 'No se pudo cargar' : 'No se pudo guardar';

  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return `${prefix}: permisos insuficientes en Firestore (${path || 'colección'}). Verifica tu sesión, rol activo o las reglas de seguridad.`;
  }
  if (lower.includes('failed-precondition') && lower.includes('index')) {
    return `${prefix}: falta un índice compuesto en Firestore para esta consulta (${path || 'colección'}).`;
  }
  if (lower.includes('unavailable') || lower.includes('network') || lower.includes('offline')) {
    return `${prefix}: sin conexión con Firestore. Revisa tu internet e intenta nuevamente.`;
  }
  if (lower.includes('not-found')) {
    return `${prefix}: el documento solicitado no existe en Firestore (${path || 'colección'}).`;
  }
  if (lower.includes('already-exists')) {
    return `${prefix}: este registro ya existe en Firestore.`;
  }
  if (raw && !raw.startsWith('{')) {
    return `${prefix}: ${raw}`;
  }
  return `${prefix}: ocurrió un error al comunicarse con la base de datos.`;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', errInfo);
  throw new Error(formatFriendlyFirestoreError(error, operationType, path));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
