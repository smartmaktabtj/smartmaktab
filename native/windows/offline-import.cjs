'use strict';
// Main-process-only import controller. Import means staging, not activation.
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { stagePackage, readBounded } = require('./offline-package-store.cjs');
const { readSelection, selectPackage } = require('./offline-package-selection.cjs');
const { MAX_PACKAGE_BYTES, MAX_SIGNATURE_BYTES } = require('./offline-package-signature.cjs');
const { findTransferFiles, groupTransfer } = require('./offline-usb-discovery.cjs');

function createOfflineImportController({ dialog, storeRoot, trustedPublicKey, preview = null, isAuthorized = async () => false, discoverRoots = null }) {
  let busy = false;
  let key = null;
  try {
    const parsed = crypto.createPublicKey(trustedPublicKey);
    if (parsed.type === 'public' && parsed.asymmetricKeyType === 'ed25519') key = parsed.export({ type: 'spki', format: 'pem' });
  } catch {}
  // What the window can tell a person without opening the program: which version would be
  // opened now, and whether an update is only staged. Reading the selected package proves
  // the stored bytes again, so a damaged package shows up here instead of at launch.
  async function status() {
    if (!key) return { available: false, activated: false };
    let selected = null;
    try {
      const current = await readSelection(storeRoot, key);
      if (current) selected = { version: current.info.version, sha256: current.info.sha256 };
    } catch { selected = { damaged: true }; }
    return { available: true, activated: false, selected };
  }
  async function offerUsbProgram(win) {
    if (typeof discoverRoots !== 'function') return null;
    try {
      const roots = await discoverRoots();
      if (!Array.isArray(roots) || !roots.length) return null;
      const found = await findTransferFiles({ roots });
      const candidate = groupTransfer(found).find(group => group.completeProgram);
      if (!candidate) return null;
      const ask = await dialog.showMessageBox(win, {
        type: 'question',
        title: 'SmartMaktab — USB ёфт шуд',
        message: `Дар диски беруна бастаи барнома ва имзо ёфт шуд: ${candidate.package.name}`,
        detail: `Файл: ${candidate.package.path}\nИмзо: ${candidate.signature.path}\nБе тасдиқи шумо ҳеҷ чиз қабул намешавад.`,
        buttons: ['Интихоби дастӣ', 'Қабул аз USB', 'Бекор кардан'],
        defaultId: 0,
        cancelId: 2,
      });
      if (ask.response === 2) return { cancelled: true };
      if (ask.response === 1) return { packagePath: candidate.package.path, signaturePath: candidate.signature.path };
    } catch {}
    return null;
  }
  async function run(win) {
    if (!key) return { status: 'not_configured' };
    if (busy) return { status: 'busy' };
    busy = true;
    try {
      let packagePath = null;
      let signaturePath = null;
      const usbOffer = await offerUsbProgram(win);
      if (usbOffer?.cancelled) return { status: 'cancelled' };
      if (usbOffer?.packagePath && usbOffer?.signaturePath) {
        packagePath = usbOffer.packagePath;
        signaturePath = usbOffer.signaturePath;
      } else {
        const packageChoice = await dialog.showOpenDialog(win, {
          title: 'Интихоби бастаи барнома', properties: ['openFile'], filters: [{ name: 'Бастаи SmartMaktab', extensions: ['zip'] }],
        });
        if (packageChoice.canceled || packageChoice.filePaths?.length !== 1) return { status: 'cancelled' };
        const signatureChoice = await dialog.showOpenDialog(win, {
          title: 'Интихоби имзои баста', properties: ['openFile'], filters: [{ name: 'Имзои баста', extensions: ['json', 'sig'] }],
        });
        if (signatureChoice.canceled || signatureChoice.filePaths?.length !== 1) return { status: 'cancelled' };
        packagePath = packageChoice.filePaths[0];
        signaturePath = signatureChoice.filePaths[0];
      }
      const [archive, signature] = await Promise.all([
        readBounded(packagePath, MAX_PACKAGE_BYTES),
        readBounded(signaturePath, MAX_SIGNATURE_BYTES),
      ]);
      await fs.mkdir(storeRoot, { recursive: true, mode: 0o700 });
      const info = await stagePackage(storeRoot, archive, signature, key);
      if (preview) {
        const authorized = await isAuthorized().catch(() => false);
        const choice = await dialog.showMessageBox(win, {
          type: 'question', title: authorized ? 'SmartMaktab — режими офлайн' : 'SmartMaktab — озмоиши офлайн',
          message: authorized ? 'Баста санҷида шуд. Иҷозати шахсии офлайн амал мекунад; барномаи маҳаллӣ кушода шавад?' : 'Баста санҷида шуд. Равзанаи озмоишии бе интернет кушода шавад?',
          detail: authorized ? 'Дастрасӣ танҳо то вақти анҷоми обунаи шахсӣ ва танҳо барои ҳисоб, мактаб ва вазифаи тасдиқшуда амал мекунад.' : 'Иҷозати офлайн фаъол нест: воридшавӣ ва маълумоти шахсӣ дастрас нестанд. Ин танҳо пешнамоиши санҷишӣ мебошад.',
          buttons: ['Не', authorized ? 'Кушодани офлайн' : 'Кушодани озмоиш', 'Танҳо интихоб кардан'], defaultId: 0, cancelId: 0,
        });
        if (choice.response === 1) {
          try { await preview(info.sha256); return { status: 'preview', version: info.version, activated: false }; }
          catch { return { status: 'preview_failed', version: info.version, activated: false }; }
        }
        if (choice.response === 2) {
          await selectPackage(storeRoot, info.sha256, key);
          return { status: 'selected', version: info.version, activated: false };
        }
      }
      return { status: 'staged', version: info.version, alreadyPresent: info.alreadyPresent, activated: false };
    } catch {
      // Avoid leaking local paths or internal error details to renderer content.
      return { status: 'invalid_or_unavailable' };
    } finally { busy = false; }
  }
  async function stageFromPaths(packagePath, signaturePath, { select = true } = {}) {
    if (!key) return { status: 'not_configured' };
    if (busy) return { status: 'busy' };
    busy = true;
    try {
      const [archive, signature] = await Promise.all([
        readBounded(packagePath, MAX_PACKAGE_BYTES),
        readBounded(signaturePath, MAX_SIGNATURE_BYTES),
      ]);
      await fs.mkdir(storeRoot, { recursive: true, mode: 0o700 });
      const info = await stagePackage(storeRoot, archive, signature, key);
      if (select) await selectPackage(storeRoot, info.sha256, key);
      return { status: select ? 'selected' : 'staged', version: info.version, build: info.build ?? 0, sha256: info.sha256, activated: false };
    } catch {
      return { status: 'invalid_or_unavailable' };
    } finally { busy = false; }
  }
  return Object.freeze({ status, run, stageFromPaths });
}
module.exports = { createOfflineImportController };
