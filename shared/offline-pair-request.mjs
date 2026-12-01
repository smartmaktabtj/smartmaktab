const REQUEST_FORMAT='smartmaktab-offline-pair-request-v2';
const REQUEST_DOMAIN=new TextEncoder().encode('SmartMaktab offline pairing request v2\0');
const CONFIRMATION_DOMAIN=new TextEncoder().encode('SmartMaktab offline pairing confirmation v2\0');
const REQUEST_FIELDS=['format','requestId','challengeNonce','deviceId','devicePublicKey','dataEncryptionPublicKey','createdAt','expiresAt','deviceLabel'];
const SIGNED_REQUEST_FIELDS=[...REQUEST_FIELDS,'confirmationCode'];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DIGEST=/^[a-f0-9]{64}$/;
const encoder=new TextEncoder();
function fromBase64(text){if(typeof text!=='string'||text.length>4096||!/^[A-Za-z0-9+/]+={0,2}$/.test(text))throw Error('Формати файл нодуруст аст.');const raw=atob(text);return Uint8Array.from(raw,c=>c.charCodeAt(0));}
function toBase64(bytes){let binary='';for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(binary);}
function hex(bytes){return [...bytes].map(x=>x.toString(16).padStart(2,'0')).join('');}
async function sha(bytes){return new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));}
function canonicalFields(request,fields){return encoder.encode(JSON.stringify(Object.fromEntries(fields.map(key=>[key,request[key]]))));}
export async function offlinePairConfirmationCode(request){
 const material=canonicalFields(request,REQUEST_FIELDS),bytes=new Uint8Array(CONFIRMATION_DOMAIN.length+material.length);
 bytes.set(CONFIRMATION_DOMAIN);bytes.set(material,CONFIRMATION_DOMAIN.length);return hex(await sha(bytes)).slice(0,8).toUpperCase();
}
export async function validateOfflinePairRequest(value,now=Date.now()){
 const r=value,expected='challengeNonce,confirmationCode,createdAt,dataEncryptionPublicKey,deviceId,deviceLabel,devicePublicKey,deviceSignature,expiresAt,format,requestId';
 if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).sort().join(',')!==expected||r.format!==REQUEST_FORMAT||!UUID.test(r.requestId)||!DIGEST.test(r.deviceId)||typeof r.deviceLabel!=='string'||r.deviceLabel.length>80||! /^[A-F0-9]{8}$/.test(r.confirmationCode)||! /^[A-Za-z0-9_-]{43}$/.test(r.challengeNonce)||typeof r.deviceSignature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(r.deviceSignature))throw Error('Файли дархости компютер нодуруст аст.');
 const created=Date.parse(r.createdAt),expires=Date.parse(r.expiresAt);
 if(!Number.isFinite(created)||!Number.isFinite(expires)||new Date(created).toISOString()!==r.createdAt||new Date(expires).toISOString()!==r.expiresAt||now<created-30000||now>=expires||expires<=created||expires-created>900000)throw Error('Дархости компютер гузаштааст. Дар Windows дархости нав созед.');
 const signingDer=fromBase64(r.devicePublicKey),encryptionDer=fromBase64(r.dataEncryptionPublicKey);
 if(signingDer.length>512||encryptionDer.length>1024||toBase64(signingDer)!==r.devicePublicKey||toBase64(encryptionDer)!==r.dataEncryptionPublicKey||hex(await sha(signingDer))!==r.deviceId)throw Error('Шиносаи компютер санҷида нашуд.');
 if(await offlinePairConfirmationCode(r)!==r.confirmationCode)throw Error('Рамзи тасдиқ бо дархости компютер мувофиқ нест.');
 const ed=await crypto.subtle.importKey('spki',signingDer,{name:'Ed25519'},false,['verify']);
 const signature=fromBase64(r.deviceSignature),digest=await sha(canonicalFields(r,SIGNED_REQUEST_FIELDS));
 const signed=new Uint8Array(REQUEST_DOMAIN.length+digest.length);signed.set(REQUEST_DOMAIN);signed.set(digest,REQUEST_DOMAIN.length);
 if(signature.length!==64||toBase64(signature)!==r.deviceSignature||!await crypto.subtle.verify('Ed25519',ed,signature,signed))throw Error('Имзои дархости компютер санҷида нашуд.');
 const rsa=await crypto.subtle.importKey('spki',encryptionDer,{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
 if(rsa.algorithm.modulusLength<3072)throw Error('Калиди рамзгузории компютер заиф аст.');
 return r;
}
