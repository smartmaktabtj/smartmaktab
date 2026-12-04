// The three implementations of the transfer have to agree, or a file written by one is refused
// by another for the wrong reason — and a refused file is exactly what a person would report as
// "the phone does not open it".
//
// There are three:
//   * shared/pc-to-phone.mjs        — writes the file on the computer, reads the answer;
//   * native/.../PcPhoneTransfer.java — opens the file on the phone, sends, writes the answer;
//   * tests/helpers/phone-receiver.cjs — the same logic in Node, used by the end-to-end test.
//
// The first and the third are executable here; the second is not (it needs a device), so this
// test compares its source text instead: the constants, the order of the checks and the fields
// of the authenticated header. When somebody changes one side, this fails and says which.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as envelope from '../shared/pc-to-phone.mjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const receiver = require('./helpers/phone-receiver.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JAVA = readFileSync(path.join(ROOT, 'native/android/app/src/main/java/tj/smartmaktab/app/PcPhoneTransfer.java'), 'utf8');
const NODE = readFileSync(path.join(ROOT, 'shared/pc-to-phone.mjs'), 'utf8');

test('the format, the version and the alphabet are the same on the computer, the phone and the test', () => {
  assert.equal(receiver.FORMAT, envelope.PHONE_ENVELOPE_FORMAT);
  assert.equal(receiver.CODE_ALPHABET, envelope.CODE_ALPHABET);
  assert.equal(receiver.CODE_LENGTH, envelope.CODE_LENGTH);
  for (const value of [
    `"${envelope.PHONE_ENVELOPE_FORMAT}"`,
    `"${envelope.CODE_ALPHABET}"`,
    `int CODE_LENGTH = ${envelope.CODE_LENGTH};`,
    `int MIN_ITERATIONS = ${envelope.KDF_MIN_ITERATIONS};`,
    `int VERSION = ${envelope.PHONE_ENVELOPE_VERSION};`,
    `"${envelope.PHONE_ANSWER_FORMAT}"`,
  ]) {
    assert.ok(JAVA.includes(value), `the Android class is missing ${value}`);
  }
  assert.equal(envelope.CODE_ALPHABET.length, 32, 'a 32-letter alphabet keeps the modulo unbiased');
  assert.equal(new Set(envelope.CODE_ALPHABET).size, 32, 'and has no repeated letter');
  // 0 and O are out (a digit and a letter that look alike), 1 and L are out. I stays: it is the
  // only capital that is a plain bar, and the digits start at 2, so there is nothing to confuse
  // it with. The test says exactly that instead of "no suspicious letters".
  assert.equal(/[01OL]/.test(envelope.CODE_ALPHABET), false, 'no pair that is read as the other');
  assert.equal(/[2-9]/.test(envelope.CODE_ALPHABET), true, 'the digits start at 2');
});

test('the header that is authenticated is the same list of fields, in the same order', () => {
  // The computer.
  const header = {
    format: envelope.PHONE_ENVELOPE_FORMAT, version: 2, cipher: 'AES-256-GCM', kdf: 'PBKDF2-HMAC-SHA256',
    iterations: 210000, salt: 'c2FsdA==', transferId: 'tr1', createdAt: 1767000000000,
    scope: { userId: 'c0000000-0000-4000-8000-000000000005', organizationId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', cabinetId: 'school-teacher' },
  };
  const expected = Buffer.from(envelope.headerBytes(header)).toString('utf8').split('\n');
  // The phone.
  const javaFields = JAVA.slice(JAVA.indexOf('static byte[] headerBytes'), JAVA.indexOf('private static byte[] deriveKey'));
  const javaOrder = [...javaFields.matchAll(/header\.getString\("(\w+)"\)|header\.getInt\("(\w+)"\)|header\.getLong\("(\w+)"\)|scope\.getString\("(\w+)"\)/g)]
    .map(match => match[1] || match[2] || match[3] || match[4]);
  assert.deepEqual(javaOrder, ['format', 'version', 'cipher', 'kdf', 'iterations', 'salt', 'transferId', 'createdAt', 'userId', 'organizationId', 'cabinetId']);
  assert.equal(expected.length, javaOrder.length, 'one line per field');
  // The test double.
  assert.equal(Buffer.from(receiver.headerBytes(header)).toString('utf8'), expected.join('\n'));
});

test('the checks happen in the same order, so a refusal means the same thing on both sides', () => {
  // The first occurrence of each answer, in the order the checks run. `invalid_scope` and
  // `scope_mismatch` appear twice on purpose: once for the readable header (an early refusal,
  // before the code is even asked for) and once for the scope inside the ciphertext.
  const order = ['unknown_format', 'unknown_version', 'unsupported_cipher', 'weak_kdf', 'invalid_scope', 'scope_mismatch', 'invalid_code', 'damaged', 'cannot_open', 'no_documents', 'invalid_document', 'invalid_hash'];
  const javaPositions = order.map(reason => JAVA.indexOf(`"${reason}"`));
  for (const [index, position] of javaPositions.entries()) {
    assert.ok(position >= 0, `the Android class never answers ${order[index]}`);
  }
  const ascending = [...javaPositions].sort((a, b) => a - b);
  assert.deepEqual(javaPositions, ascending, 'the Android checks run in this order');
  // The computer's comments mention some of these words earlier than the code does, so its order
  // is read from the executable lines only.
  // The order is read from the one function that reads a transfer file: the answer reader later
  // in the file uses the same words for its own checks, and comparing both would be comparing a
  // function with itself.
  const start = NODE.indexOf('export async function readEnvelope');
  const end = NODE.indexOf('export function applyPhoneAnswer');
  const nodeCode = NODE.slice(start, end).split('\n').filter(line => !line.trim().startsWith('//') && !line.trim().startsWith('*')).join('\n');
  const nodePositions = order.map(reason => nodeCode.indexOf(`'${reason}'`));
  for (const position of nodePositions) assert.ok(position >= 0, 'the computer answers every one of these');
  assert.deepEqual(nodePositions, [...nodePositions].sort((a, b) => a - b), 'and so do the computer checks');
});

test('the retry token is computed the same way on both sides, including for non-Latin text', async () => {
  const { syncTokenFor } = await import('../shared/local-docs-sync.mjs');
  const cases = [
    ['doc-1', 'abcdef0123456789', 0],
    ['Дарси 1', '0123456789abcdef', 3],
    ['doc-2', 'ffffffffffffffff', 12],
  ];
  for (const [clientDocId, contentHash, baseRevision] of cases) {
    const expected = syncTokenFor({ documentId: clientDocId, contentHash, baseRevision });
    assert.equal(receiver.token(clientDocId, contentHash, baseRevision), expected, `the same token for ${clientDocId}`);
  }
  // The Android code multiplies in 32 bits and hashes the seed the same way; its formula is
  // checked on the JVM with these very values (tests/java/.../PcPhoneTransferTest.java), and the
  // shape of the call is checked here so a silent drift is caught in review.
  assert.ok(JAVA.includes('long h1 = 0x811c9dc5L, h2 = 0x01000193L;'), 'the same seeds as the computer');
  assert.ok(JAVA.includes('0x01000193L') && JAVA.includes('0x85ebca6bL'), 'the same multipliers as Math.imul');
  assert.ok(JAVA.includes('seed.charAt(i)'), 'UTF-16 code units, like a JavaScript string');
});

test('a file written by the real computer code opens with the real check of the phone', async () => {
  const scope = { userId: 'c0000000-0000-4000-8000-000000000005', organizationId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', cabinetId: 'school-teacher' };
  const store = {
    format: 'smartmaktab.offline-docs.v1', version: 2, scope, folders: [], versions: [], remote: [],
    updatedAt: '2026-12-01T09:00:00.000Z',
    documents: [{ id: 'doc-1', title: 'Дарси', html: '<p>матн</p>', contentHash: 'abcdef0123456789', revision: 0, createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z', order: 0 }],
  };
  const built = await envelope.buildEnvelope({ store, scope });
  assert.equal(built.ok, true);
  const phone = receiver.createPhoneReceiver();
  const accepted = phone.accept(built.bytes, built.code, scope);
  assert.equal(accepted.ok, true, `the phone reads the computer's file: ${accepted.reason || ''}`);
  assert.equal(accepted.queued, 1);
  assert.equal(phone.accept(built.bytes, built.code, scope).duplicate, true, 'and the same file twice is not queued twice');
  // The computer agrees about what it wrote.
  const readBack = await envelope.readEnvelope(built.bytes, { code: built.code, scope });
  assert.equal(readBack.ok, true);
  assert.equal(readBack.transferId, built.transferId);
});
