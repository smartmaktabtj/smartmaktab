import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {selectAsset,safeUrl}=require('../native/windows/release-download.cjs');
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
