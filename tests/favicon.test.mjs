import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const registry = JSON.parse(await readFile(new URL('shared/cabinet-registry.json', root), 'utf8'));

test('startup, admin and all 24 cabinet pages declare the program favicon under the GitHub Pages subpath', async () => {
  const routes = ['index.html', 'admin/index.html', ...registry.map(row => row.path)];
  for (const route of routes) {
    const html = await readFile(new URL(route, root), 'utf8');
    const links = html.match(/<link\b[^>]*\brel="icon"[^>]*>/gi) || [];
    assert.equal(links.length, 1, `${route}: exactly one favicon`);
    const href = links[0].match(/\bhref="([^"]+)"/)?.[1];
    assert.ok(href, route);
    const resolved = new URL(href, `https://smartmaktabtj.github.io/smartmaktab/${route}`);
    assert.equal(resolved.pathname, '/smartmaktab/shared/brand-icon.png', route);
    assert.equal(resolved.searchParams.get('v'), '2', `${route}: invalidate old tab-icon cache`);
  }
  const icon = await readFile(new URL('shared/brand-icon.png', root));
  assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(icon.readUInt32BE(16) >= 32 && icon.readUInt32BE(20) >= 32, 'usable browser-tab dimensions');
});
