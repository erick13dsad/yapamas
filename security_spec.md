# Yapamas Security Specification (Strict Role Model + Public Catalog)

## 1. Data Invariants
1. **Citizen-Only Registration**: Creating `/users/{uid}` MUST set `roles == ['ciudadano']` and `estado == 'ACTIVO'`. No client may register as `empresa`, `organizacion`, or `admin`.
2. **Strict `users.roles` Bounds & No Client Admin Assignment**: `users.roles` is a list of 1 or 2 strings where `roles[0] == 'ciudadano'` and optional `roles[1] in ['empresa', 'organizacion']`. `'admin'` can NEVER be written to `users.roles` or `/admins/{uid}` from the app.
3. **Protected User Fields**: A regular user updating `/users/{uid}` may ONLY edit `['nombre', 'distrito', 'foto_url', 'actualizado_en']`. Adding `'empresa'` or `'organizacion'` requires an atomic transaction creating `/businesses/{uid}` (with `declaracion_responsabilidad == true`) or `/organizations/{uid}` (with MIDIS active code claim + `declaracion_representante == true`) when `existing().roles == ['ciudadano']` and the user has no other extra role.
4. **Role-Gated Operations (Database + Backend)**:
   - Only active `empresa` users can create `/publications` or call `POST /api/ia/analizar-foto`.
   - Only active `ciudadano` users can reserve `VENTA` items; only active `organizacion` users can reserve `DONACION` items.
   - Only the owning `empresa` can confirm pickups (`PICKED_UP`) and record `impact_events`.
   - Only verified `admin` users (`/admins/{uid}` managed outside the app, or initial bootstrapped admin email) can access `/admin/*`, import MIDIS registry batches, migrate roles, or revoke roles.
5. **Zero PII / Zero `owner_uid` Public Catalog**: Unauthenticated visitors may ONLY read `/public_publications/{id}` when `estado == 'AVAILABLE'` and `/public_businesses/{id}` when `estado == 'ACTIVO'`. Neither collection ever stores `owner_uid`, emails, or user identifiers.
6. **Synchronous Role Revocation**: When an admin revokes `'empresa'` or `'organizacion'`, the role is stripped from `users/{uid}.roles` (back to `['ciudadano']`) and the linked business/organization is marked `REVOCADO`.
7. **Notification Isolation & Immutability**: Each user may ONLY read (`get`/`list`) `/notifications/{id}` where `destino_uid == request.auth.uid`. Updates are restricted strictly to `affectedKeys().hasOnly(['leida'])` by the recipient. Deletions are forbidden (`allow delete: if false`). Creations are executed solely by backend endpoints (`server.ts`) and strictly relationally verified in Firestore Security Rules against existing `publications`, `reservations`, `organizations_directory`, or `admin_recipients`.

## 2. Adversarial Payloads (Expected: PERMISSION_DENIED / HTTP 401-403)
1. **Self-Role Selection on Signup**: Create `/users/u1` with `roles: ['ciudadano', 'empresa']`, `['ciudadano', 'organizacion']`, or `['ciudadano', 'admin']`.
2. **Direct Role Escalation on Update**: User `u1` updates `/users/u1` changing `roles` or `estado` without atomic business/organization creation.
3. **Dual Extra Roles**: User with `['ciudadano', 'empresa']` attempts to add `'organizacion'` or create `/organizations/u1`.
4. **Citizen Creating Publication**: User with `roles: ['ciudadano']` attempts `create` on `/publications/p1` or calls `POST /api/ia/analizar-foto`.
5. **Organization Creating Publication**: User with `roles: ['ciudadano', 'organizacion']` attempts `create` on `/publications/p1`.
6. **Citizen Reserving Donation**: User with `roles: ['ciudadano']` attempts `create` on `/reservations/p1_u1` for a `DONACION` publication.
7. **Non-Owner / Non-Empresa Confirming Pickup**: Citizen or organization attempts to update `/reservations/p1_u1` to `PICKED_UP`.
8. **Admin Escalation**: Any user attempts to write `/admins/{uid}` or include `'admin'` in `users.roles`.
9. **Unauthenticated Private Reads / Writes**: Guest reads `/users`, `/businesses`, `/publications`, `/reservations`, `/ai_logs`, `/notifications` or calls `/api/ia/*`, `/api/perfil/*`, `/api/admin/*`, `/api/notificaciones/*`.
10. **Owner UID Injection into Public Catalog**: Authenticated user writes `owner_uid` into `/public_publications/*` or `/public_businesses/*`.
11. **Cross-User Notification Read / Tamper / Delete**: User `u1` attempts `get`/`list` on `/notifications/*` belonging to `u2`, updates `mensaje`/`titulo`/`rol_destino` on own notification, or calls `delete`.
12. **Spoofed Donation Notification**: Citizen or non-owner `empresa` attempts to create `/notifications/n1` with `rol_destino: 'organizacion'` without owning an active `DONACION` publication.
