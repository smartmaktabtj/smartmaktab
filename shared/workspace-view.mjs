import {smIcon,SM_ICON_PATHS} from './sm-icons.mjs';
let workspace;
export const openWorkspaceView=(id,trigger)=>workspace?.open(id,trigger);
export const closeWorkspaceView=id=>workspace?.close(id);
export const closeAllWorkspaceViews=()=>workspace?.closeAll();
export const addWorkspaceShortcut=(id,ru,tg,icon)=>workspace?.shortcut(id,ru,tg,icon);

export function initWorkspaceViews(article){
 const frame=article.closest('main');
 const nav=document.createElement('nav');nav.className='sm-shortcuts no-print';
 const bar=document.createElement('header');bar.className='sm-view-bar no-print';bar.hidden=true;
 const back=document.createElement('button'),sectionName=document.createElement('span');back.type='button';back.className='button alt';bar.append(back,sectionName);frame.before(bar);
 const anchor=article.querySelector('#smMainModules')||article.querySelector('#accountVerificationBanner')||article.querySelector('#licenseGateBanner');
 if(anchor)anchor.after(nav);else article.prepend(nav);
 const shortcuts=[];let stack=[];
 const idOf=()=>stack.at(-1)?.id??'';
 const words=(ru,tg)=>document.documentElement.lang==='tg'?tg:ru;
 const displayTitle=panel=>panel?.querySelector('h2,h3')?.textContent.trim()??'';
 function refresh(){
  const id=idOf();
  back.replaceChildren();
  const backIco=document.createElement('span');backIco.style.display='inline-flex';backIco.innerHTML=smIcon('arrowLeft',15);
  const backTxt=document.createElement('span');backTxt.textContent=words('Назад','Бозгашт');
  back.append(backIco,backTxt);
  nav.setAttribute('aria-label',words('Разделы кабинета','Бахшҳои утоқи корӣ'));
  sectionName.textContent=id?displayTitle(document.getElementById(id)):'';
  for(const {button,ru,tg,icon} of shortcuts){
   button.replaceChildren();
   const icoSpan=document.createElement('span');icoSpan.style.display='inline-flex';
   icoSpan.innerHTML=smIcon(SM_ICON_PATHS[icon]?icon:'clipboard',16);
   const txtSpan=document.createElement('span');txtSpan.textContent=words(ru,tg);
   button.append(icoSpan,txtSpan);
  }
 }
 function show(focus){
  while(stack.length){const target=document.getElementById(idOf());if(target&&!target.closest('[hidden]'))break;stack.pop();}
  const id=idOf(),panel=document.getElementById(id);article.dataset.smScreen=id;
  article.querySelectorAll('.sm-screen-current,.sm-preview-parent,.sm-preview-content').forEach(el=>el.classList.remove('sm-screen-current','sm-preview-parent','sm-preview-content'));
  if(panel){let root=panel;while(root.parentElement!==article)root=root.parentElement;root.classList.add('sm-screen-current');if(panel!==root&&panel.matches('.print-card')){panel.parentElement.classList.add('sm-preview-parent');panel.classList.add('sm-preview-content');}}
  bar.hidden=!panel;frame.scrollTop=0;
  refresh();
  if(focus){
   const target=panel?.querySelector('h2,h3')??document.querySelector('#smMainModules button, .sm-shortcuts button');
   if(target){if(!target.matches('button'))target.tabIndex=-1;target.focus({preventScroll:true});}
  }
 }
 function open(id,trigger=document.activeElement,{replace=false,focus=true}={}){
  let target=document.getElementById(id);if(!target||!article.contains(target))return false;
  if(target.hidden){if(['directorPlanPanel','libraryPlanPanel','libraryLoans'].includes(id))return open('workspaceSettings',trigger,{replace,focus});return false;}
  target.classList.add('sm-screen');
  if(idOf()===id)return true;
  const previous=stack.findIndex(s=>s.id===id);
  if(previous!==-1)stack=stack.slice(0,previous+1);
  else{if(replace)stack=[];stack.push({id,trigger});}
  show(focus);return true;
 }
 function close(id=idOf()){
  if(!id||id!==idOf())return false;
  const {trigger}=stack.pop();show(false);
  if(trigger?.isConnected&&trigger.getClientRects().length)trigger.focus({preventScroll:true});else (stack.length?back:(document.querySelector('#smMainModules button')??nav.querySelector('button')))?.focus({preventScroll:true});
  return true;
 }
 function closeAll(){
  if(!stack.length)return false;
  stack=[];show(false);
  return true;
 }
 function shortcut(id,ru,tg,icon='▤'){
  const target=document.getElementById(id);if(!target||!article.contains(target))return;
  target.classList.add('sm-screen');
  const button=document.createElement('button');button.type='button';button.className='sm-shortcut';button.dataset.openView=id;button.setAttribute('aria-controls',id);nav.append(button);
  shortcuts.push({button,id,ru,tg,icon});button.addEventListener('click',()=>open(id,button));refresh();
 }
 back.addEventListener('click',()=>close());
 document.addEventListener('sm:native-back',event=>{if(!event.defaultPrevented&&!document.querySelector('dialog[open]')&&close())event.preventDefault();});
 document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('dialog[open]'))return;
  const print=document.querySelector('.sm-target-print');if(document.body.classList.contains('sm-print-preview')&&print){print.querySelector('[data-normal-label]')?.click();return;}
  if(close())event.preventDefault();
 });
 new MutationObserver(()=>{const id=idOf();if(id){const target=document.getElementById(id);if(!target||target.closest('[hidden]'))close(id);}}).observe(article,{subtree:true,attributes:true,attributeFilter:['hidden'],childList:true});
 document.addEventListener('cabinet:language',refresh);
 article.closest('.layout').classList.add('sm-app-layout');
 workspace={open,close,closeAll,shortcut,refresh,current:idOf};show(false);return workspace;
}
