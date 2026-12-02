import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OFFLINE_OWNERSHIP_KEY, updateOfflineOwnershipIndex } from '../shared/offline-data-ownership.mjs';
import { OFFLINE_DEVICE_ACCOUNT_KEY, OFFLINE_FOREIGN_KEY, buildLocalDataCopy, buildParkedCopy, isPersonalLocalKey, offlineRecordState, parkedSummary, parseForeignStore, reconcileBrowserAccounts, reconcileLocalAccounts } from '../shared/offline-device-accounts.mjs';

const ORG = '11111111-1111-4111-8111-111111111001';
const USER_A = '33333333-3333-4333-8333-33333333300a';
const USER_B = '33333333-3333-4333-8333-33333333300b';
const OWNER = USER_B;
const teacherKey = `smartmaktab.demo.teacher.v1.${ORG}`;
const directorKey = `smartmaktab.demo.director.v1.${ORG}`;

function memoryStore(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    read: key => (data.has(key) ? data.get(key) : null),
    write: (key, value) => { data.set(key, String(value)); },
    remove: key => { data.delete(key); },
    keys: () => [...data.keys()],
  };
}
const stampFor = (userId, key, value, cabinetId = 'school-teacher') =>
  updateOfflineOwnershipIndex({ raw: null, key, previousValue: null, nextValue: value, scope: { userId, organizationId: ORG, cabinetId } });
const withRecord = async (raw, key, value, scope) => updateOfflineOwnershipIndex({ raw: raw ?? null, key, previousValue: null, nextValue: value, scope });

test('a second account of the same school and position never sees the first account records', async () => {
  const valueA = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
  const store = memoryStore({
    [teacherKey]: valueA,
    [OFFLINE_OWNERSHIP_KEY]: await stampFor(USER_A, teacherKey, valueA),
    [OFFLINE_DEVICE_ACCOUNT_KEY]: USER_A,
  });
  const result = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.deepEqual(result.moved, [teacherKey]);
  assert.deepEqual(result.restored, []);
  assert.equal(store.read(teacherKey), null, 'the teacher record is no longer visible to the second account');
  const parked = parseForeignStore(store.read(OFFLINE_FOREIGN_KEY));
  assert.equal(parked.items.length, 1);
  assert.equal(parked.items[0].value, valueA, 'the original bytes are preserved exactly');
  assert.equal(parked.items[0].stamp.userId, USER_A);
  assert.deepEqual(JSON.parse(store.read(OFFLINE_OWNERSHIP_KEY)).records, {}, 'the stamp moves with the record instead of being rewritten');
  assert.equal(store.read(OFFLINE_DEVICE_ACCOUNT_KEY), USER_B);
  // The first account gets its own record back, unchanged, when it signs in again.
  const back = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  assert.deepEqual(back.restored, [teacherKey]);
  assert.equal(store.read(teacherKey), valueA);
  assert.equal(JSON.parse(store.read(OFFLINE_OWNERSHIP_KEY)).records[teacherKey].userId, USER_A);
  assert.deepEqual(parseForeignStore(store.read(OFFLINE_FOREIGN_KEY)).items, []);
  const other = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.deepEqual(other.moved, [teacherKey], 'switching back and forth is symmetric');
  assert.equal(store.read(teacherKey), null);
});

test('records written by different accounts of the same cabinet stay separated per account', async () => {
  const valueA = JSON.stringify({ tasks: ['A'] }), valueB = JSON.stringify({ tasks: ['B'] });
  const store = memoryStore({
    [directorKey]: valueA,
    [OFFLINE_OWNERSHIP_KEY]: await stampFor(USER_A, directorKey, valueA, 'school-director'),
    [OFFLINE_DEVICE_ACCOUNT_KEY]: USER_A,
  });
  reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  // Account B now writes its own record: it is stamped for B through the new bytes.
  store.write(directorKey, valueB);
  store.write(OFFLINE_OWNERSHIP_KEY, await withRecord(store.read(OFFLINE_OWNERSHIP_KEY), directorKey, valueB, { userId: USER_B, organizationId: ORG, cabinetId: 'school-director' }));
  assert.equal(offlineRecordState({ raw: store.read(OFFLINE_OWNERSHIP_KEY), key: directorKey, userId: USER_B }), 'own');
  assert.equal(offlineRecordState({ raw: store.read(OFFLINE_OWNERSHIP_KEY), key: directorKey, userId: USER_A }), 'foreign');
  reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  assert.equal(store.read(directorKey), valueA, 'every account gets its own bytes back, never the other one');
  reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.equal(store.read(directorKey), valueB);
});

test('legacy records without ownership evidence are set aside and never adopted by whoever signs in', () => {
  const legacy = JSON.stringify({ teaching: [{ classCode: '9А', subject: 'algebra' }], language: 'ru' });
  const store = memoryStore({ [teacherKey]: legacy, [OFFLINE_DEVICE_ACCOUNT_KEY]: USER_A });
  const result = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.deepEqual(result.moved, [teacherKey]);
  assert.equal(store.read(teacherKey), null, 'unproven data is not inherited');
  const parked = parseForeignStore(store.read(OFFLINE_FOREIGN_KEY));
  assert.equal(parked.items[0].stamp, null, 'it stays unowned; the app does not invent an owner');
  assert.equal(parked.items[0].value, legacy);
  const againForB = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.deepEqual(againForB.restored, [], 'an unowned record is never restored as if it belonged to an account');
  assert.equal(store.read(teacherKey), null);
  const forA = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  assert.deepEqual(forA.restored, [], 'not even the previous account gets unowned data back');
  assert.equal(store.read(teacherKey), null);
});

test('a corrupt ownership index never widens access', () => {
  const store = memoryStore({ [teacherKey]: '{"teaching":[]}', [OFFLINE_OWNERSHIP_KEY]: '{"version":1,"records":{"broken":1}}', [OFFLINE_DEVICE_ACCOUNT_KEY]: USER_A });
  const result = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.equal(result.invalidIndex, true);
  assert.deepEqual(result.moved, [], 'nothing is moved while provenance cannot be read');
  assert.deepEqual(result.restored, []);
  assert.equal(store.read(teacherKey), '{"teaching":[]}', 'the record stays where it is; the app does not guess');
  assert.equal(store.read(OFFLINE_OWNERSHIP_KEY), '{"version":1,"records":{"broken":1}}', 'the corrupt index is not rewritten');
});

test('the first run after an upgrade parks unproven records instead of showing them, and device labels are never moved', () => {
  const legacy = '{"teaching":[{"classCode":"5Б","subject":"informatics"}]}';
  const store = memoryStore({ [teacherKey]: legacy, 'smartmaktab.demo.workspace.v1': '{"primary":"school-teacher"}', 'smartmaktab.demo.teacher-school-names.v1': '{"demo-a":"МТМУ № 1"}' });
  const result = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  assert.equal(result.previousUserId, '');
  assert.equal(result.firstRun, true);
  assert.deepEqual(result.moved, [teacherKey], 'an unproven record is not displayed to the first account');
  assert.deepEqual(result.unproven, [teacherKey]);
  assert.equal(store.read(teacherKey), null);
  const parked = parseForeignStore(store.read(OFFLINE_FOREIGN_KEY));
  assert.equal(parked.items[0].value, legacy, 'the bytes survive the upgrade');
  assert.equal(parked.items[0].stamp, null, 'and stay unowned, so nobody inherits them');
  assert.equal(store.read('smartmaktab.demo.workspace.v1'), '{"primary":"school-teacher"}', 'device routing is not personality data');
  assert.equal(store.read('smartmaktab.demo.teacher-school-names.v1'), '{"demo-a":"МТМУ № 1"}');
  assert.equal(store.read(OFFLINE_DEVICE_ACCOUNT_KEY), USER_A);
  assert.equal(isPersonalLocalKey('smartmaktab.demo.workspace.v1'), false);
  assert.equal(isPersonalLocalKey('smartmaktab.demo.teacher-school-names.v1'), false);
  assert.equal(isPersonalLocalKey('smartmaktab.demo.teacher.v1.' + ORG), true);
  assert.equal(isPersonalLocalKey('smartmaktab.rw.v1.school-teacher.' + ORG), true);
  assert.equal(isPersonalLocalKey('smartmaktab.cloud.session.v1'), false);
  assert.equal(isPersonalLocalKey('smartmaktab.profile.v1'), false);
});

test('a record parked for another account is not overwritten when the key is used by a third account', async () => {
  const valueA = '{"tasks":["A"]}';
  const store = memoryStore({ [directorKey]: valueA, [OFFLINE_OWNERSHIP_KEY]: await stampFor(USER_A, directorKey, valueA, 'school-director') });
  // A first run has no previous account, so the stamp alone must still keep the data private:
  // after the switch the second account writes its own bytes over the key.
  reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.equal(store.read(directorKey), null);
  const parked = parseForeignStore(store.read(OFFLINE_FOREIGN_KEY));
  assert.equal(parked.items[0].stamp.userId, USER_A, 'the parked copy keeps its owner so it can be restored');
  assert.equal(parked.items[0].value, valueA);
});

test('a store call without a real account id changes nothing', () => {
  const legacy = '{"teaching":[]}';
  const store = memoryStore({ [teacherKey]: legacy, [OFFLINE_DEVICE_ACCOUNT_KEY]: USER_A });
  const result = reconcileBrowserAccounts('', { storage: { getItem: store.read, setItem: store.write, removeItem: store.remove, key: () => null, length: 0 } });
  assert.equal(result, null);
  assert.equal(store.read(teacherKey), legacy);
  assert.equal(store.read(OFFLINE_DEVICE_ACCOUNT_KEY), USER_A);
});

test('a late write from a previous account cannot become readable by the account that switched in', async () => {
  // A save that was queued while the owner was still signed in completes after the
  // switch: the bytes and their stamp are the owner's, so the new account must not see them.
  const valueA = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
  const store = memoryStore({ [OFFLINE_DEVICE_ACCOUNT_KEY]: USER_B });
  store.write(teacherKey, valueA);
  store.write(OFFLINE_OWNERSHIP_KEY, await updateOfflineOwnershipIndex({ raw: null, key: teacherKey, previousValue: null, nextValue: valueA,
    scope: { userId: USER_A, organizationId: ORG, cabinetId: 'school-teacher' } }));
  assert.equal(offlineRecordState({ raw: store.read(OFFLINE_OWNERSHIP_KEY), key: teacherKey, userId: USER_B }), 'foreign',
    'the new account is refused even though the bytes are physically present');
  const result = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.deepEqual(result.moved, [teacherKey]);
  assert.equal(store.read(teacherKey), null);
  const back = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  assert.deepEqual(back.restored, [teacherKey], 'the owner still receives the value that was saved for them');
  assert.equal(store.read(teacherKey), valueA);
});

test('an unstamped record is never offered for download, because anybody at this PC could take it', () => {
  const legacy = '{"teaching":[{"classCode":"5Б","subject":"informatics"}]}';
  const store = memoryStore({ [teacherKey]: legacy });
  const result = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  const summary = parkedSummary({ unproven: result.unproven.length, foreign: 0, mine: 0, invalidIndex: result.invalidIndex, storageFailure: result.storageFailure });
  assert.deepEqual(summary, { legacyCount: 1, otherAccountCount: 0, ownCount: 0, canExportCopy: false, invalidIndex: false, storageFailure: false });
  // The bytes stay on the device but are not handed to the person who happens to be signed in.
  assert.equal(parseForeignStore(store.read(OFFLINE_FOREIGN_KEY)).items[0].value, legacy);
  assert.equal(buildParkedCopy(store.read(OFFLINE_FOREIGN_KEY), { userId: USER_A }), null);
  // A copy of a proven record of this very account is still possible and never claims more.
  const own = '{"plan":"мой"}';
  const foreignRaw = JSON.stringify({ version: 1, items: [{ key: teacherKey, value: own, movedAt: '2026-12-02T09:00:00.000Z', stamp: { userId: USER_A, organizationId: ORG, cabinetId: 'school-teacher', valueSha256: 'a'.repeat(64) } }] });
  const copy = JSON.parse(buildParkedCopy(foreignRaw, { userId: USER_A, now: Date.parse('2026-12-02T10:00:00Z') }));
  assert.equal(copy.format, 'smartmaktab-offline-evidence-v1');
  assert.equal(copy.ownerVerified, true);
  assert.equal(copy.records.length, 1);
  assert.equal(copy.records[0].value, own);
  assert.equal(copy.records[0].ownerProven, true);
  assert.equal(copy.records[0].cabinetId, 'school-teacher');
  // Another account asking for the same file gets nothing.
  assert.equal(buildParkedCopy(foreignRaw, { userId: USER_B }), null);
  // A corrupt, missing or anonymous request yields no copy instead of an empty promise.
  assert.equal(buildParkedCopy('{"version":1,"items":[{"key":"bad"}]}', { userId: USER_A }), null);
  assert.equal(buildParkedCopy(null, { userId: USER_A }), null);
  assert.equal(buildParkedCopy(foreignRaw, {}), null);
  assert.equal(parkedSummary({ unproven: 0 }).canExportCopy, false);
  assert.equal(parkedSummary({ unproven: 3 }).canExportCopy, false);
  assert.equal(parkedSummary({ mine: 1, storageFailure: true }).canExportCopy, false);
  assert.equal(parkedSummary({ mine: 1 }).canExportCopy, true);
});

test('the copy of proven records never contains a colleague record and never mixes stamps', () => {
  const mine = '{"plan":"мой"}';
  const theirs = '{"plan":"чужой"}';
  const stampOf = userId => ({ userId, organizationId: ORG, cabinetId: 'school-teacher', valueSha256: 'b'.repeat(64) });
  const raw = JSON.stringify({ version: 1, items: [
    { key: teacherKey, value: theirs, movedAt: '2026-12-02T09:00:00.000Z', stamp: stampOf(USER_B) },
    { key: directorKey, value: mine, movedAt: '2026-12-02T09:00:00.000Z', stamp: stampOf(USER_A) },
    { key: `${teacherKey}.legacy`, value: 'нет штампа', movedAt: '2026-12-02T09:00:00.000Z', stamp: null },
  ] });
  const copy = JSON.parse(buildParkedCopy(raw, { userId: USER_A }));
  assert.deepEqual(copy.records.map(record => record.value), [mine], 'only the proven own record is exported');
  assert.ok(!JSON.stringify(copy).includes('чужой'));
  assert.ok(!JSON.stringify(copy).includes('нет штампа'));
});

test('a hand-off record of a freshly created workspace is owned by the person who made it', async () => {
  // The wizard stamps the setup hand-off key it just wrote; without that stamp the record
  // of the person who has just created the workspace would be parked as unproven.
  const key = 'smartmaktab.demo.role-setup.v3.school-teacher';
  const value = JSON.stringify({ school: ORG, first: 'Якум', last: 'Омӯзгор', fields: { teacherBirth: '01.01.1985' } });
  const stamped = await withRecord(null, key, value, { userId: USER_A, organizationId: ORG, cabinetId: 'school-teacher' });
  assert.equal(typeof stamped, 'string');
  assert.equal(JSON.parse(stamped).records[key].userId, USER_A);
  const store = memoryStore({ [key]: value, [OFFLINE_OWNERSHIP_KEY]: stamped, [OFFLINE_DEVICE_ACCOUNT_KEY]: USER_A });
  const same = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  assert.deepEqual(same.moved, [], 'the author keeps their own record');
  assert.equal(store.read(OFFLINE_FOREIGN_KEY), null, 'nothing is set aside for its own author');
  // A colleague who signs in next on the same device does not get it, and it is not lost.
  const other = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.deepEqual(other.moved, [key]);
  assert.deepEqual(other.unproven, [], 'the record is proven, so it is not reported as unowned');
  assert.equal(parseForeignStore(store.read(OFFLINE_FOREIGN_KEY)).items[0].stamp.userId, USER_A);
});

test('a local backup lists this account records as proven and everything else as unproven', () => {
  const stampOf = userId => ({ userId, organizationId: ORG, cabinetId: 'school-teacher', valueSha256: 'c'.repeat(64) });
  const copy = JSON.parse(buildLocalDataCopy({
    userId: USER_A,
    now: Date.parse('2026-12-02T10:00:00Z'),
    records: [
      { key: teacherKey, value: '{"plan":"мой"}', stamp: stampOf(USER_A) },
      { key: directorKey, value: '{"plan":"чужой"}', stamp: stampOf(USER_B) },
      // Keys outside the personal families are not backup material and are skipped.
      { key: 'smartmaktab.demo.workspace.v1', value: 'маршрутизация', stamp: null },
    ],
    parked: [{ key: `${teacherKey}.parked`, value: 'отложено без штампа', movedAt: '2026-12-02T09:00:00.000Z', stamp: null }],
  }));
  assert.equal(copy.format, 'smartmaktab-local-data-backup-v1');
  assert.equal(copy.exportedBy, USER_A);
  // The file only carries records the signed-in account can prove are its own.
  assert.equal(copy.ownRecords, 1);
  assert.deepEqual(copy.records.map(record => record.value), ['{"plan":"мой"}']);
  assert.ok(!JSON.stringify(copy).includes('чужой'), 'a colleague record is not exported');
  assert.ok(!JSON.stringify(copy).includes('отложено без штампа'), 'and neither is an unattributed one');
  assert.equal(copy.records[0].ownerProven, true);
  assert.equal(copy.records[0].owner, 'thisAccount');
  assert.match(copy.note, /not included/);
  // No account, no file.
  assert.equal(buildLocalDataCopy({ records: [], parked: [], userId: '' }), null);
  assert.equal(buildLocalDataCopy({ userId: USER_A }), null);
});

// An update that would hide several records at once is a mass change: it must be refused
// before anything is touched, unless this computer is enrolled in the pilot.
test('reconcileLocalAccounts refuses a mass hide until the computer is enrolled', () => {
  const store = new Map();
  const read = key => (store.has(key) ? store.get(key) : null);
  const write = (key, value) => { store.set(key, value); };
  const remove = key => { store.delete(key); };
  const keys = [];
  for (let index = 0; index < 5; index += 1) {
    const key = `smartmaktab.demo.library-plan.v1.11111111-1111-4111-8111-11111111100${index}`;
    store.set(key, JSON.stringify({ index }));
    keys.push(key);
  }
  // Same device, an old build: no account marker and no ownership stamps.
  const refused = reconcileLocalAccounts({ read, write, remove, keys, userId: USER_A, requirePilot: true, pilot: false });
  assert.equal(refused.gated, true);
  assert.equal(refused.wouldMove, 5);
  assert.equal(refused.moved.length, 0, 'nothing is moved when the update is refused');
  assert.equal(refused.unproven.length, 0);
  assert.equal(read(keys[0]), JSON.stringify({ index: 0 }), 'the first record is still in place');
  assert.equal(read('smartmaktab.offline.foreign.v1'), null, 'and no parked copy was written');

  // The person agreed for this computer: the same run now parks the records.
  const allowed = reconcileLocalAccounts({ read, write, remove, keys, userId: USER_A, requirePilot: true, pilot: true });
  assert.equal(allowed.gated, false);
  assert.equal(allowed.moved.length, 5);
  assert.equal(read(keys[0]), null);
  assert.equal(JSON.parse(read('smartmaktab.offline.foreign.v1')).items.length, 5, 'and nothing is lost');

  // A single foreign record is an everyday account switch, not a mass change.
  const small = new Map([['smartmaktab.demo.library-plan.v1.11111111-1111-4111-8111-111111111002', '{"a":1}'], ['smartmaktab.offline.device-account.v1', OWNER]]);
  const quiet = reconcileLocalAccounts({
    read: key => (small.has(key) ? small.get(key) : null),
    write: (key, value) => { small.set(key, value); },
    remove: key => { small.delete(key); },
    keys: [...small.keys()],
    userId: USER_A,
    requirePilot: true,
    pilot: false,
  });
  assert.equal(quiet.gated, false, 'one record is not a mass update');
  assert.equal(quiet.moved.length, 1);
});
