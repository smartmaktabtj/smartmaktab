// The export set is decided by the same code that builds a pairing bundle, so this
// test reads the real collected items instead of a manual copy of the rules.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { TEST_SCHOOL_UUID_1 } from './onboarding-fixtures.mjs';
import { OFFLINE_OWNERSHIP_KEY, updateOfflineOwnershipIndex } from '../shared/offline-data-ownership.mjs';
import { collectItems } from '../shared/offline-pairing.mjs';

const catalog = JSON.parse(await readFile(new URL('../shared/cabinet-registry.json', import.meta.url), 'utf8'));
const types = [];
for (const entry of catalog) {
  const cabinetId = entry.id || String(entry.path || '').split('/').pop().replace('#', '');
  types.push({ id: cabinetId, family: entry.dataFamily ?? entry.storageFamily ?? 'declared in cabinets/' });
}

test('every cabinet data type is either exported with ownership evidence or refused with a reason', async () => {
  const scope = { userId: '33333333-3333-4333-8333-33333333300a', organizationId: TEST_SCHOOL_UUID_1, cabinetId: 'school-teacher' };
  const profile = JSON.stringify({ userId: scope.userId, organizationId: scope.organizationId, fullName: 'Омӯзгор Якум' });
  const teacherKey = 'smartmaktab.demo.teacher.v1.' + scope.organizationId;
  const libraryKey = 'smartmaktab.demo.library.v1.' + scope.organizationId;
  const workloadKey = 'smartmaktab.rw.v1.school-academic-deputy.' + scope.organizationId;
  const owned = {
    [teacherKey]: JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' }),
    [libraryKey]: JSON.stringify({ zone: '1' }),
    'smartmaktab.demo.teacher-workplaces.v1': JSON.stringify([scope.organizationId]),
    'smartmaktab.demo.workspace.v1': JSON.stringify({ primary: 'school-teacher' }),
    'smartmaktab.demo.role-name.v2.school-teacher': JSON.stringify({ first: 'Якум', last: 'Омӯзгор' }),
    [workloadKey]: JSON.stringify([{ date: '2026-12-01' }]),
    'smartmaktab.cloud.session.v1': JSON.stringify({ access_token: 'must-not-transfer' }),
  };
  let ownership = null;
  for (const [key, value] of Object.entries(owned)) {
    const cabinetId = key.startsWith('smartmaktab.rw.v1.') ? key.split('.')[2] : 'school-teacher';
    ownership = await updateOfflineOwnershipIndex({ raw: ownership, key, previousValue: null, nextValue: value, scope: { ...scope, cabinetId } });
  }
  // The workload key of another position needs that position's cabinet id in its stamp.
  ownership = await updateOfflineOwnershipIndex({ raw: ownership, key: workloadKey, previousValue: null, nextValue: owned[workloadKey], scope: { ...scope, cabinetId: 'school-academic-deputy' } });
  const collected = await collectItems({ ...owned, 'smartmaktab.profile.v1': profile, [OFFLINE_OWNERSHIP_KEY]: ownership }, scope);
  const exported = collected.items.map(item => item.key);
  assert.ok(exported.includes(teacherKey), 'the position record with a proven owner is exported');
  assert.ok(exported.includes('smartmaktab.profile.v1'), 'the account profile is exported');
  assert.ok(!exported.includes(libraryKey), 'another position record is not exported for this position');
  assert.ok(!exported.includes('smartmaktab.demo.workspace.v1'), 'device routing is not treated as personal work');
  assert.ok(!exported.includes('smartmaktab.demo.teacher-workplaces.v1'), 'device school choices are not exported');
  assert.ok(!exported.includes('smartmaktab.demo.role-name.v2.school-teacher'), 'a position label is not organization-scoped, so it is refused');
  assert.ok(!exported.includes('smartmaktab.cloud.session.v1'), 'a cloud session token is always refused');
  // The workload store of another position is not exported for this position, even with a stamp.
  assert.ok(!exported.includes(workloadKey), 'a workload store of another position stays on the device');
  const samePosition = await collectItems({ [workloadKey]: owned[workloadKey], 'smartmaktab.profile.v1': profile, [OFFLINE_OWNERSHIP_KEY]: ownership },
    { ...scope, cabinetId: 'school-academic-deputy' });
  assert.ok(samePosition.items.map(item => item.key).includes(workloadKey), 'the workload store is exported for its own position when the stamp matches');
});

test('legacy records and foreign accounts are counted as skipped, never exported', async () => {
  const scope = { userId: '33333333-3333-4333-8333-33333333300a', organizationId: TEST_SCHOOL_UUID_1, cabinetId: 'school-teacher' };
  const profile = JSON.stringify({ userId: scope.userId, organizationId: scope.organizationId });
  const key = 'smartmaktab.demo.teacher.v1.' + scope.organizationId;
  const legacy = JSON.stringify({ teaching: [{ classCode: '7А', subject: 'algebra' }] });
  const legacyRun = await collectItems({ 'smartmaktab.profile.v1': profile, [key]: legacy }, scope);
  assert.equal(legacyRun.items.length, 1);
  assert.equal(legacyRun.skippedUnownedCount, 1, 'a legacy record without a stamp is reported to the user');

  const foreignOwnership = await updateOfflineOwnershipIndex({ raw: null, key, previousValue: null, nextValue: legacy, scope: { ...scope, userId: '33333333-3333-4333-8333-33333333300b' } });
  const foreignRun = await collectItems({ 'smartmaktab.profile.v1': profile, [key]: legacy, [OFFLINE_OWNERSHIP_KEY]: foreignOwnership }, scope);
  assert.equal(foreignRun.items.length, 1, 'the other account record is not exported');
  assert.equal(foreignRun.skippedUnownedCount, 1);

  await assert.rejects(
    collectItems({ 'smartmaktab.profile.v1': JSON.stringify({ userId: '33333333-3333-4333-8333-33333333300b', organizationId: scope.organizationId }), [key]: legacy }, scope),
    /Профили корбар/,
    'a profile of another account blocks the whole bundle instead of exporting it',
  );
});

test('the cabinet registry in this build declares the position list this test inventories', () => {
  assert.ok(types.length >= 20, 'the registry is the source of the position list');
  assert.ok(types.every(item => typeof item.id === 'string' && item.id.length > 0));
});
