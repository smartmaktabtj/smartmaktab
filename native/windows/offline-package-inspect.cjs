'use strict';
// Inspection prototype only: no extraction, installation or production key.
const crypto = require('node:crypto');
const yauzl = require('yauzl');
const { verifyPackageBytes, MAX_PACKAGE_BYTES } = require('./offline-package-signature.cjs');

const MAX_FILE = 30 * 1024 * 1024, MAX_TOTAL = 150 * 1024 * 1024, MAX_FILES = 3000, MAX_MANIFEST = 1024 * 1024;
const ROOT = new Set(['index.html', 'icon.svg', 'manifest.webmanifest', 'pwa-192.png', 'pwa-512.png', 'sw.js']);
const DIRS = new Set(['startup', 'shared', 'cabinets', 'vendor', 'kitobkhona']);
const EXTS = new Set(['html', 'mjs', 'js', 'css', 'json', 'webmanifest', 'svg', 'png', 'jpg', 'jpeg', 'ico', 'ttf', 'pfb', 'mp3', 'ogg', 'txt']);
const VERSION = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
function validPath(name) {
  if (typeof name !== 'string' || name.length < 1 || name.length > 1024 || /[\\:\x00-\x1f<>"|?*]/.test(name)) return false;
  const parts = name.split('/');
  if (parts.some(p => !p || p.startsWith('.') || p.endsWith('.') || p.endsWith(' ') || DEVICE.test(p))) return false;
  if (ROOT.has(name)) return true;
  const last = parts[parts.length - 1];
  const ext = last.includes('.') ? last.split('.').pop().toLowerCase() : '';
  return parts.length > 1 && DIRS.has(parts[0]) && EXTS.has(ext);
}

function validateManifest(manifest, actual) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
    manifest.format !== 'smartmaktab-web-prototype-v1' || typeof manifest.version !== 'string' || !VERSION.test(manifest.version) ||
    typeof manifest.revision !== 'string' || !/^[a-f0-9]{40}$/.test(manifest.revision) ||
    !Array.isArray(manifest.files) || manifest.files.length < 1 || manifest.files.length > MAX_FILES) throw new Error('Invalid manifest');
  const build = manifest.build === undefined ? 0 : manifest.build;
  if (!Number.isSafeInteger(build) || build < 0) throw new Error('Invalid manifest build');
  const seen = new Set();
  for (const item of manifest.files) {
    if (!item || typeof item !== 'object' || !validPath(item.path) || seen.has(item.path.toLowerCase()) ||
      !Number.isSafeInteger(item.size) || item.size < 0 || item.size > MAX_FILE || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) throw new Error('Invalid asset metadata');
    seen.add(item.path.toLowerCase());
    const found = actual.get(item.path);
    if (!found || found.size !== item.size || found.sha256 !== item.sha256) throw new Error('Asset mismatch');
  }
  if (!actual.has('index.html') || seen.size !== actual.size) throw new Error('Missing or unexpected asset');
  return { version: manifest.version, build, revision: manifest.revision, files: actual.size };
}

function inspectZip(bytes, collectAssets = false) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, autoClose: true, strictFileNames: true, validateEntrySizes: true }, (openError, zip) => {
      if (openError) return reject(openError);
      let failed = false, total = 0, manifestBytes = null;
      const seen = new Set(), actual = new Map(), assets = collectAssets ? new Map() : null;
      const fail = error => { if (failed) return; failed = true; zip.close(); reject(error); };
      zip.on('error', fail);
      zip.on('entry', entry => {
        if (failed) return;
        const name = entry.fileName;
        const asset = name.startsWith('web/') ? name.slice(4) : null;
        const valid = name === 'manifest.json' || (asset !== null && validPath(asset));
        if (!valid || seen.has(name.toLowerCase()) || seen.size >= MAX_FILES + 1 || entry.isEncrypted() || /\/$/.test(name) ||
          !Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize > (asset === null ? MAX_MANIFEST : MAX_FILE) ||
          ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) return fail(new Error('Invalid ZIP entry'));
        seen.add(name.toLowerCase());
        total += entry.uncompressedSize;
        if (total > MAX_TOTAL + MAX_MANIFEST) return fail(new Error('Uncompressed size limit exceeded'));
        zip.openReadStream(entry, (error, stream) => {
          if (error) return fail(error);
          let count = 0;
          const chunks = [], hash = crypto.createHash('sha256');
          stream.on('error', fail);
          stream.on('data', chunk => {
            count += chunk.length;
            if (count > entry.uncompressedSize) { stream.destroy(); fail(new Error('Invalid stream size')); return; }
            if (asset === null || collectAssets) chunks.push(chunk);
            if (asset !== null) hash.update(chunk);
          });
          stream.on('end', () => {
            if (failed) return;
            if (count !== entry.uncompressedSize) return fail(new Error('Invalid stream size'));
            if (asset === null) manifestBytes = Buffer.concat(chunks, count);
            else {
              actual.set(asset, { size: count, sha256: hash.digest('hex') });
              if (collectAssets) assets.set(asset, Buffer.concat(chunks, count));
            }
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => {
        if (failed) return;
        try {
          if (!manifestBytes) throw new Error('Missing manifest');
          const info = validateManifest(JSON.parse(manifestBytes.toString('utf8')), actual);
          resolve(collectAssets ? { info, assets } : info);
        } catch (error) { fail(error); }
      });
      zip.readEntry();
    });
  });
}

async function inspectSignedPackage(source, signature, trustedKey, { collectAssets = false } = {}) {
  if (!Buffer.isBuffer(source) || !source.length || source.length > MAX_PACKAGE_BYTES) throw new Error('Invalid package size');
  // Clone before authentication: parser and signature see exactly the same bytes.
  const bytes = Buffer.from(source);
  const verified = verifyPackageBytes(bytes, signature, trustedKey);
  const result = await inspectZip(bytes, collectAssets);
  return collectAssets ? { ...verified, ...result.info, assets: result.assets } : { ...verified, ...result };
}
module.exports = { inspectSignedPackage };
