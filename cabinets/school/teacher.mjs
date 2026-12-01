import {smIcon} from '../../shared/sm-icons.mjs';
import {openWorkspaceView,closeWorkspaceView} from '../../shared/workspace-view.mjs';
import {readableSize} from '../../shared/book-transfer.mjs';
import {makePdfReader} from '../../shared/pdf-reader.mjs';
import {openKitobkhonaBookModal,isHttpRuntime} from '../../shared/aliya-school-assistant.mjs';
import {readUserMyBooks,removeUserMyBook} from '../../shared/workspace-page.mjs';
import {mountKitobkhonaHub} from '../../shared/kitobkhona-feed-hub.mjs';
import {mountTeachingEditor} from '../../shared/teaching-editor.mjs';
import {subjectName} from '../../shared/subjects.mjs';
import {booksFor,teacherShelf} from '../../shared/teacher-books.mjs';
import {tabStorage,persistentStore,cabinetFormAction,cabinetPageURL,offlineViewer} from '../../shared/cabinet-runtime.mjs';
import {selectedDemoSchool as school,demoSchoolNames,readTeacherWorkplaces,teacherWorkplacesKey,findDemoSchools,chooseInstitution} from '../../shared/cabinets.mjs';
import {validateTeacherProfile} from './teacher-data.mjs';
import {createCloudClient} from '../../shared/cloud-client.mjs';
import {getCloudConfig} from '../../shared/cloud-config.mjs';
const $=id=>document.getElementById(id);
let storageKey=school ? `smartmaktab.demo.teacher.v1.${school.id}` : null;
const locales={ru:{tg:'Таджикский',ru:'Русский',classes:'Выберите хотя бы один класс и язык обучения.',
  saved:'Профиль сохранён для этой школы в текущей вкладке.',memory:'Профиль сохранён до перезагрузки: браузер запретил хранение данных вкладки.'},
  tg:{tg:'Тоҷикӣ',ru:'Русӣ',classes:'Камаш як синф ва забони таълимро интихоб кунед.',
  saved:'Профил барои ҳамин мактаб дар равзанаи ҷорӣ сабт шуд.',memory:'Профил то бозборкунӣ сабт шуд: браузер нигоҳдории равзанаро иҷозат надод.'}};
const t=key=>locales[document.documentElement.lang==='tg'?'tg':'ru'][key]??'';
const text=(tg,ru)=>document.documentElement.lang==='ru'?ru:tg;
$('teacherProfile').inert=false;
const editor=mountTeachingEditor($('teacherProfileClasses'));
const pdfReader=makePdfReader($('teacherBookPanel'));
let profile=null,editing=true,profileNote='',activeBook=null;
const shelf=document.createElement('section');shelf.className='teacher-shelf no-print';shelf.id='teacherShelf';
const shelfHeader=document.createElement('header'),shelfTitle=document.createElement('h2'),shelfAll=document.createElement('button'),shelfList=document.createElement('ul'),shelfEmpty=document.createElement('p');
shelfAll.type='button';shelfAll.className='button alt';shelfAll.dataset.teacherLibrary='';shelfEmpty.className='small';
shelfHeader.append(shelfTitle,shelfAll);shelf.append(shelfHeader,shelfEmpty,shelfList);
const homeDualGrid=document.createElement('div');homeDualGrid.className='sm-right-switcher-card sm-home-dual-grid no-print';homeDualGrid.id='smHomeDualGrid';
const hubHost=document.createElement('section');
const homeLeftColEl=document.getElementById('smHomeLeftCol');
const homeCenterColEl=document.getElementById('smHomeCenterCol');
const homeRightColEl=document.getElementById('smHomeRightCol');
const homeFolderHostEl=document.getElementById('smHomeFolderBarHost');
if(homeLeftColEl)homeLeftColEl.append(hubHost);
else document.querySelector('.sm-shortcuts').before(hubHost);

const rightSegTabs=document.createElement('div');
rightSegTabs.className='sm-doc-tabs sm-right-seg-tabs';
rightSegTabs.setAttribute('role','tablist');
const tabBooksBtn=document.createElement('button');
tabBooksBtn.type='button';
tabBooksBtn.className='sm-doc-tab active';
tabBooksBtn.dataset.rightTab='books';
tabBooksBtn.setAttribute('role','tab');
tabBooksBtn.setAttribute('aria-selected','true');
const tabFoldersBtn=document.createElement('button');
tabFoldersBtn.type='button';
tabFoldersBtn.className='sm-doc-tab';
tabFoldersBtn.dataset.rightTab='folders';
tabFoldersBtn.setAttribute('role','tab');
tabFoldersBtn.setAttribute('aria-selected','false');
function syncRightSegLabels(){
 tabBooksBtn.innerHTML=`${smIcon('bookOpen',13)}<span>${text('Китобҳои дарсии ман','Мои учебники')}</span>`;
 tabFoldersBtn.innerHTML=`${smIcon('folder',13)}<span>${text('Папкаҳои ман ва ҳуҷҷатҳо','Мои папки и документы')}</span>`;
}
syncRightSegLabels();
document.addEventListener('cabinet:language',syncRightSegLabels);
rightSegTabs.append(tabBooksBtn,tabFoldersBtn);
homeDualGrid.append(rightSegTabs,shelf);
if(homeFolderHostEl){
 homeFolderHostEl.dataset.inSwitcher='1';
 homeFolderHostEl.hidden=true;
 homeDualGrid.append(homeFolderHostEl);
}
function setRightActiveTab(which){
 const isBooks=which!=='folders';
 tabBooksBtn.classList.toggle('active',isBooks);
 tabBooksBtn.setAttribute('aria-selected',String(isBooks));
 tabFoldersBtn.classList.toggle('active',!isBooks);
 tabFoldersBtn.setAttribute('aria-selected',String(!isBooks));
 shelf.hidden=!isBooks;
 if(homeFolderHostEl)homeFolderHostEl.hidden=isBooks;
}
tabBooksBtn.addEventListener('click',()=>setRightActiveTab('books'));
tabFoldersBtn.addEventListener('click',()=>setRightActiveTab('folders'));
if(homeCenterColEl)homeCenterColEl.append(homeDualGrid);
else if(homeRightColEl)homeRightColEl.append(homeDualGrid);
else hubHost.after(homeDualGrid);

mountKitobkhonaHub({container:hubHost,orgId:school?.id||'',activePosition:'school-teacher',pdfReader});
shelfAll.addEventListener('click',()=>showBooks(null,shelfAll));

const bookOrderKey=()=>`smartmaktab.book_order.v1.${school?.id||'default'}`;
function readBookOrder(){
 try{const arr=JSON.parse(persistentStore.getItem(bookOrderKey())||'[]');return Array.isArray(arr)?arr:[];}catch{return [];}
}
function saveBookOrder(urls){
 try{persistentStore.setItem(bookOrderKey(),JSON.stringify(urls));}catch{}
}
function applyCustomBookOrder(items){
 const order=readBookOrder();
 if(!order.length||items.length<2)return items;
 const idxMap=new Map(order.map((u,i)=>[u,i]));
 return [...items].sort((a,b)=>{
  const ia=idxMap.has(a.url)?idxMap.get(a.url):9999;
  const ib=idxMap.has(b.url)?idxMap.get(b.url):9999;
  return ia-ib;
 });
}
function moveBookInOrder(items,index,delta){
 const nextIdx=index+delta;
 if(nextIdx<0||nextIdx>=items.length)return;
 const urls=items.map(b=>b.url);
 const [moved]=urls.splice(index,1);
 urls.splice(nextIdx,0,moved);
 saveBookOrder(urls);
 renderBooks();
 renderShelf();
}
function reorderButtons(items,index){
 if(items.length<2)return null;
 const wrap=document.createElement('div');wrap.className='sm-book-order-btns';
 const up=document.createElement('button');up.type='button';up.className='sm-book-move-btn';up.dataset.bookMove='up';
 up.disabled=index===0;up.title=text('Ба боло кӯчонидан','Переместить выше');up.setAttribute('aria-label',up.title);
 up.innerHTML=smIcon('arrowUp',12);
 up.addEventListener('click',()=>moveBookInOrder(items,index,-1));
 const down=document.createElement('button');down.type='button';down.className='sm-book-move-btn';down.dataset.bookMove='down';
 down.disabled=index===items.length-1;down.title=text('Ба поён кӯчонидан','Переместить ниже');down.setAttribute('aria-label',down.title);
 down.innerHTML=smIcon('arrowDown',12);
 down.addEventListener('click',()=>moveBookInOrder(items,index,1));
 wrap.append(up,down);
 return wrap;
}
const isCloudSchoolUuid=id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id||''));
function loadProfile(){
 if(!storageKey)return null;
 try{
  const rawTab=tabStorage.getItem(storageKey);
  if(rawTab){
   const parsed=validateTeacherProfile(JSON.parse(rawTab));
   if(parsed?.teaching)return parsed;
  }
 }catch{}
 if(!isCloudSchoolUuid(school?.id))return null;
 try{
  const rawPersist=persistentStore.getItem(storageKey);
  if(rawPersist){
   const parsed=validateTeacherProfile(JSON.parse(rawPersist));
   if(parsed?.teaching)return parsed;
  }
 }catch{}
 try{
  const rawProf=persistentStore.getItem('smartmaktab.profile.v1');
  if(rawProf){
   const prof=JSON.parse(rawProf);
   if(!prof?.organizationId||prof.organizationId===school.id){
    const tPos=prof?.positions?.['school-teacher']||{};
    const teaching=Array.isArray(prof?.teacherTeaching)&&prof.teacherTeaching.length?prof.teacherTeaching:tPos.teacherTeaching;
    const language=prof?.teacherLanguage||tPos.teacherLanguage||'tg';
    if(Array.isArray(teaching)&&teaching.length){
     const parsed=validateTeacherProfile({teaching,language});
     if(parsed?.teaching)return parsed;
    }
   }
  }
 }catch{}
 return null;
}
profile=loadProfile();editing=!profile?.teaching;
function fillInputs(){editor.set(profile?.teaching??[],profile?.classes??[]);$('instructionLanguage').value=profile?.language??'';}
function showBooks(row,trigger){pdfReader?.close();activeBook=row;renderBooks();openWorkspaceView('teacherBookPanel',trigger);}
function bookControls(li,book,home=false){
 if(!pdfReader)return;
 const http=isHttpRuntime();
 const actWrap=document.createElement('div');
 actWrap.className='teacher-book-actions';
 const open=document.createElement('button');open.type='button';open.className='button';
 open.innerHTML=`${smIcon('bookOpen',14)}<span>${pdfReader.buttonText()}</span>`;
 if(home)open.dataset.homeRead='';
 if(http)open.dataset.kitobkhonaReader='';
 else if(!home)open.dataset.readerLaunch='';
 open.addEventListener('click',()=>{
  if(http)openKitobkhonaBookModal(book,{orgId:school?.id||'',activePosition:'school-teacher',trigger:open});
  else pdfReader.open(book,{trigger:open});
 });
 actWrap.append(open);
 if(!home){
  if(http){
   const quickPdf=document.createElement('button');quickPdf.type='button';quickPdf.className='button alt sm-icon-only';quickPdf.dataset.readerLaunch='';
   const qLbl=text('Пешнамоиши офлайн PDF','Быстрый офлайн-просмотр PDF');
   quickPdf.title=qLbl;quickPdf.setAttribute('aria-label',qLbl);quickPdf.innerHTML=smIcon('filePdf',15);
   quickPdf.addEventListener('click',()=>pdfReader.open(book,{trigger:quickPdf}));
   actWrap.append(quickPdf);
  }
  const save=document.createElement('button');save.type='button';save.className='button alt';save.dataset.bookDownload='';
  save.innerHTML=`${smIcon('download',14)}<span>${pdfReader.downloadText()}</span>`;
  save.addEventListener('click',()=>pdfReader.open(book,{download:true,trigger:save}));
  actWrap.append(save);
 }
 li.append(actWrap);
}
function bookLink(book){const link=document.createElement('a');link.target='_blank';link.rel='noopener noreferrer';link.href=book.url;link.textContent=book.title;return link;}
function contextLabel(rows){
 const groups=new Map();for(const {classCode,subject} of rows){if(!groups.has(subject))groups.set(subject,[]);groups.get(subject).push(classCode);}
 return [...groups].map(([subject,codes])=>`${codes.join(', ')} · ${subjectName(subject)}`).join(' / ');
}
function renderBooks(){
 const rows=profile?.teaching??[];
 const rawShelf=teacherShelf(activeBook?[activeBook]:rows);
 const items=activeBook?rawShelf.items:applyCustomBookOrder(rawShelf.items);
 const {missing}=rawShelf;
 $('teacherBookHeading').textContent=activeBook?contextLabel([activeBook]):text('Китобҳои дарсии ман','Мои учебники');
 pdfReader?.refresh();
 $('teacherBookNote').textContent=items.length?text('Китобҳо мувофиқи синфу фанҳои профили ҳамин мактаб интихоб шудаанд.','Книги подобраны по классам и предметам вашего профиля в этой школе.'):rows.length?text('Китоби мувофиқ ёфт нашуд.','Подходящий учебник не найден.'):text('Синфу фанро дар профили корӣ илова кунед.','Добавьте класс и предмет в рабочем профиле.');
 $('teacherBooks').replaceChildren(...items.map((book,idx)=>{
  const li=document.createElement('li'),group=document.createElement('div'),context=document.createElement('small'),size=document.createElement('strong');
  context.textContent=contextLabel(book.rows);size.className='book-file-size';size.textContent=readableSize(book.size);size.setAttribute('aria-label',`${text('Ҳаҷми файл','Размер файла')}: ${size.textContent}`);
  group.className='teacher-book-name';group.append(bookLink(book),context);
  const mv=!activeBook?reorderButtons(items,idx):null;
  if(mv)li.append(mv);
  li.append(group,size);bookControls(li,book);return li;
 }));
 const status=$('teacherBooksMissing');status.hidden=!missing.length||!!activeBook;
 const list=status.querySelector('ul');status.querySelector('summary').textContent=text(`Бе китоби мувофиқ: ${missing.length}`,`Без подходящего учебника: ${missing.length}`);
 list.replaceChildren(...missing.map(row=>{const li=document.createElement('li');li.textContent=contextLabel([row]);return li;}));
}
function renderShelf(){
 const rows=profile?.teaching??[];
 const baseItems=applyCustomBookOrder(teacherShelf(rows).items);
 const seenUrls=new Set(baseItems.map(b=>b.url));
 const pinnedItems=readUserMyBooks().filter(b=>b.url&&!seenUrls.has(b.url)).map(b=>({...b,pinnedFromKitobkhona:true,rows:[]}));
 const items=[...baseItems,...pinnedItems];
 shelfTitle.textContent=text('Китобҳои дарсии ман','Мои учебники');shelfAll.textContent=text(`Ҳамаи китобҳо (${items.length})`,`Все учебники (${items.length})`);
 shelfEmpty.hidden=!!items.length;shelfEmpty.textContent=rows.length?text('Барои ин синфу фанҳо дар феҳрист китоб ёфт нашуд. Шумо инчунин метавонед дар «Китобхона» тавассути «⋯» → «+ Ба бахши ман» китоб илова кунед.','Для этих классов и предметов пока нет книг. Вы также можете добавить книгу из «Китобхона» через «⋯» → «+ Ба бахши ман».'):text('Синфу фанҳоро дар профили корӣ илова кунед ё дар «Китобхона» тугмаи «⋯» → «+ Ба бахши ман»-ро пахш кунед.','Добавьте классы и предметы в профиль или выберите книги в «Китобхона» через «⋯» → «+ Ба бахши ман».');
 shelfList.hidden=!items.length;
 shelfList.replaceChildren(...items.map((book,idx)=>{
  const li=document.createElement('li'),group=document.createElement('div'),title=document.createElement('strong'),note=document.createElement('small');
  title.textContent=book.title;
  note.textContent=book.pinnedFromKitobkhona
   ? [book.author||text('Китобхона · Бахши ман','Китобхона · Бахши ман'),book.size?readableSize(book.size):''].filter(Boolean).join(' · ')
   : `${contextLabel(book.rows)} · ${readableSize(book.size)}`;
  group.append(title,note);
  const mv=!book.pinnedFromKitobkhona?reorderButtons(baseItems,idx):null;
  if(mv)li.append(mv);
  li.append(group);
  if(pdfReader)bookControls(li,book,true);else li.append(bookLink(book));
  if(book.pinnedFromKitobkhona){
   const remBtn=document.createElement('button');
   remBtn.type='button';
   remBtn.className='button alt sm-compact-btn sm-mybook-remove-btn';
   remBtn.title=text('Аз бахши ман хориҷ кардан','Убрать из моих книг');
   remBtn.textContent='✕';
   remBtn.addEventListener('click',()=>{removeUserMyBook(book.id||book.url);renderShelf();});
   (li.querySelector('.teacher-book-actions')||li).append(remBtn);
  }
  return li;
 }));
}
window.addEventListener('sm:mybooks-updated',renderShelf);
window.addEventListener('storage',ev=>{if(!ev.key||ev.key.startsWith('kk_my_books'))renderShelf();});
window.addEventListener('message',ev=>{if(ev.data&&ev.data.type==='sm-kitobkhona-mybooks-changed')renderShelf();});
$('teacherCloseBooks').addEventListener('click',()=>{closeWorkspaceView('teacherBookPanel');activeBook=null;pdfReader?.close();renderBooks();});
function render(){
 const rows=profile?.teaching??[];
 const schoolTag=$('teacherHeaderSchool')||$('workspaceSchool');
 if(schoolTag)schoolTag.textContent=school?.name??text('Мактаб интихоб нашудааст','Школа не выбрана');
 $('teacherNoSchool').hidden=!!school;$('teacherProfilePanel').hidden=!school;$('teacherProfile').hidden=!editing;
 $('teacherProfileSummary').hidden=editing;$('teacherCancelProfile').hidden=!profile?.teaching;
 $('profileClasses').textContent=rows.map(row=>`${row.classCode} · ${subjectName(row.subject)}`).join(', ');
 $('profileInstruction').textContent=t(profile?.language);$('teacherProfileStatus').textContent=profileNote==='classes'?text('Камаш як синф ва фан ва забони таълимро интихоб кунед.','Добавьте хотя бы одну пару «класс — предмет» и укажите язык обучения.'):t(profileNote);
 editor.refresh();
 $('teacherSubjectsHeading').tabIndex=-1;
 $('teacherSubjectsEmpty').textContent=!school?text('Аввал мактабро интихоб кунед.','Сначала выберите школу.'):rows.length?'':text('Синф ва фанро дар «Танзимот» ба профили корӣ илова кунед.','Добавьте класс и предмет в рабочем профиле в «Настройках».');
 $('teacherSubjectRows').replaceChildren(...rows.map(row=>{
  const li=document.createElement('li'),name=document.createElement('strong'),book=document.createElement('button');
  name.textContent=`${row.classCode} · ${subjectName(row.subject)}`;book.type='button';book.className='button alt';
  book.dataset.bookShortcut='';
  book.textContent=text('Китоби дарсӣ','Учебник');
  book.addEventListener('click',()=>showBooks(row,book));li.append(name,book);return li;
 }));renderBooks();renderShelf();
}
cabinetFormAction($('teacherProfile'),$('teacherProfile').querySelector('button[type=submit]'),()=>{
 if(!school||!editing)return;
 const next=validateTeacherProfile({teaching:editor.read(),language:$('instructionLanguage').value});
 if(!next?.teaching||editor.missing().length){profileNote='classes';render();return;}
 profile=next;editing=false;profileNote='saved';activeBook=null;pdfReader?.close();
 const serialized=JSON.stringify(next);
 try{tabStorage.setItem(storageKey,serialized);}catch{profileNote='memory';}
 const teacherSubjects=[...new Set((next.teaching||[]).map(x=>x?.subject).filter(Boolean))];
 if(isCloudSchoolUuid(school?.id)){
  try{persistentStore.setItem(storageKey,serialized);}catch{}
  let nextPositionsForCloud=null;
  try{
   const rawProf=persistentStore.getItem('smartmaktab.profile.v1')||'{}';
   const prof=JSON.parse(rawProf)||{};
   prof.teacherTeaching=next.teaching;
   prof.teacherClasses=next.classes;
   prof.teacherLanguage=next.language;
   prof.teacherSubjects=teacherSubjects;
   prof.positions={
    ...(prof.positions||{}),
    'school-teacher':{
     ...(prof.positions?.['school-teacher']||{}),
     teacherTeaching:next.teaching,
     teacherClasses:next.classes,
     teacherLanguage:next.language,
     teacherSubjects,
    },
   };
   nextPositionsForCloud=prof.positions;
   persistentStore.setItem('smartmaktab.profile.v1',JSON.stringify(prof));
  }catch{}
  const cfg=getCloudConfig(persistentStore);
  if(cfg?.url&&nextPositionsForCloud){
   const client=createCloudClient({config:cfg,storage:persistentStore,storageKey:'smartmaktab.cloud.session.v1'});
   if(client.session?.access_token){
    void client.upsertMyPositionProfiles(school.id,nextPositionsForCloud).catch(()=>{});
   }
  }
 }
 document.dispatchEvent(new CustomEvent('sm:teacher-profile-updated',{
  detail:{schoolId:school.id,profile:next,subjects:teacherSubjects},
 }));
 render();$('teacherEditProfile').focus();
});
$('teacherEditProfile').addEventListener('click',()=>{editing=true;profileNote='';fillInputs();render();editor.focus();});
$('teacherCancelProfile').addEventListener('click',()=>{editing=false;fillInputs();render();$('teacherEditProfile').focus();});
document.addEventListener('cabinet:language',()=>render());
fillInputs();render();

const workplaceForm=$('teacherWorkplaceForm');workplaceForm.inert=false;
let workplaces=readTeacherWorkplaces(),workNote='';
if(!workplaces.length&&school)workplaces=[school.id];
const workText={ru:{saved:'Места работы сохранены в текущей вкладке.',required:'Отметьте хотя бы одну школу.',blocked:'Браузер не разрешил сохранить список школ.',current:'текущая',unsaved:'Изменения не сохранены.'},
 tg:{saved:'Ҷойҳои кор дар равзанаи ҷорӣ сабт шуданд.',required:'Камаш як мактабро интихоб кунед.',blocked:'Браузер сабти рӯйхати мактабҳоро иҷозат надод.',current:'ҷорӣ',unsaved:'Тағйирот сабт нашуд.'}};
const knownSchoolNames={...demoSchoolNames};
try{
 const savedNames=JSON.parse(tabStorage.getItem('smartmaktab.demo.teacher-school-names.v1')||'{}');
 if(savedNames&&typeof savedNames==='object')Object.assign(knownSchoolNames,savedNames);
}catch{}
if(school?.id&&school?.name&&!Object.hasOwn(demoSchoolNames,school.id)){
 knownSchoolNames[school.id]=school.name;
 try{tabStorage.setItem('smartmaktab.demo.teacher-school-names.v1',JSON.stringify(knownSchoolNames));}catch{}
}
const extraIds=[school?.id,...workplaces].filter(id=>id&&!Object.hasOwn(demoSchoolNames,id));
const selectableEntries=[...[...new Set(extraIds)].map(id=>[id,knownSchoolNames[id]||id]),...Object.entries(demoSchoolNames)];
for(const [id,name] of selectableEntries){
 const label=document.createElement('label'),input=document.createElement('input');
 input.type='checkbox';input.value=id;input.checked=workplaces.includes(id);
 label.dataset.schoolId=id;label.dataset.schoolName=name.toLowerCase();label.append(input,document.createTextNode(name));$('teacherSchoolChecks').append(label);
}
function renderWorkplaces(){
 $('teacherWorkplaces').hidden=!school;
 const labels=workText[document.documentElement.lang==='tg'?'tg':'ru'];
 $('teacherWorkplaceStatus').textContent=labels[workNote]??'';
 $('teacherSchoolLinks').replaceChildren(...workplaces.map(id=>{
  const node=document.createElement(id===school?.id?'span':'a');
  node.textContent=`${knownSchoolNames[id]||(id===school?.id?school.name:id)}${id===school?.id?` · ${labels.current}`:''}`;
  node.className=id===school?.id?'tag':'button alt';
  if(id!==school?.id){
   const url=new URL(cabinetPageURL);url.search='';url.hash='';url.searchParams.set('school',id);
   url.searchParams.set('lang',document.documentElement.lang);node.href=url;
   if(offlineViewer)node.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();chooseInstitution(id,{setAsWorkspace:false});});
  }
  return node;
 }));
}
$('teacherSchoolSearch').addEventListener('input',event=>{
 const q=event.target.value.toLowerCase().trim();
 const ids=new Set(findDemoSchools(event.target.value));
 for(const label of $('teacherSchoolChecks').children){
  const customHit=Boolean(!Object.hasOwn(demoSchoolNames,label.dataset.schoolId)&&(!q||(label.dataset.schoolName||'').includes(q)));
  label.hidden=!ids.has(label.dataset.schoolId)&&!customHit;
 }
});
$('teacherSchoolChecks').addEventListener('change',()=>{workNote='unsaved';renderWorkplaces();});
$('teacherSaveWorkplaces').addEventListener('click',()=>{
 const next=[...$('teacherSchoolChecks').querySelectorAll('input:checked')].map(input=>input.value);
 if(!next.length){workNote='required';renderWorkplaces();return;}
 workplaces=next;workNote='saved';
 try{tabStorage.setItem(teacherWorkplacesKey,JSON.stringify(next));}catch{workNote='blocked';}
 if(workNote==='saved'&&(!school||!next.includes(school.id))){
  const url=new URL(cabinetPageURL);url.search='';url.hash='';url.searchParams.set('school',next[0]);
  url.searchParams.set('lang',document.documentElement.lang);
  if(offlineViewer)chooseInstitution(next[0],{setAsWorkspace:false});else location.assign(url);return;
 }
 renderWorkplaces();
});
workplaceForm.addEventListener('submit',event=>{event.preventDefault();$('teacherSaveWorkplaces').click();});
document.addEventListener('cabinet:language',renderWorkplaces);
document.addEventListener('cabinet:school',()=>{
 storageKey=`smartmaktab.demo.teacher.v1.${school.id}`;profile=loadProfile();
 editing=!profile?.teaching;activeBook=null;pdfReader?.close();profileNote='';
 if(!workplaces.includes(school.id))workplaces.push(school.id);
 for(const input of $('teacherSchoolChecks').querySelectorAll('input'))input.checked=workplaces.includes(input.value);
 fillInputs();render();renderWorkplaces();
});
renderWorkplaces();
