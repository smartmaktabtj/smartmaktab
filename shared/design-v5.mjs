/* Production adapter for the supplied v5 design. No prototype data, auth or API. */
import {smIcon} from './sm-icons.mjs';
import {openDocumentEditorModal} from './doc-word-editor.mjs';
import {escapeHtml,sanitizeDocHtml} from './doc-template-engine.mjs';

export function mountDesignV5({article,views,school,store}){
 const $=id=>document.getElementById(id);
 const word=(tg,ru)=>document.documentElement.lang==='ru'?ru:tg;
 const make=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};
 document.documentElement.dataset.smDesign='v5';
 // Retain the original bookshelf/folder nodes and listeners, but open them as a real
 // view rather than duplicating them beside the library portal on the home screen.
 const personal=make('section','section sm-screen');personal.id='smPersonalLibraryPanel';
 const personalTitle=make('h2');
 personal.append(personalTitle);
 const center=$('smHomeCenterCol');if(center)personal.append(center);
 article.append(personal);
 const libraryButton=make('button','theme-toggle sm-v5-library-button');
 libraryButton.id='smPersonalLibraryToggle';libraryButton.type='button';libraryButton.setAttribute('aria-controls',personal.id);
 libraryButton.addEventListener('click',()=>views.open(personal.id,libraryButton));
 $('smQuickSearchBtn')?.before(libraryButton);

 const right=$('smHomeRightCol');
 const moduleTitle=make('h2','sm-v5-modules-title');
 const moduleLabel=make('b'),moduleCount=make('span');moduleTitle.append(moduleLabel,moduleCount);
 const greeting=make('section','sm-v5-greeting');
 const greetName=make('h2'),greetDate=make('p'),greetArt=make('span','sm-v5-greeting-deco');
 greetArt.setAttribute('aria-hidden','true');greetArt.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 21V8l9-5 9 5v13"/><path d="M9 21v-6h6v6"/></svg>';
 greeting.append(greetName,greetDate,greetArt);
 right?.prepend(greeting,moduleTitle);
 const phoneLayout=window.matchMedia('(max-width:960px)');
 const placeAliya=()=>{const tile=$('smAliyaModuleCard');if(!tile)return;if(phoneLayout.matches)moduleTitle.before(tile);else $('smMainModules')?.prepend(tile);};
 const switchLabel=document.querySelector('.workspace-switch');
 const switchAnchor=document.createComment('v5 workspace switch position');
 if(switchLabel)switchLabel.before(switchAnchor);
 const placeSwitcher=()=>{
  if(!switchLabel)return;
  if(phoneLayout.matches){switchLabel.dataset.profGroup='account';switchLabel.hidden=!document.querySelector('[data-profile-tab="settings"][aria-selected="true"]');$('workspaceSettings')?.append(switchLabel);}
  else{switchLabel.removeAttribute('data-prof-group');switchLabel.hidden=false;switchAnchor.after(switchLabel);}
 };
 phoneLayout.addEventListener('change',()=>{placeAliya();placeSwitcher();});placeAliya();placeSwitcher();
 const summary=make('section','sm-v5-card');summary.id='smV5Metrics';
 const summaryTitle=make('h3'),summaryGrid=make('div','sm-v5-metrics-grid'),summaryNote=make('p');
 const metrics=[
  {panel:'smStudentsPanel',index:0,tg:'Хонандагон',ru:'Ученики'},
  {panel:'smTeacherWorkloadPanel',index:0,tg:'Омӯзгорон дар рӯйхат',ru:'Учителя в списке'},
  {panel:'smTeacherWorkloadPanel',index:1,tg:'Соат / ҳафта',ru:'Часов / неделя'},
  {panel:'smStudentsPanel',index:3,tg:'Синфҳо',ru:'Классы'},
 ].filter(item=>$(item.panel));
 const metricNodes=metrics.map(item=>{
  const box=make('div','sm-v5-metric'),label=make('span'),value=make('b','','—');
  box.append(label,value);summaryGrid.append(box);return {...item,label,value};
 });
 summary.append(summaryTitle,summaryGrid,summaryNote);
 if(metrics.length)right?.append(summary);
 const tasks=make('section','sm-v5-card');tasks.id='smV5Tasks';
 const tasksTitle=make('h3'),tasksText=make('p'),tasksButton=make('button');tasksButton.type='button';
 tasksButton.addEventListener('click',()=>$('smBellBtn')?.click());
 tasks.append(tasksTitle,tasksText,tasksButton);right?.append(tasks);

 document.addEventListener('sm:new-blank-document',()=>{
  const title=word('Ҳуҷҷати нав','Новый документ');
  openDocumentEditorModal({
   title,initialHtml:'<p><br></p>',editMode:'full',cabinetId:article.dataset.cabinetId,orgId:school?.()?.id||'',
   localOnly:true,localNote:word('Сабт — боргирии файли HTML ба дастгоҳ; Чоп — коғаз ё PDF. Ба сервер фиристода намешавад.','Сохранить — скачать HTML на устройство; печать — на бумагу или в PDF. На сервер не отправляется.'),
   onSave:async({html})=>{
    const blob=new Blob([`<!doctype html><html lang="tg"><meta charset="utf-8"><title>${escapeHtml(title)}</title><body>${sanitizeDocHtml(html)}</body></html>`],{type:'text/html;charset=utf-8'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='SmartMaktab-document.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
    return {};
   },
  });
 });

 const footer=make('footer','sm-v5-footer no-print');
 const connection=make('span','sm-v5-connection'),edition=make('span','','SmartMaktab · Web'),credit=make('span','sm-v5-credit');
 credit.textContent='© Парвиз Шарипов';footer.append(connection,edition,credit);
 $('smMobileBottomBar')?.after(footer);
 const updateConnection=()=>{
  // navigator.onLine is a connection hint, not a claim that the server is healthy.
  const offline=navigator.onLine===false;connection.dataset.offline=String(offline);
  connection.textContent=offline?word('Бе шабака','Без сети'):word('Шабака пайваст','Сеть подключена');
 };
 window.addEventListener('online',updateConnection);window.addEventListener('offline',updateConnection);

 // Present the real signed-in identity. Never import the prototype's person/school.
 function syncIdentity(){
  let profile=null;try{profile=JSON.parse(store?.getItem('smartmaktab.profile.v1')||'null');}catch{}
  const name=String(profile?.fullName||[profile?.person?.last,profile?.person?.first].filter(Boolean).join(' ')||word('Корбар','Пользователь'));
  const initials=name.trim().split(/\s+/).slice(0,2).map(x=>[...x][0]||'').join('').toUpperCase();
  const role=document.querySelector('header.top h1.crumb')?.textContent?.trim()||'';
  const trigger=$('workspaceSettingsToggle');
  if(trigger){
   const avatar=make('span','sm-v5-header-avatar',initials);avatar.setAttribute('aria-hidden','true');
   const person=make('span','sm-v5-header-person');person.setAttribute('aria-hidden','true');
   person.append(make('b','',name),make('small','',role));
   trigger.replaceChildren(avatar,person);trigger.setAttribute('aria-label',word('Профил','Профиль'));trigger.title=word('Профил ва танзимот','Профиль и настройки');
  }
  greetName.textContent=word(`Салом, ${profile?.person?.first||name.split(' ')[0]}!`,`Здравствуйте, ${profile?.person?.first||name.split(' ')[0]}!`);
  const now=new Date();
  const tajikDate=`${['Якшанбе','Душанбе','Сешанбе','Чоршанбе','Панҷшанбе','Ҷумъа','Шанбе'][now.getDay()]}, ${now.getDate()} ${['январ','феврал','март','апрел','май','июн','июл','август','сентябр','октябр','ноябр','декабр'][now.getMonth()]}`;
  greetDate.textContent=[document.documentElement.lang==='ru'?now.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'}):tajikDate,school?.()?.name].filter(Boolean).join(' · ');
 }
 function sync(){
  personalTitle.textContent=word('Китобҳои ман ва папкаҳо','Мои книги и папки');
  libraryButton.innerHTML=`${smIcon('bookOpen',16)}<span>${word('Китобҳои ман','Мои книги')}</span>`;
  moduleLabel.textContent=word('Бахшҳои корӣ','Рабочие разделы');
  moduleCount.textContent=String(($('smMainModules')?.querySelectorAll('button').length||0)+(phoneLayout.matches?1:0));
  summaryTitle.textContent=word('Нишондиҳандаҳои асосӣ','Основные показатели');
  summaryNote.textContent=word('Аз феҳристҳои дастраси ҳамин утоқ.','Из доступных реестров этого кабинета.');
  for(const metric of metricNodes)metric.label.textContent=word(metric.tg,metric.ru);
  tasksTitle.textContent=word('Вазифаҳои наздик','Ближайшие задачи');
  tasksText.textContent=word('Дархостҳо ва амалҳои интизор дар огоҳиномаҳо.','Заявки и ожидающие действия — в уведомлениях.');
  tasksButton.textContent=word('Дидани огоҳиномаҳо →','Посмотреть уведомления →');
  updateConnection();syncIdentity();syncMetrics();decorateTables();
 }
 function syncMetrics(){
  for(const metric of metricNodes){
   const source=$(metric.panel)?.querySelectorAll('.sm-p2-kpi b')[metric.index];
   const value=source?.textContent?.trim()||'—';
   if(metric.value.textContent!==value)metric.value.textContent=value;
  }
 }
 // v5 phone cards reuse the actual table controls; no second form, no cloned IDs.
 function decorateTables(){
  for(const panelId of ['smStudentsPanel','smTeacherWorkloadPanel','smUsersPanel']){
   for(const table of $(panelId)?.querySelectorAll('table')||[]){
    table.classList.add('sm-v5-card-table');
    const headings=[...table.querySelectorAll('thead tr:first-child th')].map(th=>th.textContent.trim());
    for(const row of table.querySelectorAll('tbody tr')){
     if(row.cells.length!==headings.length)continue;
     [...row.cells].forEach((cell,index)=>{if(cell.dataset.label!==headings[index])cell.dataset.label=headings[index];});
    }
   }
  }
 }
 // Only watch the source panels, not the summary we write into, to avoid render loops.
 let scheduled=false;
 const refresh=()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;syncMetrics();decorateTables();});};
 const observer=new MutationObserver(refresh);
 for(const id of ['smStudentsPanel','smTeacherWorkloadPanel','smUsersPanel'])if($(id))observer.observe($(id),{childList:true,subtree:true,characterData:true});
 document.addEventListener('cabinet:language',sync);
 document.addEventListener('cabinet:school',sync);
 document.addEventListener('sm:cloud-context-changed',sync);
 // Core sync updates the profile trigger on navigation; repaint only its identity.
 new MutationObserver(()=>syncIdentity()).observe(article,{attributes:true,attributeFilter:['data-sm-screen']});
 document.addEventListener('sm:v5-identity-updated',syncIdentity);
 // Mobile needs theme access too; the desktop header control remains the source of truth.
 const themeButton=make('button','button alt sm-v5-profile-theme');themeButton.type='button';
 themeButton.innerHTML=`${smIcon('moon',16)}<span>${word('Реҷаи рӯзона / шабона','Светлая / тёмная тема')}</span>`;
 themeButton.dataset.profGroup='account';
 themeButton.addEventListener('click',()=>$('themeToggle')?.click());
 $('workspaceSettings')?.append(themeButton);
 sync();
 return {syncIdentity,openLibrary:trigger=>views.open(personal.id,trigger)};
}
