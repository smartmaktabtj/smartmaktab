// Files for the JVM test of the phone side, written by the real computer code.
//
// The Android class must open a file that `shared/pc-to-phone.mjs` actually wrote — not a file
// this repository crafted to match its own parser. So the fixtures are built here, by the same
// code the cabinet runs, and the JVM test is given their paths and the codes from the screens.
//
// Usage: node tests/helpers/write-transfer-fixtures.mjs <directory>
// Writes first.smphone.json / .code, second.*, foreign.* and prints nothing on success.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildEnvelope } from '../../shared/pc-to-phone.mjs';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node tests/helpers/write-transfer-fixtures.mjs <directory>');
  process.exit(2);
}

// The same ids the JVM test names, so the two views of the fixture agree.
const OWNER = '11111111-2222-4333-8444-555555555555';
const OTHER_ACCOUNT = '99999999-8888-4777-8666-555555555555';
const SCHOOL = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function hash(text) {
  let a = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return a.toString(16).padStart(8, '0').repeat(2);
}

function store(scope, documents) {
  const at = '2026-12-01T09:00:00.000Z';
  return {
    format: 'smartmaktab.offline-docs.v1',
    version: 2,
    scope: { ...scope },
    folders: [],
    versions: [],
    remote: [],
    updatedAt: at,
    documents: documents.map((doc, index) => ({
      id: doc.id,
      title: doc.title,
      html: doc.html,
      contentHash: hash(doc.html),
      revision: 0,
      createdAt: at,
      updatedAt: at,
      order: index,
    })),
  };
}

mkdirSync(dir, { recursive: true });
const scope = { userId: OWNER, organizationId: SCHOOL, cabinetId: 'school-teacher' };

const first = await buildEnvelope({
  store: store(scope, [{ id: 'doc-1', title: 'Дарси 1', html: '<p>матини телефон</p>' }]),
  scope,
  deviceLabel: 'Windows',
  transferId: 'fixture-first-transfer',
});
const second = await buildEnvelope({
  store: store(scope, [{ id: 'doc-2', title: 'Дарси 2', html: '<p>дуюм</p>' }]),
  scope,
  deviceLabel: 'Windows',
  transferId: 'fixture-second-transfer',
});
// A second file for the same account and the same position: it lets the JVM test prove that a
// payload cannot be moved under another file's header even when the code and the scope match.
const third = await buildEnvelope({
  store: store(scope, [{ id: 'doc-4', title: 'Дарси 4', html: '<p>сеюм</p>' }]),
  scope,
  deviceLabel: 'Windows',
  transferId: 'fixture-third-transfer',
});
const foreign = await buildEnvelope({
  store: store({ ...scope, userId: OTHER_ACCOUNT }, [{ id: 'doc-3', title: 'Дарси 3', html: '<p>чужой</p>' }]),
  scope: { ...scope, userId: OTHER_ACCOUNT },
  deviceLabel: 'Windows',
  transferId: 'fixture-foreign-transfer',
});

for (const [name, built] of [['first', first], ['second', second], ['third', third], ['foreign', foreign]]) {
  if (!built.ok) {
    console.error(`the computer could not build the ${name} fixture: ${built.reason}`);
    process.exit(1);
  }
  writeFileSync(path.join(dir, `${name}.smphone.json`), built.bytes, 'utf8');
  writeFileSync(path.join(dir, `${name}.code`), built.code, 'utf8');
}
console.log(`transfer fixtures written to ${dir}`);
