// The rules of the phone's transfer code that can be checked without a device.
//
// What this does NOT do: run the Java. This sandbox has no JDK that can compile, and pretending
// otherwise would make the whole report untrustworthy. So this file reads the Java source and
// checks the things that are visible in it — the alphabet, the limits, the order of the checks,
// the key rules, the queue's names, the refusal reasons the screen translates — and cross-checks
// them against the JavaScript that writes the file. CI runs the same class for real on the JVM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as envelope from '../../shared/pc-to-phone.mjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const receiver = require('./phone-receiver.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = relative => readFileSync(path.join(ROOT, relative), 'utf8');
const TRANSFER = read('native/android/app/src/main/java/tj/smartmaktab/app/PcPhoneTransfer.java');
const DB = read('native/android/app/src/main/java/tj/smartmaktab/app/SmartMaktabDb.java');
const KEYS = read('native/android/app/src/main/java/tj/smartmaktab/app/KeyRules.java');
const ACTIVITY = read('native/android/app/src/main/java/tj/smartmaktab/app/MainActivity.java');
const UI = read('shared/phone-transfer-ui.mjs');
const TEST = read('tests/java/tj/smartmaktab/app/PcPhoneTransferTest.java');

const problems = [];
const check = (ok, message) => { if (!ok) problems.push(message); };

// 1. The constants that have to agree with the computer, one by one.
check(TRANSFER.includes(`"${envelope.PHONE_ENVELOPE_FORMAT}"`), 'the Android format differs from the computer');
check(TRANSFER.includes(`"${envelope.CODE_ALPHABET}"`), 'the Android code alphabet differs from the computer');
check(TRANSFER.includes(`"${envelope.PHONE_ANSWER_FORMAT}"`), 'the Android answer format differs from the computer');
check(TRANSFER.includes(`int MIN_ITERATIONS = ${envelope.KDF_MIN_ITERATIONS};`), 'the Android minimum key derivation differs');
check(TRANSFER.includes('int MAX_ITERATIONS = 2000000;'), 'the Android maximum key derivation differs');
check(TRANSFER.includes(`int CODE_LENGTH = ${envelope.CODE_LENGTH};`), 'the Android code length differs');
check(TRANSFER.includes(`long MAX_FILE_BYTES = 12L * 1024L * 1024L;`) && envelope.MAX_ENVELOPE_BYTES === 12 * 1024 * 1024, 'the file size limit differs');
check(receiver.CODE_ALPHABET === envelope.CODE_ALPHABET, 'the Node stand-in of the phone differs in the alphabet');
check(receiver.FORMAT === envelope.PHONE_ENVELOPE_FORMAT, 'the Node stand-in of the phone differs in the format');

// 2. Every refusal the phone can give has a sentence on the screen, in both languages, and the
//    sentences do not invent a reason the phone cannot give.
const reasonsInJava = new Set([...TRANSFER.matchAll(/Acceptance\.fail\("([a-z_]+)"\)/g)].map(match => match[1]));
for (const reason of reasonsInJava) {
  const ru = new RegExp(`\\n\\s+${reason}: `);
  check(ru.test(UI), `the screen has no Russian sentence for ${reason}`);
  check((UI.match(new RegExp(`\\n\\s+${reason}: `, 'g')) || []).length === 2, `the screen is missing a Tajik or Russian sentence for ${reason}`);
}

// 3. The order of the checks is the same as on the computer; this is what makes a refusal mean
//    the same thing on both sides.
const order = ['unknown_format', 'unknown_version', 'unsupported_cipher', 'weak_kdf', 'invalid_scope', 'scope_mismatch', 'invalid_code', 'damaged', 'cannot_open', 'no_documents', 'invalid_document', 'invalid_hash'];
const positions = order.map(reason => TRANSFER.indexOf(`"${reason}"`));
check(positions.every(position => position >= 0), 'a refusal reason is missing from the Android class');
check(JSON.stringify(positions) === JSON.stringify([...positions].sort((a, b) => a - b)), 'the Android checks are not in the computer\'s order');

// 4. The store accepts exactly the keys the queue uses, and refuses anything else.
const queueSlotSample = `smartmaktab.phone.queue.1.pending.${'a'.repeat(8)}.school-teacher.${'c'.repeat(8)}.doc-1`;
check(/smartmaktab\\\\\.phone\\\\\.queue\\\\\.1/.test(KEYS), 'the key rules do not mention the transfer queue');
check(/\[A-Za-z0-9\._:\-\]\{1,480\}/.test(KEYS), 'the queue key limit changed');
check(KEYS.includes('validRoute'), 'the route rule disappeared');
check(DB.includes('KeyRules.valid(key)'), 'the store no longer uses the key rules');
check(DB.includes('KeyRules.validRoute(route)'), 'the store no longer uses the route rules');
check(queueSlotSample.length < 480, 'a real queue key fits the rule');

// 5. The screen and the bridge speak the same four calls and nothing else.
for (const call of ['pickTransferFile', 'acceptTransferFile', 'sendPending', 'saveAnswerFile']) {
  check(UI.includes(`native.${call}(`), `the screen does not call ${call}`);
  check(ACTIVITY.includes(`public String ${call}(`) || ACTIVITY.includes(`public boolean ${call}(`), `the Android bridge does not expose ${call}`);
}
check(ACTIVITY.includes('"SmartMaktabPhoneTransfer"'), 'the bridge is not registered under the name the screen uses');
check(ACTIVITY.includes('PhoneTransferBridge'), 'the bridge class is missing');
// Every public method of the bridge starts from `allowed()`, which is the origin check.
const bridgeBody = ACTIVITY.slice(ACTIVITY.indexOf('private final class PhoneTransferBridge'), ACTIVITY.indexOf('private final class SqliteBridge'));
const bridgeMethods = [...bridgeBody.matchAll(/@JavascriptInterface public \w+ (\w+)\(/g)].map(match => match[1]);
check(bridgeMethods.length >= 5, 'the bridge exposes fewer calls than expected');
check(/private boolean allowed\(\)\{return trustedOrigin/.test(bridgeBody), 'the origin check is not the first condition');
for (const method of bridgeMethods.filter(name => name !== 'available')) {
  const start = bridgeBody.indexOf(`public String ${method}(`) >= 0 ? bridgeBody.indexOf(`public String ${method}(`) : bridgeBody.indexOf(`public boolean ${method}(`);
  const body = bridgeBody.slice(start, start + 400);
  check(body.includes('allowed()'), `${method} does not check the origin before doing anything`);
}
check(ACTIVITY.includes('TRANSFER_NAME'), 'the file name of a transfer is not checked before reading');
check(ACTIVITY.includes('displayName(uri)'), 'the chosen file is read without checking its name');

// 6. The answer the computer reads is the answer the phone writes: same fields, same names.
for (const field of ['transferId', 'accepted', 'refused', 'scope']) {
  check(TRANSFER.includes(`"${field}"`), `the Android answer is missing ${field}`);
  check(UI.includes(`${field}`), `the screen ignores ${field}`);
}
const answerSample = envelope.buildPhoneAnswer({
  scope: { userId: 'c0000000-0000-4000-8000-000000000005', organizationId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', cabinetId: 'school-teacher' },
  transferId: 'tr-1',
  accepted: [{ clientDocId: 'doc-1', serverDocumentId: 'srv-1', revision: 1, contentHash: 'abcdef0123456789' }],
});
check(answerSample.ok && answerSample.answer.format === envelope.PHONE_ANSWER_FORMAT, 'the computer cannot build an answer file');
check(JSON.stringify(Object.keys(answerSample.answer)) === JSON.stringify(['format', 'transferId', 'scope', 'accepted', 'refused', 'answeredAt']), 'the answer file changed shape');

// 7. The JVM test itself: it exists, it is pointed at a file the computer wrote, and it names the
//    same account ids the fixture writer uses.
const fixtures = read('tests/helpers/write-transfer-fixtures.mjs');
check(/11111111-2222-4333-8444-555555555555/.test(TEST) && /11111111-2222-4333-8444-555555555555/.test(fixtures), 'the JVM test and the fixture writer disagree about the account');
check(/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/.test(TEST) && /aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/.test(fixtures), 'the JVM test and the fixture writer disagree about the school');


// 8. Nothing in the phone path uses a plain HTTP address.
check(!/http:\/\//.test(TRANSFER), 'the transport mentions plain http');
check(TRANSFER.includes('https_required'), 'the transport does not insist on https');

// 9. Android online -> offline -> online routing and version coherence.
const ROUTING = read('native/android/app/src/main/java/tj/smartmaktab/app/WebAssetRouting.java');
const ROUTING_TEST = read('tests/java/tj/smartmaktab/app/WebAssetRoutingTest.java');
check(ACTIVITY.includes('new WebAssetRouting(hasBundledWeb(),hasNetwork())'), 'MainActivity does not initialize WebAssetRouting');
check(ACTIVITY.includes('registerDefaultNetworkCallback'), 'MainActivity does not listen for connectivity restoration');
check(ACTIVITY.includes('unregisterNetworkCallback'), 'MainActivity does not clean up NetworkCallback on destroy');
check(ACTIVITY.includes('WebAssetRouting.probeLiveManifest(LIVE_MANIFEST'), 'MainActivity does not probe live origin reachability');
check(ACTIVITY.includes('webRouting.onInterceptRequest('), 'MainActivity shouldInterceptRequest does not use WebAssetRouting');
check(!ACTIVITY.includes('deleteAllData'), 'MainActivity must never wipe WebStorage during mode transitions');
check(ROUTING.includes('activePageSource = desiredSource;') && ROUTING.includes('if (isMainFrame)'), 'WebAssetRouting must pin activePageSource per main-frame navigation');
check(ROUTING.includes('setInstanceFollowRedirects(false)'), 'WebAssetRouting probe must reject captive-portal redirects');
check(ROUTING_TEST.includes('testOnlineToOfflineToOnlineCycle') && ROUTING_TEST.includes('testUnreachableSiteWithActiveNetworkAndRecovery'), 'WebAssetRoutingTest must cover online-offline-online and unreachable live host');

if (problems.length) {
  for (const problem of problems) console.error(`FAILED: ${problem}`);
  process.exit(1);
}
console.log(`java rules: ${9} groups checked, ${order.length} refusal reasons, ${reasonsInJava.size} sentences in two languages`);
