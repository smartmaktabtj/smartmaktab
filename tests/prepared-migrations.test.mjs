// Checks the prepared, NOT applied migration for the license end boundary.
//
// The prepared file lives in supabase/prepared-migrations/ so that nothing applies it by
// accident: every file in supabase/migrations/ runs automatically in the test boot and in a
// normal deploy. This test boots the real migrations, then applies the prepared file *inside
// the in-memory test database only* and checks what it would change. It never touches
// production, and it fails if the prepared file ever appears among the applied migrations.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const PREPARED_DIR = path.join(ROOT, 'supabase/prepared-migrations');
const PREPARED = path.join(PREPARED_DIR, '20261201000100_license_status_strict_end_boundary.sql');

// The same auth preamble the other database tests use, taken from their source so there is one
// copy of it in the repository.
function preamble() {
  const source = readFileSync(path.join(ROOT, 'tests/stage5-payments-import.test.mjs'), 'utf8');
  const marker = 'const PREAMBLE_SQL =';
  const start = source.indexOf(marker) + marker.length;
  // eslint-disable-next-line no-eval
  return eval(source.slice(start, source.indexOf('`;', start) + 2).trim());
}

async function boot() {
  const db = new PGlite();
  await db.exec(preamble());
  const applied = readdirSync(MIGRATIONS).filter(file => file.endsWith('.sql')).sort();
  for (const file of applied) {
    const sql = readFileSync(path.join(MIGRATIONS, file), 'utf8')
      .replace(/^create extension if not exists pgcrypto.*$/gim, '-- pgcrypto skipped in pglite');
    await db.exec(sql);
  }
  return { db, applied };
}

const uid = n => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rows = (db, sql, args = []) => db.query(sql, args).then(r => r.rows);

async function asUser(db, n, fn) {
  await db.query('select set_config($1,$2,false)', ['request.jwt.claims', JSON.stringify({ sub: uid(n), role: 'authenticated' })]);
  await db.exec('set role authenticated');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}

test('the prepared boundary migration is not applied automatically and is only applied here', async () => {
  const { db, applied } = await boot();
  // Nothing named PREPARED_ (or living in the prepared folder) may be in the applied list.
  assert.deepEqual(applied.filter(f => f.startsWith('PREPARED_') || f.includes('strict_end_boundary')), []);

  await db.exec(`insert into auth.users(id,email) values ('${uid(1)}','dev@example.test'),('${uid(5)}','teacher@example.test')`);
  await db.exec(`insert into smartmaktab_private.platform_developers(user_id) values ('${uid(1)}')`);
  const org = (await asUser(db, 1, () => rows(db, "select public.admin_upsert_organization('Школа','school',null,null,'Суғд','Хуҷанд','901') id")))[0].id;
  await asUser(db, 1, () => rows(db, "select public.admin_assign_membership($1,$2,'teacher')", [uid(5), org]));
  // The personal schedule is out of the way, so the school contract is what answers.
  await db.exec(`update public.school_memberships set subscription_status='expired', subscription_expires_at=now() - interval '1 day' where user_id='${uid(5)}'`);

  // `now()` is the transaction time, so ending the contract exactly at `now()` and reading the
  // status in the same transaction is a true equality, not "a moment later".
  async function boundaryAtEnd() {
    await db.exec('begin');
    try {
      await asUser(db, 1, () => rows(db, "select public.admin_set_license($1,'active','annual',now(),30,'x')", [org]));
      return (await asUser(db, 5, () => rows(db, 'select public.get_license_status($1) s', [org])))[0].s;
    } finally {
      await db.exec('rollback');
    }
  }

  const liveDefinition = (await rows(db, "select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='get_license_status'"))[0].d;
  // The live definition decides a personal subscription strictly already...
  assert.match(liveDefinition, /now\(\) < m\.subscription_expires_at/, 'the personal period already ends strictly');
  // ...but it no longer reads the school contract at all. That is the gap this file is about.
  assert.doesNotMatch(liveDefinition, /lic\.expires_at/, 'the school contract is not decided by the live function');

  const before = await boundaryAtEnd();
  // Today the school contract is not consulted at all, so even a contract ending right now is
  // answered by the personal schedule, which has run out: the member is refused.
  assert.deepEqual([before.effective_status, before.access_allowed, before.plan_code], ['expired', false, 'personal_1m']);

  // The bug is bigger than the end instant. With a school contract paid for a year and a teacher
  // whose personal schedule has lapsed, the server refuses access: the paid contract does not
  // reach the member at all. That is today's production behaviour, and it is what the prepared
  // file restores.
  await asUser(db, 1, () => rows(db, "select public.admin_set_license($1,'active','annual',now() + interval '300 days',30,'paid by school')", [org]));
  const lapsed = (await asUser(db, 5, () => rows(db, 'select public.get_license_status($1) s', [org])))[0].s;
  assert.deepEqual(
    [lapsed.effective_status, lapsed.access_allowed],
    ['expired', false],
    'today a paid school contract does not cover a member whose personal schedule lapsed',
  );

  await db.exec(readFileSync(PREPARED, 'utf8'));

  // After the file: the paid contract reaches the member again...
  const covered = (await asUser(db, 5, () => rows(db, 'select public.get_license_status($1) s', [org])))[0].s;
  assert.equal(covered.effective_status, 'active', 'the paid school contract covers the member again');
  assert.equal(covered.access_allowed, true);
  assert.equal(covered.plan_code, 'annual', 'and it is the contract that answers, not the personal plan');

  // ...and its paid period ends exactly on time.
  const after = await boundaryAtEnd();
  // `now() < expires_at` means the paid period is over at its end instant, but the 30-day grace
  // branch still follows it; what matters is that it is no longer `active` and that the answer
  // is the contract's, not the personal schedule's.
  assert.equal(after.effective_status, 'grace', 'with < the paid period has ended at the exact instant');
  assert.equal(after.plan_code, 'annual', 'and the school contract is what answers');
  assert.equal(after.access_allowed, true, 'grace still allows access');
  // One second later it is over, and the 30-day grace branch is what answers.
  await db.exec('begin');
  try {
    await asUser(db, 1, () => rows(db, "select public.admin_set_license($1,'active','annual',now() - interval '1 second',30,'x')", [org]));
    const past = (await asUser(db, 5, () => rows(db, 'select public.get_license_status($1) s', [org])))[0].s;
    assert.equal(past.effective_status, 'grace', 'grace still follows the paid period');
    assert.equal(past.access_allowed, true);
  } finally {
    await db.exec('rollback');
  }

  // And the personal subscription is untouched: still strict, still no grace of its own.
  await asUser(db, 1, () => rows(db, "select public.admin_set_license($1,'expired','trial',now() - interval '30 days',30,'x')", [org]));
  await db.exec(`update public.school_memberships set subscription_status='active', subscription_expires_at=now() where user_id='${uid(5)}'`);
  const personal = (await asUser(db, 5, () => rows(db, 'select public.get_license_status($1) s', [org])))[0].s;
  // At the exact end instant the personal schedule is already over: strict, as it was.
  assert.deepEqual([personal.effective_status, personal.access_allowed], ['expired', false]);
  // The personal branch says grace_days: 0. The field here belongs to the org contract row that
  // answers instead, so it is not asserted; what matters is that no access is granted.
  await db.close();
});
