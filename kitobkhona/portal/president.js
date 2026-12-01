/* ============================================================
   president.js v105 — Хабарҳои сомонаи Президенти ҶТ (prezident.tj)
   Данные берутся НАПРЯМУЮ с открытого API controlpanel.president.tj
   (CORS разрешён: Access-Control-Allow-Origin: *). Полный текст и фото
   (flickr) показываются ВНУТРИ приложения — на сайт заходить не нужно.
   Если API недоступен — резервная копия из архива робота (books-репо).
   Используется: index.html (компактный раздел) + president.html.
   ============================================================ */
(function () {
  'use strict';

  var API = 'https://controlpanel.president.tj';
  var LANG_ID = 1; // тоҷикӣ
  var CACHE_KEY = 'kk_president_cache_v1';
  var CACHE_TTL = 30 * 60 * 1000; // фақат вақти навсозиро нишон медиҳад; кэши куҳна офлайн нигоҳ дошта мешавад
  var ARCHIVE_URLS = [
    'https://cdn.jsdelivr.net/gh/sharipovip/books@main/president/index.json',
    'https://raw.githubusercontent.com/sharipovip/books/main/president/index.json'
  ];

  // Категории — как в меню сайта prezident.tj
  var CATS = [
    { key: 'news',      label: 'Хабарҳо',              emoji: '📰' },
    { key: 'meetings',  label: 'Вохӯриҳо',             emoji: '🤝' },
    { key: 'speeches',  label: 'Суханрониҳо',          emoji: '🎤' },
    { key: 'trips',     label: 'Сафарҳо',              emoji: '✈️' },
    { key: 'documents', label: 'Санадҳо',              emoji: '📜' },
    { key: 'missives',  label: 'Паём',                 emoji: '✉️' },
    { key: 'telegrams', label: 'Барқияҳо',             emoji: '📨' },
    { key: 'calls',     label: 'Суҳбатҳои телефонӣ',   emoji: '☎️' }
  ];
  var CAT_BY_KEY = {};
  CATS.forEach(function (c) { CAT_BY_KEY[c.key] = c; });

  function apiGet(path, params, ms) {
    var qs = Object.keys(params || {}).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]);
    }).join('&');
    var url = API + path + (qs ? '?' + qs : '');
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms || 4500) : null;
    return fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .finally(function () { if (timer) clearTimeout(timer); });
  }

  // The upstream robot updates this feed independently of SmartMaktab releases.
  // GitHub is a static source, not a Kitobkhona application server. Keep the
  // checked-in snapshot as an offline fallback, and retry after five minutes.
  var NEWS_URLS = [
    'https://raw.githubusercontent.com/sharipovip/kitobkhona/main/news.json',
    'https://cdn.jsdelivr.net/gh/sharipovip/kitobkhona@main/news.json',
    'news.json'
  ];
  var newsPromise = null, newsFetchedAt = 0;
  function loadNewsJson() {
    if (newsPromise && Date.now() - newsFetchedAt < 5 * 60 * 1000) return newsPromise;
    newsFetchedAt = Date.now();
    var i = 0;
    function next() {
      if (i >= NEWS_URLS.length) return Promise.reject(new Error('news feed unavailable'));
      return fetch(NEWS_URLS[i++], { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (d) {
        if (!d || !Array.isArray(d.items) || !presNewsFromJson(d.items).length) throw new Error('empty president feed');
        return d.items;
      }).catch(next);
    }
    newsPromise = next().catch(function (err) { newsPromise = null; throw err; });
    return newsPromise;
  }
  function presHashId(str) {
    var h = 5381;
    for (var i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
    return String(h);
  }
  function dushanbeStamp(iso) {
    var t = Date.parse(iso);
    return isNaN(t) ? '' : new Date(t + 5 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
  }
  function presNewsFromJson(items) {
    return items.filter(function (it) {
      return it && (/president\.tj\/event\/news\/\d+/.test(it.url || '') || it.source === 'Президенти Тоҷикистон');
    }).map(function (it) {
      var url = String(it.url || '');
      var m = url.match(/\/event\/news\/(\d+)/);
      return { id: m ? m[1] : presHashId(url), title: it.title || '', publish: dushanbeStamp(it.published),
        thumb: it.image || '', desc: it.desc || '', site_path: url };
    }).filter(function (it) { return it.id && it.title && it.site_path; });
  }
  function fetchNewsFallback() {
    return loadNewsJson().then(function (items) {
      return presNewsFromJson(items).map(function (it) {
        return { id: it.id, title: it.title, publish: it.publish, thumb: it.thumb,
          has_photos: !!it.thumb, photos_count: it.thumb ? 1 : 0, site_path: it.site_path };
      }).sort(function (a, b) { return b.publish.localeCompare(a.publish); });
    });
  }
  function fetchNewsArticle(id) {
    return loadNewsJson().then(function (items) {
      var hit = presNewsFromJson(items).find(function (it) { return String(it.id) === String(id); });
      if (!hit) throw new Error('news item unavailable');
      var text = hit.desc ? '<p>' + escapePlainHtml(hit.desc) + '</p>' : '';
      text += '<p>Матни пурраи хабар дар сомонаи манбаъ дастрас аст.</p>';
      var ph = hit.thumb ? { thumbs: [hit.thumb], big: [hit.thumb] } : { thumbs: [], big: [] };
      return { a: { id: hit.id, cat: 'news', title: hit.title, publish: hit.publish,
        text: text, site_path: hit.site_path, _fallback: true }, ph: ph };
    });
  }

  // ---------- список новостей категории (12 последних) ----------
  function fetchCat(catKey) {
    return apiGet('/api/home-event', { event_type: catKey, lang_id: LANG_ID })
      .then(function (d) {
        if (!d || !d.success || !Array.isArray(d.data)) throw new Error('bad data');
        return d.data.map(function (it) {
          return {
            id: it.id,
            title: it.title || '',
            publish: it.publish_date || it.news_date || it.created_at || '',
            has_photos: (it.news_flickr_image_relation || []).length > 0,
            photos_count: (it.news_flickr_image_relation || []).length,
            site_path: it.remote_url || ''
          };
        }).filter(function (it) { return it.id && it.title; });
      }).then(function (items) {
        if (catKey === 'news' && !items.length) return fetchNewsFallback();
        return items;
      }).catch(function (err) {
        if (catKey !== 'news') throw err;
        return fetchNewsFallback().catch(function () { throw err; });
      });
  }

  // ---------- фото новости (flickr): small — превью, original — крупные ----------
  var flickrCache = {};
  function fetchPhotos(id) {
    if (flickrCache[id]) return flickrCache[id];
    flickrCache[id] = apiGet('/api/event-flickr-images', { id: id, lang_id: LANG_ID }, 10000)
      .then(function (d) {
        var list = (d && d.success && Array.isArray(d.data)) ? d.data : [];
        var small = [], orig = [];
        list.forEach(function (p) {
          if (!p || !p.src) return;
          if (p.type === 'small') small.push(p.src);
          else if (p.type === 'original') orig.push(p.src);
        });
        var thumbs = small.length ? small : orig;
        return { thumbs: thumbs, big: orig };
      })
      .catch(function () { return { thumbs: [], big: [] }; });
    return flickrCache[id];
  }

  var ARCHIVE_ART_BASES = [
    'https://cdn.jsdelivr.net/gh/sharipovip/books@main/president',
    'https://raw.githubusercontent.com/sharipovip/books/main/president'
  ];

  function escapePlainHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function formatPlainTextToHtml(rawText) {
    var s = String(rawText || '').trim();
    if (!s) return '';
    if (/<(?:p|div|br|ul|ol|blockquote|h[1-6])\b/i.test(s)) return s;
    return s.split(/\n{2,}/).map(function (para) {
      return '<p>' + escapePlainHtml(para.trim()).replace(/\n/g, '<br>') + '</p>';
    }).join('');
  }

  function findCatInCachedLists(id) {
    var byCat = readCache();
    if (!byCat) return '';
    var sid = String(id);
    var keys = Object.keys(byCat);
    for (var i = 0; i < keys.length; i++) {
      var arr = byCat[keys[i]] || [];
      for (var j = 0; j < arr.length; j++) {
        if (String(arr[j].id) === sid) return keys[i];
      }
    }
    return '';
  }

  function findItemInCachedLists(id, preferredCat) {
    var byCat = readCache();
    if (!byCat) return null;
    var sid = String(id);
    var keys = preferredCat ? [preferredCat].concat(Object.keys(byCat)) : Object.keys(byCat);
    for (var i = 0; i < keys.length; i++) {
      var arr = byCat[keys[i]] || [];
      for (var j = 0; j < arr.length; j++) {
        if (String(arr[j].id) === sid) return arr[j];
      }
    }
    return null;
  }

  function fetchArchivedArticleFromCat(id, catKey) {
    var bi = 0;
    var cleanId = encodeURIComponent(String(id).trim());
    var cleanCat = encodeURIComponent(String(catKey).trim());
    function tryBase() {
      if (bi >= ARCHIVE_ART_BASES.length) return Promise.reject(new Error('archive article miss'));
      var u = ARCHIVE_ART_BASES[bi++] + '/' + cleanCat + '/' + cleanId + '.json';
      return fetch(u, { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).catch(tryBase);
    }
    return tryBase().then(function (d) {
      if (!d || (!d.title && !d.text && !d.teaser)) throw new Error('bad archive json');
      var ph = d.photos && typeof d.photos === 'object'
        ? { thumbs: Array.isArray(d.photos.thumbs) ? d.photos.thumbs : [], big: Array.isArray(d.photos.big) ? d.photos.big : [] }
        : { thumbs: [], big: [] };
      if (!ph.thumbs.length && ph.big.length) ph.thumbs = ph.big.slice();
      if (!ph.big.length && ph.thumbs.length) ph.big = ph.thumbs.slice();
      return {
        a: {
          id: d.id || id,
          cat: d.cat || catKey,
          title: d.title || '',
          publish: d.publish || d.date || '',
          teaser: d.teaser || '',
          text: formatPlainTextToHtml(d.text || d.teaser || ''),
          site_path: d.site_path || ''
        },
        ph: ph
      };
    });
  }

  function fetchArchivedArticle(id, catKey) {
    var candidateCats = [];
    function pushCat(k) {
      if (k && CAT_BY_KEY[k] && candidateCats.indexOf(k) === -1) candidateCats.push(k);
    }
    pushCat(catKey);
    pushCat(findCatInCachedLists(id));
    CATS.forEach(function (c) { pushCat(c.key); });

    var idx = 0;
    function tryNextCat() {
      if (idx >= candidateCats.length) {
        var summary = findItemInCachedLists(id, catKey);
        if (summary && summary.title) {
          var fallbackPhotos = summary.thumb ? { thumbs: [summary.thumb], big: [summary.thumb] } : { thumbs: [], big: [] };
          return Promise.resolve({
            a: {
              id: summary.id || id,
              title: summary.title,
              publish: summary.publish || '',
              teaser: '',
              text: '<p>' + escapePlainHtml(summary.title) + '</p>',
              site_path: summary.site_path || ''
            },
            ph: fallbackPhotos
          });
        }
        return Promise.reject(new Error('Хабар ёфт нашуд'));
      }
      return fetchArchivedArticleFromCat(id, candidateCats[idx++]).catch(tryNextCat);
    }
    return tryNextCat();
  }

  // ---------- полный текст новости (live API + резервный архив books-репо) ----------
  function fetchArticleBundle(id, catKey) {
    return apiGet('/api/event/show', { id: id, lang_id: LANG_ID }, 5000)
      .then(function (d) {
        if (!d || !d.success || !d.data || (!d.data.text && !d.data.teaser)) throw new Error('Хабар ёфт нашуд');
        var a = d.data;
        return fetchPhotos(id).then(function (ph) {
          if (ph && (ph.thumbs.length || ph.big.length)) return { a: {
            id: a.id,
            title: a.title || '',
            publish: a.publish_date || a.news_date || '',
            teaser: a.teaser || '',
            text: formatPlainTextToHtml(a.text || a.teaser || ''),
            site_path: a.remote_url || ''
          }, ph: ph };
          // Подтягиваем фото из архива, если Flickr пуст
          return fetchArchivedArticle(id, catKey).then(function (arch) {
            return {
              a: {
                id: a.id,
                title: a.title || arch.a.title || '',
                publish: a.publish_date || a.news_date || arch.a.publish || '',
                teaser: a.teaser || arch.a.teaser || '',
                text: formatPlainTextToHtml(a.text || a.teaser || arch.a.text || ''),
                site_path: a.remote_url || arch.a.site_path || ''
              },
              ph: arch.ph || { thumbs: [], big: [] }
            };
          }, function () {
            return {
              a: {
                id: a.id,
                title: a.title || '',
                publish: a.publish_date || a.news_date || '',
                teaser: a.teaser || '',
                text: formatPlainTextToHtml(a.text || a.teaser || ''),
                site_path: a.remote_url || ''
              },
              ph: { thumbs: [], big: [] }
            };
          });
        });
      })
      .catch(function () {
        if (!catKey || catKey === 'news') return fetchNewsArticle(id).catch(function () { return fetchArchivedArticle(id, catKey); });
        return fetchArchivedArticle(id, catKey);
      });
  }

  function fetchArticle(id, catKey) {
    return fetchArticleBundle(id, catKey).then(function (bundle) {
      if (bundle.ph && (bundle.ph.thumbs.length || bundle.ph.big.length)) {
        flickrCache[id] = Promise.resolve(bundle.ph);
      }
      return bundle.a;
    });
  }

  // ---------- кэш прочитанной новости (localStorage, без TTL) ----------
  // Новость, открытая один раз, сохраняется на устройстве: в следующий раз
  // её можно посмотреть и ПОДЕЛИТЬСЯ ею даже без интернета.
  // v2 invalidates old article snapshots that may have been stored with a
  // previous text-length cap. Keep v1 only as an offline fallback until refresh.
  var ART_PREFIX = 'kk_prez_art_v2_';
  var LEGACY_ART_PREFIX = 'kk_prez_art_v1_';
  function readArticleCache(prefix, id) {
    try {
      var raw = localStorage.getItem(prefix + id);
      if (!raw) return null;
      var c = JSON.parse(raw);
      return c && c.a && c.a.title ? c : null;
    } catch (e) { return null; }
  }
  function artCacheGet(id) {
    var current = readArticleCache(ART_PREFIX, id);
    if (current) return current;
    var legacy = readArticleCache(LEGACY_ART_PREFIX, id);
    if (legacy) { legacy._legacy = true; return legacy; }
    return null;
  }
  function artCachePrune() {
    try {
      var list = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || (k.indexOf(ART_PREFIX) !== 0 && k.indexOf(LEGACY_ART_PREFIX) !== 0)) continue;
        var ts = 0;
        try { ts = (JSON.parse(localStorage.getItem(k)) || {}).ts || 0; } catch (e) {}
        list.push({ k: k, ts: ts });
      }
      list.sort(function (a, b) { return a.ts - b.ts; }); // старые первыми
      while (list.length > 30) { localStorage.removeItem(list.shift().k); }
    } catch (e) {}
  }
  function artCachePut(id, a, ph) {
    try {
      localStorage.setItem(ART_PREFIX + id, JSON.stringify({ ts: Date.now(), a: a, ph: ph || { thumbs: [], big: [] } }));
      localStorage.removeItem(LEGACY_ART_PREFIX + id);
    } catch (e) {}
    artCachePrune(); // квота localStorage — держим максимум 30 новостей
  }

  // ---------- безопасный HTML (убираем скрипты/обработчики) ----------
  function sanitizeHtml(html) {
    var tpl = document.createElement('template');
    tpl.innerHTML = String(html || '');
    tpl.content.querySelectorAll('script,style,iframe,object,embed,link,meta,form,input,button').forEach(function (n) { n.remove(); });
    tpl.content.querySelectorAll('*').forEach(function (n) {
      Array.prototype.slice.call(n.attributes).forEach(function (attr) {
        var name = attr.name.toLowerCase();
        if (name.indexOf('on') === 0) n.removeAttribute(attr.name);
        if (name === 'href' || name === 'src') {
          var v = attr.value.replace(/^\s+/, '');
          if (/^javascript:/i.test(v)) n.removeAttribute(attr.name);
        }
      });
    });
    return tpl.innerHTML;
  }

  // ---------- резервный архив (робот books-репо) ----------
  function fetchArchive() {
    var i = 0;
    function next() {
      if (i >= ARCHIVE_URLS.length) return Promise.reject(new Error('архив дастрас нест'));
      var u = ARCHIVE_URLS[i++];
      return fetch(u, { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).catch(next);
    }
    return next().then(function (d) {
      var byCat = {};
      (d.cats || []).forEach ? null : null;
      Object.keys(d.cats || {}).forEach(function (k) {
        byCat[k] = (d.cats[k] || []).map(function (it) {
          return {
            id: it.id, title: it.title, publish: it.publish || it.date || '',
            has_photos: !!it.thumb, photos_count: it.photos_count || (it.thumb ? 1 : 0),
            thumb: it.thumb || '', site_path: it.site_path || ''
          };
        });
      });
      if (!Object.keys(byCat).length) throw new Error('архив холӣ аст');
      return byCat;
    });
  }

  // ---------- кэш: тоза ё куҳна, аммо ҳеҷ гоҳ танҳо аз сабаби синну сол нест намешавад ----------
  function readCacheRecord() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var c = JSON.parse(raw);
      if (!c || !c.byCat || typeof c.byCat !== 'object') return null;
      return c;
    } catch (e) { return null; }
  }
  function readCache() {
    var record = readCacheRecord();
    return record ? record.byCat : null;
  }
  function writeCache(byCat) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), byCat: byCat })); } catch (e) {}
  }
  function cachedCategory(catKey) {
    var byCat = readCache();
    return byCat && Array.isArray(byCat[catKey]) ? byCat[catKey] : null;
  }
  function archiveToItems(byCat, catKey) {
    return ((byCat && byCat[catKey]) || []).map(function (it) {
      return {
        id: it.id, title: it.title, publish: it.publish || it.date || '',
        has_photos: !!it.thumb || !!it.has_photos,
        photos_count: it.photos_count || (it.thumb ? 1 : 0),
        thumb: it.thumb || '', site_path: it.site_path || ''
      };
    });
  }

  // ---------- як категория: нишон додани кэш фавран, баъд навсозӣ аз API ----------
  function loadCategory(catKey, onCache) {
    var cached = cachedCategory(catKey);
    if (cached && typeof onCache === 'function') { try { onCache(cached); } catch (e) {} }
    return fetchCat(catKey).then(function (items) {
      var merged = readCache() || {};
      if ((!items || !items.length) && cached && cached.length) return cached;
      merged[catKey] = items || [];
      writeCache(merged);
      return merged[catKey];
    }).catch(function () {
      if (cached) return cached;
      return fetchArchive().then(function (byCat) {
        var items = archiveToItems(byCat, catKey);
        if (Object.keys(byCat || {}).length) {
          var merged = readCache() || {};
          merged[catKey] = items;
          writeCache(merged);
        }
        return items;
      });
    });
  }

  // live=true → кэш фавран нишон дода мешавад, навсозии API дар замина меравад.
  function loadAll(onCache) {
    var cached = readCache();
    if (cached && typeof onCache === 'function') { try { onCache(cached); } catch (e) {} }
    var jobs = CATS.map(function (c) {
      return fetchCat(c.key).then(
        function (items) { return [c.key, items]; },
        function () { return null; }
      );
    });
    return Promise.all(jobs).then(function (results) {
      var byCat = {}, ok = 0;
      results.forEach(function (r) { if (r) { byCat[r[0]] = r[1]; ok++; } });
      if (ok > 0) {
        // Агар сервер категорияро холӣ баргардонад, хабарҳои ҳифзшудаи қаблиро нигоҳ медорем.
        if (cached) CATS.forEach(function (c) {
          if ((!Array.isArray(byCat[c.key]) || !byCat[c.key].length) && Array.isArray(cached[c.key]) && cached[c.key].length) byCat[c.key] = cached[c.key];
        });
        // A successful news-feed fallback must not erase other categories when
        // the API is down and this browser has no previous category cache.
        var missing = CATS.some(function (c) { return !Array.isArray(byCat[c.key]); });
        if (missing) return fetchArchive().then(function (archive) {
          CATS.forEach(function (c) {
            if (!Array.isArray(byCat[c.key]) && Array.isArray(archive[c.key])) byCat[c.key] = archive[c.key];
          });
          writeCache(byCat);
          return { byCat: byCat, from: 'live' };
        }).catch(function () { writeCache(byCat); return { byCat: byCat, from: 'live' }; });
        writeCache(byCat);
        return { byCat: byCat, from: 'live' };
      }
      if (cached) return { byCat: cached, from: 'cache' };
      return fetchArchive().then(function (archive) {
        writeCache(archive);
        return { byCat: archive, from: 'archive' };
      });
    });
  }

  // «12 сентябр, 14:30» из "2026-09-12 14:30:00"
  var MONTHS_TJ = ['январ','феврал','март','апрел','май','июн','июл','август','сентябр','октябр','ноябр','декабр'];
  function formatDate(s) {
    var m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[ T]?(\d{2})?:(\d{2})?/);
    if (!m) return String(s || '');
    var mo = parseInt(m[2], 10) - 1;
    var out = parseInt(m[3], 10) + ' ' + (MONTHS_TJ[mo] || m[2]);
    if (m[4]) out += ', ' + m[4] + ':' + (m[5] || '00');
    return out;
  }
  function timeAgo(s) {
    var t = new Date(String(s || '').replace(' ', 'T')).getTime();
    if (!t || isNaN(t)) return formatDate(s);
    var min = Math.round((Date.now() - t) / 60000);
    if (min < 1) return 'ҳозир';
    if (min < 60) return min + ' дақ. пеш';
    var h = Math.round(min / 60);
    if (h < 24) return h + ' соат пеш';
    var d = Math.round(h / 24);
    if (d < 30) return d + ' рӯз пеш';
    return formatDate(s);
  }

  window.PresidentNews = {
    CATS: CATS,
    loadArchive: fetchArchive,
    catByKey: function (k) { return CAT_BY_KEY[k] || null; },
    loadAll: loadAll,
    loadCategory: loadCategory,
    cachedCategory: cachedCategory,
    fetchCat: fetchCat,
    fetchPhotos: fetchPhotos,
    fetchArticle: fetchArticle,
    fetchArticleBundle: fetchArticleBundle,
    articleCacheGet: artCacheGet,
    articleCachePut: artCachePut,
    sanitizeHtml: sanitizeHtml,
    formatDate: formatDate,
    timeAgo: timeAgo,
    SITE_URL: 'https://prezident.tj'
  };
})();
