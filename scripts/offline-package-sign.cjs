#!/usr/bin/env node
'use strict';
// Prototype release signing CLI. Private keys must be stored outside the checkout.
const fs = require('node:fs/promises');
const path = require('node:path');
const { signPackage, verifyPackage, MAX_SIGNATURE_BYTES } = require('../native/windows/offline-package-signature.cjs');

async function main() {
  const [command, pkg, keyPath, sigPath] = process.argv.slice(2);
  if (!['sign', 'verify'].includes(command) || !pkg || !keyPath || !sigPath || process.argv.length !== 6) {
    throw new Error('Usage: node scripts/offline-package-sign.cjs sign|verify PACKAGE KEY_PEM SIGNATURE_JSON');
  }
  if (command === 'sign') {
    const realKey = await fs.realpath(keyPath);
    const root = await fs.realpath(path.join(__dirname, '..'));
    const relative = path.relative(root, realKey);
    if (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)) throw new Error('Private signing key must be outside the repository');
    const key = await fs.readFile(realKey);
    if (key.length > 16384) throw new Error('Key file too large');
    const envelope = await signPackage(pkg, key);
    // Refuse overwrites and do not publish partial signatures.
    const temporary = `${sigPath}.${process.pid}.part`;
    try {
      await fs.writeFile(temporary, JSON.stringify(envelope) + '\n', { flag: 'wx', mode: 0o600 });
      await fs.link(temporary, sigPath);
    } finally { await fs.unlink(temporary).catch(() => {}); }
    console.log('Package signature created; private key was not included.');
  } else {
    const [key, stat] = await Promise.all([fs.readFile(keyPath), fs.stat(sigPath)]);
    if (key.length > 16384 || stat.size < 1 || stat.size > MAX_SIGNATURE_BYTES) throw new Error('Key or signature too large');
    const result = await verifyPackage(pkg, await fs.readFile(sigPath), key);
    console.log(`Signature verified using provided public key: ${result.keyId}`);
  }
}
main().catch(error => { console.error(`Signature error: ${error.message}`); process.exitCode = 1; });
