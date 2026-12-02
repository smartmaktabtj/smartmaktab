'use strict';
// Offline grants are server-signed, account/school/position scoped, device-bound,
// and expire at the exact personal subscription timestamp (no grace period).
const crypto = require('node:crypto');
const FORMAT = 'smartmaktab-offline-grant-v1';
const REQUEST_FORMAT = 'smartmaktab-offline-pair-request-v2';
const DOMAIN = Buffer.from('SmartMaktab offline authorization v1\0', 'utf8');
const REQUEST_DOMAIN = Buffer.from('SmartMaktab offline pairing request v2\0', 'utf8');
const CONFIRMATION_DOMAIN = Buffer.from('SmartMaktab offline pairing confirmation v2\0', 'utf8');
const REQUEST_FIELDS = ['format','requestId','challengeNonce','deviceId','devicePublicKey','dataEncryptionPublicKey','createdAt','expiresAt','deviceLabel'];
const SIGNED_REQUEST_FIELDS = [...REQUEST_FIELDS,'confirmationCode'];
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POSITION = /^(school|office|raesat)-[a-z0-9-]{2,80}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const MAX_GRANT_BYTES = 16 * 1024;

function b64url(bytes) { return Buffer.from(bytes).toString('base64url'); }
function fromB64url(text, max = MAX_GRANT_BYTES) {
  if (typeof text !== 'string' || text.length < 1 || text.length > max * 2 || !/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('Invalid base64url');
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.toString('base64url') !== text || bytes.length > max) throw new Error('Invalid base64url');
  return bytes;
}
function keyId(publicKey) {
  const key = publicKey.type === 'private' ? crypto.createPublicKey(publicKey) : publicKey;
  if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') throw new Error('Expected Ed25519 public key');
  return crypto.createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
}
function deviceFingerprint(publicKeyDer) {
  const key = crypto.createPublicKey({ key: Buffer.from(publicKeyDer), type: 'spki', format: 'der' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected Ed25519 device key');
  return crypto.createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
}
function canonicalRequestFields(request, fields) {
  return Buffer.from(JSON.stringify(Object.fromEntries(fields.map(key => [key, request[key]]))), 'utf8');
}
function pairingConfirmationCode(request) {
  return crypto.createHash('sha256').update(CONFIRMATION_DOMAIN).update(canonicalRequestFields(request, REQUEST_FIELDS)).digest('hex').slice(0, 8).toUpperCase();
}
function pairingSigningBytes(request) {
  const digest = crypto.createHash('sha256').update(canonicalRequestFields(request, SIGNED_REQUEST_FIELDS)).digest();
  return Buffer.concat([REQUEST_DOMAIN, digest]);
}
function canonicalPayload(payload) {
  const keys = ['format','grantId','requestId','challengeNonce','userId','organizationId','membershipId','cabinetId','primaryPosition','deviceId','devicePublicKey','dataEncryptionPublicKey','issuedAt','expiresAt','subscriptionStatus'];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).sort().join(',') !== [...keys].sort().join(',')) throw new Error('Invalid grant fields');
  if (payload.format !== FORMAT || !ID.test(payload.grantId) || !ID.test(payload.requestId) || !ID.test(payload.userId) || !ID.test(payload.organizationId) || !ID.test(payload.membershipId) ||
      typeof payload.challengeNonce !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(payload.challengeNonce) || !POSITION.test(payload.cabinetId) || !POSITION.test(payload.primaryPosition) ||
      !DIGEST.test(payload.deviceId) || typeof payload.devicePublicKey !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.devicePublicKey) ||
      typeof payload.dataEncryptionPublicKey !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.dataEncryptionPublicKey) ||
      !['active','trial'].includes(payload.subscriptionStatus)) throw new Error('Invalid grant claims');
  const publicDer = Buffer.from(payload.devicePublicKey, 'base64');
  const encryptionDer = Buffer.from(payload.dataEncryptionPublicKey, 'base64');
  if (publicDer.toString('base64') !== payload.devicePublicKey || deviceFingerprint(publicDer) !== payload.deviceId) throw new Error('Device key mismatch');
  if (!encryptionDer.length || encryptionDer.toString('base64') !== payload.dataEncryptionPublicKey || crypto.createPublicKey({ key: encryptionDer, type: 'spki', format: 'der' }).asymmetricKeyDetails?.modulusLength < 3072) throw new Error('Invalid data encryption key');
  const issued = Date.parse(payload.issuedAt), expiry = Date.parse(payload.expiresAt);
  if (!Number.isFinite(issued) || !Number.isFinite(expiry) || new Date(issued).toISOString() !== payload.issuedAt || new Date(expiry).toISOString() !== payload.expiresAt || expiry <= issued) throw new Error('Invalid grant times');
  return Buffer.from(JSON.stringify(Object.fromEntries(keys.map(k => [k, payload[k]]))), 'utf8');
}
function signingBytes(payloadBytes) { return Buffer.concat([DOMAIN, crypto.createHash('sha256').update(payloadBytes).digest()]); }
function signGrant(payload, privateKeyPem) {
  const privateKey = crypto.createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Expected Ed25519 grant key');
  const bytes = canonicalPayload(payload);
  return Object.freeze({ format: FORMAT, keyId: keyId(privateKey), payload: b64url(bytes), signature: crypto.sign(null, signingBytes(bytes), privateKey).toString('base64') });
}
function verifyGrant(envelope, trustedPublicKey, { now = Date.now(), expectedDeviceId, expectedRequestId, expectedNonce, clockSkewMs = 300000 } = {}) {
  if (!trustedPublicKey) throw new Error('Offline grant trust is not configured');
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || Object.keys(envelope).sort().join(',') !== 'format,keyId,payload,signature' ||
      envelope.format !== FORMAT || typeof envelope.keyId !== 'string' || !DIGEST.test(envelope.keyId) || typeof envelope.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature)) throw new Error('Invalid grant envelope');
  const publicKey = crypto.createPublicKey(trustedPublicKey);
  if (publicKey.asymmetricKeyType !== 'ed25519' || keyId(publicKey) !== envelope.keyId) throw new Error('Untrusted grant key');
  const payloadBytes = fromB64url(envelope.payload);
  let payload;
  try { payload = JSON.parse(payloadBytes.toString('utf8')); } catch { throw new Error('Invalid grant payload'); }
  const canonical = canonicalPayload(payload);
  if (!crypto.timingSafeEqual(canonical, payloadBytes)) throw new Error('Non-canonical grant payload');
  const signature = Buffer.from(envelope.signature, 'base64');
  if (signature.length !== 64 || signature.toString('base64') !== envelope.signature || !crypto.verify(null, signingBytes(payloadBytes), publicKey, signature)) throw new Error('Invalid grant signature');
  if (expectedDeviceId && payload.deviceId !== expectedDeviceId) throw new Error('Grant belongs to another PC');
  if (expectedRequestId && payload.requestId !== expectedRequestId) throw new Error('Grant does not match the pairing request');
  if (expectedNonce && payload.challengeNonce !== expectedNonce) throw new Error('Grant challenge mismatch');
  const issued = Date.parse(payload.issuedAt), expiry = Date.parse(payload.expiresAt);
  if (!Number.isFinite(now) || now < issued - clockSkewMs) throw new Error('Clock is before grant issuance');
  if (now >= expiry) throw new Error('Personal subscription expired; connect online to check payment');
  if (payload.expiresAt !== new Date(expiry).toISOString()) throw new Error('Invalid exact expiry');
  return Object.freeze(payload);
}

function createPairingRequest({ now = Date.now(), ttlMs = 10 * 60 * 1000, label = 'SmartMaktab Windows', devicePrivateKey = null, dataEncryptionPrivateKey = null } = {}) {
  if (!Number.isFinite(now) || ttlMs < 60000 || ttlMs > 15 * 60 * 1000) throw new Error('Invalid pairing lifetime');
  const devicePrivate = devicePrivateKey ? crypto.createPrivateKey(devicePrivateKey) : crypto.generateKeyPairSync('ed25519').privateKey;
  const encryptionPrivate = dataEncryptionPrivateKey ? crypto.createPrivateKey(dataEncryptionPrivateKey) : crypto.generateKeyPairSync('rsa', { modulusLength: 3072, publicExponent: 0x10001 }).privateKey;
  if (devicePrivate.asymmetricKeyType !== 'ed25519' || encryptionPrivate.asymmetricKeyType !== 'rsa' || encryptionPrivate.asymmetricKeyDetails?.modulusLength < 3072) throw new Error('Invalid PC identity key');
  const signingPublic = crypto.createPublicKey(devicePrivate);
  const encryptionPublic = crypto.createPublicKey(encryptionPrivate);
  const publicDer = signingPublic.export({ type: 'spki', format: 'der' });
  const request = {
    format: REQUEST_FORMAT, requestId: crypto.randomUUID(),
    challengeNonce: b64url(crypto.randomBytes(32)), deviceId: deviceFingerprint(publicDer),
    devicePublicKey: publicDer.toString('base64'),
    dataEncryptionPublicKey: encryptionPublic.export({ type: 'spki', format: 'der' }).toString('base64'),
    createdAt: new Date(now).toISOString(), expiresAt: new Date(now + ttlMs).toISOString(),
    deviceLabel: String(label).replace(/[\u0000-\u001f]/g, '').slice(0, 80),
  };
  request.confirmationCode = pairingConfirmationCode(request);
  request.deviceSignature = crypto.sign(null, pairingSigningBytes(request), devicePrivate).toString('base64');
  return { request: Object.freeze(request), devicePrivateKey: devicePrivate.export({ type: 'pkcs8', format: 'pem' }), dataEncryptionPrivateKey: encryptionPrivate.export({ type: 'pkcs8', format: 'pem' }) };
}

function validatePairingRequest(request, { now = Date.now(), clockSkewMs = 30000 } = {}) {
  const expectedKeys = [...SIGNED_REQUEST_FIELDS, 'deviceSignature'].sort().join(',');
  if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).sort().join(',') !== expectedKeys ||
      request.format !== REQUEST_FORMAT || !ID.test(request.requestId) || !DIGEST.test(request.deviceId) ||
      typeof request.challengeNonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(request.challengeNonce) || typeof request.deviceLabel !== 'string' || request.deviceLabel.length > 80 ||
      typeof request.confirmationCode !== 'string' || !/^[A-F0-9]{8}$/.test(request.confirmationCode) || typeof request.deviceSignature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(request.deviceSignature)) throw new Error('Invalid pairing request');
  const publicDer = Buffer.from(request.devicePublicKey || '', 'base64');
  const encryptionDer = Buffer.from(request.dataEncryptionPublicKey || '', 'base64');
  if (!publicDer.length || publicDer.length > 512 || publicDer.toString('base64') !== request.devicePublicKey || deviceFingerprint(publicDer) !== request.deviceId ||
      !encryptionDer.length || encryptionDer.length > 1024 || encryptionDer.toString('base64') !== request.dataEncryptionPublicKey) throw new Error('Invalid pairing public keys');
  const created = Date.parse(request.createdAt), expiry = Date.parse(request.expiresAt);
  if (!Number.isFinite(created) || !Number.isFinite(expiry) || new Date(created).toISOString() !== request.createdAt || new Date(expiry).toISOString() !== request.expiresAt ||
      expiry <= created || expiry - created > 15 * 60 * 1000 || now < created - clockSkewMs || now >= expiry) throw new Error('Pairing request expired or invalid');
  if (pairingConfirmationCode(request) !== request.confirmationCode) throw new Error('Pairing confirmation code mismatch');
  const signingKey = crypto.createPublicKey({ key: publicDer, type: 'spki', format: 'der' });
  const signature = Buffer.from(request.deviceSignature, 'base64');
  if (signature.length !== 64 || signature.toString('base64') !== request.deviceSignature || !crypto.verify(null, pairingSigningBytes(request), signingKey, signature)) throw new Error('Invalid pairing request signature');
  const rsa = crypto.createPublicKey({ key: encryptionDer, type: 'spki', format: 'der' });
  if (rsa.asymmetricKeyType !== 'rsa' || rsa.asymmetricKeyDetails?.modulusLength < 3072) throw new Error('Weak data encryption key');
  return Object.freeze({ ...request });
}
function validateLocalTime(now, lastSeen, expiresAt, toleranceMs = 0) {
  if (!Number.isFinite(now) || !Number.isFinite(lastSeen) || now < lastSeen - toleranceMs) throw new Error('Device clock moved backwards; connect online to recheck the subscription');
  if (!Number.isFinite(expiresAt) || now >= expiresAt) throw new Error('Personal subscription expired; connect online to check payment');
  return Math.max(lastSeen, now);
}

module.exports = { FORMAT, MAX_GRANT_BYTES, createPairingRequest, validatePairingRequest, signGrant, verifyGrant, deviceFingerprint, pairingConfirmationCode, validateLocalTime };
