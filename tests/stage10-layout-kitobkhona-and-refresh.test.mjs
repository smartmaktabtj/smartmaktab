import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();

test('Stage 10: Director refresh splash guard, empty-by-default Китобҳои дарсии ман, and flat non-nested layout CSS', async () => {
  const [directorHtml, workspacePageJs, cabinetsJs, cabinetsCss, docSidebarJs] = await Promise.all([
    fs.readFile(path.join(ROOT, 'cabinets', 'school', 'director.html'), 'utf8'),
    fs.readFile(path.join(ROOT, 'shared', 'workspace-page.mjs'), 'utf8'),
    fs.readFile(path.join(ROOT, 'shared', 'cabinets.mjs'), 'utf8'),
    fs.readFile(path.join(ROOT, 'shared', 'cabinets.css'), 'utf8'),
    fs.readFile(path.join(ROOT, 'shared', 'doc-sidebar.mjs'), 'utf8'),
  ]);

  // 1. Pre-boot splash never prematurely fires at 3200ms before window.load, and restores data-theme synchronously
  assert.doesNotMatch(directorHtml, /setTimeout\(function\(\)\{document\.documentElement\.classList\.add\("sm-workspace-ready"\);\},3200\)/);
  assert.match(directorHtml, /localStorage\.getItem\("smartmaktab\.theme\.v1"\)/);
  assert.match(directorHtml, /window\.addEventListener\("load",done,\{once:true\}\)/);

  // 2. Cloud UUID refresh stays configured on Home (never drops to Анкета директора)
  assert.match(cabinetsJs, /hasSelectedCloudSchool/);
  assert.match(cabinetsJs, /configured:\(!!workspace\|\|hasSelectedCloudSchool\)&&!!selectedDemoSchool/);

  // 3. Non-teacher Китобҳои дарсии ман reads only user-selected kk_my_books_v1, never allSchoolBooks()
  assert.doesNotMatch(workspacePageJs, /allSchoolBooks/);
  assert.match(workspacePageJs, /export function readUserMyBooks\(\)/);
  assert.match(workspacePageJs, /export function removeUserMyBook\(/);
  assert.match(workspacePageJs, /sm-kitobkhona-mybooks-changed/);

  // 4. Flat non-nested layout + top clearance for Алия AI 30с + reduced outer margins
  assert.match(cabinetsCss, /\.sm-home-right-col\{padding-top:5px;padding-bottom:6px\}/);
  assert.match(cabinetsCss, /\.sm-right-switcher-card\.sm-home-dual-grid\{[^}]*background:transparent;border:0/);
  assert.match(cabinetsCss, /\.sm-kitobkhona-hub\.sm-kitobkhona-portal-shell\{[^}]*background:transparent;border:0/);
  assert.match(docSidebarJs, /\[data-in-switcher="1"\] \.sm-doc-main-folders\{background:transparent !important;border:0 !important/);
});

test('Stage 10: Kitobkhona removes state symbols bar, opens books immediately on click, keeps ··· Ба бахши ман, and never wakes Kitobkhona servers', async () => {
  const [bridgeJs, kitobhoHtml, indexHtml, configJs] = await Promise.all([
    fs.readFile(path.join(ROOT, 'kitobkhona', 'portal', 'smartmaktab-portal-bridge.js'), 'utf8'),
    fs.readFile(path.join(ROOT, 'kitobkhona', 'portal', 'kitobho.html'), 'utf8'),
    fs.readFile(path.join(ROOT, 'kitobkhona', 'portal', 'index.html'), 'utf8'),
    fs.readFile(path.join(ROOT, 'kitobkhona', 'portal', 'config.js'), 'utf8'),
  ]);

  // 1. The state symbols top bar is absent from the portal HTML, not just hidden.
  assert.doesNotMatch(indexHtml, /<header[^>]*class="new-top-bar-v3"/);
  assert.doesNotMatch(indexHtml, /class="state-symbols-v3"/);
  assert.match(bridgeJs, /header\.new-top-bar-v3,\s*\.state-symbols-v3,\s*#symbolModal,\s*#weatherModal,\s*#announcementBannerTop/);
  assert.match(bridgeJs, /sm-kitobkhona-mybooks-changed/);

  // 2. Clicking book cover or title opens immediately; ··· opens only Ба бахши ман (no Дӯстдошта/Хатм/Скачать/Мубодила)
  assert.match(kitobhoHtml, /onclick="openCardDirectly\(this\.closest\('\.bk'\)\)"/);
  assert.doesNotMatch(kitobhoHtml, /class="btn [^"]*btn-favorite"/);
  assert.doesNotMatch(kitobhoHtml, /class="btn [^"]*btn-complete"/);
  assert.doesNotMatch(kitobhoHtml, /class="btn [^"]*btn-download"/);
  assert.doesNotMatch(kitobhoHtml, /class="btn [^"]*btn-share"/);
  assert.match(kitobhoHtml, /class="bk-more\$\{inMySection\?' is-pinned':''\}"[^>]*onclick="event\.stopPropagation\(\);toggleBookActions\(this\.closest\('\.bk'\)\)">···<\/button>/);
  assert.match(indexHtml, /onclick="openHomeBookMenu\(event,this\)"[^>]*>···<\/button>/);

  // 3. Verify smartMaktabConfigGuard blocks all Kitobkhona backend endpoints
  assert.match(configJs, /EDGE_API_BASE:\s*''/);
  assert.match(configJs, /NEON_API_BASE:\s*''/);
  assert.match(configJs, /SUPABASE_REST:\s*''/);
  assert.match(configJs, /SMARTMAKTAB:\s*true/);
  assert.match(configJs, /window\.getBookStatsBatch\s*=\s*async function/);
  assert.match(configJs, /window\.getActiveAnnouncement\s*=\s*async function/);
});

test('Stage 10: PresidentNews.fetchArticleBundle falls back cleanly to sharipovip/books archive when live API fails', async () => {
  const presidentJs = await fs.readFile(path.join(ROOT, 'kitobkhona', 'portal', 'president.js'), 'utf8');
  const requestedUrls = [];

  const sandbox = {
    window: {},
    localStorage: {
      _map: new Map(),
      getItem(k) { return this._map.has(k) ? this._map.get(k) : null; },
      setItem(k, v) { this._map.set(k, String(v)); },
      removeItem(k) { this._map.delete(k); },
      key(i) { return [...this._map.keys()][i] || null; },
      get length() { return this._map.size; },
    },
    AbortController,
    setTimeout,
    clearTimeout,
    document: {
      createElement() {
        return { innerHTML: '', content: { querySelectorAll: () => [], innerHTML: '' } };
      },
    },
    fetch: async (url) => {
      requestedUrls.push(String(url));
      if (String(url).includes('controlpanel.president.tj')) {
        throw new Error('ECONNREFUSED');
      }
      if (String(url).includes('/president/meetings/56404.json')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              id: 56404,
              cat: 'meetings',
              cat_label: 'Вохӯриҳо',
              title: 'Вохӯрии Президенти Ҷумҳурии Тоҷикистон',
              publish: '2026-11-28 14:00:00',
              site_path: '/event/meetings/56404',
              teaser: 'Мухтасари вохӯрӣ',
              text: 'Параграфи якуми матни пурра.\n\nПараграфи дуюми матни пурра.',
              photos: {
                thumbs: ['https://live.staticflickr.com/test_s.jpg'],
                big: ['https://live.staticflickr.com/test_b.jpg'],
              },
            };
          },
        };
      }
      return { ok: false, status: 404, async json() { return {}; } };
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(presidentJs, sandbox);

  const bundle = await sandbox.window.PresidentNews.fetchArticleBundle(56404, 'meetings');
  assert.equal(bundle.a.id, 56404);
  assert.equal(bundle.a.title, 'Вохӯрии Президенти Ҷумҳурии Тоҷикистон');
  assert.match(bundle.a.text, /<p>Параграфи якуми матни пурра\.<\/p><p>Параграфи дуюми матни пурра\.<\/p>/);
  assert.equal(bundle.ph.thumbs.length, 1);
  assert.equal(bundle.ph.big.length, 1);
  assert.equal(
    requestedUrls.some(u => /onrender|workers\.dev|vercel\.app|neon\.tech/i.test(u)),
    false,
    'PresidentNews must never contact Kitobkhona servers',
  );
});
