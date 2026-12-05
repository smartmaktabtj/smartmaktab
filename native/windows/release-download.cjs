'use strict';
// Download only release assets from GitHub and verify the GitHub-provided digest
// before making the selected destination visible. Never execute a downloaded EXE.
const https = require('node:https');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const ALLOWED = new Set(['github.com','objects.githubusercontent.com','release-assets.githubusercontent.com']);
const MAX_EXE = 400 * 1024 * 1024;
function safeUrl(value) {
  const u = new URL(value);
  if (u.protocol !== 'https:' || !ALLOWED.has(u.hostname) || u.username || u.password || u.port) throw new Error('Unsafe download URL');
  return u;
}
function selectAsset(releases, kind) {
  if (!['exe','zip','sig'].includes(kind)) throw new Error('Unknown release asset');
  const candidates = [];
  for (const release of Array.isArray(releases) ? releases : []) {
    const match = /^windows-(?:unsigned-)?v((?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8}))$/.exec(release.tag_name || '');
    if (!match || release.draft || release.prerelease) continue;
    const version = match[1];
    const name = kind === 'exe' ? `SmartMaktab-${version}-Windows-Setup-UNSIGNED.exe` : `SmartMaktab-${version}-Web.${kind}`;
    const matches = (release.assets || []).filter(a => a.name === name && a.state === 'uploaded');
    if (matches.length !== 1) continue;
    const asset = matches[0], limit = kind === 'exe' ? MAX_EXE : kind === 'zip' ? 150 * 1024 * 1024 : 4096;
    if (!Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > limit || !/^sha256:[a-f0-9]{64}$/.test(asset.digest || '')) continue;
    const expectedUrl = `https://github.com/smartmaktabtj/smartmaktab/releases/download/${release.tag_name}/${name}`;
    if (asset.browser_download_url !== expectedUrl) continue;
    candidates.push({ name, version, tag: release.tag_name, url: expectedUrl, size: asset.size, sha256: asset.digest.slice(7) });
  }
  candidates.sort((a,b) => { const x=a.version.split('.').map(Number), y=b.version.split('.').map(Number); return y[0]-x[0] || y[1]-x[1] || y[2]-x[2]; });
  return candidates[0] || null;
}
function request(url, redirects = 0) {
  const u = safeUrl(url);
  return new Promise((resolve,reject) => {
    const req = https.get(u, { headers: { 'User-Agent':'SmartMaktab-Windows-App' }, timeout: 20000 }, res => {
      if ([301,302,303,307,308].includes(res.statusCode)) {
        res.resume();
        if (!res.headers.location || redirects >= 5) return reject(new Error('Invalid redirect'));
        try { resolve(request(new URL(res.headers.location,u).href,redirects+1)); } catch (e) { reject(e); }
      } else if (res.statusCode !== 200) { res.resume(); reject(new Error('Download failed')); }
      else resolve(res);
    });
    req.on('timeout', () => req.destroy(new Error('Download timed out')));
    req.on('error',reject);
  });
}
async function downloadAsset(asset, destination, onProgress = () => {}) {
  safeUrl(asset.url);
  if (!Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > MAX_EXE || !/^[a-f0-9]{64}$/.test(asset.sha256)) throw new Error('Invalid asset');
  const tmp = `${destination}.${crypto.randomBytes(8).toString('hex')}.part`;
  let count=0; const hash=crypto.createHash('sha256');
  try {
    const response=await request(asset.url);
    const meter=new Transform({ transform(chunk,_encoding,callback) {
      count += chunk.length;
      if(count>asset.size) return callback(new Error('Download size exceeded'));
      hash.update(chunk); onProgress(count,asset.size); callback(null,chunk);
    }});
    await pipeline(response,meter,fs.createWriteStream(tmp,{flags:'wx',mode:0o600}));
    if(count!==asset.size || hash.digest('hex')!==asset.sha256) throw new Error('Download integrity failed');
    await fsp.rename(tmp,destination);
  } finally { await fsp.unlink(tmp).catch(()=>{}); }
}
// Export only verified files. Never overwrite a user's existing files; if either
// write fails, remove only files created by this invocation.
async function exportPair(directory, files) {
  const path = require('node:path');
  if (!Array.isArray(files) || files.length !== 2 || files.some(file =>
    !file || typeof file.name !== 'string' || path.basename(file.name) !== file.name ||
    !/^SmartMaktab-(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})-Web\.(?:zip|sig)$/.test(file.name) || !Buffer.isBuffer(file.bytes))) throw new Error('Invalid export');
  if (!files[0].name.endsWith('-Web.zip') || files[1].name !== files[0].name.slice(0,-3)+'sig') throw new Error('Mismatched export');
  const created = [];
  try {
    for (const file of files) {
      const dest = path.join(directory, file.name);
      const handle = await fsp.open(dest, 'wx', 0o600);
      created.push(dest);
      try { await handle.writeFile(file.bytes); await handle.sync(); } finally { await handle.close(); }
    }
  } catch (error) {
    await Promise.all(created.map(dest => fsp.unlink(dest).catch(() => {})));
    throw error;
  }
}
module.exports = { selectAsset, downloadAsset, safeUrl, exportPair };
