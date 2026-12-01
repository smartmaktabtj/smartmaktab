import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createRequire } from 'node:module';
const { signPackage, verifyPackage } = createRequire(import.meta.url)('../native/windows/offline-package-signature.cjs');

const script = 'scripts/offline-web-package.py';
function run(...args) { return spawnSync('python3', [script, ...args], { encoding: 'utf8' }); }
const sha = b => createHash('sha256').update(b).digest('hex');

test('offline web prototype is reproducible, bounded and rejects altered or unexpected files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-offline-package-'));
  try {
    const one = join(dir, 'one.zip'), two = join(dir, 'two.zip'), bad = join(dir, 'bad.zip');
    const result = run('build', '--version', '1.2.3', '--output', one);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /NOT SIGNED OR TRUSTED/);
    const second = run('build', '--version', '1.2.3', '--output', two);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(sha(await readFile(one)), sha(await readFile(two)));
    assert.equal(run('verify', one).status, 0);
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const signature = Buffer.from(JSON.stringify(await signPackage(one, privateKey)));
    await verifyPackage(one, signature, publicKey);
    assert.notEqual(run('build', '--version', '../1', '--output', two).status, 0);
    const mutate = spawnSync('python3', ['-c', `
import zipfile, sys
with zipfile.ZipFile(sys.argv[1]) as source, zipfile.ZipFile(sys.argv[2], 'w') as out:
 for item in source.infolist():
  data=source.read(item)
  if item.filename == 'web/index.html': data += b'altered'
  out.writestr(item, data)
`, one, bad], { encoding: 'utf8' });
    assert.equal(mutate.status, 0, mutate.stderr);
    assert.notEqual(run('verify', bad).status, 0);
    await assert.rejects(verifyPackage(bad, signature, publicKey), /digest/);
    const extra = spawnSync('python3', ['-c', `
import zipfile, sys
with zipfile.ZipFile(sys.argv[1]) as source, zipfile.ZipFile(sys.argv[2], 'w') as out:
 for item in source.infolist(): out.writestr(item, source.read(item))
 out.writestr('web/../../evil', 'bad')
`, one, bad], { encoding: 'utf8' });
    assert.equal(extra.status, 0, extra.stderr);
    assert.notEqual(run('verify', bad).status, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
