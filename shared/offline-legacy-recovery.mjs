import { OFFLINE_OWNERSHIP_KEY } from './offline-data-ownership.mjs';
import {
  OFFLINE_DEVICE_ACCOUNT_KEY,
  OFFLINE_FOREIGN_KEY,
  OFFLINE_PENDING_OWNER_KEY,
  OFFLINE_PROFILE_ACCOUNTS_KEY,
  OFFLINE_RECOVERED_KEY,
  isPersonalLocalKey,
  markRecovered,
  parseAccountOwnershipIndex,
  parseForeignStore,
  parseProfileAccountsStore,
  parseRecoveredStore,
} from './offline-device-accounts.mjs';
import { commitScopedWrite, parseScopedKey, validScopedScope } from './offline-scope-store.mjs';

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
const UUID_EXACT = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CABINET_RE = /\b((?:school|office|raesat)-[a-z0-9-]{2,80})\b/;

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function inferCabinetFromLegacyKey(key) {
  if (typeof key !== 'string') return '';
  const explicit = CABINET_RE.exec(key);
  if (explicit) return explicit[1];
  if (key.startsWith('smartmaktab.demo.teacher.v1.')) return 'school-teacher';
  if (/^smartmaktab\.demo\.director(?:-plan|-personnel|-courses)?\.v1\./.test(key)) return 'school-director';
  if (/^smartmaktab\.demo\.(?:library|library-plan|paper-loans)\.v1\./.test(key)) return 'school-library-head';
  return '';
}

function inferOrganizationFromLegacyKeyOnly(key) {
  const fromKey = UUID_RE.exec(String(key || ''));
  return fromKey ? fromKey[0].toLowerCase() : '';
}

function listStorageKeys(storage) {
  if (!storage) return [];
  if (typeof storage.length === 'number' && typeof storage.key === 'function') {
    const out = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k) out.push(k);
    }
    return out;
  }
  return [];
}

/**
 * Parses `OFFLINE_PROFILE_ACCOUNTS_KEY` strictly.
 * Neither a missing list, a corrupt list, nor even a single recorded sign-in ever proves
 * initial ownership of pre-existing unstamped records (an earlier user may have written
 * those records before account tracking existed).
 */
export function parseProfileAccountsState(raw) {
  const base = parseProfileAccountsStore(raw);
  return {
    ...base,
    isSingleRecordedAccount: base.status === 'single_recorded',
    provesLegacyOwnership: false,
  };
}

function hasOtherAccountEvidence(storage, normalizedUserId, parsedOwnership) {
  for (const stamp of Object.values(parsedOwnership?.records || {})) {
    if (stamp?.userId && String(stamp.userId).toLowerCase() !== normalizedUserId) {
      return { conflict: true, reason: 'other_account_evidence_present' };
    }
  }
  const rawForeign = storage.getItem(OFFLINE_FOREIGN_KEY);
  if (rawForeign !== null && rawForeign !== undefined && rawForeign !== '') {
    const foreign = parseForeignStore(rawForeign);
    if (!foreign) return { conflict: true, reason: 'corrupt_foreign_store' };
    if (foreign.items.some(item => !item?.stamp?.userId || item.stamp.userId.toLowerCase() !== normalizedUserId)) {
      return { conflict: true, reason: 'other_account_evidence_present' };
    }
  }
  for (const key of listStorageKeys(storage)) {
    if (!key.startsWith('smartmaktab.v2.') || key.startsWith('smartmaktab.v2.lock.')) continue;
    const parsed = parseScopedKey(key);
    if (!parsed || parsed.userId.toLowerCase() !== normalizedUserId) {
      return { conflict: true, reason: 'other_account_evidence_present' };
    }
  }
  return { conflict: false, reason: '' };
}

function safeDefaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/**
 * Determines whether unstamped pre-upgrade records may be disclosed in-place to a signed-in
 * account. Unstamped durable records (`!ownershipIndex[key]`) carry no cryptographic proof of
 * who created them before account tracking existed — neither a missing account list, a corrupt
 * list, a self-recorded first post-update sign-in, nor client/server payload author fields can
 * prove initial ownership. Therefore signed-in views always fail closed while preserving the
 * raw legacy bytes untouched on disk.
 */
export function canViewLegacyUnownedInPlace({ storage = safeDefaultStorage(), userId = '' } = {}) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { allowed: false, reason: 'no_storage', profileStatus: 'missing' };
  }
  if (!UUID_EXACT.test(userId || '')) {
    return { allowed: false, reason: 'sign_in_required', profileStatus: 'missing' };
  }
  const normalizedUser = userId.toLowerCase();

  const rawIndex = storage.getItem(OFFLINE_OWNERSHIP_KEY);
  const parsedIndex = rawIndex ? parseAccountOwnershipIndex(rawIndex) : { version: 1, records: Object.create(null) };
  if (rawIndex && !parsedIndex) {
    return { allowed: false, reason: 'corrupt_ownership_index', profileStatus: 'unknown' };
  }

  const profileState = parseProfileAccountsState(storage.getItem(OFFLINE_PROFILE_ACCOUNTS_KEY));
  if (profileState.status === 'missing') {
    return { allowed: false, reason: 'missing_profile_accounts', profileStatus: 'missing' };
  }
  if (profileState.status === 'corrupt') {
    return { allowed: false, reason: 'corrupt_profile_accounts', profileStatus: 'corrupt' };
  }
  if (profileState.status !== 'single_recorded' || profileState.first !== normalizedUser) {
    return { allowed: false, reason: 'multi_account_or_switched_user', profileStatus: profileState.status };
  }

  const rawDevice = storage.getItem(OFFLINE_DEVICE_ACCOUNT_KEY);
  if (rawDevice && (!UUID_EXACT.test(rawDevice) || rawDevice.toLowerCase() !== normalizedUser)) {
    return { allowed: false, reason: 'switched_user', profileStatus: profileState.status };
  }

  const otherEvidence = hasOtherAccountEvidence(storage, normalizedUser, parsedIndex);
  if (otherEvidence.conflict) {
    return { allowed: false, reason: otherEvidence.reason, profileStatus: profileState.status };
  }

  const rawPending = storage.getItem(OFFLINE_PENDING_OWNER_KEY);
  if (!UUID_EXACT.test(rawPending || '') || rawPending.toLowerCase() !== normalizedUser) {
    return { allowed: false, reason: 'incomplete_account_history', profileStatus: profileState.status };
  }

  return { allowed: false, reason: 'unproven_legacy_ownership', profileStatus: profileState.status };
}

export function assessLegacyRecords({ storage = safeDefaultStorage(), scope = null } = {}) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { unownedCount: 0, disclosed: false, canAssign: false, profileStatus: 'missing', reason: 'no_storage', records: [] };
  }
  const rawIndex = storage.getItem(OFFLINE_OWNERSHIP_KEY);
  const parsedIndex = rawIndex ? parseAccountOwnershipIndex(rawIndex) : { records: Object.create(null) };
  if (rawIndex && !parsedIndex) {
    return { unownedCount: 0, disclosed: false, canAssign: false, profileStatus: 'unknown', reason: 'corrupt_ownership_index', records: [] };
  }
  const index = parsedIndex?.records || Object.create(null);
  const allUnownedKeys = listStorageKeys(storage)
    .filter(key => isPersonalLocalKey(key) && !index[key] && typeof storage.getItem(key) === 'string')
    .sort();

  if (!validScopedScope(scope)) {
    const profileState = parseProfileAccountsState(storage.getItem(OFFLINE_PROFILE_ACCOUNTS_KEY));
    return {
      unownedCount: allUnownedKeys.length,
      disclosed: false,
      canAssign: false,
      profileStatus: profileState.status,
      reason: 'sign_in_required',
      records: [],
    };
  }

  const gate = canViewLegacyUnownedInPlace({ storage, userId: scope.userId });
  if (!gate.allowed) {
    return {
      unownedCount: allUnownedKeys.length,
      disclosed: false,
      canAssign: false,
      profileStatus: gate.profileStatus,
      reason: gate.reason,
      records: [],
    };
  }

  const recovered = parseRecoveredStore(storage.getItem(OFFLINE_RECOVERED_KEY))?.records || Object.create(null);
  const targetOrg = scope.organizationId.toLowerCase();
  const records = [];
  for (const key of allUnownedKeys) {
    const inferredOrganizationId = inferOrganizationFromLegacyKeyOnly(key);
    const inferredCabinetId = inferCabinetFromLegacyKey(key);
    if (inferredOrganizationId && inferredOrganizationId !== targetOrg) continue;
    if (inferredCabinetId && inferredCabinetId !== scope.cabinetId) continue;
    records.push({
      key,
      handled: Boolean(recovered[key]),
      inferredOrganizationId: inferredOrganizationId || null,
      inferredCabinetId: inferredCabinetId || null,
      fieldPreview: [],
      canRecreateScoped: false,
      recreateBlockedReason: 'unproven_ownership_manual_reentry_only',
    });
  }

  return {
    unownedCount: allUnownedKeys.length,
    disclosed: true,
    canAssign: false,
    profileStatus: gate.profileStatus,
    reason: gate.reason,
    records,
  };
}

export function inspectLegacyUnownedRecords({ storage = safeDefaultStorage(), scope = null } = {}) {
  return assessLegacyRecords({ storage, scope }).records;
}

/**
 * Never assigns or copies unstamped/unproven legacy records into an account's scoped store.
 * Current session, profile account lists (missing, corrupt, single, or multi), client
 * `saved_by`, and server `updated_by` / `snapshot_saved_by` are NEVER accepted as proof of
 * initial ownership. Only a record that ALREADY has a verified SHA-256 stamp in
 * `OFFLINE_OWNERSHIP_KEY` for this exact `(userId, organizationId, cabinetId)` may be mirrored.
 */
export async function recreateLegacyRecordAsScoped({
  storage = safeDefaultStorage(),
  key,
  scope,
  confirmedByUser = false,
  now = new Date(),
} = {}) {
  if (confirmedByUser !== true) return { ok: false, reason: 'confirmation_required' };
  if (!storage || typeof storage.getItem !== 'function') return { ok: false, reason: 'no_storage' };
  if (!validScopedScope(scope)) return { ok: false, reason: 'invalid_scope' };
  if (!isPersonalLocalKey(key)) return { ok: false, reason: 'invalid_key' };

  const value = storage.getItem(key);
  if (typeof value !== 'string') return { ok: false, reason: 'missing_record' };

  const rawIndex = storage.getItem(OFFLINE_OWNERSHIP_KEY);
  const parsedIndex = rawIndex ? parseAccountOwnershipIndex(rawIndex) : { records: Object.create(null) };
  if (rawIndex && !parsedIndex) {
    return { ok: false, reason: 'corrupt_ownership_index', legacyPreserved: storage.getItem(key) === value };
  }

  const normalizedScope = {
    userId: scope.userId.toLowerCase(),
    organizationId: scope.organizationId.toLowerCase(),
    cabinetId: scope.cabinetId,
  };

  const stamp = parsedIndex?.records?.[key] || null;
  if (!stamp) {
    const profileState = parseProfileAccountsState(storage.getItem(OFFLINE_PROFILE_ACCOUNTS_KEY));
    return {
      ok: false,
      reason: 'unproven_ownership',
      profileStatus: profileState.status,
      legacyPreserved: storage.getItem(key) === value,
    };
  }

  if (
    String(stamp.userId || '').toLowerCase() !== normalizedScope.userId ||
    String(stamp.organizationId || '').toLowerCase() !== normalizedScope.organizationId ||
    stamp.cabinetId !== normalizedScope.cabinetId
  ) {
    return {
      ok: false,
      reason: 'scope_mismatch',
      legacyPreserved: storage.getItem(key) === value,
    };
  }

  const actualSha = await sha256Hex(value);
  if (stamp.valueSha256 !== actualSha) {
    return {
      ok: false,
      reason: 'stamp_hash_mismatch',
      legacyPreserved: storage.getItem(key) === value,
    };
  }

  const written = await commitScopedWrite({
    storage,
    scope: normalizedScope,
    legacyKey: key,
    value,
    writer: normalizedScope,
    now,
    allowLegacy: false,
  });
  if (!written.ok) return { ...written, legacyPreserved: storage.getItem(key) === value };

  const nextRecovered = markRecovered(storage.getItem(OFFLINE_RECOVERED_KEY), {
    keys: [key],
    userId: normalizedScope.userId,
    now,
  });
  if (nextRecovered) {
    storage.setItem(OFFLINE_RECOVERED_KEY, nextRecovered);
  }

  return {
    ok: true,
    legacyKey: key,
    scopedKey: written.key,
    revision: written.revision,
    legacyPreserved: storage.getItem(key) === value,
  };
}
