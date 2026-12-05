export class OfflineGrantPolicyError extends Error {
  constructor(code){super(code);this.name='OfflineGrantPolicyError';this.code=code;}
}
function deny(code){throw new OfflineGrantPolicyError(code);}
export function assertOfflineMemberScope({userId,context,organizationId,cabinetId}){
 if(!userId||!context||context.user_id!==userId||context.is_super_admin===true||context.is_admin_manager===true)deny('school_account_required');
 const membership=Array.isArray(context.memberships)?context.memberships.find(m=>m?.organization_id===organizationId):null;
 if(!membership||!['school','education_authority'].includes(membership.kind)||membership.account_active!==true||membership.verification_status!=='verified')deny('verified_school_membership_required');
 const positions=[membership.primary_position,...(Array.isArray(membership.extra_positions)?membership.extra_positions:[])].filter(x=>typeof x==='string');
 if(!membership.primary_position||!positions.includes(cabinetId))deny('position_not_allowed');
 return membership;
}
export function assertPersonalOfflineSubscription(license,organizationId,now=Date.now()){
 if(!license||license.strict_personal!==true||license.configured!==true||license.organization_id!==organizationId||license.access_allowed!==true||license.test_locked===true||!['active','trial'].includes(license.effective_status)||typeof license.expires_at!=='string')deny('personal_subscription_required');
 const expiresAtMs=Date.parse(license.expires_at);
 if(!Number.isFinite(expiresAtMs)||now>=expiresAtMs)deny('personal_subscription_expired');
 return {expiresAtMs,subscriptionStatus:license.effective_status};
}
export function assertOfflineDeviceClaim(claim){
 if(!claim||claim.allowed!==true||(claim.verification_status&&claim.verification_status!=='verified'))deny(claim?.reason||'device_claim_denied');
 return claim;
}
export function resolveOfflineReplayGrant(result,error){
 if(error||!result||typeof result!=='object'||Array.isArray(result)||typeof result.consumed!=='boolean')deny('request_replay_guard_unavailable');
 if(result.grant===null)return null;
 if(!result.grant||typeof result.grant!=='object'||Array.isArray(result.grant))deny('request_replay_guard_unavailable');
 return result.grant;
}
