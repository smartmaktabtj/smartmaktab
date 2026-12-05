import { OFFLINE_OWNERSHIP_KEY } from './offline-data-ownership.mjs';
import {
  OFFLINE_PROFILE_ACCOUNTS_KEY,
  OFFLINE_RECOVERED_KEY,
  isPersonalLocalKey,
  markRecovered,
  parseAccountOwnershipIndex,
  parseRecoveredStore,
} from './offline-device-accounts.mjs';
import { commitScopedWrite, validScopedScope } from './offline-scope-store.mjs';

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
const CABINET_RE = /\b((?:school|office|raesat)-[a-z0-9-]{2,80})\b/;
const SENSITIVE_PREVIEW_KEY = /(?:token|secret|password|session|credential|license|private|api_?key)/i;

function inferCabinetFromLegacyKey(key) {
  if (typeof key !== 'string') return '';
  const explicit = CABINET_RE.exec(key);
  if (explicit) return explicit[1];
  if (key.startsWith('smartmaktab.demo.teacher.v1.')) return 'school-teacher';
  if (/^smartmaktab\.demo\.director(?:-plan|-personnel|-courses)?\.v1\./.test(key)) return 'school-director';
  if (/^smartmaktab\.demo\.(?:library|library-plan|paper-loans)\.v1\./.test(key)) return 'school-library-head';
  return '';
}

function inferOrganizationFromLegacy(key, value) {
  const fromKey = UUID_RE.exec(String(key || ''));
  if (fromKey) return fromKey[0].toLowerCase();
  if (/^smartmaktab\.demo\.(?:role-setup|saved-setup)\.v3\./.test(String(key || '')) && typeof value === 'string') {
    try {
      const school = JSON.parse(value)?.school;
      if (typeof school === 'string' && UUID_RE.test(school)) return school.toLowerCase();
    } catch {}
  }
  return '';
}

function buildSafeFieldPreview(value) {
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return [`items:${parsed.length}`];
    if (parsed && typeof parsed === 'object') {
      return Object.keys(parsed)
        .filter(k => !SENSITIVE_PREVIEW_KEY.test(k))
        .slice(0, 6);
    }
  } catch {}
  return [];
}

function isSingleAccountProfile(storage, userId) {
  try {
    const raw = storage?.getItem?.(OFFLINE_PROFILE_ACCOUNTS_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    const seen = Array.isArray(parsed?.accounts)
      ? parsed.accounts.map(a => String(a?.userId || '').toLowerCase()).filter(id => UUID_RE.test(id))
      : [];
    const others = seen.filter(id => id !== String(userId || '').toLowerCase());
    return others.length === 0;
  } catch {
    return false;
  }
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

export function inspectLegacyUnownedRecords({ storage = globalThis.localStorage, scope = null } = {}) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  const rawIndex = storage.getItem(OFFLINE_OWNERSHIP_KEY);
  const parsedIndex = rawIndex ? parseAccountOwnershipIndex(rawIndex) : { records: Object.create(null) };
  if (rawIndex && !parsedIndex) return [];
  const index = parsedIndex?.records || Object.create(null);
  const recovered = parseRecoveredStore(storage.getItem(OFFLINE_RECOVERED_KEY))?.records || Object.create(null);
  const hasScope = validScopedScope(scope);
  const singleAccount = hasScope ? isSingleAccountProfile(storage, scope.userId) : false;

  const keys = listStorageKeys(storage)
    .filter(key => isPersonalLocalKey(key) && !index[key])
    .sort();

  const items = [];
  for (const key of keys) {
    const value = storage.getItem(key);
    if (typeof value !== 'string') continue;
    const inferredOrganizationId = inferOrganizationFromLegacy(key, value);
    const inferredCabinetId = inferCabinetFromLegacyKey(key);
    const orgOk = !inferredOrganizationId || (hasScope && inferredOrganizationId === scope.organizationId.toLowerCase());
    const cabOk = !inferredCabinetId || (hasScope && inferredCabinetId === scope.cabinetId);
    const scopeCompatible = Boolean(hasScope && orgOk && cabOk);
    let recreateBlockedReason = null;
    if (!hasScope) recreateBlockedReason = 'sign_in_required';
    else if (!singleAccount) recreateBlockedReason = 'shared_profile_manual_only';
    else if (!scopeCompatible) recreateBlockedReason = 'scope_mismatch';

    items.push({
      key,
      bytes: new TextEncoder().encode(value).byteLength,
      handled: Boolean(recovered[key]),
      inferredOrganizationId: inferredOrganizationId || null,
      inferredCabinetId: inferredCabinetId || null,
      fieldPreview: buildSafeFieldPreview(value),
      singleAccountProfile: singleAccount,
      scopeCompatible,
      canRecreateScoped: recreateBlockedReason === null,
      recreateBlockedReason,
    });
  }
  return items;
}

export async function recreateLegacyRecordAsScoped({
  storage = globalThis.localStorage,
  key,
  scope,
  confirmedByUser = false,
  now = new Date(),
} = {}) {
  if (confirmedByUser !== true) return { ok: false, reason: 'confirmation_required' };
  if (!storage || typeof storage.getItem !== 'function') return { ok: false, reason: 'no_storage' };
  if (!validScopedScope(scope)) return { ok: false, reason: 'invalid_scope' };
  if (!isPersonalLocalKey(key)) return { ok: false, reason: 'invalid_key' };

  const rawIndex = storage.getItem(OFFLINE_OWNERSHIP_KEY);
  const parsedIndex = rawIndex ? parseAccountOwnershipIndex(rawIndex) : { records: Object.create(null) };
  if (rawIndex && !parsedIndex) return { ok: false, reason: 'corrupt_ownership_index' };
  if (parsedIndex?.records?.[key]) return { ok: false, reason: 'already_stamped' };

  if (!isSingleAccountProfile(storage, scope.userId)) {
    return { ok: false, reason: 'shared_profile_manual_only' };
  }

  const value = storage.getItem(key);
  if (typeof value !== 'string') return { ok: false, reason: 'missing_record' };

  const inferredOrganizationId = inferOrganizationFromLegacy(key, value);
  const inferredCabinetId = inferCabinetFromLegacyKey(key);
  if (
    (inferredOrganizationId && inferredOrganizationId !== scope.organizationId.toLowerCase()) ||
    (inferredCabinetId && inferredCabinetId !== scope.cabinetId)
  ) {
    return { ok: false, reason: 'scope_mismatch' };
  }

  const normalizedScope = {
    userId: scope.userId.toLowerCase(),
    organizationId: scope.organizationId.toLowerCase(),
    cabinetId: scope.cabinetId,
  };
  const written = await commitScopedWrite({
    storage,
    scope: normalizedScope,
    legacyKey: key,
    value,
    writer: normalizedScope,
    now,
    allowLegacy: false,
  });
  if (!written.ok) return written;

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
