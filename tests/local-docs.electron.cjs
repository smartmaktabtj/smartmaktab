'use strict';
// Local Word documents and folders in the real Windows application, across a full quit.
//
// A window reload is not a restart. This test therefore runs the application twice as two
// separate processes:
//
//   1. `tests/helpers/local-docs-first-run.cjs` — opens the signed packaged web program the way
//      native/windows/main.cjs does, creates a folder and a document through the interface,
//      types text, saves, and then really quits.
//   2. `tests/helpers/local-docs-second-run.cjs` — a new process, the same profile directory on
//      disk, nothing re-seeded and no network. It must show the folder and the document, and
//      open the saved text in our Word.
//
// This file is the parent: it builds and signs the package once with an ephemeral key, starts
// both processes in turn, waits for the first one to exit before starting the second, and fails
// if either of them fails. It never touches a production account, key or release.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ELECTRON = path.join(ROOT, 'native/windows/node_modules/electron/cli.js');

function runProcess(label, script, optionsFile, timeoutMs = 180000) {
  const started = Date.now();
  // `node cli.js script` starts one Electron process and returns when it has exited, so the
  // second run cannot begin before the first one is really gone.
  const result = spawnSync(process.execPath, [ELECTRON, path.join(ROOT, script), optionsFile], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
  assert.equal(result.status, 0, `${label} exited with ${result.status}\n${output}`);
  assert.equal(result.signal, null, `${label} was killed by ${result.signal}\n${output}`);
  return { output, seconds: (Date.now() - started) / 1000 };
}

async function main() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'sm-electron-restart-'));
  try {
    const userData = path.join(dir, 'profile');
    const storeRoot = path.join(dir, 'store');
    const zip = path.join(dir, 'web.zip');
    await fsp.mkdir(storeRoot, { recursive: true });
    await fsp.mkdir(userData, { recursive: true });

    // The real packaged web program, built once and signed with an ephemeral key.
    const built = spawnSync('python', ['scripts/offline-web-package.py', 'build', '--version', '1.0.0', '--output', zip], { cwd: ROOT, encoding: 'utf8', timeout: 180000 });
    assert.equal(built.status, 0, `the web package was not built\n${built.stderr}`);
    const keys = crypto.generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const optionsFile = path.join(dir, 'run.json');
    fs.writeFileSync(optionsFile, JSON.stringify({ zip, storeRoot, userData, privateKey: keys.privateKey, publicKey: keys.publicKey }));

    // ---- process 1: write, save, quit ------------------------------------------------------
    const first = runProcess('first run', 'tests/helpers/local-docs-first-run.cjs', optionsFile);
    assert.match(first.output, /first run: saved "Дарси информатика"/, first.output);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'first-run.json'), 'utf8'));
    assert.equal(report.folders.length, 1);
    assert.ok(report.versions >= 1);

    // The profile is on disk, in the application's own userData directory, before run 2 starts.
    const leveldb = await fsp.readdir(path.join(userData, 'Local Storage', 'leveldb')).catch(() => []);
    assert.ok(leveldb.length > 0, 'the documents were written to the profile on disk, not only to memory');

    // ---- process 2: a new process, same profile, no seeding, no network ---------------------
    const second = runProcess('second run', 'tests/helpers/local-docs-second-run.cjs', optionsFile);
    assert.match(second.output, /second run: "Дарси информатика"/, second.output);
    assert.match(second.output, /opened with its text, offline/, second.output);

    console.log('Two separate Electron processes: the document and its text survived a full restart');
    console.log(`  first process ${first.seconds.toFixed(1)}s, second process ${second.seconds.toFixed(1)}s`);
    console.log(`  profile on disk: ${leveldb.length} file(s) in Local Storage/leveldb`);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

main().then(
  () => process.exit(0),
  error => { console.error(error); process.exit(1); },
);
