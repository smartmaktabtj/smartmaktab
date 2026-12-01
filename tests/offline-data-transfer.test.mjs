import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createPairingRequest } from '../native/windows/offline-authorization.cjs';
import { makeDataBundle, encryptDataBundle, decryptDataBundle, planMerge, resolveConflicts } from '../native/windows/offline-data-transfer.cjs';
const ids = { userId: '10000000-0000-4000-8000-000000000001', organizationId: '20000000-0000-4000-8000-000000000001', grantId: '70000000-0000-4000-8000-000000000001' };

test('USB data bundle is encrypted to this PC and excludes cloud credentials and other schools/roles', () => {
  const now = Date.parse('2026-12-01T12:00:00Z'), pair = createPairingRequest({ now });
  const scope = { ...ids, cabinetId: 'school-teacher', deviceId: pair.request.deviceId };
  const source = {
    'smartmaktab.profile.v1': JSON.stringify({ fullName: 'Teacher' }),
    [`smartmaktab.demo.teacher.v1.${ids.organizationId}`]: JSON.stringify({ classes: ['5A'] }),
    [`smartmaktab.demo.director.v1.${ids.organizationId}`]: JSON.stringify({ private: true }),
    'smartmaktab.demo.role-setup.v3.school-teacher': JSON.stringify({ school: ids.organizationId, fields: { class: '5A' } }),
    'smartmaktab.demo.saved-setup.v3.school-teacher': JSON.stringify({ school: '30000000-0000-4000-8000-000000000001', fields: { class: '8B' } }),
    'smartmaktab.cloud.session.v1': JSON.stringify({ access_token: 'MUST NOT EXPORT' }),
    [`smartmaktab.license.v1.${ids.organizationId}`]: JSON.stringify({ expires_at: 'MUST NOT EXPORT' }),
    'smartmaktab.demo.teacher-workplaces.v1': JSON.stringify(['other school']),
    'smartmaktab.demo.workspace.v1': JSON.stringify({ primary: 'school-teacher' }),
  };
  const bundle = makeDataBundle(source, scope, new Date(now).toISOString());
  assert.deepEqual(bundle.items.map(x => x.key), ['smartmaktab.demo.role-setup.v3.school-teacher', 'smartmaktab.demo.teacher.v1.' + ids.organizationId, 'smartmaktab.profile.v1']);
  const encrypted = encryptDataBundle(bundle, pair.request, { now });
  assert.doesNotMatch(JSON.stringify(encrypted), /MUST NOT EXPORT|\"fullName\":\"Teacher\"|\"classes\":\[\"5A\"\]/);
  const grant = { ...scope, requestId: pair.request.requestId, devicePublicKey: pair.request.devicePublicKey,
    dataEncryptionPublicKey: pair.request.dataEncryptionPublicKey, issuedAt: new Date(now).toISOString() };
  const restored = decryptDataBundle(encrypted, pair.request, grant, pair.dataEncryptionPrivateKey, { now });
  assert.deepEqual(restored.items, bundle.items);
  assert.throws(() => decryptDataBundle(encrypted, pair.request, { ...grant, organizationId: '30000000-0000-4000-8000-000000000001' }, pair.dataEncryptionPrivateKey, { now }), /another account/);
  const wrong = generateKeyPairSync('rsa', { modulusLength: 3072, publicExponent: 0x10001 });
  assert.throws(() => decryptDataBundle(encrypted, pair.request, grant, wrong.privateKey.export({ type: 'pkcs8', format: 'pem' }), { now }));
});

test('merge records both conflicting values and requires an explicit per-item choice', () => {
  const now = Date.parse('2026-12-01T12:00:00Z'), pair = createPairingRequest({ now });
  const scope = { ...ids, cabinetId: 'school-teacher', deviceId: pair.request.deviceId };
  const bundle = makeDataBundle({ [`smartmaktab.demo.teacher.v1.${ids.organizationId}`]: JSON.stringify({ onPhone: true }) }, scope, new Date(now).toISOString());
  const key = bundle.items[0].key;
  const plan = planMerge(new Map([[key, JSON.stringify({ onPC: true })]]), bundle);
  assert.equal(plan.updates.length, 0);
  assert.equal(plan.conflicts.length, 1);
  assert.throws(() => resolveConflicts(plan, {}), /Choose which version/);
  const result = resolveConflicts(plan, { [key]: 'incoming' });
  assert.equal(result.updates[0].value, bundle.items[0].value);
  assert.equal(result.conflictArchive[0].local, JSON.stringify({ onPC: true }));
  assert.equal(result.conflictArchive[0].incoming, bundle.items[0].value);
  assert.equal(result.conflictArchive[0].choice, 'incoming');
});
