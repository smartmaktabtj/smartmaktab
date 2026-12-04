// Records written by this build are bound to an account, a school and a position, and
// they live in their own key. The legacy key (`smartmaktab.demo.teacher.v1.<school>` and
// the like) is still written next to it, because an older build knows only that name and
// must not show an empty cabinet after a rollback.
//
// Three properties matter here, and each one is tested:
//  1. A scoped record cannot be read, exported or merged into a different account,
//     school or position — the scope is part of the key and is re-checked on every read.
//  2. The write is verified after it lands: the bytes are read back and hashed, and the
//     legacy copy is compared with the scoped one. A divergence is repaired once and then
//     reported; it is never hidden and never silently resolved in favour of one of them.
//  3. A write is never attributed by hope. `commitScopedWrite()` takes the scope the page
//     saw when the person typed, and refuses to write if the store now belongs to somebody
//     else (an account switch during a delayed write), and the revision chain is built from
//     the content, so two tabs that write different bytes are a conflict, not a last-write
//     -wins accident.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CABINET = /^(?:school|office|raesat)-[a-z0-9-]{2,80}$/;
const SHA256 = /^[a-f0-9]{64}$/;
export const SCOPED_FORMAT = 'smartmaktab.scoped-record.v1';
export const SCOPED_PREFIX = 'smartmaktab.v2.';
const MAX_VALUE = 2 * 1024 * 1024;

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export function validScopedScope(scope) {
  return Boolean(scope && UUID.test(scope.userId || '') && UUID.test(scope.organizationId || '') && CABINET.test(scope.cabinetId || ''));
}

// The legacy name of a record is the last part of its scoped name, so a record can always
// be found again even if the scope used to build the key is wrong.
export function scopedKeyFor(scope, legacyKey) {
  if (!validScopedScope(scope) || typeof legacyKey !== 'string' || !legacyKey.startsWith('smartmaktab.')) return null;
  if (legacyKey.length > 200 || legacyKey.includes('smartmaktab.v2.')) return null;
  return `${SCOPED_PREFIX}${scope.cabinetId}.${scope.organizationId}.${scope.userId}.${legacyKey}`;
}

// Who a scoped key belongs to. Anything that does not parse is not a scoped record: an
// unreadable key must never be treated as "mine".
export function parseScopedKey(key) {
  if (typeof key !== 'string' || !key.startsWith(SCOPED_PREFIX)) return null;
  const rest = key.slice(SCOPED_PREFIX.length);
  const cabinet = /^([a-z-]+-[a-z0-9-]+)\./.exec(rest);
  if (!cabinet) return null;
  const afterCabinet = rest.slice(cabinet[0].length);
  const organization = /^([0-9a-f-]{36})\./i.exec(afterCabinet);
  if (!organization) return null;
  const afterOrganization = afterCabinet.slice(organization[0].length);
  const user = /^([0-9a-f-]{36})\./i.exec(afterOrganization);
  if (!user) return null;
  const scope = { cabinetId: cabinet[1], organizationId: organization[1].toLowerCase(), userId: user[1].toLowerCase() };
  const legacyKey = afterOrganization.slice(user[0].length);
  if (!validScopedScope(scope) || !legacyKey.startsWith('smartmaktab.')) return null;
  return { ...scope, legacyKey };
}

function sameScope(a, b) {
  return Boolean(a && b) && a.userId === b.userId && a.organizationId === b.organizationId && a.cabinetId === b.cabinetId;
}

// A scoped record is stored with its scope inside the value as well, so a record copied
// into another key still says who wrote it and cannot be re-labelled by renaming the key.
export function parseScopedRecord(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_VALUE) return null;
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.format !== SCOPED_FORMAT) return null;
  if (!validScopedScope(value.scope) || typeof value.data !== 'string' || !SHA256.test(value.sha256 || '') ||
      !SHA256.test(value.revision || '') || typeof value.writtenAt !== 'string' || Number.isNaN(Date.parse(value.writtenAt))) return null;
  return { format: SCOPED_FORMAT, scope: { userId: value.scope.userId, organizationId: value.scope.organizationId, cabinetId: value.scope.cabinetId }, data: value.data, sha256: value.sha256, revision: value.revision, writtenAt: value.writtenAt };
}

// A revision is a chain over content, not a clock: the same bytes always produce the same
// revision, so two tabs that wrote the same thing are idempotent, and different bytes on
// the same parent are a conflict that the caller has to settle explicitly.
async function nextRevision(previousRevision, dataSha) {
  return sha256Hex(`${previousRevision || 'root'}:${dataSha}`);
}

// Cross-tab serialisation. `navigator.locks` is used when the browser has it; otherwise a
// lease in the store itself, always taken with a random token and re-checked after the
// write. A lock is only an optimisation: correctness comes from the verification below.
async function withStoreLock(store, name, work) {
  const locks = globalThis.navigator?.locks;
  if (locks && typeof locks.request === 'function') {
    try { return await locks.request(name, work); } catch { /* locked out: fall through */ }
  }
  const leaseKey = `${SCOPED_PREFIX}lock.${name}`;
  const token = `${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const current = store.getItem(leaseKey);
    if (!current) break;
    const heldUntil = Number((/^([0-9]+)\./.exec(current) || [])[1] || 0);
    if (Number.isFinite(heldUntil) && heldUntil < Date.now()) break;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  store.setItem(leaseKey, `${Date.now() + 1500}.${token}`);
  try {
    return await work();
  } finally {
    const held = store.getItem(leaseKey);
    if (typeof held === 'string' && held.endsWith(token)) store.removeItem(leaseKey);
  }
}

function storageOf(storage) {
  if (storage) return storage;
  try { return globalThis.localStorage || null; } catch { return null; }
}

// Write one record for one scope.
//
// `writer` is the scope the page saw when the person started typing. If the store now
// names a different account, school or position, nothing is written and `reason` says so:
// a delayed write must never be stamped with the identity that happens to be current.
// `expectedRevision` is the revision the caller last read. When another tab wrote in the
// meantime the stored revision is different and the write is refused as a conflict: two
// tabs must not silently overwrite each other's bytes. It is a check performed *inside*
// the lock and followed by a read-back, not a timestamp compared before writing.
export async function commitScopedWrite({ storage = null, scope, legacyKey, value, writer = null, now = new Date(), allowLegacy = true, expectedRevision = null } = {}) {
  const store = storageOf(storage);
  if (!store) return { ok: false, reason: 'no_storage' };
  if (!validScopedScope(scope)) return { ok: false, reason: 'invalid_scope' };
  if (writer && !sameScope(scope, writer)) return { ok: false, reason: 'writer_changed' };
  if (typeof value !== 'string' || value.length > MAX_VALUE) return { ok: false, reason: 'invalid_value' };
  const key = scopedKeyFor(scope, legacyKey);
  if (!key) return { ok: false, reason: 'invalid_key' };
  return withStoreLock(store, `scoped.${key}`, async () => {
    const previousRaw = store.getItem(key);
    const previous = previousRaw === null ? null : parseScopedRecord(previousRaw);
    if (previousRaw !== null && !previous) {
      // An unreadable scoped record is not overwritten: it may be the only copy.
      return { ok: false, reason: 'unreadable_existing' };
    }
    if (previous && await sha256Hex(previous.data) !== previous.sha256) {
      // The record parses but its bytes no longer match the hash it carries: the stored
      // copy was changed behind the app's back. Overwriting would destroy the evidence,
      // so the write is refused and the caller has to settle it with a person.
      return { ok: false, reason: 'corrupt_existing' };
    }
    if (previous && !sameScope(previous.scope, scope)) {
      // The key names one scope and the record names another: refuse rather than relabel.
      return { ok: false, reason: 'scope_mismatch' };
    }
    const dataSha = await sha256Hex(value);
    if (expectedRevision && previous && previous.revision !== expectedRevision) {
      return { ok: false, reason: 'revision_conflict', key, revision: previous.revision, existing: previous.data };
    }
    // The same bytes written again are the same revision: a repeat save (a retry after a
    // failed write, or two tabs that typed the same thing) must not look like progress.
    const unchanged = Boolean(previous) && previous.sha256 === dataSha && previous.data === value;
    const revision = unchanged ? previous.revision : await nextRevision(previous?.revision, dataSha);
    const record = {
      format: SCOPED_FORMAT,
      scope: { userId: scope.userId, organizationId: scope.organizationId, cabinetId: scope.cabinetId },
      data: value,
      sha256: dataSha,
      revision,
      writtenAt: new Date(now).toISOString(),
    };
    const encoded = JSON.stringify(record);
    // The scoped copy goes first: if the legacy write fails, the scoped record is still
    // the authoritative one and the cabinet keeps working from it.
    if (!unchanged) {
      try { store.setItem(key, encoded); } catch { return { ok: false, reason: 'scoped_write_failed' }; }
    }
    if (allowLegacy) {
      // The legacy copy is what an older build reads after a rollback. It is best effort:
      // a failure is reported and the divergence is repaired on the next write.
      try { store.setItem(legacyKey, value); } catch { return { ok: false, reason: 'legacy_write_failed', key, revision }; }
    }
    // Verify what actually landed. A store that drops or truncates a write is a failure,
    // and a copy that differs from the scoped record is a divergence to report.
    const readBack = parseScopedRecord(store.getItem(key));
    const legacyBack = store.getItem(legacyKey);
    const scopedOk = Boolean(readBack) && readBack.sha256 === dataSha && readBack.revision === revision;
    const legacyOk = !allowLegacy || legacyBack === value;
    if (scopedOk && legacyOk) return { ok: true, key, revision, sha256: dataSha, repaired: false };
    // One repair attempt, in the same order as the original write.
    try { if (!unchanged) store.setItem(key, encoded); if (allowLegacy) store.setItem(legacyKey, value); } catch { /* reported below */ }
    const repairedScoped = parseScopedRecord(store.getItem(key));
    const repairedLegacy = store.getItem(legacyKey);
    const repaired = Boolean(repairedScoped) && repairedScoped.sha256 === dataSha && (!allowLegacy || repairedLegacy === value);
    return {
      ok: repaired,
      reason: repaired ? 'repaired' : (scopedOk ? 'legacy_diverged' : 'scoped_diverged'),
      key, revision, sha256: dataSha, repaired,
    };
  });
}

// Read one record for one scope. The scoped record wins over the legacy copy; the legacy
// copy is only a fallback for a record this build has not written yet. When the device has
// a scoped record filed under a *different* account or school for the same key, the legacy
// fallback is reported as `foreignLegacy`: the bytes were written by somebody else, and a
// cabinet must not show them to the person who is signed in now.
export async function readScopedRecord({ storage = null, scope, legacyKey } = {}) {
  const store = storageOf(storage);
  if (!store || !validScopedScope(scope)) return { value: null, source: 'none', divergence: false };
  const key = scopedKeyFor(scope, legacyKey);
  if (!key) return { value: null, source: 'none', divergence: false };
  const raw = store.getItem(key);
  if (raw !== null) {
    const parsed = parseScopedRecord(raw);
    // A record whose bytes no longer match its own hash is not handed to the cabinet.
    if (!parsed || !sameScope(parsed.scope, scope) || await sha256Hex(parsed.data) !== parsed.sha256) {
      return { value: null, source: 'corrupt', divergence: true };
    }
    const legacy = store.getItem(legacyKey);
    return { value: parsed.data, revision: parsed.revision, source: 'scoped', divergence: typeof legacy === 'string' && legacy !== parsed.data };
  }
  const legacy = store.getItem(legacyKey);
  if (typeof legacy === 'string') {
    const foreignLegacy = scopedOwnerElsewhere(store, scope, legacyKey);
    return { value: legacy, source: 'legacy', divergence: false, foreignLegacy };
  }
  return { value: null, source: 'none', divergence: false };
}

// True when the same legacy key is filed in the scoped store under another account or
// school. The legacy copy itself carries no name, so this is the only local evidence that
// the bytes in it are not this scope's own.
function scopedOwnerElsewhere(store, scope, legacyKey) {
  const suffix = `.${legacyKey}`;
  let length = 0;
  try { length = Number(store.length) || 0; } catch { return false; }
  for (let index = 0; index < length; index += 1) {
    let key = null;
    try { key = store.key(index); } catch { key = null; }
    if (typeof key !== 'string' || !key.startsWith(SCOPED_PREFIX) || !key.endsWith(suffix)) continue;
    const parsed = parseScopedKey(key);
    if (!parsed || parsed.legacyKey !== legacyKey) continue;
    if (parsed.userId === scope.userId && parsed.organizationId === scope.organizationId) continue;
    return true;
  }
  return false;
}

// What a second tab has to notice. Two tabs writing different bytes for one scope produce
// a conflict that the caller settles; this helper is what a conflict looks like.
export async function scopedWriteConflict({ storage = null, scope, legacyKey, value } = {}) {
  const store = storageOf(storage);
  const key = scopedKeyFor(scope, legacyKey);
  const parsed = store && key ? parseScopedRecord(store.getItem(key)) : null;
  const dataSha = typeof value === 'string' ? await sha256Hex(value) : '';
  if (!parsed) return null;
  if (parsed.sha256 === dataSha) return null;
  return { key, local: parsed.data, localRevision: parsed.revision, incomingSha256: dataSha };
}

// Every scoped record that belongs to one scope. Used by the export path, which must never
// pick up a record of another account, school or position.
export async function listScopedRecords({ storage = null, scope } = {}) {
  const store = storageOf(storage);
  if (!store || !validScopedScope(scope)) return [];
  const out = [];
  let length = 0;
  try { length = store.length; } catch { return []; }
  for (let index = 0; index < length; index += 1) {
    let key = null;
    try { key = store.key(index); } catch { continue; }
    const parsedKey = parseScopedKey(key);
    if (!parsedKey || !sameScope(parsedKey, scope)) continue;
    const record = parseScopedRecord(store.getItem(key));
    if (!record || !sameScope(record.scope, scope)) continue;
    if (await sha256Hex(record.data) !== record.sha256) continue;
    out.push({ key, legacyKey: parsedKey.legacyKey, value: record.data, revision: record.revision, sha256: record.sha256, scope: record.scope });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}
