import { validateOfflinePairRequest } from './offline-pair-request.mjs';
import { offlineOwnerMatches, OFFLINE_OWNERSHIP_KEY } from './offline-data-ownership.mjs';
const GRANT_FORMAT='smartmaktab-offline-grant-v1';
const DATA_FORMAT='smartmaktab-offline-data-v1';
const DOMAIN=new TextEncoder().encode('SmartMaktab offline authorization v1\0');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DIGEST=/^[a-f0-9]{64}$/;
const MAX_DATA_BYTES=64*1024*1024;
const MAX_ITEM_BYTES=10*1024*1024;
const MAX_ITEMS=5000;
const BLOCKED=/(?:session|token|password|secret|credential|license|active-cabinet|device\.id|cloud\.)/i;
const ROLE_FAMILIES={
 'school-teacher':['teacher.v1.'],
 'school-director':['director.v1.','director-plan.v1.','director-personnel.v1.','director-courses.v1.'],
 'school-library-head':['library.v1.','library-plan.v1.','paper-loans.v1.'],
};
const ROLE_DRAFTS={
 'school-academic-deputy':['ops-draft.v1.','form-draft.v1.'],
 'school-upbringing-deputy':['ops-draft.v1.','form-draft.v1.'],
 'school-records-clerk':['ops-draft.v1.','form-draft.v1.'],
};
const encoder=new TextEncoder();
function fromBase64(text){if(typeof text!=='string'||text.length>4096||!/^[A-Za-z0-9+/]+={0,2}$/.test(text))throw Error('Формати файл нодуруст аст.');const raw=atob(text);return Uint8Array.from(raw,c=>c.charCodeAt(0));}
function toBase64(bytes){let binary='';for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(binary);}
function fromBase64Url(text){if(typeof text!=='string'||!/^[A-Za-z0-9_-]+$/.test(text))throw Error('Имзои иҷозат нодуруст аст.');return fromBase64(text.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-text.length%4)%4));}
function hex(bytes){return [...bytes].map(x=>x.toString(16).padStart(2,'0')).join('');}
async function sha(bytes){return new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));}
function bytesEqual(a,b){return a.length===b.length&&a.every((v,i)=>v===b[i]);}
const SENSITIVE_FIELD=/(?:^|_|-)(?:session|access_?token|refresh_?token|provider_?token|id_?token|auth_?token|bearer_?token|csrf_?token|password|passwd|secret|credential|license|authorization|auth_header|service[_.-]?role|private[_.-]?key|api[_.-]?key)(?:$|_|-)|^(?:accessToken|refreshToken|providerToken|idToken|authToken|bearerToken|csrfToken|serviceRole|serviceRoleKey|privateKey|apiKey|secretKey|sessionToken|passwordHash)$/i;
const TOKEN_LIKE=/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b|\bsb_(?:publishable|secret)_[A-Za-z0-9_-]{16,}\b/;
const PROFILE_FIELDS=new Set(['userId','organizationId','organizationName','fullName','full_name','primaryPosition','teacherTeaching','teacherClasses','teacherLanguage','teacherSubjects','customMethodName','person']);
function hasSensitiveContent(text){
 if(typeof text!=='string'||TOKEN_LIKE.test(text))return true;
 let value;try{value=JSON.parse(text);}catch{return false;}
 const visit=(node,depth=0)=>{if(depth>20)return true;if(typeof node==='string')return TOKEN_LIKE.test(node);if(Array.isArray(node))return node.length>10000||node.some(item=>visit(item,depth+1));if(!node||typeof node!=='object')return false;const keys=Object.keys(node);return keys.length>1000||keys.some(key=>SENSITIVE_FIELD.test(key)||visit(node[key],depth+1));};
 return visit(value);
}
function safeProfile(value,scope){
 if(typeof value!=='string'||encoder.encode(value).length>256*1024)return null;
 let profile;try{profile=JSON.parse(value);}catch{return null;}
 if(!profile||typeof profile!=='object'||Array.isArray(profile)||profile.userId!==scope.userId||profile.organizationId!==scope.organizationId)return null;
 const clean={};for(const [key,item] of Object.entries(profile)){if(!PROFILE_FIELDS.has(key)||hasSensitiveContent(JSON.stringify(item)))continue;if(typeof item==='string'||typeof item==='number'||typeof item==='boolean'||(item&&typeof item==='object'))clean[key]=item;}
 clean.userId=scope.userId;clean.organizationId=scope.organizationId;return JSON.stringify(clean);
}
function pemBytes(pem){return fromBase64(String(pem||'').replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g,''));}
function canonicalGrant(payload){
 const keys=['format','grantId','requestId','challengeNonce','userId','organizationId','membershipId','cabinetId','primaryPosition','deviceId','devicePublicKey','dataEncryptionPublicKey','issuedAt','expiresAt','subscriptionStatus'];
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).sort().join(',')!==[...keys].sort().join(','))throw Error('Grant has invalid fields.');
 return encoder.encode(JSON.stringify(Object.fromEntries(keys.map(k=>[k,payload[k]]))));
}

async function verifyGrant(envelope,publicPem,request,now=Date.now()){
 if(!envelope||typeof envelope!=='object'||Object.keys(envelope).sort().join(',')!=='format,keyId,payload,signature'||envelope.format!==GRANT_FORMAT)throw Error('Сервер grant-и дуруст надод.');
 const publicDer=pemBytes(publicPem);
 if(hex(await sha(publicDer))!==envelope.keyId)throw Error('Калиди имзои иҷозат бо калиди боэътимод мувофиқ нест.');
 const key=await crypto.subtle.importKey('spki',publicDer,{name:'Ed25519'},false,['verify']);
 const payloadBytes=fromBase64Url(envelope.payload),payload=JSON.parse(new TextDecoder().decode(payloadBytes));
 if(!bytesEqual(canonicalGrant(payload),payloadBytes))throw Error('Мундариҷаи grant нодуруст аст.');
 const signature=fromBase64(envelope.signature),signed=new Uint8Array(DOMAIN.length+32);signed.set(DOMAIN);signed.set(await sha(payloadBytes),DOMAIN.length);
 if(signature.length!==64||!await crypto.subtle.verify('Ed25519',key,signature,signed))throw Error('Имзои grant санҷида нашуд.');
 if(payload.format!==GRANT_FORMAT||payload.requestId!==request.requestId||payload.challengeNonce!==request.challengeNonce||payload.deviceId!==request.deviceId||payload.devicePublicKey!==request.devicePublicKey||payload.dataEncryptionPublicKey!==request.dataEncryptionPublicKey||!UUID.test(payload.grantId)||!UUID.test(payload.userId)||!UUID.test(payload.organizationId)||!UUID.test(payload.membershipId)||!['active','trial'].includes(payload.subscriptionStatus))throw Error('Grant ба ҳамин дархости компютер вобаста нест.');
 const issue=Date.parse(payload.issuedAt),expiry=Date.parse(payload.expiresAt);
 if(!Number.isFinite(issue)||!Number.isFinite(expiry)||now<issue-300000||now>=expiry||new Date(expiry).toISOString()!==payload.expiresAt)throw Error('Иҷозат гузаштааст ё вақти дастгоҳ нодуруст аст.');
 return payload;
}
function jsonScopeMatches(value,scope){
 if(typeof value!=='string')return false;
 try{const s=JSON.parse(value)?.scope;return Boolean(s&&s.userId===scope.userId&&s.organizationId===scope.organizationId&&s.cabinetId===scope.cabinetId);}catch{return false;}
}
function hasInherentScopeOwnership(key,scope,value){
 const docsV1=`smartmaktab.offline.docs.v1.${scope.cabinetId}.${scope.organizationId}.${scope.userId}`;
 const docsQueueV1=`smartmaktab.offline.docs.queue.v1.${scope.cabinetId}.${scope.organizationId}.${scope.userId}`;
 const docsSyncV1=`smartmaktab.offline.docs.sync.v1.${scope.cabinetId}.${scope.organizationId}.${scope.userId}`;
 const docsLegacy1=`smartmaktab.offline.docs.1.${scope.organizationId}.${scope.cabinetId}.${scope.userId}`;
 if(key===docsV1||key===docsLegacy1)return jsonScopeMatches(value,scope);
 if(key===docsQueueV1||key===docsSyncV1||key===`${docsLegacy1}.sync`){try{const p=JSON.parse(value);return Boolean(p&&typeof p==='object');}catch{return false;}}
 const v2DotPrefix=`smartmaktab.v2.${scope.cabinetId}.${scope.organizationId}.${scope.userId}.smartmaktab.`;
 const v2SepPrefix=`smartmaktab.v2.${scope.cabinetId}.${scope.organizationId}.${scope.userId}__`;
 if((key.startsWith(v2DotPrefix)||key.startsWith(v2SepPrefix))&&key.length<=512)return jsonScopeMatches(value,scope);
 return false;
}
function scopedKey(key,scope,value){
 if(typeof key!=='string'||BLOCKED.test(key))return false;
 if(key==='smartmaktab.profile.v1')return safeProfile(value,scope)!==null;
 if(hasInherentScopeOwnership(key,scope,value))return true;
 // The role workload store is the only legacy non-demo family that belongs to a position and
 // a school. It is checked before the demo prefix below, or it could never be exported.
 const workload=key===`smartmaktab.rw.v1.${scope.cabinetId}.${scope.organizationId}`;
 if(workload)return true;
 const prefix='smartmaktab.demo.';if(!key.startsWith(prefix)||['workspace.v1','teacher-workplaces.v1','teacher-school-names.v1'].some(x=>key===prefix+x))return false;
 const local=key.slice(prefix.length),family=ROLE_FAMILIES[scope.cabinetId]||[],drafts=ROLE_DRAFTS[scope.cabinetId]||[];
 const schoolData=family.some(token=>local.startsWith(token)&&(local.includes(`.${scope.organizationId}.`)||local.endsWith(`.${scope.organizationId}`)));
 const roleName=false; // Position labels are not organization-scoped; do not export them.
 const setupKey=local===`role-setup.v3.${scope.cabinetId}`||local===`saved-setup.v3.${scope.cabinetId}`;
 let roleSetup=false;if(setupKey&&typeof value==='string'){try{roleSetup=JSON.parse(value)?.school===scope.organizationId;}catch{}}
 const orgDraft=['ops-draft.v1.','form-draft.v1.'].some(token=>local.startsWith(token)&&local.includes(`.${scope.organizationId}.${scope.cabinetId}.`));
 const roleDraft=drafts.some(token=>local.startsWith(token)&&local.includes(`.${scope.organizationId}.${scope.cabinetId}.`));
 return schoolData||roleName||roleSetup||orgDraft||roleDraft;
}
export async function collectItems(entries,scope){
 const pairs=entries instanceof Map?[...entries]:Array.isArray(entries)?entries:Object.entries(entries||{});
 if(pairs.length>20000)throw Error('Маълумоти зиёдатӣ барои интиқол.');
 const profileEntry=pairs.find(([key])=>key==='smartmaktab.profile.v1');
 if(!profileEntry||safeProfile(profileEntry[1],scope)===null)throw Error('Профили корбар ва мактаб мувофиқат намекунад; маълумот барои интиқол баста шуд.');
 const ownershipRaw=pairs.find(([key])=>key===OFFLINE_OWNERSHIP_KEY)?.[1]??null;
 const items=[];let skippedUnownedCount=0;
 for(const [key,value] of pairs){
  if(typeof value!=='string'||!scopedKey(key,scope,value))continue;
  if(key!=='smartmaktab.profile.v1'&&!hasInherentScopeOwnership(key,scope,value)&&!await offlineOwnerMatches({raw:ownershipRaw,key,value,scope})){skippedUnownedCount++;continue;}
  const safeValue=key==='smartmaktab.profile.v1'?safeProfile(value,scope):(hasSensitiveContent(value)?null:value);if(typeof safeValue!=='string')continue;
  const bytes=encoder.encode(safeValue);if(bytes.length>MAX_ITEM_BYTES)throw Error(`Маълумоти калон барои интиқол: ${key}`);items.push({key,value:safeValue,sha256:hex(await sha(bytes))});
 }
 items.sort((a,b)=>a.key.localeCompare(b.key));if(items.length>MAX_ITEMS)throw Error('Шумораи маълумоти интиқол аз ҳад зиёд аст.');
 const size=encoder.encode(JSON.stringify(items)).length;if(size>MAX_DATA_BYTES)throw Error('Ҳаҷми бастаи маълумот аз ҳад зиёд аст.');return {items,skippedUnownedCount};
}
async function makeEncryptedData(request,grant,items){
 const payload={format:DATA_FORMAT,version:1,userId:grant.userId,organizationId:grant.organizationId,cabinetId:grant.cabinetId,deviceId:grant.deviceId,grantId:grant.grantId,createdAt:new Date().toISOString(),items};
 const plain=encoder.encode(JSON.stringify(payload));if(plain.length>MAX_DATA_BYTES)throw Error('Ҳаҷми бастаи маълумот аз ҳад зиёд аст.');
 const aes=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']);const iv=crypto.getRandomValues(new Uint8Array(12));
 const aad=encoder.encode(`${DATA_FORMAT}\0${request.requestId}\0${request.deviceId}`);
 const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},aes,plain));
 const rsa=await crypto.subtle.importKey('spki',fromBase64(request.dataEncryptionPublicKey),{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
 const wrapped=new Uint8Array(await crypto.subtle.encrypt({name:'RSA-OAEP'},rsa,await crypto.subtle.exportKey('raw',aes)));
 return {format:`${DATA_FORMAT}-encrypted`,requestId:request.requestId,deviceId:request.deviceId,wrappedKey:toBase64(wrapped),iv:toBase64(iv),ciphertext:toBase64(encrypted)};
}
export async function issueOfflineGrantAndBundle({pairRequest,confirmationCode,accessToken,organizationId,cabinetId,entries,config,grantPublicKey,fetchImpl=fetch}){
 const request=await validateOfflinePairRequest(pairRequest);
 if(String(confirmationCode||'').trim().toUpperCase()!==request.confirmationCode)throw Error('Рамзи тасдиқро бо рақаме, ки Windows нишон медиҳад, муқоиса кунед.');
 if(!accessToken)throw Error('Аввал бо ҳисоби худ ворид шавед.');
 const endpoint=`${String(config?.url||'').replace(/\/+$/,'')}/functions/v1/offline-pair`;
 if(!/^https:\/\//.test(config?.url||'')||!config?.publishableKey)throw Error('Танзимоти бехатари пайваст мавҷуд нест.');
 const response=await fetchImpl(endpoint,{method:'POST',headers:{'content-type':'application/json',apikey:config.publishableKey,authorization:`Bearer ${accessToken}`},body:JSON.stringify({pairRequest:request,confirmationCode:request.confirmationCode,organizationId,cabinetId})});
 const body=await response.json().catch(()=>({}));if(!response.ok)throw Error(body.error==='personal_subscription_required'?'Обунаро онлайн санҷед: иҷозати офлайн танҳо барои обунаи шахсии фаъол дода мешавад.':body.error==='device_limit_reached'?'Маҳдудияти дастгоҳҳои фаъол пур шудааст.':body.error||`Дархости офлайн рад шуд (${response.status}).`);
 const grant=await verifyGrant(body.grant,grantPublicKey,request);
 if(grant.organizationId!==organizationId||grant.cabinetId!==cabinetId)throw Error('Grant ба мактаб ё вазифаи интихобшуда мувофиқ нест.');
 const scope={userId:grant.userId,organizationId:grant.organizationId,cabinetId:grant.cabinetId,deviceId:grant.deviceId,grantId:grant.grantId};
 const collected=await collectItems(entries,scope),data=await makeEncryptedData(request,grant,collected.items);
 return {request,grant:body.grant,data,expiresAt:grant.expiresAt,itemCount:collected.items.length,skippedUnownedCount:collected.skippedUnownedCount};
}
export async function readOfflinePairRequest(file){
 if(!file||file.size<1||file.size>24000)throw Error('Файли дархост нодуруст ё калон аст.');
 let value;try{value=JSON.parse(await file.text());}catch{throw Error('Файли дархост JSON-и дуруст нест.');}
 const request=await validateOfflinePairRequest(value);return {request,confirmationCode:request.confirmationCode,deviceLabel:request.deviceLabel,deviceId:request.deviceId};
}
export function saveOfflineFile(name,content){
 const blob=new Blob([typeof content==='string'?content:JSON.stringify(content)+'\n'],{type:'application/json'});
 const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=name;anchor.hidden=true;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
