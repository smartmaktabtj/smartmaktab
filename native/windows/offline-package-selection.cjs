'use strict';
// Experimental version selection only. It does not launch or extract packages.
// The caller must use an app-owned private store and a pinned trusted key.
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { readStoredPackage } = require('./offline-package-store.cjs');
const DIGEST = /^[a-f0-9]{64}$/;
const FORMAT = 'smartmaktab-offline-selection-v1';

async function ensureRoot(root) {
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe package directory');
}

async function readPointer(root) {
  const file = path.join(root, 'selected.json');
  let stat;
  try { stat = await fs.lstat(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > 1024) throw new Error('Invalid selection');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  let bytes;
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.size < 1 || current.size > 1024) throw new Error('Invalid selection');
    bytes = Buffer.alloc(current.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const result = await handle.read(bytes, count, bytes.length - count, count);
      if (!result.bytesRead) break;
      count += result.bytesRead;
    }
    if (count !== current.size) throw new Error('Selection changed');
    bytes = bytes.subarray(0, count);
  } finally { await handle.close(); }
  let pointer;
  try { pointer = JSON.parse(bytes.toString('utf8')); } catch { throw new Error('Invalid selection'); }
  if (!pointer || typeof pointer !== 'object' || Array.isArray(pointer) ||
      Object.keys(pointer).sort().join(',') !== 'digest,format' || pointer.format !== FORMAT ||
      typeof pointer.digest !== 'string' || !DIGEST.test(pointer.digest)) throw new Error('Invalid selection');
  return pointer.digest;
}

async function readSelection(root, trustedKey) {
  await ensureRoot(root);
  const digest = await readPointer(root);
  if (!digest) return null;
  // Never trust metadata in the selection file; inspect the stored archive again.
  return readStoredPackage(root, digest, trustedKey);
}

function compareVersions(a, b) {
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  return 0;
}

function comparePackageOrder(candidateInfo, currentInfo) {
  const verCmp = compareVersions(candidateInfo.version, currentInfo.version);
  if (verCmp !== 0) return verCmp;
  const candBuild = Number.isSafeInteger(candidateInfo.build) && candidateInfo.build >= 0 ? candidateInfo.build : 0;
  const currBuild = Number.isSafeInteger(currentInfo.build) && currentInfo.build >= 0 ? currentInfo.build : 0;
  if (candBuild !== currBuild) return candBuild < currBuild ? -1 : 1;
  return 0;
}

// A missing selection pointer is recoverable only from packages already staged locally.
// Do not let deleting selected.json turn an older signed package into an apparent first
// install. Invalid package directories also block recovery rather than being ignored.
async function recoveryCeiling(root, trustedKey) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  let highest = null;
  let ambiguousHighest = false;
  for (const entry of entries) {
    if (!entry.isDirectory() || !DIGEST.test(entry.name)) continue;
    const stored = await readStoredPackage(root, entry.name, trustedKey);
    if (stored.info.sha256 !== entry.name) throw new Error('Recovery package id mismatch');
    if (!highest) {
      highest = stored;
      continue;
    }
    const order = comparePackageOrder(stored.info, highest.info);
    if (order > 0) {
      highest = stored;
      ambiguousHighest = false;
    } else if (order === 0 && stored.info.sha256 !== highest.info.sha256) {
      ambiguousHighest = true;
    }
  }
  if (ambiguousHighest) throw new Error('Ambiguous packages at the same version and build');
  return highest;
}

async function selectPackage(root, digest, trustedKey) {
  await ensureRoot(root);
  const lock = path.join(root, '.selection-lock');
  try { await fs.mkdir(lock, { mode: 0o700 }); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('Selection is busy or requires recovery'); throw error; }
  let temp;
  try {
    // Only signed, fully inspected staged files can be selected.
    const candidate = await readStoredPackage(root, digest, trustedKey);
    const current = await readSelection(root, trustedKey);
    if (current) {
      const comparison = comparePackageOrder(candidate.info, current.info);
      if (comparison < 0) throw new Error('Older version rejected');
      if (comparison === 0 && candidate.info.sha256 !== current.info.sha256) throw new Error('Different package with same version rejected');
      if (candidate.info.sha256 === current.info.sha256) return { ...current.info, alreadySelected: true };
    } else {
      const ceiling = await recoveryCeiling(root, trustedKey);
      if (ceiling) {
        const comparison = comparePackageOrder(candidate.info, ceiling.info);
        if (comparison < 0) throw new Error('Older version rejected during selection recovery');
        if (comparison === 0 && candidate.info.sha256 !== ceiling.info.sha256) {
          throw new Error('Different package with same version rejected during selection recovery');
        }
      }
    }
    temp = path.join(root, `.selection-${crypto.randomBytes(16).toString('hex')}.part`);
    const handle = await fs.open(temp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify({ format: FORMAT, digest: candidate.info.sha256 }) + '\n'); await handle.sync(); }
    finally { await handle.close(); }
    // Rename is on the same filesystem; an interrupted pre-rename write leaves
    // the previous pointer intact. Power-loss guarantees require Windows testing.
    await fs.rename(temp, path.join(root, 'selected.json'));
    temp = undefined;
    return { ...candidate.info, alreadySelected: false };
  } finally {
    if (temp) await fs.unlink(temp).catch(() => {});
    await fs.rmdir(lock);
  }
}
module.exports = { readSelection, selectPackage };
