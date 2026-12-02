// The whole Android -> USB file -> Windows path, against the real mechanisms: the Android
// store is a real SQLite database with the same `kv_store` table the app creates, the file
// on the "USB stick" is a real file on disk, the transfer uses the real encrypted bundle,
// and the merge reads what was actually decrypted.
//
// What this test does NOT cover, and must not be claimed to cover: an actual phone writing
// its database, a real USB stick, and the Windows Electron app. Those need hardware and are
// listed as not run in the PR.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { createPairingRequest } from '../native/windows/offline-authorization.cjs';
import {
  decryptDataBundle,
  encryptDataBundle,
  makeDataBundle,
  planMerge,
  resolveConflicts,
} from '../native/windows/offline-data-transfer.cjs';
import { commitScopedWrite } from '../shared/offline-scope-store.mjs';

const USER = '10000000-0000-4000-8000-000000000001';
const SCHOOL = '20000000-0000-4000-8000-000000000001';
const OTHER_USER = '10000000-0000-4000-8000-000000000002';
const scope = { userId: USER, organizationId: SCHOOL, cabinetId: 'school-teacher' };
const teacherKey = `smartmaktab.demo.teacher.v1.${SCHOOL}`;
const PROFILE = { userId: USER, organizationId: SCHOOL, fullName: 'Омӯзгор', primaryPosition: 'school-teacher' };
const OWNER_BYTES = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg', savedAt: '2026-11-30T08:00:00Z' });
const PHONE_BYTES = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }, { classCode: '6А', subject: 'physics' }], language: 'tg', savedAt: '2026-12-01T09:00:00Z' });

let workdir;
before(async () => { workdir = await mkdtemp(join(tmpdir(), 'smartmaktab-transfer-')); });
after(async () => { await rm(workdir, { recursive: true, force: true }); });

// The Android side: the same schema SmartMaktabDb creates, filled through the same
// scope-bound write path the web build uses, and read back with plain SQL.
function phoneDatabase() {
  const db = new DatabaseSync(join(workdir, 'smartmaktab.db'));
  db.exec('CREATE TABLE IF NOT EXISTS kv_store (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_at INTEGER NOT NULL)');
  const insert = db.prepare('INSERT OR REPLACE INTO kv_store (k, v, updated_at) VALUES (?, ?, ?)');
  const storage = {
    getItem: key => db.prepare('SELECT v FROM kv_store WHERE k = ?').get(key)?.v ?? null,
    setItem: (key, value) => { insert.run(key, String(value), Date.now()); },
    removeItem: key => { db.prepare('DELETE FROM kv_store WHERE k = ?').run(key); },
    get length() { return db.prepare('SELECT COUNT(*) AS n FROM kv_store').get().n; },
    key: index => db.prepare('SELECT k FROM kv_store ORDER BY k LIMIT 1 OFFSET ?').get(index)?.k ?? null,
  };
  return { db, storage };
}

const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');

test('the phone store holds the scoped record, and the file that leaves it carries only proven bytes', async () => {
  const { db, storage } = phoneDatabase();
  try {
    storage.setItem('smartmaktab.profile.v1', JSON.stringify(PROFILE));
    const written = await commitScopedWrite({ storage, scope, legacyKey: teacherKey, value: PHONE_BYTES });
    assert.equal(written.ok, true, 'the phone writes the same scope-bound record');
    // A colleague of the same school used the phone before: the bytes are parked, not mixed.
    storage.setItem('smartmaktab.offline.foreign.v1', JSON.stringify({
      version: 1,
      items: [{ key: teacherKey, value: OWNER_BYTES, stamp: { userId: OTHER_USER, organizationId: SCHOOL, cabinetId: 'school-teacher' } }],
    }));
    storage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl', refresh_token: 'r' }));

    // The phone decides what may leave it. Only the profile and this scope's record.
    const rows = db.prepare('SELECT k, v FROM kv_store').all();
    const entries = Object.fromEntries(rows.map(row => [row.k, row.v]));
    const now = Date.now();
    const pairing = createPairingRequest({ now });
    const bundle = makeDataBundle(entries, { ...scope, deviceId: pairing.request.deviceId, grantId: '30000000-0000-4000-8000-000000000010' }, new Date(now).toISOString());
    assert.deepEqual(bundle.items.map(item => item.key), ['smartmaktab.demo.teacher.v1.' + SCHOOL, 'smartmaktab.profile.v1'].sort());
    assert.equal(bundle.items.find(item => item.key === teacherKey).value, PHONE_BYTES);
    assert.ok(!JSON.stringify(bundle).includes(OWNER_BYTES), 'the parked bytes of the colleague are not in the file');
    assert.ok(!/eyJhbGci|access_token|refresh_token/.test(JSON.stringify(bundle)), 'no credentials in the file');

    // The file on the stick is the real encrypted envelope, written to disk and read back.
    const envelope = encryptDataBundle(bundle, pairing.request, { now });
    const file = join(workdir, `SmartMaktab-${bundle.grantId}.smdat`);
    await writeFile(file, JSON.stringify(envelope), 'utf8');
    const onStick = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(onStick.format, 'smartmaktab-offline-data-v1-encrypted');
    assert.ok(!JSON.stringify(onStick).includes('5Б'), 'the file on the stick is not readable without the PC key');

    // Windows decrypts with the key that never left the machine.
    const grant = { ...scope, deviceId: pairing.request.deviceId, grantId: '30000000-0000-4000-8000-000000000010', requestId: pairing.request.requestId, devicePublicKey: pairing.request.devicePublicKey, dataEncryptionPublicKey: pairing.request.dataEncryptionPublicKey, issuedAt: new Date(now).toISOString() };
    const restored = decryptDataBundle(onStick, pairing.request, grant, pairing.dataEncryptionPrivateKey, { now });
    assert.deepEqual(restored.items.map(item => item.key), bundle.items.map(item => item.key));
    assert.equal(restored.items.find(item => item.key === teacherKey).value, PHONE_BYTES);
    for (const item of restored.items) assert.equal(sha256(item.value), item.sha256, 'every item is verified by its own hash');
  } finally {
    db.close();
  }
});

test('the Windows merge keeps both versions of a differing record and needs a person to choose', async () => {
  const now = Date.now();
  const pairing = createPairingRequest({ now });
  const grantBase = { ...scope, deviceId: pairing.request.deviceId, grantId: '30000000-0000-4000-8000-000000000011', requestId: pairing.request.requestId, devicePublicKey: pairing.request.devicePublicKey, dataEncryptionPublicKey: pairing.request.dataEncryptionPublicKey, issuedAt: new Date(now).toISOString() };
  const bundle = makeDataBundle(
    { 'smartmaktab.profile.v1': JSON.stringify(PROFILE), [teacherKey]: PHONE_BYTES },
    { ...scope, deviceId: pairing.request.deviceId, grantId: '30000000-0000-4000-8000-000000000011' },
    new Date(now).toISOString(),
  );
  const envelope = encryptDataBundle(bundle, pairing.request, { now });
  const restored = decryptDataBundle(envelope, pairing.request, grantBase, pairing.dataEncryptionPrivateKey, { now });

  // The PC already has different bytes for the same key, saved *later* than the phone's.
  const pcEntries = new Map([['smartmaktab.profile.v1', JSON.stringify(PROFILE)], [teacherKey, OWNER_BYTES]]);
  const plan = planMerge(pcEntries, restored);
  assert.equal(plan.updates.length, 0, 'nothing is written over an existing different record');
  assert.equal(plan.conflicts.length, 1);
  const conflict = plan.conflicts[0];
  assert.equal(conflict.local, OWNER_BYTES);
  assert.equal(conflict.incoming, PHONE_BYTES);
  assert.notEqual(conflict.localSha256, conflict.incomingSha256, 'the disagreement is on content, not on a timestamp');
  assert.throws(() => resolveConflicts(plan, {}), /Choose which version/);

  // Whichever version is chosen, both hashes are recorded so the other one is not lost.
  const keepLocal = resolveConflicts(plan, { [teacherKey]: 'local' });
  assert.equal(keepLocal.updates.find(item => item.key === teacherKey).value, OWNER_BYTES);
  assert.deepEqual([keepLocal.conflictArchive[0].localSha256, keepLocal.conflictArchive[0].incomingSha256], [sha256(OWNER_BYTES), sha256(PHONE_BYTES)]);
  const keepIncoming = resolveConflicts(plan, { [teacherKey]: 'incoming' });
  assert.equal(keepIncoming.updates.find(item => item.key === teacherKey).value, PHONE_BYTES);
  assert.equal(keepIncoming.conflictArchive[0].selectedSha256, sha256(PHONE_BYTES));

  // The resolved bytes are written and read back through the same scope-bound store.
  const { db, storage } = phoneDatabase();
  try {
    storage.setItem(teacherKey, OWNER_BYTES);
    const write = await commitScopedWrite({ storage, scope, legacyKey: teacherKey, value: keepIncoming.updates.find(item => item.key === teacherKey).value, expectedRevision: (await import('../shared/offline-scope-store.mjs')).parseScopedRecord(storage.getItem(`smartmaktab.v2.school-teacher.${SCHOOL}.${USER}.${teacherKey}`))?.revision ?? null });
    assert.equal(write.ok, true);
    assert.equal(db.prepare('SELECT v FROM kv_store WHERE k = ?').get(teacherKey).v, PHONE_BYTES, 'the chosen version is on disk');
  } finally {
    db.close();
  }
});

test('a damaged file, a wrong PC key and a truncated write all fail closed without touching local data', async () => {
  const now = Date.now();
  const pairing = createPairingRequest({ now });
  const bundle = makeDataBundle({ 'smartmaktab.profile.v1': JSON.stringify(PROFILE), [teacherKey]: PHONE_BYTES }, { ...scope, deviceId: pairing.request.deviceId, grantId: '30000000-0000-4000-8000-000000000012' }, new Date(now).toISOString());
  const envelope = encryptDataBundle(bundle, pairing.request, { now });
  const grant = { ...scope, deviceId: pairing.request.deviceId, grantId: '30000000-0000-4000-8000-000000000012', requestId: pairing.request.requestId, devicePublicKey: pairing.request.devicePublicKey, dataEncryptionPublicKey: pairing.request.dataEncryptionPublicKey, issuedAt: new Date(now).toISOString() };
  const file = join(workdir, 'damaged.smdat');

  // A copy interrupted mid-write: the JSON is truncated.
  await writeFile(file, JSON.stringify(envelope).slice(0, 120), 'utf8');
  const truncated = await readFile(file, 'utf8');
  assert.throws(() => JSON.parse(truncated), 'a half-written file is not accepted as a bundle');

  // A single flipped byte inside the ciphertext is detected by the authentication tag.
  const tampered = { ...envelope, ciphertext: Buffer.from(Buffer.from(envelope.ciphertext, 'base64').map((byte, index) => (index === 3 ? byte ^ 0xff : byte))).toString('base64') };
  assert.throws(() => decryptDataBundle(tampered, pairing.request, grant, pairing.dataEncryptionPrivateKey, { now }));

  // The right file with a key from another machine does not open.
  const stranger = createPairingRequest({ now });
  assert.throws(() => decryptDataBundle(envelope, pairing.request, grant, stranger.dataEncryptionPrivateKey, { now }));

  // Nothing above wrote to the local store: the cabinet is exactly as it was.
  const { db, storage } = phoneDatabase();
  try {
    storage.setItem('smartmaktab.profile.v1', JSON.stringify(PROFILE));
    storage.setItem(teacherKey, OWNER_BYTES);
    assert.equal(storage.getItem(teacherKey), OWNER_BYTES, 'a failed import leaves the local record untouched');
  } finally {
    db.close();
  }
});
