// One Windows/browser profile can be used by several accounts of the same school
// and even the same position. Local records are therefore never inherited: when a
// different account signs in on a device, records proven to belong to someone else
// are moved aside byte-for-byte and restored only when their owner signs in again.
// Records without ownership evidence are set aside too, but stay unowned: nobody is
// allowed to claim them automatically and they are never exported.
// Re-declared locally instead of imported: the start screen inlines shared modules
// into one script scope together with offline-data-ownership.mjs, where a second
// `import` would be a redeclaration error.
const ACCOUNT_OWNERSHIP_KEY = 'smartmaktab.offline.ownership.v1';
const ACCOUNT_INDEX_VERSION = 1;


export const OFFLINE_DEVICE_ACCOUNT_KEY = 'smartmaktab.offline.device-account.v1';
// An update that cannot show the records already on the device must stop before it
// touches anything: the person decides, per computer, whether to let it proceed.
export const OFFLINE_UPDATE_PILOT_KEY = 'smartmaktab.offline.update-pilot.v1';
// The browser mirror of the setting, read by the page that draws the gate.
export const OFFLINE_UPDATE_PILOT_BROWSER_KEY = 'smartmaktab.offline.update-pilot.browser.v1';
export const OFFLINE_FOREIGN_KEY = 'smartmaktab.offline.foreign.v1';
// Names are unique on purpose: the start screen inlines shared modules into one scope.
const ACCOUNT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACCOUNT_SHA256 = /^[a-f0-9]{64}$/;
const MAX_ITEMS = 500;
const MAX_BYTES = 8 * 1024 * 1024;
// Device routing and school labels are not personal work data; they belong to the
// device and both accounts may keep using them.
const DEVICE_KEYS = new Set([
  'smartmaktab.demo.workspace.v1',
  'smartmaktab.demo.teacher-workplaces.v1',
  'smartmaktab.demo.teacher-school-names.v1',
]);
const PERSONAL = /^smartmaktab\.rw\.v1\.|^smartmaktab\.demo\.(?:teacher|library|director|director-plan|director-personnel|director-courses|library-plan|paper-loans|ops-draft|form-draft|role-setup|saved-setup|role-name|saved-name)\./;

export function isPersonalLocalKey(key) {
  return typeof key === 'string' && key.length <= 256 && PERSONAL.test(key) && !DEVICE_KEYS.has(key);
}

// Strict, fail-closed copy of the ownership index parser: anything unexpected means
// "cannot prove ownership", never "treat it as mine".
export function parseAccountOwnershipIndex(raw) {
  if (typeof raw !== 'string' || raw.length > 4 * 1024 * 1024) return null;
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== ACCOUNT_INDEX_VERSION ||
      !value.records || typeof value.records !== 'object' || Array.isArray(value.records) || Object.keys(value.records).length > 20000) return null;
  const records = Object.create(null);
  for (const [key, stamp] of Object.entries(value.records)) {
    if (typeof key !== 'string' || key.length > 256 || !validStamp(stamp)) return null;
    records[key] = { userId: stamp.userId, organizationId: stamp.organizationId, cabinetId: stamp.cabinetId, valueSha256: stamp.valueSha256 };
  }
  return { version: ACCOUNT_INDEX_VERSION, records };
}

function validStamp(stamp) {
  return stamp !== null && typeof stamp === 'object' && !Array.isArray(stamp) &&
    Object.keys(stamp).sort().join(',') === 'cabinetId,organizationId,userId,valueSha256' &&
    ACCOUNT_UUID.test(stamp.userId || '') && ACCOUNT_UUID.test(stamp.organizationId || '') && ACCOUNT_SHA256.test(stamp.valueSha256 || '');
}

export function parseForeignStore(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_BYTES) return null;
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1 || !Array.isArray(value.items) || value.items.length > MAX_ITEMS) return null;
  const items = [];
  for (const item of value.items) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.key !== 'string' || !isPersonalLocalKey(item.key) ||
        typeof item.value !== 'string' || typeof item.movedAt !== 'string' || Number.isNaN(Date.parse(item.movedAt))) return null;
    if (item.stamp !== null && !validStamp(item.stamp)) return null;
    items.push({ key: item.key, value: item.value, movedAt: item.movedAt, stamp: item.stamp === null ? null : { ...item.stamp } });
  }
  return { version: 1, items };
}

// Who may read a record right now. 'unknown' means the page has no account context
// (the offline file viewer), where the previous behaviour is preserved.
export function offlineRecordState({ raw, key, userId }) {
  if (typeof key !== 'string' || !isPersonalLocalKey(key) || !ACCOUNT_UUID.test(userId || '')) return 'unknown';
  if (raw === null || raw === undefined || raw === '') return 'unstamped';
  const parsed = parseAccountOwnershipIndex(raw);
  if (!parsed) return 'foreign'; // A corrupt provenance index must never widen access.
  const stamp = parsed.records[key];
  if (!stamp) return 'unstamped';
  return stamp.userId === userId ? 'own' : 'foreign';
}

const sameParkedRecord = (item, key, value, stamp) => item.key === key && item.value === value &&
  ((stamp === null && item.stamp === null) ||
   (stamp !== null && item.stamp !== null && item.stamp.userId === stamp.userId &&
    item.stamp.organizationId === stamp.organizationId && item.stamp.cabinetId === stamp.cabinetId));

// Moves foreign (and unowned legacy) records aside and restores the records of the
// account that is signing in. It never deletes or rewrites someone else's bytes and
// never invents a stamp: a restored record brings back the stamp it was stored with.
// The first run after an upgrade is treated the same way: older builds overwrote the
// profile and the cloud session on every sign-in, so a device that had two accounts
// looks exactly like a device with one. Nothing unproven is therefore shown, and the
// bytes are parked (never deleted) so the owner can still take a copy.
export function reconcileLocalAccounts({ read, write, remove, keys, userId, now = Date.now(), pilot = false, requirePilot = true }) {
  if (typeof read !== 'function' || typeof write !== 'function' || typeof remove !== 'function') throw new Error('A store is required');
  const unchanged = { changed: false, previousUserId: '', moved: [], restored: [], deferred: [], unproven: [], invalidIndex: false, storageFailure: false, firstRun: false, gated: false };
  if (!ACCOUNT_UUID.test(userId || '')) return unchanged;
  const rawAccount = read(OFFLINE_DEVICE_ACCOUNT_KEY);
  const previousUserId = ACCOUNT_UUID.test(rawAccount || '') ? rawAccount : '';
  const rawOwnership = read(ACCOUNT_OWNERSHIP_KEY);
  const parsed = rawOwnership === null || rawOwnership === undefined || rawOwnership === '' ? { version: 1, records: Object.create(null) } : parseAccountOwnershipIndex(rawOwnership);
  if (!parsed) return { ...unchanged, previousUserId, invalidIndex: true };
  // No stored account means the first run of this build on the device, which is also
  // every upgrade from a build that had no account marker. Those builds rewrote the
  // profile and session per sign-in, so two accounts on one device cannot be told
  // apart; records without a stamp are parked and never displayed to anybody.
  const firstRun = !previousUserId;
  const rawForeign = read(OFFLINE_FOREIGN_KEY);
  const foreign = rawForeign === null || rawForeign === undefined || rawForeign === '' ? { version: 1, items: [] } : parseForeignStore(rawForeign);
  const records = { ...parsed.records };
  const parked = foreign ? foreign.items.map(item => ({ ...item })) : [];
  const candidateKeys = [...new Set([
    ...(Array.isArray(keys) ? keys : []),
    ...Object.keys(records),
    ...parked.map(item => item.key),
  ])].filter(key => typeof key === 'string' && isPersonalLocalKey(key)).sort();

  const moved = [], restorable = [], deferred = [], unproven = [];
  let bytes = parked.reduce((total, item) => total + item.value.length, 0);
  for (const key of candidateKeys) {
    const stamp = records[key];
    const value = read(key);
    const mine = stamp && stamp.userId === userId;
    if (typeof value === 'string' && !mine) {
      // Exactly one parked copy per (key, value, owner): repeated switches never grow the file.
      if (!parked.some(item => sameParkedRecord(item, key, value, stamp || null))) {
        if (parked.length >= MAX_ITEMS || bytes + value.length > MAX_BYTES) { deferred.push(key); continue; }
        parked.push({ key, value, movedAt: new Date(now).toISOString(), stamp: stamp ? { ...stamp } : null });
        bytes += value.length;
      }
      moved.push(key);
      if (!stamp) unproven.push(key);
      delete records[key];
    } else if (typeof value === 'string' && mine) {
      continue;
    } else if (!stamp) {
      delete records[key];
    }
    // The key may be emptied by the removals below; the own copy is checked then.
    if (parked.some(item => item.key === key && item.stamp && item.stamp.userId === userId)) restorable.push(key);
  }

  // A mass move is refused before a single byte is touched: this is what stops an update
  // from hiding all of somebody's work without them agreeing to it first.
  if (requirePilot && !pilot && moved.length > maxMovedPerRun) {
    return { ...unchanged, previousUserId, firstRun, gated: true, wouldMove: moved.length, unprovenCount: unproven.length };
  }

  // Write the parked copy before removing anything: a failed or full storage leaves
  // every original record untouched instead of losing it.
  const nextForeign = JSON.stringify({ version: 1, items: parked });
  if (moved.length || restorable.length || rawForeign) {
    write(OFFLINE_FOREIGN_KEY, nextForeign);
    // If the parked copy cannot be stored (quota, blocked storage, SQLite failure) the
    // unproven records stay where they are and the caller must not render them; the
    // caller sees storageFailure and keeps the cabinet closed for those keys.
    if (read(OFFLINE_FOREIGN_KEY) !== nextForeign) {
      return { ...unchanged, previousUserId, moved: [], restored: [], deferred: moved, unproven: moved.filter(key => !records[key]), storageFailure: true, firstRun, gated: false };
    }
  }
  for (const key of moved) remove(key);
  const restored = [];
  for (const key of restorable) {
    const index = parked.findIndex(item => item.key === key && item.stamp && item.stamp.userId === userId);
    if (index < 0 || read(key) !== null) continue;
    const item = parked[index];
    write(key, item.value);
    if (read(key) !== item.value) { deferred.push(key); continue; }
    records[key] = { ...item.stamp };
    parked.splice(index, 1);
    restored.push(key);
  }
  write(ACCOUNT_OWNERSHIP_KEY, JSON.stringify({ version: 1, records }));
  if (restored.length) write(OFFLINE_FOREIGN_KEY, JSON.stringify({ version: 1, items: parked }));
  write(OFFLINE_DEVICE_ACCOUNT_KEY, userId);
  return { changed: true, previousUserId, moved, restored, deferred, unproven, invalidIndex: false, storageFailure: false, firstRun, gated: false };
}

// Device-facing entry point. It reads and writes the same places as the cabinet
// store (localStorage plus the Windows SQLite mirror) and never touches a sandboxed
// offline viewer, which keeps its own in-memory store.
// An update that hides records which were visible a minute ago is a mass change, not a
// per-record accident, so it is refused unless this computer is explicitly enrolled in the
// pilot. The refusal is decided BEFORE the first record is touched: the caller shows the
// warning with the counts, the person presses the button, and only a second run (with the
// pilot on) parks anything. Unproven records are never hidden silently.
const maxMovedPerRun = 3;

export function browserPilotEnabled({ storage = null } = {}) {
  const local = storage || (typeof localStorage === 'undefined' ? null : localStorage);
  try { return local?.getItem(OFFLINE_UPDATE_PILOT_BROWSER_KEY) === 'on'; } catch { return false; }
}

export function enableBrowserPilot({ storage = null } = {}) {
  const local = storage || (typeof localStorage === 'undefined' ? null : localStorage);
  try { local?.setItem(OFFLINE_UPDATE_PILOT_BROWSER_KEY, 'on'); return true; } catch { return false; }
}

export function reconcileBrowserAccounts(userId, { storage = null, sqlite = null, transient = null, skip = false, pilot = null, requirePilot = true } = {}) {
  if (skip) return null;
  // A demo/wizard run without an account keeps no account evidence: writing the new
  // id on the first run would hide legacy records from the next real sign-in.
  if (!ACCOUNT_UUID.test(userId || '')) return null;
  const local = storage || (typeof localStorage === 'undefined' ? null : localStorage);
  if (!local || typeof local.getItem !== 'function') return null;
  const durable = sqlite || globalThis.SmartMaktabSqlite || null;
  const read = key => {
    try { const value = local.getItem(key); if (value !== null && value !== undefined) return value; } catch {}
    try { const value = durable?.getItem?.(key); if (value !== null && value !== undefined) return value; } catch {}
    return null;
  };
  const write = (key, value) => {
    try { local.setItem(key, value); } catch {}
    try { durable?.setItem?.(key, value); } catch {}
  };
  const remove = key => {
    try { local.removeItem(key); } catch {}
    try { durable?.removeItem?.(key); } catch {}
  };
  // The open tab also keeps a copy of the same records; a copy of a record that was
  // just set aside must not stay readable in this tab either.
  const tab = transient || (skip ? null : (typeof sessionStorage === 'undefined' ? null : sessionStorage));
  let keys = [];
  try { for (let i = 0; i < local.length; i += 1) { const key = local.key(i); if (key) keys.push(key); } } catch {}
  try {
    const raw = durable?.getAllJson?.();
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) keys.push(...Object.keys(parsed));
  } catch {}
  const held = pilot === null ? browserPilotEnabled({ storage: local }) : Boolean(pilot);
  const result = reconcileLocalAccounts({ read, write, remove, keys, userId, pilot: held, requirePilot });
  if (tab && result?.moved?.length) for (const key of result.moved) { try { tab.removeItem(key); } catch {} }
  return result;
}

// What the interface may say about the records that are waiting for their owner.
// The app can never name the owner of an unstamped record, so it only reports how many
// records are held, how many of them this account can prove are its own, and whether a
// copy of those proven records can be produced at all. Bytes that belong to nobody
// proven are never offered for download: anybody at this computer could click the button.
export function parkedSummary({ unproven = 0, foreign = 0, mine = 0, mineTotal = 0, invalidIndex = false, storageFailure = false } = {}) {
  const held = Math.max(0, Number(unproven) || 0);
  const other = Math.max(0, Number(foreign) || 0);
  const own = Math.max(0, Number(mine) || 0);
  // `mine` counts every record this account can prove: the parked ones and the ones it is
  // working with right now, so holding no parked copy does not block a backup.
  const total = Math.max(Number(mineTotal) || 0, own);
  return {
    legacyCount: held,
    otherAccountCount: other,
    ownCount: total,
    // A copy may only contain records the signed-in account can prove are its own.
    canExportCopy: total > 0 && !invalidIndex && !storageFailure,
    invalidIndex: Boolean(invalidIndex),
    storageFailure: Boolean(storageFailure),
  };
}

// Records this account can prove are its own: the parked copy carries the stamp it was
// stored with, and that stamp names the account asking. Anything else (an unstamped
// record, or a record of a colleague) is left out of the file and stays on the device.
// The copy of the proven records is still exported without being imported automatically.
export function buildParkedCopy(rawForeign, { userId = '', now = new Date() } = {}) {
  const parsed = parseForeignStore(rawForeign);
  if (!parsed || !ACCOUNT_UUID.test(userId || '')) return null;
  const own = parsed.items.filter(item => item.stamp && item.stamp.userId === userId);
  if (!own.length) return null;
  const payload = {
    format: 'smartmaktab-offline-evidence-v1',
    exportedAt: new Date(now).toISOString(),
    note: 'Records that were set aside on this device and are proven to belong to the account that created this copy. Records of other accounts, and records without owner evidence, are not included and stay on the device. Nothing here is imported automatically.',
    ownerVerified: true,
    records: own.map(item => ({
      key: item.key,
      value: item.value,
      movedAt: item.movedAt,
      ownerProven: true,
      organizationId: item.stamp.organizationId,
      cabinetId: item.stamp.cabinetId,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

// A backup of the records this account can prove are its own. It deliberately excludes
// every record without owner evidence and every record of a colleague: anybody at this
// computer can press the button, so a file that carried unattributable bytes would be a
// one-click way to read someone else's work. Those records stay untouched on the device
// and are listed only as a count in the interface.
export function buildLocalDataCopy({ records = [], parked = [], userId = '', now = new Date() } = {}) {
  if (!ACCOUNT_UUID.test(userId || '')) return null;
  const seen = new Set();
  const own = [];
  const add = (key, value, stamp, extra = {}) => {
    if (typeof key !== 'string' || typeof value !== 'string' || !stamp || stamp.userId !== userId) return false;
    if (seen.has(`${key}\u0000${value}`)) return true;
    seen.add(`${key}\u0000${value}`);
    own.push({ key, value, movedAt: extra.movedAt || '', stamp: { ...stamp }, parked: Boolean(extra.parked) });
    return true;
  };
  for (const item of Array.isArray(records) ? records : []) {
    if (!item || typeof item.key !== 'string' || typeof item.value !== 'string') continue;
    add(item.key, item.value, item.stamp && ACCOUNT_UUID.test(item.stamp.userId || '') ? item.stamp : null, { movedAt: item.movedAt });
  }
  // Parked copies of this account are included too: they are the bytes the cabinet no
  // longer shows, and the person must be able to keep them.
  for (const item of Array.isArray(parked) ? parked : []) {
    if (!item || typeof item.key !== 'string' || typeof item.value !== 'string') continue;
    add(item.key, item.value, item.stamp && ACCOUNT_UUID.test(item.stamp.userId || '') ? item.stamp : null, { movedAt: item.movedAt, parked: true });
  }
  if (!own.length) return null;
  return JSON.stringify({
    format: 'smartmaktab-local-data-backup-v1',
    exportedAt: new Date(now).toISOString(),
    exportedBy: userId,
    note: 'A backup of the records that are proven to belong to the account that made it. Records without owner evidence and records of other accounts are not included; they stay untouched on this device and are shown there only as a count.',
    ownRecords: own.length,
    records: own.map(item => ({ ...item, ownerProven: true, owner: 'thisAccount' })),
  }, null, 2);
}
