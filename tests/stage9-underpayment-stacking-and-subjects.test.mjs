import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

import {
  computePositionTariffTotal,
  computeSubscriptionPackagePrice,
} from '../shared/position-catalog.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

async function createStage9Db() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    create schema if not exists auth;
    create schema if not exists extensions;
    create or replace function extensions.crypt(password text, salt text)
    returns text language sql immutable as $$ select md5(password || salt); $$;
    create or replace function extensions.gen_salt(kind text)
    returns text language sql immutable as $$ select 'salty_' || kind; $$;
    create table if not exists auth.users (
      id uuid primary key,
      email text unique,
      encrypted_password text,
      email_confirmed_at timestamptz,
      raw_app_meta_data jsonb default '{}'::jsonb,
      raw_user_meta_data jsonb default '{}'::jsonb,
      aud text default 'authenticated',
      role text default 'authenticated',
      created_at timestamptz default now(),
      updated_at timestamptz default now()
    );
    create or replace function auth.uid() returns uuid language sql stable as $$
      select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid;
    $$;
    create or replace function auth.role() returns text language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'anon');
    $$;
    create or replace function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
  `);

  const migDir = path.join(ROOT, 'supabase/migrations');
  const files = fs.readdirSync(migDir).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) {
    const raw = fs.readFileSync(path.join(migDir, f), 'utf8');
    const patched = raw.replace(/^create extension if not exists pgcrypto.*$/gim, '-- pgcrypto skipped in pglite');
    await db.exec(patched);
  }
  return db;
}

async function setJwt(db, sub, email) {
  await db.query(`select set_config('request.jwt.claims', $1, false);`, [
    JSON.stringify({ sub, email, role: 'authenticated' }),
  ]);
  await db.exec(`set role authenticated;`);
}

test('Stage 9 Req 1: Categories & Subcategories require teacher subject (фан) and filter out irrelevant/empty categories per teacher subject', async () => {
  const db = await createStage9Db();
  const adminId = '99990000-0000-4000-8000-000000000001';
  const physTeacherId = '99990000-0000-4000-8000-000000000002';
  const mathTeacherId = '99990000-0000-4000-8000-000000000003';

  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at, created_at) values
      ('${adminId}', 'admin9@smartmaktab.tj', now() - interval '60 days', now() - interval '60 days'),
      ('${physTeacherId}', 'phys@smartmaktab.tj', now() - interval '10 days', now() - interval '10 days'),
      ('${mathTeacherId}', 'math@smartmaktab.tj', now() - interval '10 days', now() - interval '10 days');
    insert into smartmaktab_private.platform_developers (user_id) values ('${adminId}');
    insert into public.user_profiles (user_id, full_name, login_name, profile_details, created_at) values
      ('${adminId}', 'Админ', 'admin9', '{}'::jsonb, now() - interval '60 days'),
      ('${physTeacherId}', 'Омӯзгори Физика', 'phys_t', '{"subjects":["Физика"]}'::jsonb, now() - interval '10 days'),
      ('${mathTeacherId}', 'Омӯзгори Математика', 'math_t', '{"subjects":["Математика"]}'::jsonb, now() - interval '10 days');
  `);

  await setJwt(db, adminId, 'admin9@smartmaktab.tj');
  const orgRes = await db.query(`
    select public.admin_upsert_organization('МТМУ №90', 'school', null, null, 'Суғд', 'Хуҷанд', '90') as id;
  `);
  const orgId = orgRes.rows[0].id;
  await db.query(`select public.admin_assign_membership('${physTeacherId}'::uuid, $1::uuid, 'teacher', 'school-teacher');`, [orgId]);
  await db.query(`select public.admin_assign_membership('${mathTeacherId}'::uuid, $1::uuid, 'teacher', 'school-teacher');`, [orgId]);

  // Also create an EMPTY Physics category (with no published templates) -> must be hidden so teachers never see empty categories!
  await db.query(
    `select public.admin_upsert_document_category(
      p_id => null::uuid,
      p_position_codes => array['school-teacher'],
      p_title_tg => 'Категорияи холии физика',
      p_title_ru => 'Пустая категория физики',
      p_icon => 'folder',
      p_sort_order => 99,
      p_is_active => true,
      p_target_subjects => array['Физика']
    )`,
  );

  // Create Physics-only category + subcategory + template
  const physCatRes = await db.query(
    `select public.admin_upsert_document_category(
      p_id => null::uuid,
      p_position_codes => array['school-teacher'],
      p_title_tg => 'Лабораторияи физика',
      p_title_ru => 'Лаборатория физики',
      p_icon => 'book',
      p_sort_order => 1,
      p_is_active => true,
      p_target_subjects => array['Физика']
    ) as id`,
  );
  const physCatId = physCatRes.rows[0].id;

  // Also create a Chemistry subcategory under the Physics category -> Physics teacher must NOT see Chemistry subcategory!
  await db.query(
    `select public.admin_upsert_document_subcategory(
      p_id => null::uuid,
      p_category_id => $1::uuid,
      p_title_tg => 'Зеркатегорияи химия',
      p_title_ru => 'Подкатегория химии',
      p_sort_order => 2,
      p_is_active => true,
      p_target_subjects => array['Химия']
    )`,
    [physCatId],
  );

  const physSubRes = await db.query(
    `select public.admin_upsert_document_subcategory(
      p_id => null::uuid,
      p_category_id => $1::uuid,
      p_title_tg => 'Оптика ва механика',
      p_title_ru => 'Оптика и механика',
      p_sort_order => 1,
      p_is_active => true,
      p_target_subjects => array['Физика']
    ) as id`,
    [physCatId],
  );
  const physSubId = physSubRes.rows[0].id;

  await db.query(
    `select public.admin_upsert_document_template(
      p_id => null::uuid,
      p_category_id => $1::uuid,
      p_subcategory_id => $2::uuid,
      p_position_codes => array['school-teacher'],
      p_title_tg => 'Корҳои лабораторӣ аз физика (синфи 9)',
      p_title_ru => 'Лабораторные по физике 9 кл.',
      p_status => 'published',
      p_content_json => '{"html":"<p>Физика 9</p>"}'::jsonb,
      p_doc_format => 'word',
      p_target_subjects => array['Физика']
    )`,
    [physCatId, physSubId],
  );

  // Create Math-only category + subcategory + template
  const mathCatRes = await db.query(
    `select public.admin_upsert_document_category(
      p_id => null::uuid,
      p_position_codes => array['school-teacher'],
      p_title_tg => 'Корҳои хаттии математика',
      p_title_ru => 'Контрольные по математике',
      p_icon => 'calculator',
      p_sort_order => 2,
      p_is_active => true,
      p_target_subjects => array['Математика']
    ) as id`,
  );
  const mathCatId = mathCatRes.rows[0].id;

  const mathSubRes = await db.query(
    `select public.admin_upsert_document_subcategory(
      p_id => null::uuid,
      p_category_id => $1::uuid,
      p_title_tg => 'Алгебра ва геометрия',
      p_title_ru => 'Алгебра и геометрия',
      p_sort_order => 1,
      p_is_active => true,
      p_target_subjects => array['Математика']
    ) as id`,
    [mathCatId],
  );
  const mathSubId = mathSubRes.rows[0].id;

  await db.query(
    `select public.admin_upsert_document_template(
      p_id => null::uuid,
      p_category_id => $1::uuid,
      p_subcategory_id => $2::uuid,
      p_position_codes => array['school-teacher'],
      p_title_tg => 'Назоратии чорякӣ аз алгебра',
      p_title_ru => 'Четвертная по алгебре',
      p_status => 'published',
      p_content_json => '{"html":"<p>Алгебра</p>"}'::jsonb,
      p_doc_format => 'word',
      p_target_subjects => array['Математика']
    )`,
    [mathCatId, mathSubId],
  );

  // Verify Physics teacher sees ONLY Physics category, subcategory & template — zero Math categories!
  await setJwt(db, physTeacherId, 'phys@smartmaktab.tj');
  const physLib = (await db.query(
    `select public.get_position_document_library('school-teacher', $1::uuid, array['Физика']) as lib`,
    [orgId],
  )).rows[0].lib;

  const physCatTitles = (physLib.categories || []).map(c => c.title_tg);
  assert.ok(physCatTitles.includes('Лабораторияи физика'), 'Physics teacher must see Physics category');
  assert.ok(!physCatTitles.includes('Категорияи холии физика'), 'Empty category must NEVER be shown to teacher');
  assert.ok(!physCatTitles.includes('Корҳои хаттии математика'), 'Physics teacher must NOT see Math category');
  const physSubTitles = (physLib.subcategories || []).map(s => s.title_tg);
  assert.ok(!physSubTitles.includes('Зеркатегорияи химия'), 'Physics teacher must NOT see Chemistry subcategory');
  const physTplTitles = (physLib.templates || []).map(t => t.title_tg);
  assert.ok(physTplTitles.some(t => t.includes('физика')), 'Physics teacher must see Physics template');
  assert.ok(!physTplTitles.some(t => t.includes('алгебра')), 'Physics teacher must NOT see Algebra template');

  // Verify Math teacher sees ONLY Math category, subcategory & template — zero Physics categories!
  await setJwt(db, mathTeacherId, 'math@smartmaktab.tj');
  const mathLib = (await db.query(
    `select public.get_position_document_library('school-teacher', $1::uuid, array['Математика']) as lib`,
    [orgId],
  )).rows[0].lib;

  const mathCatTitles = (mathLib.categories || []).map(c => c.title_tg);
  assert.ok(mathCatTitles.includes('Корҳои хаттии математика'), 'Math teacher must see Math category');
  assert.ok(!mathCatTitles.includes('Лабораторияи физика'), 'Math teacher must NOT see Physics category');
});

test('Stage 9 Req 2, 4 & 5: Underpayment (shortfall) message, separate Admin red alert & account flag, top-up completion, and clean history without rejected receipts', async () => {
  const db = await createStage9Db();
  const adminId = '99991111-0000-4000-8000-000000000001';
  const teacherId = '99991111-0000-4000-8000-000000000002';

  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at, created_at) values
      ('${adminId}', 'adm_pay@smartmaktab.tj', now() - interval '60 days', now() - interval '60 days'),
      ('${teacherId}', 'shortfall_t@smartmaktab.tj', now() - interval '40 days', now() - interval '40 days');
    insert into smartmaktab_private.platform_developers (user_id) values ('${adminId}');
    insert into public.user_profiles (user_id, full_name, login_name, created_at) values
      ('${adminId}', 'Сармутахассис Админ', 'adm_pay', now() - interval '60 days'),
      ('${teacherId}', 'Омӯзгор Каримова', 'karimova_short', now() - interval '40 days');
  `);

  await setJwt(db, adminId, 'adm_pay@smartmaktab.tj');
  const orgId = (await db.query(`
    select public.admin_upsert_organization('МТМУ №91', 'school', null, null, 'Суғд', 'Хуҷанд', '91') as id;
  `)).rows[0].id;
  await db.query(`select public.admin_assign_membership('${teacherId}'::uuid, $1::uuid, 'teacher', 'school-teacher');`, [orgId]);

  // Ensure school-teacher tariff is 15 TJS/month and trial is already expired so payment is required
  await db.exec(`
    reset role;
    update public.role_tariffs set base_price_tjs = 15, extra_price_tjs = 10 where position_code = 'school-teacher';
    update public.school_memberships
       set created_at = now() - interval '45 days',
           subscription_status = 'expired',
           subscription_expires_at = now() - interval '15 days'
     where user_id = '${teacherId}'::uuid and organization_id = '${orgId}'::uuid;
    update public.school_licenses
       set status = 'expired',
           expires_at = now() - interval '15 days'
     where organization_id = '${orgId}'::uuid;
  `);

  // Step 1: Teacher sends 10 TJS instead of 15 TJS (5 TJS shortfall!)
  await setJwt(db, teacherId, 'shortfall_t@smartmaktab.tj');
  const partialRes = (await db.query(
    `select public.submit_payment_receipt_v2(
      p_org_id => $1::uuid,
      p_receipt_hash => 'aaaa111111111111111111111111111111111111111111111111111111111111',
      p_provider_code => 'dcity',
      p_amount_declared => 10,
      p_ocr_text => 'Счет получателя: 992907972295 Сумма: 10 TJS Статус: Успешный',
      p_ocr_payload => '{"source":"ocr_space"}'::jsonb,
      p_transaction_id => 'TX-SHORT-10',
      p_recipient_account => '992907972295',
      p_sender_account => '9762***1111',
      p_receipt_paid_at => now() - interval '5 minutes',
      p_status_confirmed => true,
      p_primary_position => 'school-teacher',
      p_months => 1
    ) as res`,
    [orgId],
  )).rows[0].res;

  assert.equal(partialRes.ok, true);
  assert.equal(partialRes.status, 'underpaid');
  assert.equal(Number(partialRes.expected_amount), 15);
  assert.equal(Number(partialRes.credited_total), 10);
  assert.equal(Number(partialRes.shortfall_amount), 5);
  assert.ok(partialRes.target_expires_at, 'target_expires_at must be returned for shortfall message');

  // Verify user notification contains exact RU & TG shortfall explanation
  const notifs = (await db.query(`select public.get_my_notifications() as res;`)).rows[0].res;
  assert.ok(Array.isArray(notifs) && notifs.length >= 1, 'underpaid notification must be created');
  assert.match(notifs[0].body_ru, /ваш тариф стоит 15.*не хватает ещё оплатить 5 сомони/i);
  assert.match(notifs[0].body_tg, /15 сомонӣ.*5 сомонӣ/i);

  // Verify license is NOT activated yet while underpaid
  const licDuringShortfall = (await db.query(`select public.get_license_status($1::uuid) as lic`, [orgId])).rows[0].lic;
  assert.notEqual(licDuringShortfall.effective_status, 'active');

  // Step 2: Admin sees underpaid submission prioritized AND red alert flag!
  await setJwt(db, adminId, 'adm_pay@smartmaktab.tj');
  const admPayments = (await db.query(`select public.admin_list_payment_submissions() as res;`)).rows[0].res;
  assert.ok(Array.isArray(admPayments) && admPayments.length >= 1);
  const underRow = admPayments.find(r => r.transaction_id === 'TX-SHORT-10');
  assert.ok(underRow, 'admin_list_payment_submissions must include underpaid row');
  assert.equal(underRow.status, 'underpaid');
  assert.equal(underRow.is_underpaid, true);
  assert.equal(Number(underRow.shortfall_amount), 5);
  assert.equal(admPayments[0].status, 'underpaid', 'underpaid rows must be surfaced first for admin');

  // Also test rejected receipt exclusion from get_my_payment_submissions:
  // Insert a manual pending receipt and reject it as admin
  await setJwt(db, teacherId, 'shortfall_t@smartmaktab.tj');
  const rejPending = (await db.query(
    `select public.submit_payment_receipt_v2(
      p_org_id => $1::uuid,
      p_receipt_hash => 'bbbb222222222222222222222222222222222222222222222222222222222222',
      p_provider_code => 'manual',
      p_amount_declared => 15,
      p_ocr_text => 'Счет получателя: 992907972295 Исполнен',
      p_transaction_id => '',
      p_recipient_account => '992907972295',
      p_status_confirmed => true,
      p_primary_position => 'school-teacher',
      p_months => 1
    ) as res`,
    [orgId],
  )).rows[0].res;
  await setJwt(db, adminId, 'adm_pay@smartmaktab.tj');
  await db.query(`select public.admin_review_payment($1::uuid, 'rejected', 'Нодуруст');`, [rejPending.submission_id]);

  // Step 3: Teacher sends the remaining 5 TJS top-up -> 10 + 5 = 15 >= 15 -> activates subscription!
  await setJwt(db, teacherId, 'shortfall_t@smartmaktab.tj');
  const topupRes = (await db.query(
    `select public.submit_payment_receipt_v2(
      p_org_id => $1::uuid,
      p_receipt_hash => 'cccc333333333333333333333333333333333333333333333333333333333333',
      p_provider_code => 'dcity',
      p_amount_declared => 5,
      p_ocr_text => 'Счет получателя: 992907972295 Сумма: 5 TJS Статус: Успешный',
      p_ocr_payload => '{"source":"ocr_space"}'::jsonb,
      p_transaction_id => 'TX-TOPUP-5',
      p_recipient_account => '992907972295',
      p_sender_account => '9762***1111',
      p_receipt_paid_at => now() - interval '1 minute',
      p_status_confirmed => true,
      p_primary_position => 'school-teacher',
      p_months => 1
    ) as res`,
    [orgId],
  )).rows[0].res;

  assert.equal(topupRes.ok, true);
  assert.equal(topupRes.status, 'verified', 'paying the 5 TJS shortfall must auto-verify subscription');
  assert.equal(Number(topupRes.shortfall_amount || 0), 0);

  const licAfterTopup = (await db.query(`select public.get_license_status($1::uuid) as lic`, [orgId])).rows[0].lic;
  assert.equal(licAfterTopup.effective_status, 'active');
  assert.ok(licAfterTopup.days_left >= 29 && licAfterTopup.days_left <= 31, `expected ~30 days, got ${licAfterTopup.days_left}`);

  // Verify get_my_payment_submissions returns ONLY verified rows now (zero rejected rows, zero underpaid rows left)
  const myHistory = (await db.query(`select public.get_my_payment_submissions($1::uuid) as res;`, [orgId])).rows[0].res;
  assert.ok(Array.isArray(myHistory) && myHistory.length >= 2);
  assert.ok(myHistory.every(r => r.status === 'verified'), 'only verified receipts must remain in user history; rejected must be excluded');

  // Verify Admin underpaid list is now 0 once shortfall was settled
  await setJwt(db, adminId, 'adm_pay@smartmaktab.tj');
  const admPaymentsAfter = (await db.query(`select public.admin_list_payment_submissions() as res;`)).rows[0].res;
  assert.equal(admPaymentsAfter.filter(r => r.status === 'underpaid').length, 0, 'underpaid alert must clear after shortfall is settled');
});

test('Stage 9 Req 3: Cumulative subscription extension stacks new paid months onto remaining active days (23d + 30d = 53d) and isolates personal memberships', async () => {
  const db = await createStage9Db();
  const adminId = '99992222-0000-4000-8000-000000000001';
  const paidTeacherId = '99992222-0000-4000-8000-000000000002';
  const unpaidColleagueId = '99992222-0000-4000-8000-000000000003';

  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at, created_at) values
      ('${adminId}', 'adm_stack@smartmaktab.tj', now() - interval '60 days', now() - interval '60 days'),
      ('${paidTeacherId}', 'stack_t1@smartmaktab.tj', now() - interval '45 days', now() - interval '45 days'),
      ('${unpaidColleagueId}', 'colleague_t2@smartmaktab.tj', now() - interval '45 days', now() - interval '45 days');
    insert into smartmaktab_private.platform_developers (user_id) values ('${adminId}');
    insert into public.user_profiles (user_id, full_name, login_name, created_at) values
      ('${adminId}', 'Админ', 'adm_stack', now() - interval '60 days'),
      ('${paidTeacherId}', 'Устод Раҳимов', 'rahimov_stack', now() - interval '45 days'),
      ('${unpaidColleagueId}', 'Ҳамкор Назаров', 'nazarov_unpaid', now() - interval '45 days');
  `);

  await setJwt(db, adminId, 'adm_stack@smartmaktab.tj');
  const orgId = (await db.query(`
    select public.admin_upsert_organization('МТМУ №92', 'school', null, null, 'Суғд', 'Хуҷанд', '92') as id;
  `)).rows[0].id;
  await db.query(`select public.admin_assign_membership('${paidTeacherId}'::uuid, $1::uuid, 'teacher', 'school-teacher');`, [orgId]);
  await db.query(`select public.admin_assign_membership('${unpaidColleagueId}'::uuid, $1::uuid, 'teacher', 'school-teacher');`, [orgId]);

  // Simulate: paidTeacherId paid 1 month (30d), worked 1 week (7d), so 23 days remain!
  // Colleague in the same school has expired trial and no subscription.
  await db.exec(`
    reset role;
    update public.role_tariffs set base_price_tjs = 15, extra_price_tjs = 10 where position_code = 'school-teacher';
    delete from public.school_licenses where organization_id = '${orgId}'::uuid;
    update public.school_memberships
       set created_at = now() - interval '45 days',
           subscription_status = 'active',
           subscription_expires_at = now() + interval '23 days'
     where user_id = '${paidTeacherId}'::uuid and organization_id = '${orgId}'::uuid;
    update public.school_memberships
       set created_at = now() - interval '45 days',
           subscription_status = 'expired',
           subscription_expires_at = now() - interval '15 days'
     where user_id = '${unpaidColleagueId}'::uuid and organization_id = '${orgId}'::uuid;
  `);

  // Verify initial remaining days = ~23 days
  await setJwt(db, paidTeacherId, 'stack_t1@smartmaktab.tj');
  const beforeLic = (await db.query(`select public.get_license_status($1::uuid) as lic`, [orgId])).rows[0].lic;
  assert.equal(beforeLic.effective_status, 'active');
  assert.ok(beforeLic.days_left >= 22 && beforeLic.days_left <= 24, `expected ~23 days before renewal, got ${beforeLic.days_left}`);

  // Early renewal: paidTeacherId pays for 1 more month (30 days, 15 TJS) BEFORE expiration!
  const renewRes = (await db.query(
    `select public.submit_payment_receipt_v2(
      p_org_id => $1::uuid,
      p_receipt_hash => 'dddd444444444444444444444444444444444444444444444444444444444444',
      p_provider_code => 'dcity',
      p_amount_declared => 15,
      p_ocr_text => 'Счет получателя: 992907972295 Сумма: 15 TJS Статус: Успешный',
      p_ocr_payload => '{"source":"ocr_space"}'::jsonb,
      p_transaction_id => 'TX-RENEW-30D',
      p_recipient_account => '992907972295',
      p_sender_account => '9762***2222',
      p_receipt_paid_at => now() - interval '2 minutes',
      p_status_confirmed => true,
      p_primary_position => 'school-teacher',
      p_months => 1
    ) as res`,
    [orgId],
  )).rows[0].res;

  assert.equal(renewRes.ok, true);
  assert.equal(renewRes.status, 'verified');

  // Remaining time MUST be 23 + 30 = 53 days (1 month 23 days), NEVER reset to 30 days!
  const afterLic = (await db.query(`select public.get_license_status($1::uuid) as lic`, [orgId])).rows[0].lic;
  assert.equal(afterLic.effective_status, 'active');
  assert.ok(
    afterLic.days_left >= 52 && afterLic.days_left <= 54,
    `Expected cumulative ~53 days (23d + 30d), got ${afterLic.days_left}`,
  );

  // Also test manual Admin approval stacking on top of the 53 days (+30 days -> ~83 days)!
  const manualPending = (await db.query(
    `select public.submit_payment_receipt_v2(
      p_org_id => $1::uuid,
      p_receipt_hash => 'eeee555555555555555555555555555555555555555555555555555555555555',
      p_provider_code => 'manual',
      p_amount_declared => 15,
      p_ocr_text => 'Счет получателя: 992907972295 Исполнен',
      p_transaction_id => '',
      p_recipient_account => '992907972295',
      p_status_confirmed => true,
      p_primary_position => 'school-teacher',
      p_months => 1
    ) as res`,
    [orgId],
  )).rows[0].res;
  assert.equal(manualPending.status, 'pending');

  await setJwt(db, adminId, 'adm_stack@smartmaktab.tj');
  await db.query(`select public.admin_review_payment($1::uuid, 'verified', 'Тасдиқ');`, [manualPending.submission_id]);

  await setJwt(db, paidTeacherId, 'stack_t1@smartmaktab.tj');
  const afterManualLic = (await db.query(`select public.get_license_status($1::uuid) as lic`, [orgId])).rows[0].lic;
  assert.ok(
    afterManualLic.days_left >= 82 && afterManualLic.days_left <= 84,
    `Expected cumulative ~83 days (53d + 30d) after admin approval, got ${afterManualLic.days_left}`,
  );

  // Verify personal isolation: unpaid colleague in the SAME school is still NOT active!
  await setJwt(db, unpaidColleagueId, 'colleague_t2@smartmaktab.tj');
  const colleagueLic = (await db.query(`select public.get_license_status($1::uuid) as lic`, [orgId])).rows[0].lic;
  assert.notEqual(colleagueLic.effective_status, 'active', 'personal payment must not grant free school-wide access to unpaid colleagues');
});

test('Stage 9 Req 5 & 6: Frontend & Admin UI enforce split Система / Обуна buttons, locked-position tariff summary, instant invalid receipt cleanup, and subject pickers', () => {
  // Verify discount math alignment between frontend catalog and DB (3m=3%, 6m=5%, 9m=10%, 12m=15%)
  const calcDirExtra = computePositionTariffTotal({
    primaryPosition: 'school-director',
    extraPositions: ['school-five-method-groups'],
    tariffs: [
      { position_code: 'school-director', base_price_tjs: 50, extra_price_tjs: 25 },
      { position_code: 'school-five-method-groups', base_price_tjs: 25, extra_price_tjs: 20 },
    ],
  });
  assert.equal(calcDirExtra.totalTjs, 70);
  assert.equal(computeSubscriptionPackagePrice(calcDirExtra.totalTjs, 12).totalTjs, 714);

  const cloudUi = fs.readFileSync(path.join(ROOT, 'shared/cloud-workspace-ui.mjs'), 'utf8');
  // Split Система & Обуна buttons
  assert.match(cloudUi, /cloudSystemTriggerBtn/);
  assert.match(cloudUi, /cloudSubscriptionTriggerBtn/);
  assert.match(cloudUi, /subscriptionPanelTrigger/);
  assert.match(cloudUi, /\['Система',\s*'Система'\]/);
  assert.match(cloudUi, /\['Обуна',\s*'Подписка'\]/);

  // Locked positions (no arbitrary #cloudReceiptPosition selector or multi-position picker in payment window)
  assert.doesNotMatch(cloudUi, /cloudReceiptPosition/);
  assert.match(cloudUi, /smObunaSummaryCard/);
  assert.match(cloudUi, /smObunaLockedPosList/);
  assert.match(cloudUi, /smObunaStackHint/);
  assert.match(cloudUi, /smUnderpaidBalanceCard/);
  assert.match(cloudUi, /clearAttachedReceiptDraft/);

  // Only verified receipts rendered in user history
  assert.match(cloudUi, /\.filter\(r\s*=>\s*r\.status\s*===\s*'verified'\)/);

  // Admin Category & Subcategory teacher subject pickers + Separate Underpaid Red Alert section
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin/index.html'), 'utf8');
  const adminDocs = fs.readFileSync(path.join(ROOT, 'admin/admin-documents.mjs'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'admin/admin.mjs'), 'utf8');

  assert.match(adminHtml, /docCatSubjectsSection/);
  assert.match(adminHtml, /docSubSubjectsSection/);
  assert.match(adminHtml, /admUnderpaidSection/);
  assert.match(adminDocs, /p_target_subjects/);
  assert.match(adminJs, /getActiveUnderpaidSummary/);
  assert.match(adminJs, /adm-underpaid-acct-dot/);
  assert.match(adminJs, /adm-underpaid-pill/);
});
