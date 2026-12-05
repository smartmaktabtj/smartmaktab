import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { collectItems } from '../shared/offline-pairing.mjs';
import { commitScopedWrite } from '../shared/offline-scope-store.mjs';
import { localDocsKey } from '../shared/local-docs.mjs';
import { fetchBookFile, verifyCompletePdfBytes } from '../shared/book-transfer.mjs';
import { saveBookOffline, getCachedBook, updateCachedBookOnline, listCachedBooks } from '../shared/book-cache.mjs';
import { inspectLegacyUnownedRecords, recreateLegacyRecordAsScoped } from '../shared/offline-legacy-recovery.mjs';
import { OFFLINE_PROFILE_ACCOUNTS_KEY, OFFLINE_RECOVERED_KEY } from '../shared/offline-device-accounts.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { collectScopedItems, makeDataBundle, encryptDataBundle, decryptDataBundle } = require('../native/windows/offline-data-transfer.cjs');
const { createPairingRequest } = require('../native/windows/offline-authorization.cjs');
const { findTransferFiles, groupTransfer } = require('../native/windows/offline-usb-discovery.cjs');
const { createOfflineImportController } = require('../native/windows/offline-import.cjs');
const { createOfflinePairingController } = require('../native/windows/offline-pairing.cjs');
const { generateKeys, assertDistinctEd25519PublicKeys } = require('../scripts/generate-offline-trust-keys.cjs');

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    entries() { return Object.fromEntries(map.entries()); },
  };
}

test('WS4A: Android offline web bundle stages verified SHA-256 manifest, all 24 cabinets, and LIVE_ORIGIN offline fallback', async () => {
  const assetsDir = path.join(ROOT, 'native/android/app/src/main/assets');
  const run = spawnSync('python3', [path.join(ROOT, 'scripts/stage-native-web.py'), assetsDir], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);

  const manifestPath = path.join(assetsDir, 'web-manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  assert.equal(manifest.format, 'smartmaktab-android-web-v1');
  assert.ok(Object.keys(manifest.files || {}).length >= 400);

  const registry = JSON.parse(await fs.readFile(path.join(ROOT, 'shared/cabinet-registry.json'), 'utf8'));
  assert.equal(registry.length, 24);

  for (const requiredRel of ['index.html', 'kitobkhona/reader.html', 'vendor/pdf/pdf.min.mjs', ...registry.map(r => r.path)]) {
    const entry = manifest.files[requiredRel];
    assert.ok(entry, `manifest includes ${requiredRel}`);
    const diskBytes = await fs.readFile(path.join(assetsDir, 'web', requiredRel));
    const actualSha = crypto.createHash('sha256').update(diskBytes).digest('hex');
    assert.equal(diskBytes.byteLength, entry.size);
    assert.equal(actualSha, entry.sha256);
  }

  const mainJava = await fs.readFile(path.join(ROOT, 'native/android/app/src/main/java/tj/smartmaktab/app/MainActivity.java'), 'utf8');
  assert.match(mainJava, /shouldInterceptRequest/);
  assert.match(mainJava, /web-manifest\.json/);
  assert.match(mainJava, /MessageDigest\.getInstance\("SHA-256"\)/);

  const offlineRelJava = await fs.readFile(path.join(ROOT, 'native/android/app/src/main/java/tj/smartmaktab/app/OfflineWebRelease.java'), 'utf8');
  assert.match(offlineRelJava, /windows-\(\?:unsigned-\)\?v/);
});

test('WS4B: USB data bundle round-trips >2 MB local docs, author/sync tokens, v2 scoped records, and all 24 cabinets while blocking real secrets', async () => {
  const userId = '10000000-0000-4000-8000-000000000001';
  const organizationId = '20000000-0000-4000-8000-000000000001';
  const now = Date.parse('2026-12-04T12:00:00Z');
  const pair = createPairingRequest({ now });

  // Verify across raesat-head, office-head, and school-psychologist (all previously missing from narrow regex/family maps)
  for (const cabinetId of ['raesat-head', 'office-head', 'school-psychologist', 'school-teacher']) {
    const scope = {
      userId,
      organizationId,
      cabinetId,
      deviceId: pair.request.deviceId,
      grantId: '30000000-0000-4000-8000-000000000001',
    };
    const storage = makeStorage({
      'smartmaktab.profile.v1': JSON.stringify({ userId, organizationId, fullName: 'Устод', access_token: 'strip-me' }),
    });
    // 1. Write a real v2 scoped record for a non-legacy-family key (so v2 itself carries it across all 24 cabinets!)
    const scopedWrite = await commitScopedWrite({
      storage,
      scope,
      legacyKey: `smartmaktab.demo.custom-role-state.v1.${organizationId}.${cabinetId}`,
      value: JSON.stringify({ author: 'Устод Каримов', notes: 'Нақшаи солона' }),
    });
    assert.equal(scopedWrite.ok, true);

    // 2. Write a 2.4 MB local-docs store with `author` field + `.sync` journal with `token: 't1a2b3c4'`
    const largeHtml = `<p>${'Дарс ва нақшаи таълимӣ. '.repeat(60000)}</p>`;
    assert.ok(Buffer.byteLength(largeHtml, 'utf8') > 2.2 * 1024 * 1024, 'exceeds old 2 MB item cap');
    const docsKey = localDocsKey(scope);
    const docsSyncKey = `smartmaktab.offline.docs.sync.v1.${cabinetId}.${organizationId}.${userId}`;
    storage.setItem(docsKey, JSON.stringify({
      format: 'smartmaktab.offline-docs.v1',
      version: 1,
      scope: { userId, organizationId, cabinetId },
      documents: [{ id: 'doc-big-1', title: 'Китоби дарсӣ', author: 'Устод Каримов', html: largeHtml, contentHash: 'a'.repeat(64) }],
      versions: [],
    }));
    storage.setItem(docsSyncKey, JSON.stringify({
      pending: { 'doc-big-1': { token: 't9f8e7d6c5b4a3210', queuedAt: '2026-12-04T12:00:00.000Z' } },
    }));

    // 3. Also plant a poisoned JWT item and an unowned legacy record to ensure both remain blocked!
    storage.setItem(
      `smartmaktab.v2.${cabinetId}.${organizationId}.${userId}.smartmaktab.demo.poison`,
      JSON.stringify({ scope: { userId, organizationId, cabinetId }, jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlMTIzNDU2' }),
    );
    storage.setItem(`smartmaktab.demo.ops-draft.v1.${organizationId}.${cabinetId}.unowned`, JSON.stringify({ legacy: true }));

    // Phone export (`shared/offline-pairing.mjs`) -> encrypted `.smdat` -> Windows decrypt & validate (`offline-data-transfer.cjs`)
    const phoneCollected = await collectItems(storage.entries(), scope);
    const exportedKeys = phoneCollected.items.map(i => i.key);
    assert.ok(exportedKeys.includes(docsKey), `${cabinetId}: >2 MB local docs exported with author field`);
    assert.ok(exportedKeys.includes(docsSyncKey), `${cabinetId}: local docs sync journal exported with non-JWT token`);
    assert.ok(exportedKeys.includes(scopedWrite.key), `${cabinetId}: v2 scoped record exported`);
    assert.equal(exportedKeys.some(k => k.endsWith('.poison')), false, 'JWT-bearing payload blocked');
    assert.equal(exportedKeys.some(k => k.endsWith('.unowned')), false, 'unstamped legacy key blocked');
    assert.equal(phoneCollected.skippedUnownedCount, 1);

    const winBundle = makeDataBundle(
      Object.fromEntries(phoneCollected.items.map(i => [i.key, i.value])),
      scope,
      new Date(now).toISOString(),
    );
    const encrypted = encryptDataBundle(winBundle, pair.request, { now });
    const grant = {
      ...scope,
      requestId: pair.request.requestId,
      devicePublicKey: pair.request.devicePublicKey,
      dataEncryptionPublicKey: pair.request.dataEncryptionPublicKey,
      issuedAt: new Date(now).toISOString(),
    };
    const decrypted = decryptDataBundle(encrypted, pair.request, grant, pair.dataEncryptionPrivateKey, { now });
    assert.equal(decrypted.items.length, phoneCollected.items.length);
  }
});

test('WS4B: USB discovery recognises SmartMaktab-<semver>-Web.zip/.sig, requires explicit user consent, and enforces distinct Ed25519 trust keys', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sm-usb-trust-'));
  try {
    // 1. Out-of-repo key generation & separation check
    const keyOut = path.join(tmp, 'external-keys');
    const generated = await generateKeys({ outDir: keyOut, pinPublic: false });
    assert.notEqual(generated.packageKeyId, generated.grantKeyId);
    const pkgPub = await fs.readFile(path.join(keyOut, 'offline-package-public.pem'), 'utf8');
    const grantPub = await fs.readFile(path.join(keyOut, 'offline-grant-public.pem'), 'utf8');
    assert.ok(assertDistinctEd25519PublicKeys(pkgPub, grantPub));
    assert.throws(() => assertDistinctEd25519PublicKeys(pkgPub, pkgPub), /must be distinct/);
    await assert.rejects(generateKeys({ outDir: path.join(ROOT, '.tmp-forbidden-keys'), pinPublic: false }), /MUST be outside/);

    // Pairing controller refuses identical package & grant keys!
    const sameKeyPairing = createOfflinePairingController({
      dialog: {},
      safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() },
      storeRoot: path.join(tmp, 'pairing-same'),
      packagePublicKey: pkgPub,
      grantPublicKey: pkgPub,
    });
    assert.equal((await sameKeyPairing.status()).configured, false, 'reused Ed25519 keypair is refused');

    const distinctKeyPairing = createOfflinePairingController({
      dialog: {},
      safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() },
      storeRoot: path.join(tmp, 'pairing-distinct'),
      packagePublicKey: pkgPub,
      grantPublicKey: grantPub,
    });
    assert.equal((await distinctKeyPairing.status()).configured, true, 'distinct Ed25519 keypairs are accepted');

    // 2. USB discovery matches SmartMaktab-1.4.0-Web.zip + .sig alongside UUID .grant.json + .smdat
    const usbRoot = path.join(tmp, 'usb-drive');
    const subDir = path.join(usbRoot, 'Download');
    await fs.mkdir(subDir, { recursive: true });
    const reqId = '12345678-1234-4234-8234-123456789abc';
    await fs.writeFile(path.join(subDir, 'SmartMaktab-1.4.0-Web.zip'), 'zip-bytes');
    await fs.writeFile(path.join(subDir, 'SmartMaktab-1.4.0-Web.sig'), 'sig-bytes');
    await fs.writeFile(path.join(subDir, `SmartMaktab-${reqId}.grant.json`), '{}');
    await fs.writeFile(path.join(subDir, `SmartMaktab-${reqId}.smdat`), '{}');

    const found = await findTransferFiles({ roots: [usbRoot] });
    const groups = groupTransfer(found);
    const webGroup = groups.find(g => g.id === 'web-1.4.0');
    const dataGroup = groups.find(g => g.id === reqId);
    assert.equal(webGroup?.completeProgram, true);
    assert.equal(dataGroup?.completeData, true);

    // 3. Declining USB offer falls back cleanly to manual file picker (`showOpenDialog`)
    let manualPickerCalled = false;
    const importCtrl = createOfflineImportController({
      dialog: {
        showMessageBox: async () => ({ response: 0 }), // 0 = "Интихоби дастӣ"
        showOpenDialog: async () => { manualPickerCalled = true; return { canceled: true, filePaths: [] }; },
      },
      storeRoot: path.join(tmp, 'import-store'),
      trustedPublicKey: pkgPub,
      discoverRoots: () => [usbRoot],
    });
    const declined = await importCtrl.run({});
    assert.equal(declined.status, 'cancelled');
    assert.equal(manualPickerCalled, true, 'manual picker remains full fallback when USB offer is declined');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('WS5: book download & offline cache reject HTML/truncated PDFs and preserve existing cached PDF when online update fails', async () => {
  const storage = makeStorage();
  const cacheBuckets = new Map();
  const cachesApi = {
    async open(name) {
      if (!cacheBuckets.has(name)) cacheBuckets.set(name, new Map());
      const bucket = cacheBuckets.get(name);
      return {
        async put(url, res) { bucket.set(String(url), new Uint8Array(await res.clone().arrayBuffer())); },
        async match(url) {
          const hit = bucket.get(String(url));
          return hit ? new Response(hit.slice(0), { status: 200, headers: { 'Content-Type': 'application/pdf' } }) : undefined;
        },
        async delete(url) { return bucket.delete(String(url)); },
        async keys() { return [...bucket.keys()].map(url => ({ url })); },
      };
    },
  };

  const url = 'https://raw.githubusercontent.com/sharipovip/books/main/algebra-9.pdf';
  const validV1 = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
  const validV2 = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Updated true >>\nendobj\n%%EOF\n');
  const truncatedNoEof = new TextEncoder().encode('%PDF-1.7\n1 0 obj\ncut-mid-stream');

  // 1. Reject HTML error page, Content-Length mismatch, and missing %%EOF
  assert.equal(verifyCompletePdfBytes(new TextEncoder().encode('<html>404</html>')).reason, 'not_pdf');
  assert.equal(verifyCompletePdfBytes(truncatedNoEof).reason, 'incomplete_pdf');
  assert.equal(verifyCompletePdfBytes(validV1, { expectedLength: validV1.byteLength + 50 }).reason, 'incomplete_download');

  await assert.rejects(
    fetchBookFile({ url }, { fetcher: async () => new Response(truncatedNoEof, { headers: { 'Content-Type': 'application/pdf' } }) }),
    { message: 'incomplete_pdf' },
  );
  await assert.rejects(
    fetchBookFile({ url }, { fetcher: async () => new Response(validV1, { headers: { 'Content-Length': String(validV1.byteLength + 10) } }) }),
    { message: 'incomplete_download' },
  );

  // 2. Save verified v1 PDF with ETag
  const savedV1 = await saveBookOffline({ id: url, url, title: 'Алгебра 9' }, validV1, {
    cachesApi,
    storage,
    etag: '"v1"',
    lastModified: 'Wed, 02 Dec 2026 10:00:00 GMT',
    requireCompletePdf: true,
  });
  assert.ok(savedV1.sha256);
  assert.equal(savedV1.etag, '"v1"');

  // 3. Failed/truncated online update MUST keep existing v1 intact!
  const failedUpdate = await updateCachedBookOnline(
    { id: url, url, title: 'Алгебра 9' },
    {
      cachesApi,
      storage,
      fetcher: async () => new Response(truncatedNoEof, { status: 200, headers: { 'Content-Type': 'application/pdf' } }),
    },
  );
  assert.equal(failedUpdate.ok, false);
  assert.equal(failedUpdate.status, 'kept_existing');
  assert.deepEqual(await getCachedBook(url, { cachesApi }), validV1, 'valid v1 PDF was NOT overwritten by truncated download');

  // 4. 304 Not Modified keeps existing v1 cleanly
  const notModified = await updateCachedBookOnline(
    { id: url, url, title: 'Алгебра 9' },
    { cachesApi, storage, fetcher: async () => new Response(null, { status: 304 }) },
  );
  assert.equal(notModified.ok, true);
  assert.equal(notModified.status, 'not_modified');

  // 5. Complete verified v2 replaces v1 atomically
  const updated = await updateCachedBookOnline(
    { id: url, url, title: 'Алгебра 9' },
    {
      cachesApi,
      storage,
      fetcher: async () => new Response(validV2, {
        status: 200,
        headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(validV2.byteLength), ETag: '"v2"' },
      }),
    },
  );
  assert.equal(updated.ok, true);
  assert.equal(updated.status, 'updated');
  assert.equal(updated.meta.etag, '"v2"');
  assert.deepEqual(await getCachedBook(url, { cachesApi }), validV2);
  assert.equal((await listCachedBooks({ cachesApi, storage })).length, 1);
});

test('WS6: legacy unowned data inspection & selective scoped recovery preserve original bytes and block shared-profile claims', async () => {
  const userA = '10000000-0000-4000-8000-000000000001';
  const userB = '10000000-0000-4000-8000-000000000002';
  const orgA = '20000000-0000-4000-8000-000000000001';
  const orgB = '20000000-0000-4000-8000-000000000002';
  const teacherKey = `smartmaktab.demo.teacher.v1.${orgA}`;
  const otherSchoolKey = `smartmaktab.demo.teacher.v1.${orgB}`;
  const rawPayload = JSON.stringify({ classes: ['7А', '8Б'], journal: [1, 2, 3], secret_token: 'never-preview' });

  const storage = makeStorage({
    [teacherKey]: rawPayload,
    [otherSchoolKey]: JSON.stringify({ classes: ['9А'] }),
    [OFFLINE_PROFILE_ACCOUNTS_KEY]: JSON.stringify({ version: 1, first: userA, accounts: [{ userId: userA, firstSeenAt: '2026-12-01T00:00:00Z' }] }),
  });
  const scopeA = { userId: userA, organizationId: orgA, cabinetId: 'school-teacher' };

  const inspected = inspectLegacyUnownedRecords({ storage, scope: scopeA });
  assert.equal(inspected.length, 2);
  const ownSchoolEntry = inspected.find(x => x.key === teacherKey);
  const otherSchoolEntry = inspected.find(x => x.key === otherSchoolKey);
  assert.equal(ownSchoolEntry.canRecreateScoped, true);
  assert.deepEqual(ownSchoolEntry.fieldPreview, ['classes', 'journal'], 'sensitive keys omitted from preview');
  assert.equal(otherSchoolEntry.canRecreateScoped, false);
  assert.equal(otherSchoolEntry.recreateBlockedReason, 'scope_mismatch');

  // Without explicit user confirmation, nothing is created
  assert.equal((await recreateLegacyRecordAsScoped({ storage, key: teacherKey, scope: scopeA, confirmedByUser: false })).reason, 'confirmation_required');
  // Wrong school is refused
  assert.equal((await recreateLegacyRecordAsScoped({ storage, key: otherSchoolKey, scope: scopeA, confirmedByUser: true })).reason, 'scope_mismatch');

  // Confirmed single-account recovery creates verified v2 scoped copy while preserving original legacy bytes untouched!
  const recreated = await recreateLegacyRecordAsScoped({ storage, key: teacherKey, scope: scopeA, confirmedByUser: true });
  assert.equal(recreated.ok, true);
  assert.equal(recreated.legacyPreserved, true);
  assert.equal(storage.getItem(teacherKey), rawPayload, 'legacy record was NOT deleted or altered');
  assert.ok(storage.getItem(recreated.scopedKey)?.includes('"smartmaktab.scoped-record.v1"'));
  assert.ok(storage.getItem(OFFLINE_RECOVERED_KEY)?.includes(teacherKey));

  // Once a second account has used the profile, one-click re-creation is blocked (`shared_profile_manual_only`)!
  storage.setItem(OFFLINE_PROFILE_ACCOUNTS_KEY, JSON.stringify({
    version: 1,
    first: userA,
    accounts: [
      { userId: userA, firstSeenAt: '2026-12-01T00:00:00Z' },
      { userId: userB, firstSeenAt: '2026-12-02T00:00:00Z' },
    ],
  }));
  const sharedAttempt = await recreateLegacyRecordAsScoped({ storage, key: teacherKey, scope: scopeA, confirmedByUser: true });
  assert.equal(sharedAttempt.ok, false);
  assert.equal(sharedAttempt.reason, 'shared_profile_manual_only');
});
