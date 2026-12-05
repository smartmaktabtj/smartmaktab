import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {selectAsset,safeUrl,exportPair}=require('../native/windows/release-download.cjs');
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const digest='sha256:'+'a'.repeat(64);
function release(version, kinds=['exe','zip','sig']) {
 const tag=`windows-unsigned-v${version}`;
 return {tag_name:tag,draft:false,prerelease:false,assets:kinds.map(kind=>{
  const name=kind==='exe'?`SmartMaktab-${version}-Windows-Setup-UNSIGNED.exe`:`SmartMaktab-${version}-Web.${kind}`;
  return {name,state:'uploaded',size:100,digest,browser_download_url:`https://github.com/smartmaktabtj/smartmaktab/releases/download/${tag}/${name}`};
 })};
}
test('selects newest exact GitHub asset with bounded size and trusted digest metadata',()=>{
 const old=release('1.0.0'), current=release('1.0.1');
 assert.equal(selectAsset([old,current],'exe').version,'1.0.1');
 assert.equal(selectAsset([old,current],'zip').name,'SmartMaktab-1.0.1-Web.zip');
 assert.equal(selectAsset([old,current],'sig').name,'SmartMaktab-1.0.1-Web.sig');
 const bad=release('1.0.2');bad.assets[0].browser_download_url='https://evil.example/file';
 assert.equal(selectAsset([old,bad],'exe').version,'1.0.0');
 const missing=release('1.0.3');missing.assets[0].digest=null;
 assert.equal(selectAsset([missing],'exe'),null);
 const duplicate=release('1.0.4');duplicate.assets.push(duplicate.assets[0]);
 assert.equal(selectAsset([duplicate],'exe'),null);
 const huge=release('1.0.5');huge.assets[0].size=401*1024*1024;
 assert.equal(selectAsset([huge],'exe'),null);
});
test('rejects unsafe redirects and URLs',()=>{
 assert.equal(safeUrl('https://release-assets.githubusercontent.com/example').hostname,'release-assets.githubusercontent.com');
 for(const url of ['http://github.com/file','https://evil.example/file','https://github.com.evil.example/file','https://user@github.com/file','https://github.com:444/file']) assert.throws(()=>safeUrl(url));
});
test('exports both files without overwriting or leaving an incomplete pair on failure',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'sm-export-test-'));
 const zip='SmartMaktab-1.0.0-Web.zip', sig='SmartMaktab-1.0.0-Web.sig';
 const files=[{name:zip,bytes:Buffer.from('zip')},{name:sig,bytes:Buffer.from('sig')}];
 try {
  await writeFile(path.join(dir,sig),'existing');
  await assert.rejects(exportPair(dir,files));
  assert.deepEqual(await readdir(dir),[sig]);
  assert.equal(await readFile(path.join(dir,sig),'utf8'),'existing');
  await rm(path.join(dir,sig));
  await exportPair(dir,files);
  assert.equal(await readFile(path.join(dir,zip),'utf8'),'zip');
  assert.equal(await readFile(path.join(dir,sig),'utf8'),'sig');
  await assert.rejects(exportPair(dir,files));
  await assert.rejects(exportPair(dir,[{name:'../bad.zip',bytes:Buffer.from('x')},files[1]]));
 } finally { await rm(dir,{recursive:true,force:true}); }
});
test('downloads verify size and checksum before replacing a destination',async t=>{
 const https=require('node:https');
 const {Readable}=require('node:stream');
 const {EventEmitter}=require('node:events');
 const crypto=require('node:crypto');
 const {downloadAsset}=require('../native/windows/release-download.cjs');
 const dir=await mkdtemp(path.join(os.tmpdir(),'sm-download-test-'));
 const dest=path.join(dir,'setup.exe');
 let body=Buffer.from('download');
 t.mock.method(https,'get',(_url,_opts,callback)=>{
  const req=new EventEmitter();
  req.destroy=error=>req.emit('error',error);
  process.nextTick(()=>{const res=Readable.from([body]);res.statusCode=200;res.headers={};callback(res);});
  return req;
 });
 const asset={url:'https://github.com/example',size:body.length,sha256:crypto.createHash('sha256').update(body).digest('hex')};
 try {
  await writeFile(dest,'original');
  body=Buffer.from('bad-data');
  await assert.rejects(downloadAsset(asset,dest));
  assert.equal(await readFile(dest,'utf8'),'original');
  assert.deepEqual(await readdir(dir),['setup.exe']);
  body=Buffer.from('download');
  const progress=[];
  await downloadAsset(asset,dest,(n,total)=>progress.push([n,total]));
  assert.equal(await readFile(dest,'utf8'),'download');
  assert.deepEqual(progress,[[8,8]]);
  body=Buffer.from('too much data');
  await assert.rejects(downloadAsset(asset,dest));
  assert.equal(await readFile(dest,'utf8'),'download');
  assert.deepEqual(await readdir(dir),['setup.exe']);
 } finally { await rm(dir,{recursive:true,force:true}); }
});
