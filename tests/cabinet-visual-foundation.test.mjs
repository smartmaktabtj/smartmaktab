import {readCabinetAssets} from './helpers/cabinet-assets.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('published cabinet bundles include the responsive shared workspace foundation', async () => {
  const [sourceCss, cabinet] = await Promise.all([
    read('../shared/cabinets.css'),
    readCabinetAssets('cabinets/school/teacher.html').then(({css})=>css),
  ]);

  for (const styles of [sourceCss, cabinet]) {
    assert.match(styles, /SmartMaktab UI foundation — shared desktop shell \+ touch-first Android layer/);
    assert.match(styles, /@media screen and \(min-width:1280px\)/);
    assert.match(styles, /@media screen and \(min-width:821px\) and \(max-width:1279px\)/);
    assert.match(styles, /Tajik-first desktop density/);
    assert.match(styles, /touch-first Android layer/);
  }
});

test('the cloud document drawer retains its three supported tabs without reviving retired offline entry points', async () => {
  const sidebar = await read('../shared/doc-sidebar.mjs');
  const tabBlock = sidebar.match(/for \(const \[id, lbl\] of \[(.*?)\]\)/s)?.[1] || '';

  assert.deepEqual([...tabBlock.matchAll(/\['(categories|favorites|folders)'/g)].map(match => match[1]), [
    'categories', 'favorites', 'folders',
  ]);
  assert.doesNotMatch(sidebar, /id\s*=\s*['"]smLocalNewDoc['"]/);
});
