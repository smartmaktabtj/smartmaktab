/* Production adapter for the supplied v5 design. No prototype data, auth or API. */
import {smIcon} from './sm-icons.mjs';
import {appRoot} from './cabinet-runtime.mjs';
import {openKitobkhonaNewsModal} from './kitobkhona-feed-hub.mjs';
import {mountV5Panels} from './design-v5-panels.mjs';
import {openDocumentEditorModal} from './doc-word-editor.mjs';
import {escapeHtml,sanitizeDocHtml} from './doc-template-engine.mjs';
import {smPrompt} from './sm-dialog.mjs';

export function mountDesignV5({article,views,school,store}){
 const $=id=>document.getElementById(id);
 const word=(tg,ru)=>document.documentElement.lang==='ru'?ru:tg;
 const make=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};
 document.documentElement.dataset.smDesign='v5';
 // Keep the real shelf in the remembered documents tab. Optional expansion
 // reuses the same node; never clone data-bound books or their handlers.
 const personal=make('section','section sm-screen');personal.id='smPersonalLibraryPanel';
 const personalTitle=make('h2');
 personal.append(personalTitle);
 const center=$('smHomeCenterCol');
 const openBooks=()=>window.__smDocSidebarApi?.openBooks?.();
 const context=document.querySelector('header.top .teacher-context');
 if(context){
  const details=make('div','sm-v5-context-details');
  const role=context.querySelector('h1.crumb'),badge=$('workspaceSchool');
  if(role)details.append(role);if(badge)details.append(badge);context.append(details);
 }
 article.append(personal);
 const libraryButton=make('button','theme-toggle sm-v5-library-button');
 libraryButton.id='smPersonalLibraryToggle';libraryButton.type='button';libraryButton.setAttribute('aria-controls','smDocSidebar');
 libraryButton.addEventListener('click',()=>{views.closeAll?.();openBooks();});
 $('smQuickSearchBtn')?.before(libraryButton);
 const booksHeading=make('div','sm-v5-books-heading'),booksTitle=make('h2'),booksExpand=make('button');booksExpand.type='button';
 booksExpand.innerHTML=smIcon('maximize',15);booksExpand.setAttribute('aria-label',word('Китобҳои ман — васеъ кардан','Мои книги — развернуть'));
 booksExpand.addEventListener('click',()=>views.open(personal.id,booksExpand));booksHeading.append(booksTitle,booksExpand);center?.prepend(booksHeading);

 const right=$('smHomeRightCol');
 const moduleTitle=make('h2','sm-v5-modules-title');
 const moduleLabel=make('b'),moduleCount=make('span');moduleTitle.append(moduleLabel,moduleCount);
 const greeting=make('section','sm-v5-greeting');
 const greetName=make('h2'),greetDate=make('p'),greetArt=make('span','sm-v5-greeting-deco');
 greetArt.setAttribute('aria-hidden','true');greetArt.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 21V8l9-5 9 5v13"/><path d="M9 21v-6h6v6"/></svg>';
 greeting.append(greetName,greetDate,greetArt);
 right?.prepend(greeting,moduleTitle);
 const phoneLayout=window.matchMedia('(max-width:960px)');
 const placeBooks=()=>{if(!center)return;if(views.current()===personal.id)personal.append(center);else $('smDocBooksHost')?.append(center);};
 phoneLayout.addEventListener('change',placeBooks);
 new MutationObserver(placeBooks).observe(article,{attributes:true,attributeFilter:['data-sm-screen']});placeBooks();
 const placeAliya=()=>{const tile=$('smAliyaModuleCard');if(!tile)return;if(phoneLayout.matches)moduleTitle.before(tile);else $('smMainModules')?.prepend(tile);};
 const switchLabel=document.querySelector('.workspace-switch');
 const switchAnchor=document.createComment('v5 workspace switch position');
 if(switchLabel)switchLabel.before(switchAnchor);
 const placeSwitcher=()=>{
  if(!switchLabel)return;
  if(phoneLayout.matches){switchLabel.dataset.profGroup='account';switchLabel.hidden=!document.querySelector('[data-profile-tab="settings"][aria-selected="true"]');$('workspaceSettings')?.append(switchLabel);}
  else{switchLabel.removeAttribute('data-prof-group');switchLabel.hidden=false;switchAnchor.after(switchLabel);}
 };
 phoneLayout.addEventListener('change',()=>{placeAliya();placeSwitcher();placeHomeNewDoc();});placeAliya();placeSwitcher();
 // ---------------------------------------------------------------------------
 // Work mode / Library mode. The default is the existing Home with everything in place;
 // these are an addition, not a replacement, and the choice is remembered per cabinet.
 // ---------------------------------------------------------------------------
 // Both cabinets build Home at different moments, so the boxes are looked up when the mode is
 // rendered, not when this module runs. `remember` keeps the original place of a node the
 // first time we move it, so work mode can put it back exactly where it was.
 const restorable=[];
 const remember=node=>{if(!node)return;if(restorable.some(item=>item.node===node))return;restorable.push({node,parent:node.parentElement,next:node.nextElementSibling});};
 const homeModeKey=`smartmaktab.ui.home_mode.v1.${article.dataset.cabinetId||''}`;
 let homeMode='work';
 try{const saved=localStorage.getItem(homeModeKey);if(saved==='library')homeMode='library';}catch{}
 const modeSwitch=make('div','sm-v5-mode-switch');
 modeSwitch.setAttribute('role','group');
 modeSwitch.setAttribute('aria-label',word('Реҷаи саҳифаи асосӣ','Режим главной страницы'));
 const modeWork=make('button','sm-v5-mode-btn',word('Реҷаи корӣ','Рабочий режим'));modeWork.type='button';
 const modeLibrary=make('button','sm-v5-mode-btn',word('Реҷаи китобхона','Режим библиотеки'));modeLibrary.type='button';
 modeSwitch.append(modeWork,modeLibrary);
 function renderHomeMode(){
  const library=homeMode==='library';
  modeWork.setAttribute('aria-pressed',String(!library));
  modeLibrary.setAttribute('aria-pressed',String(library));
  article.classList.toggle('sm-v5-home-library',library);
  document.documentElement.classList.toggle('sm-v5-home-library',library);
  const homeSplit=$('smHomeSplitGrid'),homeRight=$('smHomeRightCol');
  // The switch sits under the greeting in the right column, and the portal sits in the left
  // column; library mode hides both. So the working state is "phone": nothing is moved and
  // the existing phone Home stays exactly as it is.
  const active=library&&!phoneLayout.matches;
  if(!active){
   for(const item of restorable){
    if(item.parent&&item.node.parentElement!==item.parent)item.parent.insertBefore(item.node,item.next?item.next.parentElement===item.parent?item.next:null:null);
   }
   if(homeRight&&modeSwitch.parentElement!==homeRight)greeting.after(modeSwitch);
   return;
  }
  // The split grid is the one box that stays in place and is never hidden, so both the
  // portal and the switch move into it: the switch first, the portal filling the rest.
  if(!homeSplit)return;
  const portal=$('smKitobkhonaHub');
  if(portal&&portal.parentElement!==homeSplit){remember(portal);homeSplit.append(portal);}
  if(modeSwitch.parentElement!==homeSplit)homeSplit.prepend(modeSwitch);
 }
 function setHomeMode(next,{persist=true}={}){
  homeMode=next==='library'?'library':'work';
  if(persist)try{localStorage.setItem(homeModeKey,homeMode);}catch{}
  renderHomeMode();
  document.dispatchEvent(new CustomEvent('sm:home-mode-changed',{detail:{mode:homeMode}}));
 }
 modeWork.addEventListener('click',()=>setHomeMode('work'));
 modeLibrary.addEventListener('click',()=>setHomeMode('library'));
 phoneLayout.addEventListener('change',renderHomeMode);
 document.addEventListener('sm:doc-sidebar-state',()=>renderHomeMode());
 // The switch lives under the greeting, before the rest of Home.
 greeting.after(modeSwitch);

 // The drawer's "Ҳуҷҷати нав" button is inside the drawer, and a phone lands on Home with the
 // drawer closed. This is the same event, not a second implementation.
 const homeNewDoc=make('button','sm-v5-home-new-doc');homeNewDoc.type='button';
 homeNewDoc.innerHTML=`${smIcon('plus',15)}<span>${word('Ҳуҷҷати нав','Новый документ')}</span>`;
 homeNewDoc.addEventListener('click',()=>document.dispatchEvent(new CustomEvent('sm:new-blank-document')));
 const placeHomeNewDoc=()=>{if(!phoneLayout.matches){homeNewDoc.remove();return;}if(!homeNewDoc.isConnected)greeting.after(homeNewDoc);};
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
 const homeSubscription=make('button','sm-v5-home-sub');homeSubscription.type='button';
 homeSubscription.addEventListener('click',()=>$('smProfSubBtn')?.click());right?.append(homeSubscription);
 const copySubscription=()=>{const source=$('smProfSubBtn');if(!source)return;homeSubscription.replaceChildren(...[...source.children].map(n=>n.cloneNode(true)));homeSubscription.disabled=source.disabled;};
 if($('smProfSubBtn'))new MutationObserver(copySubscription).observe($('smProfSubBtn'),{childList:true,subtree:true,characterData:true});copySubscription();


 // v5 phone home has news cards, not a cropped desktop portal. Keep the
 // original portal iframe intact and move that same node to its own phone page.
 const portalPanel=make('section','section sm-screen');portalPanel.id='smV5KitobkhonaPanel';
 portalPanel.append(make('h2','','Китобхона'));
 article.append(portalPanel);
 const portal=$('smKitobkhonaHub'),portalAnchor=document.createComment('v5 desktop library position');if(portal)portal.before(portalAnchor);
 const placePortal=()=>{if(!portal)return;if(phoneLayout.matches||views.current()===portalPanel.id)portalPanel.append(portal);else portalAnchor.after(portal);};
 phoneLayout.addEventListener('change',placePortal);
 new MutationObserver(placePortal).observe(article,{attributes:true,attributeFilter:['data-sm-screen']});placePortal();
 const phoneNews=make('section','sm-v5-phone-news');
 const newsHead=make('div','sm-v5-news-heading'),newsTitle=make('h3','','Китобхона'),allNews=make('button','',word('Ҳама →','Все →'));
 allNews.type='button';allNews.addEventListener('click',()=>views.open(portalPanel.id,allNews));newsHead.append(newsTitle,allNews);
 const newsList=make('div','sm-v5-news-list');phoneNews.append(newsHead,newsList);summary.before(phoneNews);
 const feedUrl=new URL('kitobkhona/portal/news.json',appRoot);
 const safeHttp=value=>{if(!String(value||'').trim())return '';try{const u=new URL(value,feedUrl);return /^https?:$/.test(u.protocol)?u.href:'';}catch{return '';}};
 fetch(feedUrl).then(r=>{if(!r.ok)throw new Error('news unavailable');return r.json();}).then(feed=>{
  for(const item of (Array.isArray(feed.items)?feed.items:[]).slice(0,5)){
   const url=safeHttp(item.url);if(!url)continue;
   const button=make('button','sm-v5-news-card');button.type='button';
   const photo=make('span','sm-v5-news-photo'),image=safeHttp(item.site||item.image||'');
   if(image){const img=make('img');img.src=image;img.alt='';img.loading='lazy';img.addEventListener('error',()=>{img.remove();photo.innerHTML=smIcon('bookOpen',30);},{once:true});photo.append(img);}else photo.innerHTML=smIcon('bookOpen',30);
   button.append(photo,make('b','',String(item.title||'')),make('small','',String(item.source||'')));
   button.addEventListener('click',()=>openKitobkhonaNewsModal({url,title:item.title,siteId:item.source}));newsList.append(button);
  }
  if(!newsList.children.length)newsList.append(make('p','small',word('Хабар дастрас нест. Китобхонаро кушоед.','Новости недоступны. Откройте Китобхона.')));
 }).catch(()=>newsList.append(make('p','small',word('Барои хабарҳо Китобхонаро кушоед.','Откройте Китобхона для просмотра новостей.'))));
 const templates=make('section','section sm-screen');templates.id='smV5TemplatesPanel';
 const templateTitle=make('h2','','Қолабҳои ҳуҷҷатҳо');
 const templateSearch=make('input','sm-v5-template-search');templateSearch.type='search';
 templateSearch.setAttribute('aria-label',word('Ҷустуҷӯи қолаб','Поиск шаблона'));templateSearch.placeholder=templateSearch.getAttribute('aria-label');
 const templateGrid=make('div','sm-v5-template-grid');templates.append(templateTitle,templateSearch,templateGrid);article.append(templates);
 function renderTemplates(){
  const entries=(window.__smDocSidebarApi?.getEntries?.()||[]).filter(entry=>entry.kind==='doc'&&`${entry.title} ${entry.subtitle}`.toLocaleLowerCase().includes(templateSearch.value.toLocaleLowerCase()));
  templateGrid.replaceChildren();
  for(const entry of entries){
   const b=make('button','sm-v5-template-card');b.type='button';
   const icon=make('span','sm-v5-template-icon');icon.innerHTML=smIcon('fileText',21);
   b.append(icon,make('b','',entry.title),make('small','',entry.subtitle));b.addEventListener('click',()=>entry.run());templateGrid.append(b);
  }
  if(!entries.length)templateGrid.append(make('p','notice',word('Қолаби дастрас ёфт нашуд. Барои қолабҳои вазифаи худ ба система ворид шавед.','Доступные шаблоны не найдены. Войдите для просмотра шаблонов вашей должности.')));
 }
 templateSearch.addEventListener('input',renderTemplates);
 const openTemplates=()=>{renderTemplates();views.open(templates.id);};
 // A new document is saved where the person can find it again: on this device, in the
 // scoped local store, with the same account/school/position rules as everything else.
 // If that store is unavailable (no verified account yet), the button keeps the old,
 // clearly described download instead of pretending the text is in the system.
 document.addEventListener('sm:new-blank-document',()=>{
  const defaultTitle=word('Ҳуҷҷати нав','Новый документ');
  const api=window.__smDocSidebarApi;
  const canSaveHere=Boolean(api?.saveLocalDocument);
  let documentId='';
  openDocumentEditorModal({
   title:defaultTitle,initialHtml:'<p><br></p>',editMode:'full',onChooseTemplate:openTemplates,cabinetId:article.dataset.cabinetId,orgId:school?.()?.id||'',
   saveLabel:canSaveHere?word('Сабт дар система','Сохранить в системе'):undefined,
   askTitle:canSaveHere?async current=>{
     const picked=await smPrompt({
       title:word('Номи ҳуҷҷат','Название документа'),
       message:word('Номро нависед — бо ҳамин ном ҳуҷҷат дар дастгоҳ ва баъд дар система пайдо мешавад.','Введите название — под этим именем документ будет на устройстве и затем в системе.'),
       defaultValue:String(current||'').trim()===defaultTitle?'':current,
       placeholder:defaultTitle,
       confirmLabel:word('Сабт','Сохранить'),
       cancelLabel:word('Бекор','Отмена'),
       maxLength:180,
     });
     return picked===null?null:(String(picked||'').trim()||defaultTitle);
   }:undefined,
   localOnly:true,
   localNote:canSaveHere
     ? word('Сабт — дар ҳамин дастгоҳ (ба ҳисоби шумо); интернет лозим нест. Баъд ба система фиристода мешавад.','Сохранение — на этом устройстве (в вашем аккаунте); интернет не нужен. Затем отправится в систему.')
     : word('Сабт — боргирии файли HTML ба дастгоҳ; Чоп — коғаз ё PDF. Ба сервер фиристода намешавад.','Сохранить — скачать HTML на устройство; печать — на бумагу или в PDF. На сервер не отправляется.'),
   onSave:async({html,title:typedTitle})=>{
    if(canSaveHere){
      const res=await api.saveLocalDocument({title:typedTitle||defaultTitle,html,documentId});
      if(res?.ok){
        documentId=res.documentId;
        return {savedText:word('Дар дастгоҳ сабт шуд ✓','Сохранено на устройстве ✓')};
      }
      throw new Error(word('Дар дастгоҳ сабт нашуд. Ба ҳисоб ворид шавед ё «Сабт дар дастгоҳ»-ро истифода баред.','Не удалось сохранить на устройстве. Войдите в аккаунт или используйте «Сохранить на устройстве».'));
    }
    const blob=new Blob([`<!doctype html><html lang="tg"><meta charset="utf-8"><title>${escapeHtml(typedTitle||defaultTitle)}</title><body>${sanitizeDocHtml(html)}</body></html>`],{type:'text/html;charset=utf-8'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='SmartMaktab-document.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
    return {savedText:word('Нусхаи HTML ба дастгоҳ боргирӣ шуд','Копия HTML скачана на устройство')};
   },
  });
 });

 // Present the real signed-in identity. Never import the prototype's person/school.
 function syncIdentity(){
  let profile=null;try{profile=JSON.parse(store?.getItem('smartmaktab.profile.v1')||'null');}catch{}
  const name=String(profile?.fullName||[profile?.person?.last,profile?.person?.first].filter(Boolean).join(' ')||word('Корбар','Пользователь'));
  const initials=name.trim().split(/\s+/).slice(0,2).map(x=>[...x][0]||'').join('').toUpperCase();
  const role=document.querySelector('header.top h1.crumb')?.textContent?.trim()||'';
  const meta=document.querySelector('.sm-prof-meta');
  if(meta){
   let email=meta.querySelector('.sm-v5-prof-email');if(!email){email=make('small','sm-v5-prof-email');meta.append(email);}
   const value=profile?.person?.email||profile?.email||'';email.hidden=!value;if(email.textContent!==value)email.textContent=value;
  }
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
  booksTitle.textContent=word('Китобҳои ман','Мои книги');
  personalTitle.textContent=word('Китобҳои ман ва папкаҳо','Мои книги и папки');
  libraryButton.innerHTML=`${smIcon('bookOpen',16)}<span>${word('Китобҳои ман','Мои книги')}</span>`;
  moduleLabel.textContent=word('Бахшҳои корӣ','Рабочие разделы');placeHomeNewDoc();renderHomeMode();
  moduleCount.textContent=String(($('smMainModules')?.querySelectorAll('button').length||0)+(phoneLayout.matches?1:0));
  summaryTitle.textContent=word('Нишондиҳандаҳои асосӣ','Основные показатели');
  summaryNote.textContent=word('Аз феҳристҳои дастраси ҳамин утоқ.','Из доступных реестров этого кабинета.');
  for(const metric of metricNodes)metric.label.textContent=word(metric.tg,metric.ru);
  tasksTitle.textContent=word('Вазифаҳои наздик','Ближайшие задачи');
  tasksText.textContent=word('Дархостҳо ва амалҳои интизор дар огоҳиномаҳо.','Заявки и ожидающие действия — в уведомлениях.');
  tasksButton.textContent=word('Дидани огоҳиномаҳо →','Посмотреть уведомления →');
  syncIdentity();syncMetrics();decorateTables();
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
  for(const panel of article.querySelectorAll('.sm-screen')){
   for(const table of panel.querySelectorAll('table')){
    if(table.closest('.print-card'))continue;
    table.classList.add('sm-v5-card-table');
    const headings=[...table.querySelectorAll('thead tr:first-child th')].map(th=>th.textContent.trim());
    for(const row of table.querySelectorAll('tbody tr')){
     const cells=[...row.cells].filter(cell=>!cell.classList.contains('sm-v5-row-summary'));
     if(cells.length!==headings.length)continue;
     cells.forEach((cell,index)=>{if(cell.dataset.label!==headings[index])cell.dataset.label=headings[index];});
     if(!['smStudentsPanel','smTeacherWorkloadPanel','smUsersPanel'].includes(panel.id))continue;
     const nameField=row.querySelector('[data-stu-field="full_name"]');
     const nameCell=nameField?.closest('td')||cells.find(cell=>cell.querySelector('strong'));
     if(!nameCell)continue;
     let summary=row.querySelector('.sm-v5-row-summary');
     if(!summary){
      summary=make('td','sm-v5-row-summary');summary.colSpan=headings.length;
      const avatar=make('span','sm-v5-row-avatar');avatar.setAttribute('aria-hidden','true');
      const info=make('span','sm-v5-row-info');info.append(make('b'),make('small'));
      const open=make('button','button alt sm-v5-row-open');open.type='button';open.setAttribute('aria-expanded','false');
      open.addEventListener('click',()=>{const expanded=row.classList.toggle('sm-v5-row-expanded');open.setAttribute('aria-expanded',String(expanded));});
      summary.append(avatar,info,open);row.prepend(summary);
      row.addEventListener('input',refresh);row.addEventListener('change',refresh);
     }
     const name=nameField?.value||nameCell.textContent.trim();
     const meta=[row.querySelector('[data-stu-field="class_code"]')?.value,row.querySelector('[data-stu-field="birth_date"]')?.value].filter(Boolean).join(' · ');
     const initials=name.split(/\s+/).slice(0,2).map(x=>[...x][0]||'').join('');
     const set=(selector,value)=>{const node=summary.querySelector(selector);if(node.textContent!==value)node.textContent=value;};
     set('.sm-v5-row-avatar',initials);set('b',name);set('small',meta);set('button',word('Кушодан','Открыть'));
    }
   }
  }
 }
 // Only watch the source panels, not the summary we write into, to avoid render loops.
 let scheduled=false;
 const refresh=()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;syncMetrics();decorateTables();});};
 const observer=new MutationObserver(refresh);
 for(const id of ['smStudentsPanel','smTeacherWorkloadPanel','smUsersPanel','smGradesPanel','smPayrollPanel','smAnalyticsPanel','smRoleWorkspacePanel'])if($(id))observer.observe($(id),{childList:true,subtree:true,characterData:true});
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
 mountV5Panels({article,views,store});
 sync();
 return {syncIdentity,openLibrary:()=>{views.closeAll?.();openBooks();},openKitobkhona:trigger=>views.open(portalPanel.id,trigger),setHomeMode,homeMode:()=>homeMode};
}
