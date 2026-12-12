# Yapamas Security Specification (Public Catalog + Role Guards)

## 1. Data Invariants
1. **Zero PII / Zero `owner_uid` Public Catalog**: Unauthenticated visitors may ONLY read `/public_publications/{id}` when `estado == 'AVAILABLE'` and `/public_businesses/{id}` when `estado == 'ACTIVO'`. Neither collection may ever store `owner_uid`, emails, or user identifiers (`keys().hasOnly(...)`).
2. **Authenticated Writes Only**: Every `create`, `update`, and `delete` across all collections requires `isVerifiedUser()`.
3. **No Self-Assigned Admin**: Users may create their own `/users/{uid}` document only with `rol in ['ciudadano', 'comercio', 'organizacion']` and `estado == 'ACTIVO'`.
4. **PII Isolation**: `/users/{uid}` contains email and personal profile fields; `get` and `list` are restricted to the owner (`uid == request.auth.uid`) or verified admin. `/businesses` and `/publications` (which contain `owner_uid`) require authentication.
5. **Transactional Stock & Projection Integrity**: Stock updates on `/publications/{pubId}` require atomic reservation creation/cancellation/confirmation, and `/public_publications/{pubId}` writes are verified atomically against `getAfter(/publications/{pubId})`.
6. **Admin-Only MIDIS Registry Import & Unique Atomic Code Claim**: Only verified admins may create/delete/release `/midis_ollas_padron/{ollaCode}`. Representatives claim unclaimed active codes atomically alongside `/organizations/{uid}` with `declaracion_representante == true`.
7. **Synchronous Admin Revocation**: Revoked users/organizations are immediately blocked from creating new reservations at the database level.
8. **AI Endpoint & Audit Log Isolation**: `/api/ia/analizar-foto` verifies Firebase ID tokens server-side (blocking unauthenticated visitors), and `/ai_logs/{logId}` is readable/creatable only by the owning verified merchant (`uid == request.auth.uid`) or verified admin.

## 2. Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read of Private Collections**: Unauthenticated client calls `get/list` on `/users`, `/businesses`, `/publications`, `/reservations`, `/organizations`, `/midis_ollas_padron`, `/ai_logs`.
2. **Unauthenticated Read of Non-AVAILABLE Public Publication**: Unauthenticated client calls `get(/public_publications/p1)` when `estado == 'COMPLETED'` or `'CANCELLED'` or `'RESERVED'`.
3. **Unauthenticated Write / Reservation**: Unauthenticated client attempts `create` on `/reservations/*`, `/public_publications/*`, or `/ai_logs/*`.
4. **Owner UID Injection into Public Catalog**: Authenticated user attempts `create` on `/public_publications/p1` or `/public_businesses/b1` containing `owner_uid`.
5. **Self-Admin Escalation**: Create `/users/u1` with `{ ..., rol: "admin" }`.
6. **PII Cross-Read**: User `u2` calls `get(/users/u1)` or `get(/ai_logs/log_of_u1)`.
7. **Unverified Admin Email Spoof**: Request with admin email and `email_verified == false`.
8. **Orphan Public Projection**: User creates `/public_publications/p1` without matching `/publications/p1`.
9. **Double-Claiming MIDIS Code**: User `u2` attempts to claim `/midis_ollas_padron/X1501410001` already claimed by `u1`.
10. **Numeric Ubigeo or Code Poisoning**: Write `ubigeo: 150141` instead of string `"150141"`.
11. **Revoked Organization Reservation**: Revoked organization attempts `create` on `/reservations/*`.
12. **Terminal State Re-open**: Update `/reservations/p1_u2` from `PICKED_UP` back to `CONFIRMED`.
13. **AI Log Tampering**: User attempts to forge `uid != request.auth.uid` or overwrite `estado`/`latencia_ms` on an existing `/ai_logs/{logId}` document.
