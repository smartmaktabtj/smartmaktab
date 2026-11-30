self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', event => event.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith('smartmaktab-shell-')).map(key => caches.delete(key))))
    .then(() => self.clients.claim())
));

// Zero asset caching (never caches HTML/JS/CSS; supports ?sw_unregister=1 -> self.registration.unregister() if ever needed).
// Handles only Web Share Target POST receipts from banking apps (Amonat Mobile, Dushanbe City, Alif Mobi, Eskhata).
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
  if (url.searchParams.get('sw_unregister') === '1') {
    event.waitUntil(self.registration.unregister());
    return;
  }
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
  }
});
