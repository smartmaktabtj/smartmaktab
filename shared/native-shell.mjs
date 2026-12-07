import {smIcon} from './sm-icons.mjs';
const bridge=globalThis.SmartMaktabAndroid;
let pending=null,saving=false;
if(bridge)bridge.onmessage=event=>{if(pending){const done=pending;pending=null;done(event.data);}};
function send(args,timeout=15000){
 if(!bridge||pending)return Promise.reject(new Error('Native bridge unavailable'));
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{pending=null;reject(new Error('Native bridge timeout'));},timeout);
  pending=value=>{clearTimeout(timer);if(value==='ok'||value==='cancel')resolve(value);else reject(new Error('Native bridge request failed'));};
  try{bridge.postMessage(JSON.stringify(args));}catch(error){clearTimeout(timer);pending=null;reject(error);}
 });
}
export function canNativeSave(){return !!bridge;}
export async function nativeSave(blob,name){
 if(!bridge||saving)throw new Error('Save already in progress');saving=true;
 try{
  await send({action:'begin',name,size:blob.size});
  for(let offset=0;offset<blob.size;offset+=65536){const bytes=new Uint8Array(await blob.slice(offset,offset+65536).arrayBuffer());let text='';for(let i=0;i<bytes.length;i+=4096)text+=String.fromCharCode(...bytes.subarray(i,i+4096));await send({action:'chunk',chunk:btoa(text)});}
  return await send({action:'finish'},180000);
 }catch(error){if(!pending)await send({action:'abort'}).catch(()=>{});throw error;}
 finally{saving=false;}
}
function attachDropdown(details,menu){
 const position=()=>{
  if(!details.open)return;
  menu.style.transform='';
  const rect=menu.getBoundingClientRect();
  const pad=10,maxRight=document.documentElement.clientWidth-pad;
  let dx=0;
  if(rect.left<pad)dx=pad-rect.left;
  else if(rect.right>maxRight)dx=maxRight-rect.right;
  if(dx)menu.style.transform=`translateX(${Math.round(dx)}px)`;
 };
 details.addEventListener('toggle',()=>{
  if(!details.open)return;
  for(const other of document.querySelectorAll('details.sm-native-files[open]'))if(other!==details)other.open=false;
  position();
 });
 window.addEventListener('resize',position);
 document.addEventListener('click',event=>{if(details.open&&!details.contains(event.target))details.open=false;});
}
globalThis.smartMaktabBack=()=>{
 const openMenu=document.querySelector('details.sm-native-files[open]');
 if(openMenu){openMenu.open=false;return true;}
 const mobSidebar=document.querySelector('.sm-workspace-shell.sm-doc-mobile-open');
 if(mobSidebar){
  const closeBtn=mobSidebar.querySelector('.sm-doc-mobile-close');
  if(closeBtn)closeBtn.click();else mobSidebar.classList.remove('sm-doc-mobile-open');
  return true;
 }
 const bellPop=document.getElementById('smBellPopover');
 if(bellPop&&!bellPop.hidden){
  document.dispatchEvent(new CustomEvent('sm:close-bell-popover'));
  return true;
 }
 if(typeof globalThis.__smCloseReaderModal==='function'){
  globalThis.__smCloseReaderModal();
  return true;
 }
 if(!document.dispatchEvent(new Event('sm:native-back',{cancelable:true})))return true;
 const openDialogs=[...document.querySelectorAll('dialog[open]')];
 if(openDialogs.length){
  const topDlg=openDialogs[openDialogs.length-1];
  try{topDlg.close();}catch{topDlg.removeAttribute('open');}
  return true;
 }
 return false;
};

export function setupUnifiedUpdateMenu(anchor){
 if(!anchor)return null;
 const win=globalThis.SmartMaktabWindows;
 const details=document.createElement('details');
 details.className='sm-native-files';
 details.id='cabinetUpdateMenu';
 const summary=document.createElement('summary');
 summary.className='theme-toggle sm-upd-trigger';
 summary.id='cabinetUpdateTrigger';
 summary.title='Навсозӣ';
 summary.setAttribute('aria-label','Навсозӣ');
 const icon=document.createElement('span');
 icon.setAttribute('aria-hidden','true');
 icon.style.display='inline-flex';
 icon.innerHTML=smIcon('refresh',16);
 const dot=document.createElement('span');
 dot.className='sm-upd-badge';
 dot.id='cabinetUpdateDot';
 dot.hidden=true;
 summary.append(icon,dot);

 const menu=document.createElement('div');
 const appUpdate=document.createElement('button');
 const downloadWin=document.createElement('button');
 const downloadOffline=document.createElement('button');
 const status=document.createElement('p');
 status.className='small';
 status.hidden=true;
 status.style.margin='2px 4px 0';
 appUpdate.type='button';
 appUpdate.className='button alt';
 appUpdate.innerHTML=`${smIcon('refresh',15)}<span>Навсозии барнома</span>`;
 downloadWin.type='button';
 downloadWin.className='button alt';
 downloadWin.innerHTML=`${smIcon('download',15)}<span>Боргирӣ барои Windows (.exe)</span>`;
 downloadOffline.type='button';
 downloadOffline.className='button alt';
 downloadOffline.innerHTML=`${smIcon('download',15)}<span>Омодасозии бастаи навсозӣ</span>`;
 downloadOffline.hidden=!bridge&&!win?.downloadRelease;
 menu.append(appUpdate,downloadWin,downloadOffline,status);
 const progress=document.createElement('div');
 progress.hidden=true;
 progress.setAttribute('role','status');
 Object.assign(progress.style,{position:'fixed',right:'12px',bottom:'12px',zIndex:'9999',padding:'10px',background:'#e8f5ed',color:'#18372c',border:'1px solid #86ae98',borderRadius:'8px'});
 document.body.append(progress);
 win?.onDownloadProgress?.(({percent})=>{progress.hidden=false;progress.textContent=`Боргирӣ: ${percent}%`;});
 async function windowsDownload(kind){
  progress.hidden=false;progress.textContent='Омодагӣ ба боргирӣ...';
  const result=await win.downloadRelease(kind).catch(()=>({status:'failed'}));
  progress.textContent=result.status==='saved'?'EXE захира шуд.':result.status==='staged'?(result.exportFailed?'Баста санҷида шуд, аммо файлҳо захира нашуданд. Ҷузвдони дигарро интихоб кунед.':result.exported?'Баста санҷида шуд; ZIP ва SIG низ захира шуданд.':result.selected?'Бастаи имзошуда санҷида ва барои истифодаи ояндаи офлайн омода шуд; худкор оғоз намешавад.':'Баста санҷида ва захира шуд, вале интихоб нашуд.'):result.status==='cancelled'?'Боргирӣ бекор шуд.':'Боргирӣ ё санҷиш ноком шуд.';
 }
 downloadOffline.addEventListener('click',()=>{
  details.open=false;
  if(bridge)void send({action:'downloadOfflineWindowsForSync',lang:'tg'}).catch(()=>{});
  else if(win?.downloadRelease)void windowsDownload('offline');
 });
 details.append(summary,menu);
 if(anchor.classList?.contains('actions'))anchor.append(details);
 else anchor.before(details);
 const phoneSync=typeof globalThis.SmartMaktabPhoneTransfer?.exchangeDirectDocSync==='function';
 const desktopSync=Boolean(win?.startDirectDocSync||globalThis.SmartMaktabOffline?.startDirectDocSync);
 if(phoneSync||desktopSync){
  const syncShortcut=document.createElement('button');
  syncShortcut.type='button';syncShortcut.id='cabinetDirectSyncTrigger';
  syncShortcut.className='theme-toggle sm-direct-sync-trigger';
  const syncShortcutLabel=document.createElement('span');
  const syncShortcutIcon=document.createElement('span');
  syncShortcutIcon.setAttribute('aria-hidden','true');
  syncShortcutIcon.innerHTML=smIcon('smartphone',16);
  const updateSyncShortcutLabel=()=>{
   const isRussian=String(document.documentElement.lang||'').toLowerCase().startsWith('ru');
   syncShortcutLabel.textContent=isRussian?'Синхронизация':'Ҳамоҳангсозӣ';
   syncShortcut.title=syncShortcutLabel.textContent;
   syncShortcut.setAttribute('aria-label',`${syncShortcutLabel.textContent} / Ҳамоҳангсозӣ`);
  };
  syncShortcut.append(syncShortcutIcon,syncShortcutLabel);
  updateSyncShortcutLabel();
  document.addEventListener('cabinet:language',updateSyncShortcutLabel);
  syncShortcut.addEventListener('click',()=>document.dispatchEvent(new CustomEvent('sm:launch-direct-sync')));
  details.after(syncShortcut);
 }
 attachDropdown(details,menu);

 appUpdate.addEventListener('click',async()=>{
  details.open=false;
  if(win?.checkAppRelease){
   const res=await win.checkAppRelease().catch(()=>({status:'network'}));
   if(res?.status==='available'&&res.downloadUrl){
    if(win.downloadRelease) await windowsDownload('exe');
    else await win.openAppDownload(res.downloadUrl).catch(()=>{});
    return;
   }
   status.hidden=false;
   status.textContent=res?.status==='up-to-date'
    ?`Нусхаи навтарин (${res.currentVersion}) насб аст.`
    :'Санҷиш имконнопазир (интернет лозим).';
   details.open=true;
   return;
  }
  try{
   const regs=await navigator.serviceWorker?.getRegistrations?.();
   if(regs)await Promise.all(regs.map(r=>r.unregister()));
   const keys=await globalThis.caches?.keys?.();
   if(keys)await Promise.all(keys.map(k=>caches.delete(k)));
  }catch{}
  document.documentElement.classList.remove('sm-workspace-ready');
  location.reload();
 });

 downloadWin.addEventListener('click',()=>{
  details.open=false;
  if(bridge){void send({action:'downloadWindows',lang:'tg'}).catch(()=>{});return;}
  if(win?.downloadRelease){void windowsDownload('exe');return;}
  const url='https://github.com/smartmaktabtj/smartmaktab/releases/latest';
  if(win?.openAppDownload)void win.openAppDownload('https://github.com/smartmaktabtj/smartmaktab/releases').catch(()=>{});
  else window.open(url,'_blank','noopener');
 });

 if(win?.checkAppRelease){
  void win.checkAppRelease().then(r=>{if(r?.status==='available')dot.hidden=false;}).catch(()=>{});
 }

 return {dot};
}
export function setupNativePrograms(anchor){return setupUnifiedUpdateMenu(anchor);}
