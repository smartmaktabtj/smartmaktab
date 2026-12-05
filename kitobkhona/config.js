(function (window) {
  'use strict';

  var KITOB_CONFIG = {
    EDGE_API_BASE: '',
    NEON_API_BASE: '',
    SUPABASE_REST: '',
    SUPABASE_KEY: '',
    SMARTMAKTAB: true
  };
  window.KITOB_CONFIG = KITOB_CONFIG;

  var APP_VERSION = '3.1.4-sm';
  window.APP_VERSION = APP_VERSION;

  var KKH_THEMES = {
    dark: { label: 'Шаб', icon: '', bg: '#101C2B', bg2: '#22354A', card: '#19283B', card2: '#22354A', text: '#F2EAD9', cream: '#F2EAD9', muted: '#B5C1D1', gold: '#E6BD70', gold2: '#E6BD70', line: '#304054', red: '#E48A85', green: '#7AC79D' },
    light: { label: 'Рӯз', icon: '', bg: '#F5F6F0', bg2: '#E6EDDD', card: '#FFFFFF', card2: '#E6EDDD', text: '#203B34', cream: '#203B34', muted: '#53685F', gold: '#25634E', gold2: '#25634E', line: '#DCE4DA', red: '#B94A43', green: '#2F7855' },
    minimal: { label: 'Минимализм', icon: '', bg: '#F4F7FB', bg2: '#E9EFFB', card: '#FFFFFF', card2: '#E9EFFB', text: '#1E304C', cream: '#1E304C', muted: '#52647B', gold: '#315DCC', gold2: '#315DCC', line: '#DCE4EF', red: '#B94A43', green: '#2F7855' }
  };
  window.KKH_THEMES = KKH_THEMES;
  window.KKH_THEME_ORDER = ['dark', 'light', 'minimal'];

  var style = null;
  if (typeof document !== 'undefined' && !document.getElementById('kkhResponsiveViewportGuard')) {
    style = document.createElement('style');
    style.id = 'kkhResponsiveViewportGuard';
    style.textContent = [
      'html, body { max-width: 100% !important; }',
      'body { overflow-x: clip !important; }',
      '@supports not (overflow-x: clip) { html, body { overflow-x: hidden !important; } }',
      'img, video, canvas, iframe { max-width: 100% !important; }',
      'main, section, article, .phone-wrapper, .main-content, .reader-wrapper, .page { min-width: 0; }',
      '.reader-top-bar .rating-stars, .reader-top-bar .reader-favorite-btn, #readerReactions { display: none !important; }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function canonicalBookUrl(value) {
    var raw = String(value || '').trim();
    if (!raw) return raw;
    try {
      var u = new URL(raw, window.location.href);
      var owner = '', repo = '', branch = '', parts = [];
      if (u.hostname === 'raw.githubusercontent.com') {
        var p = u.pathname.split('/').filter(Boolean);
        owner = p.shift() || '';
        repo = p.shift() || '';
        branch = p.shift() || 'main';
        parts = p;
      } else if (u.hostname === 'cdn.jsdelivr.net') {
        var p2 = u.pathname.replace(/^\/gh\//, '').split('/').filter(Boolean);
        owner = p2.shift() || '';
        var second = p2.shift() || '';
        var at = second.lastIndexOf('@');
        repo = at >= 0 ? second.slice(0, at) : second;
        branch = at >= 0 ? second.slice(at + 1) : 'main';
        parts = p2;
      } else {
        return raw;
      }
      var clean = parts.map(function (part) {
        var x = part;
        for (var i = 0; i < 3; i++) {
          try {
            var y = decodeURIComponent(x);
            if (y === x) break;
            x = y;
          } catch (e) { break; }
        }
        return encodeURIComponent(x);
      }).join('/');
      return 'https://raw.githubusercontent.com/' + owner + '/' + repo + '/' + branch + '/' + clean;
    } catch (e) {
      return raw;
    }
  }
  window.canonicalBookUrl = canonicalBookUrl;

  var KITOB_PDF_CACHE = 'kitobkhona-pdf-cache-v1';
  var SM_BOOKS_CACHE = 'smartmaktab-books-v1';
  window.KITOB_PDF_CACHE = KITOB_PDF_CACHE;
  window.SM_BOOKS_CACHE = SM_BOOKS_CACHE;
  var kitobPdfInflight = new Map();
  var kitobRevalidateInflight = new Map();

  function smOfflineReq(id) {
    return 'https://offline-books.smartmaktab.local/' + encodeURIComponent(String(id || '')) + '.pdf';
  }

  function kitobStageReq(id) {
    return 'https://staging-books.smartmaktab.local/__stage__/' + encodeURIComponent(String(id || '')) + '/stage.bin';
  }

  function isKitobStageUrl(u) {
    return String(u || '').indexOf('https://staging-books.smartmaktab.local/') === 0;
  }

  async function getCachedBookResponse(value) {
    try {
      if (!('caches' in window)) return null;
      var key = canonicalBookUrl(value);
      var cache = await caches.open(KITOB_PDF_CACHE);
      var hit = await cache.match(key);
      if (hit) return hit;
      var reqs = await cache.keys();
      for (var i = 0; i < reqs.length; i++) {
        var req = reqs[i];
        if (isKitobStageUrl(req.url)) continue;
        if (canonicalBookUrl(req.url) === key) {
          hit = await cache.match(req);
          if (hit) {
            try {
              await cache.put(key, hit.clone());
              if (req.url !== key) await cache.delete(req);
            } catch (e) {}
            return hit;
          }
        }
      }
      try {
        var smCache = await caches.open(SM_BOOKS_CACHE);
        hit = (await smCache.match(smOfflineReq(key))) || (await smCache.match(smOfflineReq(value)));
        if (hit) {
          try { await cache.put(key, hit.clone()); } catch (e) {}
          return hit;
        }
      } catch (e) {}
    } catch (e) {}
    return null;
  }
  window.getCachedBookResponse = getCachedBookResponse;

  async function isCompletePdfBlob(blob, expectedLength, contentType) {
    var ct = String(contentType || '').toLowerCase();
    if (ct.indexOf('text/html') >= 0 || ct.indexOf('application/json') >= 0) return false;
    if (!blob || blob.size < 14) return false;
    if (expectedLength > 0 && blob.size !== expectedLength) return false;
    var head = await blob.slice(0, Math.min(1024, blob.size)).text();
    if (!/^(?:.|\n|\r){0,1020}%PDF-/.test(head)) return false;
    var tail = await blob.slice(Math.max(0, blob.size - 2048)).text();
    return tail.indexOf('%%EOF') >= 0;
  }

  async function sha256Blob(blob) {
    var ab = await blob.arrayBuffer();
    try {
      if (window.crypto && window.crypto.subtle) {
        var digest = await window.crypto.subtle.digest('SHA-256', ab);
        var arr = new Uint8Array(digest);
        var hex = '';
        for (var i = 0; i < arr.length; i++) {
          hex += ('0' + arr[i].toString(16)).slice(-2);
        }
        return hex;
      }
    } catch (e) {}
    var bytes = new Uint8Array(ab);
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var j = 0; j < bytes.byteLength; j++) {
      h1 = Math.imul(h1 ^ bytes[j], 0x01000193) >>> 0;
      h2 = Math.imul(h2 + bytes[j] * 31, 0x85ebca6b) >>> 0;
    }
    return ('00000000' + h1.toString(16)).slice(-8) + ('00000000' + h2.toString(16)).slice(-8);
  }

  async function commitVerifiedBookBlob(key, blob, ct, looksPdfPath, etag, lastMod, sha256, opts) {
    opts = opts || {};
    var headers = {
      'Content-Type': looksPdfPath ? 'application/pdf' : ct,
      'Content-Length': String(blob.size),
      'X-Kitob-Canonical': encodeURIComponent(key),
      'X-Kitob-Cached-At': String(Date.now())
    };
    if (sha256) headers['X-Kitob-Sha256'] = sha256;
    if (etag) headers['ETag'] = etag;
    if (lastMod) headers['Last-Modified'] = lastMod;
    var stored = new Response(blob, { status: 200, headers: headers });
    if ('caches' in window) {
      var stageKey = kitobStageReq(key);
      var primaryCommitted = false;
      try {
        var cache = await caches.open(KITOB_PDF_CACHE);
        try {
          await cache.put(stageKey, stored.clone());
          var stagedHit = await cache.match(stageKey);
          var stagedBuf = stagedHit ? await stagedHit.arrayBuffer() : null;
          if (!stagedBuf || stagedBuf.byteLength !== blob.size) throw new Error('Stage failed');
          await cache.put(key, stored.clone());
          primaryCommitted = true;
        } finally {
          try { await cache.delete(stageKey); } catch (e2) {}
        }
      } catch (e) {
        if (opts.strictCache) throw e;
      }
      if (primaryCommitted) {
        try {
          var smCache = await caches.open(SM_BOOKS_CACHE);
          await smCache.put(smOfflineReq(key), stored.clone());
        } catch (mirrorErr) {}
        try {
          var kkMap = JSON.parse(localStorage.getItem('kk_cached_books') || '{}') || {};
          var prev = kkMap[key] || {};
          kkMap[key] = Object.assign({}, prev, {
            url: key,
            ts: Date.now(),
            checkedAt: Date.now(),
            size: blob.size,
            sha256: sha256 || prev.sha256 || null,
            etag: etag || prev.etag || null,
            lastModified: lastMod || prev.lastModified || null
          });
          localStorage.setItem('kk_cached_books', JSON.stringify(kkMap));
        } catch (metaErr) {}
      }
    }
    return stored;
  }

  async function revalidateCachedBook(value, opts) {
    opts = opts || {};
    var key = canonicalBookUrl(value);
    if (!key || !('caches' in window)) return { ok: false, updated: false, status: 'unavailable' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, updated: false, status: 'offline' };
    }
    if (kitobRevalidateInflight.has(key)) return kitobRevalidateInflight.get(key);
    var task = (async function () {
      try {
        var existingResp = await getCachedBookResponse(key);
        if (!existingResp) return { ok: false, updated: false, status: 'not_cached' };
        var kkMap = {};
        try { kkMap = JSON.parse(localStorage.getItem('kk_cached_books') || '{}') || {}; } catch (e) {}
        var meta = kkMap[key] || {};
        var prevSha = existingResp.headers.get('x-kitob-sha256') || existingResp.headers.get('x-smartmaktab-sha256') || meta.sha256 || '';
        if (!prevSha) {
          try { prevSha = await sha256Blob(await existingResp.clone().blob()); } catch (e) {}
        }
        var etag = existingResp.headers.get('etag') || meta.etag || '';
        var lastMod = existingResp.headers.get('last-modified') || meta.lastModified || '';
        var sameOrigin = false;
        try {
          sameOrigin = !window.location || !window.location.origin ||
            (window.location.origin !== 'null' && new URL(key, window.location.href).origin === window.location.origin);
        } catch (e) {}
        var reqHeaders = {};
        if (sameOrigin) {
          if (etag) reqHeaders['If-None-Match'] = etag;
          if (lastMod) reqHeaders['If-Modified-Since'] = lastMod;
        }
        var fetchOpts = { cache: 'no-store', signal: opts.signal };
        if (Object.keys(reqHeaders).length > 0) fetchOpts.headers = reqHeaders;
        var response = await fetch(key, fetchOpts);
        if (response.status === 304) {
          try {
            var nextMap = JSON.parse(localStorage.getItem('kk_cached_books') || '{}') || {};
            nextMap[key] = Object.assign({}, nextMap[key] || {}, { url: key, checkedAt: Date.now(), sha256: prevSha || null });
            localStorage.setItem('kk_cached_books', JSON.stringify(nextMap));
          } catch (e) {}
          return { ok: true, updated: false, status: 'not_modified' };
        }
        if (!response.ok) return { ok: false, updated: false, status: 'kept_existing' };
        var ct = response.headers.get('content-type') || 'application/pdf';
        var total = Number(response.headers.get('content-length') || 0);
        var blob;
        if (response.body && response.body.getReader) {
          var reader = response.body.getReader();
          var chunks = [];
          while (true) {
            var step = await reader.read();
            if (step.done) break;
            chunks.push(step.value);
          }
          blob = new Blob(chunks, { type: ct });
        } else {
          blob = await response.blob();
        }
        var looksPdfPath = /\.pdf(?:\?|#|$)/i.test(key) || ct.toLowerCase().indexOf('pdf') >= 0;
        if (looksPdfPath && !(await isCompletePdfBlob(blob, total, ct))) {
          return { ok: false, updated: false, status: 'kept_existing', reason: 'incomplete_or_invalid_pdf' };
        }
        var nextSha = await sha256Blob(blob);
        var respEtag = response.headers.get('etag') || etag || '';
        var respLastMod = response.headers.get('last-modified') || lastMod || '';
        if (prevSha && nextSha === prevSha) {
          try {
            var sameMap = JSON.parse(localStorage.getItem('kk_cached_books') || '{}') || {};
            sameMap[key] = Object.assign({}, sameMap[key] || {}, {
              url: key,
              checkedAt: Date.now(),
              sha256: prevSha,
              etag: respEtag || null,
              lastModified: respLastMod || null
            });
            localStorage.setItem('kk_cached_books', JSON.stringify(sameMap));
          } catch (e) {}
          return { ok: true, updated: false, status: 'unchanged', sha256: nextSha };
        }
        await commitVerifiedBookBlob(key, blob, ct, looksPdfPath, respEtag, respLastMod, nextSha, { strictCache: true });
        try {
          if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            window.dispatchEvent(new CustomEvent('kitob:book-cache-updated', {
              detail: { url: key, size: blob.size, sha256: nextSha }
            }));
          }
        } catch (e) {}
        return { ok: true, updated: true, status: 'updated', size: blob.size, sha256: nextSha };
      } catch (err) {
        return { ok: false, updated: false, status: 'kept_existing', reason: String(err && err.message || err) };
      }
    })();
    kitobRevalidateInflight.set(key, task);
    task.finally(function () {
      if (kitobRevalidateInflight.get(key) === task) kitobRevalidateInflight.delete(key);
    });
    return task;
  }
  window.revalidateCachedBook = revalidateCachedBook;
  window.waitForKitobBookRevalidation = function (value) {
    var key = canonicalBookUrl(value);
    return kitobRevalidateInflight.get(key) || Promise.resolve(null);
  };

  async function getOrFetchBookResponse(value, opts) {
    opts = opts || {};
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    var key = canonicalBookUrl(value);
    if (!key) throw new Error('PDF URL required');
    var cached = await getCachedBookResponse(key);
    if (cached && !opts.forceRefresh) {
      if (!opts.skipRevalidate && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        void revalidateCachedBook(key).catch(function () {});
      }
      return cached.clone();
    }
    if (kitobPdfInflight.has(key)) return (await kitobPdfInflight.get(key)).clone();
    var task = (async function () {
      var response = await fetch(key, { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      var ct = response.headers.get('content-type') || 'application/pdf';
      var total = Number(response.headers.get('content-length') || 0);
      var loaded = 0;
      var blob;
      if (response.body && response.body.getReader) {
        var reader = response.body.getReader();
        var chunks = [];
        while (true) {
          var step = await reader.read();
          if (step.done) break;
          chunks.push(step.value);
          loaded += step.value.byteLength;
          if (onProgress) onProgress(loaded, total);
        }
        blob = new Blob(chunks, { type: ct });
      } else {
        blob = await response.blob();
        loaded = blob.size;
        if (onProgress) onProgress(loaded, total || loaded);
      }
      var looksPdfPath = /\.pdf(?:\?|#|$)/i.test(key) || ct.toLowerCase().indexOf('pdf') >= 0;
      if (looksPdfPath && !(await isCompletePdfBlob(blob, total, ct))) {
        throw new Error('Invalid or incomplete PDF download');
      }
      var etag = response.headers.get('etag') || '';
      var lastMod = response.headers.get('last-modified') || '';
      var sha256 = await sha256Blob(blob);
      return commitVerifiedBookBlob(key, blob, ct, looksPdfPath, etag, lastMod, sha256);
    })();
    kitobPdfInflight.set(key, task);
    try {
      return (await task).clone();
    } finally {
      kitobPdfInflight.delete(key);
    }
  }
  window.getOrFetchBookResponse = getOrFetchBookResponse;

  function isAndroid() {
    try { return !!(window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function'); }
    catch (e) { return false; }
  }
  window.isAndroid = isAndroid;

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '').split(',')[1] || ''); };
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  }
  window.blobToBase64 = blobToBase64;

  var BOOK_MIMES = {
    pdf: 'application/pdf',
    epub: 'application/epub+zip',
    fb2: 'application/x-fictionbook+xml',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    txt: 'text/plain',
    zip: 'application/zip'
  };

  function bookFileExt(url) {
    var m = String(url || '').split('?')[0].match(/\.(pdf|epub|fb2|docx?|mp4|m4v|webm|txt|zip)\s*$/i);
    return m ? m[1].toLowerCase() : '';
  }
  function bookFileName(name, url) {
    var ext = bookFileExt(url) || 'pdf';
    var base = (name || 'kitob').replace(/\.(pdf|epub|fb2|docx?|mp4|m4v|webm|txt|zip)$/i, '');
    return base + '.' + ext;
  }
  function bookMime(url) {
    return BOOK_MIMES[bookFileExt(url) || 'pdf'] || 'application/pdf';
  }
  window.bookFileExt = bookFileExt;
  window.bookFileName = bookFileName;
  window.bookMime = bookMime;

  function getToastEl() {
    return typeof document !== 'undefined' ? (document.getElementById('toast') || document.querySelector('.toast')) : null;
  }

  async function downloadFile(url, name, showProgress) {
    if (showProgress === undefined) showProgress = true;
    url = canonicalBookUrl(url);
    var toastEl = getToastEl();
    try {
      var already = await getCachedBookResponse(url);
      if (toastEl && showProgress) {
        toastEl.textContent = already ? '✓ Аз хотира гирифта шуд' : 'Боргирӣ шуда истодааст... 0%';
        toastEl.classList.add('show');
      }
      var res = await getOrFetchBookResponse(url, {
        onProgress: function (loaded, total) {
          if (toastEl && showProgress && total) {
            toastEl.textContent = 'Боргирӣ шуда истодааст... ' + Math.min(100, Math.round(loaded * 100 / total)) + '%';
          }
        }
      });
      var blob = await res.blob();
      var fileName = bookFileName(name, url);
      var mime = bookMime(url);
      if (isAndroid() && typeof window.AndroidBridge.saveFile === 'function') {
        window.AndroidBridge.saveFile(await blobToBase64(blob), fileName, mime);
        if (toastEl) {
          toastEl.textContent = '✓ Файл барои захира омода шуд';
          setTimeout(function () { toastEl.classList.remove('show'); }, 2000);
        }
        return;
      }
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        try { URL.revokeObjectURL(a.href); } catch (e) {}
        try { a.remove(); } catch (e) {}
      }, 15000);
      if (toastEl) {
        toastEl.textContent = '✓ Китоб боргирӣ шуд';
        setTimeout(function () { toastEl.classList.remove('show'); }, 2000);
      }
    } catch (e) {
      if (toastEl) {
        toastEl.textContent = 'Хатогӣ: ' + (e && e.message || e);
        toastEl.classList.add('show');
        setTimeout(function () { toastEl.classList.remove('show'); }, 3000);
      }
    }
  }
  window.downloadFile = downloadFile;

  async function shareFile(url, name) {
    url = canonicalBookUrl(url);
    var toastEl = getToastEl();
    try {
      if (toastEl) {
        toastEl.textContent = 'Омодасозии китоб...';
        toastEl.classList.add('show');
      }
      var res = await getOrFetchBookResponse(url);
      var blob = await res.blob();
      var fileName = bookFileName(name, url);
      var mime = bookMime(url);
      if (isAndroid() && typeof window.AndroidBridge.shareFile === 'function') {
        window.AndroidBridge.shareFile(await blobToBase64(blob), fileName, mime);
        if (toastEl) toastEl.classList.remove('show');
        return;
      }
      if (navigator.canShare && navigator.share) {
        var file = new File([blob], fileName, { type: mime });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ title: name, files: [file] });
          if (toastEl) toastEl.classList.remove('show');
          return;
        }
      }
      await downloadFile(url, name, false);
    } catch (e) {
      if (e && e.name === 'AbortError') {
        if (toastEl) toastEl.classList.remove('show');
      } else if (toastEl) {
        toastEl.textContent = 'Мубодила нашуд: ' + (e && e.message || e);
        toastEl.classList.add('show');
        setTimeout(function () { toastEl.classList.remove('show'); }, 3000);
      }
    }
  }
  window.shareFile = shareFile;

  window.KKReadingSyncV2 = {
    add: function (entry) {
      try {
        var list = JSON.parse(localStorage.getItem('sm_reading_log_v1') || '[]');
        list.unshift({ ...entry, ts: Date.now() });
        localStorage.setItem('sm_reading_log_v1', JSON.stringify(list.slice(0, 100)));
      } catch (e) {}
    },
    active: function () {},
    closed: function () {},
    flush: function () {},
    state: function () { return {}; }
  };
})(window);
