'use strict';
// First process of the restart test: open the real Windows application, create a folder and a
// document, type into it, save it, and then quit. Nothing is asserted about persistence here;
// the point is that a complete application writes its profile and exits.
//
// Started by tests/local-docs.electron.cjs as `electron tests/helpers/local-docs-first-run.cjs`.
const { app } = require('electron');
const path = require('node:path');
const h = require('./electron-session.cjs');

async function run() {
  const { options } = await h.prepare(process.argv[process.argv.length - 1]);
  const session = await h.runSession({ electron: require('electron'), options });
  await h.openLocalTab(session.win, { seed: true });
  await h.js(session.win, `document.getElementById('smLocalNewFolder').click(); true`);
  await h.answerDialog(session.win, 'Нақшаҳои дарсӣ');
  await h.waitFor(session.win, 'document.querySelectorAll("[data-folder-id]:not([data-local-root])").length === 1', 'the local folder');

  await h.writeDocument(session.win, { title: 'Дарси информатика', text: 'Матни дарс аз рӯи барнома' });
  const saved = await h.storedDocuments(session.win);
  if (!saved || saved.documents.length !== 1) throw new Error('the document was not stored on this computer');
  await h.closeEditor(session.win);

  // What this process leaves behind, for the second process to read back.
  const report = {
    id: saved.documents[0].id,
    title: saved.documents[0].title,
    revision: saved.documents[0].revision,
    folders: saved.folders,
    versions: saved.versions,
    userData: options.userData,
  };
  require('node:fs').writeFileSync(path.join(options.userData, '..', 'first-run.json'), JSON.stringify(report));
  console.log(`first run: saved "${report.title}" (revision ${report.revision}) in ${report.folders.length} folder(s)`);
  await h.quit(session.runtime, session.ses, session.win);
}

// A failure must reach the parent as a failure: exit the process with the truth, after the
// work, and not from a `finally` that would turn a crash into a green run.
app.whenReady().then(
  () => run().then(() => app.exit(0), error => { console.error(error); app.exit(1); }),
  error => { console.error(error); app.exit(1); },
);
setTimeout(() => { console.error('first run timed out'); app.exit(1); }, 180000).unref();
