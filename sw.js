const SHELL_CACHE = 'smartmaktab-shell-v1';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    try { await cache.add(new Request('./', { cache: 'reload' })); } catch {}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => event.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith('smartmaktab-shell-') && key !== SHELL_CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim())
));

// Cache only this app's static shell. Cloud/API responses (including authenticated data) are
// deliberately excluded; user data remains in the app's local document store and sync journal.
function isAppShellRequest(request, url) {
  if (request.method !== 'GET' || url.origin !== self.location.origin) return false;
  const scope = new URL(self.registration.scope);
  return url.pathname.startsWith(scope.pathname) && !url.pathname.includes('/rest/v1/');
}

async function cacheSuccessfulShellResponse(request, response) {
  if (!response?.ok || response.type === 'opaque' || response.headers.get('Cache-Control')?.includes('no-store')) return response;
  try { await (await caches.open(SHELL_CACHE)).put(request, response.clone()); } catch {}
  return response;
}

async function shellResponse(request, isNavigation) {
  const cache = await caches.open(SHELL_CACHE);
  if (isNavigation) {
    try {
      return await cacheSuccessfulShellResponse(request, await fetch(request));
    } catch {
      return (await cache.match(request)) || (await cache.match('./')) || Response.error();
    }
  }
  const cached = await cache.match(request);
  const network = fetch(request).then(response => cacheSuccessfulShellResponse(request, response));
  if (cached) {
    void network.catch(() => {});
    return cached;
  }
  try { return await network; } catch { return Response.error(); }
}

function saveSharedReceiptToIdb(record) {
  return new Promise(resolve => {
    try {
      const req = indexedDB.open('smartmaktab_shared_receipts', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('inbox')) db.createObjectStore('inbox');
      };
      req.onerror = () => resolve(false);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('inbox', 'readwrite');
        tx.objectStore('inbox').put(record, 'latest');
        tx.oncomplete = () => { db.close(); resolve(true); };
        tx.onerror = () => { db.close(); resolve(false); };
      };
    } catch {
      resolve(false);
    }
  });
}

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.searchParams.get('share_receipt') === '1') {
    event.respondWith((async () => {
      try {
        const formData = await req.formData();
        const file = formData.get('receipt');
        if (file && typeof file.arrayBuffer === 'function') {
          const bytes = await file.arrayBuffer();
          await saveSharedReceiptToIdb({
            name: file.name || 'bank-receipt.jpg',
            type: file.type || 'image/jpeg',
            bytes,
            savedAt: Date.now(),
          });
        }
      } catch {}
      return Response.redirect('./index.html?share_receipt=1', 303);
    })());
    return;
  }
  if (url.searchParams.get('sw_unregister') === '1') {
    event.respondWith((async () => {
      await self.registration.unregister();
      return fetch(req);
    })());
    return;
  }
  if (isAppShellRequest(req, url)) {
    event.respondWith(shellResponse(req, req.mode === 'navigate'));
  }
});
