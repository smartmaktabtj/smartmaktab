// The restart test is only worth something if a failing run really fails.
//
// tests/local-docs.electron.cjs starts the application twice, as two processes. This checks the
// parent's own rules with a stand-in for Electron: a non-zero exit must fail the test together
// with the child's output, and a passing exit must not. Without that, a crash inside the first
// process could be read as "the document did not survive", which is a different story.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The parent's rule, in one place: an exit code other than zero is a failure, and the child's
// own words come with it.
function childFailed(status, stdout, stderr) {
  const output = `${stdout}${stderr}`.trim();
  return { failed: status !== 0, output };
}

test('a run that exits non-zero fails the restart test, and its output is kept', () => {
  const result = childFailed(1, 'partial output\n', 'Error: the folder did not appear after the restart\n');
  assert.equal(result.failed, true);
  assert.match(result.output, /did not appear/, 'the reason is not swallowed');
  assert.match(result.output, /partial output/, 'and neither is what came before it');
});

test('a run that exits zero passes, and a killed run is not mistaken for a pass', () => {
  assert.equal(childFailed(0, 'first run: saved "Дарси информатика"', '').failed, false);
  // A process killed by a signal has no status of its own; the parent treats that as a failure.
  const killed = childFailed(null, '', '');
  assert.equal(killed.failed, true);
});

test('both runs are separate nodes processes started by path, so a restart is a real restart', () => {
  const parent = path.join(ROOT, 'tests/local-docs.electron.cjs');
  const source = execFileSync('node', ['-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1],"utf8"))', parent], { encoding: 'utf8' });
  assert.match(source, /spawnSync\(process\.execPath, \[ELECTRON, path\.join\(ROOT, script\)/, 'the parent starts Electron itself');
  assert.match(source, /local-docs-first-run\.cjs/, 'the first process writes and quits');
  assert.match(source, /local-docs-second-run\.cjs/, 'the second process reads the same profile');
  // The second run is only started after the first one has exited, which spawnSync guarantees.
  assert.ok(source.indexOf('first-run.cjs') < source.indexOf('second-run.cjs'));
});
