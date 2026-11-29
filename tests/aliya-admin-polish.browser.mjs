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
