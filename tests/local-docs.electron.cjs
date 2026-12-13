'use strict';
// Local Word documents and folders in the real Windows application, across a full quit.
//
// A window reload is not a restart. This test therefore runs the application twice as two
// separate processes:
//
//   1. `tests/helpers/local-docs-first-run.cjs` — opens a cabinet the way
//      native/windows/main.cjs does, seeds a previously saved folder/document record, and quits.
//   2. `tests/helpers/local-docs-second-run.cjs` — a new process, the same profile directory on
//      disk, nothing re-seeded and the cloud blocked. It must preserve the exact folder/document
//      bytes while the retired local/offline pane remains absent.
//
// This file is the parent: it starts a local server for the checkout, starts both processes in
// turn, waits for the first one to exit before starting the second, and fails if either fails.
// It never touches a production account, key or release.
//
// There is no offline package any more: the application runs from a web address and keeps its
// data in the profile on disk (docs/cache-instead-of-offline-package.md). The address is a local
// server, not the live site, so the test does not depend on GitHub Pages or on the internet.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ELECTRON = path.join(ROOT, 'native/windows/node_modules/electron/cli.js');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// CI is a Windows runner where the interpreter may be `python`; the browser job uses the same
// script through `python3`, so try the usual names instead of guessing one.
const PYTHON = process.env.SM_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

function startServer(port) {
  const child = spawn(PYTHON, ['scripts/preview.py', '--port', String(port), '--host', '127.0.0.1'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = [];
  child.stdout.on('data', chunk => output.push(String(chunk)));
  child.stderr.on('data', chunk => output.push(String(chunk)));
  child.log = () => output.join('');
  return child;
}

async function waitForServer(port, child, timeoutMs = 60000) {
  const started = Date.now();
  for (;;) {
    if (child.exitCode !== null) throw new Error(`the local server exited early (${child.exitCode}); set SM_PYTHON if the interpreter has another name\n${child.log()}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/index.html`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return true;
    } catch {}
    if (Date.now() - started > timeoutMs) throw new Error(`the local server did not answer within ${timeoutMs}ms\n${child.log()}`);
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}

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
  const port = await freePort();
  const server = startServer(port);
  try {
    const userData = path.join(dir, 'profile');
    await fsp.mkdir(userData, { recursive: true });
    await waitForServer(port, server);

    const optionsFile = path.join(dir, 'run.json');
    fs.writeFileSync(optionsFile, JSON.stringify({ userData, baseUrl: `http://127.0.0.1:${port}` }));

    // ---- process 1: write, save, quit ------------------------------------------------------
    const first = runProcess('first run', 'tests/helpers/local-docs-first-run.cjs', optionsFile);
    assert.match(first.output, /first run: preserved "Дарси информатика"/, first.output);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'first-run.json'), 'utf8'));
    assert.equal(report.folders.length, 1);
    assert.ok(report.versions >= 1);

    // The profile is on disk, in the application's own userData directory, before run 2 starts.
    const leveldb = await fsp.readdir(path.join(userData, 'Local Storage', 'leveldb')).catch(() => []);
    assert.ok(leveldb.length > 0, 'the documents were written to the profile on disk, not only to memory');

    // ---- process 2: a new process, same profile, no seeding, cloud blocked ------------------
    const second = runProcess('second run', 'tests/helpers/local-docs-second-run.cjs', optionsFile);
    assert.match(second.output, /second run: "Дарси информатика"/, second.output);
    assert.match(second.output, /remained stored with its text/, second.output);

    console.log('Two separate Electron processes: the document and its text survived a full restart');
    console.log(`  first process ${first.seconds.toFixed(1)}s, second process ${second.seconds.toFixed(1)}s`);
    console.log(`  profile on disk: ${leveldb.length} file(s) in Local Storage/leveldb`);
  } finally {
    server.kill('SIGTERM');
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

main().then(
  () => process.exit(0),
  error => { console.error(error); process.exit(1); },
);
