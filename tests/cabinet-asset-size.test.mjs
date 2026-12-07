import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {readCabinetAssets} from './helpers/cabinet-assets.mjs';

const root=new URL('../',import.meta.url);
const registry=JSON.parse(await readFile(new URL('shared/cabinet-registry.json',root),'utf8'));

test('all 24 cabinets reference shared, content-addressed runtime assets without megabyte inline copies',async()=>{
 const scripts=new Set(),styles=new Set();
 let pageBytes=0;
 for(const row of registry){
  const {html,js,css}=await readCabinetAssets(row.path);
  const bytes=Buffer.byteLength(html);
  assert.ok(bytes<30_000,`${row.path}: ${bytes} bytes exceeds the lightweight page budget`);
  assert.doesNotMatch(html,/id="sm-inline-source"/);
  assert.match(html,/<script defer src="[^"]+\.js"><\/script>/);
  for(const [extension,body,set] of [['js',js,scripts],['css',css,styles]]){
   const filename=html.match(new RegExp(`(cabinet-[a-z-]+-[0-9a-f]{16}\\.${extension})`))?.[1];
   assert.ok(filename,`${row.path}: missing ${extension} asset`);
   const digest=createHash('sha256').update(body).digest('hex').slice(0,16);
   assert.ok(filename.endsWith(`-${digest}.${extension}`),`${filename}: content hash mismatch`);
   set.add(filename);
  }
  pageBytes+=bytes;
 }
 assert.equal(scripts.size,4,'four existing cabinet entrypoints, not 24 duplicated bundles');
 assert.equal(styles.size,1,'one combined stylesheet');
 const generated=await readdir(new URL('shared/generated/',root));
 assert.deepEqual(generated.sort(),[...scripts,...styles].sort(),'no stale generated cabinet assets');
 let total=pageBytes;
 for(const file of generated)total+=(await readFile(new URL(`shared/generated/${file}`,root))).byteLength;
 assert.ok(total<4*1024*1024,`cabinet pages plus shared assets: ${total} bytes exceeds 4 MiB`);
});
