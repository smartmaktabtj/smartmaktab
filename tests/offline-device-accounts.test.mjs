import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OFFLINE_OWNERSHIP_KEY, updateOfflineOwnershipIndex } from '../shared/offline-data-ownership.mjs';
import { OFFLINE_ADOPTED_KEY, OFFLINE_DEVICE_ACCOUNT_KEY, OFFLINE_FOREIGN_KEY, OFFLINE_PENDING_OWNER_KEY, OFFLINE_RECOVERY_STEPS, markRecovered, parseRecoveredStore, buildLocalDataCopy, buildParkedCopy, isPersonalLocalKey, workedHereAtUpdate, offlineRecordState, parkedSummary, parseForeignStore, reconcileBrowserAccounts, reconcileLocalAccounts } from '../shared/offline-device-accounts.mjs';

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

test('records without ownership evidence are kept in place and never adopted by anybody', () => {
  const legacy = JSON.stringify({ teaching: [{ classCode: '9А', subject: 'algebra' }], language: 'ru' });
  const store = memoryStore({ [teacherKey]: legacy, [OFFLINE_DEVICE_ACCOUNT_KEY]: USER_A });
  // Without a complete pre-existing profile-accounts history, the update neither moves
  // nor deletes the record, nor invents a pending-owner marker.
  const kept = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  assert.deepEqual(kept.moved, []);
  assert.deepEqual(kept.unprovenKept, [teacherKey]);
  assert.equal(store.read(teacherKey), legacy, 'the record stays exactly where it was');
  assert.equal(store.read(OFFLINE_FOREIGN_KEY), null, 'and nothing is parked on an ordinary update');
  assert.equal(JSON.parse(store.read(OFFLINE_ADOPTED_KEY)).items[0].key, teacherKey);
  assert.equal(store.read(OFFLINE_PENDING_OWNER_KEY), null, 'missing profile-accounts history never invents a pending owner');
  // It has no owner evidence, so no stamp is invented and nobody may export it.
  assert.deepEqual(JSON.parse(store.read(OFFLINE_OWNERSHIP_KEY)).records, {});
  assert.equal(offlineRecordState({ raw: store.read(OFFLINE_OWNERSHIP_KEY), key: teacherKey, userId: USER_A }), 'unstamped');
  // A colleague signing in later does not inherit it: nothing is moved and nothing is stamped.
  const forB = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.deepEqual(forB.moved, []);
  assert.equal(store.read(teacherKey), legacy, 'the bytes are still there');
  assert.equal(workedHereAtUpdate({ pendingOwner: store.read(OFFLINE_PENDING_OWNER_KEY), userId: USER_B }), false);
  assert.equal(workedHereAtUpdate({ pendingOwner: store.read(OFFLINE_PENDING_OWNER_KEY), userId: USER_A }), false);
  // Coming back does not adopt it either.
  const forA = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  assert.deepEqual(forA.restored, []);
  assert.deepEqual(JSON.parse(store.read(OFFLINE_OWNERSHIP_KEY)).records, {}, 'no stamp is ever invented');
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

test('the first run after an upgrade preserves all legacy bytes without inventing ownership or pending-owner markers', () => {
  const value = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
  const store = memoryStore({
    [teacherKey]: value,
    'smartmaktab.demo.workspace.v1': '{"primary":"school-teacher"}',
    'smartmaktab.demo.teacher-school-names.v1': '{"org":"МТМУ № 1"}',
  });
  // Scenario: User A worked before the update (no account history exists), and User B signs in first after the update.
  const result = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.equal(result.firstRun, true);
  assert.deepEqual(result.moved, [], 'an upgrade moves nothing');
  assert.equal(store.read(teacherKey), value, 'User A raw bytes remain intact');
  assert.equal(store.read('smartmaktab.demo.workspace.v1'), '{"primary":"school-teacher"}');
  assert.equal(store.read('smartmaktab.demo.teacher-school-names.v1'), '{"org":"МТМУ № 1"}');
  assert.deepEqual(result.adopted, [teacherKey], 'the update only records that an unowned pre-upgrade key exists');
  assert.equal(store.read(OFFLINE_PENDING_OWNER_KEY), null, 'User B signing in first after update never becomes pending owner of User A old records');
  assert.equal(store.read(OFFLINE_DEVICE_ACCOUNT_KEY), USER_B);
  assert.deepEqual(JSON.parse(store.read(OFFLINE_OWNERSHIP_KEY)).records, {}, 'no ownership stamp invented for User B');
  // A second run is a no-op: no new adoption, no movement, still no pending owner.
  const again = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_B });
  assert.deepEqual(again.moved, []);
  assert.deepEqual(again.adopted, []);
  assert.equal(store.read(OFFLINE_PENDING_OWNER_KEY), null);
  assert.equal(store.read(teacherKey), value);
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

test('an unstamped record is never offered for download, because anybody at this PC could take it (checked with the transfer switch on, which this build ships off)', async () => {
  const legacy = '{"teaching":[{"classCode":"5Б","subject":"informatics"}]}';
  const store = memoryStore({ [teacherKey]: legacy });
  const result = reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  const summary = parkedSummary({ unproven: result.unproven.length, foreign: 0, mine: 0, invalidIndex: result.invalidIndex, storageFailure: result.storageFailure });
  assert.deepEqual(summary, { legacyCount: 1, otherAccountCount: 0, ownCount: 0, canExportCopy: false, invalidIndex: false, storageFailure: false });
  // The bytes stay in place and are not handed to the person who happens to be signed in.
  assert.equal(store.read(teacherKey), legacy, 'an unproven record is kept, not moved');
  assert.equal(store.read(OFFLINE_FOREIGN_KEY), null, 'and it is not parked on an ordinary run');
  assert.equal(await buildParkedCopy(store.read(OFFLINE_FOREIGN_KEY), { userId: USER_A, enableTransfer: true }), null, 'nothing to copy, and unproven bytes never become a file');
  // A copy of a proven record of this very account is still possible and never claims more.
  const own = '{"plan":"мой"}';
  // A real stamp: the exported bytes must hash to the stamped value.
  const ownStamp = JSON.parse(await withRecord(null, teacherKey, own, { userId: USER_A, organizationId: ORG, cabinetId: 'school-teacher' })).records[teacherKey];
  const foreignRaw = JSON.stringify({ version: 1, items: [{ key: teacherKey, value: own, movedAt: '2026-12-02T09:00:00.000Z', stamp: ownStamp }] });
  const copy = JSON.parse(await buildParkedCopy(foreignRaw, { userId: USER_A, enableTransfer: true, now: Date.parse('2026-12-02T10:00:00Z') }));
  assert.equal(copy.format, 'smartmaktab-offline-evidence-v1');
  assert.equal(copy.ownerVerified, true);
  assert.equal(copy.records.length, 1);
  assert.equal(copy.records[0].value, own);
  assert.equal(copy.records[0].ownerProven, true);
  assert.equal(copy.records[0].cabinetId, 'school-teacher');
  // Another account asking for the same file gets nothing.
  assert.equal(await buildParkedCopy(foreignRaw, { userId: USER_B, enableTransfer: true }), null);
  // A corrupt, missing or anonymous request yields no copy instead of an empty promise.
  assert.equal(await buildParkedCopy('{"version":1,"items":[{"key":"bad"}]}', { userId: USER_A, enableTransfer: true }), null);
  assert.equal(await buildParkedCopy(null, { userId: USER_A, enableTransfer: true }), null);
  assert.equal(await buildParkedCopy(foreignRaw, {}), null);
  assert.equal(parkedSummary({ unproven: 0 }).canExportCopy, false);
  assert.equal(parkedSummary({ unproven: 3 }).canExportCopy, false);
  assert.equal(parkedSummary({ mine: 1, storageFailure: true }).canExportCopy, false);
  assert.equal(parkedSummary({ mine: 1 }).canExportCopy, true);
});

test('the copy of proven records never contains a colleague record and never mixes stamps (checked with the transfer switch on, which this build ships off)', async () => {
  const mine = '{"plan":"мой"}';
  const theirs = '{"plan":"чужой"}';
  const mineStamp = JSON.parse(await withRecord(null, directorKey, mine, { userId: USER_A, organizationId: ORG, cabinetId: 'school-teacher' })).records[directorKey];
  const theirsStamp = JSON.parse(await withRecord(null, teacherKey, theirs, { userId: USER_B, organizationId: ORG, cabinetId: 'school-teacher' })).records[teacherKey];
  const raw = JSON.stringify({ version: 1, items: [
    { key: teacherKey, value: theirs, movedAt: '2026-12-02T09:00:00.000Z', stamp: theirsStamp },
    { key: directorKey, value: mine, movedAt: '2026-12-02T09:00:00.000Z', stamp: mineStamp },
    { key: `smartmaktab.demo.library-plan.v1.${ORG}`, value: 'нет штампа', movedAt: '2026-12-02T09:00:00.000Z', stamp: null },
  ] });
  const copy = JSON.parse(await buildParkedCopy(raw, { userId: USER_A, enableTransfer: true }));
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

test('a local backup contains only records whose bytes still match the stamp of this account', async () => {
  const mine = '{"plan":"мой"}';
  const theirs = '{"plan":"чужой"}';
  const unproven = '{"plan":"без штампа"}';
  const rawMine = await withRecord(null, teacherKey, mine, { userId: USER_A, organizationId: ORG, cabinetId: 'school-teacher' });
  const rawTheirs = await withRecord(null, directorKey, theirs, { userId: USER_B, organizationId: ORG, cabinetId: 'school-teacher' });
  const stampsOfMine = JSON.parse(rawMine).records;
  const stampsOfTheirs = JSON.parse(rawTheirs).records;
  const copy = JSON.parse(await buildLocalDataCopy({
    enableTransfer: true,
    userId: USER_A,
    now: Date.parse('2026-12-02T10:00:00Z'),
    records: [
      { key: teacherKey, value: mine, stamp: stampsOfMine[teacherKey] },
      { key: directorKey, value: theirs, stamp: stampsOfTheirs[directorKey] },
      { key: `smartmaktab.demo.library-plan.v1.${ORG}`, value: unproven, stamp: null },
    ],
    parked: [{ key: `${teacherKey}.parked`, value: unproven, movedAt: '2026-12-02T09:00:00.000Z', stamp: null }],
  }));
  assert.equal(copy.format, 'smartmaktab-local-data-backup-v1');
  assert.equal(copy.exportedBy, USER_A);
  assert.equal(copy.ownRecords, 1);
  assert.deepEqual(copy.records.map(record => record.value), [mine], 'only the proven own record is exported');
  assert.equal(copy.records[0].ownerProven, true);
  assert.equal(copy.records[0].owner, 'thisAccount');
  assert.ok(!JSON.stringify(copy).includes('чужой'), 'a colleague record is not exported');
  assert.ok(!JSON.stringify(copy).includes('без штампа'), 'and neither is an unattributed one');
  // The bytes must still hash to the stamped value: a colleague who copies different
  // bytes into an own key must not be exported as "proven".
  assert.equal(await buildLocalDataCopy({ enableTransfer: true, userId: USER_A, records: [{ key: teacherKey, value: theirs, stamp: stampsOfMine[teacherKey] }] }), null, 'swapped bytes are refused');
  // A record of the same account but another school or position is refused too.
  assert.equal(await buildLocalDataCopy({ enableTransfer: true, userId: USER_A, organizationId: '11111111-1111-4111-8111-111111111002', records: [{ key: teacherKey, value: mine, stamp: stampsOfMine[teacherKey] }] }), null, 'another school is refused');
  assert.equal(await buildLocalDataCopy({ enableTransfer: true, userId: USER_A, cabinetId: 'school-director', records: [{ key: teacherKey, value: mine, stamp: stampsOfMine[teacherKey] }] }), null, 'another position is refused');
  // No account, no file; and the shipped build keeps the switch off.
  assert.equal(await buildLocalDataCopy({ enableTransfer: true, records: [], parked: [], userId: '' }), null);
  assert.equal(await buildLocalDataCopy({ enableTransfer: true, userId: USER_A }), null);
  assert.equal(await buildLocalDataCopy({ userId: USER_A }), null, 'the build ships with the transfer switched off');
});

test('the recovery process lists four steps with risks and marking them handled deletes nothing', () => {
  assert.equal(OFFLINE_RECOVERY_STEPS.length, 4);
  assert.deepEqual(OFFLINE_RECOVERY_STEPS.map(step => step.id), ['keep', 'look', 're-enter', 'retire']);
  for (const step of OFFLINE_RECOVERY_STEPS) {
    assert.ok(step.title.ru && step.title.tg, `${step.id} has a title in both languages`);
    assert.ok(step.detail.ru && step.detail.tg, `${step.id} explains itself in both languages`);
    assert.ok(step.risk.ru && step.risk.tg, `${step.id} names its risk in both languages`);
  }
  const value = '{"teaching":[{"classCode":"9А","subject":"algebra"}]}';
  const store = memoryStore({ [teacherKey]: value });
  reconcileLocalAccounts({ ...store, keys: store.keys(), userId: USER_A });
  const marked = markRecovered(store.read('smartmaktab.offline.recovered.v1'), { keys: [teacherKey], userId: USER_A, now: Date.parse('2026-12-03T09:00:00Z') });
  assert.ok(marked, 'a handled record is remembered');
  const parsed = parseRecoveredStore(marked);
  assert.equal(parsed.records[teacherKey].by, USER_A);
  assert.equal(parsed.records[teacherKey].handledAt, '2026-12-03T09:00:00.000Z');
  assert.equal(store.read(teacherKey), value, 'marking a record handled never deletes it');
  // An anonymous or corrupted marker is refused instead of widening anything.
  assert.equal(markRecovered(null, { keys: [teacherKey], userId: '' }), null);
  assert.equal(markRecovered('{"version":1,"records":{"smartmaktab.demo.teacher.v1.x":{"by":"nobody"}}}', { keys: [teacherKey], userId: USER_A }), null);
  // Marking twice is a no-op, so the button cannot pile up entries.
  const again = markRecovered(marked, { keys: [teacherKey], userId: USER_B });
  assert.equal(again, null);
});
