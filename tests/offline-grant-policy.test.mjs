import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { assertOfflineDeviceClaim, assertOfflineMemberScope, assertPersonalOfflineSubscription, resolveOfflineReplayGrant } from '../shared/offline-grant-policy.mjs';

const userId='10000000-0000-4000-8000-000000000001', organizationId='20000000-0000-4000-8000-000000000001';
const membership={organization_id:organizationId,kind:'school',account_active:true,verification_status:'verified',primary_position:'school-teacher',extra_positions:['school-director']};
const context={user_id:userId,is_super_admin:false,is_admin_manager:false,memberships:[membership]};

test('grant policy binds an authenticated verified school member to an allowed job and exact personal expiry',()=>{
 assert.equal(assertOfflineMemberScope({userId,context,organizationId,cabinetId:'school-teacher'}),membership);
 assert.equal(assertOfflineMemberScope({userId,context,organizationId,cabinetId:'school-director'}),membership);
 assert.throws(()=>assertOfflineMemberScope({userId:'30000000-0000-4000-8000-000000000001',context,organizationId,cabinetId:'school-teacher'}),/school_account_required/);
 assert.throws(()=>assertOfflineMemberScope({userId,context:{...context,is_super_admin:true},organizationId,cabinetId:'school-teacher'}),/school_account_required/);
 assert.throws(()=>assertOfflineMemberScope({userId,context,organizationId,cabinetId:'school-library-head'}),/position_not_allowed/);
 const license={strict_personal:true,configured:true,organization_id:organizationId,access_allowed:true,test_locked:false,effective_status:'active',expires_at:'2026-12-01T12:00:00.123Z'};
 assert.equal(assertPersonalOfflineSubscription(license,organizationId,Date.parse('2026-12-01T12:00:00.122Z')).expiresAtMs,Date.parse(license.expires_at));
 assert.throws(()=>assertPersonalOfflineSubscription(license,organizationId,Date.parse(license.expires_at)),/personal_subscription_expired/);
 assert.throws(()=>assertPersonalOfflineSubscription({...license,strict_personal:false},organizationId),/personal_subscription_required/);
 assert.throws(()=>assertPersonalOfflineSubscription({...license,organization_id:'30000000-0000-4000-8000-000000000001'},organizationId),/personal_subscription_required/);
 assert.equal(assertOfflineDeviceClaim({allowed:true,verification_status:'verified'}).allowed,true);
 assert.throws(()=>assertOfflineDeviceClaim({allowed:false,reason:'device_quota_exceeded'}),/device_quota_exceeded/);
 const original={format:'smartmaktab-offline-grant-v1',payload:'signed-once'};
 assert.equal(resolveOfflineReplayGrant({consumed:true,grant:original},null),original);
 assert.equal(resolveOfflineReplayGrant({consumed:false,grant:original},null),original,'lost-response retry recovers the exact original grant');
 assert.equal(resolveOfflineReplayGrant({consumed:false,grant:null},null),null,'mismatched replay does not disclose a grant');
 assert.throws(()=>resolveOfflineReplayGrant(null,new Error('RPC unavailable')),/request_replay_guard_unavailable/);
 assert.throws(()=>resolveOfflineReplayGrant({consumed:false,grant:'bad'},null),/request_replay_guard_unavailable/);
});

test('authority cabinet access requires an active verified membership and a held position',()=>{
 const authority={...membership,kind:'education_authority',primary_position:'office-head',extra_positions:['raesat-clerk']};
 const ctx={...context,memberships:[authority]};
 assert.equal(assertOfflineMemberScope({userId,context:ctx,organizationId,cabinetId:'office-head'}),authority);
 assert.equal(assertOfflineMemberScope({userId,context:ctx,organizationId,cabinetId:'raesat-clerk'}),authority);
 assert.throws(()=>assertOfflineMemberScope({userId,context:ctx,organizationId,cabinetId:'office-clerk'}),/position_not_allowed/);
 for (const changed of [{account_active:false},{verification_status:'pending'},{kind:'other'}]) {
  assert.throws(()=>assertOfflineMemberScope({userId,context:{...ctx,memberships:[{...authority,...changed}]},organizationId,cabinetId:'office-head'}),/verified_school_membership_required/);
 }
 assert.throws(()=>assertOfflineMemberScope({userId,context:ctx,organizationId:'30000000-0000-4000-8000-000000000001',cabinetId:'office-head'}),/verified_school_membership_required/);
});

test('server pairing replay RPC is service-role-only, atomic, expiry-bounded, and idempotent after a lost response',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create schema auth; create schema smartmaktab_private; create role anon; create role authenticated; create role service_role; create function auth.role() returns text language sql stable as $$ select current_setting('request.jwt.claim.role', true) $$;`);
  const migration=await readFile(new URL('../supabase/migrations/20261201120000_offline_pair_request_replay_guard.sql',import.meta.url),'utf8');
  await db.exec(migration);
  const grants=await db.query(`select has_table_privilege('anon','smartmaktab_private.offline_pair_request_uses','select') as anon_can_read,
    has_table_privilege('authenticated','smartmaktab_private.offline_pair_request_uses','select') as auth_can_read,
    has_table_privilege('service_role','smartmaktab_private.offline_pair_request_uses','select') as service_can_read,
    has_function_privilege('anon','public.consume_offline_pair_request(uuid,text,uuid,uuid,timestamp with time zone,jsonb)','execute') as anon_can_call,
    has_function_privilege('authenticated','public.consume_offline_pair_request(uuid,text,uuid,uuid,timestamp with time zone,jsonb)','execute') as auth_can_call,
    has_function_privilege('service_role','public.consume_offline_pair_request(uuid,text,uuid,uuid,timestamp with time zone,jsonb)','execute') as service_can_call`);
  assert.deepEqual(grants.rows[0],{anon_can_read:false,auth_can_read:false,service_can_read:false,anon_can_call:false,auth_can_call:false,service_can_call:true});
  const dbNow=Date.parse((await db.query('select now() as now')).rows[0].now);
  const requestId='10000000-0000-4000-8000-000000000002',deviceId='a'.repeat(64),expiresAt=new Date(dbNow+600000).toISOString();
  const envelope={format:'smartmaktab-offline-grant-v1',keyId:'b'.repeat(64),payload:'signed-original',signature:'original-signature'};
  const sql='select public.consume_offline_pair_request($1,$2,$3,$4,$5,$6) as result';
  const args=[requestId,deviceId,userId,organizationId,expiresAt,envelope];
  await db.query("select set_config('request.jwt.claim.role','anon',false)");
  await assert.rejects(db.query(sql,args),/service role required/);
  await db.query("select set_config('request.jwt.claim.role','authenticated',false)");
  await assert.rejects(db.query(sql,args),/service role required/);
  await db.query("select set_config('request.jwt.claim.role','service_role',false)");

  const [concurrentA,concurrentB]=await Promise.all([db.query(sql,args),db.query(sql,args)]);
  const outcomes=[concurrentA.rows[0].result,concurrentB.rows[0].result];
  assert.equal(outcomes.filter(x=>x.consumed===true).length,1,'only one identical request can win the atomic insert');
  assert.equal(outcomes.filter(x=>x.consumed===false).length,1,'concurrent retry sees the already consumed request');
  assert.deepEqual(outcomes[0].grant,envelope);
  assert.deepEqual(outcomes[1].grant,envelope,'both responses contain the same signed grant after an ambiguous response');

  const mismatched=await db.query(sql,[requestId,deviceId,'30000000-0000-4000-8000-000000000001',organizationId,expiresAt,{format:'attacker'}]);
  assert.deepEqual(mismatched.rows[0].result,{consumed:false,grant:null},'other accounts cannot recover the original grant');
  await assert.rejects(db.query(sql,[...args.slice(0,4),new Date(dbNow-60000).toISOString(),envelope]),/invalid offline pairing request claim/);
 }finally{await db.close();}
});
