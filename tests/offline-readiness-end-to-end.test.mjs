import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { collectItems } from '../shared/offline-pairing.mjs';
import { commitScopedWrite } from '../shared/offline-scope-store.mjs';
import { localDocsKey } from '../shared/local-docs.mjs';
import { fetchBookFile, verifyCompletePdfBytes } from '../shared/book-transfer.mjs';
import { saveBookOffline, getCachedBook, updateCachedBookOnline, listCachedBooks } from '../shared/book-cache.mjs';
import { OFFLINE_OWNERSHIP_KEY, updateOfflineOwnershipIndex } from '../shared/offline-data-ownership.mjs';
import {
  assessLegacyRecords,
  canViewLegacyUnownedInPlace,
  inspectLegacyUnownedRecords,
  parseProfileAccountsState,
  recreateLegacyRecordAsScoped,
} from '../shared/offline-legacy-recovery.mjs';
import {
  OFFLINE_DEVICE_ACCOUNT_KEY,
  OFFLINE_PENDING_OWNER_KEY,
  OFFLINE_PROFILE_ACCOUNTS_KEY,
  OFFLINE_RECOVERED_KEY,
  reconcileLocalAccounts,
} from '../shared/offline-device-accounts.mjs';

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

function createFakeDomEnvironment() {
  class FakeNode {
    constructor(tagName = 'div') {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.id = '';
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.textContent = '';
      this.innerHTML = '';
      this.value = '';
      this.type = '';
      this.min = '';
      this.max = '';
      this.step = '';
      this.inputMode = '';
      this.download = '';
      this.href = '';
      this.width = 320;
      this.height = 480;
      this.clientWidth = 360;
      this.clientHeight = 520;
      this.isConnected = true;
      this.dataset = {};
      this.style = { setProperty() {}, removeProperty() {} };
      this.children = [];
      this.listeners = new Map();
      const classes = new Set();
      this.classList = {
        add: (...names) => names.forEach(n => classes.add(n)),
        remove: (...names) => names.forEach(n => classes.delete(n)),
        toggle: (n, force) => {
          const next = force === undefined ? !classes.has(n) : Boolean(force);
          if (next) classes.add(n); else classes.delete(n);
          return next;
        },
        contains: n => classes.has(n),
      };
    }
    append(...nodes) {
      for (const raw of nodes) {
        if (raw === null || raw === undefined) continue;
        const n = typeof raw === 'object' ? raw : Object.assign(new FakeNode('#text'), { textContent: String(raw) });
        n.parentElement = this;
        this.children.push(n);
      }
    }
    add(node) {
      if (node && typeof node === 'object') { node.parentElement = this; this.children.push(node); }
    }
    get options() {
      return this.children;
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    get lastChild() {
      return this.children[this.children.length - 1] ?? null;
    }
    prepend(...nodes) {
      for (const raw of nodes.reverse()) {
        if (raw === null || raw === undefined) continue;
        const n = typeof raw === 'object' ? raw : Object.assign(new FakeNode('#text'), { textContent: String(raw) });
        n.parentElement = this;
        this.children.unshift(n);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    remove() { this.isConnected = false; }
    setAttribute(k, v) { this[k] = String(v); }
    removeAttribute(k) { delete this[k]; }
    getAttribute(k) { return this[k] ?? null; }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      this.listeners.set(type, list.filter(x => x !== fn));
    }
    dispatchEvent(ev) {
      const list = this.listeners.get(ev?.type) || [];
      for (const fn of list) fn(ev);
      return true;
    }
    focus() {}
    blur() {}
    click() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
    scrollTo() {}
    contains() { return false; }
    closest(sel) {
      const target = String(sel || '').toUpperCase();
      let cur = this;
      while (cur) {
        if (cur.tagName === target) return cur;
        cur = cur.parentElement || null;
      }
      return null;
    }
    matches() { return false; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 360, height: 520, bottom: 520, right: 360 }; }
    getContext(kind) {
      if (kind !== '2d') return null;
      return {
        setTransform() {},
        clearRect() {},
        drawImage() {},
        fillRect() {},
      };
    }
  }
  const docEl = new FakeNode('html');
  docEl.lang = 'tg';
  const body = new FakeNode('body');
  const docListeners = new Map();
  const doc = {
    baseURI: 'https://smartmaktabtj.github.io/smartmaktab/cabinets/school/teacher.html?lang=tg',
    documentElement: docEl,
    body,
    activeElement: body,
    fullscreenElement: null,
    hidden: false,
    createElement: tag => new FakeNode(tag),
    createElementNS: (_ns, tag) => new FakeNode(tag),
    createTextNode: text => { const n = new FakeNode('#text'); n.textContent = String(text ?? ''); return n; },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (t, fn) => {
      const list = docListeners.get(t) || [];
      list.push(fn);
      docListeners.set(t, list);
    },
    removeEventListener: () => {},
    dispatchEvent: ev => {
      for (const fn of (docListeners.get(ev?.type) || [])) fn(ev);
      return true;
    },
  };
  return { FakeNode, doc };
}

test('WS5B: real cabinet PDF reader (`makePdfReader`) opens cached book immediately without network wait and safely updates or preserves cache', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;
  const prevDevPx = globalThis.devicePixelRatio;
  const prevOpt = globalThis.Option;
  const { FakeNode, doc } = createFakeDomEnvironment();
  globalThis.Option = class FakeOption extends FakeNode {
    constructor(text = '', value = '') {
      super('option');
      this.textContent = String(text);
      this.value = String(value);
    }
  };
  globalThis.location = new URL('https://smartmaktabtj.github.io/smartmaktab/cabinets/school/teacher.html?lang=tg');
  globalThis.window = {
    origin: 'https://smartmaktabtj.github.io',
    location: globalThis.location,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: true }),
  };
  globalThis.document = doc;
  globalThis.devicePixelRatio = 1;

  try {
    const { makePdfReader } = await import('../shared/pdf-reader.mjs');
    const storage = makeStorage();
    const cacheBuckets = new Map();
    const cachesApi = {
      async open(name) {
        if (!cacheBuckets.has(name)) cacheBuckets.set(name, new Map());
        const bucket = cacheBuckets.get(name);
        const keyOf = req => (typeof req === 'string' ? req : req.url);
        return {
          async put(req, res) {
            bucket.set(keyOf(req), {
              bytes: new Uint8Array(await res.clone().arrayBuffer()),
              headers: Object.fromEntries(res.headers.entries()),
            });
          },
          async match(req) {
            const hit = bucket.get(keyOf(req));
            return hit ? new Response(hit.bytes.slice(0), { status: 200, headers: hit.headers }) : undefined;
          },
          async delete(req) { return bucket.delete(keyOf(req)); },
          async keys() { return [...bucket.keys()].map(url => ({ url })); },
        };
      },
    };

    const bookUrl = 'https://raw.githubusercontent.com/sharipovip/books/main/history-8.pdf';
    const pdfV1 = new TextEncoder().encode('%PDF-1.7\n%pages=1\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
    const pdfV2 = new TextEncoder().encode('%PDF-1.7\n%pages=2\n1 0 obj\n<< /Updated true >>\nendobj\n%%EOF\n');
    const truncated = new TextEncoder().encode('%PDF-1.7\n%pages=99\ntruncated-without-eof');

    await saveBookOffline({ id: bookUrl, url: bookUrl, title: 'Таърих 8' }, pdfV1, {
      cachesApi,
      storage,
      etag: '"hist-v1"',
      requireCompletePdf: true,
    });

    const loadPdfModule = () => ({
      GlobalWorkerOptions: {},
      getDocument({ data }) {
        const text = new TextDecoder().decode(data);
        const pagesMatch = /%pages=(\d+)/.exec(text);
        const numPages = pagesMatch ? Number(pagesMatch[1]) : 1;
        return {
          destroy: async () => {},
          promise: Promise.resolve({
            numPages,
            destroy: async () => {},
            getPage: async () => ({
              getViewport: ({ scale }) => ({ width: 200 * scale, height: 280 * scale }),
              render: () => ({ promise: Promise.resolve(), cancel() {} }),
              getTextContent: async () => ({ items: [{ str: `page-count-${numPages}` }] }),
            }),
          }),
        };
      },
    });

    const makeGate = () => {
      let release;
      let startedResolve;
      const wait = new Promise(resolve => { release = resolve; });
      const started = new Promise(resolve => { startedResolve = resolve; });
      return { wait, started, markStarted: () => startedResolve(), release: () => release() };
    };
    let gate = makeGate();
    let nextNetworkResponse;
    let fetchCount = 0;
    const fetcher = async () => {
      fetchCount += 1;
      const currentGate = gate;
      currentGate.markStarted();
      await currentGate.wait;
      return nextNetworkResponse();
    };

    const host = new FakeNode('div');
    const reader = makePdfReader(host, {
      fetcher,
      cachesApi,
      storage,
      loadPdfModule,
      useMemoryCache: false,
      revalidateMinIntervalMs: 0,
    });

    try {
      // 1. Open cached book while network is completely stalled: reader.open() MUST resolve immediately with v1!
      nextNetworkResponse = () => new Response(truncated, {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      });
      await reader.open({ url: bookUrl, title: 'Таърих 8', size: pdfV1.byteLength });
      assert.equal(reader.activeDocument()?.numPages, 1, 'cached book opened immediately before network responded');
      await gate.started;
      assert.equal(fetchCount, 1, 'background update check started non-blockingly');

      // 2. Network returns a truncated PDF: cached v1 and open reader MUST remain intact!
      gate.release();
      const badUpdate = await reader.waitForBackgroundUpdate();
      assert.equal(badUpdate.ok, false);
      assert.equal(badUpdate.status, 'kept_existing');
      assert.equal(reader.activeDocument()?.numPages, 1, 'open reader kept v1 after corrupt update');
      assert.deepEqual(await getCachedBook(bookUrl, { cachesApi }), pdfV1, 'cached v1 untouched after corrupt update');
      reader.close();

      // Opaque sandboxed iframe (`sandbox="allow-scripts"`) where `localStorage` & `caches` getters throw SecurityError:
      // `makePdfReader(host)` with default options MUST NOT throw!
      const prevLsDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
      const prevCachesDesc = Object.getOwnPropertyDescriptor(globalThis, 'caches');
      try {
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('Sandbox', 'SecurityError'); } });
        Object.defineProperty(globalThis, 'caches', { configurable: true, get() { throw new DOMException('Sandbox', 'SecurityError'); } });
        const sandboxReader = makePdfReader(new FakeNode('div'), { loadPdfModule });
        assert.ok(sandboxReader, 'makePdfReader initializes safely inside opaque sandboxed iframes');
        sandboxReader.close();
      } finally {
        if (prevLsDesc) Object.defineProperty(globalThis, 'localStorage', prevLsDesc); else delete globalThis.localStorage;
        if (prevCachesDesc) Object.defineProperty(globalThis, 'caches', prevCachesDesc); else delete globalThis.caches;
      }

      // 3. Admin publishes valid v2 PDF: cached v1 still opens immediately, then background update verifies & hot-swaps to v2!
      let updatedEvent = null;
      doc.addEventListener('sm:book-cache-updated', ev => { updatedEvent = ev.detail; });
      gate = makeGate();
      nextNetworkResponse = () => new Response(pdfV2, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Length': String(pdfV2.byteLength),
          ETag: '"hist-v2"',
        },
      });
      await reader.open({ url: bookUrl, title: 'Таърих 8', size: pdfV1.byteLength });
      assert.equal(reader.activeDocument()?.numPages, 1, 'cached v1 still opens with zero network wait');
      await gate.started;
      gate.release();
      const goodUpdate = await reader.waitForBackgroundUpdate();
      assert.equal(goodUpdate.ok, true);
      assert.equal(goodUpdate.updated, true);
      assert.equal(reader.activeDocument()?.numPages, 2, 'open reader seamlessly updated to verified v2');
      assert.deepEqual(await getCachedBook(bookUrl, { cachesApi }), pdfV2, 'cache atomically updated to v2');
      assert.equal(updatedEvent?.url, bookUrl);
    } finally {
      reader.close();
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
    globalThis.devicePixelRatio = prevDevPx;
    globalThis.Option = prevOpt;
  }
});

test('WS5C: real Kitobkhona reader config (`kitobkhona/config.js` & `portal/config.js`) opens cached books offline-first, survives mirror-write failures, and reopens updated books offline', async () => {
  // Real browser CacheStorage ignores URL `#fragment`s when matching/storing/deleting requests.
  const normalizeBrowserCacheKey = req => {
    const raw = typeof req === 'string' ? req : req.url;
    try {
      const u = new URL(raw);
      u.hash = '';
      return u.href;
    } catch {
      return String(raw).split('#')[0];
    }
  };

  for (const relPath of ['kitobkhona/config.js', 'kitobkhona/portal/config.js']) {
    const code = await fs.readFile(path.join(ROOT, relPath), 'utf8');
    const storage = makeStorage();
    const buckets = new Map();
    let failMirrorCache = false;
    let failPrimaryStageWrite = false;
    const cachesApi = {
      async open(name) {
        if (failMirrorCache && name === 'smartmaktab-books-v1') {
          throw new Error('mirror_cache_quota_exceeded');
        }
        if (!buckets.has(name)) buckets.set(name, new Map());
        const b = buckets.get(name);
        return {
          async put(req, res) {
            const k = normalizeBrowserCacheKey(req);
            if (failPrimaryStageWrite && k.includes('/__stage__/')) {
              throw new Error('primary_stage_quota_exceeded');
            }
            b.set(k, {
              bytes: new Uint8Array(await res.clone().arrayBuffer()),
              headers: Object.fromEntries(res.headers.entries()),
            });
          },
          async match(req) {
            const k = normalizeBrowserCacheKey(req);
            const hit = b.get(k);
            return hit ? new Response(hit.bytes.slice(0), { status: 200, headers: hit.headers }) : null;
          },
          async delete(req) {
            const k = normalizeBrowserCacheKey(req);
            return b.delete(k);
          },
          async keys() { return [...b.keys()].map(url => ({ url })); },
        };
      },
    };

    const bookUrl = 'https://raw.githubusercontent.com/sharipovip/books/main/chemistry-10.pdf';
    const v1 = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Ver 1 >>\nendobj\n%%EOF\n');
    const v2 = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Ver 2 /AdminUpdated true >>\nendobj\n%%EOF\n');
    const v3 = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Ver 3 /MirrorFailedStillCached true >>\nendobj\n%%EOF\n');
    const htmlErr = new TextEncoder().encode('<!doctype html><html><body>502 Bad Gateway</body></html>');

    let networkHandler = async () => new Response(v1, {
      status: 200,
      headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(v1.byteLength), ETag: '"kk-v1"' },
    });
    const events = [];
    const dummyEl = () => ({
      style: {},
      dataset: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {},
      getAttribute: () => null,
      appendChild() {},
      remove() {},
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
    });
    const sandboxDoc = {
      readyState: 'loading',
      title: '',
      documentElement: dummyEl(),
      head: dummyEl(),
      body: dummyEl(),
      addEventListener() {},
      removeEventListener() {},
      getElementById: () => null,
      getElementsByTagName: () => [],
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => dummyEl(),
    };
    const sandboxNav = { onLine: true, language: 'tg' };
    const sandboxWin = {
      location: { href: 'https://smartmaktabtj.github.io/smartmaktab/kitobkhona/reader.html', hostname: 'smartmaktabtj.github.io', pathname: '/smartmaktab/kitobkhona/reader.html', search: '', protocol: 'https:' },
      document: sandboxDoc,
      caches: cachesApi,
      localStorage: storage,
      sessionStorage: makeStorage(),
      navigator: sandboxNav,
      crypto: globalThis.crypto,
      Response,
      Request,
      Headers,
      Blob,
      URL,
      URLSearchParams,
      TextDecoder,
      TextEncoder,
      CustomEvent,
      MutationObserver: class { observe() {} disconnect() {} },
      requestAnimationFrame: () => 0,
      Map,
      Set,
      Promise,
      Math,
      Date,
      JSON,
      encodeURIComponent,
      decodeURIComponent,
      setTimeout: () => 0,
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
      fetch: (...args) => networkHandler(...args),
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent(ev) { events.push(ev); return true; },
    };
    sandboxWin.window = sandboxWin;
    sandboxWin.self = sandboxWin;
    vm.runInNewContext(code, sandboxWin, { filename: relPath });

    // 1. Initial download caches v1 in primary `kitobkhona-pdf-cache-v1` (NOT clobbered by fragment `#staging`!)
    const firstResp = await sandboxWin.getOrFetchBookResponse(bookUrl);
    assert.deepEqual(new Uint8Array(await firstResp.arrayBuffer()), v1, `${relPath}: initial download returns v1`);
    assert.equal(
      buckets.get('kitobkhona-pdf-cache-v1')?.has(bookUrl),
      true,
      `${relPath}: primary KITOB_PDF_CACHE retains canonical entry after staging cleanup`,
    );
    assert.equal(
      [...(buckets.get('kitobkhona-pdf-cache-v1')?.keys() || [])].some(k => k.includes('__stage__')),
      false,
      `${relPath}: staging entry cleaned up cleanly`,
    );

    // 2. Subsequent open returns cached v1 IMMEDIATELY without waiting for stalled network, while revalidating in background
    const makeGate = () => {
      let release;
      let startedResolve;
      const wait = new Promise(resolve => { release = resolve; });
      const started = new Promise(resolve => { startedResolve = resolve; });
      return { wait, started, markStarted: () => startedResolve(), release: () => release() };
    };
    let gate = makeGate();
    let revalidateOutcome = () => new Response(htmlErr, { status: 200, headers: { 'Content-Type': 'text/html' } });
    networkHandler = async () => {
      const currentGate = gate;
      currentGate.markStarted();
      await currentGate.wait;
      return revalidateOutcome();
    };
    const cachedOpen = await sandboxWin.getOrFetchBookResponse(bookUrl);
    assert.deepEqual(new Uint8Array(await cachedOpen.arrayBuffer()), v1, `${relPath}: cached open resolved before network`);
    await gate.started;

    // HTML gateway page during revalidation is rejected; v1 stays intact!
    gate.release();
    const failedReval = await sandboxWin.waitForKitobBookRevalidation(bookUrl);
    assert.equal(failedReval.ok, false, `${relPath}: HTML response rejected`);
    const stillV1 = await sandboxWin.getCachedBookResponse(bookUrl);
    assert.deepEqual(new Uint8Array(await stillV1.arrayBuffer()), v1, `${relPath}: v1 preserved after HTML error`);

    // 3. Valid v2 PDF replaces v1 atomically in background and notifies reader
    gate = makeGate();
    revalidateOutcome = () => new Response(v2, {
      status: 200,
      headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(v2.byteLength), ETag: '"kk-v2"' },
    });
    const immediateV1Again = await sandboxWin.getOrFetchBookResponse(bookUrl);
    assert.deepEqual(new Uint8Array(await immediateV1Again.arrayBuffer()), v1, `${relPath}: still non-blocking`);
    await gate.started;
    gate.release();
    const okReval = await sandboxWin.waitForKitobBookRevalidation(bookUrl);
    assert.equal(okReval.ok, true, `${relPath}: valid v2 revalidation succeeded`);
    assert.equal(okReval.updated, true);
    assert.ok(events.some(e => e?.type === 'kitob:book-cache-updated' && e.detail?.url === bookUrl), `${relPath}: update event dispatched`);

    // 4. Reopen updated v2 completely OFFLINE (`navigator.onLine = false` + network throwing) -> serves v2 from primary cache!
    sandboxNav.onLine = false;
    let offlineNetworkCalls = 0;
    networkHandler = async () => {
      offlineNetworkCalls += 1;
      throw new TypeError('Failed to fetch (offline)');
    };
    const reopenedOfflineV2 = await sandboxWin.getOrFetchBookResponse(bookUrl);
    assert.deepEqual(new Uint8Array(await reopenedOfflineV2.arrayBuffer()), v2, `${relPath}: updated v2 reopens cleanly offline`);
    assert.equal(offlineNetworkCalls, 0, `${relPath}: offline reopen makes zero network calls`);

    // 5. Mirror-copy write failure (`SM_BOOKS_CACHE` throws) NEVER breaks primary `KITOB_PDF_CACHE` update or subsequent offline reopen!
    sandboxNav.onLine = true;
    failMirrorCache = true;
    buckets.delete('smartmaktab-books-v1'); // ensure mirror cannot mask primary cache!
    networkHandler = async () => new Response(v3, {
      status: 200,
      headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(v3.byteLength), ETag: '"kk-v3"' },
    });
    const mirrorFailReval = await sandboxWin.revalidateCachedBook(bookUrl);
    assert.equal(mirrorFailReval.ok, true, `${relPath}: primary cache update succeeds even when SM_BOOKS_CACHE mirror throws`);
    assert.equal(mirrorFailReval.updated, true);
    sandboxNav.onLine = false;
    networkHandler = async () => { throw new TypeError('Failed to fetch (offline)'); };
    const offlineAfterMirrorFail = await sandboxWin.getOrFetchBookResponse(bookUrl);
    assert.deepEqual(new Uint8Array(await offlineAfterMirrorFail.arrayBuffer()), v3, `${relPath}: v3 opens offline from primary KITOB_PDF_CACHE despite mirror failure`);

    // 6. Primary staging write failure keeps existing v3 intact in `KITOB_PDF_CACHE` and reports `kept_existing`
    sandboxNav.onLine = true;
    failPrimaryStageWrite = true;
    const v4 = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Ver 4 >>\nendobj\n%%EOF\n');
    networkHandler = async () => new Response(v4, {
      status: 200,
      headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(v4.byteLength), ETag: '"kk-v4"' },
    });
    const stageFailReval = await sandboxWin.revalidateCachedBook(bookUrl);
    assert.equal(stageFailReval.ok, false, `${relPath}: failed primary stage does not claim update`);
    assert.equal(stageFailReval.status, 'kept_existing');
    const stillV3 = await sandboxWin.getCachedBookResponse(bookUrl);
    assert.deepEqual(new Uint8Array(await stillV3.arrayBuffer()), v3, `${relPath}: existing v3 preserved when primary staging fails`);
  }
});

test('WS6: unproven legacy records cannot be assigned or disclosed under missing, corrupt, or incomplete account lists or user switching', async () => {
  const userA = '10000000-0000-4000-8000-000000000001';
  const userB = '10000000-0000-4000-8000-000000000002';
  const orgA = '20000000-0000-4000-8000-000000000001';
  const teacherKey = `smartmaktab.demo.teacher.v1.${orgA}`;
  // Includes forged/untrusted author claims (`saved_by`, `updated_by`, `snapshot_saved_by`) that MUST NOT prove ownership.
  const rawPayload = JSON.stringify({
    classes: ['7А', '8Б'],
    saved_by: userB,
    updated_by: userB,
    snapshot_saved_by: userB,
  });
  const scopeA = { userId: userA, organizationId: orgA, cabinetId: 'school-teacher' };
  const scopeB = { userId: userB, organizationId: orgA, cabinetId: 'school-teacher' };

  // 1. Missing `OFFLINE_PROFILE_ACCOUNTS_KEY` is NEVER treated as single-user profile and NEVER allows disclosure or assignment!
  const missingListStorage = makeStorage({ [teacherKey]: rawPayload });
  const missingState = parseProfileAccountsState(missingListStorage.getItem(OFFLINE_PROFILE_ACCOUNTS_KEY));
  assert.equal(missingState.status, 'missing');
  assert.equal(missingState.isSingleRecordedAccount, false);
  assert.equal(missingState.provesLegacyOwnership, false);
  assert.equal(canViewLegacyUnownedInPlace({ storage: missingListStorage, userId: userB }).allowed, false);
  assert.deepEqual(inspectLegacyUnownedRecords({ storage: missingListStorage, scope: scopeB }), []);
  const missingAssign = await recreateLegacyRecordAsScoped({
    storage: missingListStorage,
    key: teacherKey,
    scope: scopeB,
    confirmedByUser: true,
  });
  assert.equal(missingAssign.ok, false);
  assert.equal(missingAssign.reason, 'unproven_ownership');
  assert.equal(missingListStorage.getItem(teacherKey), rawPayload, 'original bytes untouched');

  // 2. Corrupt `OFFLINE_PROFILE_ACCOUNTS_KEY` is preserved untouched by reconcileLocalAccounts and blocks disclosure & assignment!
  for (const corruptRaw of [
    '{not-json',
    JSON.stringify({ version: 1, first: userB, accounts: 'corrupt' }),
    JSON.stringify({ version: 1, first: userA, accounts: [{ userId: userB, firstSeenAt: '2026-12-01T00:00:00Z' }] }),
    JSON.stringify({ version: 1, first: userB, accounts: [{ userId: userB }, { userId: userB }] }),
  ]) {
    const corruptStorage = makeStorage({
      [teacherKey]: rawPayload,
      [OFFLINE_PENDING_OWNER_KEY]: userB,
      [OFFLINE_DEVICE_ACCOUNT_KEY]: userB,
      [OFFLINE_PROFILE_ACCOUNTS_KEY]: corruptRaw,
    });
    assert.equal(parseProfileAccountsState(corruptRaw).status, 'corrupt');
    reconcileLocalAccounts({
      read: k => corruptStorage.getItem(k),
      write: (k, v) => corruptStorage.setItem(k, v),
      remove: k => corruptStorage.removeItem(k),
      keys: Object.keys(corruptStorage.entries()),
      userId: userB,
    });
    assert.equal(corruptStorage.getItem(OFFLINE_PROFILE_ACCOUNTS_KEY), corruptRaw, 'corrupt account list is never rewritten into clean single-user list');
    const assessed = assessLegacyRecords({ storage: corruptStorage, scope: scopeB });
    assert.equal(assessed.disclosed, false);
    assert.deepEqual(assessed.records, []);
    const attempt = await recreateLegacyRecordAsScoped({
      storage: corruptStorage,
      key: teacherKey,
      scope: scopeB,
      confirmedByUser: true,
    });
    assert.equal(attempt.ok, false);
    assert.equal(attempt.reason, 'unproven_ownership');
    assert.equal(corruptStorage.getItem(teacherKey), rawPayload);
  }

  // 3. Incomplete account list (lists ONLY `userB`, e.g. `userA` worked before tracking existed, plus `saved_by`/`updated_by` = `userB`):
  //    Even a single recorded account does NOT prove ownership of pre-existing unstamped records!
  const incompleteStorage = makeStorage({
    [teacherKey]: rawPayload,
    [OFFLINE_PROFILE_ACCOUNTS_KEY]: JSON.stringify({
      version: 1,
      first: userB,
      accounts: [{ userId: userB, firstSeenAt: '2026-12-01T00:00:00Z' }],
    }),
  });
  assert.equal(parseProfileAccountsState(incompleteStorage.getItem(OFFLINE_PROFILE_ACCOUNTS_KEY)).provesLegacyOwnership, false);
  // Missing `OFFLINE_PENDING_OWNER_KEY` means `userB` is not even confirmed as the upgrade session -> disclosed is false!
  assert.equal(assessLegacyRecords({ storage: incompleteStorage, scope: scopeB }).disclosed, false);
  assert.deepEqual(inspectLegacyUnownedRecords({ storage: incompleteStorage, scope: scopeB }), []);
  const incompleteAssign = await recreateLegacyRecordAsScoped({
    storage: incompleteStorage,
    key: teacherKey,
    scope: scopeB,
    confirmedByUser: true,
  });
  assert.equal(incompleteAssign.ok, false);
  assert.equal(incompleteAssign.reason, 'unproven_ownership');
  assert.equal(
    Object.keys(incompleteStorage.entries()).some(k => k.startsWith('smartmaktab.v2.')),
    false,
    'no v2 scoped record created for unproven legacy data',
  );

  // 4. CRITICAL SCENARIO: User A wrote pre-upgrade unstamped records -> NO account history exists -> User B signs in FIRST after update!
  //    `reconcileLocalAccounts` runs for `userB`, yet `userB` MUST NOT become pending owner and MUST NOT see or assign User A's records!
  const userALegacyThenUserBFirst = makeStorage({ [teacherKey]: rawPayload });
  reconcileLocalAccounts({
    read: k => userALegacyThenUserBFirst.getItem(k),
    write: (k, v) => userALegacyThenUserBFirst.setItem(k, v),
    remove: k => userALegacyThenUserBFirst.removeItem(k),
    keys: Object.keys(userALegacyThenUserBFirst.entries()),
    userId: userB,
  });
  assert.equal(
    userALegacyThenUserBFirst.getItem(OFFLINE_PENDING_OWNER_KEY),
    null,
    'User B signing in first after update with no account history never becomes pending owner',
  );
  const viewGateBFirst = canViewLegacyUnownedInPlace({ storage: userALegacyThenUserBFirst, userId: userB });
  assert.equal(viewGateBFirst.allowed, false, 'User B cannot view User A unstamped records in place');
  const forBFirst = assessLegacyRecords({ storage: userALegacyThenUserBFirst, scope: scopeB });
  assert.equal(forBFirst.unownedCount, 1);
  assert.equal(forBFirst.disclosed, false);
  assert.equal(forBFirst.canAssign, false);
  assert.deepEqual(forBFirst.records, [], 'neither record contents nor keys are disclosed to User B');
  assert.equal(
    (await recreateLegacyRecordAsScoped({ storage: userALegacyThenUserBFirst, key: teacherKey, scope: scopeB, confirmedByUser: true })).reason,
    'unproven_ownership',
  );
  assert.equal(userALegacyThenUserBFirst.getItem(teacherKey), rawPayload, 'User A raw legacy bytes preserved untouched');

  // 4b. Even if consistent single-account metadata + pending-owner marker exist, unstamped records STILL fail closed (`unproven_legacy_ownership`)!
  const singleHistoryUnstamped = makeStorage({
    [teacherKey]: rawPayload,
    [OFFLINE_DEVICE_ACCOUNT_KEY]: userA,
    [OFFLINE_PENDING_OWNER_KEY]: userA,
    [OFFLINE_PROFILE_ACCOUNTS_KEY]: JSON.stringify({
      version: 1,
      first: userA,
      accounts: [{ userId: userA, firstSeenAt: '2026-12-01T00:00:00Z' }],
    }),
  });
  const singleGate = canViewLegacyUnownedInPlace({ storage: singleHistoryUnstamped, userId: userA });
  assert.equal(singleGate.allowed, false);
  assert.equal(singleGate.reason, 'unproven_legacy_ownership');
  const forASingle = assessLegacyRecords({ storage: singleHistoryUnstamped, scope: scopeA });
  assert.equal(forASingle.disclosed, false);
  assert.deepEqual(forASingle.records, []);

  // 5. Contrast: a record that ALREADY possesses a verified SHA-256 ownership stamp for `scopeA` CAN be mirrored only for `scopeA` (never `scopeB`).
  const provenStorage = makeStorage({ [teacherKey]: rawPayload });
  const validStampIndex = await updateOfflineOwnershipIndex({
    raw: null,
    key: teacherKey,
    previousValue: null,
    nextValue: rawPayload,
    scope: scopeA,
  });
  provenStorage.setItem(OFFLINE_OWNERSHIP_KEY, validStampIndex);
  assert.equal(
    (await recreateLegacyRecordAsScoped({ storage: provenStorage, key: teacherKey, scope: scopeB, confirmedByUser: true })).reason,
    'scope_mismatch',
  );
  const provenMirror = await recreateLegacyRecordAsScoped({
    storage: provenStorage,
    key: teacherKey,
    scope: scopeA,
    confirmedByUser: true,
  });
  assert.equal(provenMirror.ok, true);
  assert.equal(provenStorage.getItem(teacherKey), rawPayload);
});
