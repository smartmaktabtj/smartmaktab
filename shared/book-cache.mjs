const CACHE_NAME = 'smartmaktab-books-v1';
const KITOB_PDF_CACHE = 'kitobkhona-pdf-cache-v1';
const META_KEY = 'sm:offline-books-meta-v1';
const KK_META_KEY = 'kk_cached_books';
const memoryCache = new Map();

function cacheRequestUrl(bookId) {
  return `https://offline-books.smartmaktab.local/${encodeURIComponent(String(bookId || ''))}.pdf`;
}

export function canonicalBookUrl(value) {
  const raw = String(value || '').trim();
  if (!raw || !/^https?:\/\//i.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    let owner = '';
    let repo = '';
    let branch = 'main';
    let parts = [];
    if (parsed.hostname === 'raw.githubusercontent.com') {
      const segs = parsed.pathname.split('/').filter(Boolean);
      if (segs.length >= 4) {
        owner = segs[0];
        repo = segs[1];
        branch = segs[2];
        parts = segs.slice(3);
      }
    } else if (parsed.hostname === 'cdn.jsdelivr.net' && parsed.pathname.startsWith('/gh/')) {
      const segs = parsed.pathname.slice(4).split('/').filter(Boolean);
      if (segs.length >= 3) {
        owner = segs[0];
        const repoRef = segs[1].split('@');
        repo = repoRef[0];
        branch = repoRef[1] || 'main';
        parts = segs.slice(2);
      }
    }
    if (!owner || !repo || !parts.length) return raw;
    const clean = parts.map(part => {
      let x = part;
      for (let i = 0; i < 3; i++) {
        try {
          const y = decodeURIComponent(x);
          if (y === x) break;
          x = y;
        } catch {
          break;
        }
      }
      return encodeURIComponent(x);
    }).join('/');
    return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${clean}`;
  } catch {
    return raw;
  }
}

function readMeta(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(META_KEY);
    return raw ? JSON.parse(raw) || {} : {};
  } catch {
    return {};
  }
}

function writeMeta(meta, storage = globalThis.localStorage) {
  try { storage?.setItem?.(META_KEY, JSON.stringify(meta)); } catch {}
}

function syncKitobMeta(canonical, title, sizeBytes, storage = globalThis.localStorage) {
  if (!storage || !canonical || !/^https?:\/\//i.test(canonical)) return;
  try {
    const map = JSON.parse(storage.getItem(KK_META_KEY) || '{}') || {};
    const prev = map[canonical] || {};
    map[canonical] = {
      ...prev,
      url: canonical,
      name: title || prev.name || '',
      ts: Date.now(),
      size: Number(sizeBytes) || prev.size || 0,
    };
    storage.setItem(KK_META_KEY, JSON.stringify(map));
  } catch {}
}

function normalizeBookRef(bookOrUrl) {
  if (typeof bookOrUrl === 'string') {
    const id = bookOrUrl.trim();
    return { id, url: id, title: id.split('/').pop() || id, grade: null };
  }
  if (bookOrUrl && typeof bookOrUrl === 'object') {
    const id = String(bookOrUrl.id || bookOrUrl.url || '').trim();
    const url = String(bookOrUrl.url || (id.startsWith('http') ? id : '')).trim();
    return { id, url, title: String(bookOrUrl.title || id), grade: bookOrUrl.grade || null };
  }
  return { id: '', url: '', title: '', grade: null };
}

export async function estimateStorageSpace(nav = globalThis.navigator) {
  if (!nav?.storage?.estimate) return null;
  try {
    const est = await nav.storage.estimate();
    const usage = est.usage || 0;
    const quota = est.quota || 0;
    const available = Math.max(0, quota - usage);
    return { supported: true, usage, quota, available, free: quota > 0 ? available : Infinity };
  } catch {
    return null;
  }
}

export async function saveBookOffline(bookOrUrl, bytes, { cachesApi = globalThis.caches, storage = globalThis.localStorage } = {}) {
  const book = normalizeBookRef(bookOrUrl);
  if (!book.id) throw new Error('Missing book id');

  const data = bytes instanceof Uint8Array
    ? bytes
    : bytes instanceof ArrayBuffer
      ? new Uint8Array(bytes)
      : bytes?.arrayBuffer
        ? new Uint8Array(await bytes.arrayBuffer())
        : new Uint8Array(bytes);

  const canonical = canonicalBookUrl(book.url || book.id);
  const reqUrl = cacheRequestUrl(book.id);

  if (cachesApi?.open) {
    const cache = await cachesApi.open(CACHE_NAME);
    const headers = {
      'Content-Type': 'application/pdf',
      'Content-Length': String(data.byteLength),
    };
    await cache.put(reqUrl, new Response(data, { status: 200, headers }));
    if (canonical && /^https?:\/\//i.test(canonical)) {
      if (canonical !== book.id) {
        await cache.put(cacheRequestUrl(canonical), new Response(data.slice(0), { status: 200, headers }));
      }
      try {
        const kkCache = await cachesApi.open(KITOB_PDF_CACHE);
        await kkCache.put(canonical, new Response(data.slice(0), {
          status: 200,
          headers: {
            ...headers,
            'X-Kitob-Canonical': encodeURIComponent(canonical),
            'X-Kitob-Cached-At': String(Date.now()),
          },
        }));
      } catch {}
    }
  } else {
    memoryCache.set(book.id, new Uint8Array(data));
    if (canonical && canonical !== book.id) {
      memoryCache.set(canonical, new Uint8Array(data));
    }
  }

  if (canonical && /^https?:\/\//i.test(canonical)) {
    syncKitobMeta(canonical, book.title, data.byteLength, storage);
  }

  const meta = readMeta(storage);
  meta[book.id] = {
    id: book.id,
    url: canonical || book.url || '',
    title: book.title || book.id,
    grade: book.grade,
    bytes: data.byteLength,
    sizeBytes: data.byteLength,
    savedAt: new Date().toISOString(),
  };
  writeMeta(meta, storage);
  return meta[book.id];
}

export async function getCachedBook(bookIdOrObj, { cachesApi = globalThis.caches } = {}) {
  const id = typeof bookIdOrObj === 'object'
    ? String(bookIdOrObj?.id || bookIdOrObj?.url || '').trim()
    : String(bookIdOrObj || '').trim();
  if (!id) return null;
  const canonical = /^https?:\/\//i.test(id) ? canonicalBookUrl(id) : id;

  if (cachesApi?.open) {
    const cache = await cachesApi.open(CACHE_NAME);
    let match = await cache.match(cacheRequestUrl(id));
    if (!match && canonical !== id) {
      match = await cache.match(cacheRequestUrl(canonical));
    }
    if (!match && /^https?:\/\//i.test(canonical)) {
      try {
        const kkCache = await cachesApi.open(KITOB_PDF_CACHE);
        match = (await kkCache.match(canonical)) || (await kkCache.match(id));
      } catch {}
    }
    if (match) return new Uint8Array(await match.arrayBuffer());
  }

  const mem = memoryCache.get(id) || (canonical !== id ? memoryCache.get(canonical) : null);
  return mem ? new Uint8Array(mem) : null;
}

export async function isBookCached(bookIdOrObj, opts = {}) {
  const bytes = await getCachedBook(bookIdOrObj, opts);
  return Boolean(bytes && bytes.byteLength > 0);
}

export async function deleteCachedBook(bookIdOrObj, { cachesApi = globalThis.caches, storage = globalThis.localStorage } = {}) {
  const id = typeof bookIdOrObj === 'object'
    ? String(bookIdOrObj?.id || bookIdOrObj?.url || '').trim()
    : String(bookIdOrObj || '').trim();
  if (!id) return false;
  const canonical = /^https?:\/\//i.test(id) ? canonicalBookUrl(id) : id;

  let removed = false;
  if (cachesApi?.open) {
    const cache = await cachesApi.open(CACHE_NAME);
    removed = await cache.delete(cacheRequestUrl(id));
    if (canonical !== id) {
      const r2 = await cache.delete(cacheRequestUrl(canonical));
      removed = removed || r2;
    }
    if (/^https?:\/\//i.test(canonical)) {
      try {
        const kkCache = await cachesApi.open(KITOB_PDF_CACHE);
        const r3 = await kkCache.delete(canonical);
        removed = removed || r3;
      } catch {}
    }
  } else {
    removed = memoryCache.delete(id);
    if (canonical !== id) {
      removed = memoryCache.delete(canonical) || removed;
    }
  }

  const meta = readMeta(storage);
  delete meta[id];
  if (canonical !== id) delete meta[canonical];
  writeMeta(meta, storage);

  if (storage && /^https?:\/\//i.test(canonical)) {
    try {
      const kk = JSON.parse(storage.getItem(KK_META_KEY) || '{}') || {};
      delete kk[canonical];
      delete kk[id];
      storage.setItem(KK_META_KEY, JSON.stringify(kk));
    } catch {}
  }
  return removed;
}

export async function listCachedBooks(arg = {}) {
  const opts = (arg && typeof arg.getItem === 'function')
    ? { storage: arg, cachesApi: globalThis.caches }
    : (arg || {});
  const { cachesApi = globalThis.caches, storage = globalThis.localStorage } = opts;
  const meta = readMeta(storage);

  if (cachesApi?.open) {
    const cache = await cachesApi.open(CACHE_NAME);
    const keys = await cache.keys();
    const present = new Set(keys.map(r => decodeURIComponent((r.url.split('/').pop() || '').replace(/\.pdf$/, ''))));
    const list = Object.values(meta).filter(item => present.has(item.id) || (item.url && present.has(item.url)));
    try {
      const kkCache = await cachesApi.open(KITOB_PDF_CACHE);
      const kkKeys = await kkCache.keys();
      const seen = new Set(list.map(it => canonicalBookUrl(it.url || it.id)));
      const kkMeta = JSON.parse(storage?.getItem?.(KK_META_KEY) || '{}') || {};
      for (const req of kkKeys) {
        const cu = canonicalBookUrl(req.url);
        if (!cu || seen.has(cu)) continue;
        seen.add(cu);
        const m = kkMeta[cu] || {};
        list.push({
          id: cu,
          url: cu,
          title: String(m.name || cu.split('/').pop() || cu),
          bytes: Number(m.size) || 0,
          sizeBytes: Number(m.size) || 0,
          savedAt: m.ts ? new Date(m.ts).toISOString() : new Date().toISOString(),
        });
      }
    } catch {}
    return list;
  }

  return Object.values(meta).filter(item => memoryCache.has(item.id) || (item.url && memoryCache.has(item.url)));
}
