import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OFFLINE_OWNERSHIP_KEY, updateOfflineOwnershipIndex } from '../shared/offline-data-ownership.mjs';
import { OFFLINE_DEVICE_ACCOUNT_KEY, OFFLINE_FOREIGN_KEY, isPersonalLocalKey, offlineRecordState, parseForeignStore, reconcileBrowserAccounts, reconcileLocalAccounts } from '../shared/offline-device-accounts.mjs';

const ORG = '11111111-1111-4111-8111-111111111001';
const USER_A = '33333333-3333-4333-8333-33333333300a';
const USER_B = '33333333-3333-4333-8333-33333333300b';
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

test('the first run on a device does not move anything, and device labels are never treated as personal work', () => {
  const store = memoryStore({ [teacherKey]: '{"teaching":[]}', 'smartmaktab.demo.workspace.v1': '{"primary":"school-teacher"}', 'smartmaktab.demo.teacher-school-names.v1': '{"demo-a":"МТМУ № 1"}' });
  const result = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  assert.equal(result.previousUserId, '');
  assert.deepEqual(result.moved, []);
  assert.equal(store.read(teacherKey), '{"teaching":[]}');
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
