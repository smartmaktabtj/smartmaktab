import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from './helpers/launch.mjs';
import { homeView, pickClass, installMockSupabase, TEST_SCHOOL_UUID_1 } from './onboarding-fixtures.mjs';

const host = process.env.SM_BASE_URL ?? 'http://localhost:4180';

test('two-column full-height desktop cabinet home and real sharipovip/kitobkhona portal + reader/news bridges', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1366, height: 820 },
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(10000);

    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    // The cabinet onboarding now offers real UUID schools from the registration
    // bootstrap, not the retired demo-* identifiers.
    await installMockSupabase(page);
    await page.goto(`${host}/cabinets/school/teacher.html?lang=tg`);
    await page.locator('[data-intake-field="first"]').fill('Сорбон');
    await page.locator('[data-intake-field="last"]').fill('Шарипов');
    await page.locator('#saveRoleIntake').click();
    await page.locator('#institutionChoice').selectOption(TEST_SCHOOL_UUID_1);
    await page.locator('#confirmInstitution').click();
    await page.waitForURL(url => url.pathname.endsWith('/school/teacher.html') && url.searchParams.get('school') === TEST_SCHOOL_UUID_1);

    await page.locator('#instructionLanguage').selectOption('tg');
    await pickClass(page.locator('#teacherProfileClasses'), '8А');
    await page.getByRole('button', { name: 'Сабти профил' }).click();
    await homeView(page);

    await page.locator('#smHomeSplitGrid').waitFor();
    await page.locator('#smKitobkhonaPortalFrame').waitFor();

    // 1. Verify the current two-column full-height desktop home: the real portal takes the
    // wide left area, the work modules sit in a compact right aside, and the personal books
    // shelf lives in the remembered Books sidebar tab instead of a third Home column.
    const layout = await page.evaluate(() => {
      const left = document.getElementById('smHomeLeftCol')?.getBoundingClientRect();
      const center = document.getElementById('smHomeCenterCol');
      const right = document.getElementById('smHomeRightCol')?.getBoundingClientRect();
      const split = document.getElementById('smHomeSplitGrid');
      return {
        leftX: left?.x ?? 0, leftW: left?.width ?? 0, leftH: left?.height ?? 0,
        centerW: center?.getBoundingClientRect().width ?? 0,
        centerH: center?.getBoundingClientRect().height ?? 0,
        centerParentId: center?.parentElement?.id || '',
        booksHostHidden: document.getElementById('smDocBooksHost')?.hidden ?? false,
        rightX: right?.x ?? 0, rightW: right?.width ?? 0, rightH: right?.height ?? 0,
        splitW: split?.getBoundingClientRect().width ?? 0,
        splitTemplate: split ? getComputedStyle(split).gridTemplateColumns : '',
        docScrollH: document.documentElement.scrollHeight,
        winH: window.innerHeight,
        sessionKeys: Object.keys(sessionStorage),
      };
    });

    assert.ok(layout.leftW >= 600, `Wide Kitobkhona portal column expected at least 600px, got ${layout.leftW}`);
    assert.ok(layout.rightX >= layout.leftX + layout.leftW, 'Right work column must sit to the right of the Kitobkhona column');
    assert.ok(layout.rightW >= 255 && layout.rightW <= 300, `Right work column must stay compact, got ${layout.rightW}px`);
    assert.equal(layout.centerParentId, 'smDocBooksHost', 'Personal books must live in the remembered Books sidebar tab, not a third Home column');
    assert.equal(layout.booksHostHidden, true, 'Books tab content must stay hidden until the user opens it');
    assert.ok(layout.leftH >= 520 && layout.rightH >= 520, 'Both desktop home columns must stretch full height');
    assert.ok(layout.docScrollH <= layout.winH + 2, `Desktop home must have zero outer scroll (${layout.docScrollH} vs ${layout.winH})`);
    assert.equal(layout.sessionKeys.some(k => k.startsWith('kk_')), false, 'Portal iframe must never pollute shared sessionStorage');

    // 2. Verify real sharipovip/kitobkhona portal home inside #smKitobkhonaPortalFrame
    const portalFrame = page.frameLocator('#smKitobkhonaPortalFrame');
    await portalFrame.locator('.home-jumpbar button[data-home-catalog="1"]').waitFor();
    // The news carousel intentionally starts on a random card, so the first DOM card is
    // usually translated outside the clipped strip. Wait for the feed content, not for
    // that first card to be inside the current viewport.
    await portalFrame.locator('#newsScroll .news-card-v3').first().waitFor({ state: 'attached', timeout: 10000 });
    await portalFrame.locator('#ozmunList').waitFor();
    await portalFrame.locator('#pesvoBooks .book-card-v3').first().waitFor({ timeout: 10000 });

    const portalHomeCheck = await portalFrame.locator('body').evaluate(() => {
      const jumpTexts = [...document.querySelectorAll('.home-jumpbar button')].map(b => b.textContent.trim());
      const heroImg = document.getElementById('heroImg');
      const topSymbolsBar = document.querySelector('header.new-top-bar-v3, .state-symbols-v3');
      const topSymbolsHidden = !topSymbolsBar;
      const foreignNav = document.querySelector('.nav-bottom, #topProfileBtn, #notifBtn, #kkUpdateBtn, #offlineBooksHomeSection');
      const foreignNavHidden = !foreignNav || getComputedStyle(foreignNav).display === 'none';
      return {
        jumpTexts,
        heroLoaded: Boolean(heroImg && heroImg.complete && heroImg.naturalWidth > 0),
        topSymbolsHidden,
        foreignNavHidden,
        newsCount: document.querySelectorAll('#newsScroll .news-card-v3').length,
      };
    });

    assert.deepEqual(
      portalHomeCheck.jumpTexts,
      ['Хабарҳои Президент', 'Ахбори расмӣ', 'Китобҳои Президент', '📚 Китобхона'],
      'Jumpbar must expose all 4 required buttons including 📚 Китобхона',
    );
    assert.equal(portalHomeCheck.heroLoaded, true, 'Hero image must load cleanly with non-zero dimensions');
    assert.equal(portalHomeCheck.topSymbolsHidden, true, 'Flag / Emblem / National Anthem top bar must be completely hidden');
    assert.equal(portalHomeCheck.foreignNavHidden, true, 'Unneeded foreign buttons/bottom-nav must be hidden');
    assert.ok(portalHomeCheck.newsCount > 0, 'Official news cards must render inside Kitobkhona');

    // Verify flat non-nested layout & top clearance of first right-column button (Алия AI 30с)
    const flatCheck = await page.evaluate(() => {
      const topBar = document.querySelector('.sm-app-layout .top');
      const firstRightBtn = document.querySelector('#smHomeRightCol button, #smHomeRightCol .sm-module-card');
      const hubCard = document.getElementById('smKitobkhonaHub');
      return {
        firstBtnClearance: firstRightBtn && topBar ? Math.round(firstRightBtn.getBoundingClientRect().top - topBar.getBoundingClientRect().bottom) : 0,
        hubBorder: hubCard ? getComputedStyle(hubCard).borderTopWidth : '',
        hubInLeftCol: !!hubCard?.closest('#smHomeLeftCol'),
        hubRadius: hubCard ? getComputedStyle(hubCard).borderTopLeftRadius : '',
      };
    });
    assert.ok(flatCheck.firstBtnClearance >= 10, `First right button (Алия AI 30с) must have clean top gap from top bar, got ${flatCheck.firstBtnClearance}px`);
    assert.equal(flatCheck.hubInLeftCol, true, 'Kitobkhona portal must sit directly in the left Home column');
    assert.equal(flatCheck.hubBorder, '1px', 'The supplied desktop design frames the portal with a 1px border');
    assert.equal(flatCheck.hubRadius, '18px', 'The supplied desktop design uses an 18px rounded portal frame');

    // 3. Clicking a news item opens SmartMaktab's in-app news viewer modal (#smInappBrowserModal)
    await page.route('https://**/*', async route => {
      const u = route.request().url();
      if (/supabase\.co/i.test(u)) {
        await route.fallback();
        return;
      }
      if (/sharipovip\.github\.io|raw\.githubusercontent\.com|jsdelivr\.net|localhost|127\.0\.0\.1/.test(u)) {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body><h1>Хабари расмӣ дар дохили барнома</h1></body></html>',
      });
    });

    await portalFrame.locator('#newsScroll').scrollIntoViewIfNeeded();
    await portalFrame.locator('#newsScroll').click();
    await page.locator('#smInappBrowserModal').waitFor();
    assert.equal(await page.locator('#smInappBrowserModal [data-sm-news-frame]').isVisible(), true);
    await page.locator('#smInappBrowserModal [data-sm-news-close]').click();
    assert.equal(await page.locator('#smInappBrowserModal').count(), 0);

    // 4. Opening a book from index.html opens SmartMaktab's integrated reader modal
    await portalFrame.locator('#pesvoBooks .book-card-v3').first().click();
    const readerDialog = page.locator('dialog.sm-aliya-iframe-dialog.is-reader[open]');
    await readerDialog.waitFor();
    const readerSrc = await readerDialog.locator('iframe').getAttribute('src');
    assert.match(readerSrc || '', /\/kitobkhona\/reader\.html\?/, 'Opening a book from Kitobkhona must launch SmartMaktab integrated reader');
    await page.keyboard.press('Escape');

    // 5. Clicking 📚 Китобхона opens kitobho.html catalog, and reader.html trampoline also bridges to SmartMaktab reader
    await portalFrame.locator('.home-jumpbar button[data-home-catalog="1"]').click();
    await portalFrame.locator('.catalog-heading').waitFor();
    await portalFrame.locator('#booksGrid').waitFor();

    await portalFrame.locator('body').evaluate(() => {
      location.href = 'reader.html?url=' + encodeURIComponent('https://raw.githubusercontent.com/sharipovip/books/main/books/Kitobhoi%20darsi/sinfi_8/%D0%90%D0%BB%D0%B3%D0%B5%D0%B1%D1%80%D0%B0%20-%208%20(2021).pdf') + '&name=' + encodeURIComponent('Алгебра - 8 (2021)');
    });
    await readerDialog.waitFor();
    await page.keyboard.press('Escape');

    // 6. Verify required subpages load cleanly inside portal iframe (president, contests, maorif-books, adabiyoti-tavsiyashuda)
    for (const subpage of ['president.html', 'contests.html', 'maorif-books.html', 'adabiyoti-tavsiyashuda.html']) {
      await page.evaluate((sp) => {
        const f = document.getElementById('smKitobkhonaPortalFrame');
        f.src = new URL(sp, f.src).href;
      }, subpage);
      await portalFrame.locator('body').waitFor();
      await page.waitForTimeout(250);
      const hasBottomNav = await portalFrame.locator('.nav-bottom').count();
      assert.equal(hasBottomNav, 0, `${subpage} must not render standalone bottom nav`);
    }

    assert.deepEqual(errors, [], `Expected zero page errors across cabinet & portal subpages, got: ${errors.join('; ')}`);
  } finally {
    await browser.close();
  }
});

test('Director UUID refresh stays on Home, Китобҳои дарсии ман is empty until ··· Ба бахши ман, books open immediately, President archive loads, and zero Kitobkhona servers are woken', async () => {
  const browser = await chromium.launch();
  const kitobServerHits = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 820 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    const orgId = 'f36681e9-693f-4d9d-9dff-44ad8eb6676e';
    await page.route('**/*', async route => {
      const u = route.request().url();
      if (/onrender\.com|workers\.dev|kitobkhona-proxy\.vercel\.app|neon\.tech|firebase/i.test(u)) {
        kitobServerHits.push(u);
      }
      if (/supabase\.co/i.test(u)) {
        const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        if (u.includes('/rpc/get_my_workspace_context')) {
          return route.fulfill({
            status: 200,
            headers,
            body: JSON.stringify({
              user_id: 'dir-1',
              login_name: 'dir_21',
              full_name: 'Директори МТМУ №21',
              memberships: [{
                organization_id: orgId,
                organization_name: 'МТМУ №21',
                role: 'director',
                primary_position: 'school-director',
                extra_positions: [],
                verification_status: 'verified',
                account_active: true,
              }],
              licenses: [{ organization_id: orgId, status: 'active', expires_at: new Date(Date.now() + 30 * 86400_000).toISOString() }],
              role_tariffs: [],
              receipts: [],
              user_devices: [],
            }),
          });
        }
        return route.fulfill({ status: 200, headers, body: '[]' });
      }
      if (/controlpanel\.president\.tj/i.test(u)) {
        // Simulate unreachable live President API to prove sharipovip/books archive loads cleanly without error
        await route.abort('failed');
        return;
      }
      if (/president\/meetings\/56404\.json/i.test(u)) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            id: 56404,
            cat: 'meetings',
            cat_label: 'Вохӯриҳо',
            title: 'Мулоқоти Сарвари давлат оид ба рушди маориф',
            publish: '2026-11-28 10:00:00',
            site_path: '/event/meetings/56404',
            teaser: 'Дар мулоқот масъалаҳои рушди мактабҳо баррасӣ шуданд.',
            text: 'Дар мулоқот масъалаҳои рушди мактабҳо ва рақамисозии соҳаи маориф муфассал баррасӣ гардиданд.\n\nСарвари давлат дастурҳои мушаххас доданд.',
            photos: {
              thumbs: ['data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='],
              big: ['data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='],
            },
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.addInitScript((oid) => {
      if (window !== window.top) return;
      localStorage.setItem('smartmaktab.theme.v1', 'dark');
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({
        access_token: 'mock_dir_jwt',
        user: { id: 'dir-1', email: 'dir@smartmaktab.tj' },
      }));
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({
        organizationId: oid,
        schoolName: 'МТМУ №21',
        schoolDistrict: 'Хуҷанд',
        schoolRegion: 'Вилояти Суғд',
        activeRole: 'school-director',
        person: { fullName: 'Директори МТМУ №21', phone: '900112233' },
      }));
    }, orgId);

    // Navigate WITH empty sessionStorage (simulating fresh tab / hard refresh with cloud session)
    await page.goto(`${host}/cabinets/school/director.html?school=${orgId}&lang=tg`);
    await page.locator('#smHomeSplitGrid').waitFor();
    await page.reload();
    await page.locator('#smHomeSplitGrid').waitFor();

    const afterReload = await page.evaluate(() => {
      const art = document.querySelector('article[data-sm-screen]');
      const wsEl = document.getElementById('workspaceSettings');
      const settingsHidden = !wsEl || getComputedStyle(wsEl).display === 'none';
      const theme = document.documentElement.dataset.theme;
      const myBooksText = document.querySelector('.sm-center-books-list')?.innerText || '';
      const bookRowCount = document.querySelectorAll('.sm-center-book-row').length;
      return {
        screen: art?.getAttribute('data-sm-screen'),
        settingsHidden,
        theme,
        myBooksText,
        bookRowCount,
      };
    });
    assert.equal(afterReload.screen, '', 'Refreshing active cloud Director cabinet must stay on Home, never fall back to workspaceSettings');
    assert.equal(afterReload.settingsHidden, true, 'Анкета директора (#workspaceSettings) must stay hidden on refresh');
    assert.equal(afterReload.theme, 'dark', 'Saved dark theme must stay active immediately on refresh');
    assert.equal(afterReload.bookRowCount, 0, 'Director Китобҳои дарсии ман must NOT prefill all catalog textbooks');
    assert.match(afterReload.myBooksText, /Ба бахши ман/, 'Empty state must guide user to add books via ··· -> Ба бахши ман');

    // Open kitobho.html catalog inside portal iframe and test instant open + ··· Ба бахши ман
    const portalFrame = page.frameLocator('#smKitobkhonaPortalFrame');
    await portalFrame.locator('.home-jumpbar button[data-home-catalog="1"]').waitFor();
    await portalFrame.locator('.home-jumpbar button[data-home-catalog="1"]').click();
    await portalFrame.locator('#booksGrid .bk').first().waitFor({ timeout: 15000 });

    // Verify Dӯстдошта / Хатм / Скачать / Мубодила buttons are completely removed from .bk-actions
    const extraBtnsCount = await portalFrame.locator('.bk-actions .btn-favorite, .bk-actions .btn-complete, .bk-actions .btn-download, .bk-actions .btn-share, .bk-actions .btn-read').count();
    assert.equal(extraBtnsCount, 0, 'Extra book popup buttons (Хондан/Дӯстдошта/Хатм/Скачать/Мубодила) must be removed');

    // Clicking the book cover opens SmartMaktab reader modal IMMEDIATELY without opening catalog-actions-dialog
    await portalFrame.locator('#booksGrid .bk .bk-cover').first().click();
    const readerDialog = page.locator('dialog.sm-aliya-iframe-dialog.is-reader[open]');
    await readerDialog.waitFor();
    const actionsDialogOpen = await portalFrame.locator('dialog.catalog-actions-dialog[open]').count();
    assert.equal(actionsDialogOpen, 0, 'Clicking book cover must open reader immediately without popup dialog');
    await page.keyboard.press('Escape');

    // Clicking ··· (.bk-more) opens "+ Ба бахши ман" and adds the book live to Director's "Китобҳои дарсии ман"
    await portalFrame.locator('#booksGrid .bk .bk-more').first().click();
    await portalFrame.locator('dialog.catalog-actions-dialog[open] .btn-mybook').waitFor();
    await portalFrame.locator('dialog.catalog-actions-dialog[open] .btn-mybook').click();

    // The shelf is the remembered "Китобҳо" sidebar tab on desktop; opening it must show
    // the book that was just selected without a reload.
    await page.locator('#smDocSidebar [data-doc-tab="books"]').click();
    await page.locator('.sm-center-book-row').first().waitFor();
    assert.equal(await page.locator('.sm-center-book-row').count(), 1, 'Selected book must appear immediately in Китобҳои дарсии ман');

    // Removing via ✕ clears Китобҳои дарсии ман back to empty state
    await page.locator('.sm-center-book-row .sm-mybook-remove-btn').first().click();
    assert.equal(await page.locator('.sm-center-book-row').count(), 0, 'Removing book must return Китобҳои дарсии ман to empty state');

    // Open President news article (president.html?cat=meetings&id=56404) and verify full archived text loads without error
    await page.evaluate(() => {
      const f = document.getElementById('smKitobkhonaPortalFrame');
      f.src = new URL('president.html?cat=meetings&id=56404', f.src).href;
    });
    await portalFrame.locator('.art .art-title').waitFor({ timeout: 10000 });
    const artText = await portalFrame.locator('#content').innerText();
    assert.doesNotMatch(artText, /Хабар бор карда нашуд/, 'President news article must load from archive without error');
    assert.match(artText, /рушди мактабҳо/, 'Archived President article full text must render cleanly');

    assert.deepEqual(kitobServerHits, [], `Zero Kitobkhona backend servers may be hit, got: ${kitobServerHits.join(', ')}`);
    assert.deepEqual(errors, [], `Expected zero page errors, got: ${errors.join('; ')}`);
  } finally {
    await browser.close();
  }
});

// A cloud cabinet URL must not open the profile just because browser session
// or profile data has not yet been restored. This does not grant cloud access.
test('cloud school URL stays on Home across reloads without cached session or profile', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.goto(`${host}/cabinets/school/director.html?school=f36681e9-693f-4d9d-9dff-44ad8eb6676e&lang=tg`);
    for (let i = 0; i < 3; i++) {
      await page.locator('#smHomeSplitGrid').waitFor();
      assert.equal(await page.locator('article[data-sm-screen]').getAttribute('data-sm-screen'), '');
      assert.equal(await page.locator('#workspaceSettings').isHidden(), true);
      if (i < 2) await page.reload();
    }
    const schoolId = 'f36681e9-693f-4d9d-9dff-44ad8eb6676e';
    assert.doesNotMatch(await page.locator('#workspaceSchool').innerText(), /f36681e9/);
    await page.locator('#workspaceSettingsToggle').click();
    assert.equal(await page.locator('#workspaceSettings').isVisible(), true);
    assert.doesNotMatch(await page.locator('.sm-prof-subline').innerText(), /f36681e9/);
    // Simulate an asynchronously restored cloud profile and membership.
    await page.evaluate((id) => {
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ organizationId: id, organizationName: 'МТМУ 45', fullName: 'Номи корбар' }));
      document.dispatchEvent(new CustomEvent('sm:cloud-context-changed'));
    }, schoolId);
    assert.equal(await page.locator('#workspaceSchool').innerText(), 'МТМУ 45');
    assert.match(await page.locator('.sm-prof-subline').innerText(), /МТМУ 45/);
    assert.match(await page.locator('.sm-prof-name').innerText(), /Номи корбар/);
  } finally {
    await browser.close();
  }
});

test('updated president feed opens a recent fallback article when official API is unavailable', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route('https://controlpanel.president.tj/**', route => route.abort());
    await page.route('https://raw.githubusercontent.com/sharipovip/kitobkhona/main/news.json', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ items: [{
        title: 'Навтарин хабари Президент', source: 'Президенти Тоҷикистон',
        url: 'https://khovar.tj/news/new-president-article', published: '2026-11-30T12:00:00Z',
        desc: 'Матни мухтасари хабар', image: '',
      }] }),
    }));
    await page.goto(`${host}/kitobkhona/portal/president.html?cat=news`);
    await page.getByText('Навтарин хабари Президент').first().click();
    await page.locator('.art-title').waitFor();
    assert.match(await page.locator('.art-title').innerText(), /Навтарин хабари Президент/);
    assert.match(await page.locator('.art-text').innerText(), /Матни мухтасари хабар/);
    assert.equal(await page.locator('.art-site').getAttribute('data-site-url'), 'https://khovar.tj/news/new-president-article');
    assert.equal(await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('kk_prez_art_v2_'))), false);
  } finally { await browser.close(); }
});
