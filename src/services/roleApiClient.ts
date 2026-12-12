import { auth } from '../firebase';
import type { GrantedUserRole, MidisLookupResult } from '../types/yapamas';

async function getBearerToken(forceRefresh = false): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Debes iniciar sesión para realizar esta acción.');
  }
  return user.getIdToken(forceRefresh);
}

export interface EnrollEmpresaPayload {
  nombre: string;
  rubro: string;
  distrito: string;
  direccion: string;
  lat: number;
  lng: number;
  declaracion_responsabilidad: boolean;
}

export async function requestEmpresaRoleOnServer(
  payload: EnrollEmpresaPayload
): Promise<{ roles: GrantedUserRole[]; businessId: string }> {
  const token = await getBearerToken();
  const res = await fetch('/api/perfil/rol-empresa', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    roles?: GrantedUserRole[];
    businessId?: string;
    error?: string;
  };

  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'No pudimos activar el rol de empresa.');
  }

  // Force token refresh so the client reflects the new role immediately
  await auth.currentUser?.getIdToken(true);

  return {
    roles: data.roles || ['ciudadano', 'empresa'],
    businessId: data.businessId || auth.currentUser?.uid || '',
  };
}

export async function lookupMidisOllaOnServer(codigoOllaComun: string): Promise<MidisLookupResult> {
  const token = await getBearerToken();
  const res = await fetch('/api/perfil/olla/buscar', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ codigo_olla_comun: codigoOllaComun }),
  });

  const data = (await res.json().catch(() => ({}))) as MidisLookupResult & {
    ok?: boolean;
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || data.message || 'No pudimos consultar el padrón MIDIS.');
  }

  return {
    status: data.status || 'not_found',
    record: data.record ?? null,
    message: data.message || '',
  };
}

export async function requestOrganizacionRoleOnServer(payload: {
  codigo_olla_comun: string;
  declaracion_representante: boolean;
  direccion?: string;
  lat?: number;
  lng?: number;
  ubicacion_confirmada?: boolean;
}): Promise<{ roles: GrantedUserRole[]; organizationId: string; codigoOllaComun: string }> {
  const token = await getBearerToken();
  const res = await fetch('/api/perfil/rol-organizacion', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    roles?: GrantedUserRole[];
    organizationId?: string;
    codigoOllaComun?: string;
    error?: string;
  };

  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'No pudimos vincular esta olla común.');
  }

  // Force token refresh so the client reflects the new role immediately
  await auth.currentUser?.getIdToken(true);

  return {
    roles: data.roles || ['ciudadano', 'organizacion'],
    organizationId: data.organizationId || auth.currentUser?.uid || '',
    codigoOllaComun: data.codigoOllaComun || payload.codigo_olla_comun,
  };
}

export async function adminRevokeOrRestoreRoleOnServer(payload: {
  targetUid: string;
  targetRole: 'empresa' | 'organizacion';
  action: 'REVOCAR' | 'REACTIVAR';
}): Promise<{ roles: GrantedUserRole[]; entityStatus: 'ACTIVO' | 'REVOCADO' }> {
  const token = await getBearerToken();
  const res = await fetch('/api/admin/revocar-rol', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    roles?: GrantedUserRole[];
    entityStatus?: 'ACTIVO' | 'REVOCADO';
    error?: string;
  };

  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'No pudimos actualizar el rol del usuario.');
  }

  return {
    roles: data.roles || ['ciudadano'],
    entityStatus: data.entityStatus || (payload.action === 'REVOCAR' ? 'REVOCADO' : 'ACTIVO'),
  };
}
