import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createPairingRequest, deviceFingerprint, pairingConfirmationCode, signGrant, verifyGrant } from '../native/windows/offline-authorization.cjs';
import { decryptDataBundle } from '../native/windows/offline-data-transfer.cjs';
import { issueOfflineGrantAndBundle, readOfflinePairRequest } from '../shared/offline-pairing.mjs';
import { OFFLINE_OWNERSHIP_KEY, updateOfflineOwnershipIndex } from '../shared/offline-data-ownership.mjs';
import { readFile } from 'node:fs/promises';

const ids={userId:'10000000-0000-4000-8000-000000000001',organizationId:'20000000-0000-4000-8000-000000000001',membershipId:'90000000-0000-4000-8000-000000000001'};
const keyPair=()=>generateKeyPairSync('ed25519',{privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});

test('Android/browser validates a PC request, confirms its code, authenticates, and creates USB grant plus encrypted scoped data',async()=>{
 const now=Date.now(),pair=createPairingRequest({now}),signer=keyPair(),requestFile=new Blob([JSON.stringify(pair.request)]);
 const parsed=await readOfflinePairRequest(requestFile);assert.equal(parsed.confirmationCode,pair.request.confirmationCode);assert.equal(parsed.deviceId,pair.request.deviceId);
 const grantPayload={format:'smartmaktab-offline-grant-v1',grantId:'70000000-0000-4000-8000-000000000001',requestId:pair.request.requestId,
  challengeNonce:pair.request.challengeNonce,...ids,cabinetId:'school-teacher',primaryPosition:'school-teacher',deviceId:pair.request.deviceId,
  devicePublicKey:pair.request.devicePublicKey,dataEncryptionPublicKey:pair.request.dataEncryptionPublicKey,
  issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+5*60_000).toISOString(),subscriptionStatus:'active'};
 const serverGrant=signGrant(grantPayload,signer.privateKey);let requests=0;
 const teacherKey=`smartmaktab.demo.teacher.v1.${ids.organizationId}`;
 const teacherValue=JSON.stringify({classes:['5A']});
 const ownershipRaw=await updateOfflineOwnershipIndex({raw:null,key:teacherKey,previousValue:null,nextValue:teacherValue,scope:{userId:ids.userId,organizationId:ids.organizationId,cabinetId:'school-teacher'}});
 const result=await issueOfflineGrantAndBundle({pairRequest:parsed.request,confirmationCode:parsed.confirmationCode,accessToken:'test-access-token',organizationId:ids.organizationId,cabinetId:'school-teacher',
  grantPublicKey:signer.publicKey,config:{url:'https://example.supabase.co',publishableKey:'public'},entries:{
   'smartmaktab.profile.v1':JSON.stringify({userId:ids.userId,organizationId:ids.organizationId,fullName:'Teacher',isSuperAdmin:true,refresh_token:'must-not-transfer'}),
   [teacherKey]:teacherValue,
   [`smartmaktab.demo.director.v1.${ids.organizationId}`]:JSON.stringify({mustNotTransfer:true}),
   'smartmaktab.cloud.session.v1':JSON.stringify({access_token:'must-not-transfer'}),
   [OFFLINE_OWNERSHIP_KEY]:ownershipRaw,
  },fetchImpl:async(url,options)=>{
   requests++;assert.equal(url,'https://example.supabase.co/functions/v1/offline-pair');assert.equal(options.headers.authorization,'Bearer test-access-token');
   const body=JSON.parse(options.body);assert.equal(body.confirmationCode,pair.request.confirmationCode);assert.equal(body.pairRequest.deviceId,pair.request.deviceId);
   return {ok:true,status:200,json:async()=>({grant:serverGrant})};
  }});
 assert.equal(requests,1);assert.equal(result.itemCount,2);assert.equal(result.expiresAt,grantPayload.expiresAt);
 const verified=verifyGrant(result.grant,signer.publicKey,{now,expectedDeviceId:pair.request.deviceId,expectedRequestId:pair.request.requestId,expectedNonce:pair.request.challengeNonce});
 const restored=decryptDataBundle(result.data,pair.request,verified,pair.dataEncryptionPrivateKey,{now});
 assert.deepEqual(restored.items.map(x=>x.key),['smartmaktab.demo.teacher.v1.'+ids.organizationId,'smartmaktab.profile.v1']);
 assert.doesNotMatch(JSON.stringify(result.data),/must-not-transfer|\"classes\":\[\"5A\"\]/);
});

test('pairing leaves unowned legacy school-role records untouched and excludes them with a visible warning count',async()=>{
 const now=Date.now(),pair=createPairingRequest({now}),signer=keyPair();
 const grant=signGrant({format:'smartmaktab-offline-grant-v1',grantId:'70000000-0000-4000-8000-000000000003',requestId:pair.request.requestId,
  challengeNonce:pair.request.challengeNonce,...ids,cabinetId:'school-teacher',primaryPosition:'school-teacher',deviceId:pair.request.deviceId,
  devicePublicKey:pair.request.devicePublicKey,dataEncryptionPublicKey:pair.request.dataEncryptionPublicKey,
  issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+5*60_000).toISOString(),subscriptionStatus:'active'},signer.privateKey);
 const legacyKey=`smartmaktab.demo.teacher.v1.${ids.organizationId}`;
 const entries={'smartmaktab.profile.v1':JSON.stringify({userId:ids.userId,organizationId:ids.organizationId}),
  [legacyKey]:JSON.stringify({sensitiveSchoolRecord:'keep on original device'})};
 const before={...entries};
 const result=await issueOfflineGrantAndBundle({pairRequest:pair.request,confirmationCode:pair.request.confirmationCode,accessToken:'test',organizationId:ids.organizationId,cabinetId:'school-teacher',entries,
  grantPublicKey:signer.publicKey,config:{url:'https://example.supabase.co',publishableKey:'public'},fetchImpl:async()=>({ok:true,status:200,json:async()=>({grant})})});
 assert.equal(result.itemCount,1,'only the account-matching profile is transferred');
 assert.equal(result.skippedUnownedCount,1,'legacy data receives an explicit skipped count for the UI warning');
 assert.deepEqual(entries,before,'the local legacy value remains byte-for-byte unchanged');
});

test('pairing rejects a substituted encryption key and every altered protected PC request field before contacting Supabase',async()=>{
 const pair=createPairingRequest(),now=Date.now(),otherDevice=generateKeyPairSync('ed25519'),otherEncryption=generateKeyPairSync('rsa',{modulusLength:3072,publicExponent:0x10001});let calls=0;
 const changes=[
  request=>{request.dataEncryptionPublicKey=otherEncryption.publicKey.export({type:'spki',format:'der'}).toString('base64');},
  request=>{request.devicePublicKey=otherDevice.publicKey.export({type:'spki',format:'der'}).toString('base64');request.deviceId=deviceFingerprint(Buffer.from(request.devicePublicKey,'base64'));},
  request=>{request.requestId='80000000-0000-4000-8000-000000000001';},
  request=>{request.challengeNonce='B'.repeat(43);},
  request=>{request.deviceLabel='Different PC';},
  request=>{request.createdAt=new Date(now-1000).toISOString();},
  request=>{request.expiresAt=new Date(now+9*60_000).toISOString();},
 ];
 for(const tamper of changes){
  const altered={...pair.request};tamper(altered);
  // An attacker can recompute the short human code, but cannot create the PC's signature.
  altered.confirmationCode=pairingConfirmationCode(altered);
  await assert.rejects(issueOfflineGrantAndBundle({pairRequest:altered,confirmationCode:altered.confirmationCode,accessToken:'test',organizationId:ids.organizationId,cabinetId:'school-teacher',
   entries:{'smartmaktab.profile.v1':'must-not-export'},grantPublicKey:keyPair().publicKey,config:{url:'https://example.supabase.co',publishableKey:'public'},fetchImpl:async()=>{calls++;return {ok:false,status:500,json:async()=>({})};}}));
 }
 const badCode={...pair.request,confirmationCode:'00000000'};
 await assert.rejects(issueOfflineGrantAndBundle({pairRequest:badCode,confirmationCode:badCode.confirmationCode,accessToken:'test',organizationId:ids.organizationId,cabinetId:'school-teacher',
  entries:{},grantPublicKey:keyPair().publicKey,config:{url:'https://example.supabase.co',publishableKey:'public'},fetchImpl:async()=>{calls++;}}));
 assert.equal(calls,0,'tampering must be rejected before requesting or producing any grant/data bundle');
});

test('client cannot export cabinet records under a different local account profile and never contains a service-role credential',async()=>{
 const pair=createPairingRequest(),signer=keyPair(),now=Date.now(),payload={format:'smartmaktab-offline-grant-v1',grantId:'70000000-0000-4000-8000-000000000002',
  requestId:pair.request.requestId,challengeNonce:pair.request.challengeNonce,...ids,cabinetId:'school-teacher',primaryPosition:'school-teacher',deviceId:pair.request.deviceId,
  devicePublicKey:pair.request.devicePublicKey,dataEncryptionPublicKey:pair.request.dataEncryptionPublicKey,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+5*60_000).toISOString(),subscriptionStatus:'active'};
 let calls=0;
 const entries={'smartmaktab.profile.v1':JSON.stringify({userId:'30000000-0000-4000-8000-000000000001',organizationId:ids.organizationId}),
  [`smartmaktab.demo.teacher.v1.${ids.organizationId}`]:JSON.stringify({privateData:'belongs-to-someone-else'})};
 const before={...entries};
 await assert.rejects(issueOfflineGrantAndBundle({pairRequest:pair.request,confirmationCode:pair.request.confirmationCode,accessToken:'test',organizationId:ids.organizationId,cabinetId:'school-teacher',
  entries,
  grantPublicKey:signer.publicKey,config:{url:'https://example.supabase.co',publishableKey:'public'},fetchImpl:async()=>{calls++;return {ok:true,status:200,json:async()=>({grant:signGrant(payload,signer.privateKey)})};}}),/Профили корбар ва мактаб мувофиқат намекунад/);
 assert.deepEqual(entries,before,'refusing an export must not delete, rewrite, or otherwise mutate source records');
 assert.equal(calls,1); // server grants are idempotently recoverable, but no mismatched data file is produced
 const clientSource=await readFile(new URL('../shared/offline-pairing.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(clientSource,/SUPABASE_SERVICE_ROLE_KEY|service_role/);
});

test('pairing stops before contacting Supabase when the PC code is not manually confirmed',async()=>{
 const pair=createPairingRequest(),signer=keyPair();let called=false;
 await assert.rejects(issueOfflineGrantAndBundle({pairRequest:pair.request,confirmationCode:'00000000',accessToken:'test',organizationId:ids.organizationId,cabinetId:'school-teacher',
  entries:{},grantPublicKey:signer.publicKey,config:{url:'https://example.supabase.co',publishableKey:'public'},fetchImpl:async()=>{called=true;}}),/Рамзи тасдиқ/);
 assert.equal(called,false);
});
