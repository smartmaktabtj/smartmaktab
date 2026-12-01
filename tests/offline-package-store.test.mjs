import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { signPackage } = require('../native/windows/offline-package-signature.cjs');
const { stagePackage, readStoredPackage } = require('../native/windows/offline-package-store.cjs');
const keys = () => generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
});

test('stage keeps verified archive separately and detects later corruption', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-store-'));
  try {
    const file = join(dir, 'source.zip'), root = join(dir, 'store');
    await mkdir(root);
    const build = spawnSync('python3', ['scripts/offline-web-package.py', 'build', '--version', '1.2.3', '--output', file], { encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr);
    const key = keys(), source = await readFile(file);
    const signature = Buffer.from(JSON.stringify(await signPackage(file, key.privateKey)));
    const info = await stagePackage(root, source, signature, key.publicKey);
    assert.equal(info.version, '1.2.3');
    assert.equal(info.alreadyPresent, false);
    assert.deepEqual(await readdir(root), [info.sha256]);
    const stored = await readStoredPackage(root, info.sha256, key.publicKey);
    assert.deepEqual(stored.bytes, source);
    assert.equal((await stagePackage(root, source, signature, key.publicKey)).alreadyPresent, true);
    await writeFile(join(root, info.sha256, 'package.zip'), 'corrupt');
    await assert.rejects(readStoredPackage(root, info.sha256, key.publicKey));
    await assert.rejects(stagePackage(root, source, signature, key.publicKey));
    assert.deepEqual(await readdir(root), [info.sha256]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('invalid signatures and unsafe paths leave no staged data', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-store-fail-'));
  try {
    const root = join(dir, 'store'); await mkdir(root);
    const key = keys();
    await assert.rejects(stagePackage(root, Buffer.from('invalid'), Buffer.from('{}'), key.publicKey));
    assert.deepEqual(await readdir(root), []);
    await assert.rejects(readStoredPackage(root, '../other', key.publicKey), /package id/);
    const link = join(dir, 'link');
    try {
      await symlink(root, link, 'dir');
      await assert.rejects(readStoredPackage(link, 'a'.repeat(64), key.publicKey), /Unsafe/);
    } catch (error) {
      if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
