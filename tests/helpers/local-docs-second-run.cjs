'use strict';
// Second process of the restart test: a brand-new application over the same profile directory.
// It must preserve the old local folder/document data without rendering the retired
// local/offline pane, and it must not reach the cloud: the data comes from the profile on disk,
// not from the network.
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
  await h.openCabinet(session.win, { seed: false });

  // The document and its bytes came back from the profile of the previous process.
  const reopened = await h.storedDocuments(session.win);
  if (!reopened) throw new Error('no local store in the restarted application');
  if (reopened.documents[0].id !== first.id) throw new Error('the document is a different one after the restart');
  if (!/Матни дарс аз рӯи барнома/.test(reopened.documents[0].html)) throw new Error('the text did not survive the restart');
  if (reopened.folders.length !== 1 || reopened.folders[0] !== 'Нақшаҳои дарсӣ') throw new Error('the folder did not survive the restart');

  // The cloud never answered (its requests were cancelled), yet the document is here: it came
  // from the profile the first process left on disk.
  const cloudBlocked = await h.js(session.win, `fetch('https://waorfkkavzzpbrsvjjln.supabase.co/rest/v1/', { method: 'GET' }).then(() => false, () => true)`);
  if (!cloudBlocked) throw new Error('the cloud was reachable; this run did not prove local storage');

  console.log(`second run: "${first.title}" (revision ${reopened.documents[0].revision}) remained stored with its text`);
  await h.quit(session.runtime, session.ses, session.win);
}

// A failure must reach the parent as a failure: exit the process with the truth, after the
// work, and not from a `finally` that would turn a crash into a green run.
app.whenReady().then(
  () => run().then(() => app.exit(0), error => { console.error(error); app.exit(1); }),
  error => { console.error(error); app.exit(1); },
);
setTimeout(() => { console.error('second run timed out'); app.exit(1); }, 180000).unref();
