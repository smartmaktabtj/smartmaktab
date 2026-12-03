// The Android durable store is a flat `kv_store` table. A scope-bound key has to survive
// that store: the bridge and the validator must accept it, and an older build must keep
// reading the legacy key. There is no JVM test harness in this repository (`native/android`
// has no `src/test` and CI only compiles the sources), so this test guards the two things
// that can silently break: the key rule in the Java source and the shape of a scoped key.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { commitScopedWrite, parseScopedRecord, scopedKeyFor } from '../shared/offline-scope-store.mjs';

const javaSource = readFileSync(new URL('../native/android/app/src/main/java/tj/smartmaktab/app/SmartMaktabDb.java', import.meta.url), 'utf8');
// The rules themselves moved to one small class so they can be tested without a device; the
// store is now a caller of them. This test reads them where they are, and checks that the store
// really uses them — a copy of a rule that the store ignores would be worse than no rule.
const keyRulesSource = readFileSync(new URL('../native/android/app/src/main/java/tj/smartmaktab/app/KeyRules.java', import.meta.url), 'utf8');

function memoryStore() {
  const data = new Map();
  return {
    data,
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: key => { data.delete(key); },
    get length() { return data.size; },
    key: index => [...data.keys()][index] ?? null,
  };
}

test('the Android key validator accepts the longest scope-bound key and still rejects junk', () => {
  const quoted = name => {
    const match = new RegExp(`private static final Pattern ${name} = Pattern[.]compile[(]"(.*)"[)];`).exec(keyRulesSource);
    assert.ok(match, `${name} is declared`);
    return JSON.parse(`"${match[1]}"`); // the Java literal is already escaped
  };
  assert.match(javaSource, /KeyRules\.valid\(key\)/, 'the store uses the shared rule, not a copy of it');
  // The store implements `PcPhoneTransfer.Store`, so its four methods have to be public: a
  // package-private method cannot implement an interface method, even in one package. CI found
  // this once; this line is why it does not come back.
  for (const signature of [
    'public synchronized String getItem(String key)',
    'public synchronized boolean setItem(String key, String value)',
    'public synchronized boolean removeItem(String key)',
    'public synchronized java.util.List<String> keysStartingWith(String prefix)',
  ]) {
    assert.ok(javaSource.includes(signature), `the store declares the interface method public: ${signature}`);
  }
  assert.match(javaSource, /implements PcPhoneTransfer\.Store/, 'the store is the queue\'s store');
  assert.match(javaSource, /KeyRules\.validRoute\(route\)/, 'the store uses the shared route rule');
  const legacyPattern = new RegExp(`^${quoted('LEGACY')}$`);
  const scopedPattern = new RegExp(`^${quoted('SCOPED')}$`);
  const validKey = key => (key.startsWith('smartmaktab.v2.') ? scopedPattern.test(key) : legacyPattern.test(key));

  const scope = {
    userId: '33333333-3333-4333-8333-33333333300a',
    organizationId: '11111111-1111-4111-8111-111111111001',
    cabinetId: 'school-teacher',
  };
  const legacyKey = `smartmaktab.demo.teacher.v1.${scope.organizationId}`;
  const scopedKey = scopedKeyFor(scope, legacyKey);
  assert.ok(scopedKey.length > 128, 'a scoped key is longer than a legacy key');
  assert.equal(validKey(legacyKey), true, 'an older legacy key is still accepted');
  assert.equal(validKey(scopedKey), true, 'the Android store accepts the scoped key it is asked to keep');
  // The validator is about the name of a record, not about loosening the rule.
  assert.equal(validKey('smartmaktab.v2.../etc/passwd'), false);
  assert.equal(validKey(`smartmaktab.v2.${'x'.repeat(600)}`), false);
  assert.equal(validKey(`smartmaktab.demo.${'x'.repeat(200)}`), false, 'legacy keys stay inside 128 characters');
  // The bridge passes the key straight to the store, so it has to reach the validator.
  const activity = readFileSync(new URL('../native/android/app/src/main/java/tj/smartmaktab/app/MainActivity.java', import.meta.url), 'utf8');
  assert.match(activity, /public boolean setItem\(String key,String value\)\{[^}]*smartDb\.setItem\(key,value\)/);
  assert.match(activity, /public String getItem\(String key\)\{[^}]*smartDb\.getItem\(key\)/);
});

test('a scoped record survives the flat Android store and the legacy row stays readable', async () => {
  const store = memoryStore();
  const scope = { userId: '33333333-3333-4333-8333-33333333300a', organizationId: '11111111-1111-4111-8111-111111111001', cabinetId: 'school-teacher' };
  const legacyKey = `smartmaktab.demo.teacher.v1.${scope.organizationId}`;
  const value = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
  const written = await commitScopedWrite({ storage: store, scope, legacyKey, value });
  assert.equal(written.ok, true);
  // The store is flat: one row per key, and both keys are rows.
  assert.equal(store.data.size, 2);
  assert.equal(store.getItem(legacyKey), value, 'an older build finds its key in the same table');
  const record = parseScopedRecord(store.getItem(written.key));
  assert.equal(record.data, value);
  // Reading one scope never returns the other scope row.
  const other = await commitScopedWrite({ storage: store, scope: { ...scope, userId: '33333333-3333-4333-8333-33333333300b' }, legacyKey, value: '{"teaching":[]}' });
  assert.equal(other.ok, true);
  assert.equal(store.data.size, 3, 'two accounts keep two separate rows beside the shared legacy key');
});
