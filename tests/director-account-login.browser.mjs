import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from './helpers/launch.mjs';
import { installMockSupabase, TEST_SCHOOL_UUID_1 } from './onboarding-fixtures.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const cabinet = `${base}/cabinets/school/director.html?school=${TEST_SCHOOL_UUID_1}&lang=tg`;
const sessionKey = 'smartmaktab.cloud.session.v1';

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`director login and saved account survive reload and a new tab without clearing storage at ${viewport.width}px`, async () => {
    const browser = await chromium.launch();
    try {
      // Keep the application's real service worker enabled. The cloud, including
      // the synthetic password and tokens, is mocked; no real account is used.
      const context = await browser.newContext({ viewport, serviceWorkers: 'allow', reducedMotion: 'reduce' });
      await installMockSupabase(context, { primaryPosition: 'school-director' });
      const errors = [];
      context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(`${base}/?setup=1&lang=tg`);
      assert.equal(await page.locator('#loginForm').isVisible(), true);
      // This setting and the session must persist for every subsequent open.
      await page.evaluate(() => localStorage.setItem('smartmaktab.theme.v1', 'dark'));
      await page.locator('#loginIdentifier').fill('synthetic_director');
      await page.locator('#loginPassword').fill('Password123');
      await page.locator('#loginSubmit').click();
      await page.waitForURL('**/cabinets/school/director.html?**');

      const checkHome = async current => {
        // The fallback splash timer alone is NOT evidence that startup worked.
        await current.locator('#smMainModules button').first().waitFor({ timeout: 5000 });
        assert.equal(await current.locator('html').getAttribute('data-theme'), 'dark');
        assert.equal(await current.locator('.layout.sm-app-layout').count(), 1);
        assert.equal(await current.locator('#workspaceSchool').textContent(), 'МТМУ № 1');
        assert.ok(await current.locator('#smMainModules button').count() >= 6);
        const saved = await current.evaluate(key => ({
          token: JSON.parse(localStorage.getItem(key) || 'null')?.access_token,
          org: localStorage.getItem('smartmaktab.cloud.last_org.v1'),
        }), sessionKey);
        assert.ok(saved.token, 'the signed-in session is still present');
        assert.equal(saved.org, TEST_SCHOOL_UUID_1);
        await current.locator('#workspaceSettingsToggle').click();
        await current.locator('#workspaceSettings').waitFor();
        await current.locator('#closeWorkspaceSettings').click();
        assert.deepEqual(errors, []);
      };

      await checkHome(page);
      await page.reload();
      await checkHome(page);
      await page.close();

      const reopened = await context.newPage();
      reopened.setDefaultTimeout(5000);
      await reopened.goto(cabinet);
      await checkHome(reopened);

      // Also exercise expiry of the stored access token, without deleting the
      // session, profile, chosen organization, caches or any local documents.
      await reopened.evaluate(key => {
        const session = JSON.parse(localStorage.getItem(key));
        session.expires_at = Math.floor(Date.now() / 1000) - 120;
        localStorage.setItem(key, JSON.stringify(session));
      }, sessionKey);
      const refreshed = reopened.waitForRequest(request =>
        request.url().includes('/auth/v1/token?grant_type=refresh_token'));
      await reopened.reload();
      await refreshed;
      await checkHome(reopened);
      assert.deepEqual(errors, []);
      await context.close();
    } finally {
      await browser.close();
    }
  });
}
