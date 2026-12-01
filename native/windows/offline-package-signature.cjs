'use strict';
// Detached Ed25519 signature for the *entire* web archive. This module only
// authenticates bytes; it does not parse, extract, install, or authorize a user.
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');

const FORMAT = 'smartmaktab-web-signature-v1';
const DOMAIN = Buffer.from('SmartMaktab offline web package signature v1\0', 'utf8');
const MAX_PACKAGE_BYTES = 150 * 1024 * 1024;
const MAX_SIGNATURE_BYTES = 4096;

function keyId(key) {
  const publicKey = key.type === 'private' ? crypto.createPublicKey(key) : key;
  if (publicKey.type !== 'public' || publicKey.asymmetricKeyType !== 'ed25519') throw new Error('Expected Ed25519 public key');
  return crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
}

async function packageDigest(file) {
  const stat = await fsp.stat(file);
  if (!stat.isFile() || stat.size < 1 || stat.size > MAX_PACKAGE_BYTES) throw new Error('Invalid package size');
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(file)) {
    bytes += chunk.length;
    if (bytes > MAX_PACKAGE_BYTES || bytes > stat.size) throw new Error('Package changed or size limit exceeded');
    hash.update(chunk);
  }
  if (bytes !== stat.size) throw new Error('Package changed during hashing');
  return hash.digest();
}

function signatureInput(digest) { return Buffer.concat([DOMAIN, digest]); }

async function signPackage(file, privateKeyPem) {
  const key = crypto.createPrivateKey(privateKeyPem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected Ed25519 private key');
  const digest = await packageDigest(file);
  return {
    format: FORMAT,
    keyId: keyId(key),
    sha256: digest.toString('hex'),
    signature: crypto.sign(null, signatureInput(digest), key).toString('base64'),
  };
}

function verifyDigest(digest, signatureBytes, trustedPublicKeyPem) {
  const input = Buffer.isBuffer(signatureBytes) ? signatureBytes : Buffer.from(signatureBytes);
  if (input.length < 1 || input.length > MAX_SIGNATURE_BYTES) throw new Error('Invalid signature size');
  let envelope;
  try { envelope = JSON.parse(input.toString('utf8')); } catch { throw new Error('Invalid signature JSON'); }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) ||
      Object.keys(envelope).sort().join(',') !== 'format,keyId,sha256,signature' || envelope.format !== FORMAT ||
      typeof envelope.keyId !== 'string' || !/^[0-9a-f]{64}$/.test(envelope.keyId) ||
      typeof envelope.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(envelope.sha256) ||
      typeof envelope.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature)) {
    throw new Error('Invalid signature envelope');
  }
  const key = crypto.createPublicKey(trustedPublicKeyPem);
  if (key.asymmetricKeyType !== 'ed25519' || keyId(key) !== envelope.keyId) throw new Error('Untrusted signing key');
  if (!crypto.timingSafeEqual(digest, Buffer.from(envelope.sha256, 'hex'))) throw new Error('Package digest mismatch');
  const signature = Buffer.from(envelope.signature, 'base64');
  if (signature.length !== 64 || signature.toString('base64') !== envelope.signature || !crypto.verify(null, signatureInput(digest), key, signature)) {
    throw new Error('Invalid package signature');
  }
  return { sha256: envelope.sha256, keyId: envelope.keyId };
}

async function verifyPackage(file, signatureBytes, trustedPublicKeyPem) {
  return verifyDigest(await packageDigest(file), signatureBytes, trustedPublicKeyPem);
}

function verifyPackageBytes(bytes, signatureBytes, trustedPublicKeyPem) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > MAX_PACKAGE_BYTES) throw new Error('Invalid package size');
  return verifyDigest(crypto.createHash('sha256').update(bytes).digest(), signatureBytes, trustedPublicKeyPem);
}

module.exports = { signPackage, verifyPackage, verifyPackageBytes, MAX_PACKAGE_BYTES, MAX_SIGNATURE_BYTES };
