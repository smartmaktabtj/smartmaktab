import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from './helpers/launch.mjs';
import { installMockSupabase, TEST_SCHOOL_UUID_1 } from './onboarding-fixtures.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const cabinets = JSON.parse(await readFile(new URL('../shared/cabinet-registry.json', import.meta.url), 'utf8'));

test('every shipped cabinet initializes without runtime errors or a blocking splash', async () => {
  const browser = await chromium.launch();
  try {
    for (const cabinet of cabinets) {
      const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' });
      try {
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await installMockSupabase(page);
        await page.goto(`${base}/${cabinet.path}?school=${TEST_SCHOOL_UUID_1}&lang=tg`);
        // The fallback hides the splash after eight seconds even if startup throws.
        // Requiring real readiness much earlier ensures that it cannot mask a crash.
        await page.locator('html.sm-workspace-ready').waitFor({ state: 'attached', timeout: 4000 });
        await page.locator('#workspaceSettingsToggle').click({ timeout: 4000 });
        await page.locator('#workspaceSettings').waitFor({ timeout: 4000 });
        const profileTitles = await page.locator('.sm-prof-accordion').evaluateAll(nodes => nodes.flatMap(node => {
          const title = node.querySelector('h2,h3,h4,.eyebrow');
          const expected = title?.dataset.tg || title?.querySelector('[data-tg]')?.dataset.tg;
          return expected ? [{ expected: expected.trim(), actual: node.querySelector('summary .sm-v5-acc-title')?.textContent.trim() }] : [];
        }));
        for (const title of profileTitles) assert.equal(title.actual, title.expected, `${cabinet.path}: translated profile accordion`);
        if (cabinet.id === 'school-director') {
          assert.equal(await page.locator('[data-acc-target="directorCourses"]>summary').innerText(), 'Курсҳои такмили ихтисос');
        }
        assert.deepEqual(errors, [], cabinet.path);
        if (cabinet.id === 'school-teacher') {
          assert.ok(await page.locator('#teacherProfileClasses [data-class-grade]').count(), 'teacher editor initialized');
        }
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});

for (const viewport of [{ width: 1568, height: 754 }, { width: 390, height: 844 }]) {
  test(`director home is not blank in dark mode at ${viewport.width}px`, async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport, serviceWorkers: 'block', reducedMotion: 'reduce' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await installMockSupabase(page);
      await page.addInitScript(() => localStorage.setItem('smartmaktab.theme.v1', 'dark'));
      await page.goto(`${base}/cabinets/school/director.html?school=${TEST_SCHOOL_UUID_1}&lang=tg`);
      await page.locator('html.sm-workspace-ready').waitFor({ state: 'attached', timeout: 4000 });
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
      assert.equal(await page.locator('.layout.sm-app-layout').count(), 1);
      const modules = page.locator('#smMainModules button');
      assert.ok(await modules.count() >= 6, 'the home modules were mounted');
      for (const button of await modules.all()) {
        assert.equal(await button.isVisible(), true);
        assert.ok((await button.innerText()).trim(), 'a home module has a label');
        const bounds = await button.boundingBox();
        assert.ok(bounds.width > 100 && bounds.height >= 30, 'a home module is not collapsed');
        if (viewport.width > 960) assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1, 'a home module fits the screen');
        else assert.equal(await button.evaluate(el=>el.closest('#smMainModules').scrollWidth >= el.closest('#smMainModules').clientWidth),true,'phone modules stay inside a scrollable v5 rail');
        assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= viewport.height, 'a home module is in the viewport');
      }
      const shell = await page.locator('#smWorkspaceShell').boundingBox();
      assert.ok(shell.height >= viewport.height / 2, 'workspace fills the available screen');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.locator('#workspaceSettingsToggle').click({ timeout: 4000 });
      await page.locator('#workspaceSettings').waitFor();
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
}
