import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { signPackage } = require('../native/windows/offline-package-signature.cjs');
const { stagePackage } = require('../native/windows/offline-package-store.cjs');
const { selectPackage } = require('../native/windows/offline-package-selection.cjs');
const { attachOfflineHttps } = require('../native/windows/offline-protocol.cjs');

test('HTTPS interception uses only verified selected bytes and restores normal protocol on detach', async () => {
 const dir=await mkdtemp(join(tmpdir(),'sm-protocol-'));
 try {
  const root=join(dir,'store'), file=join(dir,'web.zip');await mkdir(root);
  const py=`
import zipfile,json,hashlib,sys
body=b'<html>offline</html>'
m={'format':'smartmaktab-web-prototype-v1','version':'1.0.0','revision':'0'*40,'files':[{'path':'index.html','size':len(body),'sha256':hashlib.sha256(body).hexdigest()}]}
with zipfile.ZipFile(sys.argv[1],'w') as z: z.writestr('manifest.json',json.dumps(m));z.writestr('web/index.html',body)
`;
  const build=spawnSync('python3',['-c',py,file],{encoding:'utf8'});assert.equal(build.status,0,build.stderr);
  const key=generateKeyPairSync('ed25519',{privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  const staged=await stagePackage(root,await readFile(file),Buffer.from(JSON.stringify(await signPackage(file,key.privateKey))),key.publicKey);
  await selectPackage(root,staged.sha256,key.publicKey);
  let handler=null;
  const protocol={
   isProtocolIntercepted:()=>!!handler,
   interceptBufferProtocol:(scheme,fn)=>{assert.equal(scheme,'https');handler=fn;return true;},
   uninterceptProtocol:scheme=>{assert.equal(scheme,'https');handler=null;return true;},
  };
  let filter=null;
  const webRequest={onBeforeRequest:(opts,fn)=>{filter=fn || null;}};
  const runtime=await attachOfflineHttps({session:{protocol,webRequest},storeRoot:root,trustedPublicKey:key.publicKey});
  assert.equal(runtime.info.version,'1.0.0');
  const call=(url,method='GET',headers={})=>new Promise(resolve=>handler({url,method,headers},resolve));
  const origin='https://smartmaktabtj.github.io/smartmaktab/';
  assert.match((await call(origin)).data.toString(),/offline/);
  assert.equal((await call(origin,'GET',{Range:'bytes=0-3'})).statusCode,206);
  assert.equal((await call(origin+'missing.js')).statusCode,404);
  assert.equal((await call(origin,'POST')).statusCode,405);
  assert.deepEqual(await call('https://evil.example/'),{error:-106});
  const filterResult=url=>new Promise(resolve=>filter({url},resolve));
  assert.deepEqual(await filterResult('http://example.com/'),{cancel:true});
  assert.deepEqual(await filterResult('ws://example.com/'),{cancel:true});
  assert.deepEqual(await filterResult('wss://example.com/'),{cancel:true});
  assert.deepEqual(await filterResult(origin),{cancel:false});
  await assert.rejects(attachOfflineHttps({session:{protocol,webRequest},storeRoot:root,trustedPublicKey:key.publicKey}),/already intercepted/);
  assert.equal(runtime.detach(),true);assert.equal(runtime.detach(),false);assert.equal(handler,null);assert.equal(filter,null);
  await writeFile(join(root,staged.sha256,'package.zip'),'broken');
  await assert.rejects(attachOfflineHttps({session:{protocol,webRequest},storeRoot:root,trustedPublicKey:key.publicKey}));
  assert.equal(handler,null);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('offline protocol cannot attach without a trusted public key', async()=>{
 let calls=0;
 await assert.rejects(attachOfflineHttps({session:{protocol:{interceptBufferProtocol(){calls++;}}},storeRoot:'unused',trustedPublicKey:null}),/not configured/);
 assert.equal(calls,0);
});
