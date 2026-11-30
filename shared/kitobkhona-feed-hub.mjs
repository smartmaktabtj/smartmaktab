import { smIcon } from './sm-icons.mjs';
import { openKitobkhonaBookModal, isHttpRuntime } from './aliya-school-assistant.mjs';
import { persistentStore } from './cabinet-runtime.mjs';

const HUB_CACHE_KEY = 'sm:kitobkhona-hub-v1';
const BOOKS_RAW_BASE = 'https://raw.githubusercontent.com/sharipovip/books/main/';
const KITOB_SITE_BASE = 'https://sharipovip.github.io/kitobkhona/';
const KITOB_RAW_BASE = 'https://raw.githubusercontent.com/sharipovip/kitobkhona/main/';
const PRESIDENT_API = 'https://controlpanel.president.tj';

function encodeRepoPath(relPath) {
  return String(relPath || '')
    .split('/')
    .filter(Boolean)
    .map(seg => encodeURIComponent(seg))
    .join('/');
}

function rawBookUrl(relPath) {
  if (/^https?:\/\//i.test(relPath)) return relPath;
  return BOOKS_RAW_BASE + encodeRepoPath(relPath);
}

const DEFAULT_PRESIDENT_ITEMS = [
  {
    id: 'pres-1',
    title: 'Паёми Президенти Ҷумҳурии Тоҷикистон муҳтарам Эмомалӣ Раҳмон дар бораи самтҳои асосии сиёсати дохилӣ ва хориҷии ҷумҳурӣ',
    category: 'Паём ва маориф',
    published: '2026-11-26',
    url: 'https://prezident.tj',
    summary: 'Таваҷҷуҳи аввалиндараҷа ба баланд бардоштани сифати таълиму тарбия, рақамикунонии соҳаи маориф, омӯзиши фанҳои дақиқ ва забонҳои хориҷӣ дар муассисаҳои таълимӣ.',
  },
  {
    id: 'pres-2',
    title: 'Суханронии Пешвои миллат дар Рӯзи дониш ва дарси сулҳ бо аҳли маорифи кишвар',
    category: 'Суханрониҳо',
    published: '2026-09-01',
    url: 'https://prezident.tj',
    summary: 'Мактаб ва омӯзгор меҳвари рушди зеҳнии ҷомеа буда, фароҳам овардани шароити муосири таълим ва китобхонаҳои электронӣ вазифаи муҳими давлат мебошад.',
  },
  {
    id: 'pres-3',
    title: 'Баррасии масъалаҳои рушди инфрасохтори муассисаҳои таҳсилоти умумӣ ва дастгирии омӯзгорон',
    category: 'Маориф ва илм',
    published: '2026-11-18',
    url: 'https://prezident.tj',
    summary: 'Тақвияти заминаи моддию техникии мактабҳо, ҳавасмандгардонии омӯзгорон ва тарғиби китобхонӣ миёни наврасону ҷавонон.',
  },
  {
    id: 'pres-4',
    title: 'Озмуни ҷумҳуриявии «Фурӯғи субҳи доноӣ китоб аст» — мактаби маърифат ва худшиносии миллӣ',
    category: 'Фарҳанг ва китоб',
    published: '2026-11-10',
    url: 'https://prezident.tj',
    summary: 'Ҷалби васеи хонандагон ва омӯзгорон ба мутолиаи осори классикону муосирон ва адабиёти ҷаҳон.',
  },
];

const DEFAULT_NEWS_ITEMS = [
  {
    title: 'Таърихи фарҳанги мусиқии тоҷикро аз деворнигораҳои асрҳои VI–VIII метавон мушоҳида кард',
    source: 'АМИТ «Ховар»',
    published: '2026-11-29',
    url: 'https://khovar.tj/2026/11/tarihi-far-angi-musi-ii-to-ikro-az-devornigora-oi-asr-oi-vi-viii-metavon-musho-ida-kard/',
  },
  {
    title: 'Даври чоруми ИМД 2026 — маълумотнома барои хатмкунандагон ва омӯзгорон',
    source: 'Маркази миллии тестӣ',
    published: '2026-11-28',
    url: 'https://ntc.tj/tj/hamai-khabarho/davri-chorumi-imd-2026-ismi-a.html',
  },
  {
    title: 'Ҳуқуқи инсон ва нақши маорифу илм дар таъмини рушди устувор: арзишҳо ва дурнамо',
    source: 'Вазорати маориф ва илм',
    published: '2026-11-25',
    url: 'https://maorif.tj/news/other/uquqi-inson-va-naqsi-maorifu-ilm-dar-taiemini-rusdi-ustuvor-arziso-muskilot-va-durnamo',
  },
  {
    title: 'Таҷлили Рӯзи Парчами давлатии Ҷумҳурии Тоҷикистон дар муассисаҳои таълимӣ ва фарҳангӣ',
    source: 'Шаҳрдории Душанбе',
    published: '2026-11-24',
    url: 'https://dushanbe.tj/',
  },
  {
    title: 'Рушди китобхонаҳои электронӣ ва дастрасии озоди хонандагон ба адабиёти таълимӣ ва бадеӣ',
    source: 'Китобхона',
    published: '2026-11-20',
    url: 'https://sharipovip.github.io/kitobkhona/',
  },
];

export const MAORIF_EDUCATOR_BOOKS = [
  {
    id: 'maorif-1a',
    month: 'Феврал',
    title: 'Забони миллат — ҳастии миллат (Китоби 1)',
    author: 'Эмомалӣ Раҳмон',
    url: rawBookUrl('books/Пешвои Миллат/Забони Миллат - Ҳастии Миллат Китоби-1.pdf'),
  },
  {
    id: 'maorif-1b',
    month: 'Феврал',
    title: 'Забони миллат — ҳастии миллат (Китоби 2)',
    author: 'Эмомалӣ Раҳмон',
    url: rawBookUrl('books/Пешвои Миллат/Забони Миллат - Ҳастии Миллат Китоби-2.pdf'),
  },
  {
    id: 'maorif-2',
    month: 'Март',
    title: 'Чеҳраҳои мондагор',
    author: 'Эмомалӣ Раҳмон',
    url: rawBookUrl('books/Пешвои Миллат/Чеҳраҳои мондагор.pdf'),
  },
  {
    id: 'maorif-3',
    month: 'Апрел',
    title: 'Қобуснома (Насиҳатнома)',
    author: 'Унсурулмаолии Кайковус',
    url: rawBookUrl('books/Адабиёти классикӣ/Шеър/Қобуснома. Унсурулмаолии Кайковус.pdf'),
  },
  {
    id: 'maorif-4',
    month: 'Май',
    title: 'Баҳористон',
    author: 'Абдураҳмони Ҷомӣ',
    url: rawBookUrl('books/Адабиёти классикӣ/Шеър/Баҳористон. Абдураҳмони Ҷомӣ.pdf'),
  },
  {
    id: 'maorif-6',
    month: 'Июл',
    title: 'Ҳасани аробакаш',
    author: 'Мирзо Турсунзода',
    url: rawBookUrl('books/Адабиёти муосир/Шеър/Ҳасани аробакаш. Мирзо Турсунзода.pdf'),
  },
  {
    id: 'maorif-7a',
    month: 'Август',
    title: 'Тоҷикон (Китоби 1)',
    author: 'Бобоҷон Ғафуров',
    url: rawBookUrl('books/Таърих/Тоҷикон. Таърихи қадимтарин, қадим ва асри миёна. Китоби 1. Бобоҷон Ғафуров.pdf'),
  },
  {
    id: 'maorif-7b',
    month: 'Август',
    title: 'Тоҷикон (Китоби 2)',
    author: 'Бобоҷон Ғафуров',
    url: rawBookUrl('books/Таърих/Тоҷикон. Охирҳои асри миёна ва давраи нав. Китоби 2. Бобоҷон Ғафуров.pdf'),
  },
  {
    id: 'maorif-8',
    month: 'Сентябр',
    title: 'Шоҳнома (Ҷилди 1)',
    author: 'Абулқосим Фирдавсӣ',
    url: rawBookUrl('books/Адабиёти классикӣ/Шеър/Шоҳнома. Ҷилди 1. Абулқосим Фирдавсӣ.pdf'),
  },
];

export const STUDENT_RECOMMENDED_BOOKS = [
  { grade: 1, title: 'Гулрӯ', author: 'Убайд Раҷаб', url: rawBookUrl('books/Адабиёти муосир/Ҳикоя ва қисса/Гулру Убайд Рачаб.pdf') },
  { grade: 1, title: 'Рӯбоҳи маккор ва гурги нодон', author: 'Муҳаммад Субҳон', url: rawBookUrl('books/Адабиёти бачагона/Наср/Рӯбоҳи маккор ва гурги нодон.pdf') },
  { grade: 2, title: 'Тӯҳфа ба модар', author: 'Наимҷон Назирӣ', url: rawBookUrl('books/Адабиёти бачагона/Наср/Тӯҳфа ба модар.pdf') },
  { grade: 3, title: 'Озода шав', author: 'Наримон Бақозода', url: rawBookUrl('books/Адабиёти бачагона/Наср/Озода шав.pdf') },
  { grade: 4, title: 'Бӯстон (гулчин)', author: 'Саъдии Шерозӣ', url: rawBookUrl('books/Адабиёти классикӣ/Наср/Бӯстон (шакли электронӣ). Саъдии Шерозӣ.pdf') },
  { grade: 5, title: 'Хонаи бобо', author: 'Кароматуллоҳи Мирзо', url: rawBookUrl('books/Адабиёти бачагона/Наср/Хонаи бобо.pdf') },
  { grade: 5, title: 'Аҷоибот', author: 'Адабиёти бачагона', url: rawBookUrl('books/Адабиёти бачагона/Наср/Аҷоибот.pdf') },
  { grade: 6, title: 'Гулистон ва Панднома', author: 'Саъдии Шерозӣ', url: rawBookUrl('books/Адабиёти классикӣ/Наср/Гулистон. Саъдии Шерозӣ.pdf') },
  { grade: 6, title: 'Муқаддасоти Ватан', author: 'Наҷмиддин Салоҳиддинзода', url: rawBookUrl('books/Адабиёти бачагона/Наср/Муқаддасоти ватан.pdf') },
  { grade: 7, title: 'Муму (қисса)', author: 'И. С. Тургенев', url: rawBookUrl('books/Адабиёти муосир/Ҳикоя ва қисса/Муму (қисса). Иван Сергеевич Тургенев.pdf') },
  { grade: 7, title: 'Каштанка (ҳикоя)', author: 'А. П. Чехов', url: rawBookUrl('books/Адабиёти ҷаҳон/Наср/Каштанка (ҳикоя). Антон Чехов.pdf') },
  { grade: 8, title: 'Ашъори ҳамасрони Рӯдакӣ', author: 'Ахтарони адаб', url: rawBookUrl('books/Адабиёти классикӣ/Шеър/Ашъори ҳамасрони Рӯдакӣ (Ахтарони Адаб, 2).pdf') },
  { grade: 8, title: 'Сафарнома', author: 'Носири Хусрав', url: rawBookUrl('books/Адабиёти классикӣ/Шеър/Сафарнома.pdf') },
  { grade: 9, title: 'Ҷамила', author: 'Чингиз Айтматов', url: rawBookUrl('books/Адабиёти бачагона/Наср/Ҷамила.pdf') },
  { grade: 9, title: 'Доғистони ман', author: 'Расул Ғамзатов', url: rawBookUrl('books/Адабиёти муосир/Ҳикоя ва қисса/Доғистони ман (қиссаи фалсафӣ). Расул Ғамзатов.pdf') },
  { grade: 10, title: 'Ёддоштҳо', author: 'Садриддин Айнӣ', url: rawBookUrl('books/Зиндагинома/Ёддошт/С.Айнӣ-Ёддоштҳо.pdf') },
  { grade: 10, title: 'Навои кибриё (ашъор)', author: 'Нақибхон Туғрал', url: rawBookUrl('books/Адабиёти муосир/Шеър/Навойи кибриё. Куллиёти ашъор. Нақибхон Туғрали Аҳрорӣ.pdf') },
  { grade: 11, title: 'Бандии озод', author: 'Ӯрун Кӯҳзод', url: rawBookUrl('books/Адабиёти муосир/Ҳикоя ва қисса/Бандии озод. Тақвими раҳгум. Ӯрун Кӯҳзод.pdf') },
  { grade: 11, title: 'Истиқлолият неъмати бебаҳост', author: 'Эмомалӣ Раҳмон', url: rawBookUrl('books/Пешвои Миллат/Истиқлолият неъмати бебаҳост.pdf') },
];

const tx = (tg, ru) => (document.documentElement.lang === 'ru' ? ru : tg);
const esc = s => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function readCachedFeed() {
  try {
    const raw = JSON.parse(persistentStore.getItem(HUB_CACHE_KEY) || 'null');
    if (raw && typeof raw === 'object') return raw;
  } catch {}
  return {};
}

function writeCachedFeed(data) {
  try {
    persistentStore.setItem(HUB_CACHE_KEY, JSON.stringify(data));
  } catch {}
}

async function fetchJsonWithTimeout(url, ms = 7500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch {} }, ms);
  try {
    const res = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function formatShortDate(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  return s.slice(0, 16);
}

function openArticleReaderDialog(item) {
  const dlg = document.createElement('dialog');
  dlg.className = 'sm-hub-article-dialog';
  dlg.innerHTML = `
    <div class="sm-hub-article-shell">
      <header class="sm-hub-article-head">
        <div>
          <span class="sm-hub-chip">${esc(item.source || item.category || 'Китобхона')}</span>
          ${item.published ? `<small class="sm-hub-date">${esc(formatShortDate(item.published))}</small>` : ''}
        </div>
        <button type="button" class="button alt sm-compact-btn" data-close-article>✕ ${tx('Пӯшидан', 'Закрыть')}</button>
      </header>
      <h3 class="sm-hub-article-title">${esc(item.title)}</h3>
      <div class="sm-hub-article-body" id="smHubArticleBody">
        <p>${esc(item.summary || item.description || tx('Барои мутолиаи пурраи мавод пайванди расмиро дар зер пахш кунед.', 'Для чтения полного материала перейдите по официальной ссылке ниже.'))}</p>
      </div>
      <footer class="sm-hub-article-foot">
        ${item.url ? `<a class="button sm-compact-btn" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${smIcon('externalLink', 14)}<span>${tx('Гузариш ба манбаъ', 'Открыть источник')}</span></a>` : ''}
      </footer>
    </div>
  `;
  const close = () => {
    try { dlg.close(); } catch {}
    dlg.remove();
  };
  dlg.querySelector('[data-close-article]').addEventListener('click', close);
  dlg.addEventListener('cancel', close);
  dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
  document.body.append(dlg);
  try { dlg.showModal(); } catch { dlg.show(); }

  if (item.numericId) {
    fetchJsonWithTimeout(`${PRESIDENT_API}/api/event/show?id=${encodeURIComponent(item.numericId)}&lang_id=1`, 8500)
      .then(d => {
        const bodyEl = dlg.querySelector('#smHubArticleBody');
        const htmlContent = d?.data?.content || d?.data?.description || '';
        if (bodyEl && htmlContent) {
          const cleanText = String(htmlContent)
            .replace(/<script[\s\S]*?<\/script>/gi, '')
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<\/p>/gi, '\n\n')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<[^>]+>/g, '')
            .replace(/&nbsp;/g, ' ')
            .trim();
          if (cleanText) {
            bodyEl.replaceChildren(...cleanText.split(/\n{2,}/).filter(Boolean).map(para => {
              const p = document.createElement('p');
              p.textContent = para.trim();
              return p;
            }));
          }
        }
      })
      .catch(() => {});
  }
}

export function mountKitobkhonaHub({
  container,
  orgId = '',
  activePosition = 'school-teacher',
  pdfReader = null,
} = {}) {
  if (!container) return null;

  let activeTab = 'maorif';
  let selectedGrade = 'all';
  let searchQuery = '';
  let loadingLive = false;
  const cached = readCachedFeed();
  let presidentItems = Array.isArray(cached.president) && cached.president.length ? cached.president : DEFAULT_PRESIDENT_ITEMS;
  let newsItems = Array.isArray(cached.news) && cached.news.length ? cached.news : DEFAULT_NEWS_ITEMS;
  let studentItems = Array.isArray(cached.students) && cached.students.length ? cached.students : STUDENT_RECOMMENDED_BOOKS;

  const section = container.tagName === 'SECTION' ? container : document.createElement('section');
  section.className = 'sm-kitobkhona-hub no-print';
  section.id = 'smKitobkhonaHub';

  function openRecommendedBook(book, trigger) {
    const payload = { title: book.title, url: book.url, size: book.size || 0 };
    if (isHttpRuntime()) {
      openKitobkhonaBookModal(payload, { orgId, activePosition, trigger });
    } else if (pdfReader) {
      pdfReader.open(payload, { trigger });
    } else {
      window.open(book.url, '_blank', 'noopener,noreferrer');
    }
  }

  async function refreshLiveFeeds() {
    if (loadingLive) return;
    loadingLive = true;
    render();
    try {
      const [presRes, newsRes, tavRes] = await Promise.allSettled([
        fetchJsonWithTimeout(`${PRESIDENT_API}/api/home-event?event_type=news&lang_id=1`, 7500)
          .catch(() => fetchJsonWithTimeout(`${BOOKS_RAW_BASE}president/index.json`, 7500)),
        fetchJsonWithTimeout(`${KITOB_SITE_BASE}news.json`, 7500)
          .catch(() => fetchJsonWithTimeout(`${KITOB_RAW_BASE}news.json`, 7500)),
        fetchJsonWithTimeout(`${KITOB_RAW_BASE}data/tavsiya.json`, 7500),
      ]);

      if (presRes.status === 'fulfilled' && presRes.value) {
        const val = presRes.value;
        const rawArr = Array.isArray(val.data) ? val.data : (Array.isArray(val.items) ? val.items : []);
        const mapped = rawArr.slice(0, 12).map(it => ({
          id: `pres-${it.id || Math.random()}`,
          numericId: it.id || null,
          title: String(it.title || '').trim(),
          category: tx('Президенти ҶТ', 'Президент РТ'),
          published: it.publish_date || it.news_date || it.published || '',
          url: it.remote_url ? (`https://prezident.tj${String(it.remote_url).startsWith('/') ? '' : '/'}${it.remote_url}`) : 'https://prezident.tj',
          summary: String(it.summary || it.description || '').trim(),
        })).filter(it => it.title);
        if (mapped.length) presidentItems = mapped;
      }

      if (newsRes.status === 'fulfilled' && Array.isArray(newsRes.value?.items)) {
        const mappedNews = newsRes.value.items.slice(0, 14).map(it => ({
          title: String(it.title || '').replace(/^\uFEFF/, '').trim(),
          source: String(it.source || 'Хабарҳо').trim(),
          published: it.published || '',
          url: String(it.url || '').trim(),
          description: String(it.description || '').trim(),
        })).filter(it => it.title);
        if (mappedNews.length) newsItems = mappedNews;
      }

      if (tavRes.status === 'fulfilled' && tavRes.value?.grades) {
        const dynStudents = [];
        for (const gObj of Object.values(tavRes.value.grades)) {
          const grade = Number(gObj?.grade) || 1;
          for (const b of (gObj?.main || [])) {
            const u = b?.match?.url || '';
            if (u && /^https?:\/\//i.test(u) && u.toLowerCase().endsWith('.pdf')) {
              dynStudents.push({
                grade,
                title: String(b.title || '').trim(),
                author: String(b.author || '').trim(),
                url: u,
              });
            }
          }
        }
        if (dynStudents.length >= 10) studentItems = dynStudents;
      }

      writeCachedFeed({
        updatedAt: Date.now(),
        president: presidentItems,
        news: newsItems,
        students: studentItems.slice(0, 60),
      });
    } catch {
      // Keep cached/built-in items gracefully.
    } finally {
      loadingLive = false;
      render();
    }
  }

  function renderBodyOnly() {
    const bodyEl = section.querySelector('.sm-hub-body');
    if (!bodyEl) return;
    const q = searchQuery.trim().toLowerCase();
    let bodyHtml = '';
    if (activeTab === 'president') {
      const list = presidentItems.map((it, idx) => ({ it, idx })).filter(({ it }) =>
        !q || `${it.title || ''} ${it.category || ''} ${it.summary || ''}`.toLowerCase().includes(q),
      );
      bodyHtml = list.length
        ? `<div class="sm-hub-list">${list.map(({ it, idx }) => `
        <button type="button" class="sm-hub-news-row" data-pres-idx="${idx}">
          <div class="sm-hub-news-meta">
            <span class="sm-hub-chip is-gold">${esc(it.category || 'prezident.tj')}</span>
            <small>${esc(formatShortDate(it.published))}</small>
          </div>
          <strong>${esc(it.title)}</strong>
        </button>
      `).join('')}</div>`
        : `<p class="small sm-hub-empty">${tx('Мувофиқи дархост чизе ёфт нашуд.', 'Ничего не найдено по запросу.')}</p>`;
    } else if (activeTab === 'news') {
      const list = newsItems.map((it, idx) => ({ it, idx })).filter(({ it }) =>
        !q || `${it.title || ''} ${it.source || ''} ${it.description || ''}`.toLowerCase().includes(q),
      );
      bodyHtml = list.length
        ? `<div class="sm-hub-list">${list.map(({ it, idx }) => `
        <button type="button" class="sm-hub-news-row" data-news-idx="${idx}">
          <div class="sm-hub-news-meta">
            <span class="sm-hub-chip">${esc(it.source || 'Хабар')}</span>
            <small>${esc(formatShortDate(it.published))}</small>
          </div>
          <strong>${esc(it.title)}</strong>
        </button>
      `).join('')}</div>`
        : `<p class="small sm-hub-empty">${tx('Мувофиқи дархост чизе ёфт нашуд.', 'Ничего не найдено по запросу.')}</p>`;
    } else if (activeTab === 'maorif') {
      const list = MAORIF_EDUCATOR_BOOKS.map((b, idx) => ({ b, idx })).filter(({ b }) =>
        !q || `${b.title || ''} ${b.author || ''} ${b.month || ''}`.toLowerCase().includes(q),
      );
      bodyHtml = `
        <div class="sm-hub-subbar">
          <span>${tx('Китобҳои тавсияшуда барои кормандони маориф', 'Рекомендованные книги для работников образования')} (${list.length})</span>
        </div>
        ${list.length ? `<div class="sm-hub-list">
          ${list.map(({ b, idx }) => `
            <div class="sm-hub-book-row">
              <div class="sm-hub-book-info">
                <strong>${esc(b.title)}</strong>
                <small>${esc(b.author)} · ${esc(b.month)}</small>
              </div>
              <button type="button" class="button sm-compact-btn" data-maorif-read="${idx}">
                ${smIcon('bookOpen', 13)}<span>${tx('Хондан', 'Читать')}</span>
              </button>
            </div>
          `).join('')}
        </div>` : `<p class="small sm-hub-empty">${tx('Китоб ёфт нашуд.', 'Книги не найдены.')}</p>`}
      `;
    } else {
      const grades = ['all', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
      const byGrade = selectedGrade === 'all'
        ? studentItems.map((b, idx) => ({ b, origIdx: idx }))
        : studentItems.map((b, idx) => ({ b, origIdx: idx })).filter(({ b }) => String(b.grade) === String(selectedGrade));
      const filtered = byGrade.filter(({ b }) =>
        !q || `${b.title || ''} ${b.author || ''} ${b.grade || ''}`.toLowerCase().includes(q),
      );
      bodyHtml = `
        <div class="sm-hub-grade-pills" role="tablist">
          ${grades.map(g => `
            <button type="button" class="sm-hub-grade-pill${String(selectedGrade) === String(g) ? ' is-active' : ''}" data-hub-grade="${g}">
              ${g === 'all' ? tx('Ҳама', 'Все') : `${g}`}
            </button>
          `).join('')}
        </div>
        ${filtered.length ? `<div class="sm-hub-list">
          ${filtered.map(({ b, origIdx }) => `
            <div class="sm-hub-book-row">
              <div class="sm-hub-book-info">
                <strong>${esc(b.title)}</strong>
                <small>${tx(`Синфи ${b.grade}`, `${b.grade} класс`)}${b.author ? ` · ${esc(b.author)}` : ''}</small>
              </div>
              <button type="button" class="button sm-compact-btn" data-student-orig="${origIdx}">
                ${smIcon('bookOpen', 13)}<span>${tx('Хондан', 'Читать')}</span>
              </button>
            </div>
          `).join('')}
        </div>` : `<p class="small sm-hub-empty">${tx('Китоб ёфт нашуд.', 'Книги не найдены.')}</p>`}
      `;
    }

    bodyEl.innerHTML = bodyHtml;

    bodyEl.querySelectorAll('[data-hub-grade]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedGrade = btn.dataset.hubGrade;
        renderBodyOnly();
      });
    });
    bodyEl.querySelectorAll('[data-pres-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = presidentItems[Number(btn.dataset.presIdx)];
        if (item) openArticleReaderDialog(item);
      });
    });
    bodyEl.querySelectorAll('[data-news-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = newsItems[Number(btn.dataset.newsIdx)];
        if (item) openArticleReaderDialog(item);
      });
    });
    bodyEl.querySelectorAll('[data-maorif-read]').forEach(btn => {
      btn.addEventListener('click', () => {
        const book = MAORIF_EDUCATOR_BOOKS[Number(btn.dataset.maorifRead)];
        if (book) openRecommendedBook(book, btn);
      });
    });
    bodyEl.querySelectorAll('[data-student-orig]').forEach(btn => {
      btn.addEventListener('click', () => {
        const book = studentItems[Number(btn.dataset.studentOrig)];
        if (book) openRecommendedBook(book, btn);
      });
    });
  }

  function render() {
    const tabs = [
      { id: 'president', label: tx('Президент', 'Президент'), icon: 'award' },
      { id: 'news', label: tx('Хабарҳо', 'Новости'), icon: 'globe' },
      { id: 'maorif', label: tx('Барои маориф', 'Педагогам'), icon: 'bookOpen' },
      { id: 'students', label: tx('Барои хонандагон', 'Ученикам'), icon: 'graduationCap' },
    ];

    section.innerHTML = `
      <header class="sm-hub-header">
        <h2>${smIcon('library', 17)}<span>${tx('Китобхона ва навидҳо', 'Библиотека и новости')}</span></h2>
        <div class="sm-hub-head-actions">
          <button type="button" class="button alt sm-compact-btn" data-hub-refresh title="${tx('Навсозии хабарҳо ва китобҳо', 'Обновить новости и книги')}">
            ${smIcon('refreshCw', 13)}<span>${loadingLive ? '…' : tx('Навсозӣ', 'Обновить')}</span>
          </button>
        </div>
      </header>
      <div class="sm-hub-toolbar">
        <nav class="sm-hub-tabs" role="tablist">
          ${tabs.map(t => `
            <button type="button" role="tab" aria-selected="${activeTab === t.id}" class="sm-hub-tab${activeTab === t.id ? ' is-active' : ''}" data-hub-tab="${t.id}">
              ${smIcon(t.icon, 13)}<span>${esc(t.label)}</span>
            </button>
          `).join('')}
        </nav>
        <input type="search" class="sm-hub-search" data-hub-search value="${esc(searchQuery)}" placeholder="${tx('Ҷустуҷӯи китоб ё навид…', 'Поиск книги или новости…')}" aria-label="${tx('Ҷустуҷӯи китоб ё навид', 'Поиск книги или новости')}">
      </div>
      <div class="sm-hub-body"></div>
    `;

    section.querySelectorAll('[data-hub-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.hubTab;
        render();
      });
    });
    const searchInp = section.querySelector('[data-hub-search]');
    searchInp?.addEventListener('input', () => {
      searchQuery = searchInp.value || '';
      renderBodyOnly();
    });
    section.querySelector('[data-hub-refresh]')?.addEventListener('click', () => {
      void refreshLiveFeeds();
    });
    renderBodyOnly();
  }

  if (container !== section) container.append(section);
  document.addEventListener('cabinet:language', render);
  render();
  return { section, refresh: refreshLiveFeeds, render };
}
