#!/usr/bin/env node
'use strict';
// Local out-of-repo Ed25519 trust key generator and verifier for SmartMaktab offline releases.
//
// Security invariants enforced here:
//   1. Two distinct Ed25519 keypairs are generated:
//        (a) Offline Web Package Signing Keypair (signs SmartMaktab-X.Y.Z-Web.zip -> .sig)
//        (b) Offline Grant Signing Keypair (held in Supabase Edge Function `offline-pair` secrets)
//      Neither keypair may share material with the other or with the Android APK JKS keystore.
//   2. Private keys are ONLY written to an output directory strictly OUTSIDE this git repository
//      with 0600 permissions, and are NEVER printed to stdout, committed, or placed on USB.
//   3. `--pin-public` writes ONLY the two Ed25519 SPKI PUBLIC keys into:
//        - native/windows/offline-trust.cjs (`packagePublicKey`, `grantPublicKey`)
//        - shared/offline-trust.mjs (`OFFLINE_GRANT_PUBLIC_KEY`)
//   4. `--verify-pinned` checks whether pinned public keys are valid, distinct Ed25519 SPKI keys.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const WINDOWS_TRUST_PATH = path.join(REPO_ROOT, 'native/windows/offline-trust.cjs');
const SHARED_TRUST_PATH = path.join(REPO_ROOT, 'shared/offline-trust.mjs');

function keyIdFromPublicPem(pem) {
  const der = crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(der).digest('hex');
}

function assertDistinctEd25519PublicKeys(packagePublicPem, grantPublicPem) {
  const pkg = crypto.createPublicKey(packagePublicPem);
  const grt = crypto.createPublicKey(grantPublicPem);
  if (pkg.type !== 'public' || grt.type !== 'public') throw new Error('Expected public keys only');
  if (pkg.asymmetricKeyType !== 'ed25519' || grt.asymmetricKeyType !== 'ed25519') {
    throw new Error('Both offline trust keys must be Ed25519');
  }
  const pkgDer = pkg.export({ type: 'spki', format: 'der' });
  const grtDer = grt.export({ type: 'spki', format: 'der' });
  if (pkgDer.equals(grtDer)) {
    throw new Error('Package signing key and grant signing key must be distinct keypairs');
  }
  return {
    packageKeyId: crypto.createHash('sha256').update(pkgDer).digest('hex'),
    grantKeyId: crypto.createHash('sha256').update(grtDer).digest('hex'),
  };
}

async function assertOutsideRepository(targetDir) {
  const repoReal = await fs.realpath(REPO_ROOT);
  await fs.mkdir(targetDir, { recursive: true, mode: 0o700 });
  const outReal = await fs.realpath(targetDir);
  const rel = path.relative(repoReal, outReal);
  if (!rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel))) {
    throw new Error('Output directory for private keys MUST be outside the SmartMaktab repository');
  }
  return outReal;
}

async function writeExclusiveFile(filePath, content, mode = 0o600) {
  await fs.writeFile(filePath, content, { flag: 'wx', mode });
}

async function pinPublicKeys(packagePublicPem, grantPublicPem) {
  const ids = assertDistinctEd25519PublicKeys(packagePublicPem, grantPublicPem);
  const winContent = [
    "'use strict';",
    '// Pinned Ed25519 PUBLIC keys for offline package verification and offline grant verification.',
    '// Private keys are stored strictly outside this repository.',
    `const packagePublicKey = ${JSON.stringify(packagePublicPem)};`,
    `const grantPublicKey = ${JSON.stringify(grantPublicPem)};`,
    'module.exports = Object.freeze({ packagePublicKey, grantPublicKey });',
    '',
  ].join('\n');
  const sharedContent = [
    '// Pinned Ed25519 PUBLIC key for offline grants (matches OFFLINE_GRANT_SIGNING_PUBLIC_KEY_BASE64).',
    `export const OFFLINE_GRANT_PUBLIC_KEY = ${JSON.stringify(grantPublicPem)};`,
    '',
  ].join('\n');
  await fs.writeFile(WINDOWS_TRUST_PATH, winContent, 'utf8');
  await fs.writeFile(SHARED_TRUST_PATH, sharedContent, 'utf8');
  return ids;
}

async function verifyPinned() {
  const winTrust = require(WINDOWS_TRUST_PATH);
  const sharedText = await fs.readFile(SHARED_TRUST_PATH, 'utf8');
  if (!winTrust.packagePublicKey && !winTrust.grantPublicKey && /OFFLINE_GRANT_PUBLIC_KEY\s*=\s*null/.test(sharedText)) {
    return { pinned: false, valid: true, message: 'Offline public keys are currently unpinned (null).' };
  }
  const ids = assertDistinctEd25519PublicKeys(winTrust.packagePublicKey, winTrust.grantPublicKey);
  if (!sharedText.includes(JSON.stringify(winTrust.grantPublicKey))) {
    throw new Error('shared/offline-trust.mjs does not match native/windows/offline-trust.cjs grantPublicKey');
  }
  return { pinned: true, valid: true, ...ids };
}

async function generateKeys({ outDir, pinPublic = false }) {
  const safeDir = await assertOutsideRepository(outDir);
  const pkgPair = crypto.generateKeyPairSync('ed25519');
  const grantPair = crypto.generateKeyPairSync('ed25519');

  const pkgPrivatePem = pkgPair.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pkgPublicPem = pkgPair.publicKey.export({ type: 'spki', format: 'pem' });
  const grantPrivatePem = grantPair.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const grantPublicPem = grantPair.publicKey.export({ type: 'spki', format: 'pem' });
  const grantPrivateDerB64 = grantPair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  const grantPublicDerB64 = grantPair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const pkgPrivatePemB64 = Buffer.from(pkgPrivatePem, 'utf8').toString('base64');

  const ids = assertDistinctEd25519PublicKeys(pkgPublicPem, grantPublicPem);

  await writeExclusiveFile(path.join(safeDir, 'offline-package-private.pem'), pkgPrivatePem, 0o600);
  await writeExclusiveFile(path.join(safeDir, 'offline-package-public.pem'), pkgPublicPem, 0o644);
  await writeExclusiveFile(path.join(safeDir, 'offline-grant-private.pem'), grantPrivatePem, 0o600);
  await writeExclusiveFile(path.join(safeDir, 'offline-grant-public.pem'), grantPublicPem, 0o644);
  await writeExclusiveFile(
    path.join(safeDir, 'deployment-secrets.env'),
    [
      '# NEVER commit this file or copy it onto a USB transfer stick.',
      '# 1. GitHub Actions repository secret (signs SmartMaktab-X.Y.Z-Web.zip):',
      `OFFLINE_WEB_SIGNING_KEY_BASE64=${pkgPrivatePemB64}`,
      '',
      '# 2. Supabase Edge Function secrets for `offline-pair`:',
      `OFFLINE_GRANT_SIGNING_PRIVATE_KEY_BASE64=${grantPrivateDerB64}`,
      `OFFLINE_GRANT_SIGNING_PUBLIC_KEY_BASE64=${grantPublicDerB64}`,
      '',
    ].join('\n'),
    0o600,
  );

  if (pinPublic) {
    await pinPublicKeys(pkgPublicPem, grantPublicPem);
  }
  return { outDir: safeDir, pinned: pinPublic, ...ids };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--verify-pinned')) {
    const status = await verifyPinned();
    console.log(JSON.stringify(status));
    return;
  }
  const outIdx = args.indexOf('--out-dir');
  const outDir = outIdx >= 0 ? args[outIdx + 1] : null;
  if (!outDir) {
    throw new Error('Usage: node scripts/generate-offline-trust-keys.cjs --out-dir <PATH_OUTSIDE_REPO> [--pin-public] | --verify-pinned');
  }
  const result = await generateKeys({ outDir: path.resolve(outDir), pinPublic: args.includes('--pin-public') });
  console.log(JSON.stringify({
    ok: true,
    outDir: result.outDir,
    pinnedPublicKeys: result.pinned,
    packageKeyId: result.packageKeyId,
    grantKeyId: result.grantKeyId,
  }));
}

if (require.main === module) {
  main().catch(error => {
    console.error(`Trust key error: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { generateKeys, pinPublicKeys, verifyPinned, assertDistinctEd25519PublicKeys, keyIdFromPublicPem };
