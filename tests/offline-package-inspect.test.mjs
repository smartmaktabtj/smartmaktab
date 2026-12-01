import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { signPackage } = require('../native/windows/offline-package-signature.cjs');
const { inspectSignedPackage } = require('../native/windows/offline-package-inspect.cjs');
const makeKeys = () => generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
});

test('inspects an authenticated complete package without extracting it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-inspect-'));
  try {
    const file = join(dir, 'web.zip'), { privateKey, publicKey } = makeKeys();
    const build = spawnSync('python3', ['scripts/offline-web-package.py', 'build', '--version', '1.2.3', '--output', file], { encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr);
    const envelope = Buffer.from(JSON.stringify(await signPackage(file, privateKey)));
    const bytes = await readFile(file);
    const info = await inspectSignedPackage(bytes, envelope, publicKey);
    assert.equal(info.version, '1.2.3');
    assert.ok(info.files > 100);
    assert.equal(info.sha256.length, 64);
    const pending = inspectSignedPackage(bytes, envelope, publicKey);
    bytes[10] ^= 1;
    assert.equal((await pending).version, '1.2.3'); // caller mutation cannot affect staged bytes
    await assert.rejects(inspectSignedPackage(bytes, envelope, publicKey), /digest/);
    await assert.rejects(inspectSignedPackage(await readFile(file), envelope, makeKeys().publicKey), /Untrusted/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('even signed archives reject invalid entries, traversal and mismatched content', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-hostile-'));
  try {
    const file = join(dir, 'bad.zip'), { privateKey, publicKey } = makeKeys();
    for (const variant of ['traversal', 'duplicate', 'mismatch', 'windows-name']) {
      const py = `
import zipfile, json, hashlib, sys
name = {'traversal':'web/../evil.js','duplicate':'web/index.html','mismatch':'web/index.html','windows-name':'web/shared/CON.js'}[sys.argv[2]]
data = b'hello'
manifest = {'format':'smartmaktab-web-prototype-v1','version':'1.0.0','revision':'0'*40,'files':[{'path':'index.html','size':len(data),'sha256':hashlib.sha256(data).hexdigest()}]}
with zipfile.ZipFile(sys.argv[1],'w') as z:
 z.writestr('manifest.json',json.dumps(manifest))
 z.writestr('web/index.html',b'changed' if sys.argv[2]=='mismatch' else data)
 if sys.argv[2] != 'mismatch': z.writestr(name,b'bad')
`;
      const result = spawnSync('python3', ['-c', py, file, variant], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      const signature = Buffer.from(JSON.stringify(await signPackage(file, privateKey)));
      await assert.rejects(inspectSignedPackage(await readFile(file), signature, publicKey), undefined, variant);
    }
    await writeFile(file, 'not a zip');
    const signature = Buffer.from(JSON.stringify(await signPackage(file, privateKey)));
    await assert.rejects(inspectSignedPackage(await readFile(file), signature, publicKey));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
