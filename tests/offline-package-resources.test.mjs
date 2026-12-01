import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { signPackage } = require('../native/windows/offline-package-signature.cjs');
const { openVerifiedResources } = require('../native/windows/offline-package-resources.cjs');

test('verified offline resources serve only package files, protect bytes and support range requests', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-resources-'));
  try {
    const file = join(dir, 'web.zip');
    const build = spawnSync('python3', ['scripts/offline-web-package.py', 'build', '--version', '1.2.3', '--output', file], { encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr);
    const key = generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const signature = Buffer.from(JSON.stringify(await signPackage(file, key.privateKey)));
    const source = await readFile(file);
    const resources = await openVerifiedResources(source, signature, key.publicKey);
    const root = 'https://smartmaktabtj.github.io/smartmaktab/';
    const page = resources.respond(root + '?lang=tg');
    assert.equal(page.status, 200);
    assert.match(page.headers['Content-Type'], /^text\/html/);
    assert.match(page.body.toString(), /startupShell/);
    const partial = resources.respond(root + 'index.html', 'GET', 'bytes=0-9');
    assert.equal(partial.status, 206);
    assert.equal(partial.body.length, 10);
    assert.equal(partial.headers['Content-Range'], `bytes 0-9/${page.body.length}`);
    assert.equal(resources.respond(root + 'index.html', 'HEAD').body, null);
    assert.equal(resources.respond(root + 'index.html', 'GET', 'bytes=0-1,4-5').status, 416);
    assert.equal(resources.respond(root + 'index.html', 'POST').status, 405);
    assert.equal(resources.respond(root + 'missing.js').status, 404);
    assert.equal(resources.respond('https://evil.example/smartmaktab/index.html'), null);
    assert.equal(resources.respond(root + '%2fetc/passwd'), null);
    assert.equal(resources.respond(root + '../outside'), null);
    const saved = page.body[0]; page.body[0] ^= 255;
    assert.equal(resources.respond(root).body[0], saved);
    source[10] ^= 1;
    await assert.rejects(openVerifiedResources(source, signature, key.publicKey));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
