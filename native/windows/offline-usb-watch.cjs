'use strict';
// Consent-gated USB transfer watcher for Windows.
// Background drive polling is strictly OFF until the user explicitly opts in via native dialog.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { findTransferFiles, groupTransfer } = require('./offline-usb-discovery.cjs');

const FORMAT = 'smartmaktab-usb-watch-v1';

function fingerprintCandidate(program, grantGroup) {
  const parts = [];
  if (program) parts.push(`pkg:${program.package.path}:${program.package.size}:${program.signature.size}`);
  if (grantGroup) parts.push(`grant:${grantGroup.grant.path}:${grantGroup.grant.size}:${grantGroup.data.size}`);
  return parts.join('|');
}

function createOfflineUsbWatcher({
  settingsFile,
  discoverRoots,
  findFiles = roots => findTransferFiles({ roots }),
  dialog,
  getWindow = () => null,
  importProgramFromUsb = null,
  importGrantFromUsb = null,
  getExpectedRequestId = async () => null,
  onImported = null,
  pollIntervalMs = 3500,
}) {
  let timer = null;
  let polling = false;
  let enabledCache = null;
  let mountedRoots = new Set();
  const offeredByRoot = new Map();

  async function readPersistedEnabled() {
    if (!settingsFile) return false;
    try {
      const stat = await fs.lstat(settingsFile);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > 4096) return false;
      const parsed = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
      return Boolean(parsed && parsed.format === FORMAT && parsed.enabled === true);
    } catch {
      return false;
    }
  }

  async function writePersistedEnabled(enabled) {
    if (!settingsFile) return;
    await fs.mkdir(path.dirname(settingsFile), { recursive: true, mode: 0o700 });
    const temp = `${settingsFile}.${crypto.randomBytes(8).toString('hex')}.part`;
    const payload = JSON.stringify({
      format: FORMAT,
      enabled: Boolean(enabled),
      updatedAt: new Date().toISOString(),
    }) + '\n';
    await fs.writeFile(temp, payload, { flag: 'wx', mode: 0o600 });
    try {
      await fs.rename(temp, settingsFile);
    } finally {
      await fs.unlink(temp).catch(() => {});
    }
  }

  async function status() {
    if (enabledCache === null) enabledCache = await readPersistedEnabled();
    return { enabled: enabledCache };
  }

  function stopTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function ensureTimer() {
    if (timer || !enabledCache || typeof discoverRoots !== 'function') return;
    timer = setInterval(() => {
      void pollOnce();
    }, pollIntervalMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  async function handleDetectedRoot(root) {
    const found = await findFiles([root]);
    if (!Array.isArray(found) || !found.length) return { detected: false };
    const groups = groupTransfer(found);
    const program = groups.find(g => g.completeProgram) || null;
    const grantCandidates = groups.filter(g => g.completeData);
    let grantGroup = null;
    if (grantCandidates.length) {
      const wanted = String((await getExpectedRequestId().catch(() => '')) || '').toLowerCase();
      grantGroup = (wanted && grantCandidates.find(g => g.id === wanted)) || grantCandidates[0];
    }
    if (!program && !grantGroup) return { detected: false };

    const fp = fingerprintCandidate(program, grantGroup);
    if (offeredByRoot.get(root) === fp) return { detected: false, alreadyOffered: true };
    const win = getWindow();
    offeredByRoot.set(root, fp);

    const detailLines = [`Диск: ${root}`];
    if (program) detailLines.push(`Бастаи веб: ${program.package.name} + ${program.signature.name}`);
    if (grantGroup) detailLines.push(`Иҷозати шахсӣ: ${grantGroup.grant.name} + ${grantGroup.data.name}`);
    detailLines.push('Бе тасдиқи шумо ҳеҷ чиз ворид намешавад.');

    const ask = await dialog.showMessageBox(win || undefined, {
      type: 'question',
      title: 'SmartMaktab — USB пайваст шуд',
      message: 'Дар флешкаи USB файлҳои интиқоли SmartMaktab ёфт шуданд. Санҷида ва қабул карда шаванд?',
      detail: detailLines.join('\n'),
      buttons: ['Ҳоло не', 'Санҷидан ва қабул кардан'],
      defaultId: 0,
      cancelId: 0,
    });
    if (ask.response !== 1) return { detected: true, accepted: false };

    let programResult = null;
    let grantResult = null;
    if (program && typeof importProgramFromUsb === 'function') {
      programResult = await importProgramFromUsb(win, {
        packagePath: program.package.path,
        signaturePath: program.signature.path,
      }).catch(() => ({ status: 'invalid_or_unavailable' }));
    }
    if (grantGroup && typeof importGrantFromUsb === 'function') {
      grantResult = await importGrantFromUsb(win, {
        grantPath: grantGroup.grant.path,
        dataPath: grantGroup.data.path,
      }).catch(() => ({ status: 'invalid_or_expired' }));
    }
    if (typeof onImported === 'function') {
      await onImported(win, { root, programResult, grantResult }).catch(() => {});
    }
    return { detected: true, accepted: true, programResult, grantResult };
  }

  async function pollOnce() {
    if (!enabledCache || polling || typeof discoverRoots !== 'function') return { scanned: 0 };
    polling = true;
    try {
      const currentList = await discoverRoots();
      const nextSet = new Set(Array.isArray(currentList) ? currentList : []);
      for (const prev of [...mountedRoots]) {
        if (!nextSet.has(prev)) {
          mountedRoots.delete(prev);
          offeredByRoot.delete(prev);
        }
      }
      const added = [];
      for (const root of nextSet) {
        if (!mountedRoots.has(root)) {
          mountedRoots.add(root);
          added.push(root);
        }
      }
      for (const root of added) {
        if (!enabledCache) break;
        await handleDetectedRoot(root).catch(() => {});
      }
      return { scanned: added.length };
    } catch {
      return { scanned: 0 };
    } finally {
      polling = false;
    }
  }

  async function setConsent(win, requestedEnabled) {
    const current = await status();
    if (!requestedEnabled) {
      enabledCache = false;
      stopTimer();
      mountedRoots = new Set();
      offeredByRoot.clear();
      await writePersistedEnabled(false);
      return { status: 'disabled', enabled: false };
    }
    if (current.enabled) {
      ensureTimer();
      await pollOnce();
      return { status: 'enabled', enabled: true };
    }
    const consent = await dialog.showMessageBox(win || undefined, {
      type: 'question',
      title: 'SmartMaktab — Худкор пешниҳод кардани USB',
      message: 'Ҳангоми пайваст шудани флешкаи USB пешниҳоди худкори интиқол фаъол шавад?',
      detail: 'SmartMaktab танҳо дар дискҳои нав пайвастшуда файлҳои расмии SmartMaktab (.zip + .sig ва .grant.json + .smdat)-ро меҷӯяд ва пеш аз қабул аз шумо тасдиқ мепурсад. Ин функсияро ҳар вақт хомӯш кардан мумкин аст.',
      buttons: ['Бекор кардан', 'Фаъол кардан'],
      defaultId: 0,
      cancelId: 0,
    });
    if (consent.response !== 1) {
      return { status: 'cancelled', enabled: false };
    }
    enabledCache = true;
    mountedRoots = new Set();
    offeredByRoot.clear();
    await writePersistedEnabled(true);
    ensureTimer();
    await pollOnce();
    return { status: 'enabled', enabled: true };
  }

  async function start() {
    const s = await status();
    if (!s.enabled) return false;
    ensureTimer();
    await pollOnce();
    return true;
  }

  function stop() {
    stopTimer();
  }

  return Object.freeze({ status, setConsent, start, stop, pollOnce });
}

module.exports = { createOfflineUsbWatcher };
