import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createPairingRequest } from '../native/windows/offline-authorization.cjs';
import { collectScopedItems, makeDataBundle, encryptDataBundle, decryptDataBundle, planMerge, resolveConflicts } from '../native/windows/offline-data-transfer.cjs';
const ids={userId:'10000000-0000-4000-8000-000000000001',organizationId:'20000000-0000-4000-8000-000000000001'};
const matchingProfile=()=>JSON.stringify({userId:ids.userId,organizationId:ids.organizationId,fullName:'Teacher'});

test('USB data bundle is encrypted to this PC and excludes cloud credentials and other schools/roles',()=>{
  const now=Date.parse('2026-12-01T12:00:00Z'), pair=createPairingRequest({now});
  const scope={...ids,cabinetId:'school-teacher',deviceId:pair.request.deviceId,grantId:'30000000-0000-4000-8000-000000000001'};
  const source={
    'smartmaktab.profile.v1':JSON.stringify({userId:ids.userId,organizationId:ids.organizationId,fullName:'Teacher',isSuperAdmin:true,canManageUsers:true,access_token:'should-not-transfer'}),
    [`smartmaktab.demo.teacher.v1.${ids.organizationId}`]:JSON.stringify({classes:['5A']}),
    [`smartmaktab.demo.teacher.v1.${ids.organizationId}.sensitive`]:JSON.stringify({nested:{refresh_token:'should-not-transfer'}}),
    'smartmaktab.profile.v1.wrong-scope':JSON.stringify({userId:'30000000-0000-4000-8000-000000000001',organizationId:ids.organizationId,fullName:'Wrong user'}),
    [`smartmaktab.demo.director.v1.${ids.organizationId}`]:JSON.stringify({private:true}),
    'smartmaktab.demo.role-setup.v3.school-teacher':JSON.stringify({school:ids.organizationId,fields:{class:'5A'}}),
    'smartmaktab.demo.saved-setup.v3.school-teacher':JSON.stringify({school:'30000000-0000-4000-8000-000000000001',fields:{class:'8B'}}),
    'smartmaktab.cloud.session.v1':JSON.stringify({access_token:'MUST NOT EXPORT'}),
    [`smartmaktab.license.v1.${ids.organizationId}`]:JSON.stringify({expires_at:'MUST NOT EXPORT'}),
    'smartmaktab.demo.teacher-workplaces.v1':JSON.stringify(['other school']),
    'smartmaktab.demo.workspace.v1':JSON.stringify({primary:'school-teacher'}),
    'smartmaktab.demo.role-name.v2.school-teacher':'Private school label',
  };
  const bundle=makeDataBundle(source,scope,new Date(now).toISOString());
  assert.deepEqual(bundle.items.map(x=>x.key),['smartmaktab.demo.role-setup.v3.school-teacher','smartmaktab.demo.teacher.v1.'+ids.organizationId,'smartmaktab.profile.v1']);
  const encrypted=encryptDataBundle(bundle,pair.request,{now});
  assert.doesNotMatch(JSON.stringify(encrypted),/MUST NOT EXPORT|\"fullName\":\"Teacher\"|\"classes\":\[\"5A\"\]/);
  const grant={...scope,requestId:pair.request.requestId,devicePublicKey:pair.request.devicePublicKey,dataEncryptionPublicKey:pair.request.dataEncryptionPublicKey,issuedAt:new Date(now).toISOString()};
  const restored=decryptDataBundle(encrypted,pair.request,grant,pair.dataEncryptionPrivateKey,{now});
  assert.deepEqual(restored.items,bundle.items);
  const restoredProfile=JSON.parse(restored.items.find(item=>item.key==='smartmaktab.profile.v1').value);
  assert.deepEqual(Object.keys(restoredProfile).sort(),['fullName','organizationId','userId']);
  assert.equal(restored.items.some(item=>item.key.endsWith('.sensitive')||item.key.includes('role-name')),false);
  assert.throws(()=>decryptDataBundle(encrypted,pair.request,{...grant,organizationId:'30000000-0000-4000-8000-000000000001'},pair.dataEncryptionPrivateKey,{now}),/another account/);
  const wrong=generateKeyPairSync('rsa',{modulusLength:3072,publicExponent:0x10001});
  assert.throws(()=>decryptDataBundle(encrypted,pair.request,grant,wrong.privateKey.export({type:'pkcs8',format:'pem'}),{now}));
});

test('required cabinet record families survive filtering while wrong-user profiles fail closed',()=>{
 const deviceId='a'.repeat(64),grantId='30000000-0000-4000-8000-000000000001';
 const cases=[
  ['school-teacher',[`smartmaktab.demo.teacher.v1.${ids.organizationId}`]],
  ['school-director',[`smartmaktab.demo.director.v1.${ids.organizationId}`,`smartmaktab.demo.director-plan.v1.${ids.organizationId}`,`smartmaktab.demo.director-personnel.v1.${ids.organizationId}`,`smartmaktab.demo.director-courses.v1.${ids.organizationId}`]],
  ['school-library-head',[`smartmaktab.demo.library.v1.${ids.organizationId}`,`smartmaktab.demo.library-plan.v1.${ids.organizationId}`,`smartmaktab.demo.paper-loans.v1.${ids.organizationId}`]],
  ['school-academic-deputy',[`smartmaktab.demo.ops-draft.v1.${ids.organizationId}.school-academic-deputy.plan`,`smartmaktab.demo.form-draft.v1.${ids.organizationId}.school-academic-deputy.form`]],
 ];
 for(const [cabinetId,keys] of cases){
  const scope={...ids,cabinetId,deviceId,grantId};
  const data={'smartmaktab.profile.v1':matchingProfile()};
  for(const key of keys)data[key]=JSON.stringify({valid:true});
  data[`smartmaktab.demo.teacher.v1.${ids.organizationId}`]=JSON.stringify({wrongRole:true});
  const exported=collectScopedItems(data,scope).map(item=>item.key);
  for(const key of keys)assert.ok(exported.includes(key),`${cabinetId} required data key ${key} retained`);
  if(cabinetId!=='school-teacher')assert.equal(exported.includes(`smartmaktab.demo.teacher.v1.${ids.organizationId}`),false,'different cabinet data excluded');
 }
 const wrongProfile=JSON.stringify({userId:'30000000-0000-4000-8000-000000000001',organizationId:ids.organizationId,fullName:'Other account'});
 assert.throws(()=>makeDataBundle({'smartmaktab.profile.v1':wrongProfile,[`smartmaktab.demo.teacher.v1.${ids.organizationId}`]:JSON.stringify({privateData:true})},
  {...ids,cabinetId:'school-teacher',deviceId,grantId}),/matching user and school profile/);
 const wrongSchool=JSON.stringify({userId:ids.userId,organizationId:'30000000-0000-4000-8000-000000000001',fullName:'Other school'});
 assert.throws(()=>makeDataBundle({'smartmaktab.profile.v1':wrongSchool,[`smartmaktab.demo.teacher.v1.${ids.organizationId}`]:JSON.stringify({privateData:true})},
  {...ids,cabinetId:'school-teacher',deviceId,grantId}),/matching user and school profile/);
});

test('merge records both conflicting values and requires an explicit per-item choice',()=>{
 const now=Date.parse('2026-12-01T12:00:00Z'),pair=createPairingRequest({now});
 const scope={...ids,cabinetId:'school-teacher',deviceId:pair.request.deviceId,grantId:'30000000-0000-4000-8000-000000000001'};
 const bundle=makeDataBundle({'smartmaktab.profile.v1':matchingProfile(),[`smartmaktab.demo.teacher.v1.${ids.organizationId}`]:JSON.stringify({onPhone:true})},scope,new Date(now).toISOString());
 const key=`smartmaktab.demo.teacher.v1.${ids.organizationId}`;
 const plan=planMerge(new Map([[key,JSON.stringify({onPC:true})]]),bundle);
 assert.equal(plan.updates.length,1,'profile can merge without replacing unrelated local data');
 assert.equal(plan.conflicts.length,1);
 assert.throws(()=>resolveConflicts(plan,{}),/Choose which version/);
 const resolved=resolveConflicts(plan,{[key]:'incoming'});
 assert.equal(resolved.updates.find(item=>item.key===key).value,JSON.stringify({onPhone:true}));
 assert.equal(resolved.conflictArchive[0].local,JSON.stringify({onPC:true}));
 assert.equal(resolved.conflictArchive[0].incoming,JSON.stringify({onPhone:true}));
});

test('merge decides by content, not by which file is newer, and keeps both bytes in the archive',()=>{
 const older=Date.parse('2026-12-01T12:00:00Z'),newer=older+3600_000,pair=createPairingRequest({now:newer});
 const key=`smartmaktab.demo.teacher.v1.${ids.organizationId}`;
 const scope={...ids,cabinetId:'school-teacher',deviceId:pair.request.deviceId,grantId:'30000000-0000-4000-8000-000000000002'};
 // The bundle is the newer file, but it carries the same bytes as the PC: no conflict.
 const same=makeDataBundle({'smartmaktab.profile.v1':matchingProfile(),[key]:JSON.stringify({classes:['5Б']})},scope,new Date(newer).toISOString());
 const exported=same.items.some(item=>item.key===key);
 assert.equal(exported,true,'the cabinet record of this scope is exported');
 const samePlan=planMerge(new Map([['smartmaktab.profile.v1',matchingProfile()],[key,JSON.stringify({classes:['5Б']})]]),same);
 assert.equal(samePlan.conflicts.length,0,'identical content is not a conflict even when the file is newer');
 assert.equal(samePlan.updates.length,0);
 // Two different bodies are a conflict even when the bundle is *older* than the PC record.
 const olderBundle=makeDataBundle({'smartmaktab.profile.v1':matchingProfile(),[key]:JSON.stringify({classes:['7А']})},scope,new Date(older).toISOString());
 const conflictPlan=planMerge(new Map([['smartmaktab.profile.v1',matchingProfile()],[key,JSON.stringify({classes:['9В']})]]),olderBundle);
 assert.equal(conflictPlan.conflicts.length,1,'a content difference is a conflict regardless of time');
 const archive=resolveConflicts(conflictPlan,{[key]:'local'}).conflictArchive[0];
 assert.notEqual(archive.localSha256,archive.incomingSha256,'both versions are kept by hash for a person to settle');
 assert.equal(archive.selectedSha256,archive.localSha256);
 assert.equal(archive.incoming,JSON.stringify({classes:['7А']}));
});

test('only new scope-stamped data can be transferred: old unproven records, other accounts and tokens never enter the file',()=>{
 const now=Date.parse('2026-12-01T12:00:00Z'),pair=createPairingRequest({now});
 const scope={...ids,cabinetId:'school-teacher',deviceId:pair.request.deviceId,grantId:'30000000-0000-4000-8000-000000000003'};
 const teacherKey=`smartmaktab.demo.teacher.v1.${ids.organizationId}`;
 // A device that also holds: a record of another account, an old record with no owner at
 // all, the cloud session, and the scope-bound copies the new build writes.
 const source={
  'smartmaktab.profile.v1':matchingProfile(),
  [teacherKey]:JSON.stringify({classes:['5Б']}),
  'smartmaktab.demo.director.v1.20000000-0000-4000-8000-000000000001':JSON.stringify({plan:'not mine'}),
  'smartmaktab.cloud.session.v1':JSON.stringify({access_token:'jwt',refresh_token:'r'}),
  'smartmaktab.offline.foreign.v1':JSON.stringify({version:1,items:[{key:teacherKey,value:JSON.stringify({classes:['1А']}),stamp:{userId:'10000000-0000-4000-8000-000000000009',organizationId:ids.organizationId,cabinetId:'school-teacher'}}]}),
  'smartmaktab.offline.ownership.v1':JSON.stringify({version:1,records:{[teacherKey]:{userId:ids.userId,organizationId:ids.organizationId,cabinetId:'school-teacher'}}}),
  'smartmaktab.offline.profile-accounts.v1':JSON.stringify({version:1,first:ids.userId,accounts:[{userId:ids.userId}]}),
 };
 const bundle=makeDataBundle(source,scope,new Date(now).toISOString());
 const keys=bundle.items.map(item=>item.key);
 assert.deepEqual(keys,['smartmaktab.profile.v1',teacherKey].sort(),'only the profile and this cabinet record of this scope are in the file');
 // Nothing about the other account, the parked copy of somebody else, or credentials.
 const text=JSON.stringify(bundle);
 assert.ok(!text.includes('not mine'),'another cabinet record is absent');
 assert.ok(!text.includes('access_token')&&!text.includes('refresh_token'),'cloud tokens are absent');
 assert.ok(!/jwt|Bearer/.test(text));
 assert.ok(!keys.some(key=>key.includes('offline.')),'internal bookkeeping is absent');
 // An unknown key with an old shape is refused, not silently exported.
 assert.equal(collectScopedItems({'smartmaktab.profile.v1':matchingProfile(),'smartmaktab.demo.teacher.v0.unknown':JSON.stringify({classes:['3А']})},scope)
  .some(item=>item.key.includes('v0')),false);
 // And the merge keeps both versions when the same key differs.
 const plan=planMerge(new Map([['smartmaktab.profile.v1',matchingProfile()],[teacherKey,JSON.stringify({classes:['9В']})]]),bundle);
 assert.equal(plan.conflicts.length,1);
 assert.notEqual(plan.conflicts[0].localSha256,plan.conflicts[0].incomingSha256);
});
