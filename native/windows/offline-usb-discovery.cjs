'use strict';
// Finding the files a phone left on a USB stick or an MTP mount — as a separate, optional
// convenience. The manual file picker is the primary path and always works; discovery is
// only ever an offer, never a requirement.
//
// What this module deliberately does not do:
//  - it does not enumerate the whole file system, only the roots it is given;
//  - it reads directory listings at most MAX_DEPTH levels deep and stops;
//  - it never opens a file, never copies and never installs anything;
//  - it treats anything it does not fully understand as "not found" and leaves the decision
//    to the person in front of the screen.
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const WEB_VER_RE = /^SmartMaktab-((?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8}))-Web\.(?:zip|sig|json)$/i;
const PACKAGE = /^SmartMaktab-(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})-Web)\.zip$/i;
const SIGNATURE = /^SmartMaktab-(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})-Web)\.(?:sig|json)$/i;
const DATA = /^SmartMaktab-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.smdat$/i;
const GRANT = /^SmartMaktab-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.grant\.json$/i;
const MAX_ENTRIES = 200;
const MAX_DEPTH = 2;

function kindOf(name) {
  if (typeof name !== 'string' || name.length > 160 || name !== path.basename(name)) return null;
  if (GRANT.test(name)) return 'grant';
  if (PACKAGE.test(name)) return 'package';
  if (SIGNATURE.test(name)) return 'signature';
  if (DATA.test(name)) return 'data';
  return null;
}

// Walk only the given roots, at most two levels deep, and only accept regular files with a
// name this application itself produces. Symlinks are never followed.
async function findTransferFiles({ roots = [], maxEntries = MAX_ENTRIES } = {}) {
  const found = [];
  let scanned = 0;
  const visit = async (dir, depth) => {
    if (depth > MAX_DEPTH || found.length >= maxEntries) return;
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (found.length >= maxEntries) return;
      scanned += 1;
      if (scanned > maxEntries * 4) return;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { await visit(full, depth + 1); continue; }
      if (!entry.isFile()) continue;
      const kind = kindOf(entry.name);
      if (!kind) continue;
      let stat;
      try { stat = await fs.lstat(full); } catch { continue; }
      if (!stat.isFile() || stat.size < 1) continue;
      found.push({ path: full, kind, name: entry.name, size: stat.size });
    }
  };
  for (const root of roots) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) continue;
    await visit(root, 0);
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

// Group what was found into one transfer proposal. A package is only offered together with
// its signature; data is only offered together with a grant. An incomplete set is reported
// as incomplete rather than half-offered.
function groupTransfer(files = []) {
  const byId = new Map();
  const idOf = name => {
    const uuid = (String(name || '').match(UUID_RE) || [''])[0].toLowerCase();
    if (uuid) return uuid;
    const webVer = WEB_VER_RE.exec(String(name || ''));
    return webVer ? `web-${webVer[1]}` : '';
  };
  for (const file of files) {
    const id = idOf(file.name);
    if (!id) continue;
    const group = byId.get(id) || { id, package: null, signature: null, data: null, grant: null };
    group[file.kind] = file;
    byId.set(id, group);
  }
  return [...byId.values()].map(group => ({
    ...group,
    completeProgram: Boolean(group.package && group.signature),
    completeData: Boolean(group.data && group.grant),
  })).sort((a, b) => Number(b.completeProgram) - Number(a.completeProgram) || Number(b.completeData) - Number(a.completeData) || a.id.localeCompare(b.id));
}

//Mounted non-system drive roots on Windows (D:\ .. Z:\), bounded and side-effect-free.
function discoverMountedDriveRoots({ platform = process.platform, systemDrive = process.env.SystemDrive || 'C:' } = {}) {
  if (platform !== 'win32') return [];
  const sysLetter = String(systemDrive || 'C:').trim().slice(0, 1).toUpperCase();
  const roots = [];
  for (let code = 68; code <= 90; code += 1) {
    const letter = String.fromCharCode(code);
    if (letter === sysLetter) continue;
    const candidate = `${letter}:\\`;
    try {
      const stat = fsSync.statSync(candidate);
      if (stat.isDirectory()) roots.push(candidate);
    } catch {}
  }
  return roots;
}

module.exports = { findTransferFiles, groupTransfer, kindOf, discoverMountedDriveRoots, MAX_ENTRIES, MAX_DEPTH };
