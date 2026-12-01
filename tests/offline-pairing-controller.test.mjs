import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { createOfflinePairingController } from '../native/windows/offline-pairing.cjs';
import { makeDataBundle, encryptDataBundle } from '../native/windows/offline-data-transfer.cjs';
import { signGrant } from '../native/windows/offline-authorization.cjs';
import { issueOfflineGrantAndBundle, readOfflinePairRequest } from '../shared/offline-pairing.mjs';
const id=(n)=>`${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const keys=()=>generateKeyPairSync('ed25519',{privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
const RSA=()=>generateKeyPairSync('rsa',{modulusLength:3072,publicExponent:0x10001,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});

async function createTransfer(controller,requestFile,files,{userId=id(1),organizationId=id(2),incoming='phone-data',grantKeys}){
 const request=JSON.parse(await readFile(requestFile,'utf8')),now=Date.now();
 const grant={format:'smartmaktab-offline-grant-v1',grantId:crypto.randomUUID(),requestId:request.requestId,challengeNonce:request.challengeNonce,
  userId,organizationId,membershipId:id(9),cabinetId:'school-teacher',primaryPosition:'school-teacher',deviceId:request.deviceId,
  devicePublicKey:request.devicePublicKey,dataEncryptionPublicKey:request.dataEncryptionPublicKey,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+2*60*60_000).toISOString(),subscriptionStatus:'active'};
 const envelope=signGrant(grant,grantKeys.privateKey),scope={userId,organizationId,cabinetId:'school-teacher',deviceId:request.deviceId,grantId:grant.grantId};
 const bundle=makeDataBundle({'smartmaktab.profile.v1':JSON.stringify({fullName:userId}),[`smartmaktab.demo.teacher.v1.${organizationId}`]:JSON.stringify({value:incoming}),[`smartmaktab.demo.director.v1.${organizationId}`]:'private'},scope,new Date(now).toISOString());
 const encrypted=encryptDataBundle(bundle,request,{now});
 const grantFile=path.join(files,`${crypto.randomUUID()}.grant.json`),dataFile=path.join(files,`${crypto.randomUUID()}.smdat`);
 await writeFile(grantFile,JSON.stringify(envelope));await writeFile(dataFile,JSON.stringify(encrypted));return {grantFile,dataFile,grant};
}

async function createPhoneIssuedTransfer(requestFile,files,grantKeys,{userId=id(1),organizationId=id(2),incoming='phone-data'}={}){
 const parsed=await readOfflinePairRequest(new Blob([await readFile(requestFile,'utf8')]));
 const result=await issueOfflineGrantAndBundle({pairRequest:parsed.request,confirmationCode:parsed.confirmationCode,accessToken:'phone-session-only',organizationId,cabinetId:'school-teacher',
  grantPublicKey:grantKeys.publicKey,config:{url:'https://project.supabase.co',publishableKey:'publishable'},entries:{'smartmaktab.profile.v1':JSON.stringify({fullName:userId}),
   [`smartmaktab.demo.teacher.v1.${organizationId}`]:JSON.stringify({value:incoming}),[`smartmaktab.demo.director.v1.${organizationId}`]:'must-not-transfer'},
  fetchImpl:async(_url,options)=>{const body=JSON.parse(options.body),request=body.pairRequest,now=Date.now();const payload={format:'smartmaktab-offline-grant-v1',grantId:crypto.randomUUID(),requestId:request.requestId,
   challengeNonce:request.challengeNonce,userId,organizationId,membershipId:id(9),cabinetId:'school-teacher',primaryPosition:'school-teacher',deviceId:request.deviceId,
   devicePublicKey:request.devicePublicKey,dataEncryptionPublicKey:request.dataEncryptionPublicKey,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+2*60*60_000).toISOString(),subscriptionStatus:'active'};
   return {ok:true,status:200,json:async()=>({grant:signGrant(payload,grantKeys.privateKey)})};}});
 const grantFile=path.join(files,`${crypto.randomUUID()}.grant.json`),dataFile=path.join(files,`${crypto.randomUUID()}.smdat`);
 await writeFile(grantFile,JSON.stringify(result.grant));await writeFile(dataFile,JSON.stringify(result.data));return {grantFile,dataFile,result};
}

test('Windows securely imports pairing files, persists scoped edits, archives conflicts, and drops previous-account data',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'sm-offline-pairing-')),grantKeys=keys(),pkgKeys=keys(),rsa=RSA(),savedRequests=[],openFiles=[],messages=[];
 const dialog={showSaveDialog:async()=>{const file=path.join(root,`pair-${savedRequests.length}.json`);savedRequests.push(file);return {canceled:false,filePath:file};},
  showOpenDialog:async(_win,options)=>({canceled:false,filePaths:[openFiles.shift()]}),
  showMessageBox:async(_win,options)=>{messages.push(options.message);return {response:0};}};
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>Buffer.from(bytes).toString('utf8')};
 const controller=createOfflinePairingController({dialog,safeStorage,storeRoot:root,packagePublicKey:pkgKeys.publicKey,grantPublicKey:grantKeys.publicKey});
 try{
  const first=await controller.createRequest({});assert.equal(first.status,'request_saved');
  const firstFiles=await createPhoneIssuedTransfer(savedRequests[0],root,grantKeys);assert.equal(firstFiles.result.itemCount,2);
  openFiles.push(firstFiles.grantFile,firstFiles.dataFile);assert.equal((await controller.importGrant({})).status,'authorized');
  const schoolKey=`smartmaktab.demo.teacher.v1.${id(2)}`;assert.equal((await controller.getItem(schoolKey)),JSON.stringify({value:'phone-data'}));
  await controller.setItem(schoolKey,JSON.stringify({value:'pc-edited'}));
  const second=await controller.createRequest({});assert.equal(second.status,'request_saved');
  const secondFiles=await createTransfer(controller,savedRequests[1],root,{grantKeys,incoming:'phone-edited'});
  openFiles.push(secondFiles.grantFile,secondFiles.dataFile);const imported=await controller.importGrant({});
  assert.equal(imported.status,'authorized');assert.equal(imported.conflictCount,1);assert.equal(messages.length,1);
  const ctx=await controller.context();assert.equal(ctx.userId,id(1));assert.equal(ctx.organizationId,id(2));assert.equal(ctx.cabinetId,'school-teacher');
  assert.equal(ctx.store['smartmaktab.demo.workspace.v1']&&JSON.parse(ctx.store['smartmaktab.demo.workspace.v1']).primary,'school-teacher');
  assert.equal(await controller.getItem(schoolKey),JSON.stringify({value:'pc-edited'}));
  const third=await controller.createRequest({}),otherAccount=id(3),otherSchool=id(4);
  const thirdFiles=await createTransfer(controller,savedRequests[2],root,{grantKeys,userId:otherAccount,organizationId:otherSchool,incoming:'new-account'});
  openFiles.push(thirdFiles.grantFile,thirdFiles.dataFile);assert.equal((await controller.importGrant({})).status,'authorized');
  const newContext=await controller.context();assert.equal(newContext.userId,otherAccount);assert.equal(newContext.organizationId,otherSchool);
  assert.equal(await controller.getItem(schoolKey),null,'old account/school data must not survive account replacement');
  assert.equal(await controller.getItem(`smartmaktab.demo.teacher.v1.${otherSchool}`),JSON.stringify({value:'new-account'}));
  await assert.rejects(controller.setItem(`smartmaktab.demo.director.v1.${otherSchool}`,'x'),/not authorized/);
 }finally{await rm(root,{recursive:true,force:true});}
});
