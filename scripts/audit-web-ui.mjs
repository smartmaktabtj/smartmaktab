// Read-only UI inventory against a LOCAL preview with synthetic cloud responses.
// It does not submit forms, perform destructive actions, or use production data.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '../tests/helpers/launch.mjs';
import { installMockSupabase, TEST_SCHOOL_UUID_1 } from '../tests/onboarding-fixtures.mjs';

const base = process.env.SM_BASE_URL || 'http://localhost:4180';
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw new Error('Use a local synthetic preview only');
const output = resolve(process.argv[2] || '.cache/audit/ui');
await mkdir(output, { recursive: true });
const registry = JSON.parse(await readFile(new URL('../shared/cabinet-registry.json', import.meta.url), 'utf8'));
const controls = [], windows = [], pages = [];
const browser = await chromium.launch();
function csv(rows, keys) {
  const quote = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
  return '\ufeff' + [keys.map(quote).join(','), ...rows.map(row => keys.map(key => quote(row[key])).join(','))].join('\n') + '\n';
}
try {
  for (const route of [{ id: 'startup', path: 'index.html', title: 'Вход и регистрация' }, ...registry,
    { id: 'admin', path: 'admin/index.html', title: 'Админ-панель' },
    { id: 'portal', path: 'kitobkhona/portal/index.html', title: 'Портал Kitobkhona' }]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // External dependencies are isolated. All cloud reads/writes are synthetic.
    await page.route('**/*', request => {
      const url = new URL(request.request().url());
      return ['localhost', '127.0.0.1'].includes(url.hostname) || ['data:', 'blob:'].includes(url.protocol)
        ? request.continue() : request.abort();
    });
    await installMockSupabase(page, { primaryPosition: route.id });
    if (route.id === 'admin') {
      await page.route('**/rest/v1/rpc/get_my_workspace_context', request => request.fulfill({ contentType: 'application/json', body: JSON.stringify({
        is_super_admin: true, user_id: '33333333-3333-4333-8333-333333333001', memberships: [],
      }) }));
    }
    await page.goto(`${base}/${route.path}?school=${TEST_SCHOOL_UUID_1}&lang=tg${route.id === 'admin' ? '#access_token=synthetic-audit&refresh_token=synthetic-audit' : ''}`);
    if (route.path.startsWith('cabinets/')) await page.locator('#smMainModules').waitFor();
    if (route.id === 'admin') await page.locator('#admWorkspace').waitFor();
    const snapshot = await page.evaluate(() => {
      const text = node => (node?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240);
      const isVisible = node => !!node.getClientRects().length && !node.closest('[hidden]') && getComputedStyle(node).visibility !== 'hidden';
      const selector = node => node.id ? `#${node.id}` : `${node.tagName.toLowerCase()}${[...node.attributes].filter(a => a.name.startsWith('data-')).slice(0, 2).map(a => `[${a.name}="${a.value.replaceAll('"', '')}"]`).join('')}`;
      return {
        controls: [...document.querySelectorAll('button,a[href],input,select,textarea,summary,[role="button"]')].map((node, index) => ({
          index: index + 1, selector: selector(node), tag: node.tagName.toLowerCase(), type: node.getAttribute('type') || '',
          label: node.getAttribute('data-tg') || node.getAttribute('aria-label') || node.getAttribute('title') || text(node.labels?.[0]) || text(node),
          translationKey: node.getAttribute('data-t') || '', visibleOnHome: isVisible(node), disabled: !!node.disabled,
          window: node.closest('dialog,section[id],form[id],[data-pane]')?.id || node.closest('[data-pane]')?.getAttribute('data-pane') || '',
          target: node.getAttribute('aria-controls') || node.getAttribute('data-open-phase2') || node.getAttribute('data-open-view') || node.getAttribute('href') || '',
          status: 'INVENTORY_ONLY_NOT_INDIVIDUALLY_EXECUTED',
        })),
        windows: [...document.querySelectorAll('dialog,section[id],form[id],[data-pane]')].map((node, index) => ({
          index: index + 1, selector: selector(node), tag: node.tagName.toLowerCase(),
          title: text(node.querySelector('h1,h2,h3,legend,summary')), visibleOnHome: isVisible(node),
          status: 'INVENTORY_ONLY_NOT_INDIVIDUALLY_EXECUTED',
        })),
      };
    });
    const prefix = { page: route.path, role: route.id, pageTitle: route.title };
    controls.push(...snapshot.controls.map(row => ({ ...prefix, ...row })));
    windows.push(...snapshot.windows.map(row => ({ ...prefix, ...row })));
    pages.push({ ...prefix, controls: snapshot.controls.length, windows: snapshot.windows.length, errors });
    await page.close();
    console.log(route.id, snapshot.controls.length, snapshot.windows.length, errors.length ? errors.join(';') : 'no runtime errors');
  }
} finally {
  await browser.close();
}
await writeFile(resolve(output, 'ui-controls.csv'), csv(controls, ['page', 'role', 'pageTitle', 'index', 'selector', 'tag', 'type', 'label', 'translationKey', 'visibleOnHome', 'disabled', 'window', 'target', 'status']));
await writeFile(resolve(output, 'ui-windows.csv'), csv(windows, ['page', 'role', 'pageTitle', 'index', 'selector', 'tag', 'title', 'visibleOnHome', 'status']));
await writeFile(resolve(output, 'ui-pages.json'), JSON.stringify(pages, null, 2) + '\n');
console.log(JSON.stringify({ pages: pages.length, controls: controls.length, windows: windows.length }));
