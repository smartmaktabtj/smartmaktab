import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFLINE_OWNERSHIP_KEY,
  clearOfflineOwnershipStamp,
  offlineOwnerMatches,
  parseOfflineOwnershipIndex,
  updateOfflineOwnershipIndex,
} from '../shared/offline-data-ownership.mjs';

const userA='10000000-0000-4000-8000-000000000001';
const userB='30000000-0000-4000-8000-000000000001';
const organizationId='20000000-0000-4000-8000-000000000001';
const scopeA={userId:userA,organizationId,cabinetId:'school-teacher'};
const scopeB={userId:userB,organizationId,cabinetId:'school-teacher'};
const dataKey=`smartmaktab.demo.teacher.v1.${organizationId}`;

test('same school and same cabinet do not imply the same owner; account switching cannot adopt another user’s record',async()=>{
 const valueA=JSON.stringify({classes:['5A'],owner:'A'});
 let indexA=await updateOfflineOwnershipIndex({raw:null,key:dataKey,previousValue:null,nextValue:valueA,scope:scopeA});
 assert.ok(await offlineOwnerMatches({raw:indexA,key:dataKey,value:valueA,scope:scopeA}));
 assert.equal(await offlineOwnerMatches({raw:indexA,key:dataKey,value:valueA,scope:scopeB}),false);
 const attemptedBWrite=await updateOfflineOwnershipIndex({raw:indexA,key:dataKey,previousValue:valueA,nextValue:JSON.stringify({classes:['7B'],owner:'B'}),scope:scopeB});
 assert.equal(attemptedBWrite,indexA,'a second account cannot silently claim a populated legacy/foreign key');
 assert.equal(await offlineOwnerMatches({raw:attemptedBWrite,key:dataKey,value:valueA,scope:scopeB}),false);

 const valueB=JSON.stringify({classes:['7B'],owner:'B'});
 const indexB=await updateOfflineOwnershipIndex({raw:null,key:dataKey,previousValue:null,nextValue:valueB,scope:scopeB});
 assert.ok(await offlineOwnerMatches({raw:indexB,key:dataKey,value:valueB,scope:scopeB}));
 assert.equal(await offlineOwnerMatches({raw:indexB,key:dataKey,value:valueB,scope:scopeA}),false);
});

test('old data and tampered or stale provenance fail closed without rewriting the stored record',async()=>{
 const oldValue=JSON.stringify({records:['keep-me']});
 assert.equal(await offlineOwnerMatches({raw:null,key:dataKey,value:oldValue,scope:scopeA}),false);
 assert.equal(await updateOfflineOwnershipIndex({raw:null,key:dataKey,previousValue:oldValue,nextValue:'changed',scope:scopeA}),null,
   'existing unowned data is not auto-adopted');
 const malformed='{"version":1,"records":{"broken":true}}';
 assert.equal(parseOfflineOwnershipIndex(malformed),null);
 assert.equal(await updateOfflineOwnershipIndex({raw:malformed,key:dataKey,previousValue:null,nextValue:'new',scope:scopeA}),malformed,
   'corrupt provenance is preserved and never rebuilt');
 const valid=await updateOfflineOwnershipIndex({raw:null,key:dataKey,previousValue:null,nextValue:'first',scope:scopeA});
 assert.equal(await updateOfflineOwnershipIndex({raw:valid,key:dataKey,previousValue:'stale-value',nextValue:'replacement',scope:scopeA}),valid,
   'a stale index/value pair cannot authorize an overwrite');
 assert.equal(await updateOfflineOwnershipIndex({raw:valid,key:OFFLINE_OWNERSHIP_KEY,previousValue:null,nextValue:'forged',scope:scopeA}),valid);
});

test('deleting an owned record clears only its own stamp and never clears another account’s or a stale value',async()=>{
 const value=JSON.stringify({classes:['5A']});
 const otherKey=`smartmaktab.demo.library.v1.${organizationId}`,otherValue=JSON.stringify({zone:'reading'});
 let raw=await updateOfflineOwnershipIndex({raw:null,key:dataKey,previousValue:null,nextValue:value,scope:scopeA});
 raw=await updateOfflineOwnershipIndex({raw,key:otherKey,previousValue:null,nextValue:otherValue,scope:scopeA});
 assert.equal(await clearOfflineOwnershipStamp({raw,key:dataKey,previousValue:value,scope:scopeB}),raw,'a different account cannot clear the stamp');
 assert.equal(await clearOfflineOwnershipStamp({raw,key:dataKey,previousValue:'stale',scope:scopeA}),raw,'a stale value cannot clear the stamp');
 const cleared=await clearOfflineOwnershipStamp({raw,key:dataKey,previousValue:value,scope:scopeA});
 assert.equal(await offlineOwnerMatches({raw:cleared,key:dataKey,value,scope:scopeA}),false);
 assert.ok(await offlineOwnerMatches({raw:cleared,key:otherKey,value:otherValue,scope:scopeA}),'other records keep their stamps');
 assert.ok(await updateOfflineOwnershipIndex({raw:cleared,key:dataKey,previousValue:null,nextValue:value,scope:scopeA}),
   'the owner may recreate a deleted record from an empty state');
});

test('a cabinet record for another school is never stamped or exported for this account',async()=>{
 const otherOrganization='40000000-0000-4000-8000-000000000001';
 const otherKey=`smartmaktab.demo.teacher.v1.${otherOrganization}`;
 const value=JSON.stringify({classes:['9B']});
 assert.equal(await updateOfflineOwnershipIndex({raw:null,key:otherKey,previousValue:null,nextValue:value,scope:scopeA}),
   null,'the helper itself will stamp any in-family key, so callers must pass the matching school');
 const sameSchoolKey=`smartmaktab.demo.teacher.v1.${organizationId}`;
 const raw=await updateOfflineOwnershipIndex({raw:null,key:sameSchoolKey,previousValue:null,nextValue:value,scope:scopeA});
 assert.equal(await offlineOwnerMatches({raw,key:otherKey,value,scope:scopeA}),false,'a stamp for one key never covers another key');
});
