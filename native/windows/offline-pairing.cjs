'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createPairingRequest, validatePairingRequest, verifyGrant, validateLocalTime } = require('./offline-authorization.cjs');
const { decryptDataBundle, planMerge, resolveConflicts, isScopedItem, collectScopedItems, MAX_DATA_BYTES } = require('./offline-data-transfer.cjs');
const { readSelection } = require('./offline-package-selection.cjs');
const { findTransferFiles, groupTransfer } = require('./offline-usb-discovery.cjs');
const MAX_FILE = MAX_DATA_BYTES * 2 + 1024 * 1024;

function validDistinctEd25519Pair(packagePublicKey, grantPublicKey) {
  try {
    if (!packagePublicKey || !grantPublicKey) return false;
    const pkg = crypto.createPublicKey(packagePublicKey);
    const grt = crypto.createPublicKey(grantPublicKey);
    if (pkg.type !== 'public' || grt.type !== 'public') return false;
    if (pkg.asymmetricKeyType !== 'ed25519' || grt.asymmetricKeyType !== 'ed25519') return false;
    const pkgDer = pkg.export({ type: 'spki', format: 'der' });
    const grtDer = grt.export({ type: 'spki', format: 'der' });
    return !pkgDer.equals(grtDer);
  } catch {
    return false;
  }
}

// One stable name per account, school and position, so a record that was put aside is
// found again by its owner and by nobody else. It names, it does not authorize.
function archiveIdFor(grant) {
  return crypto.createHash('sha256').update(`${grant.userId}.${grant.organizationId}.${grant.cabinetId}`).digest('hex').slice(0, 32);
}
function cabinetPath(cabinetId) {
  const match = /^(school|office|raesat)-([a-z0-9-]+)$/.exec(cabinetId || '');
  if (!match) return null;
  const folder = match[1] === 'school' ? 'school' : match[1] === 'office' ? 'maorif' : 'raesat';
  return `cabinets/${folder}/${match[2]}.html`;
}
function createOfflinePairingController({ dialog, safeStorage, storeRoot, packageStoreRoot = storeRoot, packagePublicKey, grantPublicKey, discoverRoots = null }) {
  const configured = Boolean(validDistinctEd25519Pair(packagePublicKey, grantPublicKey) && safeStorage?.isEncryptionAvailable?.());
  let dataWriteQueue = Promise.resolve();
  let importQueue = Promise.resolve();
  const secureFile = name => path.join(storeRoot, name);
  function encryptRecord(value) {
    if (!safeStorage?.isEncryptionAvailable?.()) throw new Error('Windows secure storage unavailable');
    return safeStorage.encryptString(JSON.stringify(value)).toString('base64');
  }
  async function saveSecure(name, value) {
    await fs.mkdir(storeRoot, { recursive: true, mode: 0o700 });
    const target = secureFile(name), temp = `${target}.${crypto.randomBytes(12).toString('hex')}.part`;
    await fs.writeFile(temp, encryptRecord(value), { flag: 'wx', mode: 0o600 });
    try { await fs.rename(temp, target); } finally { await fs.unlink(temp).catch(() => {}); }
  }
  async function readSecure(name) {
    try {
      const stat = await fs.lstat(secureFile(name));
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > MAX_FILE * 2) throw new Error('Invalid encrypted offline file');
      const encoded = await fs.readFile(secureFile(name), 'utf8');
      const raw = safeStorage.decryptString(Buffer.from(encoded, 'base64'));
      return JSON.parse(raw);
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function readUserFile(win, title, extensions, maxBytes) {
    const result = await dialog.showOpenDialog(win, { title, properties: ['openFile'], filters: [{ name: title, extensions }] });
    if (result.canceled || result.filePaths?.length !== 1) return null;
    const file = result.filePaths[0], stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maxBytes) throw new Error('Invalid transfer file size');
    const bytes = await fs.readFile(file);
    if (bytes.length !== stat.size || bytes.length > maxBytes) throw new Error('Transfer file changed');
    return bytes;
  }
  function parseJson(bytes) {
    if (!Buffer.isBuffer(bytes) || bytes.length > MAX_FILE) throw new Error('Invalid transfer file');
    const value = JSON.parse(bytes.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid transfer file');
    return value;
  }
  async function identity() { return readSecure('device-identity.v1.enc'); }
  async function selectedPackage() { return readSelection(packageStoreRoot, packagePublicKey); }
  async function authorization({ now = Date.now(), persistClock = true } = {}) {
    const state = await readSecure('offline-authorization.v1.enc');
    const id = await identity();
    if (!state || !id) return null;
    // After import, the signed grant is bound to the stable device identity, not
    // the latest one-use pairing request saved for a future renewal.
    const grant = verifyGrant(state.grant, grantPublicKey, { now, expectedDeviceId: id.request.deviceId });
    const lastSeen = Number(state.lastSeenMs);
    const safeNow = validateLocalTime(now, lastSeen, Date.parse(grant.expiresAt));
    if (persistClock && safeNow > lastSeen) await saveSecure('offline-authorization.v1.enc', { ...state, lastSeenMs: safeNow });
    return Object.freeze({ grant, request: id.request, devicePrivateKey: id.devicePrivateKey, dataEncryptionPrivateKey: id.dataEncryptionPrivateKey });
  }
  async function readBoundData(grant) {
    const data = await readSecure('offline-user-data.v1.enc');
    if (!data || data.format !== 'smartmaktab-offline-local-data-v1' || data.userId !== grant.userId || data.organizationId !== grant.organizationId || data.cabinetId !== grant.cabinetId || !Array.isArray(data.items)) throw new Error('No data for this offline account');
    return data;
  }
  function scopedKey(key, value, grant) {
    return isScopedItem(key, value, { userId: grant.userId, organizationId: grant.organizationId, cabinetId: grant.cabinetId,
      deviceId: grant.deviceId, grantId: grant.grantId });
  }
  async function getItem(key) {
    const access = await authorization(); if (!access) return null;
    const data = await readBoundData(access.grant), item = data.items.find(entry => entry.key === key);
    return item && scopedKey(key, item.value, access.grant) ? item.value : null;
  }
  async function mutateItem(key, value, remove = false) {
    const operation = dataWriteQueue.then(async () => {
      const access = await authorization(); if (!access) throw new Error('Offline grant unavailable');
      const data = await readBoundData(access.grant), values = new Map(data.items.map(item => [item.key, item.value]));
      const priorValue = values.get(key), candidate = remove ? priorValue : value;
      if (remove && priorValue === undefined) return true;
      if (typeof candidate !== 'string' || !scopedKey(key, candidate, access.grant)) throw new Error('Offline data key is not authorized');
      if (remove) values.delete(key); else values.set(key, value);
      const nextItems = collectScopedItems(values, { userId: access.grant.userId, organizationId: access.grant.organizationId,
        cabinetId: access.grant.cabinetId, deviceId: access.grant.deviceId, grantId: access.grant.grantId }, { keepRedundantV2: true });
      await saveSecure('offline-user-data.v1.enc', { ...data, items: nextItems });
      return true;
    });
    dataWriteQueue = operation.catch(() => {});
    return operation;
  }
  async function status() {
    if (!configured) return { configured: false, authorized: false, selectedPackage: false };
    try {
      const [selection, access] = await Promise.all([selectedPackage().catch(() => null), authorization()]);
      return { configured: true, authorized: Boolean(access), selectedPackage: Boolean(selection), expiresAt: access?.grant.expiresAt || null,
        cabinetId: access?.grant.cabinetId || null, organizationId: access?.grant.organizationId || null };
    } catch { return { configured: true, authorized: false, selectedPackage: false, needsOnlineCheck: true }; }
  }
  async function createRequest(win) {
    if (!configured) return { status: 'not_configured' };
    try {
      const previous = await identity();
      const fresh = createPairingRequest({ label: 'SmartMaktab Windows', ...(previous ? { devicePrivateKey: previous.devicePrivateKey, dataEncryptionPrivateKey: previous.dataEncryptionPrivateKey } : {}) });
      const result = await dialog.showSaveDialog(win, { title: 'Захира кардани дархости пайвастшавии компютер', defaultPath: `SmartMaktab-PC-${fresh.request.requestId}.pair.json`, filters: [{ name: 'Дархости SmartMaktab', extensions: ['json'] }] });
      if (result.canceled || !result.filePath) return { status: 'cancelled' };
      const temp = `${result.filePath}.${crypto.randomBytes(8).toString('hex')}.part`;
      await fs.writeFile(temp, JSON.stringify(fresh.request) + '\n', { flag: 'wx', mode: 0o600 });
      try { await fs.rename(temp, result.filePath); } finally { await fs.unlink(temp).catch(() => {}); }
      await saveSecure('device-identity.v1.enc', { request: fresh.request, devicePrivateKey: fresh.devicePrivateKey, dataEncryptionPrivateKey: fresh.dataEncryptionPrivateKey });
      return { status: 'request_saved', confirmationCode: fresh.request.confirmationCode, expiresAt: fresh.request.expiresAt };
    } catch { return { status: 'failed' }; }
  }
  async function readBoundedPath(filePath, maxBytes) {
    const stat = await fs.lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maxBytes) throw new Error('Invalid transfer file size');
    const bytes = await fs.readFile(filePath);
    if (bytes.length !== stat.size || bytes.length > maxBytes) throw new Error('Transfer file changed');
    return bytes;
  }
  async function offerUsbGrant(win, expectedRequestId) {
    if (typeof discoverRoots !== 'function') return null;
    try {
      const roots = await discoverRoots();
      if (!Array.isArray(roots) || !roots.length) return null;
      const found = await findTransferFiles({ roots });
      const groups = groupTransfer(found).filter(group => group.completeData);
      const wanted = String(expectedRequestId || '').toLowerCase();
      const candidate = groups.find(group => group.id === wanted) || groups[0] || null;
      if (!candidate) return null;
      const ask = await dialog.showMessageBox(win, {
        type: 'question',
        title: 'SmartMaktab — USB ёфт шуд',
        message: `Дар диски беруна grant ва маълумоти рамзгузоришуда ёфт шуд: ${candidate.grant.name}`,
        detail: `Grant: ${candidate.grant.path}\nМаълумот: ${candidate.data.path}\nБе тасдиқи шумо ҳеҷ чиз ворид намешавад.`,
        buttons: ['Интихоби дастӣ', 'Ворид кардан аз USB', 'Бекор кардан'],
        defaultId: 0,
        cancelId: 2,
      });
      if (ask.response === 2) return { cancelled: true };
      if (ask.response === 1) return { grantPath: candidate.grant.path, dataPath: candidate.data.path };
    } catch {}
    return null;
  }
  async function performImportGrant(win, directPaths = null) {
    if (!configured) return { status: 'not_configured' };
    try {
      const id = await identity();
      if (!id) return { status: 'pair_request_required' };
      let grantBytes = null;
      let dataBytes = null;
      if (directPaths?.grantPath && directPaths?.dataPath) {
        [grantBytes, dataBytes] = await Promise.all([
          readBoundedPath(directPaths.grantPath, 32 * 1024),
          readBoundedPath(directPaths.dataPath, MAX_FILE),
        ]);
      } else {
        const usbOffer = await offerUsbGrant(win, id.request?.requestId);
        if (usbOffer?.cancelled) return { status: 'cancelled' };
        if (usbOffer?.grantPath && usbOffer?.dataPath) {
          [grantBytes, dataBytes] = await Promise.all([
            readBoundedPath(usbOffer.grantPath, 32 * 1024),
            readBoundedPath(usbOffer.dataPath, MAX_FILE),
          ]);
        } else {
          grantBytes = await readUserFile(win, 'Имзои иҷозати офлайн', ['json','grant'], 32 * 1024);
          if (!grantBytes) return { status: 'cancelled' };
          dataBytes = await readUserFile(win, 'Маълумоти рамзгузоришудаи SmartMaktab', ['json','smdat'], MAX_FILE);
          if (!dataBytes) return { status: 'cancelled' };
        }
      }
      const envelope = parseJson(grantBytes), dataEnvelope = parseJson(dataBytes);
      const now = Date.now();
      // The server only issues a grant while the one-use PC request is still valid.
      const signedAt = Date.parse(Buffer.from(envelope.payload || '', 'base64url').toString('utf8') && JSON.parse(Buffer.from(envelope.payload, 'base64url').toString('utf8')).issuedAt);
      validatePairingRequest(id.request, { now: signedAt });
      const grant = verifyGrant(envelope, grantPublicKey, { now, expectedDeviceId: id.request.deviceId, expectedRequestId: id.request.requestId, expectedNonce: id.request.challengeNonce });
      const importedRequests = await readSecure('offline-imported-requests.v1.enc');
      const consumed = Array.isArray(importedRequests) ? importedRequests : [];
      if (consumed.includes(grant.requestId)) return { status: 'replayed' };
      const privatePublic = crypto.createPublicKey(crypto.createPrivateKey(id.devicePrivateKey)).export({ type: 'spki', format: 'der' });
      if (privatePublic.toString('base64') !== grant.devicePublicKey) throw new Error('PC identity key mismatch');
      const bundle = decryptDataBundle(dataEnvelope, id.request, grant, id.dataEncryptionPrivateKey, { now });
      const prior = await readSecure('offline-user-data.v1.enc');
      const sameScope = prior?.format === 'smartmaktab-offline-local-data-v1' && prior.userId === grant.userId && prior.organizationId === grant.organizationId && prior.cabinetId === grant.cabinetId;
      // This account worked on this computer before and was put aside when another account
      // was authorized: its own records come back now, and nothing else is mixed in.
      const archiveName = `offline-user-data.${archiveIdFor(grant)}.enc`;
      const archived = sameScope ? null : await readSecure(archiveName).catch(() => null);
      const archivedForThisGrant = archived?.format === 'smartmaktab-offline-local-data-v1' && archived.archivedFor === grant.userId &&
        archived.userId === grant.userId && archived.organizationId === grant.organizationId && archived.cabinetId === grant.cabinetId;
      const hasPriorAccount = prior?.format === 'smartmaktab-offline-local-data-v1' && typeof prior.userId === 'string';
      if (hasPriorAccount && !sameScope) {
        // One account per Windows profile on the first release. The previous account's data
        // is never deleted and never given to the new account: it is put aside, decryptable
        // only on this machine, and it comes back when its own account is authorized again.
        const choice = await dialog.showMessageBox(win, { type: 'warning', title: 'Иваз кардани ҳисоби офлайн',
          message: 'Ин компютер барои як ҳисоби SmartMaktab пешбинӣ шудааст, вале ин grant ба ҳисоби дигар тааллуқ дорад.',
          detail: 'Маълумоти ҳисоби қаблӣ нест намешавад ва ба ҳисоби нав дода намешавад: он дар ҳамин компютер нигоҳ дошта мешавад ва ҳангоми дубора иҷозат гирифтани соҳиби худ бармегардад. Барои ҳисоби дуюм профили алоҳидаи Windows созед.',
          buttons: ['Бекор кардан', 'Идома додан: ҳисоби қаблӣ нигоҳ дошта шавад'], defaultId: 0, cancelId: 0 });
        if (choice.response !== 1) return { status: 'account_switch_cancelled' };
        const archived = new Map(Array.isArray(prior?.items) ? prior.items.map(item => [item.key, item.value]) : []);
        await saveSecure(`offline-user-data.${crypto.createHash('sha256').update(`${prior.userId}.${prior.organizationId}.${prior.cabinetId}`).digest('hex').slice(0, 32)}.enc`, {
          format: 'smartmaktab-offline-local-data-v1', archivedFor: prior.userId, userId: prior.userId,
          organizationId: prior.organizationId, cabinetId: prior.cabinetId, archivedAt: new Date(now).toISOString(),
          items: [...archived].map(([key, value]) => ({ key, value })), conflictArchive: Array.isArray(prior?.conflictArchive) ? prior.conflictArchive : [],
        });
      }
      const existing = sameScope ? prior : (archivedForThisGrant ? archived : null);
      const current = new Map(Array.isArray(existing?.items) ? existing.items.map(x => [x.key, x.value]) : []);
      const merge = planMerge(current, bundle);
      const choices = Object.create(null);
      for (const conflict of merge.conflicts) {
        const response = await dialog.showMessageBox(win, { type: 'warning', title: 'Ихтилофи тағйирот',
          message: `Ин маълумот ҳам дар компютер ва ҳам дар телефон тағйир ёфтааст: ${conflict.key}`,
          detail: 'Ҳар ду нусха дар бойгонии ихтилоф нигоҳ дошта мешаванд. Кадомашро дар барномаи компютер фаъол кунем?',
          buttons: ['Нусхаи компютер', 'Нусхаи телефон'], defaultId: 0, cancelId: 0 });
        choices[conflict.key] = response.response === 1 ? 'incoming' : 'local';
      }
      const resolved = resolveConflicts(merge, choices);
      for (const item of resolved.updates) current.set(item.key, item.value);
      const conflictArchive = [...(Array.isArray(existing?.conflictArchive) ? existing.conflictArchive : []), ...resolved.conflictArchive];
      await saveSecure('offline-imported-requests.v1.enc', [...new Set([...consumed, grant.requestId])]);
      await saveSecure('offline-user-data.v1.enc', { format: 'smartmaktab-offline-local-data-v1', userId: grant.userId, organizationId: grant.organizationId,
        cabinetId: grant.cabinetId, items: [...current].map(([key,value]) => ({ key, value })), conflictArchive });
      await saveSecure('offline-authorization.v1.enc', { grant: envelope, lastSeenMs: now });
      // The account's own records are live again: the archive copy is no longer needed.
      if (archivedForThisGrant) await fs.unlink(secureFile(archiveName)).catch(() => {});
      return { status: 'authorized', expiresAt: grant.expiresAt, conflictCount: merge.conflicts.length, restoredOwnRecords: Boolean(archivedForThisGrant) };
    } catch { return { status: 'invalid_or_expired' }; }
  }
  function importGrant(win, directPaths = null) {
    const operation = importQueue.then(() => performImportGrant(win, directPaths));
    importQueue = operation.catch(() => {});
    return operation;
  }
  async function expectedRequestId() {
    if (!configured) return null;
    const id = await identity().catch(() => null);
    return id?.request?.requestId || null;
  }
  async function context() {
    const access = await authorization();
    if (!access) return null;
      const data = await readSecure('offline-user-data.v1.enc');
      if (!data || data.userId !== access.grant.userId || data.organizationId !== access.grant.organizationId || data.cabinetId !== access.grant.cabinetId) return null;
      const pathName = cabinetPath(access.grant.cabinetId);
      if (!pathName) return null;
      const store = Object.fromEntries(data.items.map(item => [item.key, item.value]));
      store['smartmaktab.demo.workspace.v1'] = JSON.stringify({ primary: access.grant.cabinetId, roles: [{ id: access.grant.cabinetId, title: access.grant.cabinetId, path: pathName }], schools: { [access.grant.cabinetId]: access.grant.organizationId } });
      return { userId: access.grant.userId, organizationId: access.grant.organizationId, membershipId: access.grant.membershipId,
      cabinetId: access.grant.cabinetId, primaryPosition: access.grant.primaryPosition, expiresAt: access.grant.expiresAt, path: pathName, school: access.grant.organizationId,
      personal: true, store, conflictArchive: data.conflictArchive || [] };
  }
  return Object.freeze({ status, createRequest, importGrant, expectedRequestId, context, authorization, getItem, setItem: (key, value) => mutateItem(key, String(value)), removeItem: key => mutateItem(key, '', true) });
}
module.exports = { createOfflinePairingController };
