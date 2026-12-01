import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

import {
  parseStudentImportFile,
  parseTeacherImportFile,
  inferGenderFromName,
} from '../shared/spreadsheet-import.mjs';
import {
  parseReceiptText,
  submitReceiptForVerification,
} from '../shared/ocr-receipt.mjs';

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');

const PREAMBLE_SQL = `
create role anon;
create role authenticated;
create role service_role bypassrls;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create schema auth;
create table auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'anon')
$$;
grant usage on schema auth to anon, authenticated, service_role;
`;

async function bootDb() {
  const db = new PGlite();
  await db.exec(PREAMBLE_SQL);
  const entries = (await fs.readdir(MIGRATIONS_DIR)).filter(f => f.endsWith('.sql')).sort();
  for (const file of entries) {
    const raw = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    const patched = raw.replace(/^create extension if not exists pgcrypto.*$/gim, '-- pgcrypto skipped in pglite');
    await db.exec(patched);
  }
  return db;
}

async function asUser(db, uid, role, fn) {
  const claims = JSON.stringify({ sub: uid || '', role });
  await db.query(`select set_config('request.jwt.claims', $1, false);`, [claims]);
  await db.exec(`set role ${role};`);
  try {
    return await fn();
  } finally {
    await db.exec('reset role;');
  }
}

test('student import excludes passport/certificate serials from full_name, infers Tajik gender, and handles multi-row headers', () => {
  const csvContent = [
    'Рӯйхати хонандагони синфи 9 "А" барои соли таҳсили 2026-2027,,,',
    '№,Сирия ва рақами шиноснома,Ному насаб ва номи падар,Соли таваллуд',
    '1,A05282378,Шарипова Мадина Рустамовна,14.05.2011',
    '2,I-ТҶ 0844123,Каримов Фирдавс Баҳодурович,2011',
    '3,B99817261,Раҳимова Нигора,03.11.2011',
  ].join('\n');

  const parsed = parseStudentImportFile(csvContent, 'sinfi_9a.csv', '5А');

  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0].full_name, 'Шарипова Мадина Рустамовна');
  assert.equal(parsed.rows[0].gender, 'female');
  assert.equal(parsed.rows[0].birth_year, 2011);
  assert.equal(parsed.rows[0].class_code, '9А');

  assert.equal(parsed.rows[1].full_name, 'Каримов Фирдавс Баҳодурович');
  assert.equal(parsed.rows[1].gender, 'male');
  assert.equal(parsed.rows[1].class_code, '9А');

  assert.equal(parsed.rows[2].full_name, 'Раҳимова Нигора');
  assert.equal(parsed.rows[2].gender, 'female');

  const headerlessCsv = [
    '1,A05282378,Саидов Беҳрӯз Ҷамшедович,12.09.2012,8Б,писар',
    '2,A05289999,Назарова Гулноза Алишеровна,18.02.2012,8Б,духтар',
  ].join('\n');
  const parsed2 = parseStudentImportFile(headerlessCsv, 'raw.csv', '8А');
  assert.equal(parsed2.rows.length, 2);
  assert.equal(parsed2.rows[0].full_name, 'Саидов Беҳрӯз Ҷамшедович');
  assert.equal(parsed2.rows[0].gender, 'male');
  assert.equal(parsed2.rows[0].class_code, '8Б');
  assert.equal(parsed2.rows[1].full_name, 'Назарова Гулноза Алишеровна');
  assert.equal(parsed2.rows[1].gender, 'female');

  assert.equal(inferGenderFromName('Алиева Ситора Рустамовна'), 'female');
  assert.equal(inferGenderFromName('Мирзоев Далер Фарҳодович'), 'male');
});

test('teacher import parses teacher_name, subject_name, phone, and qualification category cleanly', () => {
  const csvContent = [
    '№,Омӯзгор,Фан,Дараҷаи тахассусӣ,Рақами телефон,Соат',
    '1,Олимова Заррина Каримовна,Математика,Олӣ,+992 92 777 11 22,24',
    '2,Ҳасанов Рустам Саидович,Физика,Дараҷаи якум,935001122,18',
  ].join('\n');
  const parsed = parseTeacherImportFile(csvContent, 'teachers.csv');
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].teacher_name, 'Олимова Заррина Каримовна');
  assert.match(parsed.rows[0].subject_name, /Математика/);
  assert.equal(parsed.rows[0].weekly_hours, 24);
  assert.equal(parsed.rows[1].teacher_name, 'Ҳасанов Рустам Саидович');
  assert.match(String(parsed.rows[1].phone || ''), /935001122/);
});

test('receipt OCR parser extracts Amonat Mobile / Dushanbe City sender, recipient, paid timestamp, and RPC fallback saves receipt when Edge Function fails', async () => {
  const amonatReceipt = `
    Амонат Мобайл
    Квитанция об оплате № AMN-20261129-778899
    Статус: Успешно выполнено
    Дата операции: 29.11.2026 14:32:10
    Отправитель: +992 92 888 44 55
    Получатель: 907972295
    Сумма: 65,00 сомони
  `;
  const parsed = parseReceiptText(amonatReceipt);
  assert.equal(parsed.detectedProvider, 'amonat');
  assert.equal(parsed.detectedAmount, 65);
  assert.equal(parsed.statusConfirmed, true);
  assert.match(String(parsed.detectedRecipient || '').replace(/\D/g, ''), /907972295/);
  assert.match(String(parsed.senderAccount || '').replace(/\D/g, ''), /928884455/);
  assert.ok(parsed.receiptPaidAt, 'should extract paid timestamp');

  let rpcCalledWith = null;
  const mockClient = {
    invokeFunction: async () => {
      throw new Error('Edge function network timeout');
    },
    submitPaymentReceiptV2: async payload => {
      rpcCalledWith = payload;
      return {
        status: 'pending',
        submission_id: '00000000-0000-0000-0000-000000000999',
        message_ru: 'Чек сохранён на ручную проверку',
      };
    },
  };

  const fakeBytes = new TextEncoder().encode('fake-receipt-image-bytes-2026');
  const res = await submitReceiptForVerification({
    client: mockClient,
    organizationId: '00000000-0000-0000-0000-000000000111',
    bytes: fakeBytes,
    providerCode: 'amonat',
    amountDeclared: 65,
    currency: 'TJS',
    ocrText: amonatReceipt,
    ocrConfidence: 88,
    parsed,
    planCode: 'standard',
    primaryPosition: 'school-teacher',
    extraPositions: [],
    includeAliya: true,
    months: 1,
    storagePackCount: 0,
    receiptImageBase64: 'data:image/jpeg;base64,ZmFrZQ==',
  });

  assert.ok(rpcCalledWith, 'RPC fallback must be invoked when Edge Function fails');
  assert.equal(rpcCalledWith.p_org_id, '00000000-0000-0000-0000-000000000111');
  assert.equal(rpcCalledWith.p_amount_declared, 65);
  assert.equal(rpcCalledWith.p_include_aliya, true);
  assert.equal(res.fallback_saved, true);
  assert.equal(res.submission_id, '00000000-0000-0000-0000-000000000999');
});

test('submit_payment_receipt_v2 enforces same-user friendly warning, cross-user/old-receipt 3-strike blacklist, overpayment bell notification, and admin unblock', async () => {
  const db = await bootDb();

  const devId = '00000000-0000-0000-0000-000000000001';
  const userA = '00000000-0000-0000-0000-000000000011';
  const userB = '00000000-0000-0000-0000-000000000022';

  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at, created_at) values
      ('${devId}', 'dev@smartmaktab.tj', now() - interval '30 days', now() - interval '30 days'),
      ('${userA}', 'teacher.a@smartmaktab.tj', now() - interval '5 days', now() - interval '5 days'),
      ('${userB}', 'fraud.b@smartmaktab.tj', now() - interval '1 hour', now() - interval '1 hour');
    insert into smartmaktab_private.platform_developers (user_id) values ('${devId}');
    insert into public.user_profiles (user_id, full_name, login_name, preferred_lang, created_at) values
      ('${userA}', 'Омӯзгор А', 'teacher_a', 'ru', now() - interval '5 days'),
      ('${userB}', 'Корбар Б', 'user_b', 'ru', now() - interval '1 hour');
  `);

  const orgId = await asUser(db, devId, 'authenticated', async () => {
    const r = await db.query(`
      select public.admin_upsert_organization(
        'МТМУ №12', 'school', null, null, 'Суғд', 'Хуҷанд', '12'
      ) as id;
    `);
    return r.rows[0].id;
  });

  await asUser(db, devId, 'authenticated', async () => {
    await db.query(`select public.admin_assign_membership('${userA}'::uuid, $1::uuid, 'teacher', 'school-teacher');`, [orgId]);
    await db.query(`select public.admin_assign_membership('${userB}'::uuid, $1::uuid, 'teacher', 'school-teacher');`, [orgId]);
  });

  // 1) User A submits an overpaid valid receipt (sends 120 TJS => overpayment > 2 TJS)
  const resA1 = await asUser(db, userA, 'authenticated', async () => {
    const r = await db.query(
      `select public.submit_payment_receipt_v2(
        p_org_id => $1::uuid,
        p_receipt_hash => 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        p_provider_code => 'dushanbe_city',
        p_amount_declared => 120,
        p_currency => 'TJS',
        p_ocr_text => 'Душанбе Сити Успешно 120 сомони 907972295 TX-AAA-100',
        p_ocr_confidence => 95,
        p_ocr_payload => '{"source":"ocr_space"}'::jsonb,
        p_transaction_id => 'TX-AAA-100',
        p_recipient_account => '992907972295',
        p_sender_account => '992927001122',
        p_receipt_paid_at => now() - interval '10 minutes',
        p_status_confirmed => true,
        p_plan_code => 'monthly',
        p_primary_position => 'school-teacher',
        p_extra_positions => '{}'::text[],
        p_include_aliya => false,
        p_months => 1,
        p_storage_pack_count => 0,
        p_receipt_image_data => 'data:image/jpeg;base64,ZmFrZUltYWdlQQ=='
      ) as out;`,
      [orgId],
    );
    return r.rows[0].out;
  });
  assert.equal(resA1.status, 'verified');
  assert.ok(Number(resA1.overpaid_amount) > 2, 'overpaid_amount should exceed 2 TJS');

  // Bell notifications for User A: approval + overpayment refund notice with 907 972295
  const notifsA = await asUser(db, userA, 'authenticated', async () => {
    const r = await db.query(`select public.get_my_notifications() as out;`);
    return r.rows[0].out;
  });
  assert.ok(Array.isArray(notifsA) && notifsA.length >= 2, 'should emit approval + overpayment notifications');
  const combinedRu = notifsA.map(n => `${n.title_ru} ${n.body_ru}`).join(' ');
  assert.match(combinedRu, /Ваш чек одобрен/i);
  assert.match(combinedRu, /907 972295/);

  // Mark User A's notifications as read -> get_my_notifications() must now return 0 items (auto-disappear after viewing!)
  await asUser(db, userA, 'authenticated', async () => {
    await db.query(`select public.mark_notifications_read($1::uuid[]);`, [notifsA.map(n => n.id)]);
  });
  const notifsAAfterRead = await asUser(db, userA, 'authenticated', async () => {
    const r = await db.query(`select public.get_my_notifications() as out;`);
    return r.rows[0].out;
  });
  assert.equal(notifsAAfterRead.length, 0, 'viewed notifications must disappear from get_my_notifications()');

  // User A submits a 2nd new receipt with photo -> older receipt photo of User A is automatically pruned to NULL!
  const resA2 = await asUser(db, userA, 'authenticated', async () => {
    const r = await db.query(
      `select public.submit_payment_receipt_v2(
        p_org_id => $1::uuid,
        p_receipt_hash => 'abababababababababababababababababababababababababababababababab',
        p_provider_code => 'amonat_mobile',
        p_amount_declared => 30,
        p_currency => 'TJS',
        p_ocr_text => 'Амонат Мобайл\\nПолучатель: 992907972295\\nСумма: 30 TJS\\nУспешно',
        p_ocr_confidence => 95,
        p_ocr_payload => '{"source":"ocr_space"}'::jsonb,
        p_transaction_id => 'TX-AAA-200',
        p_recipient_account => '992907972295',
        p_sender_account => '992927001122',
        p_receipt_paid_at => now() - interval '5 minutes',
        p_status_confirmed => true,
        p_plan_code => 'monthly',
        p_primary_position => 'school-teacher',
        p_receipt_image_data => 'data:image/webp;base64,UklGRlZpY2VJbWFnZUI='
      ) as out;`,
      [orgId],
    );
    return r.rows[0].out;
  });
  assert.equal(resA2.status, 'verified');
  const userAPhotos = await db.query(
    `select id, receipt_hash, receipt_image_data is not null as has_photo
       from public.payment_submissions
      where submitted_by = $1::uuid
      order by created_at asc;`,
    [userA],
  );
  assert.equal(userAPhotos.rows.length, 2, 'both payment metadata rows remain for audit & anti-fraud');
  assert.equal(userAPhotos.rows[0].has_photo, false, 'older receipt photo must be cleared automatically');
  assert.equal(userAPhotos.rows[1].has_photo, true, 'only the latest receipt photo is kept');

  // 2) Same User A re-submits own receipt -> friendly duplicate_own_receipt warning, 0 strikes!
  const resASame = await asUser(db, userA, 'authenticated', async () => {
    const r = await db.query(
      `select public.submit_payment_receipt_v2(
        p_org_id => $1::uuid,
        p_receipt_hash => 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        p_provider_code => 'dushanbe_city',
        p_amount_declared => 120,
        p_currency => 'TJS',
        p_ocr_text => 'dup own',
        p_ocr_confidence => 90,
        p_ocr_payload => '{}'::jsonb,
        p_transaction_id => 'TX-AAA-100',
        p_recipient_account => '992907972295',
        p_sender_account => '992927001122',
        p_receipt_paid_at => now() - interval '10 minutes',
        p_status_confirmed => true,
        p_plan_code => 'monthly',
        p_primary_position => 'school-teacher'
      ) as out;`,
      [orgId],
    );
    return r.rows[0].out;
  });
  assert.equal(resASame.ok, false);
  assert.equal(resASame.code, 'duplicate_own_receipt');

  // 3) User B tries to submit User A's receipt -> Strike 1!
  const resB1 = await asUser(db, userB, 'authenticated', async () => {
    const r = await db.query(
      `select public.submit_payment_receipt_v2(
        p_org_id => $1::uuid,
        p_receipt_hash => 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb1',
        p_provider_code => 'dushanbe_city',
        p_amount_declared => 120,
        p_currency => 'TJS',
        p_ocr_text => 'steal tx',
        p_ocr_confidence => 90,
        p_ocr_payload => '{}'::jsonb,
        p_transaction_id => 'TX-AAA-100',
        p_recipient_account => '992907972295',
        p_sender_account => '992920000001',
        p_receipt_paid_at => now() - interval '5 minutes',
        p_status_confirmed => true,
        p_plan_code => 'monthly',
        p_primary_position => 'school-teacher'
      ) as out;`,
      [orgId],
    );
    return r.rows[0].out;
  });
  assert.equal(resB1.code, 'fraud_other_user');
  assert.equal(resB1.strike_count, 1);
  assert.equal(resB1.blacklisted, false);
  const notifsB1 = await asUser(db, userB, 'authenticated', async () => {
    const r = await db.query(`select public.get_my_notifications() as out;`);
    return r.rows[0].out;
  });
  assert.match(notifsB1.map(n => n.body_ru).join(' '), /уже был отправлен пользователем/i);

  // 4) User B tries to submit an old receipt paid 10 days BEFORE User B's account was opened -> Strike 2!
  const resB2 = await asUser(db, userB, 'authenticated', async () => {
    const r = await db.query(
      `select public.submit_payment_receipt_v2(
        p_org_id => $1::uuid,
        p_receipt_hash => 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2',
        p_provider_code => 'alif_mobi',
        p_amount_declared => 35,
        p_currency => 'TJS',
        p_ocr_text => 'old receipt',
        p_ocr_confidence => 90,
        p_ocr_payload => '{}'::jsonb,
        p_transaction_id => 'TX-OLD-200',
        p_recipient_account => '992907972295',
        p_sender_account => '992920000002',
        p_receipt_paid_at => now() - interval '10 days',
        p_status_confirmed => true,
        p_plan_code => 'monthly',
        p_primary_position => 'school-teacher'
      ) as out;`,
      [orgId],
    );
    return r.rows[0].out;
  });
  assert.equal(resB2.code, 'fraud_before_account');
  assert.equal(resB2.strike_count, 2);
  assert.equal(resB2.blacklisted, false);

  // 5) User B commits 3rd violation -> Strike 3 => Blacklisted!
  const resB3 = await asUser(db, userB, 'authenticated', async () => {
    const r = await db.query(
      `select public.submit_payment_receipt_v2(
        p_org_id => $1::uuid,
        p_receipt_hash => 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        p_provider_code => 'dushanbe_city',
        p_amount_declared => 35,
        p_currency => 'TJS',
        p_ocr_text => 'steal hash',
        p_ocr_confidence => 90,
        p_ocr_payload => '{}'::jsonb,
        p_transaction_id => 'TX-NEW-300',
        p_recipient_account => '992907972295',
        p_sender_account => '992920000003',
        p_receipt_paid_at => now() - interval '3 minutes',
        p_status_confirmed => true,
        p_plan_code => 'standard',
        p_primary_position => 'school-teacher'
      ) as out;`,
      [orgId],
    );
    return r.rows[0].out;
  });
  assert.equal(resB3.strike_count, 3);
  assert.equal(resB3.blacklisted, true);

  // Verify User B is marked blacklisted in get_my_workspace_context
  const ctxB = await asUser(db, userB, 'authenticated', async () => {
    const r = await db.query(`select public.get_my_workspace_context() as ctx;`);
    return r.rows[0].ctx;
  });
  assert.equal(ctxB.profile.is_blacklisted, true);

  // Super Admin sees User B in admin_list_blacklist, views receipt image, and can unblock User B
  const blRows = await asUser(db, devId, 'authenticated', async () => {
    const r = await db.query(`select public.admin_list_blacklist() as rows;`);
    return r.rows[0].rows;
  });
  assert.equal(blRows.length, 1);
  assert.equal(blRows[0].user_id, userB);
  assert.equal(blRows[0].is_blacklisted, true);
  assert.equal(blRows[0].strikes.length, 3);

  const oldImgData = await asUser(db, devId, 'authenticated', async () => {
    const r = await db.query(`select public.admin_get_payment_receipt_image($1::uuid) as img;`, [resA1.submission_id]);
    return r.rows[0].img;
  });
  assert.equal(oldImgData, '', 'older receipt image must be pruned when user submits a newer receipt');

  const latestImgData = await asUser(db, devId, 'authenticated', async () => {
    const r = await db.query(`select public.admin_get_payment_receipt_image($1::uuid) as img;`, [resA2.submission_id]);
    return r.rows[0].img;
  });
  assert.match(latestImgData, /^data:image\/webp;base64,/);

  await asUser(db, devId, 'authenticated', async () => {
    await db.query(`select public.admin_set_blacklist_status($1::uuid, false, 'Проверено администратором');`, [userB]);
  });

  const ctxBAfter = await asUser(db, userB, 'authenticated', async () => {
    const r = await db.query(`select public.get_my_workspace_context() as ctx;`);
    return r.rows[0].ctx;
  });
  assert.equal(ctxBAfter.profile.is_blacklisted, false);
});

test('built index.html, cabinet HTML, PWA manifest, and Android manifest include splash, share-target, and non-blocking login', async () => {
  const indexHtml = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  const startupJsPos = indexHtml.indexOf('<script>');
  const embeddedPayloadsPos = indexHtml.indexOf('id="sm-portable-pdf"');
  assert.ok(startupJsPos > 0 && embeddedPayloadsPos > startupJsPos, 'startup wizard JS must execute before heavy embedded PDF/page payloads');
  assert.doesNotMatch(indexHtml, /<section class="wizard-shell" id="wizard"[^>]*\binert\b/);

  const teacherHtml = await fs.readFile(path.join(ROOT, 'cabinets', 'school', 'teacher.html'), 'utf8');
  assert.match(teacherHtml, /id="smBootSplash"/);
  assert.match(teacherHtml, /sm-workspace-ready/);
  const b64Match = teacherHtml.match(/<template id="sm-inline-source" data-code="([^"]+)"><\/template>/);
  assert.ok(b64Match, 'inline JS source template must exist in built teacher.html');
  const inlineJs = Buffer.from(b64Match[1], 'base64').toString('utf8');
  assert.match(inlineJs, /profLangsGroup/);
  assert.match(inlineJs, /sm-workspace-ready/);
  assert.match(inlineJs, /sm-right-seg-tabs/, 'teacher center column must bundle segmented switcher');
  assert.match(inlineJs, /smHomeCenterCol/, 'cabinet home must bundle 3-column layout with dedicated center column');
  assert.match(inlineJs, /smKitobkhonaPortalFrame/, 'left column must mount real Kitobkhona portal iframe');
  assert.match(inlineJs, /sm-kitobkhona-open-news/, 'parent window must bridge in-app news viewer');

  const ocrSrc = await fs.readFile(path.join(ROOT, 'shared', 'ocr-receipt.mjs'), 'utf8');
  assert.match(ocrSrc, /image\/webp/, 'receipt preview compression must encode lightweight WebP');

  const aliyaTasksSrc = await fs.readFile(path.join(ROOT, 'kitobkhona', 'aliya', 'aliya-tasks.js'), 'utf8');
  assert.match(aliyaTasksSrc, /data-app-theme="light"\]\s*\.at-opt\.ok/, 'Aliya tasks must style .at-opt.ok with readable dark emerald in Day mode');

  const readerHtmlSrc = await fs.readFile(path.join(ROOT, 'kitobkhona', 'reader.html'), 'utf8');
  assert.match(readerHtmlSrc, /\.pc-page-arrow\.left\s*\{\s*left:\s*76px/, 'PC page arrows must sit clear of vertical toolbars');

  const mainActivityJava = await fs.readFile(
    path.join(ROOT, 'native', 'android', 'app', 'src', 'main', 'java', 'tj', 'smartmaktab', 'app', 'MainActivity.java'),
    'utf8',
  );
  assert.match(mainActivityJava, /lastBackPressMs/, 'Android MainActivity must require double-Back to exit from cabinet root');

  const manifestRaw = await fs.readFile(path.join(ROOT, 'manifest.webmanifest'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  assert.ok(manifest.share_target, 'PWA manifest must declare share_target for banking receipts');
  assert.equal(manifest.share_target.method, 'POST');

  const androidXml = await fs.readFile(
    path.join(ROOT, 'native', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
    'utf8',
  );
  assert.match(androidXml, /android\.intent\.action\.SEND/);
  assert.match(androidXml, /image\/\*/);
  assert.match(androidXml, /application\/pdf/);
});

test('subscription administrative controls preserve paid time in test mode and restrict access', async () => {
  const db = await bootDb();
  const dev = '00000000-0000-0000-0000-000000000101';
  const user = '00000000-0000-0000-0000-000000000102';
  try {
    await db.query('insert into auth.users (id,email) values ($1,$2),($3,$4)', [dev,'dev101@example.test',user,'u102@example.test']);
    await db.query('insert into smartmaktab_private.platform_developers (user_id) values ($1)', [dev]);
    const org = await asUser(db, dev, 'authenticated', async () => (await db.query("select public.admin_upsert_organization('Школа','school',null,null,'Суғд','Хуҷанд','101') id")).rows[0].id);
    const id = await asUser(db, dev, 'authenticated', async () => (await db.query("select public.admin_assign_membership($1,$2,'teacher','school-teacher') id", [user,org])).rows[0].id);
    const exp = '2030-01-01T00:00:00.000Z';
    await db.query("update public.school_memberships set verification_status='verified',subscription_status='active',subscription_expires_at=$1 where id=$2",[exp,id]);
    await db.query("insert into public.school_students(organization_id,class_code,full_name) values($1,'5А','Тестовый ученик')",[org]);
    let visible = await asUser(db,user,'authenticated',async () => (await db.query('select id from public.school_students where organization_id=$1',[org])).rows);
    assert.equal(visible.length,1);
    await assert.rejects(asUser(db,user,'authenticated',()=>db.query("select public.admin_control_personal_subscription($1,'test',null,true)",[id])), {code:'42501'});
    await asUser(db,dev,'authenticated',()=>db.query("select public.admin_control_personal_subscription($1,'test',null,true)",[id]));
    let row=(await db.query('select subscription_expires_at,subscription_test_locked from public.school_memberships where id=$1',[id])).rows[0];
    assert.equal(new Date(row.subscription_expires_at).toISOString(),exp);
    assert.equal(row.subscription_test_locked,true);
    let status = await asUser(db,user,'authenticated', async () => (await db.query('select public.get_license_status($1) s',[org])).rows[0].s);
    assert.equal(status.effective_status,'test_locked');
    assert.equal(status.access_allowed,false);
    visible = await asUser(db,user,'authenticated',async () => (await db.query('select id from public.school_students where organization_id=$1',[org])).rows);
    assert.equal(visible.length,0);
    await assert.rejects(asUser(db,user,'authenticated',()=>db.query("select public.upsert_school_students($1,'[]'::jsonb)",[org])),{code:'42501'});
    await assert.rejects(asUser(db,user,'authenticated',()=>db.query("select public.create_user_document_folder('Test')")),{code:'42501'});
    await assert.rejects(asUser(db,user,'authenticated',()=>db.query("select public.get_position_document_library('school-teacher',$1,null)",[org])),{code:'42501'});
    const payment = (await db.query("insert into public.payment_submissions(organization_id,submitted_by,receipt_hash,status) values($1,$2,$3,'pending') returning id",[org,user,'e'.repeat(64)])).rows[0].id;
    assert.equal((await db.query('select subscription_test_locked from public.school_memberships where id=$1',[id])).rows[0].subscription_test_locked,true);
    await db.query("update public.payment_submissions set status='verified' where id=$1",[payment]);
    assert.equal((await db.query('select subscription_test_locked from public.school_memberships where id=$1',[id])).rows[0].subscription_test_locked,false);
    visible = await asUser(db,user,'authenticated',async () => (await db.query('select id from public.school_students where organization_id=$1',[org])).rows);
    assert.equal(visible.length,1);
    await asUser(db,user,'authenticated',()=>db.query("select public.upsert_school_students($1,'[]'::jsonb)",[org]));
    await asUser(db,dev,'authenticated',()=>db.query("select public.admin_control_personal_subscription($1,'test',null,true)",[id]));
    await asUser(db,dev,'authenticated',()=>db.query("select public.admin_control_personal_subscription($1,'test',null,false)",[id]));
    row=(await db.query('select subscription_expires_at,subscription_test_locked from public.school_memberships where id=$1',[id])).rows[0];
    assert.equal(new Date(row.subscription_expires_at).toISOString(),exp);
    assert.equal(row.subscription_test_locked,false);
    await asUser(db,dev,'authenticated',()=>db.query("select public.admin_set_license($1,'active','trial_10',now()+interval '1 year',30,'school contract',10,1,2)",[org]));
    await asUser(db,dev,'authenticated',()=>db.query("select public.admin_control_personal_subscription($1,'expire_now')",[id]));
    row=(await db.query('select subscription_expires_at from public.school_memberships where id=$1',[id])).rows[0];
    assert.ok(new Date(row.subscription_expires_at).getTime() <= Date.now());
    assert.equal((await db.query('select count(*)::int count from smartmaktab_private.subscription_admin_audit where membership_id=$1',[id])).rows[0].count,4);
    status = await asUser(db,user,'authenticated', async () => (await db.query('select public.get_license_status($1) s',[org])).rows[0].s);
    assert.equal(status.access_allowed,false);
    assert.equal(status.effective_status,'expired');
  } finally { await db.close(); }
});
