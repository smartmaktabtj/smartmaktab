import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from './helpers/launch.mjs';
import { installMockSupabase, TEST_SCHOOL_UUID_1 } from './onboarding-fixtures.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';

for (const width of [320, 390, 768, 1024, 1280, 1440]) {
  test(`Tajik browser UI and complete dashboard fit ${width}px without a native bridge`, async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
      await installMockSupabase(page);
      await page.addInitScript(() => {
        localStorage.setItem('smartmaktab.language.v1', 'ru');
        localStorage.setItem('smartmaktab.admin.lang', 'ru');
      });
      for (const path of ['index.html', 'admin/index.html', 'cabinets/school/director.html', 'cabinets/school/teacher.html']) {
        await page.goto(`${base}/${path}?school=${TEST_SCHOOL_UUID_1}&lang=ru`);
        if (path.startsWith('cabinets/')) await page.locator('#smMainModules button').first().waitFor();
        if (path.startsWith('admin/')) await page.locator('#admLoginCard').waitFor();
        assert.equal(await page.locator('html').getAttribute('lang'), 'tg', path);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${path}: no page overflow`);
        const icon = await page.evaluate(async () => {
          const image = new Image();
          image.src = document.querySelector('link[rel="icon"]').href;
          await image.decode();
          return { width: image.naturalWidth, version: new URL(image.src).searchParams.get('v') };
        });
        assert.ok(icon.width >= 32, `${path}: program icon loads`);
        assert.equal(icon.version, '2');
        if (path.startsWith('admin/')) {
          assert.equal(await page.locator('#admLangToggle').count(), 0);
          assert.equal(await page.evaluate(() => localStorage.getItem('smartmaktab.admin.lang')), 'tg');
        }
        if (path === 'index.html') {
          const toggle = page.locator('#toggleLoginPassword');
          assert.equal(await toggle.getAttribute('aria-label'), 'Нишон додани рамз');
          await toggle.click();
          assert.equal(await toggle.getAttribute('aria-label'), 'Пинҳон кардани рамз');
        }
        if (path.startsWith('cabinets/')) {
          const metrics = await page.evaluate(() => {
            const rect = el => {
              const r = el.getBoundingClientRect();
              return { x: r.x, right: r.right, width: r.width, height: r.height };
            };
            return {
              buttons: [...document.querySelectorAll('#smMainModules button')].map(rect),
              tabs: [...document.querySelectorAll('.sm-right-seg-tabs .sm-doc-tab')].map(el => ({ ...rect(el), scroll: el.scrollWidth, client: el.clientWidth })),
              carousel: document.querySelector('#smMainModules').scrollWidth > document.querySelector('#smMainModules').clientWidth,
              libraryScreen: !!document.querySelector('#smDocBooksHost .sm-home-center-col'),
            };
          });
          assert.ok(metrics.buttons.length >= 1);
          if (width <= 960 && metrics.buttons.length >= 2) {
            assert.ok(metrics.buttons[1].x > metrics.buttons[0].x, `${path}: v5 module rail uses a horizontal row`);
          }
          for (const button of metrics.buttons) {
            if (width > 960) assert.ok(button.x >= -1 && button.right <= width + 1, `${path}: module not clipped by sidebar`);
            assert.ok(button.height >= 40 && button.width >= 100, `${path}: readable module`);
          }
          assert.ok(metrics.libraryScreen, `${path}: real bookshelf/folders stay in the remembered documents tab`);
          for (const tab of metrics.tabs.filter(tab => tab.width > 0)) {
            assert.ok(tab.scroll <= tab.client + 1, `${path}: full Tajik tab label fits`);
            assert.ok(tab.height >= 30, `${path}: compact book/folder tab remains readable`);
          }
        }
      }
    } finally {
      await browser.close();
    }
  });
}

test('document editor uses Tajik controls and touch targets without changing the A4 page', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await page.goto(`${base}/admin/index.html`);
    await page.evaluate(async () => {
      const { openDocumentEditorModal } = await import('../shared/doc-word-editor.mjs');
      openDocumentEditorModal({ title: 'Ҳуҷҷати санҷишӣ', initialHtml: '<p>Матни тоҷикӣ</p>', onSave: async () => ({}) });
    });
    const editor = page.locator('#smWordEditorModal');
    await editor.waitFor();
    const text = await editor.innerText();
    assert.match(text, /Асосӣ/);
    assert.match(text, /Воридкунӣ/);
    assert.match(text, /Тарҳбандӣ/);
    assert.match(text, /Сабт дар система/);
    assert.doesNotMatch(text, /Главная|Вставка|Макет|Сохранить|Закрыть|Печать/);
    for (const selector of ['[data-we-save]', '[data-we-close]', '[data-we-tab="home"]']) {
      assert.ok((await editor.locator(selector).first().boundingBox()).height >= 28, selector);
    }
    assert.equal(await editor.locator('[data-cmd="bold"]').getAttribute('title'), 'Ғафс (Ctrl+B)');
    const sheetWidth = await editor.locator('.sm-we-sheet').evaluate(el => el.offsetWidth);
    assert.ok(sheetWidth >= 790 && sheetWidth <= 795, 'A4 layout stays 210mm before display scaling');
  } finally {
    await browser.close();
  }
});
