import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { signPackage, verifyPackage } = require('../native/windows/offline-package-signature.cjs');
const keys = () => generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

test('offline package signatures reject modifications, unknown keys and malformed envelopes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-signature-'));
  try {
    const file = join(dir, 'package.zip');
    const first = keys(), other = keys();
    await writeFile(file, 'test package contents');
    const signed = await signPackage(file, first.privateKey);
    const bytes = Buffer.from(JSON.stringify(signed));
    assert.equal((await verifyPackage(file, bytes, first.publicKey)).keyId, signed.keyId);
    await assert.rejects(verifyPackage(file, bytes, other.publicKey), /Untrusted/);
    await assert.rejects(verifyPackage(file, '{', first.publicKey), /JSON/);
    await assert.rejects(verifyPackage(file, JSON.stringify({ ...signed, extra: true }), first.publicKey), /envelope/);
    await assert.rejects(verifyPackage(file, JSON.stringify({ ...signed, signature: Buffer.alloc(64).toString('base64') }), first.publicKey), /signature/);
    await writeFile(file, 'test package contentS');
    await assert.rejects(verifyPackage(file, bytes, first.publicKey), /digest/);
    await writeFile(file, '');
    await assert.rejects(verifyPackage(file, bytes, first.publicKey), /size/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('signing CLI keeps the key external, verifies and refuses signature overwrites', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-signature-cli-'));
  try {
    const { publicKey, privateKey } = keys();
    const pkg = join(dir, 'package.zip'), priv = join(dir, 'private.pem'), pub = join(dir, 'public.pem'), sig = join(dir, 'package.sig');
    await Promise.all([writeFile(pkg, 'some data'), writeFile(priv, privateKey), writeFile(pub, publicKey)]);
    const cli = (...args) => spawnSync('node', ['scripts/offline-package-sign.cjs', ...args], { encoding: 'utf8' });
    let result = cli('sign', pkg, priv, sig);
    assert.equal(result.status, 0, result.stderr);
    const before = await readFile(sig, 'utf8');
    result = cli('sign', pkg, priv, sig);
    assert.notEqual(result.status, 0);
    assert.equal(await readFile(sig, 'utf8'), before);
    result = cli('verify', pkg, pub, sig);
    assert.equal(result.status, 0, result.stderr);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
