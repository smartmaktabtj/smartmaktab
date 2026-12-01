import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('readers use in-page reading mode without requesting browser fullscreen', async () => {
  const [reader, shared, css] = await Promise.all([
    readFile('kitobkhona/reader.html', 'utf8'),
    readFile('shared/pdf-reader.mjs', 'utf8'),
    readFile('kitobkhona/assets/css/reader.css', 'utf8'),
  ]);
  for (const source of [reader, shared]) assert.doesNotMatch(source, /(?:requestFullscreen|webkitRequestFullscreen)\s*(?:\(|\|)/);
  assert.match(reader, /setReaderFocusMode\(!document\.body\.classList\.contains\('reader-immersive'\)\)/);
  assert.match(reader, /if \(document\.body\.classList\.contains\('reader-immersive'\)\) setReaderFocusMode\(false\)/);
  assert.doesNotMatch(css, /\.reader-immersive \.reader-top-bar,\.reader-immersive \.reader-bottom-bar/);
  assert.match(shared, /function toggleScreen\(\)\s*\{\s*toggleBars\(\)/);
});
