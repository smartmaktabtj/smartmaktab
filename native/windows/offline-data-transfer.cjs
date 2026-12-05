'use strict';
// Personal data is a separate, scope-bound file. It is never part of the signed
// web ZIP and never includes credentials or reusable Supabase tokens.
const crypto = require('node:crypto');
const { validatePairingRequest } = require('./offline-authorization.cjs');
const FORMAT = 'smartmaktab-offline-data-v1';
const MAX_DATA_BYTES = 64 * 1024 * 1024;
const MAX_ITEM_BYTES = 10 * 1024 * 1024;
const MAX_ITEMS = 5000;
const BLOCKED_KEY = /(?:session|token|password|secret|credential|license|active-cabinet|device\.id|cloud\.)/i;
const SENSITIVE_FIELD = /(?:^|_|-)(?:session|access_?token|refresh_?token|provider_?token|id_?token|auth_?token|bearer_?token|csrf_?token|password|passwd|secret|credential|license|authorization|auth_header|service[_.-]?role|private[_.-]?key|api[_.-]?key)(?:$|_|-)|^(?:accessToken|refreshToken|providerToken|idToken|authToken|bearerToken|csrfToken|serviceRole|serviceRoleKey|privateKey|apiKey|secretKey|sessionToken|passwordHash)$/i;
const TOKEN_LIKE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b|\bsb_(?:publishable|secret)_[A-Za-z0-9_-]{16,}\b/;
const PROFILE_FIELDS = new Set(['userId','organizationId','organizationName','fullName','full_name','primaryPosition','teacherTeaching','teacherClasses','teacherLanguage','teacherSubjects','customMethodName','person']);
const GLOBAL_ALLOWED = new Set(['smartmaktab.profile.v1']);
const CABINET_KEY_FAMILIES = Object.freeze({
  'school-teacher': ['teacher.v1.'],
  'school-director': ['director.v1.', 'director-plan.v1.', 'director-personnel.v1.', 'director-courses.v1.'],
  'school-library-head': ['library.v1.', 'library-plan.v1.', 'paper-loans.v1.'],
});
const ROLE_PREFIXES = Object.freeze({
  'school-academic-deputy': ['ops-draft.v1.', 'form-draft.v1.'],
  'school-upbringing-deputy': ['ops-draft.v1.', 'form-draft.v1.'],
  'school-records-clerk': ['ops-draft.v1.', 'form-draft.v1.'],
});
function sha256(text) { return crypto.createHash('sha256').update(text, 'utf8').digest('hex'); }
function hasSensitiveContent(text) {
  if (typeof text !== 'string' || TOKEN_LIKE.test(text)) return true;
  let value;
  try { value = JSON.parse(text); } catch { return false; }
  const visit = (node, depth = 0) => {
    if (depth > 20) return true;
    if (typeof node === 'string') return TOKEN_LIKE.test(node);
    if (Array.isArray(node)) return node.length > 10000 || node.some(item => visit(item, depth + 1));
    if (!node || typeof node !== 'object') return false;
    const keys = Object.keys(node);
    return keys.length > 1000 || keys.some(key => SENSITIVE_FIELD.test(key) || visit(node[key], depth + 1));
  };
  return visit(value);
}
function safeProfile(value, scope) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 256 * 1024) return null;
  let profile;
  try { profile = JSON.parse(value); } catch { return null; }
  if (!profile || typeof profile !== 'object' || Array.isArray(profile) || profile.userId !== scope.userId || profile.organizationId !== scope.organizationId) return null;
  const clean = {};
  for (const [key, item] of Object.entries(profile)) {
    if (!PROFILE_FIELDS.has(key) || hasSensitiveContent(JSON.stringify(item))) continue;
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean' || (item && typeof item === 'object')) clean[key] = item;
  }
  clean.userId = scope.userId;
  clean.organizationId = scope.organizationId;
  return JSON.stringify(clean);
}
function roleSetupMatches(key, scope, value) {
  const base = 'smartmaktab.demo.';
  const matches = key === `${base}role-setup.v3.${scope.cabinetId}` || key === `${base}saved-setup.v3.${scope.cabinetId}`;
  if (!matches || typeof value !== 'string') return false;
  try { return JSON.parse(value)?.school === scope.organizationId; } catch { return false; }
}
function jsonScopeMatches(value, scope) {
  if (typeof value !== 'string') return false;
  try {
    const parsed = JSON.parse(value);
    const s = parsed?.scope;
    return Boolean(s && s.userId === scope.userId && s.organizationId === scope.organizationId && s.cabinetId === scope.cabinetId);
  } catch {
    return false;
  }
}
function scopeMatches(key, scope, value) {
  if (BLOCKED_KEY.test(key)) return false;
  if (GLOBAL_ALLOWED.has(key)) return safeProfile(value, scope) !== null;
  if (key === `smartmaktab.rw.v1.${scope.cabinetId}.${scope.organizationId}`) return true;
  const docsV1 = `smartmaktab.offline.docs.v1.${scope.cabinetId}.${scope.organizationId}.${scope.userId}`;
  const docsQueueV1 = `smartmaktab.offline.docs.queue.v1.${scope.cabinetId}.${scope.organizationId}.${scope.userId}`;
  const docsSyncV1 = `smartmaktab.offline.docs.sync.v1.${scope.cabinetId}.${scope.organizationId}.${scope.userId}`;
  const docsLegacy1 = `smartmaktab.offline.docs.1.${scope.organizationId}.${scope.cabinetId}.${scope.userId}`;
  if (key === docsV1 || key === docsLegacy1) return jsonScopeMatches(value, scope);
  if (key === docsQueueV1 || key === docsSyncV1 || key === `${docsLegacy1}.sync`) {
    if (typeof value !== 'string') return false;
    try { const parsed = JSON.parse(value); return Boolean(parsed && typeof parsed === 'object'); } catch { return false; }
  }
  const v2DotPrefix = `smartmaktab.v2.${scope.cabinetId}.${scope.organizationId}.${scope.userId}.smartmaktab.`;
  const v2SepPrefix = `smartmaktab.v2.${scope.cabinetId}.${scope.organizationId}.${scope.userId}__`;
  if ((key.startsWith(v2DotPrefix) || key.startsWith(v2SepPrefix)) && key.length <= 512) return jsonScopeMatches(value, scope);
  const prefix = 'smartmaktab.demo.';
  if (!key.startsWith(prefix) || key === `${prefix}workspace.v1` || key === `${prefix}teacher-workplaces.v1` || key === `${prefix}teacher-school-names.v1`) return false;
  const local = key.slice(prefix.length);
  const roleFamilies = CABINET_KEY_FAMILIES[scope.cabinetId] || [];
  const rolePrefixes = ROLE_PREFIXES[scope.cabinetId] || [];
  const schoolRoleData = roleFamilies.some(token => local.startsWith(token) &&
    (local.includes(`.${scope.organizationId}.`) || local.endsWith(`.${scope.organizationId}`)));
  const selectedPositionData = false; // Position labels are not organization-scoped; do not export them.
  const schoolDraft = ['ops-draft.v1.', 'form-draft.v1.'].some(token => local.startsWith(token) && local.includes(`.${scope.organizationId}.${scope.cabinetId}.`));
  const roleDraft = rolePrefixes.some(token => local.startsWith(token) && local.includes(`.${scope.organizationId}.${scope.cabinetId}.`));
  return schoolRoleData || selectedPositionData || roleSetupMatches(key, scope, value) || schoolDraft || roleDraft;
}
function validateScope(scope) {
  if (!scope || typeof scope.userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(scope.userId) ||
      typeof scope.organizationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(scope.organizationId) ||
      typeof scope.cabinetId !== 'string' || !/^(school|office|raesat)-[a-z0-9-]{2,80}$/.test(scope.cabinetId) ||
      typeof scope.deviceId !== 'string' || !/^[a-f0-9]{64}$/.test(scope.deviceId) || typeof scope.grantId !== 'string' || !/^[0-9a-f-]{36}$/i.test(scope.grantId)) throw new Error('Invalid user data scope');
}
function isScopedItem(key, value, scope) {
  validateScope(scope);
  if (typeof key !== 'string' || typeof value !== 'string' || !scopeMatches(key, scope, value) || hasSensitiveContent(value)) return false;
  return key !== 'smartmaktab.profile.v1' || safeProfile(value, scope) === value;
}
function redundantV2Mirror(key, value, entryMap, scope) {
  const v2DotPrefix = `smartmaktab.v2.${scope.cabinetId}.${scope.organizationId}.${scope.userId}.`;
  if (!key.startsWith(v2DotPrefix)) return false;
  const innerKey = key.slice(v2DotPrefix.length);
  if (!innerKey.startsWith('smartmaktab.') || !entryMap.has(innerKey)) return false;
  try {
    const parsed = JSON.parse(value);
    const mirror = entryMap.get(innerKey);
    return parsed?.format === 'smartmaktab.scoped-record.v1' && typeof parsed.data === 'string' &&
      parsed.data === mirror && scopeMatches(innerKey, scope, mirror);
  } catch {
    return false;
  }
}
function collectScopedItems(storageEntries, scope, { keepRedundantV2 = false } = {}) {
  validateScope(scope);
  const entries = storageEntries instanceof Map ? [...storageEntries.entries()] : Object.entries(storageEntries || {});
  if (entries.length > MAX_ITEMS * 4) throw new Error('Too many source storage entries');
  const entryMap = new Map(entries);
  const profileEntry = entries.find(([key]) => key === 'smartmaktab.profile.v1');
  if (!profileEntry || safeProfile(profileEntry[1], scope) === null) throw new Error('Cannot export cabinet data without a matching user and school profile');
  const items = [];
  for (const [key, value] of entries) {
    if (typeof key !== 'string' || typeof value !== 'string' || !scopeMatches(key, scope, value)) continue;
    if (!keepRedundantV2 && redundantV2Mirror(key, value, entryMap, scope)) continue;
    const safeValue = key === 'smartmaktab.profile.v1' ? safeProfile(value, scope) : (hasSensitiveContent(value) ? null : value);
    if (typeof safeValue !== 'string') continue;
    if (Buffer.byteLength(safeValue, 'utf8') > MAX_ITEM_BYTES) throw new Error('A stored data item is too large');
    items.push({ key, value: safeValue, sha256: sha256(safeValue) });
  }
  if (items.length > MAX_ITEMS || Buffer.byteLength(JSON.stringify(items), 'utf8') > MAX_DATA_BYTES) throw new Error('User data export exceeds limits');
  return items.sort((a, b) => a.key.localeCompare(b.key));
}
function makeDataBundle(storageEntries, scope, createdAt = new Date().toISOString()) {
  validateScope(scope);
  if (!Number.isFinite(Date.parse(createdAt)) || new Date(Date.parse(createdAt)).toISOString() !== createdAt) throw new Error('Invalid data export time');
  return Object.freeze({ format: FORMAT, version: 1, userId: scope.userId, organizationId: scope.organizationId, cabinetId: scope.cabinetId,
    deviceId: scope.deviceId, grantId: scope.grantId, createdAt, items: collectScopedItems(storageEntries, scope) });
}
function validateBundle(bundle, grant) {
  const expected = ['format','version','userId','organizationId','cabinetId','deviceId','grantId','createdAt','items'];
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle) || Object.keys(bundle).sort().join(',') !== expected.sort().join(',') ||
      bundle.format !== FORMAT || bundle.version !== 1 || bundle.userId !== grant.userId || bundle.organizationId !== grant.organizationId || bundle.cabinetId !== grant.cabinetId ||
      bundle.deviceId !== grant.deviceId || bundle.grantId !== grant.grantId || !Number.isFinite(Date.parse(bundle.createdAt)) || !Array.isArray(bundle.items) || bundle.items.length > MAX_ITEMS) throw new Error('Data belongs to another account, school, role or device');
  const seen = new Set();
  for (const item of bundle.items) {
    if (!item || typeof item !== 'object' || Object.keys(item).sort().join(',') !== 'key,sha256,value' || typeof item.key !== 'string' || !scopeMatches(item.key, grant, item.value) || seen.has(item.key) ||
        typeof item.value !== 'string' || Buffer.byteLength(item.value, 'utf8') > MAX_ITEM_BYTES || hasSensitiveContent(item.value) ||
        item.key === 'smartmaktab.profile.v1' && safeProfile(item.value, grant) !== item.value || typeof item.sha256 !== 'string' || sha256(item.value) !== item.sha256) throw new Error('Invalid or out-of-scope user data item');
    seen.add(item.key);
  }
  if (!seen.has('smartmaktab.profile.v1')) throw new Error('User data bundle has no matching account profile');
  if (Buffer.byteLength(JSON.stringify(bundle), 'utf8') > MAX_DATA_BYTES) throw new Error('User data bundle too large');
  return bundle;
}
function encryptDataBundle(bundle, pairingRequest, { now = Date.now() } = {}) {
  const request = validatePairingRequest(pairingRequest, { now });
  const bytes = Buffer.from(JSON.stringify(bundle), 'utf8');
  if (bytes.length > MAX_DATA_BYTES) throw new Error('User data bundle too large');
  const aesKey = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const aad = Buffer.from(`${FORMAT}\0${request.requestId}\0${request.deviceId}`, 'utf8');
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
    const publicKey = crypto.createPublicKey({ key: Buffer.from(request.dataEncryptionPublicKey, 'base64'), type: 'spki', format: 'der' });
    const wrappedKey = crypto.publicEncrypt({ key: publicKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, aesKey);
    return Object.freeze({ format: `${FORMAT}-encrypted`, requestId: request.requestId, deviceId: request.deviceId,
      wrappedKey: wrappedKey.toString('base64'), iv: iv.toString('base64'), ciphertext: ciphertext.toString('base64') });
  } finally { aesKey.fill(0); }
}
function decryptDataBundle(envelope, request, grant, privateKeyPem, { now = Date.now() } = {}) {
  validateScope(grant);
  const pairIssuedAt = Date.parse(grant.issuedAt);
  const pairing = validatePairingRequest(request, { now: Number.isFinite(pairIssuedAt) ? pairIssuedAt : now });
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || Object.keys(envelope).sort().join(',') !== 'ciphertext,deviceId,format,iv,requestId,wrappedKey' ||
      envelope.format !== `${FORMAT}-encrypted` || envelope.requestId !== pairing.requestId || envelope.deviceId !== grant.deviceId || envelope.deviceId !== pairing.deviceId || grant.requestId !== pairing.requestId || grant.devicePublicKey !== pairing.devicePublicKey || grant.dataEncryptionPublicKey !== pairing.dataEncryptionPublicKey) throw new Error('Encrypted data does not match the verified grant');
  const wrappedKey = Buffer.from(envelope.wrappedKey || '', 'base64'), iv = Buffer.from(envelope.iv || '', 'base64'), ciphertext = Buffer.from(envelope.ciphertext || '', 'base64');
  if (wrappedKey.length < 256 || wrappedKey.length > 512 || iv.length !== 12 || ciphertext.length < 16 || ciphertext.length > MAX_DATA_BYTES + 16 ||
      wrappedKey.toString('base64') !== envelope.wrappedKey || iv.toString('base64') !== envelope.iv || ciphertext.toString('base64') !== envelope.ciphertext) throw new Error('Invalid encrypted data container');
  const privateKey = crypto.createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== 'rsa' || privateKey.asymmetricKeyDetails?.modulusLength < 3072) throw new Error('Invalid PC data key');
  const key = crypto.privateDecrypt({ key: privateKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, wrappedKey);
  if (key.length !== 32) throw new Error('Invalid data key');
  try {
    const authTag = ciphertext.subarray(-16), encrypted = ciphertext.subarray(0, -16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`${FORMAT}\0${pairing.requestId}\0${pairing.deviceId}`, 'utf8'));
    decipher.setAuthTag(authTag);
    const clear = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    if (clear.length > MAX_DATA_BYTES) throw new Error('Decrypted data exceeds limit');
    let bundle;
    try { bundle = JSON.parse(clear.toString('utf8')); } catch { throw new Error('Invalid data JSON'); }
    return validateBundle(bundle, grant);
  } finally { key.fill(0); }
}
function planMerge(currentEntries, bundle) {
  const current = currentEntries instanceof Map ? currentEntries : new Map(Object.entries(currentEntries || {}));
  const updates = [], conflicts = [];
  for (const item of bundle.items) {
    const existing = current.get(item.key);
    if (existing === undefined) updates.push({ key: item.key, value: item.value });
    else if (existing === item.value) continue;
    else conflicts.push({ key: item.key, local: existing, incoming: item.value, localSha256: sha256(existing), incomingSha256: item.sha256, choice: null });
  }
  return Object.freeze({ updates, conflicts });
}
function resolveConflicts(plan, choices) {
  const updates = [...plan.updates];
  const archive = plan.conflicts.map(conflict => {
    const choice = choices?.[conflict.key];
    if (choice !== 'local' && choice !== 'incoming') throw new Error(`Choose which version to keep for ${conflict.key}`);
    const selected = choice === 'local' ? conflict.local : conflict.incoming;
    updates.push({ key: conflict.key, value: selected });
    return Object.freeze({ ...conflict, choice, selectedSha256: sha256(selected), resolvedAt: new Date().toISOString() });
  });
  return Object.freeze({ updates, conflictArchive: archive });
}

module.exports = { FORMAT, MAX_DATA_BYTES, isScopedItem, collectScopedItems, makeDataBundle, validateBundle, encryptDataBundle, decryptDataBundle, planMerge, resolveConflicts };
