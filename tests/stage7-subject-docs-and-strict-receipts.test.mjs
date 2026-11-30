import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

import {
  OFFICIAL_RECIPIENT_ACCOUNT,
  OFFICIAL_RECIPIENT_LAST9,
  isOfficialRecipientAccount,
  parseReceiptText,
} from '../shared/ocr-receipt.mjs';
import { subjectLabels } from '../shared/subjects.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

async function createStage7Db() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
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
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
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

test('Stage 7 OCR: validates 4 real DC City & Amonatbonk receipts, strict 907972295 recipient, and DC City Статус: Успешный', () => {
  assert.equal(OFFICIAL_RECIPIENT_LAST9, '907972295');
  assert.equal(OFFICIAL_RECIPIENT_ACCOUNT, '992907972295');
  assert.equal(isOfficialRecipientAccount('992907972295'), true);
  assert.equal(isOfficialRecipientAccount('+992 90 797 22 95'), true);
  assert.equal(isOfficialRecipientAccount('992907809403'), false);
  assert.equal(isOfficialRecipientAccount('992206800600'), false);

  // 1. Real DC City dark receipt sent to OUR number (including OCR.space newline + "DC cry" quirks)
  const dcityOwnOcr = [
    'DC cry',
    'ЗАО "Душанбе Сити Банк"',
    'ИНН: 510022404',
    'Дата операции:\n29.11.2026',
    'Время операции:\n21:55:23',
    'Номер операции:\n2258525216',
    'Поставщик:\nDC (по номеру телефона)',
    'Счет отправителя:\n9762***8624',
    'Счет получателя:\n992907972295',
    'Сумма операции:\n3.00 TJS',
    'Комиссия:\n0.00 TJS',
    'Статус:\nУспешный',
    'ОПЕРАЦИЯ ВЫПОЛНЕНА',
  ].join('\n');
  const pOwnDcity = parseReceiptText(dcityOwnOcr);
  assert.equal(pOwnDcity.detectedProvider, 'dcity');
  assert.equal(pOwnDcity.detectedReference, '2258525216');
  assert.equal(pOwnDcity.detectedRecipient, '992907972295');
  assert.equal(pOwnDcity.isOfficialRecipient, true);
  assert.equal(pOwnDcity.senderAccount, '9762***8624');
  assert.equal(pOwnDcity.detectedAmount, 3);
  assert.equal(pOwnDcity.statusConfirmed, true);
  assert.equal(pOwnDcity.statusRejectReason, null);

  // 2. Real DC City light receipt sent to FOREIGN number 992206800600 + image-15.png 992907809403
  const dcityForeignOcr = [
    'DC CITY',
    'ЗАО "Душанбе Сити Банк"',
    'ИНН: 510022404',
    'Дата операции:\n29.11.2026',
    'Время операции:\n21:56:15',
    'Номер операции:\n2258529688',
    'Поставщик:\nDC (по номеру телефона)',
    'Счет отправителя:\n9762***8624',
    'Счет получателя:\n992206800600',
    'Сумма операции:\n3.00 TJS',
    'Статус:\nУспешный',
    'ОПЕРАЦИЯ ВЫПОЛНЕНА',
  ].join('\n');
  const pForeignDcity = parseReceiptText(dcityForeignOcr);
  assert.equal(pForeignDcity.detectedProvider, 'dcity');
  assert.equal(pForeignDcity.detectedRecipient, '992206800600');
  assert.equal(pForeignDcity.isOfficialRecipient, false);

  const image15Ocr = [
    'DC cry\nЗАО "Душанбе Сити Банк"\nИНН: 510022404',
    'Дата операции:\n30.11.2026\nВремя операции:\n17:11:11',
    'Номер операции:\n2262230790\nПоставщик:\nDC (по номеру телефона)',
    'Счет отправителя:\n9762***1826\nСчет получателя:\n992907809403',
    'Сумма операции:\n100.00 TJS\nКомиссия:\n0.00 TJS\nСтатус:\nУспешный',
  ].join('\n');
  const pImage15 = parseReceiptText(image15Ocr);
  assert.equal(pImage15.detectedProvider, 'dcity');
  assert.equal(pImage15.detectedReference, '2262230790');
  assert.equal(pImage15.detectedRecipient, '992907809403');
  assert.equal(pImage15.isOfficialRecipient, false);
  assert.equal(pImage15.senderAccount, '9762***1826');

  // 3. Strict DC City "Статус: Успешный" checks: missing or non-success MUST be rejected
  const dcityMissingStatus = [
    'ЗАО "Душанбе Сити Банк" ИНН: 510022404',
    'Номер операции: 2258525999',
    'Счет получателя: 992907972295',
    'Сумма операции: 10.00 TJS',
    'ОПЕРАЦИЯ ВЫПОЛНЕНА',
  ].join('\n');
  const pNoStatus = parseReceiptText(dcityMissingStatus);
  assert.equal(pNoStatus.detectedProvider, 'dcity');
  assert.equal(pNoStatus.statusConfirmed, false);
  assert.equal(pNoStatus.statusRejectReason, 'dcity_status_not_successful');

  for (const badStatus of ['Статус: В ожидании', 'Статус: В обработке', 'Статус: Отказ', 'Статус: Ошибка']) {
    const pBad = parseReceiptText(
      `ЗАО "Душанбе Сити Банк" Номер операции: 2258525999 Счет получателя: 992907972295 Сумма операции: 10.00 TJS ${badStatus}`,
    );
    assert.equal(pBad.statusConfirmed, false, `Expected false for ${badStatus}`);
    assert.equal(pBad.statusRejectReason, 'dcity_status_not_successful');
  }

  // 4. Real Amonatbonk receipt sent to OUR number (including OCR.space "Чек Nº" & "LE LAMONTON" stamp quirk)
  const amonatOwnOcr = [
    'Чек Nº107355520',
    'Дата :\n29.11.2026 21:53',
    'Номер транзакции :\n107355520',
    'Название услуги :\nDC Кошелек',
    'Счет зачисления :\n992907972295',
    'Счет списания :\n9762***3242',
    'Сумма списания :\n10.00 TJS',
    'Комиссия :\n0.10 TJS',
    'Итого :\n10.10 TJS',
    'LE LAMONTON',
    'Исполнен',
  ].join('\n');
  const pOwnAmonat = parseReceiptText(amonatOwnOcr);
  assert.equal(pOwnAmonat.detectedProvider, 'amonat');
  assert.equal(pOwnAmonat.detectedReference, '107355520');
  assert.equal(pOwnAmonat.detectedRecipient, '992907972295');
  assert.equal(pOwnAmonat.isOfficialRecipient, true);
  assert.equal(pOwnAmonat.detectedAmount, 10);
  assert.equal(pOwnAmonat.statusConfirmed, true);

  // 5. Real Amonatbonk receipt sent to FOREIGN number 992206800600
  const amonatForeignOcr = [
    'Чек Nº107354970',
    'Дата :\n29.11.2026 21:52',
    'Номер транзакции :\n107354970',
    'Название услуги :\nDC Кошелек',
    'Счет зачисления :\n992206800600',
    'Счет списания :\n9762***AMO***3242',
    'Сумма списания :\n3.00 TJS',
    'Комиссия :\n0.03 TJS',
    'Итого :\n3.03 TJS',
    'Исполнен',
  ].join('\n');
  const pForeignAmonat = parseReceiptText(amonatForeignOcr);
  assert.equal(pForeignAmonat.detectedProvider, 'amonat');
  assert.equal(pForeignAmonat.detectedReference, '107354970');
  assert.equal(pForeignAmonat.detectedRecipient, '992206800600');
  assert.equal(pForeignAmonat.isOfficialRecipient, false);
});

test('Stage 7 DB: submit_payment_receipt_v2 rejects wrong recipient with 3-strike block and never inserts pending', async () => {
  const db = await createStage7Db();
  const adminId = 'aaaaaaaa-0000-4000-8000-000000000001';
  const userId = 'bbbbbbbb-0000-4000-8000-000000000002';

  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at, created_at) values
      ('${adminId}', 'admin@smartmaktab.tj', now() - interval '30 days', now() - interval '30 days'),
      ('${userId}', 'teacher99@smartmaktab.tj', now() - interval '5 days', now() - interval '5 days');
    insert into smartmaktab_private.platform_developers (user_id) values ('${adminId}');
    insert into public.user_profiles (user_id, full_name, login_name, created_at) values
      ('${adminId}', 'Админ', 'admin', now() - interval '30 days'),
      ('${userId}', 'Омӯзгор Собиров', 'teacher99', now() - interval '5 days');
  `);

  await setJwt(db, adminId, 'admin@smartmaktab.tj');
  const orgRes = await db.query(`
    select public.admin_upsert_organization('МТМУ №77', 'school', null, null, 'Суғд', 'Хуҷанд', '77') as id;
  `);
  const orgId = orgRes.rows[0].id;
  await db.query(`select public.admin_assign_membership('${userId}'::uuid, $1::uuid, 'teacher', 'school-teacher');`, [orgId]);

  await setJwt(db, userId, 'teacher99@smartmaktab.tj');

  // Unconfirmed DC City status -> rejected without strike and without pending row
  const unconf = await db.query(
    `select public.submit_payment_receipt_v2(
      p_org_id => $1::uuid,
      p_receipt_hash => '1111111111111111111111111111111111111111111111111111111111111111',
      p_provider_code => 'dcity',
      p_amount_declared => 10,
      p_ocr_text => 'Статус: В ожидании',
      p_transaction_id => 'TX-UNCONF-1',
      p_recipient_account => '992907972295',
      p_sender_account => '9762***8624',
      p_receipt_paid_at => now() - interval '10 minutes',
      p_status_confirmed => false
    ) as res`,
    [orgId],
  );
  assert.equal(unconf.rows[0].res.ok, false);
  assert.equal(unconf.rows[0].res.code, 'dcity_status_not_successful');

  // Strike 1/3: sent to 992907809403 (image-15.png)
  const s1 = await db.query(
    `select public.submit_payment_receipt_v2(
      p_org_id => $1::uuid,
      p_receipt_hash => '2222222222222222222222222222222222222222222222222222222222222222',
      p_provider_code => 'dcity',
      p_amount_declared => 100,
      p_ocr_text => 'Счет получателя: 992907809403 Статус: Успешный',
      p_transaction_id => '2262230790',
      p_recipient_account => '992907809403',
      p_sender_account => '9762***1826',
      p_receipt_paid_at => now() - interval '10 minutes',
      p_status_confirmed => true
    ) as res`,
    [orgId],
  );
  assert.equal(s1.rows[0].res.ok, false);
  assert.equal(s1.rows[0].res.code, 'wrong_recipient');
  assert.equal(s1.rows[0].res.strike_count, 1);
  assert.equal(s1.rows[0].res.blacklisted, false);
  assert.match(String(s1.rows[0].res.expected_recipient), /907972295/);

  // Strike 2/3: sent to 992206800600 (DC City)
  const s2 = await db.query(
    `select public.submit_payment_receipt_v2(
      p_org_id => $1::uuid,
      p_receipt_hash => '3333333333333333333333333333333333333333333333333333333333333333',
      p_provider_code => 'dcity',
      p_amount_declared => 3,
      p_ocr_text => 'Счет получателя: 992206800600 Статус: Успешный',
      p_transaction_id => '2258529688',
      p_recipient_account => '992206800600',
      p_sender_account => '9762***8624',
      p_receipt_paid_at => now() - interval '9 minutes',
      p_status_confirmed => true
    ) as res`,
    [orgId],
  );
  assert.equal(s2.rows[0].res.ok, false);
  assert.equal(s2.rows[0].res.code, 'wrong_recipient');
  assert.equal(s2.rows[0].res.strike_count, 2);
  assert.equal(s2.rows[0].res.blacklisted, false);

  // Strike 3/3: sent to 992206800600 (Amonatbonk) -> ACCOUNT BLOCKED!
  const s3 = await db.query(
    `select public.submit_payment_receipt_v2(
      p_org_id => $1::uuid,
      p_receipt_hash => '4444444444444444444444444444444444444444444444444444444444444444',
      p_provider_code => 'amonat',
      p_amount_declared => 3,
      p_ocr_text => 'Счет зачисления : 992206800600 Исполнен',
      p_transaction_id => '107354970',
      p_recipient_account => '992206800600',
      p_sender_account => '9762***AMO***3242',
      p_receipt_paid_at => now() - interval '8 minutes',
      p_status_confirmed => true
    ) as res`,
    [orgId],
  );
  assert.equal(s3.rows[0].res.ok, false);
  assert.equal(s3.rows[0].res.code, 'wrong_recipient');
  assert.equal(s3.rows[0].res.strike_count, 3);
  assert.equal(s3.rows[0].res.blacklisted, true);

  await db.exec(`reset role;`);
  const subCount = await db.query(`select count(*)::int as c from public.payment_submissions where submitted_by = '${userId}'::uuid`);
  assert.equal(subCount.rows[0].c, 0);

  const profCheck = await db.query(`select is_blacklisted, fraud_strike_count from public.user_profiles where user_id = '${userId}'::uuid`);
  assert.equal(profCheck.rows[0].is_blacklisted, true);
  assert.equal(profCheck.rows[0].fraud_strike_count, 3);
});

test('Stage 7 DB: mandatory teacher subject on templates + strict subject isolation per teacher', async () => {
  const db = await createStage7Db();
  const adminId = 'aaaaaaaa-1111-4000-8000-000000000001';
  const mathTeacherId = 'bbbbbbbb-1111-4000-8000-000000000002';
  const chemTeacherId = 'bbbbbbbb-1111-4000-8000-000000000003';
  const directorId = 'bbbbbbbb-1111-4000-8000-000000000004';

  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at, created_at) values
      ('${adminId}', 'adm2@smartmaktab.tj', now(), now()),
      ('${mathTeacherId}', 'math@smartmaktab.tj', now(), now()),
      ('${chemTeacherId}', 'chem@smartmaktab.tj', now(), now()),
      ('${directorId}', 'dir@smartmaktab.tj', now(), now());
    insert into smartmaktab_private.platform_developers (user_id) values ('${adminId}');
    insert into public.user_profiles (user_id, full_name, login_name, profile_details) values
      ('${adminId}', 'Админ', 'adm2', '{}'::jsonb),
      ('${mathTeacherId}', 'Омӯзгори Математика', 'math_t', '{"teacherSubjects":["mathematics"]}'::jsonb),
      ('${chemTeacherId}', 'Омӯзгори Химия', 'chem_t', '{"teacherSubjects":["chemistry"]}'::jsonb),
      ('${directorId}', 'Директор', 'dir_t', '{}'::jsonb);
  `);

  await setJwt(db, adminId, 'adm2@smartmaktab.tj');
  const orgRes = await db.query(`
    select public.admin_upsert_organization('МТМУ №12', 'school', null, null, 'Суғд', 'Хуҷанд', '12') as id;
  `);
  const orgId = orgRes.rows[0].id;
  await db.query(`select public.admin_assign_membership('${mathTeacherId}'::uuid, $1::uuid, 'teacher', 'school-teacher');`, [orgId]);
  await db.query(`select public.admin_assign_membership('${chemTeacherId}'::uuid, $1::uuid, 'teacher', 'school-teacher');`, [orgId]);
  await db.query(`select public.admin_assign_membership('${directorId}'::uuid, $1::uuid, 'school_admin', 'school-director');`, [orgId]);

  const catRes = await db.query(`
    select public.admin_upsert_document_category(
      null, ARRAY['school-teacher','school-director'], 'Нақшаҳои таълимӣ', '', 'folder', 10, true
    ) as id
  `);
  const catId = catRes.rows[0].id;
  const subRes = await db.query(`
    select public.admin_upsert_document_subcategory(null, '${catId}'::uuid, 'Нақшаи солона', '', 10, true) as id
  `);
  const subId = subRes.rows[0].id;

  // 1. Publishing for school-teacher (inherited from category!) WITHOUT subject MUST fail with teacher subject required
  await assert.rejects(
    () => db.query(`
      select public.admin_upsert_document_template(
        null, '${catId}'::uuid, '${subId}'::uuid, '{}'::text[],
        'Нақшаи бе фан', '', '', 'portrait', '{"top":20,"right":15,"bottom":20,"left":30}'::jsonb,
        'tg', 'all', 'all', 'full', false, 'published', 10, '', '{"html":"<p>test</p>"}'::jsonb,
        'word', '', 0, '{}'::text[]
      )
    `),
    /teacher subject required/,
  );

  // 2. Publishing specifically for school-director (override) WITHOUT subject succeeds!
  const dirTplRes = await db.query(`
    select public.admin_upsert_document_template(
      null, '${catId}'::uuid, '${subId}'::uuid, ARRAY['school-director'],
      'Фармоиши директор', '', '', 'portrait', '{"top":20,"right":15,"bottom":20,"left":30}'::jsonb,
      'tg', 'all', 'all', 'full', false, 'published', 10, '', '{"html":"<p>dir</p>"}'::jsonb,
      'word', '', 0, '{}'::text[]
    ) as id
  `);
  assert.ok(dirTplRes.rows[0].id);

  // 3. Publish Mathematics template & Chemistry template for school-teacher
  await db.query(`
    select public.admin_upsert_document_template(
      null, '${catId}'::uuid, '${subId}'::uuid, ARRAY['school-teacher'],
      'Нақшаи тақвимии Математика', '', '', 'portrait', '{"top":20,"right":15,"bottom":20,"left":30}'::jsonb,
      'tg', 'all', 'all', 'full', false, 'published', 20, '', '{"html":"<p>math</p>"}'::jsonb,
      'word', '', 0, ARRAY['mathematics']
    )
  `);
  await db.query(`
    select public.admin_upsert_document_template(
      null, '${catId}'::uuid, '${subId}'::uuid, ARRAY['school-teacher'],
      'Нақшаи тақвимии Химия', '', '', 'portrait', '{"top":20,"right":15,"bottom":20,"left":30}'::jsonb,
      'tg', 'all', 'all', 'full', false, 'published', 30, '', '{"html":"<p>chem</p>"}'::jsonb,
      'word', '', 0, ARRAY['chemistry']
    )
  `);

  // 4. Mathematics teacher sees ONLY Mathematics template (never Chemistry, never Director)
  await setJwt(db, mathTeacherId, 'math@smartmaktab.tj');
  const mathLib = (await db.query(`
    select public.get_position_document_library('school-teacher', '${orgId}'::uuid, ARRAY['mathematics']) as lib
  `)).rows[0].lib;
  assert.deepEqual(
    (mathLib.templates || []).map((t) => t.title_tg),
    ['Нақшаи тақвимии Математика'],
  );

  // 5. Chemistry teacher sees ONLY Chemistry template (never Mathematics)
  await setJwt(db, chemTeacherId, 'chem@smartmaktab.tj');
  const chemLib = (await db.query(`
    select public.get_position_document_library('school-teacher', '${orgId}'::uuid, ARRAY['chemistry']) as lib
  `)).rows[0].lib;
  assert.deepEqual(
    (chemLib.templates || []).map((t) => t.title_tg),
    ['Нақшаи тақвимии Химия'],
  );

  // 6. Physics teacher sees 0 templates and 0 categories (empty categories hidden)
  const physLib = (await db.query(`
    select public.get_position_document_library('school-teacher', '${orgId}'::uuid, ARRAY['physics']) as lib
  `)).rows[0].lib;
  assert.deepEqual(physLib.templates || [], []);
  assert.deepEqual(physLib.categories || [], []);

  // 7. Director sees ONLY Director template
  await setJwt(db, directorId, 'dir@smartmaktab.tj');
  const dirLib = (await db.query(`
    select public.get_position_document_library('school-director', '${orgId}'::uuid, null) as lib
  `)).rows[0].lib;
  assert.deepEqual(
    (dirLib.templates || []).map((t) => t.title_tg),
    ['Фармоиши директор'],
  );
});

test('Stage 7 Admin UI: Documents pane is 100% Tajik with grouped positions and mandatory subject selector', () => {
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin/index.html'), 'utf8');
  const docSectionMatch = adminHtml.match(/<section[^>]*data-pane="documents"[\s\S]*?<\/section>/);
  assert.ok(docSectionMatch, 'Documents pane section must exist');
  const docHtml = docSectionMatch[0];

  assert.match(docHtml, /lang="tg"/);
  assert.match(docHtml, /id="docTplSubjectsSection"/);
  assert.match(docHtml, /id="docTplSubjectsBox"/);
  assert.match(docHtml, /id="docCatalogSubjectFilter"/);
  assert.doesNotMatch(docHtml, /Ҳама \/ Все/);
  assert.doesNotMatch(docHtml, /Пешнамоиш \/ Просмотр/);

  const adminCss = fs.readFileSync(path.join(ROOT, 'admin/admin.css'), 'utf8');
  assert.match(adminCss, /\.adm-pos-group-card/);
  assert.match(adminCss, /\.adm-subjects-card/);
  assert.doesNotMatch(adminCss, /\.adm-pos-grid\s*\{[^}]*max-height:\s*180px/);

  const adminMjs = fs.readFileSync(path.join(ROOT, 'admin/admin.mjs'), 'utf8');
  assert.match(adminMjs, /el\.closest\('\[data-pane="documents"\]'\)/);
  assert.match(adminMjs, /s\.reason === 'wrong_recipient'/);

  assert.ok(Object.keys(subjectLabels).length >= 30, 'All Tajik school subjects available');
});
