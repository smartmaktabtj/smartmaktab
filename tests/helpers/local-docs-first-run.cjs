'use strict';
// First process of the restart test: open the real Windows application, preserve a pre-existing
// local folder/document record without rendering the retired offline pane, and then quit.
//
// Started by tests/local-docs.electron.cjs as `electron tests/helpers/local-docs-first-run.cjs`.
const { app } = require('electron');
const path = require('node:path');
const h = require('./electron-session.cjs');

async function run() {
  const { options } = await h.prepare(process.argv[process.argv.length - 1]);
  const session = await h.runSession({ electron: require('electron'), options });
  await h.openCabinet(session.win, { seed: true });
  const saved = await h.storedDocuments(session.win);
  if (!saved || saved.documents.length !== 1 || saved.folders.length !== 1) throw new Error('the existing local document was not stored on this computer');
  if (!/Матни дарс аз рӯи барнома/.test(saved.documents[0].html)) throw new Error('the existing document text changed');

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
  console.log(`first run: preserved "${report.title}" (revision ${report.revision}) in ${report.folders.length} folder(s)`);
  await h.quit(session.runtime, session.ses, session.win);
}

// A failure must reach the parent as a failure: exit the process with the truth, after the
// work, and not from a `finally` that would turn a crash into a green run.
app.whenReady().then(
  () => run().then(() => app.exit(0), error => { console.error(error); app.exit(1); }),
  error => { console.error(error); app.exit(1); },
);
setTimeout(() => { console.error('first run timed out'); app.exit(1); }, 180000).unref();
