// Access is decided by the person's own subscription, and nothing else.
//
// This is the owner's requirement, stated explicitly:
//   * a paid school-wide contract must NOT open access for a member whose personal
//     subscription has run out — there is no school substitution;
//   * a personal subscription ends exactly at `subscription_expires_at`
//     (`now() < expires_at`), so at the exact end instant access is already closed;
//   * there is no grace period for a personal subscription.
//
// The tests below check the live definition that is actually applied: they boot the real
// migrations in an in-memory database and ask the real function. Nothing here is applied to
// production.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase/migrations');

// The auth preamble is taken from the existing database test so there is one copy of it.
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
  for (const file of readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
      .replace(/^create extension if not exists pgcrypto.*$/gim, '-- pgcrypto skipped in pglite');
    await db.exec(sql);
  }
  return db;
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

async function fixture(db) {
  await db.exec(`insert into auth.users(id,email) values ('${uid(1)}','dev@example.test'),('${uid(5)}','teacher@example.test'),('${uid(6)}','other@example.test')`);
  await db.exec(`insert into smartmaktab_private.platform_developers(user_id) values ('${uid(1)}')`);
  const org = (await asUser(db, 1, () => rows(db, "select public.admin_upsert_organization('Школа','school',null,null,'Суғд','Хуҷанд','901') id")))[0].id;
  await asUser(db, 1, () => rows(db, "select public.admin_assign_membership($1,$2,'teacher')", [uid(5), org]));
  return org;
}

const status = (db, n, org) => asUser(db, n, () => rows(db, 'select public.get_license_status($1) s', [org])).then(r => r[0].s);

async function setPersonal(db, { status: s, expires }) {
  await db.exec(`update public.school_memberships set subscription_status='${s}', subscription_expires_at=${expires}, verification_status='verified', account_active=true where user_id='${uid(5)}'`);
}

test('a paid school contract does not open access for a member with a lapsed personal subscription', async () => {
  const db = await boot();
  const org = await fixture(db);
  // The school has paid for a whole year.
  await asUser(db, 1, () => rows(db, "select public.admin_set_license($1,'active','annual',now() + interval '300 days',30,'paid by school')", [org]));
  // The person's own subscription ran out ten days ago.
  await setPersonal(db, { status: 'expired', expires: "now() - interval '10 days'" });

  const s = await status(db, 5, org);
  assert.equal(s.access_allowed, false, 'the school contract must not open access');
  assert.equal(s.effective_status, 'expired');
  assert.equal(s.plan_code, 'personal_1m', 'the answer is about the personal plan, not the contract');
  assert.equal(s.grace_days, 0, 'no grace period');
  await db.close();
});

test('a personal subscription ends exactly on subscription_expires_at, with no grace', async () => {
  const db = await boot();
  const org = await fixture(db);

  // Exactly at the end instant: `now()` is the transaction time, so this is a true equality.
  await db.exec('begin');
  try {
    await setPersonal(db, { status: 'active', expires: 'now()' });
    const atEnd = await status(db, 5, org);
    assert.equal(atEnd.access_allowed, false, 'at the exact end instant access is closed');
    assert.notEqual(atEnd.effective_status, 'active');
    assert.equal(atEnd.grace_days, 0);
  } finally {
    await db.exec('rollback');
  }

  // One second before the end it is still open; one second after it is closed.
  await db.exec('begin');
  try {
    await setPersonal(db, { status: 'active', expires: "now() + interval '1 second'" });
    const before = await status(db, 5, org);
    assert.equal(before.access_allowed, true, 'a second before the end access is open');
    assert.equal(before.effective_status, 'active');
  } finally {
    await db.exec('rollback');
  }
  await setPersonal(db, { status: 'active', expires: "now() - interval '1 second'" });
  const after = await status(db, 5, org);
  assert.equal(after.access_allowed, false, 'a second after the end access is closed');
  assert.equal(after.grace_days, 0, 'and there is no grace window to fall into');
  await db.close();
});

test('a suspended personal subscription closes access even while the date is still ahead', async () => {
  const db = await boot();
  const org = await fixture(db);
  await setPersonal(db, { status: 'suspended', expires: "now() + interval '20 days'" });
  const s = await status(db, 5, org);
  assert.equal(s.access_allowed, false);
  assert.equal(s.effective_status, 'suspended');
  await db.close();
});

test('an active personal subscription is the only thing that opens access', async () => {
  const db = await boot();
  const org = await fixture(db);
  // No school contract at all, but the person has paid for a month.
  await setPersonal(db, { status: 'active', expires: "now() + interval '20 days'" });
  const s = await status(db, 5, org);
  assert.equal(s.access_allowed, true, 'the personal plan alone is enough');
  assert.equal(s.effective_status, 'active');
  assert.equal(s.grace_days, 0);
  // And somebody who is not a member of this school cannot read it at all.
  await assert.rejects(asUser(db, 6, () => rows(db, 'select public.get_license_status($1)', [org])), { code: '42501' });
  await db.close();
});

test('the school contract is not consulted by the live license function', async () => {
  const db = await boot();
  const defn = (await rows(db, "select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='get_license_status'"))[0].d;
  // Strict personal boundary, no grace, and no school-license substitution.
  assert.match(defn, /now\(\) < m\.subscription_expires_at/, 'the personal period ends strictly');
  assert.match(defn, /'grace_days', 0/, 'the personal answer carries no grace');
  assert.doesNotMatch(defn, /lic\.expires_at/, 'the school contract period is not used');
  assert.doesNotMatch(defn, /license read denied' using errcode = '42501';\s*end if;\s*elsif/, 'no fallback branch reads the contract');
  await db.close();
});
