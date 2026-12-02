const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256=/^[a-f0-9]{64}$/;
export const OFFLINE_OWNERSHIP_KEY='smartmaktab.offline.ownership.v1';

// Keys carry the school only sometimes (role-setup keys keep it in their value),
// so a key that names a school must name this account's school.
function keyBelongsToSchool(key,scope){
 const named=/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i.exec(key);
 return !named||named[0].toLowerCase()===String(scope.organizationId).toLowerCase();
}
export function validOfflineOwnerScope(scope){
 return Boolean(scope&&UUID.test(scope.userId||'')&&UUID.test(scope.organizationId||'')&&/^(school|office|raesat)-[a-z0-9-]{2,80}$/.test(scope.cabinetId||''));
}
export function parseOfflineOwnershipIndex(raw){
 if(typeof raw!=='string'||raw.length>4*1024*1024)return null;
 let value;try{value=JSON.parse(raw);}catch{return null;}
 if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1||!value.records||typeof value.records!=='object'||Array.isArray(value.records)||Object.keys(value.records).length>20000)return null;
 const records=Object.create(null);
 for(const [key,stamp] of Object.entries(value.records)){
  if(typeof key!=='string'||key.length>256||!stamp||typeof stamp!=='object'||Array.isArray(stamp)||Object.keys(stamp).sort().join(',')!=='cabinetId,organizationId,userId,valueSha256'||
    !validOfflineOwnerScope(stamp)||!SHA256.test(stamp.valueSha256||''))return null;
  records[key]=Object.freeze({userId:stamp.userId,organizationId:stamp.organizationId,cabinetId:stamp.cabinetId,valueSha256:stamp.valueSha256});
 }
 return {version:1,records};
}
async function sha256Hex(value){
 const bytes=new TextEncoder().encode(value),digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 return [...digest].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}
export async function updateOfflineOwnershipIndex({raw,key,previousValue,nextValue,scope}){
 if(typeof key!=='string'||key===OFFLINE_OWNERSHIP_KEY||(!key.startsWith('smartmaktab.demo.')&&!key.startsWith('smartmaktab.rw.v1.'))||typeof nextValue!=='string'||!validOfflineOwnerScope(scope)||!keyBelongsToSchool(key,scope))return raw;
 const parsed=raw===null||raw===undefined?{version:1,records:Object.create(null)}:parseOfflineOwnershipIndex(raw);
 if(!parsed)return raw; // Corrupt provenance fails closed; never rebuild or claim records.
 const prior=parsed.records[key];
 if(prior){
  if(prior.userId!==scope.userId||prior.organizationId!==scope.organizationId||prior.cabinetId!==scope.cabinetId)return raw;
  if(typeof previousValue!=='string'||await sha256Hex(previousValue)!==prior.valueSha256)return raw;
 }else if(previousValue!==null&&previousValue!==undefined){
  return raw; // Legacy existing data has no owner evidence and is never silently adopted.
 }
 const records={...parsed.records,[key]:{...scope,valueSha256:await sha256Hex(nextValue)}};
 return JSON.stringify({version:1,records});
}
// A record the owner deletes drops its stamp, so a later legitimate re-creation
// starts from a known-empty state instead of inheriting a stale hash.
export async function clearOfflineOwnershipStamp({raw,key,previousValue,scope}){
 if(typeof key!=='string'||typeof previousValue!=='string'||!validOfflineOwnerScope(scope))return raw;
 const parsed=parseOfflineOwnershipIndex(raw),prior=parsed?.records?.[key];
 if(!prior)return raw;
 if(prior.userId!==scope.userId||prior.organizationId!==scope.organizationId||prior.cabinetId!==scope.cabinetId)return raw;
 if(await sha256Hex(previousValue)!==prior.valueSha256)return raw;
 const records={...parsed.records};delete records[key];
 return JSON.stringify({version:1,records});
}
export async function offlineOwnerMatches({raw,key,value,scope}){
 if(typeof key!=='string'||typeof value!=='string'||!validOfflineOwnerScope(scope))return false;
 const parsed=parseOfflineOwnershipIndex(raw),stamp=parsed?.records[key];
 if(!stamp||stamp.userId!==scope.userId||stamp.organizationId!==scope.organizationId||stamp.cabinetId!==scope.cabinetId)return false;
 return await sha256Hex(value)===stamp.valueSha256;
}
