'use strict';
// Second process of the restart test: a brand-new application over the same profile directory,
// with no network at all. It must show the folder and the document the first process saved, and
// the text must open in our Word.
//
// Nothing is re-seeded here: the profile on disk is the only source of what it sees.
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./electron-session.cjs');

async function run() {
  const optionsFile = process.argv[process.argv.length - 1];
  const { options } = await h.prepare(optionsFile);
  const first = JSON.parse(fs.readFileSync(path.join(path.dirname(options.userData), 'first-run.json'), 'utf8'));
  const session = await h.runSession({ electron: require('electron'), options });
  await h.openLocalTab(session.win, { seed: false });

  // The folder and the document came back from the disk of the previous process.
  await h.waitFor(session.win, 'document.querySelectorAll("[data-folder-id]:not([data-local-root])").length === 1', 'the folder after the restart');
  const rows = await h.js(session.win, 'document.querySelectorAll("[data-doc-id]").length');
  if (rows !== 1) throw new Error(`expected 1 document after the restart, found ${rows}`);
  const reopened = await h.storedDocuments(session.win);
  if (!reopened) throw new Error('no local store in the restarted application');
  if (reopened.documents[0].id !== first.id) throw new Error('the document is a different one after the restart');
  if (!/Матни дарс/.test(reopened.documents[0].html)) throw new Error('the text did not survive the restart');
  if (reopened.folders.length !== 1) throw new Error('the folder did not survive the restart');

  // Opened in our Word, the saved text is there, and the editor is honest that it is local.
  await h.js(session.win, `document.querySelector('[data-open-doc]').click(); true`);
  await h.waitFor(session.win, '!!document.querySelector(".sm-we-topbar")', 'the editor after the restart');
  const html = await h.js(session.win, `document.querySelector('[contenteditable="true"]').innerHTML`);
  if (!/Матни дарс/.test(html)) throw new Error('the editor does not show the saved text');
  const localNote = await h.js(session.win, `!!document.getElementById('smWeLocalNote')`);
  if (!localNote) throw new Error('the editor does not say the document is on this computer');

  // No network left the application: the whole page came from the signed package.
  const offline = await h.js(session.win, `fetch('https://example.com/').then(() => false, () => true)`);
  if (!offline) throw new Error('the offline session reached the network');

  console.log(`second run: "${first.title}" (revision ${reopened.documents[0].revision}) opened with its text, offline`);
  await h.quit(session.runtime, session.ses, session.win);
}

// A failure must reach the parent as a failure: exit the process with the truth, after the
// work, and not from a `finally` that would turn a crash into a green run.
app.whenReady().then(
  () => run().then(() => app.exit(0), error => { console.error(error); app.exit(1); }),
  error => { console.error(error); app.exit(1); },
);
setTimeout(() => { console.error('second run timed out'); app.exit(1); }, 180000).unref();
