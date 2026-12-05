import { fetchBookFile, verifyCompletePdfBytes } from './book-transfer.mjs';

const CACHE_NAME = 'smartmaktab-books-v1';
const KITOB_PDF_CACHE = 'kitobkhona-pdf-cache-v1';
const META_KEY = 'sm:offline-books-meta-v1';
const KK_META_KEY = 'kk_cached_books';
const memoryCache = new Map();
const inFlightBookUpdates = new Map();

function cacheRequestUrl(bookId) {
  return `https://offline-books.smartmaktab.local/${encodeURIComponent(String(bookId || ''))}.pdf`;
}

async function sha256Hex(bytes) {
  try {
    if (globalThis.crypto?.subtle) {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {}
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    h1 = Math.imul(h1 ^ bytes[i], 0x01000193) >>> 0;
    h2 = Math.imul(h2 + bytes[i] * 31, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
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

function safeDefaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

function safeDefaultCaches() {
  try { return globalThis.caches ?? null; } catch { return null; }
}

function readMeta(storage = safeDefaultStorage()) {
  try {
    const raw = storage?.getItem?.(META_KEY);
    return raw ? JSON.parse(raw) || {} : {};
  } catch {
    return {};
  }
}

function writeMeta(meta, storage = safeDefaultStorage()) {
  try { storage?.setItem?.(META_KEY, JSON.stringify(meta)); } catch {}
}

function syncKitobMeta(canonical, title, sizeBytes, extra = {}, storage = safeDefaultStorage()) {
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
      sha256: extra.sha256 || prev.sha256 || null,
      etag: extra.etag ?? prev.etag ?? null,
      lastModified: extra.lastModified ?? prev.lastModified ?? null,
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

function hasPdfHeader(data) {
  if (!data || data.byteLength < 5) return false;
  const head = new TextDecoder('latin1').decode(data.subarray(0, Math.min(1024, data.byteLength)));
  return /^(?:.|\n|\r){0,1020}%PDF-/.test(head);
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

export async function saveBookOffline(
  bookOrUrl,
  bytes,
  {
    cachesApi = safeDefaultCaches(),
    storage = safeDefaultStorage(),
    etag = null,
    lastModified = null,
    requireCompletePdf = false,
  } = {},
) {
  const book = normalizeBookRef(bookOrUrl);
  if (!book.id) throw new Error('Missing book id');

  const data = bytes instanceof Uint8Array
    ? bytes
    : bytes instanceof ArrayBuffer
      ? new Uint8Array(bytes)
      : bytes?.arrayBuffer
        ? new Uint8Array(await bytes.arrayBuffer())
        : new Uint8Array(bytes);

  if (!hasPdfHeader(data)) throw new Error('not_pdf');
  if (requireCompletePdf) {
    const checked = verifyCompletePdfBytes(data);
    if (!checked.ok) throw new Error(checked.reason);
  }

  const sha256 = await sha256Hex(data);
  const canonical = canonicalBookUrl(book.url || book.id);
  const reqUrl = cacheRequestUrl(book.id);
  const stageUrl = cacheRequestUrl(`${book.id}.__staging__`);

  if (cachesApi?.open) {
    const cache = await cachesApi.open(CACHE_NAME);
    const headers = {
      'Content-Type': 'application/pdf',
      'Content-Length': String(data.byteLength),
      'X-SmartMaktab-Sha256': sha256,
      ...(etag ? { ETag: String(etag) } : {}),
      ...(lastModified ? { 'Last-Modified': String(lastModified) } : {}),
    };
    try {
      await cache.put(stageUrl, new Response(data.slice(0), { status: 200, headers }));
      const verifiedStage = await cache.match(stageUrl);
      const stagedBuf = verifiedStage ? await verifiedStage.arrayBuffer() : null;
      if (!stagedBuf || stagedBuf.byteLength !== data.byteLength) {
        throw new Error('cache_stage_verification_failed');
      }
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
    } finally {
      await cache.delete(stageUrl).catch(() => {});
    }
  } else {
    memoryCache.set(book.id, new Uint8Array(data));
    if (canonical && canonical !== book.id) {
      memoryCache.set(canonical, new Uint8Array(data));
    }
  }

  const nowIso = new Date().toISOString();
  if (canonical && /^https?:\/\//i.test(canonical)) {
    syncKitobMeta(canonical, book.title, data.byteLength, { sha256, etag, lastModified }, storage);
  }

  const meta = readMeta(storage);
  const prev = meta[book.id] || {};
  meta[book.id] = {
    id: book.id,
    url: canonical || book.url || '',
    title: book.title || prev.title || book.id,
    grade: book.grade ?? prev.grade ?? null,
    bytes: data.byteLength,
    sizeBytes: data.byteLength,
    sha256,
    etag: etag ?? prev.etag ?? null,
    lastModified: lastModified ?? prev.lastModified ?? null,
    savedAt: nowIso,
    cachedAt: nowIso,
    checkedAt: nowIso,
  };
  writeMeta(meta, storage);
  return meta[book.id];
}

function isSameOriginBookUrl(targetUrl) {
  try {
    const locOrigin = globalThis.location?.origin;
    if (!locOrigin || locOrigin === 'null') return false;
    return new URL(targetUrl, globalThis.location?.href || locOrigin).origin === locOrigin;
  } catch {
    return false;
  }
}

export async function updateCachedBookOnline(
  bookOrUrl,
  options = {},
) {
  const hasCustomFetcher = typeof options?.fetcher === 'function';
  const fetcher = hasCustomFetcher
    ? options.fetcher
    : (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  const cachesApi = options?.cachesApi !== undefined ? options.cachesApi : safeDefaultCaches();
  const storage = options?.storage !== undefined ? options.storage : safeDefaultStorage();
  const signal = options?.signal;
  const onProgress = options?.onProgress || (() => {});
  const book = normalizeBookRef(bookOrUrl);
  if (!book.id || !book.url) return { ok: false, updated: false, status: 'invalid_book', reason: 'missing_url' };
  if (typeof fetcher !== 'function') return { ok: false, updated: false, status: 'kept_existing', reason: 'no_fetcher' };

  const canonical = canonicalBookUrl(book.url);
  const inflightKey = canonical || book.id;
  if (!signal && inFlightBookUpdates.has(inflightKey)) {
    return inFlightBookUpdates.get(inflightKey);
  }

  const run = (async () => {
    const meta = readMeta(storage);
    let kkExisting = null;
    try {
      const kkMap = JSON.parse(storage?.getItem?.(KK_META_KEY) || '{}') || {};
      kkExisting = kkMap[canonical] || kkMap[book.url] || null;
    } catch {}
    const existing = meta[book.id] || meta[canonical] || (kkExisting ? {
      id: book.id,
      url: canonical,
      title: book.title || kkExisting.name || book.id,
      etag: kkExisting.etag || null,
      lastModified: kkExisting.lastModified || null,
      sha256: kkExisting.sha256 || null,
    } : null);

    let prevSha256 = existing?.sha256 || null;
    if (!prevSha256) {
      try {
        const currentBytes = await getCachedBook(book, { cachesApi });
        if (currentBytes?.byteLength) prevSha256 = await sha256Hex(currentBytes);
      } catch {}
    }

    const conditionalHeaders = {};
    const allowConditional = hasCustomFetcher || !globalThis.location?.origin || isSameOriginBookUrl(book.url);
    if (allowConditional) {
      if (existing?.etag) conditionalHeaders['If-None-Match'] = existing.etag;
      if (existing?.lastModified) conditionalHeaders['If-Modified-Since'] = existing.lastModified;
    }

    const recordCheckedOnly = (etagVal, lastModVal) => {
      const nowIso = new Date().toISOString();
      const latestMeta = readMeta(storage);
      const base = latestMeta[book.id] || existing || { id: book.id, url: canonical, title: book.title };
      latestMeta[book.id] = {
        ...base,
        sha256: prevSha256 || base.sha256 || null,
        etag: etagVal || base.etag || null,
        lastModified: lastModVal || base.lastModified || null,
        checkedAt: nowIso,
      };
      writeMeta(latestMeta, storage);
      if (canonical && /^https?:\/\//i.test(canonical)) {
        syncKitobMeta(canonical, base.title, base.bytes || base.sizeBytes || 0, {
          sha256: latestMeta[book.id].sha256,
          etag: latestMeta[book.id].etag,
          lastModified: latestMeta[book.id].lastModified,
        }, storage);
      }
      return latestMeta[book.id];
    };

    try {
      let downloaded;
      if (Object.keys(conditionalHeaders).length > 0) {
        const probe = await fetcher(book.url, {
          signal,
          cache: 'no-store',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          headers: conditionalHeaders,
        });
        if (probe.status === 304) {
          const refreshed = recordCheckedOnly(
            probe.headers?.get?.('etag') || existing?.etag || null,
            probe.headers?.get?.('last-modified') || existing?.lastModified || null,
          );
          return { ok: true, updated: false, status: 'not_modified', meta: refreshed };
        }
        if (!probe.ok || !probe.body) {
          return { ok: false, updated: false, status: 'kept_existing', reason: `http_${probe.status || 0}` };
        }
        const probeCloneFetcher = async () => probe;
        downloaded = await fetchBookFile(book, { signal, onProgress, fetcher: probeCloneFetcher });
      } else {
        downloaded = await fetchBookFile(book, { signal, onProgress, fetcher, cache: 'no-store' });
      }

      const bytes = new Uint8Array(await downloaded.arrayBuffer());
      const checked = verifyCompletePdfBytes(bytes);
      if (!checked.ok) {
        return { ok: false, updated: false, status: 'kept_existing', reason: checked.reason };
      }
      const nextSha256 = await sha256Hex(bytes);
      if (prevSha256 && nextSha256 === prevSha256) {
        const refreshed = recordCheckedOnly(
          downloaded.bookMeta?.etag || null,
          downloaded.bookMeta?.lastModified || null,
        );
        return { ok: true, updated: false, status: 'unchanged', meta: refreshed };
      }

      const saved = await saveBookOffline(book, bytes, {
        cachesApi,
        storage,
        etag: downloaded.bookMeta?.etag || null,
        lastModified: downloaded.bookMeta?.lastModified || null,
        requireCompletePdf: true,
      });
      return { ok: true, updated: true, status: 'updated', bytes, meta: saved };
    } catch (error) {
      return { ok: false, updated: false, status: 'kept_existing', reason: error?.message || 'download_failed' };
    }
  })();

  if (!signal) {
    inFlightBookUpdates.set(inflightKey, run);
    run.finally(() => {
      if (inFlightBookUpdates.get(inflightKey) === run) {
        inFlightBookUpdates.delete(inflightKey);
      }
    });
  }
  return run;
}

export async function getCachedBook(bookIdOrObj, { cachesApi = safeDefaultCaches() } = {}) {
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
    if (match) {
      const bytes = new Uint8Array(await match.arrayBuffer());
      if (hasPdfHeader(bytes)) return bytes;
      return null;
    }
  }

  const mem = memoryCache.get(id) || (canonical !== id ? memoryCache.get(canonical) : null);
  return mem && hasPdfHeader(mem) ? new Uint8Array(mem) : null;
}

export async function isBookCached(bookIdOrObj, opts = {}) {
  const bytes = await getCachedBook(bookIdOrObj, opts);
  return Boolean(bytes && bytes.byteLength > 0);
}

export async function deleteCachedBook(bookIdOrObj, { cachesApi = safeDefaultCaches(), storage = safeDefaultStorage() } = {}) {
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
    ? { storage: arg, cachesApi: safeDefaultCaches() }
    : (arg || {});
  const { cachesApi = safeDefaultCaches(), storage = safeDefaultStorage() } = opts;
  const meta = readMeta(storage);

  if (cachesApi?.open) {
    const cache = await cachesApi.open(CACHE_NAME);
    const keys = (await cache.keys()).filter(r => !r.url.includes('.__staging__'));
    const present = new Set(keys.map(r => decodeURIComponent((r.url.split('/').pop() || '').replace(/\.pdf$/, ''))));
    const list = Object.values(meta).filter(item => present.has(item.id) || (item.url && present.has(item.url)));
    try {
      const kkCache = await cachesApi.open(KITOB_PDF_CACHE);
      const kkKeys = await kkCache.keys();
      const seen = new Set(list.map(it => canonicalBookUrl(it.url || it.id)));
      const kkMeta = JSON.parse(storage?.getItem?.(KK_META_KEY) || '{}') || {};
      for (const req of kkKeys) {
        if (String(req.url || '').startsWith('https://staging-books.smartmaktab.local/')) continue;
        const cu = canonicalBookUrl(req.url);
        if (!cu || cu.startsWith('https://staging-books.smartmaktab.local/') || cu.includes('.__staging__') || seen.has(cu)) continue;
        seen.add(cu);
        const m = kkMeta[cu] || {};
        list.push({
          id: cu,
          url: cu,
          title: String(m.name || cu.split('/').pop() || cu),
          bytes: Number(m.size) || 0,
          sizeBytes: Number(m.size) || 0,
          sha256: m.sha256 || null,
          etag: m.etag || null,
          lastModified: m.lastModified || null,
          savedAt: m.ts ? new Date(m.ts).toISOString() : new Date().toISOString(),
        });
      }
    } catch {}
    return list;
  }

  return Object.values(meta).filter(item => memoryCache.has(item.id) || (item.url && memoryCache.has(item.url)));
}

export { verifyCompletePdfBytes };
