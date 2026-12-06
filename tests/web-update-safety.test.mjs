// Updating the signed web program on a PC without reinstalling the EXE.
//
// The mechanisms are the real ones: the real package builder, the real Ed25519 signature,
// the real staging directory, the real `selected.json` pointer and the real HTTPS router
// that serves files out of the package. Only the archive contents are small fixtures.
//
// What is proved here:
//  - an update is a new signed package next to the old one, and switching is one pointer;
//  - a damaged, interrupted, older or differently-signed package leaves the previous
//    version selected and working;
//  - the files a person sees come from the version that is selected, not from the disk.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const require = createRequire(import.meta.url);
const { signPackage } = require('../native/windows/offline-package-signature.cjs');
const { stagePackage } = require('../native/windows/offline-package-store.cjs');
const { readSelection, selectPackage } = require('../native/windows/offline-package-selection.cjs');
const { openVerifiedResources } = require('../native/windows/offline-package-resources.cjs');
const { requestHandler } = require('../native/windows/offline-protocol.cjs');

const ORIGIN = 'https://smartmaktabtj.github.io';
const HOME = `${ORIGIN}/smartmaktab/`;
const keys = () => generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

let dir;
before(async () => { dir = await mkdtemp(join(tmpdir(), 'sm-web-update-')); });
after(async () => { await rm(dir, { recursive: true, force: true }); });

// A real web package: manifest plus the pages this build actually ships, with a marker so a
// test can tell which version answered.
async function buildPackage(name, version, marker, key, extra = {}) {
  const file = join(dir, `${name}.zip`);
  const script = `
import zipfile, json, hashlib, sys
version, marker = sys.argv[2], sys.argv[3]
extra = json.loads(sys.argv[4])
pages = {
  'web/index.html': f'<html><body><h1 id="v">{marker}</h1></body></html>'.encode(),
  'web/shared/cabinet-runtime.mjs': f'export const VERSION="{marker}";'.encode(),
  'web/cabinets/school/teacher.html': f'<html><body>{marker}</body></html>'.encode(),
}
pages.update({name: text.encode() for name, text in extra.items()})
manifest = {'format': 'smartmaktab-web-prototype-v1', 'version': version, 'revision': '0' * 40,
            'files': [{'path': name[len('web/'):], 'size': len(body), 'sha256': hashlib.sha256(body).hexdigest()} for name, body in pages.items()]}
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
  z.writestr('manifest.json', json.dumps(manifest))
  for name, body in pages.items():
    z.writestr(name, body)
`;
  const build = await new Promise(resolve => {
    const child = spawnSync('python3', ['-c', script, file, version, marker, JSON.stringify(extra)], { encoding: 'utf8' });
    resolve(child);
  });
  assert.equal(build.status, 0, build.stderr);
  const bytes = await readFile(file);
  return { bytes, signature: Buffer.from(JSON.stringify(await signPackage(file, key.privateKey))) };
}

async function published(root, key, name, version, marker, extra) {
  const bundle = await buildPackage(name, version, marker, key, extra);
  return stagePackage(root, bundle.bytes, bundle.signature, key.publicKey);
}

// The same request path the window uses: answer like an HTTP client would.
function fetchThrough(handler, path) {
  return new Promise(resolve => {
    handler({ url: `${HOME}${path}`, method: 'GET', headers: {} }, response => resolve(response));
  });
}

async function readBody(response) {
  if (Buffer.isBuffer(response.data)) return response.data.toString('utf8');
  return '';
}

test('a new signed package updates the program by switching one pointer, and the phone can carry it', async () => {
  const key = keys();
  const root = join(dir, 'store-update');
  await mkdir(root, { recursive: true, mode: 0o700 });

  // What came with the EXE the day it was installed.
  const first = await published(root, key, 'first', '1.0.0', 'version-one');
  await selectPackage(root, first.sha256, key.publicKey);
  const runtimeOne = await openVerifiedResources((await readSelection(root, key.publicKey)).bytes, (await readSelection(root, key.publicKey)).signature, key.publicKey);
  const one = await fetchThrough(requestHandler(runtimeOne), '');
  assert.match(await readBody(one), /version-one/);

  // The phone brings a newer signed package over USB. The EXE is not touched: both packages
  // live side by side in the store and the pointer decides which one opens.
  const second = await published(root, key, 'second', '1.1.0', 'version-two');
  assert.notEqual(second.sha256, first.sha256);
  assert.deepEqual((await readdir(root)).filter(name => /^[0-9a-f]{64}$/.test(name)).sort(), [first.sha256, second.sha256].sort());
  const selected = await selectPackage(root, second.sha256, key.publicKey);
  assert.equal(selected.alreadySelected, false);
  assert.equal(selected.version, '1.1.0');

  const current = await readSelection(root, key.publicKey);
  const runtimeTwo = await openVerifiedResources(current.bytes, current.signature, key.publicKey);
  const handler = requestHandler(runtimeTwo);
  assert.match(await readBody(await fetchThrough(handler, '')), /version-two/);
  assert.match(await readBody(await fetchThrough(handler, 'shared/cabinet-runtime.mjs')), /version-two/);
  assert.match(await readBody(await fetchThrough(handler, 'cabinets/school/teacher.html')), /version-two/);
  // A page that is not in this package is not invented: the router answers 404 and the
  // interceptor turns "no answer" into a disconnected network error.
  const missing = await fetchThrough(handler, 'cabinets/school/director.html');
  assert.ok((missing.statusCode === 404 && !missing.body?.length) || missing.error !== undefined, 'an absent page is not served');

  // Rolling back is allowed only by selecting an older package? No: downgrades are refused,
  // because an older package may not know about data this one already wrote.
  await assert.rejects(selectPackage(root, first.sha256, key.publicKey), /Older version rejected/);
  assert.equal((await readSelection(root, key.publicKey)).info.sha256, second.sha256, 'the working version stays selected');
});

test('a damaged, interrupted or foreign-signed package never replaces the working version', async () => {
  const key = keys();
  const stranger = keys();
  const root = join(dir, 'store-damaged');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const working = await published(root, key, 'working', '2.0.0', 'working');
  await selectPackage(root, working.sha256, key.publicKey);
  const pointerBefore = await readFile(join(root, 'selected.json'), 'utf8');

  // 1. An update whose download was cut in half: the archive cannot be inspected at all.
  const good = await buildPackage('cut', '2.1.0', 'cut-version', key);
  const half = good.bytes.subarray(0, Math.floor(good.bytes.length / 2));
  await assert.rejects(() => stagePackage(root, half, good.signature, key.publicKey));
  assert.equal(await readFile(join(root, 'selected.json'), 'utf8'), pointerBefore, 'an interrupted download changes nothing');

  // 2. An update signed by a key this PC does not trust (another machine, or a forgery).
  const forged = await buildPackage('forged', '2.1.0', 'forged-version', stranger);
  await assert.rejects(() => stagePackage(root, forged.bytes, forged.signature, key.publicKey));
  assert.equal(await readFile(join(root, 'selected.json'), 'utf8'), pointerBefore);

  // 3. A valid package whose stored files were corrupted after staging.
  const stored = await published(root, key, 'stored', '2.1.0', 'stored-version');
  const victim = join(root, stored.sha256, 'package.zip');
  const original = await readFile(victim);
  await writeFile(victim, Buffer.concat([original.subarray(0, 40), Buffer.from('tampered'), original.subarray(47)]));
  await assert.rejects(() => selectPackage(root, stored.sha256, key.publicKey), /signature|digest|Invalid/i);
  assert.equal(await readFile(join(root, 'selected.json'), 'utf8'), pointerBefore, 'a corrupted package cannot be selected');
  await writeFile(victim, original);

  // 4. The package that was selected all along still opens, byte for byte.
  const current = await readSelection(root, key.publicKey);
  assert.equal(current.info.sha256, working.sha256);
  const runtime = await openVerifiedResources(current.bytes, current.signature, key.publicKey);
  assert.match(await readBody(await fetchThrough(requestHandler(runtime), '')), /working/);

  // 5. Losing the pointer does not make an older package look like a first install.
  //    A person can recover by deliberately selecting the highest verified staged package.
  await unlink(join(root, 'selected.json'));
  assert.equal(await readSelection(root, key.publicKey), null);
  await assert.rejects(selectPackage(root, working.sha256, key.publicKey), /Older version rejected during selection recovery/);
  await selectPackage(root, stored.sha256, key.publicKey);
  assert.equal((await readSelection(root, key.publicKey)).info.sha256, stored.sha256, 'recovery cannot downgrade the highest verified build');
});

test('the bytes a person gets come from the signed package, never from a file left on disk', async () => {
  const key = keys();
  const root = join(dir, 'store-bytes');
  await mkdir(root, { recursive: true, mode: 0o700 });
  // A package carrying a material file and a content entry, exactly as a later download would.
  const pkg = await published(root, key, 'materials', '3.0.0', 'materials-version', {
    'web/kitobkhona/materials/lesson.txt': 'local lesson text',
    'web/shared/lesson-index.json': JSON.stringify([{ id: 'lesson-1', offline: true }]),
  });
  await selectPackage(root, pkg.sha256, key.publicKey);
  const current = await readSelection(root, key.publicKey);
  const runtime = await openVerifiedResources(current.bytes, current.signature, key.publicKey);
  const handler = requestHandler(runtime);

  const lesson = await fetchThrough(handler, 'kitobkhona/materials/lesson.txt');
  assert.equal(await readBody(lesson), 'local lesson text');
  assert.match(lesson.headers['content-type'] || lesson.headers['Content-Type'] || '', /text\/plain/);
  const index = JSON.parse(await readBody(await fetchThrough(handler, 'shared/lesson-index.json')));
  assert.deepEqual(index, [{ id: 'lesson-1', offline: true }]);

  // A range request works for a book-sized file: the reader can seek without the network.
  const ranged = await new Promise(resolve => handler(
    { url: `${HOME}kitobkhona/materials/lesson.txt`, method: 'GET', headers: { Range: 'bytes=6-11' } },
    resolve,
  ));
  assert.equal(ranged.statusCode, 206);
  assert.equal(Buffer.isBuffer(ranged.data) ? ranged.data.toString('utf8') : ranged.data, 'lesson');

  // Path traversal and absolute paths are refused by the router, not by luck.
  for (const path of ['../secrets', 'shared/../../etc/passwd', '%2e%2e/escape', 'shared/%00null']) {
    const response = await fetchThrough(handler, path);
    assert.ok(response.error !== undefined || response.statusCode === 404, `${path} must not be served`);
  }
});

test('the update reports what is installed without opening the program', async () => {
  const key = keys();
  const root = join(dir, 'store-status');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const { createOfflineImportController } = require('../native/windows/offline-import.cjs');
  const dialog = { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showMessageBox: async () => ({ response: 0 }) };
  const controller = createOfflineImportController({ dialog, storeRoot: root, trustedPublicKey: key.publicKey });

  const empty = await controller.status();
  assert.equal(empty.available, true);
  assert.equal(empty.selected, null, 'a fresh installation has no package yet');

  const pkg = await published(root, key, 'reported', '4.0.0', 'reported-version');
  await selectPackage(root, pkg.sha256, key.publicKey);
  const state = await controller.status();
  assert.equal(state.selected.version, '4.0.0');
  assert.equal(state.selected.sha256, pkg.sha256);

  // A package that went bad on disk is reported as damaged instead of as a working version.
  await writeFile(join(root, pkg.sha256, 'package.zip'), 'gone');
  assert.deepEqual((await controller.status()).selected, { damaged: true });
  // Unconfigured trust cannot report anything and does not pretend to.
  assert.deepEqual(await createOfflineImportController({ dialog, storeRoot: root, trustedPublicKey: null }).status(), { available: false, activated: false });
});

test('a package with a manifest that disagrees with its own files is refused before it is stored', async () => {
  const key = keys();
  const root = join(dir, 'store-manifest');
  await mkdir(root, { recursive: true, mode: 0o700 });
  // Build a package, then build another whose manifest claims different bytes for a file.
  const file = join(dir, 'lying.zip');
  const script = `
import zipfile, json, hashlib, sys
body = b'<html>real</html>'
manifest = {'format': 'smartmaktab-web-prototype-v1', 'version': '5.0.0', 'revision': '0' * 40,
            'files': [{'path': 'index.html', 'size': len(body), 'sha256': hashlib.sha256(b'other').hexdigest()}]}
with zipfile.ZipFile(sys.argv[1], 'w') as z:
  z.writestr('manifest.json', json.dumps(manifest))
  z.writestr('web/index.html', body)
`;
  assert.equal(spawnSync('python3', ['-c', script, file], { encoding: 'utf8' }).status, 0);
  const signature = Buffer.from(JSON.stringify(await signPackage(file, key.privateKey)));
  const lyingBytes = await readFile(file);
  await assert.rejects(() => stagePackage(root, lyingBytes, signature, key.publicKey), /mismatch|Invalid/i);
  const leftovers = (await readdir(root)).filter(name => !name.startsWith('.stage-'));
  assert.deepEqual(leftovers, [], 'a lying package leaves nothing behind');
  // The digest of the refused file is never published as a selectable version.
  const digest = createHash('sha256').update(lyingBytes).digest('hex');
  await assert.rejects(() => selectPackage(root, digest, key.publicKey));
});
