import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { createOfflinePairingController } from '../native/windows/offline-pairing.cjs';
import { makeDataBundle, encryptDataBundle } from '../native/windows/offline-data-transfer.cjs';
import { signGrant } from '../native/windows/offline-authorization.cjs';
import { issueOfflineGrantAndBundle, readOfflinePairRequest } from '../shared/offline-pairing.mjs';
import { OFFLINE_OWNERSHIP_KEY, updateOfflineOwnershipIndex } from '../shared/offline-data-ownership.mjs';
const id=(n)=>`${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const keys=()=>generateKeyPairSync('ed25519',{privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
const RSA=()=>generateKeyPairSync('rsa',{modulusLength:3072,publicExponent:0x10001,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});

async function createTransfer(controller,requestFile,files,{userId=id(1),organizationId=id(2),dataUserId=userId,dataOrganizationId=organizationId,incoming='phone-data',grantKeys}){
 const request=JSON.parse(await readFile(requestFile,'utf8')),now=Date.now();
 const grant={format:'smartmaktab-offline-grant-v1',grantId:crypto.randomUUID(),requestId:request.requestId,challengeNonce:request.challengeNonce,
  userId,organizationId,membershipId:id(9),cabinetId:'school-teacher',primaryPosition:'school-teacher',deviceId:request.deviceId,
  devicePublicKey:request.devicePublicKey,dataEncryptionPublicKey:request.dataEncryptionPublicKey,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+2*60*60_000).toISOString(),subscriptionStatus:'active'};
 const envelope=signGrant(grant,grantKeys.privateKey),scope={userId,organizationId,cabinetId:'school-teacher',deviceId:request.deviceId,grantId:grant.grantId};
 const dataScope={...scope,userId:dataUserId,organizationId:dataOrganizationId};
 const bundle=makeDataBundle({'smartmaktab.profile.v1':JSON.stringify({userId:dataUserId,organizationId:dataOrganizationId,fullName:dataUserId}),[`smartmaktab.demo.teacher.v1.${dataOrganizationId}`]:JSON.stringify({value:incoming}),[`smartmaktab.demo.director.v1.${dataOrganizationId}`]:'private'},dataScope,new Date(now).toISOString());
 const encrypted=encryptDataBundle(bundle,request,{now});
 const grantFile=path.join(files,`${crypto.randomUUID()}.grant.json`),dataFile=path.join(files,`${crypto.randomUUID()}.smdat`);
 await writeFile(grantFile,JSON.stringify(envelope));await writeFile(dataFile,JSON.stringify(encrypted));return {grantFile,dataFile,grant};
}

async function createPhoneIssuedTransfer(requestFile,files,grantKeys,{userId=id(1),organizationId=id(2),incoming='phone-data'}={}){
 const parsed=await readOfflinePairRequest(new Blob([await readFile(requestFile,'utf8')]));
 const teacherKey=`smartmaktab.demo.teacher.v1.${organizationId}`,teacherValue=JSON.stringify({value:incoming});
 // Only records with device-side ownership evidence may leave the phone.
 const ownershipRaw=await updateOfflineOwnershipIndex({raw:null,key:teacherKey,previousValue:null,nextValue:teacherValue,scope:{userId,organizationId,cabinetId:'school-teacher'}});
 const result=await issueOfflineGrantAndBundle({pairRequest:parsed.request,confirmationCode:parsed.confirmationCode,accessToken:'phone-session-only',organizationId,cabinetId:'school-teacher',
  grantPublicKey:grantKeys.publicKey,config:{url:'https://project.supabase.co',publishableKey:'publishable'},entries:{'smartmaktab.profile.v1':JSON.stringify({userId,organizationId,fullName:userId}),
   [teacherKey]:teacherValue,[`smartmaktab.demo.director.v1.${organizationId}`]:'must-not-transfer',[OFFLINE_OWNERSHIP_KEY]:ownershipRaw},
  fetchImpl:async(_url,options)=>{const body=JSON.parse(options.body),request=body.pairRequest,now=Date.now();const payload={format:'smartmaktab-offline-grant-v1',grantId:crypto.randomUUID(),requestId:request.requestId,
   challengeNonce:request.challengeNonce,userId,organizationId,membershipId:id(9),cabinetId:'school-teacher',primaryPosition:'school-teacher',deviceId:request.deviceId,
   devicePublicKey:request.devicePublicKey,dataEncryptionPublicKey:request.dataEncryptionPublicKey,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+2*60*60_000).toISOString(),subscriptionStatus:'active'};
   return {ok:true,status:200,json:async()=>({grant:signGrant(payload,grantKeys.privateKey)})};}});
 const grantFile=path.join(files,`${crypto.randomUUID()}.grant.json`),dataFile=path.join(files,`${crypto.randomUUID()}.smdat`);
 await writeFile(grantFile,JSON.stringify(result.grant));await writeFile(dataFile,JSON.stringify(result.data));return {grantFile,dataFile,result};
}

test('Windows securely imports pairing files, persists scoped edits, archives conflicts, and keeps a previous account apart without deleting it',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'sm-offline-pairing-')),grantKeys=keys(),pkgKeys=keys(),savedRequests=[],openFiles=[],messages=[];let cancelNextOpen=false,switchAccountResponse=1;
 const dialog={showSaveDialog:async()=>{const file=path.join(root,`pair-${savedRequests.length}.json`);savedRequests.push(file);return {canceled:false,filePath:file};},
  showOpenDialog:async(_win,options)=>{if(cancelNextOpen){cancelNextOpen=false;return {canceled:true,filePaths:[]};}return {canceled:false,filePaths:[openFiles.shift()]};},
  showMessageBox:async(_win,options)=>{messages.push(options.message);return {response:options.title.includes('Иваз кардани ҳисоби')?switchAccountResponse:0};}};
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>Buffer.from(bytes).toString('utf8')};
 const controller=createOfflinePairingController({dialog,safeStorage,storeRoot:root,packagePublicKey:pkgKeys.publicKey,grantPublicKey:grantKeys.publicKey});
 try{
  const first=await controller.createRequest({});assert.equal(first.status,'request_saved');
  const firstFiles=await createPhoneIssuedTransfer(savedRequests[0],root,grantKeys);assert.equal(firstFiles.result.itemCount,2);
  cancelNextOpen=true;assert.equal((await controller.importGrant({})).status,'cancelled','canceling a file picker must not consume the request');
  openFiles.push(firstFiles.grantFile,firstFiles.dataFile);assert.equal((await controller.importGrant({})).status,'authorized');
  openFiles.push(firstFiles.grantFile,firstFiles.dataFile);assert.equal((await controller.importGrant({})).status,'replayed','a grant file may only be imported once');
  const schoolKey=`smartmaktab.demo.teacher.v1.${id(2)}`;assert.equal((await controller.getItem(schoolKey)),JSON.stringify({value:'phone-data'}));
  await controller.setItem(schoolKey,JSON.stringify({value:'pc-edited'}));
  const second=await controller.createRequest({});assert.equal(second.status,'request_saved');
  const secondFiles=await createTransfer(controller,savedRequests[1],root,{grantKeys,incoming:'phone-edited'});
  const goodData=await readFile(secondFiles.dataFile);await writeFile(secondFiles.dataFile,Buffer.from(JSON.stringify({format:'corrupt',ciphertext:'bad'})));
  openFiles.push(secondFiles.grantFile,secondFiles.dataFile);assert.equal((await controller.importGrant({})).status,'invalid_or_expired','damaged encrypted file must be rejected');
  await writeFile(secondFiles.dataFile,goodData);openFiles.push(secondFiles.grantFile,secondFiles.dataFile);const imported=await controller.importGrant({});
  assert.equal(imported.status,'authorized');assert.equal(imported.conflictCount,1);assert.equal(messages.length,1);
  const persisted=JSON.parse(Buffer.from(await readFile(path.join(root,'offline-user-data.v1.enc'),'utf8'),'base64').toString('utf8'));
  assert.deepEqual([persisted.conflictArchive[0].local,persisted.conflictArchive[0].incoming].sort(),[JSON.stringify({value:'pc-edited'}),JSON.stringify({value:'phone-edited'})].sort(),'both conflicting versions are retained');
  const ctx=await controller.context();assert.equal(ctx.userId,id(1));assert.equal(ctx.organizationId,id(2));assert.equal(ctx.cabinetId,'school-teacher');
  assert.equal(ctx.store['smartmaktab.demo.workspace.v1']&&JSON.parse(ctx.store['smartmaktab.demo.workspace.v1']).primary,'school-teacher');
  assert.equal(await controller.getItem(schoolKey),JSON.stringify({value:'pc-edited'}));
  const third=await controller.createRequest({}),otherAccount=id(3),otherSchool=id(4);
  const thirdFiles=await createTransfer(controller,savedRequests[2],root,{grantKeys,userId:otherAccount,organizationId:otherSchool,incoming:'new-account'});
  switchAccountResponse=0;openFiles.push(thirdFiles.grantFile,thirdFiles.dataFile);assert.equal((await controller.importGrant({})).status,'account_switch_cancelled');
  assert.equal((await controller.context()).userId,id(1),'canceling account replacement preserves existing authorization');
  switchAccountResponse=1;openFiles.push(thirdFiles.grantFile,thirdFiles.dataFile);assert.equal((await controller.importGrant({})).status,'authorized');
  const newContext=await controller.context();assert.equal(newContext.userId,otherAccount);assert.equal(newContext.organizationId,otherSchool);
  assert.equal(newContext.restoredOwnRecords,undefined);
  // The previous account's records are not shown to the new account, but they are NOT deleted:
  // they are put aside on this computer and come back for their own account.
  const visible=await controller.getItem(schoolKey);
  assert.ok(visible===null||!String(visible).includes('pc-edited'),'old account data is not shown to the new account');
  const filesAfterSwitch=await readdir(root);
  assert.ok(filesAfterSwitch.some(name=>/^offline-user-data\.[0-9a-f]{32}\.enc$/.test(name)),'the previous account data was archived, not dropped');
  const archivedName=filesAfterSwitch.find(name=>/^offline-user-data\.[0-9a-f]{32}\.enc$/.test(name));
  const archived=JSON.parse(Buffer.from(await readFile(path.join(root,archivedName),'utf8'),'base64').toString('utf8'));
  assert.ok(JSON.stringify(archived.items).includes('pc-edited'),'the archived copy still holds the previous bytes');
  assert.equal(archived.archivedFor,id(1));
  assert.equal(await controller.getItem(`smartmaktab.demo.teacher.v1.${otherSchool}`),JSON.stringify({value:'new-account'}));
  await assert.rejects(controller.setItem(`smartmaktab.demo.director.v1.${otherSchool}`,'x'),/not authorized/);
  const fourth=await controller.createRequest({}),mismatch=await createTransfer(controller,savedRequests[3],root,{grantKeys,userId:id(5),organizationId:id(6),dataUserId:id(7),dataOrganizationId:id(8)});
  openFiles.push(mismatch.grantFile,mismatch.dataFile);assert.equal((await controller.importGrant({})).status,'invalid_or_expired','grant/data user-school mismatch must fail closed');
  // The first account returns on this computer: its own records come back, and the second
  // account's records are put aside in the same way.
  const fifth=await controller.createRequest({});
  const backFiles=await createTransfer(controller,savedRequests[4],root,{grantKeys,incoming:'first-again'});
  switchAccountResponse=1;openFiles.push(backFiles.grantFile,backFiles.dataFile);const back=await controller.importGrant({});
  assert.equal(back.status,'authorized');
  const restored=await controller.context();assert.equal(restored.userId,id(1));
  assert.ok(String(await controller.getItem(schoolKey)).includes('pc-edited'),'the first account got its own record back');
  const remainingArchives=[];
  for(const name of await readdir(root))if(/^offline-user-data\.[0-9a-f]{32}\.enc$/.test(name))remainingArchives.push(JSON.parse(Buffer.from(await readFile(path.join(root,name),'utf8'),'base64').toString('utf8')).archivedFor);
  assert.equal(remainingArchives.includes(id(1)),false,'the archive copy of the returning account was released');
 }finally{await rm(root,{recursive:true,force:true});}
});
