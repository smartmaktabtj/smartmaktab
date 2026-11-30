import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { homeView, pickClass } from './onboarding-fixtures.mjs';

const host = process.env.SM_BASE_URL ?? 'http://localhost:4180';

test('3-column full-height desktop cabinet layout and real sharipovip/kitobkhona portal + reader/news bridges', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1366, height: 820 },
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(10000);

    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.goto(`${host}/cabinets/school/teacher.html?lang=tg`);
    await page.locator('[data-intake-field="first"]').fill('Сорбон');
    await page.locator('[data-intake-field="last"]').fill('Шарипов');
    await page.locator('#saveRoleIntake').click();
    await page.locator('#institutionChoice').selectOption('demo-a');
    await page.locator('#confirmInstitution').click();
    await page.waitForURL(url => url.pathname.endsWith('/school/teacher.html') && url.searchParams.get('school') === 'demo-a');

    await page.locator('#instructionLanguage').selectOption('tg');
    await pickClass(page.locator('#teacherProfileClasses'), '8А');
    await page.getByRole('button', { name: 'Сабти профил' }).click();
    await homeView(page);

    await page.locator('#smHomeSplitGrid').waitFor();
    await page.locator('#smKitobkhonaPortalFrame').waitFor();

    // 1. Verify 3-column full-height desktop layout (Left: Kitobkhona, Center: Books/Folders, Right: Buttons)
    const layout = await page.evaluate(() => {
      const left = document.getElementById('smHomeLeftCol')?.getBoundingClientRect();
      const center = document.getElementById('smHomeCenterCol')?.getBoundingClientRect();
      const right = document.getElementById('smHomeRightCol')?.getBoundingClientRect();
      const dual = document.getElementById('smHomeDualGrid')?.getBoundingClientRect();
      const mods = document.getElementById('smMainModules')?.getBoundingClientRect();
      return {
        leftX: left?.x ?? 0, leftW: left?.width ?? 0, leftH: left?.height ?? 0,
        centerX: center?.x ?? 0, centerW: center?.width ?? 0, centerH: center?.height ?? 0,
        rightX: right?.x ?? 0, rightW: right?.width ?? 0, rightH: right?.height ?? 0,
        dualY: dual?.y ?? 0, dualH: dual?.height ?? 0,
        modsY: mods?.y ?? 0,
        docScrollH: document.documentElement.scrollHeight,
        winH: window.innerHeight,
        sessionKeys: Object.keys(sessionStorage),
      };
    });

    assert.ok(layout.leftW >= 270 && layout.leftW <= 420, `Left Kitobkhona column width expected 270..420px, got ${layout.leftW}`);
    assert.ok(layout.centerX >= layout.leftX + layout.leftW - 2, 'Center column must sit to the right of Left Kitobkhona column');
    assert.ok(layout.centerW >= 220, `Center column must hold textbooks/folders, got ${layout.centerW}px`);
    assert.ok(layout.rightX >= layout.centerX + layout.centerW - 2, 'Right buttons column must sit to the right of Center column');
    assert.ok(layout.rightW >= 185 && layout.rightW <= 290, `Right buttons column must be compact, got ${layout.rightW}px`);
    assert.ok(Math.abs(layout.dualY - layout.modsY) < 24, 'Textbooks/Folders card must sit side-by-side in Center column, NOT stacked under Right buttons');
    assert.ok(layout.leftH >= 520 && layout.centerH >= 520 && layout.rightH >= 520, 'All 3 columns must stretch full desktop height');
    assert.ok(layout.docScrollH <= layout.winH + 2, `Desktop home must have zero outer scroll (${layout.docScrollH} vs ${layout.winH})`);
    assert.equal(layout.sessionKeys.some(k => k.startsWith('kk_')), false, 'Portal iframe must never pollute shared sessionStorage');

    // 2. Verify real sharipovip/kitobkhona portal home inside #smKitobkhonaPortalFrame
    const portalFrame = page.frameLocator('#smKitobkhonaPortalFrame');
    await portalFrame.locator('.home-jumpbar button[data-home-catalog="1"]').waitFor();
    await portalFrame.locator('#newsScroll .news-card-v3').first().waitFor({ timeout: 10000 });
    await portalFrame.locator('#ozmunList').waitFor();
    await portalFrame.locator('#pesvoBooks .book-card-v3').first().waitFor({ timeout: 10000 });

    const portalHomeCheck = await portalFrame.locator('body').evaluate(() => {
      const jumpTexts = [...document.querySelectorAll('.home-jumpbar button')].map(b => b.textContent.trim());
      const heroImg = document.getElementById('heroImg');
      const flagImg = document.querySelector('img[src*="parcham.png"]');
      const emblemImg = document.querySelector('img[src*="nishon.jpg"]');
      const foreignNav = document.querySelector('.nav-bottom, #topProfileBtn, #notifBtn, #kkUpdateBtn, #offlineBooksHomeSection');
      return {
        jumpTexts,
        heroLoaded: Boolean(heroImg && heroImg.complete && heroImg.naturalWidth > 0),
        flagLoaded: Boolean(flagImg && flagImg.complete && flagImg.naturalWidth > 0),
        emblemLoaded: Boolean(emblemImg && emblemImg.complete && emblemImg.naturalWidth > 0),
        foreignNavExists: Boolean(foreignNav),
        newsCount: document.querySelectorAll('#newsScroll .news-card-v3').length,
      };
    });

    assert.deepEqual(
      portalHomeCheck.jumpTexts,
      ['Хабарҳои Президент', 'Ахбори расмӣ', 'Китобҳои Президент', '📚 Китобхона'],
      'Jumpbar must expose all 4 required buttons including 📚 Китобхона',
    );
    assert.equal(portalHomeCheck.heroLoaded, true, 'Hero image must load cleanly with non-zero dimensions');
    assert.equal(portalHomeCheck.flagLoaded, true, 'State flag image must load cleanly');
    assert.equal(portalHomeCheck.emblemLoaded, true, 'State emblem image must load cleanly');
    assert.equal(portalHomeCheck.foreignNavExists, false, 'Unneeded foreign buttons/bottom-nav must be stripped');
    assert.ok(portalHomeCheck.newsCount > 0, 'Official news cards must render inside Kitobkhona');

    // 3. Clicking a news item opens SmartMaktab's in-app news viewer modal (#smInappBrowserModal)
    await page.route('https://**/*', async route => {
      const u = route.request().url();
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
