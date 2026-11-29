import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { homeView } from './onboarding-fixtures.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const SHOT_DIR = '/tmp/sm-screenshots';

function makeMinimalPdf(textLine = 'SmartMaktab Aliya Test Book Page 1.') {
  const escaped = String(textLine).replace(/([()\\])/g, '\\$1');
  const stream = `BT /F1 12 Tf 20 170 Td (${escaped}) Tj ET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 340 230] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let text = '%PDF-1.4\n';
  const offsets = [0];
  for (const [i, item] of objects.entries()) {
    offsets.push(text.length);
    text += `${i + 1} 0 obj\n${item}\nendobj\n`;
  }
  const pos = text.length;
  text += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`
    + offsets.slice(1).map(x => `${String(x).padStart(10, '0')} 00000 n \n`).join('')
    + `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  return Buffer.from(text);
}

async function mockSupabaseRoutes(page, { isSuperAdmin = false, aliyaEnabled = false } = {}) {
  const orgId = 'aa000000-0000-4000-8000-000000000001';
  await page.route('https://*.supabase.co/**', async route => {
    const url = route.request().url();
    const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers });
    }
    if (url.includes('/rpc/get_my_workspace_context')) {
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          is_super_admin: isSuperAdmin,
          is_admin_manager: false,
          user_id: 'bb000000-0000-4000-8000-000000000001',
          login_name: isSuperAdmin ? 'super_admin' : 'ustod_karim',
          full_name: isSuperAdmin ? 'Супер Админ' : 'Устод Карим',
          memberships: [{
            organization_id: orgId,
            organization_name: 'МТМУ № 88',
            role: isSuperAdmin ? 'director' : 'teacher',
            primary_position: isSuperAdmin ? 'school-director' : 'school-teacher',
            extra_positions: [],
            verification_status: 'verified',
            account_active: true,
            aliya_enabled: aliyaEnabled,
            max_devices: 2,
            max_extra_positions: 1,
          }],
          licenses: [{
            organization_id: orgId,
            status: 'active',
            plan_code: 'std',
            expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
            grace_days: 30,
          }],
          subscription_plans: [
            { code: 'std', title_tg: 'Стандарти мактабӣ', title_ru: 'Школьный стандарт', price_tjs: 15, duration_days: 30, recipient_phone: '907972295', is_active: true },
          ],
          role_tariffs: [
            { position_code: 'school-teacher', title_tg: 'Омӯзгор', title_ru: 'Учитель', base_price_tjs: 15, extra_price_tjs: 10, is_active: true },
            { position_code: 'school-director', title_tg: 'Директор', title_ru: 'Директор', base_price_tjs: 25, extra_price_tjs: 15, is_active: true },
          ],
          receipts: [],
          user_devices: [],
        }),
      });
    }
    if (url.includes('/rpc/get_license_status')) {
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          status: 'active',
          effective_status: 'active',
          days_left: 30,
          grace_days_left: 30,
          aliya_enabled: aliyaEnabled,
        }),
      });
    }
    if (url.includes('/rpc/get_payment_plans')) {
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify([{ code: 'std', title_tg: 'Стандарт', title_ru: 'Стандарт', price_tjs: 15, duration_days: 30, recipient_phone: '907972295', is_active: true }]),
      });
    }
    if (url.includes('/rpc/get_role_tariffs')) {
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify([
          { position_code: 'school-teacher', title_tg: 'Омӯзгор', title_ru: 'Учитель', base_price_tjs: 15, extra_price_tjs: 10, is_active: true },
          { position_code: 'school-director', title_tg: 'Директор', title_ru: 'Директор', base_price_tjs: 25, extra_price_tjs: 15, is_active: true },
        ]),
      });
    }
    if (url.includes('/rpc/get_aliya_school_context')) {
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify(
          (aliyaEnabled || isSuperAdmin)
            ? {
                allowed: true,
                scope: isSuperAdmin ? 'director' : 'teacher',
                active_position: isSuperAdmin ? 'school-director' : 'school-teacher',
                school: { id: orgId, name: 'МТМУ № 88', total_students: 640, total_boys: 330, total_girls: 310, classes_count: 24, total_staff_count: 42, active_teachers_count: 35 },
                self: { full_name: isSuperAdmin ? 'Супер Админ' : 'Устод Карим', active_position: 'school-teacher', my_workloads: [{ subject: 'Информатика', weekly_hours: 18, class_codes: ['7А'] }] },
                staff_workloads: null,
                payroll: null,
              }
            : { allowed: false, reason: 'aliya_not_purchased', aliya_price_tjs: 30 },
        ),
      });
    }
    if (url.includes('/rpc/get_position_document_library')) {
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          categories: [{ id: 'cat-1', position_codes: ['school-teacher'], title_tg: 'Нақшаҳо', title_ru: 'Планы', icon: '📁', sort_order: 10 }],
          subcategories: [{ id: 'sub-1', category_id: 'cat-1', title_tg: 'Нақшаҳои корӣ', title_ru: 'Рабочие планы', sort_order: 10 }],
          templates: [{
            id: 'tpl-1',
            category_id: 'cat-1',
            subcategory_id: 'sub-1',
            position_codes: ['school-teacher'],
            title_tg: 'Нақшаи солонаи корӣ',
            title_ru: 'Годовой рабочий план',
            doc_format: 'word',
            storage_mode: 'inline_html',
            edit_mode: 'full',
            strict_native_only: false,
            html_content: '<p>Намунаи нақшаи солонаи мактаб</p>',
          }],
          folders: [],
          items: [],
          quota: { folders_used: 0, folders_limit: 20, drafts_used: 0, drafts_limit: 50 },
        }),
      });
    }
    if (url.includes('/rpc/')) {
      return route.fulfill({ status: 200, headers, body: JSON.stringify([]) });
    }
    return route.fulfill({ status: 200, headers, body: JSON.stringify([]) });
  });
}

test('Admin portal dark mode contrast, wrapped tabs, sidebar collapse, and mobile overflow containment', async () => {
  await mkdir(SHOT_DIR, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await mockSupabaseRoutes(page, { isSuperAdmin: true, aliyaEnabled: true });

    await page.goto(`${base}/admin/index.html#access_token=mock_admin_token&refresh_token=mock_ref`);
    await page.locator('#admWorkspace').waitFor({ state: 'visible' });

    const shell = page.locator('#admShell');
    assert.equal(await shell.evaluate(el => el.classList.contains('is-sidebar-collapsed')), false);
    await page.locator('#admSidebarCollapseBtn').click();
    assert.equal(await shell.evaluate(el => el.classList.contains('is-sidebar-collapsed')), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('smartmaktab.admin.sidebarCollapsed')), '1');
    await page.locator('#admSidebarCollapseBtn').click();
    assert.equal(await shell.evaluate(el => el.classList.contains('is-sidebar-collapsed')), false);

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), true);
    await page.screenshot({ path: `${SHOT_DIR}/admin-desktop-day.png` });

    await page.locator('#admThemeToggle').click();
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
    await page.waitForTimeout(250);
    const contrastCheck = await page.evaluate(() => {
      const altBtn = document.querySelector('#admThemeToggle');
      const navTab = document.querySelector('.adm-tabs button[aria-selected="true"]');
      const sidebarW = document.querySelector('#admSidebar')?.getBoundingClientRect().width || 0;
      const statusStyle = getComputedStyle(document.querySelector('#admStatus'));
      return {
        altBg: getComputedStyle(altBtn).backgroundColor,
        navBg: getComputedStyle(navTab).backgroundColor,
        statusBg: statusStyle.backgroundColor,
        statusColor: statusStyle.color,
        sidebarW,
        overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
      };
    });
    assert.ok(contrastCheck.sidebarW >= 240, `expanded sidebar width must be >= 240px, got ${contrastCheck.sidebarW}`);
    assert.notEqual(contrastCheck.altBg, 'rgb(255, 255, 255)', 'dark mode alt button must not stay white');
    assert.equal(contrastCheck.statusBg, 'rgb(20, 51, 38)', 'dark mode status bar must use opaque dark emerald');
    assert.equal(contrastCheck.overflow, false, 'desktop dark mode has no horizontal overflow');
    await page.screenshot({ path: `${SHOT_DIR}/admin-desktop-dark.png` });

    // Switch to Documents tab and verify mobile layout without horizontal overflow
    await page.locator('[data-tab="documents"]').click();
    await page.locator('section[data-pane="documents"]').waitFor({ state: 'visible' });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), true);
    await page.screenshot({ path: `${SHOT_DIR}/admin-mobile.png` });

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('Aliya AI fail-closed gate, PDF overpayment warning, Kitobkhona reader iframe without ratings, paid hub & Word AI drawer', async () => {
  await mkdir(SHOT_DIR, { recursive: true });
  const browser = await chromium.launch();
  try {
    const bookPdf = makeMinimalPdf('SmartMaktab Aliya Test Book Page 1.');
    const overpayPdf = makeMinimalPdf('Dushanbe City Amount: 100.00 TJS TX: 987654 Status: Success');

    // Part A: Unpaid user -> fail-closed header & Kitobkhona reader & Overpay PDF scan
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('https://raw.githubusercontent.com/sharipovip/books/**', async route => {
      await route.fulfill({ status: 200, headers: { 'Content-Type': 'application/pdf', 'Access-Control-Allow-Origin': '*' }, body: bookPdf });
    });
    await mockSupabaseRoutes(page, { isSuperAdmin: false, aliyaEnabled: false });
    await page.addInitScript(() => {
      const orgId = 'aa000000-0000-4000-8000-000000000001';
      sessionStorage.setItem('smartmaktab.demo.teacher.v1.demo-a', JSON.stringify({ language: 'tg', teaching: [{ classCode: '1А', subject: 'mathematics' }] }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'tok', user: { id: 'bb000000-0000-4000-8000-000000000001' } }));
      localStorage.setItem('smartmaktab.cloud.last_org.v1', orgId);
    });
    await page.goto(`${base}/cabinets/school/teacher.html?school=demo-a&lang=tg`);
    await homeView(page);

    await page.locator('#smAliyaHeaderBtn').waitFor({ state: 'visible' });
    assert.match(await page.locator('#smAliyaHeaderBtn').innerText(), /30 сом/);
    await page.locator('#smAliyaHeaderBtn').click();
    await page.locator('dialog.sm-aliya-dialog[open]').waitFor({ state: 'visible' });
    await page.screenshot({ path: `${SHOT_DIR}/aliya-gate-unpaid.png` });
    await page.locator('[data-buy-aliya]').click();

    // Verify ?preselectAliya opened step 2 payment with Aliya checked, then advance to step 3 & test PDF overpay warning
    const nextPayBtn = page.locator('button:has-text("Гузаштан ба пардохт"), button:has-text("Перейти к оплате")').first();
    await nextPayBtn.waitFor({ state: 'visible' });
    await nextPayBtn.click();
    const fileInput = page.locator('input[type="file"][accept*="pdf"]').first();
    await fileInput.waitFor({ state: 'visible' });
    await fileInput.setInputFiles({ name: 'overpay-receipt.pdf', mimeType: 'application/pdf', buffer: overpayPdf });
    await page.locator('#smOverpayWarn').waitFor({ state: 'visible' });
    const warnText = await page.locator('#smOverpayWarn').innerText();
    assert.ok(warnText.includes('907 972 295'), `expected refund phone in warning, got: ${warnText}`);
    await page.screenshot({ path: `${SHOT_DIR}/payment-overpay-warn.png` });

    // Return to home view and verify Kitobkhona reader modal opens cleanly without rating stars or likes
    await homeView(page);
    await page.locator('[data-teacher-library]').click();
    await page.locator('#teacherBooks [data-kitobkhona-reader]').first().click();
    const readerIframe = page.frameLocator('dialog.sm-aliya-iframe-dialog[open] iframe');
    await readerIframe.locator('#pageNum, canvas').first().waitFor({ timeout: 15000 });
    assert.equal(await readerIframe.locator('#ratingRow, #btnFav, #btnLike').count(), 0);
    await page.screenshot({ path: `${SHOT_DIR}/kitobkhona-reader-modal.png` });
    await page.locator('[data-close-reader]').click();

    // Part B: Paid session -> Aliya hub + Word Editor ✦ Алия AI drawer + Undo
    const paidPage = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const paidErrors = [];
    paidPage.on('pageerror', e => paidErrors.push(e.message));
    await mockSupabaseRoutes(paidPage, { isSuperAdmin: false, aliyaEnabled: true });
    await paidPage.route('https://sharipovip-aliya-gateway.hf.space/v1/chat', async route => {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ reply: '## Нақшаи ноябр\n\n| № | Чорабинӣ | Муҳлат |\n| --- | --- | --- |\n| 1 | Озмуни информатика | 15.11.2026 |' }),
      });
    });
    await paidPage.addInitScript(() => {
      const orgId = 'aa000000-0000-4000-8000-000000000001';
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'tok', user: { id: 'bb000000-0000-4000-8000-000000000001' } }));
      localStorage.setItem('smartmaktab.cloud.last_org.v1', orgId);
      localStorage.setItem(`smartmaktab.license.v1.${orgId}`, JSON.stringify({ status: 'active', aliya_enabled: true }));
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ activePosition: 'school-teacher', aliyaEnabled: true, organizationName: 'МТМУ № 88' }));
    });
    await paidPage.goto(`${base}/cabinets/school/teacher.html?school=demo-a&lang=tg`);
    await homeView(paidPage);

    // 1) Aliya Hub iframe
    await paidPage.locator('#smAliyaHeaderBtn').click();
    const hubIframe = paidPage.frameLocator('dialog.sm-aliya-iframe-dialog[open] iframe');
    await hubIframe.locator('textarea, input, button').first().waitFor({ timeout: 15000 });
    await paidPage.screenshot({ path: `${SHOT_DIR}/aliya-hub-modal.png` });
    await paidPage.locator('[data-close-iframe]').click();

    // 2) Word editor modal + ✦ Алия AI drawer + table insert + undo
    const docTplBtn = paidPage.locator('#smDocSidebar .sm-doc-file-open', { hasText: 'Нақшаи солонаи корӣ' }).first();
    await docTplBtn.waitFor({ state: 'visible', timeout: 10000 });
    await docTplBtn.click();
    await paidPage.locator('#smWordEditorModal').waitFor({ state: 'visible' });
    await paidPage.locator('[data-we-aliya]').click();
    await paidPage.locator('.sm-we-aliya-drawer').waitFor({ state: 'visible' });
    await paidPage.locator('[data-aliya-act="monthly"]').click();
    await paidPage.locator('[data-aliya-preview] table').waitFor({ state: 'visible' });
    await paidPage.screenshot({ path: `${SHOT_DIR}/word-aliya-drawer.png` });
    await paidPage.locator('[data-aliya-apply="append"]').click();
    assert.ok((await paidPage.locator('.sm-we-sheet').innerText()).includes('Озмуни информатика'));
    await paidPage.locator('[data-aliya-undo]').click();
    assert.ok(!(await paidPage.locator('.sm-we-sheet').innerText()).includes('Озмуни информатика'));
    await paidPage.locator('[data-we-close]').click();

    assert.deepEqual(errors, []);
    assert.deepEqual(paidErrors, []);
  } finally {
    await browser.close();
  }
});

test('Admin Users tab: lists all logins including unpaid, search by login, click login hides password & grants unpaid tester access', async () => {
  await mkdir(SHOT_DIR, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    const orgId = 'aa000000-0000-4000-8000-000000000001';
    const testerId = 'cc000000-0000-4000-8000-000000000011';
    const trialId = 'cc000000-0000-4000-8000-000000000012';
    const paidId = 'cc000000-0000-4000-8000-000000000013';

    let membershipsState = [
      {
        id: 'mem-trial',
        user_id: trialId,
        organization_id: orgId,
        role: 'teacher',
        primary_position: 'school-teacher',
        extra_positions: [],
        max_extra_positions: 0,
        max_devices: 2,
        account_active: true,
        aliya_enabled: false,
        aliya_expires_at: null,
        storage_pack_count: 0,
        storage_pack_expires_at: null,
        verification_status: 'pending',
        subscription_status: 'trial',
        subscription_expires_at: new Date(Date.now() - 86400_000).toISOString(),
        created_at: '2026-11-20T10:00:00Z',
      },
      {
        id: 'mem-paid',
        user_id: paidId,
        organization_id: orgId,
        role: 'director',
        primary_position: 'school-director',
        extra_positions: [],
        max_extra_positions: 0,
        max_devices: 2,
        account_active: true,
        aliya_enabled: true,
        aliya_expires_at: new Date(Date.now() + 90 * 86400_000).toISOString(),
        storage_pack_count: 0,
        storage_pack_expires_at: null,
        verification_status: 'verified',
        subscription_status: 'active',
        subscription_expires_at: new Date(Date.now() + 90 * 86400_000).toISOString(),
        created_at: '2026-11-18T10:00:00Z',
      },
    ];
    let authUsersList = [
      { id: testerId, email: 'tester_no_pay@login.smartmaktab.tj', login_name: 'tester_no_pay', full_name: 'Тестировщик Али', preferred_lang: 'ru', created_at: '2026-11-24T12:00:00Z' },
      { id: trialId, email: 'trial_user@login.smartmaktab.tj', login_name: 'trial_user', full_name: 'Неоплаченный Учитель', preferred_lang: 'tg', created_at: '2026-11-20T10:00:00Z' },
      { id: paidId, email: 'paid_director@login.smartmaktab.tj', login_name: 'paid_director', full_name: 'Оплаченный Директор', preferred_lang: 'tg', created_at: '2026-11-18T10:00:00Z' },
    ];
    const capturedAssignCalls = [];
    const capturedDeleteCalls = [];

    await page.route('https://*.supabase.co/**', async route => {
      const url = route.request().url();
      const method = route.request().method();
      const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });

      if (url.includes('/rpc/get_my_workspace_context')) {
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ is_super_admin: true, is_admin_manager: false, user_id: paidId, login_name: 'super_admin' }),
        });
      }
      if (url.includes('/rest/v1/organizations')) {
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify([{ id: orgId, name: 'МТМУ № 88', kind: 'school', region_name: 'Суғд', district_name: 'Хуҷанд', school_code: 'SM-088' }]),
        });
      }
      if (url.includes('/rest/v1/school_memberships')) {
        return route.fulfill({ status: 200, headers, body: JSON.stringify(membershipsState) });
      }
      if (url.includes('/rest/v1/school_licenses')) {
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify([{ id: 'lic-1', organization_id: orgId, status: 'active', plan_code: 'std', expires_at: '2027-01-01T00:00:00Z', grace_days: 30, max_accounts: 20, max_positions_per_account: 3, default_max_devices: 2 }]),
        });
      }
      if (url.includes('/functions/v1/admin-users')) {
        const body = JSON.parse(route.request().postData() || '{}');
        if (body.action === 'list_users') {
          return route.fulfill({ status: 200, headers, body: JSON.stringify({ users: authUsersList }) });
        }
        if (body.action === 'delete_user') {
          capturedDeleteCalls.push(body);
          authUsersList = authUsersList.filter(u => u.id !== body.user_id);
          membershipsState = membershipsState.filter(m => m.user_id !== body.user_id);
          return route.fulfill({ status: 200, headers, body: JSON.stringify({ deleted: true, user_id: body.user_id }) });
        }
        if (body.action === 'assign_or_create') {
          capturedAssignCalls.push(body);
          const nextExpires = body.grant_days > 0
            ? new Date(Date.now() + body.grant_days * 86400_000).toISOString()
            : new Date(Date.now() - 60_000).toISOString();
          membershipsState = [
            {
              id: 'mem-tester-granted',
              user_id: body.user_id,
              organization_id: body.org_id,
              role: body.role,
              primary_position: body.primary_position,
              extra_positions: body.extra_positions || [],
              max_extra_positions: body.max_extra_positions ?? 0,
              max_devices: body.max_devices ?? 2,
              account_active: body.account_active !== false,
              aliya_enabled: body.aliya_enabled === true,
              aliya_expires_at: body.aliya_enabled ? nextExpires : null,
              storage_pack_count: body.storage_pack_count ?? 0,
              storage_pack_expires_at: (body.storage_pack_count ?? 0) > 0 ? nextExpires : null,
              verification_status: 'verified',
              subscription_status: body.grant_days === 0 ? 'expired' : 'active',
              subscription_expires_at: nextExpires,
              created_at: '2026-11-24T12:00:00Z',
            },
            ...membershipsState,
          ];
          return route.fulfill({
            status: 200,
            headers,
            body: JSON.stringify({
              user_id: body.user_id,
              login_name: body.login || 'tester_no_pay',
              membership_id: 'mem-tester-granted',
              created: false,
              temporary_password: null,
            }),
          });
        }
      }
      if (url.includes('/rpc/get_role_tariffs')) {
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify([
            { position_code: 'school-teacher', title_tg: 'Омӯзгор', title_ru: 'Учитель', base_price_tjs: 15, extra_price_tjs: 5, default_max_devices: 2, can_receive_login: true },
            { position_code: 'school-director', title_tg: 'Директор', title_ru: 'Директор', base_price_tjs: 25, extra_price_tjs: 10, default_max_devices: 2, can_receive_login: true },
          ]),
        });
      }
      return route.fulfill({ status: 200, headers, body: JSON.stringify([]) });
    });

    await page.addInitScript(() => {
      localStorage.setItem('smartmaktab.admin.lang', 'ru');
    });
    await page.goto(`${base}/admin/index.html#access_token=mock_admin_token&refresh_token=mock_ref`);
    await page.locator('#admWorkspace').waitFor({ state: 'visible' });
    await page.locator('[data-tab="roles"]').click();
    await page.locator('section[data-pane="roles"]').waitFor({ state: 'visible' });

    // 1) Editor modal is hidden by default; all 3 users appear in #rolesTbody
    assert.equal(await page.locator('#roleEditorModal').isHidden(), true);
    await page.locator('#rolesTbody .adm-login-btn', { hasText: 'tester_no_pay' }).waitFor({ state: 'visible' });
    assert.equal(await page.locator('#rolesTbody tr').count(), 3);

    // 2) Search by login using the search input & search button
    await page.locator('#roleUserSearch').fill('tester_no');
    await page.locator('#roleUserSearchBtn').click();
    assert.equal(await page.locator('#rolesTbody tr').count(), 1);
    await page.locator('#roleUserSearchClearBtn').click();
    assert.equal(await page.locator('#rolesTbody tr').count(), 3);

    // 3) Click on login -> opens modal, populates selected user banner, HIDES & disables new-account inputs
    await page.locator('#rolesTbody .adm-login-btn', { hasText: 'tester_no_pay' }).click();
    await page.locator('#roleEditorModal').waitFor({ state: 'visible' });
    await page.locator('#roleSelectedCard').waitFor({ state: 'visible' });
    assert.match(await page.locator('#roleSelectedLoginText').innerText(), /tester_no_pay/);
    assert.equal(await page.locator('#roleNewAccountBox').isHidden(), true);
    assert.equal(await page.locator('#roleUserId').evaluate(el => el.disabled), true);
    assert.equal(await page.locator('#roleUserId').evaluate(el => el.required), false);
    assert.equal(await page.locator('#roleDeleteUserBtn').isVisible(), true);

    // 4) Click 1-button tester preset (365 days + Aliya + Pro Storage) and save -> closes modal automatically
    await page.locator('#roleTesterPresetBtn').click();
    assert.equal(await page.locator('#roleGrantFreeAccess').isChecked(), true);
    assert.equal(await page.locator('#roleAliyaEnabled').isChecked(), true);
    assert.equal(await page.locator('#roleProStorageEnabled').isChecked(), true);
    await page.screenshot({ path: `${SHOT_DIR}/admin-roles-grant-tester.png` });

    await page.locator('#roleSubmitBtn').click();
    await page.locator('#roleEditorModal').waitFor({ state: 'hidden' });
    assert.equal(capturedAssignCalls.length, 1);
    assert.equal(capturedAssignCalls[0].user_id, testerId);
    assert.equal(capturedAssignCalls[0].login, undefined);
    assert.equal(capturedAssignCalls[0].grant_days, 365);
    assert.equal(capturedAssignCalls[0].aliya_enabled, true);
    assert.equal(capturedAssignCalls[0].storage_pack_count, 1);
    assert.equal(capturedAssignCalls[0].password, undefined);
    assert.equal(capturedAssignCalls[0].reset_password, false);

    // Row now shows active paid/granted status, Aliya badge, and Pro badge; issued password card remains hidden
    assert.equal(await page.locator('#issuedAccessCard').isHidden(), true);
    const testerRowText = await page.locator('#rolesTbody tr', { hasText: 'tester_no_pay' }).innerText();
    assert.ok(testerRowText.includes('Доступ до'));
    assert.ok(testerRowText.includes('✦ Алия'));
    assert.ok(testerRowText.includes('💾 Pro +50'));

    // 5) Clicking "+ Новый пользователь" opens modal in create mode & Cancel closes it
    await page.locator('#roleNewUserBtn').click();
    await page.locator('#roleEditorModal').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#roleNewAccountBox').isVisible(), true);
    assert.equal(await page.locator('#roleUserId').evaluate(el => el.disabled), false);
    assert.equal(await page.locator('#roleUserId').evaluate(el => el.required), true);
    await page.locator('#roleModalCancelBtn').click();
    await page.locator('#roleEditorModal').waitFor({ state: 'hidden' });

    // 6) Self-admin row (paid_director) hides delete button; tester_no_pay can be deleted completely via modal confirm
    await page.locator('#rolesTbody .adm-login-btn', { hasText: 'paid_director' }).click();
    await page.locator('#roleEditorModal').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#roleDeleteUserBtn').isHidden(), true);
    await page.locator('#roleModalCloseBtn').click();

    await page.locator('#rolesTbody .adm-login-btn', { hasText: 'tester_no_pay' }).click();
    await page.locator('#roleEditorModal').waitFor({ state: 'visible' });
    await page.locator('#roleDeleteUserBtn').click();
    await page.locator('.sm-dlg-backdrop .sm-dlg-btn.danger').click();
    await page.locator('#roleEditorModal').waitFor({ state: 'hidden' });

    assert.equal(capturedDeleteCalls.length, 1);
    assert.equal(capturedDeleteCalls[0].user_id, testerId);
    assert.equal(await page.locator('#rolesTbody tr', { hasText: 'tester_no_pay' }).count(), 0);
    assert.equal(await page.locator('#rolesTbody tr').count(), 2);

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('Cabinet settings: user self-deletes account with double confirm, wipes local storage, and sees startup deleted notice', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await mockSupabaseRoutes(page, { isSuperAdmin: false, aliyaEnabled: false });

    const selfDeleteCalls = [];
    await page.route('https://*.supabase.co/functions/v1/admin-users', async route => {
      const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const body = JSON.parse(route.request().postData() || '{}');
      if (body.action === 'delete_my_account') {
        selfDeleteCalls.push(body);
        return route.fulfill({ status: 200, headers, body: JSON.stringify({ deleted: true, self: true }) });
      }
      return route.fulfill({ status: 200, headers, body: JSON.stringify({}) });
    });

    await page.addInitScript(() => {
      if (location.search.includes('setup=1')) return;
      const orgId = 'aa000000-0000-4000-8000-000000000001';
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'tok', user: { id: 'bb000000-0000-4000-8000-000000000001' } }));
      localStorage.setItem('smartmaktab.cloud.last_org.v1', orgId);
      localStorage.setItem(`smartmaktab.license.v1.${orgId}`, JSON.stringify({ status: 'active' }));
    });
    await page.goto(`${base}/cabinets/school/teacher.html?school=demo-a&lang=tg`);
    await homeView(page);

    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('#smProfileDangerZone').waitFor({ state: 'visible' });
    await page.locator('#deleteMyAccountBtn').click();

    // Double confirmation
    await page.locator('.sm-dlg-backdrop .sm-dlg-btn.danger').click();
    await page.locator('.sm-dlg-backdrop .sm-dlg-btn.danger').click();

    await page.waitForURL(/index\.html\?setup=1/, { timeout: 10000 });
    await page.locator('#loginError').waitFor({ state: 'visible' });
    const noticeText = await page.locator('#loginError').innerText();
    assert.ok(noticeText.includes('Ҳисоб') || noticeText.includes('Аккаунт'), `expected account deleted notice, got: ${noticeText}`);

    assert.equal(selfDeleteCalls.length, 1);
    const remainingAccountKeys = await page.evaluate(() =>
      Object.keys(localStorage).filter(k => k.startsWith('smartmaktab.') && k !== 'smartmaktab.language.v1'),
    );
    assert.deepEqual(remainingAccountKeys, []);
    assert.equal(await page.evaluate(() => location.search.includes('account_deleted=')), false);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('Step 3 registration: sequential birth date auto-formats DD.MM.YYYY, omits Фанни асосӣ / Давраи кор, and advances cleanly', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await mockSupabaseRoutes(page, { isSuperAdmin: false, aliyaEnabled: false });

    await page.goto(`${base}/index.html?register=1`);
    await page.locator('#primaryChoices input[value="school-teacher"]').check();
    await page.locator('#toExtras').click();
    await page.locator('#toProfile').click();

    const step3Text = await page.locator('[data-step="3"]').innerText();
    assert.equal(step3Text.includes('Фанни асосӣ'), false);
    assert.equal(step3Text.includes('Давраи кор'), false);
    assert.equal(await page.locator('#primaryRoleFields [data-setup-field="work-1"], #primaryRoleFields [data-setup-field="period"]').count(), 0);

    await page.locator('#firstName').fill('Парвиз');
    await page.locator('#lastName').fill('Шарипов');
    await page.locator('#birthYear').click();
    await page.locator('#birthYear').pressSequentially('15051985');
    assert.equal(await page.locator('#birthYear').inputValue(), '15.05.1985');

    await page.locator('#genderSelect').selectOption('male');
    await page.locator('#specialtyInput').fill('Омӯзгор');
    await page.locator('#eduYearsInput').fill('5');
    await page.locator('#educationSelect').selectOption('higher');
    await page.locator('#institutionTypeSelect').selectOption('school');
    await page.locator('#institutionShiftsSelect').selectOption('two');

    // Also test selecting class + subject without clicking Add button (auto-applies cleanly)
    await page.locator('#primaryRoleFields [data-setup-field="instructionLanguage"]').selectOption('tg');
    await page.locator('#primaryRoleFields [data-class-grade]').selectOption('5');
    await page.locator('#primaryRoleFields [data-teaching-subject]').selectOption({ index: 1 });

    await page.locator('#regLogin').fill('111111');
    await page.locator('#regPassword').fill('111111');
    await page.locator('#regPassword2').fill('111111');
    await page.locator('#toSchoolStep').click();

    assert.equal((await page.locator('#primaryError').innerText()).trim(), '');
    await page.locator('[data-step="4"]').waitFor({ state: 'visible' });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('Admin Managers: creates manager with 6-char password, shows local form status & issued card, and passes user_id on edit', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    const mgrList = [];
    const managerCalls = [];
    await page.route('https://*.supabase.co/**', async route => {
      const url = route.request().url();
      const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (url.includes('/rpc/get_my_workspace_context')) {
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            user_id: '03702b73-a307-4aca-b28f-680f4f453726',
            is_super_admin: true,
            is_admin_manager: false,
            admin_permissions: ['orgs', 'verifications', 'roles', 'licenses', 'plans', 'payments', 'documents', 'managers'],
            memberships: [],
          }),
        });
      }
      if (url.includes('/rpc/admin_list_admin_managers')) {
        return route.fulfill({ status: 200, headers, body: JSON.stringify(mgrList) });
      }
      if (url.includes('/functions/v1/admin-users')) {
        const body = JSON.parse(route.request().postData() || '{}');
        if (body.action === 'list_users') {
          return route.fulfill({ status: 200, headers, body: JSON.stringify({ users: [] }) });
        }
        if (body.action === 'create_or_update_admin_manager') {
          managerCalls.push(body);
          const uid = body.user_id || '99999999-9999-4999-8999-999999999001';
          const idx = mgrList.findIndex(m => m.user_id === uid);
          const rec = {
            user_id: uid,
            login_name: body.login || 'mgr_sughd',
            full_name: body.full_name,
            permissions: body.permissions,
            region_scope: body.region_scope || '',
            is_active: body.is_active !== false,
            notes: body.notes || '',
          };
          if (idx >= 0) mgrList[idx] = rec;
          else mgrList.unshift(rec);
          return route.fulfill({
            status: 200,
            headers,
            body: JSON.stringify({ ...rec, created: idx < 0, temporary_password: body.password || null }),
          });
        }
        return route.fulfill({ status: 200, headers, body: JSON.stringify({}) });
      }
      return route.fulfill({ status: 200, headers, body: '[]' });
    });

    await page.addInitScript(() => {
      localStorage.setItem('smartmaktab.admin.session.v1', JSON.stringify({ access_token: 'tok', user: { id: '03702b73-a307-4aca-b28f-680f4f453726' } }));
    });
    await page.goto(`${base}/admin/index.html`);
    await page.locator('#admWorkspace').waitFor({ state: 'visible' });
    await page.locator('.adm-tabs button[data-tab="managers"]').click();

    // 1. Create with 6-character password (previously blocked by minlength="8")
    await page.locator('#mgrLogin').fill('mgr_sughd');
    await page.locator('#mgrFullName').fill('Менеджер Суғд');
    await page.locator('#mgrPassword').fill('111111');
    await page.locator('#mgrRegionScope').selectOption('Суғд');
    await page.locator('#mgrSaveBtn').click();

    await page.locator('#mgrFormStatus').waitFor({ state: 'visible' });
    assert.equal(managerCalls.length, 1);
    assert.equal(managerCalls[0].login, 'mgr_sughd');
    assert.equal(managerCalls[0].password, '111111');
    assert.equal(await page.locator('#mgrIssuedCard').isVisible(), true);
    assert.match(await page.locator('#mgrIssuedText').innerText(), /mgr_sughd[\s\S]*111111/);
    assert.equal(await page.locator('#managersTbody tr', { hasText: 'Менеджер Суғд' }).count(), 1);

    // 2. Edit manager passes user_id
    await page.locator('#managersTbody tr', { hasText: 'Менеджер Суғд' }).locator('button', { hasText: /Таҳрир|Изменить/ }).click();
    await page.locator('#mgrFullName').fill('Менеджер Суғд Нав');
    await page.locator('#mgrSaveBtn').click();

    await page.waitForFunction(() => document.querySelectorAll('#managersTbody tr').length === 1 && document.querySelector('#managersTbody').innerText.includes('Менеджер Суғд Нав'));
    assert.equal(managerCalls.length, 2);
    assert.equal(managerCalls[1].user_id, '99999999-9999-4999-8999-999999999001');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('Admin: auto-refreshes expired token on 401 when saving manager and user Aliya/Pro permissions, and formats network failure cleanly', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    const userId = '047617a0-4ce0-40d8-9a4b-0cf27b559dbd';
    const orgId = 'f36681e9-693f-4d9d-9dff-44ad8eb6676e';
    let tokenVersion = 1;
    const savedCalls = [];
    let forceNetworkError = false;

    await page.route('https://*.supabase.co/**', async route => {
      const url = route.request().url();
      const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (url.endsWith('/auth/v1/token?grant_type=refresh_token')) {
        tokenVersion = 2;
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            access_token: 'fresh-tok',
            refresh_token: 'fresh-ref',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
          }),
        });
      }
      if (url.includes('/rpc/get_my_workspace_context')) {
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            user_id: '03702b73-a307-4aca-b28f-680f4f453726',
            is_super_admin: true,
            is_admin_manager: false,
            admin_permissions: ['orgs', 'verifications', 'roles', 'licenses', 'plans', 'payments', 'documents', 'managers'],
            memberships: [],
          }),
        });
      }
      if (url.includes('/rest/v1/organizations')) {
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify([{ id: orgId, name: 'МТМУ 45', kind: 'school', region_name: 'Хатлон', district_name: 'Кӯлоб' }]),
        });
      }
      if (url.includes('/rest/v1/school_memberships')) {
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify([{
            id: 'mem-1',
            user_id: userId,
            organization_id: orgId,
            role: 'teacher',
            primary_position: 'school-teacher',
            extra_positions: [],
            max_extra_positions: 0,
            max_devices: 2,
            account_active: true,
            aliya_enabled: false,
            storage_pack_count: 0,
            subscription_status: 'trial',
            subscription_expires_at: '2026-12-29T11:38:32Z',
          }]),
        });
      }
      if (url.includes('/rpc/admin_list_admin_managers')) {
        return route.fulfill({ status: 200, headers, body: '[]' });
      }
      if (url.includes('/functions/v1/admin-users')) {
        if (forceNetworkError) {
          return route.abort('failed');
        }
        const authHdr = route.request().headers()['authorization'] || '';
        const body = JSON.parse(route.request().postData() || '{}');
        if (body.action === 'list_users') {
          return route.fulfill({
            status: 200,
            headers,
            body: JSON.stringify({ users: [{ id: userId, email: 'teacher777@login.smartmaktab.tj', login_name: 'teacher777', full_name: 'Омӯзгор 777' }] }),
          });
        }
        if (authHdr !== 'Bearer fresh-tok') {
          return route.fulfill({ status: 401, headers, body: JSON.stringify({ error: 'unauthorized' }) });
        }
        savedCalls.push(body);
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ user_id: userId, login_name: body.login || 'teacher777', created: body.action === 'create_or_update_admin_manager' }),
        });
      }
      return route.fulfill({ status: 200, headers, body: '[]' });
    });

    await page.addInitScript(() => {
      localStorage.setItem('smartmaktab.admin.session.v1', JSON.stringify({
        access_token: 'stale-tok',
        refresh_token: 'ref-1',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: '03702b73-a307-4aca-b28f-680f4f453726' },
      }));
    });
    await page.goto(`${base}/admin/index.html`);
    await page.locator('#admWorkspace').waitFor({ state: 'visible' });

    // 1. Save Admin Manager after 401 -> refreshes token and succeeds
    await page.locator('.adm-tabs button[data-tab="managers"]').click();
    await page.locator('#mgrLogin').fill('davlatzoda');
    await page.locator('#mgrFullName').fill('Давлатзода Дилмурод');
    await page.locator('#mgrSaveBtn').click();
    await page.locator('#mgrFormStatus').waitFor({ state: 'visible' });
    assert.equal(tokenVersion, 2);
    assert.equal(savedCalls.length, 1);
    assert.equal(savedCalls[0].action, 'create_or_update_admin_manager');
    assert.equal(savedCalls[0].login, 'davlatzoda');

    // 2. Save user Aliya + Pro Storage + 365 days in role modal
    await page.locator('.adm-tabs button[data-tab="roles"]').click();
    await page.locator('#rolesTbody tr', { hasText: 'teacher777' }).locator('button').first().click();
    await page.locator('#roleEditorModal').waitFor({ state: 'visible' });
    await page.locator('#roleGrantFreeAccess').check();
    await page.locator('#roleAliyaEnabled').check();
    await page.locator('#roleProStorageEnabled').check();
    await page.locator('#roleSubmitBtn').click();

    await page.locator('#roleEditorModal').waitFor({ state: 'hidden' });
    assert.equal(savedCalls.length, 2);
    assert.equal(savedCalls[1].action, 'assign_or_create');
    assert.equal(savedCalls[1].user_id, userId);
    assert.equal(savedCalls[1].aliya_enabled, true);
    assert.equal(savedCalls[1].storage_pack_count, 1);
    assert.equal(savedCalls[1].grant_days, 365);

    // 3. Simulated network failure shows clear localized message containing Failed to fetch
    forceNetworkError = true;
    await page.locator('.adm-tabs button[data-tab="managers"]').click();
    await page.locator('#mgrLogin').fill('netfail_mgr');
    await page.locator('#mgrFullName').fill('Test Fail');
    await page.locator('#mgrSaveBtn').click();
    await page.locator('#mgrFormStatus').waitFor({ state: 'visible' });
    assert.match(await page.locator('#mgrFormStatus').innerText(), /Failed to fetch/);

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
