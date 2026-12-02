import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createPairingRequest, deviceFingerprint, pairingConfirmationCode, signGrant, validateLocalTime, validatePairingRequest, verifyGrant } from '../native/windows/offline-authorization.cjs';

const signKeys = () => generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const grantPayload = (request, userId, orgId, now, expiresAt) => ({
  format: 'smartmaktab-offline-grant-v1', grantId: '70000000-0000-4000-8000-000000000001', requestId: request.requestId,
  challengeNonce: request.challengeNonce, userId, organizationId: orgId, membershipId: '90000000-0000-4000-8000-000000000001',
  cabinetId: 'school-teacher', primaryPosition: 'school-teacher', deviceId: request.deviceId, devicePublicKey: request.devicePublicKey,
  dataEncryptionPublicKey: request.dataEncryptionPublicKey, issuedAt: new Date(now).toISOString(), expiresAt, subscriptionStatus: 'active',
});

test('pairing request pins a generated PC identity, strong encryption key and human confirmation code', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const { request } = createPairingRequest({ now });
  assert.equal(request.deviceId, deviceFingerprint(Buffer.from(request.devicePublicKey, 'base64')));
  assert.equal(validatePairingRequest(request, { now }).requestId, request.requestId);
  assert.throws(() => validatePairingRequest({ ...request, confirmationCode: '00000000' }, { now }), /confirmation code/);
  const substituted={...request,dataEncryptionPublicKey:generateKeyPairSync('rsa',{modulusLength:3072,publicExponent:0x10001}).publicKey.export({type:'spki',format:'der'}).toString('base64')};
  substituted.confirmationCode=pairingConfirmationCode(substituted);
  assert.throws(() => validatePairingRequest(substituted, { now }), /signature/);
  assert.throws(() => validatePairingRequest(request, { now: Date.parse(request.expiresAt) }), /expired/);
});

test('only a trusted signature for the same PC, pairing nonce, role and exact personal expiry is accepted', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const { request } = createPairingRequest({ now });
  const signer = signKeys(), wrong = signKeys();
  const payload = grantPayload(request, '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', now, '2026-12-15T08:00:00.000Z');
  const envelope = signGrant(payload, signer.privateKey);
  assert.equal(verifyGrant(envelope, signer.publicKey, { now, expectedDeviceId: request.deviceId, expectedRequestId: request.requestId, expectedNonce: request.challengeNonce }).expiresAt, payload.expiresAt);
  assert.throws(() => verifyGrant(envelope, wrong.publicKey, { now }), /Untrusted/);
  assert.throws(() => verifyGrant(envelope, signer.publicKey, { now, expectedDeviceId: 'f'.repeat(64) }), /another PC/);
  assert.throws(() => verifyGrant(envelope, signer.publicKey, { now, expectedNonce: 'replayed' }), /challenge mismatch/);
  const altered = { ...envelope, payload: Buffer.from(JSON.stringify({ ...payload, expiresAt: '2027-01-01T00:00:00.000Z' })).toString('base64url') };
  assert.throws(() => verifyGrant(altered, signer.publicKey, { now }), /Invalid package signature|Invalid grant signature/);
  assert.throws(() => verifyGrant(envelope, signer.publicKey, { now: Date.parse(payload.expiresAt) }), /expired/);
  assert.throws(() => verifyGrant(signGrant({ ...payload, subscriptionStatus: 'suspended' }, signer.privateKey), signer.publicKey, { now }), /Invalid grant claims/);
});

test('offline time is strict at expiry and fails closed on detected clock rollback', () => {
  const expiry = Date.parse('2026-12-15T08:00:00.000Z');
  assert.equal(validateLocalTime(expiry - 1, expiry - 100, expiry), expiry - 1);
  assert.throws(() => validateLocalTime(expiry, expiry - 100, expiry), /expired/);
  assert.throws(() => validateLocalTime(expiry - 1000, expiry, expiry), /backwards/);
});
