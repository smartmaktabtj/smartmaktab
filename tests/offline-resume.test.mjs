import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cacheVerifiedLicense } from '../shared/license-guard.mjs';
import { mayResumeOffline } from '../startup/offline-resume.mjs';

const store = () => {
 const values = new Map();
 return { getItem: key => values.get(key) ?? null, setItem: (key,value) => values.set(key,String(value)) };
};
test('offline resume uses only the same user, organisation and permitted personal subscription until exact expiry', () => {
 const storage=store(), now=Date.parse('2026-06-01T00:00:00Z'), expiry=now+60_000;
 const input={orgId:'school-1',userId:'user-1',cabinetId:'school-teacher',storage,now};
 cacheVerifiedLicense('school-1',{owner_user_id:'user-1',configured:true,strict_personal:true,status:'active',expires_at:new Date(expiry).toISOString(),primary_position:'school-teacher',extra_positions:[]},storage,now);
 assert.equal(mayResumeOffline(input),true);
 assert.equal(mayResumeOffline({...input,userId:'user-2'}),false);
 assert.equal(mayResumeOffline({...input,orgId:'school-2'}),false);
 assert.equal(mayResumeOffline({...input,cabinetId:'school-director'}),false);
 assert.equal(mayResumeOffline({...input,now:expiry}),false);
});
test('offline resume fails closed for test locks, disabled devices, nonpersonal grants and clock rollback', () => {
 const now=Date.parse('2026-06-01T12:00:00Z');
 const base={owner_user_id:'u',configured:true,strict_personal:true,status:'active',expires_at:new Date(now+60000).toISOString(),primary_position:'school-teacher'};
 const check=(overrides, time=now) => {const storage=store();cacheVerifiedLicense('o',{...base,...overrides},storage,now);return mayResumeOffline({orgId:'o',userId:'u',cabinetId:'school-teacher',storage,now:time});};
 assert.equal(check({test_locked:true}),false);
 assert.equal(check({deviceBlocked:true}),false);
 assert.equal(check({accountDisabled:true}),false);
 assert.equal(check({strict_personal:false}),false);
 assert.equal(check({is_super_admin:true,primary_position:'school-director'}),false);
 assert.equal(check({},now-7200000),false);
});
