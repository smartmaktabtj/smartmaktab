# SmartMaktab Offline Readiness — Production Runbook & Physical Acceptance Checklist

> **Исторический документ. Офлайн-пакет удалён 2026-12-13.** Отдельный офлайн-режим
> (подписанный ZIP + `.sig`, grant-ключи, перенос веб-кода через USB) больше не нужен:
> приложение работает из кеша браузера. Актуальное состояние — `docs/cache-instead-of-offline-package.md`.
> Всё описанное ниже сохранено только как история решений и НЕ является инструкцией к действию.
This document specifies the exact production rollout sequence, cryptographic key ceremony, zero-downtime legacy RPC sunset plan, and physical device acceptance protocol for SmartMaktab's complete offline workflow across Web, Android APK/AAB, and Windows Desktop (Windows 7/8.1/10/11).

---

## 1. Live Production Audit Summary (`waorfkkavzzpbrsvjjln`)

Read-only verification against production Supabase project `waorfkkavzzpbrsvjjln` (`ACTIVE_HEALTHY`, PostgreSQL `17.12.0.000`) confirmed:

- **Applied in production today**: 36 migrations through `20261201115821` (`public.get_license_status`, `smartmaktab_private.user_document_quota`, `public.school_memberships` subscription columns, `public.user_profiles`).
- **Offline migrations applied through SQL Editor**: the user ran the combined v2 SQL successfully. Production read-only checks confirmed both document tables, the private pairing replay table and sync configuration, the checked delete and resolve RPCs, and RLS on the three checked tables. These checks are not a complete verification of every migration statement.
- **Migration history caveat**: SQL Editor did not add the seven version records to `supabase_migrations.schema_migrations`. Do not blindly run `supabase db push` or rerun these migrations. Reconcile the ledger with the actual schema using an approved migration-history procedure before any future automated deployment; the production ledger also differs from the repository's historical migration list.
- **The seven applied offline migrations, in execution order**:
  1. `supabase/migrations/20261201120000_offline_pair_request_replay_guard.sql` (`offline_pair_requests` + `consume_offline_pair_request` atomic service-role replay guard)
  2. `supabase/migrations/20261209000100_local_document_sync.sql` (`user_local_documents` + `user_local_document_revisions` + base sync RPCs)
  3. `supabase/migrations/20261210000100_local_document_sync_access_guards.sql` (`can_sync_local_documents` personal subscription, held-position, active-account, and blacklist enforcement)
  4. `supabase/migrations/20261210000200_document_sync_preserve_conflicts.sql` (conflict preservation & hash-collision refusal)
  5. `supabase/migrations/20261210000300_guard_document_conflict_resolution.sql` (8-arg `sync_local_document_resolve_checked`)
  6. `supabase/migrations/20261210000400_guard_document_deletion.sql` (`sync_local_document_delete_checked`)
  7. `supabase/migrations/20261211000100_local_document_conflict_titles_and_compat.sql` (`conflict_title`, server-confirmed `title` receipts, 9-arg `sync_local_document_resolve_checked` with `p_device_title default null`, decoupled `_checked` RPCs, and `smartmaktab_private.set_legacy_local_document_rpcs(boolean)` sunset toggle)
- **Deliberately NOT applied**: historical `snapshot_author_from_server` remains excluded in accordance with repo migration history.
- **Edge Function and secrets**: production metadata confirmed `offline-pair` ACTIVE, version 1, with `verify_jwt = true`, and both `OFFLINE_GRANT_SIGNING_*` secret names present. An actual authenticated issuance has not yet been verified. The function also verifies the bearer token internally with `auth.getUser(jwt)`; do not change gateway verification without a separate security review.

---

## 2. Cryptographic Trust Key Ceremony (Out-of-Repo)

SmartMaktab enforces strict cryptographic separation across three distinct keys:
1. **Android APK/AAB Signing Keystore (`.jks`)** — signs only Android binaries (`ANDROID_KEYSTORE_BASE64`).
2. **Offline Web Package Signing Keypair (Ed25519 #1)** — signs `SmartMaktab-<X.Y.Z>-Web.zip` -> `.sig` (`OFFLINE_WEB_SIGNING_KEY_BASE64` in GitHub Actions).
3. **Offline Grant Signing Keypair (Ed25519 #2)** — signs `.grant.json` inside the `offline-pair` Supabase Edge Function (`OFFLINE_GRANT_SIGNING_PRIVATE_KEY_BASE64` & `OFFLINE_GRANT_SIGNING_PUBLIC_KEY_BASE64`).

`native/windows/offline-pairing.cjs` and `scripts/generate-offline-trust-keys.cjs` fail closed if `packagePublicKey` and `grantPublicKey` are missing, non-Ed25519, or share identical SPKI bytes.

### Step-by-Step Key Generation & Public-Key Pinning

Run on an operator workstation with an output directory **strictly outside** the git checkout:

```bash
# 1. Generate both distinct Ed25519 keypairs outside the repository and pin ONLY the public keys:
node scripts/generate-offline-trust-keys.cjs \
  --out-dir "$HOME/.smartmaktab-offline-keys-prod" \
  --pin-public

# 2. Verify pinned public keys in native/windows/offline-trust.cjs and shared/offline-trust.mjs:
node scripts/generate-offline-trust-keys.cjs --verify-pinned
```

Files created in `$HOME/.smartmaktab-offline-keys-prod` (`0600` permissions — **never commit, never print to chat, never copy onto USB**):
- `offline-package-private.pem` & `offline-package-public.pem`
- `offline-grant-private.pem` & `offline-grant-public.pem`
- `deployment-secrets.env` containing:
  - `OFFLINE_WEB_SIGNING_KEY_BASE64` -> set in GitHub repository secrets (`gh secret set OFFLINE_WEB_SIGNING_KEY_BASE64 < ...`)
  - `OFFLINE_GRANT_SIGNING_PRIVATE_KEY_BASE64` -> set in Supabase Edge Function secrets
  - `OFFLINE_GRANT_SIGNING_PUBLIC_KEY_BASE64` -> set in Supabase Edge Function secrets

---

## 3. Production Deployment Sequence & Rollback Plan

### Phase 1 — Database Migrations, Secrets & Edge Function (Zero-Downtime Compatible)

1. **Database migrations**: the combined v2 SQL for the 7 migrations (`20261201120000` through `20261211000100`) has been run in production. Reconcile the migration ledger before future automated migration deployment; do not rerun blindly.
   - During Phase 1, `smartmaktab_private.legacy_local_document_rpcs_enabled()` defaults to `true`, so both legacy (`8-arg` resolve / `2-arg` legacy) and new (`9-arg` `sync_local_document_resolve_checked`, standalone `sync_local_document_delete_checked`) clients work simultaneously without downtime.
2. **Set Supabase secrets for `offline-pair`**:
   ```bash
   supabase secrets set --project-ref waorfkkavzzpbrsvjjln \
     --env-file "$HOME/.smartmaktab-offline-keys-prod/deployment-secrets.env"
   ```
   *(Remove `OFFLINE_WEB_SIGNING_KEY_BASE64` from the env file passed to Supabase so Supabase receives only the two `OFFLINE_GRANT_SIGNING_*` variables.)*
3. **Deploy `offline-pair` Edge Function** only after validating the authentication gateway configuration and deployment method. The source imports shared modules outside its function directory; a single-file deployment must bundle those dependencies, not just upload `index.ts`. The current repository configuration specifies `verify_jwt = true`; do not override it without validating the project's JWT configuration and security implications.
4. **Publish Web, Android (`signed-release.yml`), and Windows (`signed-release.yml` / `unsigned-windows-distribution.yml` with `include_offline=true`)** after committing the pinned public keys in `native/windows/offline-trust.cjs` and `shared/offline-trust.mjs`.

### Phase 2 — Legacy RPC Sunset & Instant Rollback

Once all active web, Android, and Windows builds are on the `_checked` RPCs:

```sql
-- Disable legacy 2-arg sync_local_document_resolve and sync_local_document_delete:
select smartmaktab_private.set_legacy_local_document_rpcs(false);

-- Instant zero-migration rollback if an older cached client still calls legacy RPCs:
select smartmaktab_private.set_legacy_local_document_rpcs(true);
```

---

## 4. Physical Device Acceptance Checklist

Current implementation limits and verified-by-code behavior before physical acceptance:

- **Android package download**: the foreground `ReleaseDownloadService` verifies release checksums/sizes. The current update-menu action stores ZIP/SIG in the app-private QR-transfer cache (not a user-selected folder); Windows independently verifies the Ed25519 signature before staging. The legacy document-tree save action remains available only as a compatibility fallback. Force-stop, process death, reboot, or OS kill before the cache is published is **not** proven to resume the download. No physical Android lifecycle test has been performed.
- **Windows USB discovery**: optional drive polling is disabled until the user consents. When enabled, mounted non-system drive letters are scanned periodically and any accepted import still requires explicit confirmation. MTP phones that appear only in Explorer's portable-device view, without a mounted drive letter, are not discovered by this scanner; choose ZIP and SIG manually with the file picker. The initial import action also offers a one-time mounted-drive scan. No physical USB/MTP test has been performed.
- **Windows package ordering**: the signed manifest has `version` and numeric `build`. Selection compares semver first and then build; lower order and different bytes at the same version/build are rejected, while a higher build under the same version (including `1.0.0`) can be selected. The online update-menu action now stages and selects a successfully verified release without a file/folder picker. Selection prepares it for future offline use only: the application is not launched or automatically activated, and the user still needs the applicable personal offline authorization. If the selection pointer is missing, recovery is bounded by the highest valid package already staged in the local store; an older staged package cannot be selected as a fresh install. The local data/package folders are not removed by this flow. This is an application-level rollback guard, not tamper-proof storage against an administrator who edits or erases all local app data.
- **Release readiness**: published UI and native EXE updates are separate. The EXE's ordinary window loads the live GitHub Pages site; after web changes are merged and Pages publishes them, a reinstall should not be needed for those UI changes, though a cached page may need a normal restart/reload. Offline package import, grant authorization, Android lifecycle recovery, Windows DPAPI, physical USB/MTP, and authenticated production issuance still require acceptance tests.

 Automated CI (`npm test`, PGlite SQL tests, JVM `PcPhoneTransferTest`, and Playwright browser tests) verifies cryptographic envelopes, SQL guards, cache staging, and UI flows, **but cannot substitute for physical hardware testing** of Android WebView asset interception, USB OTG / MTP file transfer, Windows DPAPI (`safeStorage`), and real OS network transitions. Execute every check below on real hardware before signing off a production release:

### A. Standalone Offline Android APK (`MainActivity.java` + `assets/web`)
- [ ] **A1. Online install & sign-in**: Install release APK on a physical Android phone, sign in to a verified school/office/raesat account, open cabinet, download at least 1 textbook PDF for offline reading, and create 1 local Word document.
- [ ] **A2. Cold offline launch**: Force-stop the SmartMaktab app, enable Airplane Mode (Wi-Fi + mobile data off), and launch the app cold. Verify `index.html` and the user's cabinet open cleanly on `https://smartmaktabtj.github.io/smartmaktab/...` from verified bundled `assets/web` with identical `localStorage` and SQLite data.
- [ ] **A3. Offline book reading & document editing**: In Airplane Mode, open the cached textbook in Kitobkhona/cabinet PDF reader (verify all pages render via bundled `vendor/pdf/pdf.worker.min.mjs`) and edit/save a local document.
- [ ] **A4. Full Online → Offline → Online cycle & captive-portal / unreachable-host check**:
  - Start online in `LIVE` mode, enable Airplane Mode during session, navigate to another cabinet (verify seamless switch to `BUNDLED` without mixed JS/CSS versions), edit an unsaved input/Word document, then disable Airplane Mode: verify `WebAssetRouting` defers reload while the editor/input is active (zero lost keystrokes, subresources stay `BUNDLED`), and transitions cleanly back to `LIVE` once idle or on next navigation with 100% preserved `localStorage` and `SmartMaktabDb` SQLite data.
  - Connect to a Wi-Fi network without internet access or behind a captive portal (or block `smartmaktabtj.github.io` at router/DNS while `NET_CAPABILITY_INTERNET` is reported): verify `MainActivity` falls back to `BUNDLED` mode without looping, rejects captive-portal redirects/HTML on background `manifest.webmanifest` probes, and automatically recovers to `LIVE` once upstream access to `smartmaktabtj.github.io` is restored.
- [ ] **A5. Cached textbook background update**: Open a cached textbook in both the cabinet PDF reader and Kitobkhona reader while online after publishing an updated PDF (and also under simulated mid-download disconnect): verify cached book opens immediately with zero network wait, mid-download disconnects preserve the existing cached PDF, and complete verified updates replace the cached copy atomically.

### B. Offline Windows PC Provisioning via Phone + USB (`SmartMaktab-X.Y.Z-Web.zip` + `.grant.json` + `.smdat`)
- [ ] **B1. Pairing request on offline PC**: On an offline Windows PC (test Windows 10/11 x64 and Windows 7/8.1 x86/ia32 if targeted), click **Create Pairing Request**, save `SmartMaktab-<requestId>.pair.json` to USB, and keep the 8-character human confirmation code visible on the PC screen.
- [ ] **B2. Phone verification & grant generation**: Connect USB to the online Android phone (or copy via cable), open `SmartMaktab-<requestId>.pair.json` in SmartMaktab, verify the 8-character PC code matches, confirm issuance via `offline-pair`, and save `.grant.json` + `.smdat` (plus `SmartMaktab-<ver>-Web.zip` + `.sig` downloaded from GitHub release) onto the USB stick.
- [ ] **B3. Windows USB consent offer & manual fallback**: Insert the USB stick into the offline Windows PC and start package import:
  - With the optional USB watcher enabled by the user, verify a newly mounted drive produces a consent prompt; without that setting, start **Accept offline package** to scan mounted drives. Test acceptance and manual selection. An MTP phone without a drive letter is not visible to drive scanning: use the manual picker to select the ZIP and SIG. Discovery itself never imports without consent.
  - Import `.grant.json` + `.smdat`; verify offline cabinet window opens with user's `v2` scoped records, local documents (>2 MB tested), and `.docx` export working offline.
- [ ] **B4. Expiry & clock-rollback fail-closed check**: Roll the Windows system clock backward by >10 minutes (verify offline launch fails closed), restore real time, and verify access stops strictly at `subscription_expires_at` (zero grace period for personal subscriptions).

### C. Offline PC -> Phone -> Cloud Document Sync (`.smphone.json`)
- [ ] **C1. Export from offline Windows PC**: Create/edit documents (including a `raesat-*` or `office-*` role and a renamed document title) on the offline Windows PC, export `.smphone.json` via `saveTransferFile` to USB, and note the 9-character access code (`XXX-XXX-XXX`).
- [ ] **C2. Import & push on Android phone**: Open the `.smphone.json` file on the Android phone (including testing a file renamed by Android Downloads with a ` (1)` suffix), enter the 9-character code, verify queued documents push to Supabase when online, and save the `.smphone.answer.json` receipt file.
- [ ] **C3. Receipt import & conflict/deleted safety**:
  - Import `.smphone.answer.json` back on the offline PC and verify `remoteRevision` updates cleanly.
  - Edit the same document on cloud first, then push an older-base edit via `.smphone.json`: verify **both** versions and **both** titles (`title` and `conflict_title`) are preserved in conflict state without silent overwrite.
  - Delete a document on cloud, then push a local edit: verify the local copy is preserved as `serverDeleted` until the user explicitly chooses **Recover as new copy** or **Discard**.

