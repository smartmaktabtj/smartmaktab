import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCOPED_FORMAT,
  commitScopedWrite,
  listScopedRecords,
  parseScopedKey,
  parseScopedRecord,
  readScopedRecord,
  scopedKeyFor,
  scopedWriteConflict,
  validScopedScope,
} from '../shared/offline-scope-store.mjs';

const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OTHER_SCHOOL = '11111111-1111-4111-8111-111111111002';
const USER_A = '33333333-3333-4333-8333-33333333300a';
const USER_B = '33333333-3333-4333-8333-33333333300b';
const scope = { userId: USER_A, organizationId: SCHOOL, cabinetId: 'school-teacher' };
const legacyKey = `smartmaktab.demo.teacher.v1.${SCHOOL}`;

function memoryStore(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: key => { data.delete(key); },
    get length() { return data.size; },
    key: index => [...data.keys()][index] ?? null,
  };
}

test('a scoped key names the account, the school and the position, and nothing else parses', () => {
  const key = scopedKeyFor(scope, legacyKey);
  assert.ok(key.startsWith('smartmaktab.v2.school-teacher.'));
  const parsed = parseScopedKey(key);
  assert.deepEqual(parsed, { ...scope, legacyKey });
  // Anything wrong in the scope produces no key at all instead of a wrong one.
  assert.equal(scopedKeyFor({ ...scope, userId: '' }, legacyKey), null);
  assert.equal(scopedKeyFor({ ...scope, organizationId: 'not-a-uuid' }, legacyKey), null);
  assert.equal(scopedKeyFor({ ...scope, cabinetId: 'teacher' }, legacyKey), null);
  assert.equal(scopedKeyFor(scope, 'not-a-record'), null);
  assert.equal(scopedKeyFor(scope, key), null, 'a scoped key is never nested in another one');
  // A key of another account or school does not parse as this scope.
  assert.equal(parseScopedKey(`smartmaktab.v2.school-teacher.${SCHOOL}.${USER_B}.${legacyKey}`).userId, USER_B);
  assert.equal(parseScopedKey('smartmaktab.v2.broken'), null);
  assert.equal(validScopedScope({ ...scope, cabinetId: '../etc' }), false);
});

test('a write lands verified, carries its scope inside the value and stays unreadable for another scope', async () => {
  const store = memoryStore();
  const value = JSON.stringify({ teaching: [{ classCode: '5Б' }] });
  const result = await commitScopedWrite({ storage: store, scope, legacyKey, value, now: Date.parse('2026-12-03T10:00:00Z') });
  assert.equal(result.ok, true);
  assert.equal(result.repaired, false);
  const record = parseScopedRecord(store.getItem(result.key));
  assert.equal(record.format, SCOPED_FORMAT);
  assert.deepEqual(record.scope, scope, 'the scope is inside the value, not only in the key name');
  assert.equal(record.data, value);
  assert.equal(store.getItem(legacyKey), value, 'the legacy copy is written for an older build');
  // Reading is per scope.
  assert.equal((await readScopedRecord({ storage: store, scope, legacyKey })).value, value);
  // B has no scoped record of its own. The legacy key on this device still holds A's bytes
  // (written by this build for an older one), and that copy carries no scope — which is
  // exactly why the export path never uses it and why the cabinet filters it separately.
  const otherAccount = await readScopedRecord({ storage: store, scope: { ...scope, userId: USER_B }, legacyKey: `smartmaktab.demo.teacher.v1.${OTHER_SCHOOL}` });
  assert.equal(otherAccount.value, null, 'another account reads nothing of its own');
  // The legacy fallback is never handed to a different scope: it is only returned for the
  // very key that was asked for, and the caller still filters it by the ownership stamp.
  const legacyOnly = memoryStore({ [legacyKey]: value });
  assert.equal((await readScopedRecord({ storage: legacyOnly, scope, legacyKey })).source, 'legacy');
  assert.equal((await readScopedRecord({ storage: legacyOnly, scope: { ...scope, userId: USER_B }, legacyKey: `smartmaktab.demo.teacher.v1.${SCHOOL}.other` })).value, null);
});

test('a delayed write is refused when the person on the page has changed', async () => {
  const store = memoryStore();
  const value = '{"plan":"A"}';
  // The page captured the scope of A, then B signed in before the save ran.
  const stale = await commitScopedWrite({ storage: store, scope, legacyKey, value, writer: { ...scope, userId: USER_B } });
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'writer_changed');
  assert.equal(store.getItem(legacyKey), null, 'nothing was written under the wrong name');
  assert.equal(parseScopedRecord(store.getItem(scopedKeyFor(scope, legacyKey))), null);
});

test('a record copied into a foreign key is refused instead of being relabelled', async () => {
  const store = memoryStore();
  const value = '{"plan":"mine"}';
  const written = await commitScopedWrite({ storage: store, scope, legacyKey, value });
  const raw = store.getItem(written.key);
  // Somebody copies A's record into B's key.
  const bScope = { ...scope, userId: USER_B };
  const bKey = scopedKeyFor(bScope, legacyKey);
  store.setItem(bKey, raw);
  const read = await readScopedRecord({ storage: store, scope: bScope, legacyKey });
  assert.equal(read.value, null, 'the value still says A, so B reads nothing');
  const rewrite = await commitScopedWrite({ storage: store, scope: bScope, legacyKey, value: '{"plan":"B"}' });
  assert.equal(rewrite.ok, false);
  assert.equal(rewrite.reason, 'scope_mismatch', 'and it is not overwritten silently');
});

test('a corrupted scoped record is refused and never overwritten by a later write', async () => {
  const store = memoryStore();
  const written = await commitScopedWrite({ storage: store, scope, legacyKey, value: '{"plan":"v1"}' });
  // The bytes no longer match the hash inside the record.
  const tampered = JSON.parse(store.getItem(written.key));
  tampered.data = '{"plan":"подменено"}';
  store.setItem(written.key, JSON.stringify(tampered));
  const read = await readScopedRecord({ storage: store, scope, legacyKey });
  assert.equal(read.value, null);
  assert.equal(read.source, 'corrupt');
  const next = await commitScopedWrite({ storage: store, scope, legacyKey, value: '{"plan":"v2"}' });
  assert.equal(next.ok, false);
  assert.equal(next.reason, 'corrupt_existing', 'the only copy is kept for inspection');
  assert.equal(store.getItem(written.key), JSON.stringify(tampered), 'and it is left exactly as it was found');
  // Text that is not a record at all is refused for the same reason.
  store.setItem(written.key, '{not json');
  const unreadable = await commitScopedWrite({ storage: store, scope, legacyKey, value: '{"plan":"v3"}' });
  assert.equal(unreadable.reason, 'unreadable_existing');
});

test('a store that fails or lies about a write is reported and repaired once', async () => {
  const value = '{"plan":"v1"}';
  // First write is dropped, the repair succeeds: the caller learns it was repaired.
  const flaky = memoryStore();
  const original = flaky.setItem.bind(flaky);
  let dropped = false;
  // Only the first attempt at the scoped record is lost: the repair that follows must
  // notice and land, and the caller must be told it was a repair.
  const store = {
    ...flaky,
    setItem: (key, text) => {
      if (key.startsWith('smartmaktab.v2.') && !key.includes('.lock.') && !dropped) { dropped = true; return; }
      original(key, text);
    },
  };
  const repaired = await commitScopedWrite({ storage: store, scope, legacyKey, value });
  assert.equal(repaired.ok, true);
  assert.equal(repaired.repaired, true);
  assert.equal(repaired.reason, 'repaired');
  assert.equal(store.getItem(legacyKey), value);
  // A store that never keeps the bytes produces a failure, not a silent success.
  const dead = { ...memoryStore(), setItem: () => {} };
  const failed = await commitScopedWrite({ storage: dead, scope, legacyKey, value });
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /diverged|write_failed/);
});

test('the scoped copy survives when the legacy copy cannot be written', async () => {
  const base = memoryStore();
  const store = {
    ...base,
    setItem: (key, text) => {
      if (!key.startsWith('smartmaktab.v2.')) throw new Error('legacy blocked');
      base.setItem(key, text);
    },
  };
  const result = await commitScopedWrite({ storage: store, scope, legacyKey, value: '{"plan":"v1"}' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'legacy_write_failed');
  assert.equal((await readScopedRecord({ storage: store, scope, legacyKey })).value, '{"plan":"v1"}', 'this build still reads its record');
});

test('two tabs that write different bytes produce a conflict about content, not about a clock', async () => {
  const store = memoryStore();
  const first = await commitScopedWrite({ storage: store, scope, legacyKey, value: '{"plan":"tab1"}' });
  const same = await commitScopedWrite({ storage: store, scope, legacyKey, value: '{"plan":"tab1"}' });
  assert.equal(same.ok, true);
  assert.equal(same.revision, first.revision, 'the same bytes give the same revision');
  assert.equal(await scopedWriteConflict({ storage: store, scope, legacyKey, value: '{"plan":"tab1"}' }), null);
  const conflict = await scopedWriteConflict({ storage: store, scope, legacyKey, value: '{"plan":"tab2"}' });
  assert.ok(conflict);
  assert.equal(conflict.local, '{"plan":"tab1"}');
  const second = await commitScopedWrite({ storage: store, scope, legacyKey, value: '{"plan":"tab2"}' });
  assert.notEqual(second.revision, first.revision, 'different bytes are a new revision of the same chain');
  assert.equal((await readScopedRecord({ storage: store, scope, legacyKey })).value, '{"plan":"tab2"}');
});

test('listing scoped records returns only the asked scope, and only intact records', async () => {
  const store = memoryStore();
  await commitScopedWrite({ storage: store, scope, legacyKey, value: '{"a":1}' });
  await commitScopedWrite({ storage: store, scope: { ...scope, cabinetId: 'school-director' }, legacyKey: `smartmaktab.demo.director.v1.${SCHOOL}`, value: '{"b":2}' });
  await commitScopedWrite({ storage: store, scope: { ...scope, userId: USER_B }, legacyKey, value: '{"c":3}' });
  const mine = await listScopedRecords({ storage: store, scope });
  assert.equal(mine.length, 1);
  assert.equal(mine[0].legacyKey, legacyKey);
  assert.deepEqual(mine[0].scope, scope);
  // A tampered record is not listed, so it can never reach an export.
  const tampered = JSON.parse(store.getItem(mine[0].key));
  tampered.data = '{"a":"подменено"}';
  store.setItem(mine[0].key, JSON.stringify(tampered));
  assert.deepEqual(await listScopedRecords({ storage: store, scope }), []);
});
