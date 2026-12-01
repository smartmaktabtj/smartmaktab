'use strict';
// Prototype storage only. It never activates or executes an archive. The caller
// must supply an application-owned private directory and an independently pinned key.
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { inspectSignedPackage } = require('./offline-package-inspect.cjs');
const { MAX_PACKAGE_BYTES, MAX_SIGNATURE_BYTES } = require('./offline-package-signature.cjs');
const DIGEST = /^[a-f0-9]{64}$/;

async function ensureDirectory(dir) {
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe package directory');
}

async function readBounded(file, max) {
  const before = await fs.lstat(file);
  if (!before.isFile() || before.isSymbolicLink()) throw new Error('Invalid stored file');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > max) throw new Error('Invalid stored file');
    const bytes = Buffer.allocUnsafe(stat.size);
    let count = 0;
    while (count < bytes.length) {
      const { bytesRead } = await handle.read(bytes, count, bytes.length - count, count);
      if (!bytesRead) throw new Error('Stored file changed');
      count += bytesRead;
    }
    const extra = Buffer.alloc(1);
    if ((await handle.read(extra, 0, 1, count)).bytesRead) throw new Error('Stored file changed');
    return bytes;
  } finally { await handle.close(); }
}

async function readStoredPackage(root, digest, trustedKey) {
  if (typeof digest !== 'string' || !DIGEST.test(digest)) throw new Error('Invalid package id');
  await ensureDirectory(root);
  const dir = path.join(root, digest);
  await ensureDirectory(dir);
  const [bytes, signature] = await Promise.all([
    readBounded(path.join(dir, 'package.zip'), MAX_PACKAGE_BYTES),
    readBounded(path.join(dir, 'signature.json'), MAX_SIGNATURE_BYTES),
  ]);
  const info = await inspectSignedPackage(bytes, signature, trustedKey);
  if (info.sha256 !== digest) throw new Error('Stored package id mismatch');
  // A future runtime must use this verified snapshot, never reopen the path
  // after verification, and must independently enforce version/rollback rules.
  return { info, bytes, signature };
}

async function writeExclusive(file, bytes) {
  const handle = await fs.open(file, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
}

async function stagePackage(root, source, signature, trustedKey) {
  if (!Buffer.isBuffer(source) || source.length < 1 || source.length > MAX_PACKAGE_BYTES ||
      !Buffer.isBuffer(signature) || signature.length < 1 || signature.length > MAX_SIGNATURE_BYTES) throw new Error('Invalid package or signature size');
  // Caller buffers are mutable; snapshot before yielding to the event loop.
  const bytes = Buffer.from(source), signed = Buffer.from(signature);
  await ensureDirectory(root);
  const info = await inspectSignedPackage(bytes, signed, trustedKey);
  const destination = path.join(root, info.sha256);
  const tmp = await fs.mkdtemp(path.join(root, '.stage-'));
  let moved = false;
  try {
    await writeExclusive(path.join(tmp, 'package.zip'), bytes);
    await writeExclusive(path.join(tmp, 'signature.json'), signed);
    // Inspect the data actually persisted, not merely the original memory buffer.
    const stagedBytes = await readBounded(path.join(tmp, 'package.zip'), MAX_PACKAGE_BYTES);
    const stagedSignature = await readBounded(path.join(tmp, 'signature.json'), MAX_SIGNATURE_BYTES);
    const staged = await inspectSignedPackage(stagedBytes, stagedSignature, trustedKey);
    if (staged.sha256 !== info.sha256) throw new Error('Staged package mismatch');
    try {
      await fs.rename(tmp, destination);
      moved = true;
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code)) throw error;
      // Never overwrite an existing package: it must pass the same full checks.
      const existing = await readStoredPackage(root, info.sha256, trustedKey);
      return { ...existing.info, alreadyPresent: true };
    }
    const stored = await readStoredPackage(root, info.sha256, trustedKey);
    return { ...stored.info, alreadyPresent: false };
  } finally {
    // Do not remove or replace any existing destination on failure.
    if (!moved) await fs.rm(tmp, { recursive: true, force: true });
  }
}
module.exports = { stagePackage, readStoredPackage, readBounded };
