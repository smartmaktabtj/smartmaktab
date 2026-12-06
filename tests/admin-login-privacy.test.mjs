import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('admin login fields do not contain a preset account or password',async()=>{
 const html=await readFile(new URL('../admin/index.html',import.meta.url),'utf8');
 for(const id of ['loginEmail','loginPassword']){
  const input=html.match(new RegExp(`<input\\b[^>]*\\bid="${id}"[^>]*>`))?.[0];
  assert.ok(input,`${id} field exists`);
  assert.doesNotMatch(input,/\bvalue\s*=/i);
  assert.doesNotMatch(input,/\bplaceholder\s*=/i);
 }
});
