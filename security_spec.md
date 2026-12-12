# Yapamas Security Specification (Etapas 2 y 3)

## 1. Data Invariants
1. **No Self-Assigned Admin**: Users may create their own `/users/{uid}` document only with `rol in ['ciudadano', 'comercio', 'organizacion']` and `estado == 'ACTIVO'`. Setting `rol == 'admin'` or writing to `/admins/{uid}` is strictly denied.
2. **PII Isolation**: `/users/{uid}` contains email and personal profile fields; `get` and `list` are restricted to the owner (`uid == request.auth.uid`) or verified admin.
3. **Business Ownership**: A `/publications/{pubId}` can only be created if `incoming().owner_uid == request.auth.uid` and the referenced `/businesses/{business_id}` exists, is owned by `request.auth.uid`, and has `estado == 'ACTIVO'`.
4. **Transactional Stock Integrity**: Stock updates on `/publications/{pubId}` by a buyer require an atomic reservation creation/cancellation in `/reservations/{publicationId}_{uid}` (`existsAfter` / `getAfter`) and must satisfy `cantidad_reservada + cantidad_entregada <= cantidad_total`.
5. **Terminal State Locking**: Once a reservation reaches `PICKED_UP` or `CANCELLED`, non-admin updates are denied.
6. **Verified Impact Events**: An `/impact_events/{eventId}` can only be created atomically alongside a reservation transition to `PICKED_UP` (`getAfter`).
7. **Temporal Integrity**: `creado_en`, `actualizado_en`, `fecha_declaracion`, `reclamado_en`, and `fecha` must equal `request.time`.
8. **Admin-Only MIDIS Registry Import**: Only a verified admin (`isAdmin()`) may create, re-import, delete, or revoke/release records in `/midis_ollas_padron/{ollaCode}`. `codigo_olla_comun` (always matching doc ID) and `ubigeo` (6 digits) must strictly be `string`.
9. **Unique Atomic Code Claim & Representative Declaration**: Claiming a `/midis_ollas_padron/{ollaCode}` record is only allowed when `existing().estado == 'ACTIVO'`, `existing().reclamado_por_uid == null`, and `existing().revocada_por_admin == false`, and MUST occur atomically with creating `/organizations/{request.auth.uid}` where `declaracion_representante == true` and `codigo_olla_comun == ollaCode`.
10. **Synchronous Admin Revocation**: When an admin revokes an organization (`organizations/{uid}.estado = 'REVOCADO'`, `users/{uid}.estado = 'REVOCADO'`, `midis_ollas_padron/{ollaCode}.revocada_por_admin = true`), creating new reservations is immediately denied by Firestore rules.

## 2. Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Self-Admin Escalation**: Create `/users/u1` with `{ ..., rol: "admin" }`.
2. **Shadow Field Injection**: Create `/users/u1` or `/midis_ollas_padron/X1501410001` with extra ghost key `{ ..., isVerified: true }`.
3. **PII Cross-Read**: User `u2` calls `get(/users/u1)`.
4. **Unverified Admin Email Spoof**: Request with `email == "bonifaciorosalesgean@gmail.com"` and `email_verified == false`.
5. **Orphan Publication**: Create `/publications/p1` referencing nonexistent `business_id: "fake_biz"`.
6. **Spoofed Owner Publication**: User `u2` creates `/publications/p1` with `owner_uid: "u1"`.
7. **Overbooking Stock**: Update `/publications/p1` with `cantidad_reservada: 999` exceeding `cantidad_total`.
8. **Orphan Stock Mutation**: Buyer updates `/publications/p1` `cantidad_reservada` without atomically creating `/reservations/p1_u2`.
9. **Terminal State Re-open**: Update `/reservations/p1_u2` from `PICKED_UP` back to `CONFIRMED`.
10. **Role Mutation on Self Update**: User `u1` updates own `/users/u1` changing `rol` from `"ciudadano"` to `"admin"` or `estado` to `"ACTIVO"` after revocation.
11. **Non-Admin MIDIS Import**: Non-admin user attempts `create` or `delete` on `/midis_ollas_padron/X1501410001`.
12. **Double-Claiming Already Claimed Code**: User `u2` attempts to claim `/midis_ollas_padron/X1501410001` when `existing().reclamado_por_uid == "u1"`.
13. **Claiming Without Representative Declaration**: User `u1` attempts to create `/organizations/u1` with `declaracion_representante: false`.
14. **Numeric Ubigeo or Code Poisoning**: Write `/midis_ollas_padron/X1501410001` or `/organizations/u1` with `ubigeo: 150141` (number instead of string `"150141"`).
15. **Revoked Organization Reservation**: Organization with `estado == 'REVOCADO'` attempts to create `/reservations/{pubId}_{uid}`.
16. **Orphan Organization Role**: User creates `/users/u1` with `rol: "organizacion"` without atomically creating `/organizations/u1`.
