// The file viewer uses an opaque sandbox origin and blocks external assets.
import { OFFLINE_OWNERSHIP_KEY, clearOfflineOwnershipStamp, updateOfflineOwnershipIndex } from './offline-data-ownership.mjs';
import { OFFLINE_DEVICE_ACCOUNT_KEY, OFFLINE_FOREIGN_KEY, OFFLINE_PENDING_OWNER_KEY, isPersonalLocalKey, mayReadUnowned, offlineRecordState, parseForeignStore, reconcileBrowserAccounts } from './offline-device-accounts.mjs';
const ctxNode=document.getElementById('sm-viewer-context');
const offlineNative=globalThis.SmartMaktabOffline||null;
const offlineNativeContext=offlineNative?offlineNative.context():null;
export const viewerContext=ctxNode?JSON.parse(ctxNode.textContent):(offlineNativeContext||null);
const embeddedViewer=!!ctxNode;
export const offlineViewer=!!viewerContext||!!offlineNative||window.origin==='null'||!['http:','https:','smapp:'].includes(location.protocol);
const memory=new Map(Object.entries(viewerContext?.store??{}));
const canPostKey=key=>key===OFFLINE_OWNERSHIP_KEY||key===OFFLINE_DEVICE_ACCOUNT_KEY||key===OFFLINE_FOREIGN_KEY||/^smartmaktab\.(?:demo|profile|cloud|active-cabinet|rw)\.[a-z0-9_.-]{2,140}$/.test(key);
const activeKey='smartmaktab.active-cabinet.v1';
const routePattern=/^cabinets\/(?:[a-z-]+\/)*[a-z-]+\.html\?(?:school=[a-z0-9-]+&)?lang=(?:tg|ru)$/;
const sqlite=()=>typeof globalThis.SmartMaktabSqlite?.getItem==='function'?globalThis.SmartMaktabSqlite:null;
function tell(payload){if(viewerContext)parent.postMessage({channel:viewerContext.channel,...payload},'*');}
export function publishLanguage(value){tell({type:'language',value});}
export function publishReaderMode(value){tell({type:'reader-mode',value});}
export function publishTheme(value){tell({type:'theme',value});}
// Cabinet pages ask the same question before they read a key, and the store answers
// it as well: another account's records on a shared device are never returned.
function readStoredUserId(key){
 try{const value=JSON.parse(persistentStore.getItem(key)||'null');return typeof value?.userId==='string'?value.userId:(typeof value?.user?.id==='string'?value.user.id:'');}catch{return '';}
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
export function personalRecordState(key){
 return offlineRecordState({raw:persistentStore.getItem(OFFLINE_OWNERSHIP_KEY),key,userId:viewerUserId()});
}
function pendingOwnerId(){
 try{return String(persistentStore.getItem(OFFLINE_PENDING_OWNER_KEY)||'');}catch{return '';}
}
function blockedForViewer(key){
 if(!isPersonalLocalKey(key))return false;
 // A page that cannot name its account (a switch in progress) shows no personal record.
 if(ownerContextConflict())return true;
 // A record of a colleague is never shown.
 if(viewerUserId()!==''&&personalRecordState(key)==='foreign')return true;
 // A record without owner evidence is only shown to the account that was working on the
 // computer when it appeared. Anybody else sees an empty key instead of a colleague's
 // unproven work, and nothing had to be moved to achieve that.
 if(personalRecordState(key)==='unstamped')return !mayReadUnowned({pendingOwner:pendingOwnerId(),userId:viewerUserId()});
 return false;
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
  const profile=JSON.parse(persistentStore.getItem('smartmaktab.profile.v1')||'null');
  const cabinetId=document.querySelector('[data-cabinet-id]')?.dataset.cabinetId||'';
  const organizationId=profile?.organizationId||'';
  const routeOrganization=cabinetPageURL.searchParams.get('school')||'';
  const userId=viewerUserId();
  if(userId&&organizationId&&(!routeOrganization||routeOrganization===organizationId)&&cabinetId)return {userId,organizationId,cabinetId};
 }catch{}
 return null;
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
 enqueueOwnershipWork(async()=>{
  const raw=persistentStore.getItem(OFFLINE_OWNERSHIP_KEY);
  const updated=await updateOfflineOwnershipIndex({raw,key,previousValue,nextValue,scope});
  if(typeof updated==='string'&&updated!==raw)persistOwnershipIndex(updated);
 });
}
function forgetOfflineOwnership(key,previousValue){
 if(offlineViewer||key===OFFLINE_OWNERSHIP_KEY||(!key.startsWith('smartmaktab.demo.')&&!key.startsWith('smartmaktab.rw.v1.')))return;
 if(typeof previousValue!=='string')return;
 const scope=currentOwnerScope();if(!scope)return;
 enqueueOwnershipWork(async()=>{
  const raw=persistentStore.getItem(OFFLINE_OWNERSHIP_KEY);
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
export async function storeRestoredSnapshot(entries, { savedBy = '' } = {}) {
  if (!entries || typeof entries !== 'object') return { written: 0, parked: 0, proven: false };
  const scope = currentOwnerScope();
  const candidates = Object.entries(entries).filter(([key, value]) => typeof key === 'string' && typeof value === 'string' &&
    (key.startsWith('smartmaktab.demo.') || key.startsWith('smartmaktab.rw.v1.')));
  if (!candidates.length) return { written: 0, parked: 0, proven: false };
  const proven = Boolean(scope && savedBy && savedBy === scope.userId);
  if (proven) {
    for (const [key, value] of candidates) {
      const previousValue = persistentStore.getItem(key);
      try { localStorage.setItem(key, value); } catch {}
      try { sqlite()?.setItem?.(key, value); } catch {}
      memory.set(key, value);
      // The index is updated exactly as a normal write would: the stamp matches these bytes.
      const updated = await updateOfflineOwnershipIndex({ raw: persistentStore.getItem(OFFLINE_OWNERSHIP_KEY), key, previousValue, nextValue: value, scope });
      if (typeof updated === 'string' && updated !== persistentStore.getItem(OFFLINE_OWNERSHIP_KEY)) {
        try { localStorage.setItem(OFFLINE_OWNERSHIP_KEY, updated); } catch {}
        try { sqlite()?.setItem?.(OFFLINE_OWNERSHIP_KEY, updated); } catch {}
      }
    }
    return { written: candidates.length, parked: 0, proven: true };
  }
  const rawForeign = persistentStore.getItem(OFFLINE_FOREIGN_KEY);
  const parsed = rawForeign === null || rawForeign === '' ? { version: 1, items: [] } : parseForeignStore(rawForeign);
  const items = parsed ? parsed.items : [];
  let parked = 0;
  for (const [key, value] of candidates) {
    if (items.some(item => item.key === key && item.value === value)) continue;
    items.push({ key, value, movedAt: new Date().toISOString(), stamp: null });
    parked += 1;
  }
  try { localStorage.setItem(OFFLINE_FOREIGN_KEY, JSON.stringify({ version: 1, items })); } catch {}
  try { sqlite()?.setItem?.(OFFLINE_FOREIGN_KEY, JSON.stringify({ version: 1, items })); } catch {}
  return { written: 0, parked, proven: false };
}
export const persistentStore={
 getItem(key){
  if(offlineViewer)return memory.get(key)??null;
  if(blockedForViewer(key))return null;
  try{const v=localStorage.getItem(key);if(v!==null)return v;}catch{}
  try{const v=sqlite()?.getItem?.(key);if(v!==null&&v!==undefined){try{localStorage.setItem(key,v);}catch{}return v;}}catch{}
  return memory.get(key)??null;
 },
 setItem(key,value){
  const text=String(value);
  if(offlineViewer){memory.set(key,text);if(offlineNative&&canPostKey(key))void offlineNative.setItem(key,text).catch(()=>{});if(viewerContext)tell({type:'store',key,value:text});return;}
  const previous=persistentStore.getItem(key);
  try{localStorage.setItem(key,text);}catch{}
  try{sqlite()?.setItem?.(key,text);}catch{}
  memory.set(key,text);
  recordOfflineOwnership(key,previous,text);
 },
 entries(){return durableEntries();},
 removeItem(key){
  if(offlineViewer){memory.delete(key);if(offlineNative&&canPostKey(key))void offlineNative.removeItem(key).catch(()=>{});if(viewerContext)tell({type:'remove',key});return;}
  const previous=persistentStore.getItem(key);
  try{localStorage.removeItem(key);}catch{}
  try{sqlite()?.removeItem?.(key);}catch{}
  memory.delete(key);
  forgetOfflineOwnership(key,previous);
 }
};
export const tabStorage={
 getItem(key){
  if(!offlineViewer){
   if(blockedForViewer(key))return null;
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
   try{localStorage.setItem(key,text);}catch{}
   try{sqlite()?.setItem?.(key,text);}catch{}
   recordOfflineOwnership(key,previous,text);
   return;
  }
  memory.set(key,text);if(offlineNative&&canPostKey(key))void offlineNative.setItem(key,text).catch(()=>{});if(viewerContext)tell({type:'store',key,value:text});
 },
 removeItem(key){
  if(!offlineViewer){
   const previous=tabStorage.getItem(key);
   try{sessionStorage.removeItem(key);}catch{}
   // tabStorage also mirrors into durable storage, so a delete of the account's own
   // record must remove the durable copy as well (never another account's one).
   if(!blockedForViewer(key))try{localStorage.removeItem(key);}catch{}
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
export const appRoot=new URL(fragment,cabinetPageURL);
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
