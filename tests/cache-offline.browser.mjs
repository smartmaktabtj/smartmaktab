// The product decision of 2026-12-13: the application works from the browser cache instead of
// an offline package. This test keeps that promise honest: it opens a couple of pages with a
// network, then cuts the network and reloads them, and fails if the cache does not carry them.
// It also records the limits of a cache (a page never opened online is not available offline).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from './helpers/launch.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const SHELL_CACHE_PREFIX = 'smartmaktab-shell-';

async function cachedPaths(page) {
  return page.evaluate(async () => {
    const paths = [];
    for (const key of await caches.keys()) {
      const cache = await caches.open(key);
      for (const request of await cache.keys()) paths.push(new URL(request.url).pathname);
    }
    return paths;
  });
}

async function bodyText(page) {
  return page.evaluate(() => document.body.innerText.trim().slice(0, 120));
}

test('the home page and a cabinet come back from the cache with the network off', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(15000);

    await page.goto(`${base}/index.html`, { waitUntil: 'load' });
    const registration = await page.evaluate(async () => {
      const regs = await navigator.serviceWorker.getRegistrations?.() ?? [];
      await navigator.serviceWorker.ready.catch(() => {});
      return regs.map(reg => reg.scope);
    });
    assert.deepEqual(registration, [`${new URL(base).origin}/`], 'the start screen must register the service worker at the site root');

    const homeText = await bodyText(page);
    await page.waitForTimeout(2500); // let the worker finish caching the static shell

    await page.goto(`${base}/cabinets/school/teacher.html`, { waitUntil: 'load' });
    const cabinetText = await bodyText(page);
    assert.ok(cabinetText.includes('SmartMaktab'), 'the cabinet must render before the network is cut');
    await page.waitForTimeout(2500);

    const cacheNames = await page.evaluate(() => caches.keys());
    assert.ok(cacheNames.some(name => name.startsWith(SHELL_CACHE_PREFIX)), 'a shell cache must exist');
    const paths = await cachedPaths(page);
    assert.ok(paths.includes('/index.html') || paths.includes('/'), 'the home page must be in the cache');
    assert.ok(paths.includes('/cabinets/school/teacher.html'), 'the cabinet page must be in the cache');

    // A real network cut, then a reload of the same URL: only the cache can answer now.
    await context.setOffline(true);

    await page.goto(`${base}/index.html`, { waitUntil: 'load' }).catch(() => {});
    assert.equal((await bodyText(page)).slice(0, 20), homeText.slice(0, 20), 'the home page must come back from the cache');

    await page.goto(`${base}/cabinets/school/teacher.html`, { waitUntil: 'load' }).catch(() => {});
    const offlineCabinetText = await bodyText(page);
    assert.ok(offlineCabinetText.includes('SmartMaktab'), 'the cabinet must come back from the cache');
    assert.ok(offlineCabinetText.length > 20, 'the cabinet must not be an empty error page');

    // The honest limit: a page nobody opened online yet is not in the cache.
    await context.setOffline(false);
    const neverVisited = await page.evaluate(() => caches.keys().then(async names => {
      const paths = [];
      for (const name of names) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) paths.push(new URL(request.url).pathname);
      }
      return paths;
    }));
    assert.ok(!neverVisited.includes('/director/never-opened.html'), 'the cache must not claim pages that were never opened');
  } finally {
    await browser.close();
  }
});
