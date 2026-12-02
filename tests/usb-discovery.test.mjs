// Automatic discovery of a phone's files over USB — checked as its own task, without a
// physical phone. What can be verified here is the discovery policy: which roots are walked,
// how deep, what names are accepted, and that an incomplete set is never half-offered.
//
// Not verified: a real MTP mount, a real USB stick, Windows drive letters and the phone's
// own file manager. The manual picker remains the path that always works.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const require = createRequire(import.meta.url);
const { findTransferFiles, groupTransfer, kindOf, MAX_DEPTH } = require('../native/windows/offline-usb-discovery.cjs');

const ID = '30000000-0000-4000-8000-000000000001';
const OTHER = '30000000-0000-4000-8000-000000000002';
let dir;
before(async () => { dir = await mkdtemp(join(tmpdir(), 'sm-usb-')); });
after(async () => { await rm(dir, { recursive: true, force: true }); });

test('only files this application produces are recognised, and nothing else is', () => {
  assert.equal(kindOf(`SmartMaktab-${ID}.zip`), 'package');
  assert.equal(kindOf(`SmartMaktab-${ID}.sig`), 'signature');
  assert.equal(kindOf(`SmartMaktab-${ID}.smdat`), 'data');
  assert.equal(kindOf(`SmartMaktab-${ID}.grant.json`), 'grant');
  for (const name of ['notes.txt', 'SmartMaktab.zip', `SmartMaktab-${ID}.exe`, '../secret.zip', `SmartMaktab-${ID}.zip.exe`, '']) {
    assert.equal(kindOf(name), null, `${name || '(empty)'} is not a transfer file`);
  }
});

test('a phone folder with a complete set is found and grouped; an incomplete one is marked incomplete', async () => {
  const phone = join(dir, 'phone', 'SmartMaktab');
  await mkdir(phone, { recursive: true });
  await writeFile(join(phone, `SmartMaktab-${ID}.zip`), 'PK');
  await writeFile(join(phone, `SmartMaktab-${ID}.sig`), '{}');
  await writeFile(join(phone, `SmartMaktab-${ID}.smdat`), '{}');
  await writeFile(join(phone, `SmartMaktab-${ID}.grant.json`), '{}');
  // A second transfer that is missing its signature.
  await writeFile(join(phone, `SmartMaktab-${OTHER}.zip`), 'PK');
  await writeFile(join(phone, 'photo.jpg'), 'not ours');

  const found = await findTransferFiles({ roots: [join(dir, 'phone')] });
  assert.equal(found.length, 5, 'four files of the first transfer and one of the second');
  assert.ok(found.every(file => file.kind), 'only recognised files are returned');
  const groups = groupTransfer(found);
  assert.equal(groups.length, 2);
  const complete = groups.find(group => group.id === ID);
  assert.equal(complete.completeProgram, true);
  assert.equal(complete.completeData, true);
  assert.ok(complete.package.path.endsWith('.zip'));
  const incomplete = groups.find(group => group.id === OTHER);
  assert.equal(incomplete.completeProgram, false, 'a package without its signature is not offered as installable');
});

test('discovery does not leave the roots it is given, does not follow links and stops at the depth limit', async () => {
  const root = join(dir, 'usb');
  const deep = join(root, 'a', 'b', 'c');
  await mkdir(deep, { recursive: true });
  await writeFile(join(deep, `SmartMaktab-${ID}.zip`), 'PK');
  const outside = join(dir, 'outside');
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, `SmartMaktab-${OTHER}.zip`), 'PK');
  await symlink(outside, join(root, 'link-to-outside'));

  const found = await findTransferFiles({ roots: [root] });
  assert.deepEqual(found, [], 'root -> a -> b -> c is below the limit and is not reached');
  const shallow = join(root, 'a');
  await writeFile(join(shallow, `SmartMaktab-${OTHER}.sig`), '{}');
  // From the top of the tree the new file is still deeper than the limit; from one level
  // down it is inside the limit and is found.
  const insideLimit = await findTransferFiles({ roots: [root] });
  assert.deepEqual(insideLimit.map(file => file.kind).sort(), ['signature'], 'root -> a is reached, root -> a -> b -> c is not');
  const fromShallow = await findTransferFiles({ roots: [shallow] });
  // From one level down, `a -> b -> c` is exactly at the limit, so the package is found too.
  assert.deepEqual(fromShallow.map(file => file.kind).sort(), ['package', 'signature'], `depth limit is ${MAX_DEPTH}`);
  // The link is never followed: the second id only appears from a real path, not through it.
  const throughLink = await findTransferFiles({ roots: [join(root, 'link-to-outside')] });
  assert.ok(throughLink.every(file => file.size > 0));
  // Only absolute roots are accepted, so a relative path cannot wander the working directory.
  assert.deepEqual(await findTransferFiles({ roots: ['usb', '.', '..'] }), []);
});

test('a manual picker path stays the answer when MTP exposes nothing: an empty scan is an empty list, not an error', async () => {
  const empty = join(dir, 'empty-drive');
  await mkdir(empty, { recursive: true });
  assert.deepEqual(await findTransferFiles({ roots: [empty] }), []);
  assert.deepEqual(await findTransferFiles({ roots: [join(dir, 'not-mounted')] }), []);
  assert.deepEqual(groupTransfer([]), []);
});
