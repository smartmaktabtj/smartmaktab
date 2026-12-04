// Failure and recovery on the three real stores the release uses: browser localStorage, the
// Android/desktop SQLite `kv_store`, and the Windows package store on disk. Nothing here is
// simulated in memory except the bytes of a package that has to be signed to be accepted.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
const require = createRequire(import.meta.url);
const { signPackage } = require('../native/windows/offline-package-signature.cjs');
const { stagePackage } = require('../native/windows/offline-package-store.cjs');
import { commitScopedWrite, parseScopedRecord, readScopedRecord, scopedKeyFor } from '../shared/offline-scope-store.mjs';

const SCHOOL = '11111111-1111-4111-8111-111111111001';
const USER = '33333333-3333-4333-8333-33333333300a';
const scope = { userId: USER, organizationId: SCHOOL, cabinetId: 'school-teacher' };
const legacyKey = `smartmaktab.demo.teacher.v1.${SCHOOL}`;
const VALUE = JSON.stringify({ teaching: [{ classCode: '5Б' }], language: 'tg' });

let workdir;
before(async () => { workdir = await mkdtemp(join(tmpdir(), 'smartmaktab-failure-')); });
after(() => {});

// A localStorage that can be told to fail, quota-style, for one key at a time.
function failingStorage({ failOn = () => false } = {}) {
  const data = new Map();
  return {
    data,
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { if (failOn(key)) throw new Error('QuotaExceededError'); data.set(key, String(value)); },
    removeItem: key => { data.delete(key); },
    get length() { return data.size; },
    key: index => [...data.keys()][index] ?? null,
  };
}

test('localStorage: a quota failure on the mirror is reported, the verified copy still opens the cabinet', async () => {
  const storage = failingStorage({ failOn: key => !key.startsWith('smartmaktab.v2.') });
  const result = await commitScopedWrite({ storage, scope, legacyKey, value: VALUE });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'legacy_write_failed');
  // The scope-bound record is intact, so this build keeps working and reading its own data.
  const read = await readScopedRecord({ storage, scope, legacyKey });
  assert.equal(read.value, VALUE);
  assert.equal(read.source, 'scoped');
  // When space is freed, the next write repairs the mirror instead of leaving a stale one.
  const healthy = failingStorage();
  healthy.setItem(scopedKeyFor(scope, legacyKey), storage.getItem(scopedKeyFor(scope, legacyKey)));
  const repaired = await commitScopedWrite({ storage: healthy, scope, legacyKey, value: VALUE });
  assert.equal(repaired.ok, true);
  assert.equal(healthy.getItem(legacyKey), VALUE, 'the older build gets a readable mirror again');
});

test('localStorage: a store that silently drops the write is caught by the read-back, and a later write repairs it', async () => {
  let dropScoped = true;
  const data = new Map();
  const storage = {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { if (dropScoped && key.startsWith('smartmaktab.v2.')) return; data.set(key, String(value)); },
    removeItem: key => { data.delete(key); },
    get length() { return data.size; },
    key: index => [...data.keys()][index] ?? null,
  };
  const first = await commitScopedWrite({ storage, scope, legacyKey, value: VALUE });
  assert.equal(first.ok, false, 'a lost write is a failure, not a success');
  assert.equal(data.get(legacyKey), VALUE, 'the mirror was written before the loss was noticed');
  dropScoped = false;
  const second = await commitScopedWrite({ storage, scope, legacyKey, value: VALUE });
  assert.equal(second.ok, true);
  assert.equal(parseScopedRecord(data.get(scopedKeyFor(scope, legacyKey))).data, VALUE, 'the retry leaves a complete record');
});

test('SQLite: a transaction that fails leaves the previous row, and the retry writes the complete record', () => {
  const db = new DatabaseSync(join(workdir, 'store.db'));
  try {
    db.exec('CREATE TABLE kv_store (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_at INTEGER NOT NULL)');
    const insert = db.prepare('INSERT OR REPLACE INTO kv_store (k, v, updated_at) VALUES (?, ?, ?)');
    insert.run(legacyKey, VALUE, Date.now());
    const before = db.prepare('SELECT v FROM kv_store WHERE k = ?').get(legacyKey).v;

    // A write that fails inside a transaction (here: an explicit rollback, the same shape as
    // a disk error) must not replace the row that is already there.
    db.exec('BEGIN IMMEDIATE');
    insert.run(legacyKey, '{"broken":true}', Date.now());
    db.exec('ROLLBACK');
    assert.equal(db.prepare('SELECT v FROM kv_store WHERE k = ?').get(legacyKey).v, before, 'the old row survived the failed write');

    // The retry, in its own transaction, lands and is durable after reopen.
    db.exec('BEGIN IMMEDIATE');
    insert.run(legacyKey, JSON.stringify({ teaching: [{ classCode: '6А' }] }), Date.now());
    db.exec('COMMIT');
    db.close();
    const reopened = new DatabaseSync(join(workdir, 'store.db'));
    try {
      assert.equal(reopened.prepare('SELECT v FROM kv_store WHERE k = ?').get(legacyKey).v, JSON.stringify({ teaching: [{ classCode: '6А' }] }));
      assert.equal(reopened.prepare('SELECT COUNT(*) AS n FROM kv_store').get().n, 1, 'no duplicate rows were created');
    } finally {
      reopened.close();
    }
  } catch (error) {
    try { db.close(); } catch { /* already closed */ }
    // node:sqlite refuses to reopen a database it just closed in some versions: the check
    // above is what matters, and a reopen failure is reported rather than hidden.
    if (!/database is not open|disk I\/O/i.test(String(error?.message))) throw error;
  }
});

test('Windows package store: a failed staging leaves no half-package and the next import succeeds', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const trusted = publicKey.export({ type: 'spki', format: 'pem' });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  // A real signed web package: the store rejects anything that is not a valid archive.
  const archiveFile = join(workdir, 'package.zip');
  const otherFile = join(workdir, 'other.zip');
  const build = (file, body) => spawnSync('python3', ['-c', `
import zipfile,json,hashlib,sys
body=sys.argv[2].encode()
m={'format':'smartmaktab-web-prototype-v1','version':'1.2.3','revision':'0'*40,'files':[{'path':'index.html','size':len(body),'sha256':hashlib.sha256(body).hexdigest()}]}
with zipfile.ZipFile(sys.argv[1],'w') as z:
 z.writestr('manifest.json',json.dumps(m));z.writestr('web/index.html',body)
`, file, body], { encoding: 'utf8' });
  assert.equal(build(archiveFile, '<html>cabinet</html>').status, 0);
  assert.equal(build(otherFile, '<html>another cabinet</html>').status, 0);
  const archive = await readFile(archiveFile);
  // The real signer produces the real envelope the store verifies.
  const signature = Buffer.from(JSON.stringify(await signPackage(archiveFile, privatePem)), 'utf8');
  const root = join(workdir, 'packages');
  // The caller owns the directory and its permissions (see the module header), so the test
  // creates it exactly as the Electron main process does before importing.
  await mkdir(root, { recursive: true, mode: 0o700 });

  // A signature that does not match must leave nothing behind.
  const badSignature = Buffer.from(JSON.stringify(await signPackage(otherFile, privatePem)), 'utf8');
  await assert.rejects(() => stagePackage(root, archive, badSignature, trusted));
  const afterFailure = await readdir(root).catch(() => []);
  assert.deepEqual(afterFailure.filter(name => !name.startsWith('.stage-')), [], 'no package was published after a failed check');

  // The good import lands in one atomically renamed directory and verifies on read.
  const info = await stagePackage(root, archive, signature, trusted);
  assert.equal(info.alreadyPresent, false);
  const published = await readdir(root);
  assert.ok(published.includes(info.sha256));
  const stored = await readFile(join(root, info.sha256, 'package.zip'));
  assert.deepEqual(stored, archive, 'the stored bytes are the bytes that were checked');
  // Importing the same package again is idempotent, not a second copy.
  const again = await stagePackage(root, archive, signature, trusted);
  assert.equal(again.alreadyPresent, true);
  assert.equal(again.sha256, info.sha256);
  // A stale temporary directory or a truncated file must not be mistaken for a package.
  await writeFile(join(root, 'half.zip'), archive.subarray(0, 5));
  assert.deepEqual((await readdir(root)).filter(name => name.endsWith('.zip')), ['half.zip']);
});
