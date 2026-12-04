'use strict';
// Main-process-only import controller. Import means staging, not activation.
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { stagePackage, readBounded } = require('./offline-package-store.cjs');
const { readSelection } = require('./offline-package-selection.cjs');
const { MAX_PACKAGE_BYTES, MAX_SIGNATURE_BYTES } = require('./offline-package-signature.cjs');

function createOfflineImportController({ dialog, storeRoot, trustedPublicKey, preview = null, isAuthorized = async () => false }) {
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
  async function run(win) {
    if (!key) return { status: 'not_configured' };
    if (busy) return { status: 'busy' };
    busy = true;
    try {
      const packageChoice = await dialog.showOpenDialog(win, {
        title: 'Интихоби бастаи барнома', properties: ['openFile'], filters: [{ name: 'Бастаи SmartMaktab', extensions: ['zip'] }],
      });
      if (packageChoice.canceled || packageChoice.filePaths?.length !== 1) return { status: 'cancelled' };
      const signatureChoice = await dialog.showOpenDialog(win, {
        title: 'Интихоби имзои баста', properties: ['openFile'], filters: [{ name: 'Имзои баста', extensions: ['json', 'sig'] }],
      });
      if (signatureChoice.canceled || signatureChoice.filePaths?.length !== 1) return { status: 'cancelled' };
      const [archive, signature] = await Promise.all([
        readBounded(packageChoice.filePaths[0], MAX_PACKAGE_BYTES),
        readBounded(signatureChoice.filePaths[0], MAX_SIGNATURE_BYTES),
      ]);
      await fs.mkdir(storeRoot, { recursive: true, mode: 0o700 });
      const info = await stagePackage(storeRoot, archive, signature, key);
      if (preview) {
        const authorized = await isAuthorized().catch(() => false);
        const choice = await dialog.showMessageBox(win, {
          type: 'question', title: authorized ? 'SmartMaktab — режими офлайн' : 'SmartMaktab — озмоиши офлайн',
          message: authorized ? 'Баста санҷида шуд. Иҷозати шахсии офлайн амал мекунад; барномаи маҳаллӣ кушода шавад?' : 'Баста санҷида шуд. Равзанаи озмоишии бе интернет кушода шавад?',
          detail: authorized ? 'Дастрасӣ танҳо то вақти анҷоми обунаи шахсӣ ва танҳо барои ҳисоб, мактаб ва вазифаи тасдиқшуда амал мекунад.' : 'Иҷозати офлайн фаъол нест: воридшавӣ ва маълумоти шахсӣ дастрас нестанд. Ин танҳо пешнамоиши санҷишӣ мебошад.',
          buttons: ['Не', authorized ? 'Кушодани офлайн' : 'Кушодани озмоиш'], defaultId: 0, cancelId: 0,
        });
        if (choice.response === 1) {
          try { await preview(info.sha256); return { status: 'preview', version: info.version, activated: false }; }
          catch { return { status: 'preview_failed', version: info.version, activated: false }; }
        }
      }
      return { status: 'staged', version: info.version, alreadyPresent: info.alreadyPresent, activated: false };
    } catch {
      // Avoid leaking local paths or internal error details to renderer content.
      return { status: 'invalid_or_unavailable' };
    } finally { busy = false; }
  }
  return Object.freeze({ status, run });
}
module.exports = { createOfflineImportController };
