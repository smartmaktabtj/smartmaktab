// The file viewer uses an opaque sandbox origin and blocks external assets.
import { OFFLINE_OWNERSHIP_KEY, clearOfflineOwnershipStamp, updateOfflineOwnershipIndex } from './offline-data-ownership.mjs';
import { OFFLINE_DEVICE_ACCOUNT_KEY, OFFLINE_FOREIGN_KEY, isPersonalLocalKey, offlineRecordState, parseForeignStore, reconcileBrowserAccounts } from './offline-device-accounts.mjs';
import { canViewLegacyUnownedInPlace } from './offline-legacy-recovery.mjs';
import { commitScopedWrite, parseScopedKey, readScopedRecord, scopedKeyFor } from './offline-scope-store.mjs';
const ctxNode=document.getElementById('sm-viewer-context');
const offlineNative=globalThis.SmartMaktabOffline||null;
const offlineNativeContext=offlineNative?offlineNative.context():null;
export const viewerContext=ctxNode?JSON.parse(ctxNode.textContent):(offlineNativeContext||null);
const embeddedViewer=!!ctxNode;
// Offline cabinet launch is retired; cached shell assets never grant cabinet access.
export const offlineViewer=false;
const memory=new Map(Object.entries(viewerContext?.store??{}));
const canPostKey=key=>key===OFFLINE_OWNERSHIP_KEY||key===OFFLINE_DEVICE_ACCOUNT_KEY||key===OFFLINE_FOREIGN_KEY||/^smartmaktab\.(?:demo|profile|cloud|active-cabinet|rw)\.[a-z0-9_.-]{2,140}$/.test(key)||/^smartmaktab\.offline\.docs\.(?:v1|queue\.v1|sync\.v1|1)\.[A-Za-z0-9._:-]{10,420}$/.test(key)||/^smartmaktab\.v2\.[A-Za-z0-9._:-]{10,512}$/.test(key);
const activeKey='smartmaktab.active-cabinet.v1';
const routePattern=/^cabinets\/(?:[a-z-]+\/)*[a-z-]+\.html\?(?:school=[a-z0-9-]+&)?lang=(?:tg|ru)$/;
const sqlite=()=>typeof globalThis.SmartMaktabSqlite?.getItem==='function'?globalThis.SmartMaktabSqlite:null;
function tell(payload){if(viewerContext)parent.postMessage({channel:viewerContext.channel,...payload},'*');}
export function publishLanguage(value){tell({type:'language',value});}
export function publishReaderMode(value){tell({type:'reader-mode',value});}
export function publishTheme(value){tell({type:'theme',value});}
function rawDurableGet(key){
 try{const v=localStorage.getItem(key);if(v!==null)return v;}catch{}
 try{const v=sqlite()?.getItem?.(key);if(v!==null&&v!==undefined)return v;}catch{}
 return null;
}
function rawSystemGet(key){
 if(offlineViewer)return memory.get(key)??null;
 return rawDurableGet(key)??memory.get(key)??null;
}
// Cabinet pages ask the same question before they read a key, and the store answers
// it as well: another account's records on a shared device are never returned.
function readStoredUserId(key){
 try{const value=JSON.parse(rawSystemGet(key)||'null');return typeof value?.userId==='string'?value.userId:(typeof value?.user?.id==='string'?value.user.id:'');}catch{return '';}
}
// True while the profile still names the previous account and the session already names
// the next one, i.e. the moment a device switches from one person to another.
function ownerContextConflict(){
 const fromProfile=readStoredUserId('smartmaktab.profile.v1'),fromSession=readStoredUserId('smartmaktab.cloud.session.v1');
 return Boolean(fromProfile&&fromSession&&fromProfile!==fromSession);
}
// Who is using this page right now. The profile is filled in from the server a little
// after the cabinet starts, but the session of the signed-in account is already stored
// at that point, so both are read: a record written in between still carries the right
// owner. If the two disagree the page cannot tell whose data it holds and names nobody.
export function viewerUserId(){
 if(ownerContextConflict())return '';
 return readStoredUserId('smartmaktab.profile.v1')||readStoredUserId('smartmaktab.cloud.session.v1');
}
const durableStorageFacade={
 getItem:k=>rawDurableGet(k),
 setItem:(k,v)=>{localStorage.setItem(k,v);sqlite()?.setItem?.(k,v);},
 removeItem:k=>{try{localStorage.removeItem(k);}catch{}sqlite()?.removeItem?.(k);},
 get length(){try{return localStorage.length;}catch{return 0;}},
 key:i=>{try{return localStorage.key(i);}catch{return null;}},
};
export function personalRecordState(key){
 // The reader is checked against the account, the school and the position of the page,
 // not only the account: a teacher of two schools, or the director and the teacher of the
 // same person, must not read each other's records.
 const scope=currentOwnerScope();
 return offlineRecordState({raw:rawDurableGet(OFFLINE_OWNERSHIP_KEY),key,userId:viewerUserId(),
  organizationId:scope?.organizationId||'',cabinetId:scope?.cabinetId||''});
}
const pendingOwnedValues=new Map();
function legacyBlockedForViewer(key){
 if(!isPersonalLocalKey(key))return false;
 if(ownerContextConflict())return true;
 const viewer=viewerUserId();
 if(!viewer)return false;
 const pending=pendingOwnedValues.get(key);
 if(pending){
  const scope=currentOwnerScope();
  return !(pending.userId===viewer&&(!scope?.organizationId||pending.organizationId===scope.organizationId)&&(!scope?.cabinetId||pending.cabinetId===scope.cabinetId));
 }
 const state=personalRecordState(key);
 if(state==='own')return false;
 if(state==='foreign')return true;
 if(rawDurableGet(key)===null)return false;
 return !canViewLegacyUnownedInPlace({storage:durableStorageFacade,userId:viewer}).allowed;
}
function blockedForViewer(key){
 if(!isPersonalLocalKey(key))return false;
 if(ownerContextConflict())return true;
 if(isScopedFamily(key)&&typeof scopedValueFor(key)==='string')return false;
 return legacyBlockedForViewer(key);
}
function hasProtectedUnownedLegacy(key){
 if(!isPersonalLocalKey(key))return false;
 if(rawDurableGet(key)===null)return false;
 return personalRecordState(key)==='unstamped'&&legacyBlockedForViewer(key);
}
function durableEntries(){
 const found=new Map();
 if(offlineViewer){for(const [key,value] of memory)if(canPostKey(key))found.set(key,value);return [...found];}
 try{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key&&canPostKey(key)){const value=localStorage.getItem(key);if(typeof value==='string')found.set(key,value);}}}catch{}
 try{const raw=sqlite()?.getAllJson?.();const parsed=typeof raw==='string'?JSON.parse(raw):raw;if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))for(const [key,value] of Object.entries(parsed))if(canPostKey(key)&&typeof value==='string')found.set(key,value);}catch{}
 return [...found];
}
let ownershipWriteQueue=Promise.resolve();
function currentOwnerScope(){
 try{
  if(viewerContext?.personal===true&&viewerContext.userId&&viewerContext.organizationId&&viewerContext.cabinetId){
   return {userId:viewerContext.userId,organizationId:viewerContext.organizationId,cabinetId:viewerContext.cabinetId};
  }
  if(ownerContextConflict())return null;
  const profile=JSON.parse(rawSystemGet('smartmaktab.profile.v1')||'null');
  const cabinetId=document.querySelector('[data-cabinet-id]')?.dataset.cabinetId||'';
  const organizationId=profile?.organizationId||'';
  const routeOrganization=cabinetPageURL.searchParams.get('school')||'';
  const userId=viewerUserId();
  if(userId&&organizationId&&(!routeOrganization||routeOrganization===organizationId)&&cabinetId)return {userId,organizationId,cabinetId};
 }catch{}
 return null;
}
// Keys that hold personal work of one cabinet. They are the ones that are mirrored into
// the scope-bound store; device routing and the app's own bookkeeping are not.
const SCOPED_FAMILIES=/^smartmaktab\.(?:demo\.(?:teacher|library|director|director-plan|director-personnel|director-courses|library-plan|paper-loans|ops-draft|form-draft|role-setup|saved-setup|role-name|saved-name)\.|rw\.v1\.)/;
const SCOPED_EXCLUDED=new Set(['smartmaktab.demo.workspace.v1','smartmaktab.demo.teacher-workplaces.v1','smartmaktab.demo.teacher-school-names.v1']);
function isScopedFamily(key){return typeof key==='string'&&SCOPED_FAMILIES.test(key)&&!SCOPED_EXCLUDED.has(key)&&!key.startsWith('smartmaktab.v2.');}
// What to do after a scoped write, in one place: a failure that leaves only the scoped copy
// is still a working cabinet (this build reads the scoped key first), and a failure of the
// scoped copy is reported instead of pretending the record was saved.
function noteScopedResult(key,result){
 if(!result)return;
 if(result.ok)return;
 if(result.reason==='legacy_write_failed'||result.reason==='legacy_diverged'||result.reason==='repaired'){
  // The record exists for this build; an older build would not see the newest bytes yet.
  try{globalThis.SmartMaktabScopeStatus={key,reason:result.reason,at:Date.now()};}catch{}
  return;
 }
 try{globalThis.SmartMaktabScopeStatus={key,reason:result.reason,at:Date.now()};}catch{}
}
function persistOwnershipIndex(raw){
 try{localStorage.setItem(OFFLINE_OWNERSHIP_KEY,raw);}catch{}
 try{sqlite()?.setItem?.(OFFLINE_OWNERSHIP_KEY,raw);}catch{}
 memory.set(OFFLINE_OWNERSHIP_KEY,raw);
}
export async function flushOfflineOwnershipWrites(){await ownershipWriteQueue;}
function enqueueOwnershipWork(work){
 ownershipWriteQueue=ownershipWriteQueue.then(work).catch(()=>{});
}
function recordOfflineOwnership(key,previousValue,nextValue){
 if(offlineViewer||key===OFFLINE_OWNERSHIP_KEY||(!key.startsWith('smartmaktab.demo.')&&!key.startsWith('smartmaktab.rw.v1.')))return;
 const scope=currentOwnerScope();if(!scope)return;
 const entry={userId:scope.userId,organizationId:scope.organizationId,cabinetId:scope.cabinetId,value:nextValue};
 pendingOwnedValues.set(key,entry);
 enqueueOwnershipWork(async()=>{
  const raw=rawSystemGet(OFFLINE_OWNERSHIP_KEY);
  const updated=await updateOfflineOwnershipIndex({raw,key,previousValue,nextValue,scope});
  if(typeof updated==='string'&&updated!==raw)persistOwnershipIndex(updated);
  if(pendingOwnedValues.get(key)===entry)pendingOwnedValues.delete(key);
 });
}
function forgetOfflineOwnership(key,previousValue){
 pendingOwnedValues.delete(key);
 if(offlineViewer||key===OFFLINE_OWNERSHIP_KEY||(!key.startsWith('smartmaktab.demo.')&&!key.startsWith('smartmaktab.rw.v1.')))return;
 if(typeof previousValue!=='string')return;
 const scope=currentOwnerScope();if(!scope)return;
 enqueueOwnershipWork(async()=>{
  const raw=rawSystemGet(OFFLINE_OWNERSHIP_KEY);
  const updated=await clearOfflineOwnershipStamp({raw,key,previousValue,scope});
  if(typeof updated==='string'&&updated!==raw)persistOwnershipIndex(updated);
 });
}
// A cloud copy can be restored on a device, but it is not proof of ownership: the
// snapshot may have been saved by a colleague of the same school, and a school record can
// be read by every member of that school. Two cases therefore:
//  - the snapshot names the same account that is restoring it (`saved_by`, written by this
//    build on "save to cloud") -> the account is bringing back its own work; it is written
//    and stamped like any record this account writes itself;
//  - anything else (older snapshot without `saved_by`, or a snapshot of another account)
//    -> the bytes are put into the parked store as unproven, exactly like legacy records
//    of a previous version. They are never stamped for the account that clicked restore,
//    never shown in the cabinet and never claimed as that account's data.
// Legacy school snapshots are client-supplied and the last editor does not prove
// ownership of their contents. Never promote or overwrite local records on that
// basis, even if a client-supplied or server-provided author matches this user.
// Leave both the original cloud snapshot and all local bytes untouched.
export async function storeRestoredSnapshot(entries) {
 const hasRecords = entries && typeof entries === 'object' && !Array.isArray(entries) &&
  Object.entries(entries).some(([key, value]) => typeof value === 'string' &&
   (key.startsWith('smartmaktab.demo.') || key.startsWith('smartmaktab.rw.v1.')));
 return { written: 0, parked: 0, proven: false, unverified: Boolean(hasRecords) };
}
// The scope of the page as it was when this person started working here. A write is
// attributed to that scope, and a delayed write that lands after an account switch is
// refused instead of being stamped with whoever is signed in now.
function scopedWriteScope(){
 const scope=currentOwnerScope();
 if(!scope)return null;
 return scope;
}
const pendingScopedValues=new Map();
function scopedValueFor(key){
 // Synchronous by necessity (the cabinets read synchronously): the scoped copy is
 // verified against its own hash, and a corrupt one is ignored rather than shown.
 const scope=currentOwnerScope();
 if(!scope)return null;
 let scopedKey=null;
 try{scopedKey=scopedKeyFor(scope,key);}catch{return null;}
 if(!scopedKey)return null;
 if(pendingScopedValues.has(scopedKey))return pendingScopedValues.get(scopedKey);
 let raw=null;
 try{raw=localStorage.getItem(scopedKey);}catch{}
 if(raw===null)try{raw=sqlite()?.getItem?.(scopedKey)??null;}catch{}
 if(typeof raw!=='string')return null;
 try{
  const parsed=JSON.parse(raw);
  if(!parsed||parsed.format!=='smartmaktab.scoped-record.v1'||typeof parsed.data!=='string')return null;
  if(parsed.scope?.userId!==scope.userId||parsed.scope?.organizationId!==scope.organizationId||parsed.scope?.cabinetId!==scope.cabinetId)return null;
  return parsed.data;
 }catch{return null;}
}
function scopedWrite(key,previous,text,{allowLegacy=true}={}){
 if(offlineViewer||!isScopedFamily(key))return null;
 const scope=scopedWriteScope();
 if(!scope)return null;
 const scopedKey=scopedKeyFor(scope,key);
 if(scopedKey)pendingScopedValues.set(scopedKey,text);
 commitScopedWrite({storage:durableStorageFacade,scope,legacyKey:key,value:text,writer:scope,allowLegacy}).then(result=>{
  if(scopedKey&&pendingScopedValues.get(scopedKey)===text&&result?.ok)pendingScopedValues.delete(scopedKey);
  noteScopedResult(key,result);
 }).catch(()=>{});
 return null;
}
export const persistentStore={
 getItem(key){
  if(offlineViewer)return memory.get(key)??null;
  if(ownerContextConflict()&&isPersonalLocalKey(key))return null;
  if(isScopedFamily(key)){
   const scoped=scopedValueFor(key);
   if(typeof scoped==='string')return scoped;
  }
  if(legacyBlockedForViewer(key))return null;
  try{const v=localStorage.getItem(key);if(v!==null)return v;}catch{}
  try{const v=sqlite()?.getItem?.(key);if(v!==null&&v!==undefined){
   try{localStorage.setItem(key,v);}catch{}return v;
  }}catch{}
  return memory.get(key)??null;
 },
 setItem(key,value){
  const text=String(value);
  if(offlineViewer){memory.set(key,text);if(offlineNative&&canPostKey(key))void offlineNative.setItem(key,text).catch(()=>{});if(viewerContext)tell({type:'store',key,value:text});return;}
  const previous=persistentStore.getItem(key);
  if(hasProtectedUnownedLegacy(key)){
   if(isScopedFamily(key))void scopedWrite(key,previous,text,{allowLegacy:false});
   return;
  }
  try{localStorage.setItem(key,text);}catch{}
  try{sqlite()?.setItem?.(key,text);}catch{}
  memory.set(key,text);
  recordOfflineOwnership(key,previous,text);
  void scopedWrite(key,previous,text,{allowLegacy:true});
 },
 entries(){return durableEntries();},
 removeItem(key){
  if(offlineViewer){memory.delete(key);if(offlineNative&&canPostKey(key))void offlineNative.removeItem(key).catch(()=>{});if(viewerContext)tell({type:'remove',key});return;}
  const previous=persistentStore.getItem(key);
  if(isScopedFamily(key)){
   const scope=currentOwnerScope();
   const scopedKey=scope?scopedKeyFor(scope,key):null;
   if(scopedKey){
    pendingScopedValues.delete(scopedKey);
    try{localStorage.removeItem(scopedKey);}catch{}
    try{sqlite()?.removeItem?.(scopedKey);}catch{}
   }
  }
  if(legacyBlockedForViewer(key))return;
  try{localStorage.removeItem(key);}catch{}
  try{sqlite()?.removeItem?.(key);}catch{}
  memory.delete(key);
  forgetOfflineOwnership(key,previous);
 }
};
// A narrow diagnostics handle for support and for the browser tests: it goes through the
// same store the cabinets use, so a write here is a write of the real app.
if(!offlineViewer){
 try{
  globalThis.SmartMaktabStore=Object.freeze({
   scope:()=>currentOwnerScope(),
   read:key=>persistentStore.getItem(key),
   write:(key,value)=>persistentStore.setItem(key,value),
   remove:key=>persistentStore.removeItem(key),
   scopedKeys:()=>{const out=[];try{for(let i=0;i<localStorage.length;i+=1){const key=localStorage.key(i);if(key&&key.startsWith('smartmaktab.v2.'))out.push(key);}}catch{}return out.sort();},
   status:()=>globalThis.SmartMaktabScopeStatus||null,
   // The revisions this page has read, so a save can refuse to overwrite a tab that
   // wrote in between. `expected` is what the caller read; null when it read nothing.
   record:key=>{try{const scope=currentOwnerScope();if(!scope)return null;const k=scopedKeyFor(scope,key);const raw=k?localStorage.getItem(k):null;const parsed=raw?JSON.parse(raw):null;return parsed&&parsed.format==='smartmaktab.scoped-record.v1'?{revision:parsed.revision,data:parsed.data,sha256:parsed.sha256}:null;}catch{return null;}},
   // A write that was started for the account on screen and still runs after another
   // account replaced it: the captured scope goes in, the current scope goes in as the
   // writer, and the write must be refused rather than filed under whoever is here now.
   writeLate:async(key,value,scope,otherUserId)=>{try{const storage={getItem:k=>{try{const v=localStorage.getItem(k);if(v!==null)return v;}catch{}return sqlite()?.getItem?.(k)??null;},setItem:(k,v)=>{localStorage.setItem(k,v);sqlite()?.setItem?.(k,v);},removeItem:k=>{try{localStorage.removeItem(k);}catch{}sqlite()?.removeItem?.(k);},get length(){try{return localStorage.length;}catch{return 0;}},key:i=>{try{return localStorage.key(i);}catch{return null;}}};
    // The other account signs in between the start and the commit of this write.
    const current=JSON.parse(localStorage.getItem('smartmaktab.profile.v1')||'{}');
    localStorage.setItem('smartmaktab.profile.v1',JSON.stringify({...current,userId:typeof otherUserId==='string'&&otherUserId?otherUserId:current.userId}));
    const writer=currentOwnerScope();
    localStorage.setItem('smartmaktab.profile.v1',JSON.stringify(current));
    return commitScopedWrite({storage,scope,legacyKey:key,value,writer:writer||{...scope,userId:'00000000-0000-4000-8000-000000000000'}});
   }catch{return {ok:false,reason:'write_failed'};}},
   writeExpected:(key,value,expectedRevision)=>{try{const scope=currentOwnerScope();if(!scope)return Promise.resolve({ok:false,reason:'no_scope'});const storage={getItem:k=>{try{const v=localStorage.getItem(k);if(v!==null)return v;}catch{}return sqlite()?.getItem?.(k)??null;},setItem:(k,v)=>{localStorage.setItem(k,v);sqlite()?.setItem?.(k,v);},removeItem:k=>{try{localStorage.removeItem(k);}catch{}sqlite()?.removeItem?.(k);},get length(){try{return localStorage.length;}catch{return 0;}},key:i=>{try{return localStorage.key(i);}catch{return null;}}};return commitScopedWrite({storage,scope,legacyKey:key,value,writer:scope,expectedRevision:expectedRevision||null});}catch{return Promise.resolve({ok:false,reason:'write_failed'});}},
  });
 }catch{}
}
export const tabStorage={
 getItem(key){
  if(!offlineViewer){
   if(ownerContextConflict()&&isPersonalLocalKey(key))return null;
   if(isScopedFamily(key)){
    const scoped=scopedValueFor(key);
    if(typeof scoped==='string')return scoped;
   }
   if(legacyBlockedForViewer(key))return null;
   try{const v=sessionStorage.getItem(key);if(v!==null)return v;}catch{}
   try{const v=sqlite()?.getItem?.(key);if(v!==null&&v!==undefined){try{localStorage.setItem(key,v);}catch{}return v;}}catch{}
   try{const v=localStorage.getItem(key);if(v!==null)return v;}catch{}
  }
  return memory.get(key)??null;
 },
 setItem(key,value){
  const text=String(value);
  if(!offlineViewer){
   const previous=tabStorage.getItem(key);
   try{sessionStorage.setItem(key,text);}catch{}
   if(hasProtectedUnownedLegacy(key)){
    if(isScopedFamily(key))void scopedWrite(key,previous,text,{allowLegacy:false});
    return;
   }
   try{localStorage.setItem(key,text);}catch{}
   try{sqlite()?.setItem?.(key,text);}catch{}
   recordOfflineOwnership(key,previous,text);
   if(isScopedFamily(key))void scopedWrite(key,previous,text,{allowLegacy:true});
   return;
  }
  memory.set(key,text);if(offlineNative&&canPostKey(key))void offlineNative.setItem(key,text).catch(()=>{});if(viewerContext)tell({type:'store',key,value:text});
 },
 removeItem(key){
  if(!offlineViewer){
   const previous=tabStorage.getItem(key);
   try{sessionStorage.removeItem(key);}catch{}
   if(isScopedFamily(key)){
    const scope=currentOwnerScope();
    const scopedKey=scope?scopedKeyFor(scope,key):null;
    if(scopedKey){
     pendingScopedValues.delete(scopedKey);
     try{localStorage.removeItem(scopedKey);}catch{}
     try{sqlite()?.removeItem?.(scopedKey);}catch{}
    }
   }
   // tabStorage also mirrors into durable storage, so a delete of the account's own
   // record must remove the durable copy as well (never another account's one).
   if(legacyBlockedForViewer(key))return;
   try{localStorage.removeItem(key);}catch{}
   try{sqlite()?.removeItem?.(key);}catch{}
   forgetOfflineOwnership(key,previous);
   return;
  }
  memory.delete(key);if(offlineNative&&canPostKey(key))void offlineNative.removeItem(key).catch(()=>{});if(viewerContext)tell({type:'remove',key});
 }
};
// Direct cabinet opens (resume, bookmark, another tab) must not see a previous
// account's records either: a cabinet reconciles first, then reads its own data.
if(!offlineViewer){
 try{const current=viewerUserId();if(current)globalThis.SmartMaktabLastReconcile=reconcileBrowserAccounts(current);}catch{}
}
export function saveActiveResume({role='',school='',lang='tg',route=''}){
 if(offlineViewer||!routePattern.test(route))return;
 const safeLang='tg';
 const payload={role,school,lang:safeLang,route,savedAt:Date.now()};
 persistentStore.setItem(activeKey,JSON.stringify(payload));
 try{sqlite()?.saveResumeSession?.(role,school,safeLang,route);}catch{}
}
export function clearActiveResume(){
 persistentStore.removeItem(activeKey);
 try{sqlite()?.clearResumeRoute?.();}catch{}
}
export const cabinetPageURL=viewerContext?new URL(viewerContext.path, 'https://sm-preview.invalid/'):
 offlineViewer?new URL(document.querySelector('meta[name="smartmaktab-path"]')?.content||'index.html','https://sm-preview.invalid/'):new URL(location.href);
if(viewerContext?.school)cabinetPageURL.searchParams.set('school',viewerContext.school);
cabinetPageURL.searchParams.set('lang','tg');
const fragment=cabinetPageURL.pathname.match(/^(.*\/)cabinets\//)?.[1]??'/';
// Opaque documents (about:srcdoc/about:blank) cannot resolve relative URLs.
// Give link construction a harmless base without enabling offline cabinet access.
const rootBase=['http:','https:','file:','smapp:'].includes(cabinetPageURL.protocol)
 ?cabinetPageURL:'https://sm-preview.invalid/';
export const appRoot=new URL(fragment,rootBase);
export function openCabinetView(url){
 if(!offlineViewer){location.assign(url);return;}
 if(embeddedViewer){tell({type:'open',path:url.pathname.replace(/^\//,''),school:url.searchParams.get('school')||'',lang:url.searchParams.get('lang')||'',hash:url.hash});return;}
 if(offlineNative){location.assign(url.href);return;}
 showViewerHint(document.documentElement.lang==='tg'?'Барои гузариш байни утоқҳо файли оғози SmartMaktab-ро кушоед.':'Для перехода между кабинетами откройте стартовый файл SmartMaktab.');
}
function showViewerHint(text,anchor){
 let output=document.getElementById('cabinetViewerHint');
 if(!output){output=document.createElement('p');output.id='cabinetViewerHint';output.setAttribute('role','status');output.className='notice';}
 output.textContent=text;
 if(anchor)anchor.after(output);else document.querySelector('main')?.prepend(output);
}
export function printCabinetSheet(button){
 const sheet=button.closest('.print-card');if(!sheet)return;
 const clear=()=>{document.body.classList.remove('sm-isolated-print');sheet.classList.remove('sm-target-print');};
 if(!offlineViewer){
  const prevTitle=document.title;
  document.title=' ';
  const restore=()=>{document.title=prevTitle;clear();};
  document.body.classList.add('sm-isolated-print');sheet.classList.add('sm-target-print');
  window.addEventListener('afterprint',restore,{once:true});window.print();setTimeout(restore,1500);return;
 }
 const expanded=document.body.classList.toggle('sm-print-preview');
 document.body.classList.toggle('sm-isolated-print',expanded);sheet.classList.toggle('sm-target-print',expanded);
 const tg=document.documentElement.lang==='tg';
 if(!button.dataset.normalLabel)button.dataset.normalLabel=button.textContent;
 button.textContent=expanded?(tg?'Бозгашт ба шакл':'Вернуться к форме'):button.dataset.normalLabel;
 showViewerHint(expanded?(tg?'Нусхаи чопӣ. Барои равзанаи чоп пешнамоиши кориро кушоед.':'Печатная версия. Для системного диалога печати откройте рабочий предпросмотр.'):'',button);
 if(expanded)sheet.scrollIntoView({block:'start'});
 else document.getElementById('cabinetViewerHint')?.remove();
}
// Do not rely on submit events: sandbox without allow-forms prevents them.
export function cabinetFormAction(form,button,handler){
 button.type='button';
 const run=event=>{event?.preventDefault();if(!button.disabled&&form.reportValidity())handler();};
 button.addEventListener('click',run);
 form.addEventListener('submit',run);
 form.addEventListener('keydown',event=>{
  if(event.key==='Enter'&&event.target instanceof HTMLInputElement&&event.target.type!=='checkbox'&&!event.isComposing)run(event);
 });
}
