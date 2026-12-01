'use strict';
// Prototype request router. Not registered with Electron or exposed to web code.
// Only serves immutable data from an authenticated, fully inspected package.
const { inspectSignedPackage } = require('./offline-package-inspect.cjs');
const { extname } = require('node:path');
const ORIGIN = 'https://smartmaktabtj.github.io';
const PREFIX = '/smartmaktab/';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.pfb': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.txt': 'text/plain; charset=utf-8',
};

function route(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return null; }
  if (url.origin !== ORIGIN || url.username || url.password || !url.pathname.startsWith(PREFIX)) return null;
  const encoded = url.pathname.slice(PREFIX.length);
  if (!encoded) return 'index.html';
  const parts = encoded.split('/');
  try {
    const decoded = parts.map(part => decodeURIComponent(part));
    if (decoded.some(part => !part || part === '.' || part === '..' || /[\\/\x00-\x1f]/.test(part))) return null;
    return decoded.join('/');
  } catch { return null; }
}

function byteRange(value, size) {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || size === 0) return false;
  let start, end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return false;
    start = Math.max(0, size - suffix); end = size - 1;
  } else {
    start = Number(match[1]); end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return false;
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

async function openVerifiedResources(source, signature, trustedKey) {
  const { assets, ...info } = await inspectSignedPackage(source, signature, trustedKey, { collectAssets: true });
  return Object.freeze({
    info: Object.freeze(info),
    respond(rawUrl, method = 'GET', rangeHeader = '') {
      const key = route(rawUrl);
      if (key === null) return null;
      if (method !== 'GET' && method !== 'HEAD') return { status: 405, headers: { Allow: 'GET, HEAD' }, body: null };
      const data = assets.get(key);
      if (!data) return { status: 404, headers: { 'Cache-Control': 'no-store' }, body: null };
      const range = byteRange(rangeHeader, data.length);
      const headers = { 'Content-Type': MIME[extname(key).toLowerCase()] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
      if (range === false) return { status: 416, headers: { ...headers, 'Content-Range': `bytes */${data.length}` }, body: null };
      const start = range ? range.start : 0, end = range ? range.end + 1 : data.length;
      headers['Content-Length'] = String(end - start);
      if (range) headers['Content-Range'] = `bytes ${start}-${end - 1}/${data.length}`;
      // Never return the backing buffer: callers cannot mutate subsequent reads.
      return { status: range ? 206 : 200, headers, body: method === 'HEAD' ? null : Buffer.from(data.subarray(start, end)) };
    },
  });
}
module.exports = { openVerifiedResources };
