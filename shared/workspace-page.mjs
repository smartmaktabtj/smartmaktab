import {smIcon,setBtnLoading} from './sm-icons.mjs';
import {mountDesignV5} from './design-v5.mjs';
import {setupUnifiedUpdateMenu} from './native-shell.mjs';
import {initWorkspaceViews} from './workspace-view.mjs';
import {setupCloudWorkspace} from './cloud-workspace-ui.mjs';
import {setupPhase2Panels} from './phase2-panels.mjs';
import {setupDocumentSidebar} from './doc-sidebar.mjs';
import {mountAliyaHeaderTrigger,openAliyaSchoolModal,openKitobkhonaBookModal,isHttpRuntime} from './aliya-school-assistant.mjs';
import {readableSize} from './book-transfer.mjs';
import {createCloudClient} from './cloud-client.mjs';
import {getCloudConfig} from './cloud-config.mjs';
import {readCachedLicense} from './license-guard.mjs';
import {smConfirm} from './sm-dialog.mjs';
import {clearActiveResume,appRoot,flushOfflineOwnershipWrites as flushOwnershipWrites,openCabinetView,persistentStore,tabStorage} from './cabinet-runtime.mjs';
import {OFFLINE_FOREIGN_KEY,OFFLINE_RECOVERED_KEY,OFFLINE_RECOVERY_STEPS,buildLocalDataCopy,buildParkedCopy,markRecovered,parseRecoveredStore,parkedSummary,reconcileBrowserAccounts} from './offline-device-accounts.mjs';
import {assessLegacyRecords} from './offline-legacy-recovery.mjs';

const $=id=>document.getElementById(id);
const profileKey='smartmaktab.profile.v1';
const workspaceKey='smartmaktab.demo.workspace.v1';
const cloudSessionKey='smartmaktab.cloud.session.v1';

const MY_BOOKS_STORAGE_KEY='kk_my_books_v1';
function normalizeMyBookKey(val){
 if(!val)return '';
 let s=String(val).trim().toLowerCase();
 try{s=decodeURIComponent(s);}catch{}
 s=s.replace(/^books\//i,'');
 if(s.includes('/'))s=s.split('/').pop()||s;
 return s.replace(/\.pdf$/i,'').trim();
}
function normalizeMyBookUrl(entry){
 const raw=String(entry?.url||'').trim();
 if(/^https?:\/\//i.test(raw))return raw;
 const folder=String(entry?.folder||'').replace(/^\/+|\/+$/g,'');
 const file=String(entry?.file||'').trim();
 if(folder&&file){
  const encFolder=folder.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `https://raw.githubusercontent.com/sharipovip/books/main/${encFolder}/${encodeURIComponent(file)}`;
 }
 return raw;
}
export function readUserMyBooks(){
 try{
  const raw=localStorage.getItem(MY_BOOKS_STORAGE_KEY)||persistentStore.getItem(MY_BOOKS_STORAGE_KEY);
  const parsed=raw?JSON.parse(raw):[];
  if(!Array.isArray(parsed))return [];
  return parsed.map(b=>{
   const title=String(b?.title||b?.name||b?.file||'Китоб').trim();
   const url=normalizeMyBookUrl(b);
   const key=normalizeMyBookKey(b?.id||b?.bookId||b?.file||title);
   return {
    id:key||title,
    title,
    author:String(b?.author||'').trim(),
    folder:String(b?.folder||'').trim(),
    url,
    cover:String(b?.cover||'').trim(),
    size:Number(b?.size||0)||0,
   };
  }).filter(b=>b.url&&b.title);
 }catch{return [];}
}
export function removeUserMyBook(targetKeyOrUrl){
 const targetKey=normalizeMyBookKey(targetKeyOrUrl);
 try{
  const raw=localStorage.getItem(MY_BOOKS_STORAGE_KEY)||persistentStore.getItem(MY_BOOKS_STORAGE_KEY);
  const list=raw?JSON.parse(raw):[];
  if(!Array.isArray(list))return;
  const next=list.filter(b=>{
   const k=normalizeMyBookKey(b?.id||b?.bookId||b?.file||b?.name||b?.title);
   const u=normalizeMyBookUrl(b);
   return k!==targetKey&&u!==targetKeyOrUrl;
  });
  const serialized=JSON.stringify(next);
  try{localStorage.setItem(MY_BOOKS_STORAGE_KEY,serialized);localStorage.setItem('kk_my_books',serialized);}catch{}
  persistentStore.setItem(MY_BOOKS_STORAGE_KEY,serialized);
  const frame=document.getElementById('smKitobkhonaPortalFrame');
  try{frame?.contentWindow?.postMessage({type:'sm-sync-mybooks'},'*');}catch{}
  window.dispatchEvent(new CustomEvent('sm:mybooks-updated'));
 }catch{}
}

function readJsonStore(key){
 try{
  const raw=persistentStore.getItem(key)||tabStorage.getItem(key);
  return raw?JSON.parse(raw):null;
 }catch{return null;}
}
function writeJsonStore(key,obj){
 const str=JSON.stringify(obj);
 persistentStore.setItem(key,str);
 tabStorage.setItem(key,str);
}

function computeProfileCompleteness(prof,schoolObj){
 const p=prof?.person||{};
 const checks=[
  Boolean((p.first||'').trim()||(prof?.fullName||'').trim()),
  Boolean((p.last||'').trim()||(prof?.fullName||'').trim()),
  Boolean((p.birthDate||p.birthYear||'').toString().trim()),
  Boolean((p.specialty||'').trim()),
  Boolean((p.education||'').trim()),
  Boolean((p.eduYears||'').toString().trim()),
  Boolean((schoolObj?.name||prof?.organizationName||'').trim()),
 ];
 const filled=checks.filter(Boolean).length;
 return {filled,total:checks.length,pct:Math.round((filled/checks.length)*100)};
}

function computeInitials(name){
 const parts=String(name||'').trim().split(/\s+/).filter(Boolean);
 if(!parts.length)return 'SM';
 if(parts.length===1)return parts[0].slice(0,2).toUpperCase();
 return (parts[0][0]+parts[1][0]).toUpperCase();
}

function createProfileManager(cabinetId,tg,label,onSaved){
 const card=document.createElement('section');
 card.className='section no-print sm-prof-card-inner';
 card.id='smUnifiedProfileCard';

 const head=document.createElement('div');
 head.className='pill-row';
 head.style.justifyContent='space-between';
 const title=document.createElement('h3');
 const cloudHost=document.createElement('div');
 cloudHost.className='control sm-prof-cloud-host';
 head.append(title);

 const posRow=document.createElement('div');
 posRow.className='steps';
 posRow.style.marginTop='10px';
 const posSelectWrap=document.createElement('label');
 posSelectWrap.className='field';
 const posSelectLbl=document.createElement('span');
 const posSelect=document.createElement('select');
 posSelectWrap.append(posSelectLbl,posSelect);

 const inheritWrap=document.createElement('label');
 inheritWrap.className='field';
 inheritWrap.style.justifyContent='end';
 const inheritBox=document.createElement('div');
 inheritBox.style.cssText='display:flex;align-items:center;gap:8px;padding:8px 0;';
 const inheritCb=document.createElement('input');
 inheritCb.type='checkbox';
 inheritCb.style.width='18px';
 inheritCb.style.height='18px';
 const inheritTxt=document.createElement('span');
 inheritBox.append(inheritCb,inheritTxt);
 inheritWrap.append(inheritBox);
 posRow.append(posSelectWrap,inheritWrap);

 const grid=document.createElement('div');
 grid.className='steps';
 grid.style.marginTop='10px';

 const makeInput=(id,type='text',opts={})=>{
  const lbl=document.createElement('label');
  lbl.className='field';
  const sp=document.createElement('span');
  const inp=document.createElement(type==='select'?'select':'input');
  inp.id=id;
  if(type!=='select')inp.type=type;
  if(opts.maxLength)inp.maxLength=opts.maxLength;
  if(opts.min!==undefined)inp.min=String(opts.min);
  if(opts.max!==undefined)inp.max=String(opts.max);
  lbl.append(sp,inp);
  return {lbl,sp,inp};
 };

 const fFirst=makeInput('profFirst','text',{maxLength:60});
 const fLast=makeInput('profLast','text',{maxLength:60});
 const fMiddle=makeInput('profMiddle','text',{maxLength:60});
 const fBirth=makeInput('profBirth','text',{maxLength:10});
 fBirth.inp.inputMode='numeric';
 fBirth.inp.placeholder='15.05.1985';
 fBirth.inp.addEventListener('input',()=>{
  const d=fBirth.inp.value.replace(/\D/g,'').slice(0,8);
  if(d.length>4)fBirth.inp.value=`${d.slice(0,2)}.${d.slice(2,4)}.${d.slice(4)}`;
  else if(d.length>2)fBirth.inp.value=`${d.slice(0,2)}.${d.slice(2)}`;
 });
 const fGender=makeInput('profGender','select');
 const fSpec=makeInput('profSpec','text',{maxLength:100});
 const fExp=makeInput('profExp','number',{min:0,max:70});
 const fEdu=makeInput('profEdu','select');
 const fMethod=makeInput('profMethodName','text',{maxLength:120});
 const LANG_CHOICES=[
  {code:'tg',ru:'Таджикский',tj:'Тоҷикӣ'},
  {code:'ru',ru:'Русский',tj:'Русӣ'},
  {code:'uz',ru:'Узбекский',tj:'Ӯзбекӣ'},
  {code:'en',ru:'Английский',tj:'Англисӣ'},
  {code:'de',ru:'Немецкий',tj:'Олмонӣ'},
  {code:'fa',ru:'Персидский',tj:'Форсӣ'},
  {code:'ky',ru:'Киргизский',tj:'Қирғизӣ'},
 ];
 const fLangsWrap=document.createElement('div');
 fLangsWrap.className='field';
 fLangsWrap.style.gridColumn='1 / -1';
 const fLangsSp=document.createElement('span');
 const fLangsGroup=document.createElement('div');
 fLangsGroup.id='profLangsGroup';
 fLangsGroup.className='sm-prof-lang-checks';
 const langCbs=new Map();
 for(const lc of LANG_CHOICES){
  const itemLbl=document.createElement('label');
  itemLbl.className='sm-prof-lang-pill';
  const cb=document.createElement('input');
  cb.type='checkbox';
  cb.value=lc.code;
  cb.style.width='auto';
  const txtNode=document.createElement('span');
  txtNode.dataset.langCode=lc.code;
  itemLbl.append(cb,txtNode);
  fLangsGroup.append(itemLbl);
  langCbs.set(lc.code,{cb,txtNode,lc});
 }
 const fLangOther=document.createElement('input');
 fLangOther.id='profLangOther';
 fLangOther.type='text';
 fLangOther.maxLength=80;
 fLangOther.style.cssText='max-width:240px;margin-top:6px;';
 const fLangsHidden=document.createElement('input');
 fLangsHidden.id='profLangsText';
 fLangsHidden.type='hidden';
 fLangsWrap.append(fLangsSp,fLangsGroup,fLangOther,fLangsHidden);
 grid.append(fFirst.lbl,fLast.lbl,fMiddle.lbl,fBirth.lbl,fGender.lbl,fSpec.lbl,fExp.lbl,fEdu.lbl,fMethod.lbl,fLangsWrap);

 const btnRow=document.createElement('div');
 btnRow.className='control';
 const saveBtn=document.createElement('button');
 saveBtn.type='button';
 saveBtn.className='button';
 saveBtn.id='saveUnifiedProfileBtn';
 const statusEl=document.createElement('p');
 statusEl.className='small';
 statusEl.setAttribute('role','status');
 btnRow.append(saveBtn);

 card.append(head,posRow,grid,btnRow,statusEl);

 let editingRoleId=cabinetId;

 function refreshOptions(){
  const gVal=fGender.inp.value;
  fGender.inp.replaceChildren(
   new Option(label('Выберите','Интихоб кунед'),''),
   new Option(label('Женский','Зан'),'female'),
   new Option(label('Мужской','Мард'),'male'),
  );
  fGender.inp.value=gVal;

  const eVal=fEdu.inp.value;
  fEdu.inp.replaceChildren(
   new Option(label('Выберите','Интихоб кунед'),''),
   new Option(label('Высшее','Олӣ'),'higher'),
   new Option(label('Бакалавр','Бакалавр'),'bachelor'),
   new Option(label('Специалист','Мутахассис'),'specialist'),
   new Option(label('Магистр','Магистр'),'master'),
   new Option(label('Среднее профессиональное','Миёнаи касбӣ'),'vocational'),
   new Option(label('Другое','Дигар'),'other'),
  );
  fEdu.inp.value=eVal;
 }

 function loadData(){
  refreshOptions();
  const prof=readJsonStore(profileKey)||{person:{},positions:{}};
  const ws=readJsonStore(workspaceKey);
  const roles=Array.isArray(ws?.roles)&&ws.roles.length?ws.roles:[{id:cabinetId,title:cabinetId}];
  const primaryId=ws?.primary||cabinetId;
  posRow.hidden=roles.length<=1;
  posSelect.replaceChildren(...roles.map(r=>new Option(r.title+(r.id===primaryId?label(' · основной',' · асосӣ'):''),r.id)));
  if(!roles.some(r=>r.id===editingRoleId))editingRoleId=primaryId;
  posSelect.value=editingRoleId;

  const isPrimary=editingRoleId===primaryId;
  inheritWrap.hidden=isPrimary;
  const posObj=!isPrimary?prof.positions?.[editingRoleId]:null;
  const usePrimary=isPrimary||(posObj?.usePrimary!==false);
  inheritCb.checked=usePrimary;

  const src=usePrimary?(prof.person||{}):(posObj||{});
  fFirst.inp.value=src.first||'';
  fLast.inp.value=src.last||'';
  fMiddle.inp.value=src.middle||'';
  fBirth.inp.value=src.birthDate||src.birthYear||'';
  fGender.inp.value=src.gender||'';
  fSpec.inp.value=src.specialty||'';
  fExp.inp.value=src.eduYears||'';
  fEdu.inp.value=src.education||'';
  fMethod.lbl.hidden=!roles.some(r=>r.id==='school-five-method-groups');
  fMethod.inp.value=prof.customMethodName||'';
  const rawLangList=Array.isArray(src.languages)
   ?src.languages
   :String(src.languages||'').split(',').map(s=>s.trim()).filter(Boolean);
  const normLangSet=new Set();
  const extraLangs=[];
  for(const item of rawLangList){
   const low=String(item||'').toLowerCase();
   const match=LANG_CHOICES.find(c=>c.code===low||c.ru.toLowerCase()===low||c.tj.toLowerCase()===low);
   if(match)normLangSet.add(match.code);
   else if(item)extraLangs.push(item);
  }
  if(!normLangSet.size&&!extraLangs.length)normLangSet.add('tg');
  for(const [code,{cb}] of langCbs.entries())cb.checked=normLangSet.has(code);
  fLangOther.value=src.otherLanguage||extraLangs.join(', ');
  fLangsHidden.value=[...normLangSet,...extraLangs].join(', ');

  const disabled=!isPrimary&&usePrimary;
  for(const x of [fFirst,fLast,fMiddle,fBirth,fGender,fSpec,fExp,fEdu])x.inp.disabled=disabled;
  for(const {cb} of langCbs.values())cb.disabled=disabled;
  fLangOther.disabled=disabled;
 }

 function syncLabels(){
  title.textContent=label('Личные данные и профиль','Маълумоти шахсӣ ва профил');
  posSelectLbl.textContent=label('Должность для редактирования','Вазифа барои таҳрир');
  inheritTxt.textContent=label('Использовать данные основной должности','Истифодаи маълумоти вазифаи асосӣ');
  fFirst.sp.textContent=label('Имя','Ном');
  fLast.sp.textContent=label('Фамилия','Насаб');
  fMiddle.sp.textContent=label('Отчество','Номи падар');
  fBirth.sp.textContent=label('Дата рождения (дд.мм.гггг)','Санаи таваллуд (рр.мм.сссс)');
  fGender.sp.textContent=label('Пол','Ҷинс');
  fSpec.sp.textContent=label('Специальность','Ихтисос');
  fExp.sp.textContent=label('Стаж в образовании (лет)','Собиқа дар маориф (сол)');
  fEdu.sp.textContent=label('Образование','Маълумот');
  fMethod.sp.textContent=label('Название методического объединения','Номи иттиҳодияи методӣ');
  fLangsSp.textContent=label('Владение языками','Донистани забонҳо');
  for(const {txtNode,lc} of langCbs.values())txtNode.textContent=label(lc.ru,lc.tj);
  fLangOther.placeholder=label('Другой язык (необязательно)','Забони дигар (ихтиёрӣ)');
  saveBtn.innerHTML=`${smIcon('checkCircle',15)}<span>${label('Сохранить анкету','Сабти маълумоти шахсӣ')}</span>`;
  refreshOptions();
 }
 loadData();

 posSelect.addEventListener('change',()=>{editingRoleId=posSelect.value;statusEl.textContent='';loadData();});
 inheritCb.addEventListener('change',()=>{
  const prof=readJsonStore(profileKey)||{person:{},positions:{}};
  prof.positions=prof.positions||{};
  prof.positions[editingRoleId]={...(prof.positions[editingRoleId]||prof.person||{}),usePrimary:inheritCb.checked};
  writeJsonStore(profileKey,prof);
  loadData();
 });

 saveBtn.addEventListener('click',async()=>{
  const prof=readJsonStore(profileKey)||{person:{},positions:{}};
  const ws=readJsonStore(workspaceKey);
  const primaryId=ws?.primary||cabinetId;
  const rawBirth=fBirth.inp.value.trim();
  const birthMatch=rawBirth.match(/(\d{4})$/);
  const checkedLangs=[...langCbs.entries()].filter(([,v])=>v.cb.checked).map(([code])=>code);
  const otherLangClean=fLangOther.value.trim();
  const extraParts=otherLangClean?otherLangClean.split(',').map(s=>s.trim()).filter(Boolean):[];
  const combinedLangs=[...checkedLangs,...extraParts];
  fLangsHidden.value=combinedLangs.join(', ');
  const entry={
   first:fFirst.inp.value.trim(),
   last:fLast.inp.value.trim(),
   middle:fMiddle.inp.value.trim(),
   birthDate:rawBirth,
   birthYear:birthMatch?birthMatch[1]:rawBirth,
   gender:fGender.inp.value,
   specialty:fSpec.inp.value.trim(),
   eduYears:fExp.inp.value.trim(),
   education:fEdu.inp.value,
   languages:combinedLangs,
   otherLanguage:otherLangClean,
  };
  if(editingRoleId===primaryId){
   prof.person={...(prof.person||{}),...entry};
   prof.fullName=[entry.last,entry.first,entry.middle].filter(Boolean).join(' ').trim();
   prof.customMethodName=fMethod.inp.value.trim();
   for(const [k,v] of Object.entries(prof.positions||{})){
    if(v?.usePrimary!==false)prof.positions[k]={...(v||{}),usePrimary:true,...entry};
   }
  }else{
   prof.positions=prof.positions||{};
   prof.positions[editingRoleId]={usePrimary:inheritCb.checked,...(inheritCb.checked?(prof.person||{}):entry)};
  }
  writeJsonStore(profileKey,prof);

  try{
   const rawSess=persistentStore.getItem(cloudSessionKey);
   if(rawSess){
    const client=createCloudClient({config:getCloudConfig(persistentStore),storage:persistentStore,storageKey:cloudSessionKey});
    if(client.session?.access_token&&prof.organizationId){
     await client.upsertMyPositionProfiles({
      p_org_id:prof.organizationId,
      p_full_name:prof.fullName||null,
      p_profile_details:prof.person||{},
      p_position_profiles:prof.positions||{},
      p_custom_method_name:prof.customMethodName||null,
     });
    }
   }
  }catch{}
  statusEl.textContent=label('Профиль сохранён.','Профил сабт шуд.');
  onSaved?.();
 });

 return {card,cloudHost,syncLabels,loadData};
}

function setupQuickSearchCommandPalette({label,views,cabinetId,school,setSettings}){
 const dlg=document.createElement('dialog');
 dlg.id='smQuickSearchDialog';
 dlg.className='sm-cmd-dialog no-print';
 dlg.innerHTML=`
  <div class="sm-cmd-box">
   <div class="sm-cmd-head">
    <span class="sm-cmd-ico">${smIcon('search',17)}</span>
    <input type="search" id="smCmdInput" class="sm-cmd-input" autocomplete="off" />
    <button type="button" class="sm-cmd-esc" data-cmd-close>ESC</button>
   </div>
   <div class="sm-cmd-list" id="smCmdList" role="listbox"></div>
  </div>
 `;
 document.body.append(dlg);

 const inputEl=dlg.querySelector('#smCmdInput');
 const listEl=dlg.querySelector('#smCmdList');
 let activeIdx=0;
 let currentItems=[];

 function closeCmd(){
  if(dlg.open){
   try{dlg.close();}catch{}
  }
 }

 function collectItems(query){
  const q=String(query||'').trim().toLowerCase();
  const items=[];

  // 1. Cabinet Modules & Shortcuts
  document.querySelectorAll('#smMainModules button, .sm-shortcuts button').forEach(btn=>{
   if(btn.hidden||btn.closest('[hidden]'))return;
   const text=(btn.textContent||'').replace(/\s+/g,' ').trim();
   if(!text)return;
   items.push({
    group:label('Разделы и модули','Модулҳо ва бахшҳо'),
    icon:'grid',
    title:text,
    subtitle:label('Перейти в раздел','Гузариш ба бахш'),
    run:()=>{
     closeCmd();
     views.closeAll?.();
     btn.click();
    },
   });
  });

  items.push({
   group:label('Разделы и модули','Модулҳо ва бахшҳо'),
   icon:'sparkles',
   title:label('Алия ИИ — Помощник школы','Алия AI — Ёвари мактаб'),
   subtitle:label('Чат, конспекты, анализ документов','Чат, конспект ва таҳлили ҳуҷҷатҳо'),
   run:()=>{
    closeCmd();
    void openAliyaSchoolModal({orgId:school?.()?.id||'',activePosition:cabinetId});
   },
  });

  items.push({
   group:label('Разделы и модули','Модулҳо ва бахшҳо'),
   icon:'sliders',
   title:label('Настройки и анкета кабинета','Танзимот ва маълумоти утоқ'),
   subtitle:label('Личные данные, учреждение, подписка','Маълумоти шахсӣ, муассиса, обуна'),
   run:()=>{
    closeCmd();
    setSettings(true);
   },
  });

  // 2. Document templates & personal drafts
  const docItems=window.__smDocSidebarApi?.getCatalogItems?.()||[];
  for(const doc of docItems){
   const title=doc.title||'';
   if(!title)continue;
   items.push({
    group:label('Шаблоны и документы','Ҳуҷҷатҳо ва қолабҳо'),
    icon:doc.type==='personal'?'fileCheck':'fileText',
    title,
    subtitle:doc.category||(doc.type==='personal'?label('Личный черновик','Ҳуҷҷати шахсӣ'):label('Шаблон документа','Қолаби ҳуҷҷат')),
    run:()=>{
     closeCmd();
     if(doc.type==='personal')window.__smDocSidebarApi?.openPersonalById?.(doc.id);
     else window.__smDocSidebarApi?.openTemplateById?.(doc.id);
    },
   });
  }

  // 3. Books on page (Teacher shelf)
  document.querySelectorAll('#teacherBooks > li').forEach(card=>{
   const openBtn=card.querySelector('[data-kitobkhona-reader], [data-reader-launch]');
   const title=(card.querySelector('.teacher-book-name a')?.textContent||'').trim();
   if(!openBtn||!title)return;
   items.push({
    group:label('Учебники','Китобҳои дарсӣ'),
    icon:'bookOpen',
    title,
    subtitle:(card.querySelector('.teacher-book-name small')?.textContent||'').trim()||label('Открыть учебник','Кушодани китоб'),
    run:()=>{
     closeCmd();
     views.open('teacherBookPanel');
     openBtn.click();
    },
   });
  });

  if(!q)return items.slice(0,28);
  return items.filter(it=>`${it.title} ${it.subtitle} ${it.group}`.toLowerCase().includes(q)).slice(0,36);
 }

 function renderList(){
  currentItems=collectItems(inputEl.value);
  if(activeIdx>=currentItems.length)activeIdx=0;
  listEl.replaceChildren();
  if(!currentItems.length){
   const empty=document.createElement('div');
   empty.className='sm-cmd-empty';
   empty.textContent=label('Ничего не найдено','Чизе ёфт нашуд');
   listEl.append(empty);
   return;
  }
  let lastGroup='';
  currentItems.forEach((item,idx)=>{
   if(item.group!==lastGroup){
    lastGroup=item.group;
    const g=document.createElement('div');
    g.className='sm-cmd-group';
    g.textContent=item.group;
    listEl.append(g);
   }
   const row=document.createElement('button');
   row.type='button';
   row.className=`sm-cmd-item${idx===activeIdx?' is-active':''}`;
   row.setAttribute('role','option');
   row.innerHTML=`
    <span class="sm-cmd-item-ico">${smIcon(item.icon,16)}</span>
    <span class="sm-cmd-item-text">
     <strong></strong>
     <small></small>
    </span>
   `;
   row.querySelector('strong').textContent=item.title;
   row.querySelector('small').textContent=item.subtitle||'';
   row.addEventListener('mouseenter',()=>{
    activeIdx=idx;
    listEl.querySelectorAll('.sm-cmd-item').forEach((el,i)=>el.classList.toggle('is-active',i===activeIdx));
   });
   row.addEventListener('click',()=>item.run());
   listEl.append(row);
  });
 }

 function openCmd(){
  inputEl.placeholder=label('Поиск документов, разделов, учебников…','Ҷустуҷӯи ҳуҷҷатҳо, бахшҳо, китобҳо…');
  inputEl.value='';
  activeIdx=0;
  renderList();
  if(!dlg.open)dlg.showModal();
  requestAnimationFrame(()=>inputEl.focus());
 }

 inputEl.addEventListener('input',()=>{activeIdx=0;renderList();});
 inputEl.addEventListener('keydown',ev=>{
  if(ev.key==='ArrowDown'){
   ev.preventDefault();
   if(currentItems.length){activeIdx=(activeIdx+1)%currentItems.length;renderList();}
  }else if(ev.key==='ArrowUp'){
   ev.preventDefault();
   if(currentItems.length){activeIdx=(activeIdx-1+currentItems.length)%currentItems.length;renderList();}
  }else if(ev.key==='Enter'){
   if(currentItems[activeIdx]){
    ev.preventDefault();
    currentItems[activeIdx].run();
   }
  }
 });

 dlg.querySelector('[data-cmd-close]').addEventListener('click',closeCmd);
 dlg.addEventListener('click',ev=>{if(ev.target===dlg)closeCmd();});

 document.addEventListener('keydown',ev=>{
  if((ev.ctrlKey||ev.metaKey)&&ev.key.toLowerCase()==='k'){
   ev.preventDefault();
   if(dlg.open)closeCmd();else openCmd();
  }
 });

 return {openCmd,closeCmd};
}

export function setupWorkspace({configured,school}){
 const article=document.querySelector('article[data-cabinet-id]');if(!article)return;
 const cabinetId=article.dataset.cabinetId;
 const mainFrame=article.closest('main');

 // Wrap main#cabinetHome inside a full-height 3-column adaptive workspace shell
 const workspaceShell=document.createElement('div');
 workspaceShell.id='smWorkspaceShell';
 workspaceShell.className='sm-workspace-shell';
 const docSidebarHost=document.createElement('aside');
 docSidebarHost.id='smDocSidebar';
 docSidebarHost.className='sm-doc-sidebar no-print';
 const workspaceCenter=document.createElement('div');
 workspaceCenter.className='sm-workspace-center';
 if(mainFrame){
  mainFrame.before(workspaceShell);
  workspaceCenter.append(mainFrame);
  workspaceShell.append(docSidebarHost,workspaceCenter);
 }

 const toggle=document.createElement('button');toggle.type='button';toggle.id='workspaceSettingsToggle';toggle.className='theme-toggle';
 toggle.setAttribute('aria-controls','workspaceSettings');
 const drawer=document.createElement('section');drawer.className='section no-print workspace-settings';drawer.id='workspaceSettings';
 const heading=document.createElement('h2');heading.id='workspaceSettingsTitle';heading.tabIndex=-1;drawer.setAttribute('aria-labelledby',heading.id);
 const settingsHeader=document.createElement('div');settingsHeader.className='pill-row sm-prof-page-head';
 const close=document.createElement('button');close.type='button';close.className='button alt';close.id='closeWorkspaceSettings';
 const switchRole=document.createElement('button');switchRole.type='button';switchRole.className='button alt';switchRole.id='switchWorkspaceRole';
 const signOutApp=document.createElement('button');signOutApp.type='button';signOutApp.className='button alt';signOutApp.id='signOutWorkspaceBtn';
 settingsHeader.append(heading,close);drawer.append(settingsHeader);

 const tg=()=>document.documentElement.lang==='tg';
 const label=(ru,tj)=>tg()?tj:ru;

 // Profile Hero Card + Completeness Progress Indicator
 const profTopBar=document.createElement('div');
 profTopBar.className='sm-prof-hero';
 const profHeroMain=document.createElement('div');
 profHeroMain.className='sm-prof-hero-main';
 const profAvatar=document.createElement('div');
 profAvatar.className='sm-prof-avatar';
 const profMeta=document.createElement('div');
 profMeta.className='sm-prof-meta';
 const profNameEl=document.createElement('strong');
 profNameEl.className='sm-prof-name';
 const profRoleSub=document.createElement('span');
 profRoleSub.className='sm-prof-subline';
 profMeta.append(profNameEl,profRoleSub);
 const profVerifEl=document.createElement('span');
 profVerifEl.className='sm-prof-verif';
 profHeroMain.append(profAvatar,profMeta,profVerifEl);

 const profProgressWrap=document.createElement('div');
 profProgressWrap.className='sm-prof-completeness';
 const profProgLabels=document.createElement('div');
 profProgLabels.className='sm-prof-comp-row';
 const profProgText=document.createElement('span');
 const profProgPct=document.createElement('strong');
 profProgLabels.append(profProgText,profProgPct);
 const profProgTrack=document.createElement('div');
 profProgTrack.className='sm-prof-comp-track';
 const profProgFill=document.createElement('div');
 profProgFill.className='sm-prof-comp-fill';
 profProgTrack.append(profProgFill);
 profProgressWrap.append(profProgLabels,profProgTrack);

 profTopBar.append(profHeroMain,profProgressWrap);
 drawer.append(profTopBar);

 function syncProfTopBar(){
  let p=null;
  try{p=JSON.parse(persistentStore.getItem(profileKey)||'null');}catch{}
  const fullName=(p?.fullName||[p?.person?.last,p?.person?.first].filter(Boolean).join(' ')||label('Пользователь','Корбар')).trim();
  profNameEl.textContent=fullName;
  profAvatar.textContent=computeInitials(fullName);
  const roleTitle=(document.querySelector('header.top h1.crumb')?.textContent||'').trim();
  const schoolName=(school?.()?.name||label('Учреждение не выбрано','Муассиса интихоб нашудааст')).trim();
  profRoleSub.textContent=[roleTitle,schoolName].filter(Boolean).join(' · ');

  const comp=computeProfileCompleteness(p,school?.());
  profProgText.textContent=label(
   'Готовность данных для автозаполнения шаблонов',
   'Омодагии маълумот барои пуркунии худкори ҳуҷҷатҳо',
  );
  profProgPct.textContent=`${comp.pct}%`;
  profProgFill.style.width=`${comp.pct}%`;
  profProgressWrap.classList.toggle('is-complete',comp.pct>=100);

  const isVer=p?.verificationStatus==='verified';
  profVerifEl.replaceChildren();
  if(isVer){
   const ok=document.createElement('span');
   ok.className='sm-prof-verified-pill';
   ok.innerHTML=`${smIcon('checkCircle',15)}<span>${label('Подтверждён','Тасдиқшуда')}</span>`;
   profVerifEl.append(ok);
  }else{
   const vb=document.createElement('button');
   vb.type='button';
   vb.className='button danger sm-prof-verify-btn';
   vb.innerHTML=`${smIcon('shieldCheck',14)}<span>${label('Верификация','Верификатсия')}</span>`;
   vb.addEventListener('click',()=>{
    document.dispatchEvent(new CustomEvent('sm:open-account-verification'));
   });
   profVerifEl.append(vb);
  }
 }

 // Subscription & Services Card
 const profSubBar=document.createElement('button');
 profSubBar.type='button';
 profSubBar.id='smProfSubBtn';
 profSubBar.className='sm-prof-sub-card';
 profSubBar.dataset.profGroup='account';
 function syncProfSubBar(){
  let p=null;
  try{p=JSON.parse(persistentStore.getItem(profileKey)||'null');}catch{}
  const orgId=p?.organizationId||school()?.id||persistentStore.getItem('smartmaktab.cloud.last_org.v1')||'';
  const lic=readCachedLicense(orgId,persistentStore);
  const exp=lic?.expires_at||lic?.trial_ends_at||'';
  const expStr=exp?new Date(exp).toLocaleDateString('ru-RU'):'';
  const isPaid=Boolean(lic?.is_paid||(lic?.status==='active'&&lic?.plan_code&&lic?.plan_code!=='trial'));
  profSubBar.replaceChildren();
  const left=document.createElement('strong');
  left.className='sm-prof-sub-left';
  left.innerHTML=`${smIcon('sparkles',16)}<span>${label('Услуги и подписка','Хизматрасонӣ ва обуна')}</span>`;
  const right=document.createElement('span');
  right.className='sm-prof-sub-status';
  if(isPaid){
   right.dataset.tone='ok';
   right.textContent=expStr?label(`Активна · Следующая оплата: ${expStr} · +Pro`,`Обуна фаъол · Пардохти навбатӣ: ${expStr} · +Pro`):label('Оплата активна · +Pro','Обуна фаъол · +Pro');
  }else if(lic?.status==='expired'||lic?.status==='suspended'||(exp&&Date.parse(exp)<Date.now())){
   right.dataset.tone='danger';
   right.textContent=label('Срок истёк · Оплатить →','Муҳлати дастрасӣ ба охир расид · Пардохт →');
  }else{
   right.dataset.tone='warn';
   right.textContent=expStr?label(`Пробный период до ${expStr} →`,`Давраи санҷишӣ то ${expStr} →`):label('Пробный период · Оплатить →','Давраи санҷишӣ · Пардохт →');
  }
  profSubBar.disabled=false;
  profSubBar.append(left,right);
 }
 profSubBar.addEventListener('click',()=>{
  if(profSubBar.disabled)return;
  document.dispatchEvent(new CustomEvent('sm:open-payment-wizard'));
 });
 syncProfSubBar();
 drawer.append(profSubBar);

 // Category Filter Bar (default 'all' keeps all sections visible for immediate access)
 const filterBar=document.createElement('div');
 filterBar.className='sm-prof-tabs no-print';
 filterBar.setAttribute('role','tablist');
 let activeFilter='all';
 let profileTab='info';
 const primaryTabs=document.createElement('div');primaryTabs.className='sm-v5-profile-tabs';
 primaryTabs.setAttribute('role','tablist');primaryTabs.setAttribute('aria-label',label('Профиль и настройки','Профил ва танзимот'));
 const primaryDefs=[{id:'info',icon:'info',ru:'Информация',tj:'Маълумот'},{id:'settings',icon:'sliders',ru:'Настройки',tj:'Танзимот'},{id:'subscription',icon:'creditCard',ru:'Подписка',tj:'Обуна'}];
 for(const def of primaryDefs){
  const b=document.createElement('button');b.type='button';b.className='sm-v5-profile-tab';b.dataset.profileTab=def.id;b.setAttribute('role','tab');
  b.addEventListener('click',()=>{profileTab=def.id;applyProfFilter(def.id==='info'?'all':def.id==='settings'?'account':'subscription');});
  primaryTabs.append(b);
 }
 primaryTabs.addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const buttons=[...primaryTabs.children],index=buttons.indexOf(document.activeElement);if(index<0)return;
  const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;
  event.preventDefault();buttons[next].focus();buttons[next].click();
 });
 profTopBar.after(primaryTabs,profProgressWrap);
 const filterDefs=[
  {id:'all',icon:'grid',ru:'Все',tj:'Ҳама'},
  {id:'personal',icon:'user',ru:'Личные',tj:'Шахсӣ'},
  {id:'school',icon:'building',ru:'Учреждение',tj:'Муассиса'},
  {id:'account',icon:'sliders',ru:'Настройки',tj:'Танзимот'},
 ];
 function applyProfFilter(nextFilter){
  activeFilter=nextFilter;
  profileTab=nextFilter==='account'?'settings':nextFilter==='subscription'?'subscription':'info';
  for(const b of primaryTabs.children)b.setAttribute('aria-selected',String(b.dataset.profileTab===profileTab));
  filterBar.hidden=profileTab!=='info';
  profProgressWrap.hidden=profileTab!=='info';
  filterBar.querySelectorAll('[data-prof-filter]').forEach(btn=>{
   const on=btn.dataset.profFilter===activeFilter;
   btn.classList.toggle('active',on);
   btn.setAttribute('aria-selected',String(on));
  });
  drawer.querySelectorAll('[data-prof-group]').forEach(sec=>{
   if(sec.id==='smProfileDangerZone'&&sec.dataset.canShow==='false'){sec.hidden=true;return;}
   if(sec.classList.contains('sm-prof-ownership-footer')){sec.hidden=activeFilter!=='account';return;}
   if(sec.id==='smProfSubBtn'){sec.hidden=profileTab!=='subscription';return;}
   sec.hidden=activeFilter==='subscription'||(activeFilter==='all'?sec.dataset.profGroup==='account':sec.dataset.profGroup!==activeFilter);
  });
 }
 function syncFilterBar(){
  for(const [i,b] of [...primaryTabs.children].entries()){const def=primaryDefs[i];b.innerHTML=`${smIcon(def.icon,15)}<span>${label(def.ru,def.tj)}</span>`;b.setAttribute('aria-selected',String(profileTab===def.id));}
  filterBar.replaceChildren();
  for(const def of filterDefs){
   const b=document.createElement('button');
   b.type='button';
   b.className=`sm-prof-tab${def.id===activeFilter?' active':''}`;
   b.dataset.profFilter=def.id;
   b.setAttribute('role','tab');
   b.setAttribute('aria-selected',String(def.id===activeFilter));
   b.innerHTML=`${smIcon(def.icon,14)}<span>${label(def.ru,def.tj)}</span>`;
   b.addEventListener('click',()=>applyProfFilter(def.id));
   filterBar.append(b);
  }
 }
 drawer.append(filterBar);

 const profCard=createProfileManager(cabinetId,tg,label,()=>{syncProfTopBar();document.dispatchEvent(new CustomEvent('sm:v5-identity-updated'));});
 profCard.cloudHost.dataset.profGroup='account';
 drawer.append(profCard.cloudHost);

 // Records set aside because this PC cannot prove whose they are. The block states the
 // limit instead of promising an owner check, and it only offers a raw copy: nothing is
 // ever adopted for the account that is signed in.
 const parkedHost=document.createElement('section');
 parkedHost.className='section no-print';
 parkedHost.id='smParkedRecords';
 parkedHost.hidden=true;
 const parkedTitle=document.createElement('h3');
 const parkedText=document.createElement('p');
 parkedText.className='small';
 const parkedActions=document.createElement('div');
 parkedActions.className='control';
 const parkedCopyBtn=document.createElement('button');
 parkedCopyBtn.type='button';
 parkedCopyBtn.className='button alt';
 parkedCopyBtn.id='smParkedCopyBtn';
 // The recovery process for records without an owner: a listed procedure with its risks,
 // not a download and not an automatic claim.
 const parkedRecoveryBtn=document.createElement('button');
 parkedRecoveryBtn.type='button';
 parkedRecoveryBtn.className='button';
 parkedRecoveryBtn.id='smParkedRecoveryBtn';
 parkedActions.append(parkedRecoveryBtn,parkedCopyBtn);
 const parkedStatus=document.createElement('p');
 parkedStatus.className='notice';
 parkedStatus.id='smParkedStatus';
 parkedStatus.setAttribute('role','status');
 parkedHost.append(parkedTitle,parkedText,parkedActions,parkedStatus);
 profCard.cloudHost.append(parkedHost);
 // Records that this device is holding back are also announced at the top of the page,
 // not only inside the settings: an update can hide a person's own work, and they must
 // see that immediately instead of discovering an empty cabinet.
 let dismissedParkedBanner='';
 const parkedBanner=document.createElement('section');
 parkedBanner.id='smParkedBanner';
 const parkedClose=document.createElement('button');parkedClose.type='button';parkedClose.className='sm-notice-close';parkedClose.textContent='×';parkedClose.setAttribute('aria-label','Пӯшидан');
 parkedClose.addEventListener('click',()=>{dismissedParkedBanner=currentAccountId();parkedBanner.hidden=true;});parkedBanner.append(parkedClose);
 parkedBanner.className='section no-print';
 parkedBanner.setAttribute('role','status');
 parkedBanner.hidden=true;
 const parkedBannerTitle=document.createElement('h3');
 const parkedBannerText=document.createElement('p');
 parkedBannerText.className='small';
 parkedBannerText.id='smParkedBannerText';
 const parkedBannerActions=document.createElement('div');
 parkedBannerActions.className='control';
 const parkedBannerOpen=document.createElement('button');
 parkedBannerOpen.type='button';
 parkedBannerOpen.className='button';
 parkedBannerOpen.id='smParkedBannerOpen';
 const parkedBannerBackup=document.createElement('button');
 parkedBannerBackup.type='button';
 parkedBannerBackup.className='button alt';
 parkedBannerBackup.id='smParkedBannerBackup';
 parkedBannerActions.append(parkedBannerOpen,parkedBannerBackup);
 parkedBanner.append(parkedBannerTitle,parkedBannerText,parkedBannerActions);
 // The same rule, stated for the case that it exists for: a second account on one profile.
 const profileRule=document.createElement('section');
 profileRule.id='smProfileRule';
 profileRule.className='section no-print';
 profileRule.setAttribute('role','status');
 profileRule.hidden=true;
 const profileRuleClose=document.createElement('button');
 profileRuleClose.type='button';profileRuleClose.className='sm-notice-close';profileRuleClose.textContent='×';profileRuleClose.setAttribute('aria-label','Пӯшидан');
 let dismissedProfileRule='';
 profileRuleClose.addEventListener('click',()=>{dismissedProfileRule=currentAccountId();profileRule.hidden=true;});
 const profileRuleTitle=document.createElement('h3');
 const profileRuleText=document.createElement('p');
 profileRuleText.className='small';
 profileRuleText.id='smProfileRuleText';
 const profileRuleCopy=document.createElement('button');
 profileRuleCopy.type='button';
 profileRuleCopy.className='button alt';
 profileRuleCopy.id='smProfileRuleCopy';
 profileRule.append(profileRuleClose,profileRuleTitle,profileRuleText,profileRuleCopy);

 // One account per Windows profile: this is the release rule, so a second account on the
 // same profile is told plainly what happened to its data and what to do, instead of being
 // shown a mixed cabinet. Nothing is reassigned: the records of the account that was here
 // before stay parked (see `OFFLINE_FOREIGN_KEY`) and return only to their own account.
 function otherAccountOnProfile(){
  try{
   const current=currentAccountId();
   if(!current)return null;
   // Every account that has ever signed in on this Windows profile. The current one is the
   // account of the page; any other entry means a second person used the same profile.
   const parsed=JSON.parse(persistentStore.getItem('smartmaktab.offline.profile-accounts.v1')||'null');
   const seen=Array.isArray(parsed?.accounts)?parsed.accounts.map(item=>item?.userId).filter(id=>typeof id==='string'):[];
   const others=seen.filter(id=>id&&id!==current);
   if(!others.length)return null;
   const parked=parkedItems().filter(item=>item?.stamp&&item.stamp.userId!==current).length;
   return {first:typeof parsed?.first==='string'?parsed.first:others[0],previous:others[0],count:others.length,parked};
  }catch{return null;}
 }
 function renderProfileRule(){
  const other=otherAccountOnProfile();
  profileRule.hidden=!other||dismissedProfileRule===currentAccountId();
  if(!other)return;
  profileRuleTitle.textContent=label('На этом профиле Windows уже работал другой аккаунт','Дар ин профили Windows аллакай ҳисоби дигар кор кардааст');
  profileRuleText.textContent=[
   label(`Сейчас вы вошли как другой аккаунт. Данные аккаунта, который работал здесь раньше, не показываются и не переносятся в ваш кабинет: программа не может отдать их второму человеку.${other.parked?` Записей прежнего аккаунта на этом компьютере: ${other.parked}; они вернутся только ему.`:''}`,
    `Ҳоло шумо ҳамчун ҳисоби дигар ворид шудаед. Маълумоти ҳисобе, ки қаблан дар ин ҷо кор мекард, нишон дода намешавад ва ба кабинети шумо кӯчонида намешавад: барнома онро ба шахси дуюм дода наметавонад.${other.parked?` Сабтҳои ҳисоби пешина дар ин компютер: ${other.parked}; онҳо танҳо ба ӯ бармегарданд.`:''}`),
   label('Один аккаунт SmartMaktab — один профиль Windows. Для другого аккаунта создайте отдельный профиль пользователя Windows: тогда у каждого будут свои данные и свой офлайн-доступ.',
    'Як ҳисоби SmartMaktab — як профили Windows. Барои ҳисоби дигар профили алоҳидаи корбарӣ дар Windows созед: он гоҳ ҳар кас маълумоти худ ва дастрасии офлайни худро хоҳад дошт.'),
   label('Если компьютер передают другому человеку, передайте его вместе с аккаунтом: прежний владелец выходит из системы и передаёт устройство через раздел устройств. Записи прежнего аккаунта остаются его и не переходят новому.',
    'Агар компютер ба шахси дигар дода шавад, онро якҷоя бо ҳисоб супоред: соҳиби пешина аз система мебарояд ва дастгоҳро тавассути бахши дастгоҳҳо месупорад. Сабтҳои ҳисоби пешина моли ӯ мемонанд ва ба нав намегузаранд.'),
  ].join(' ');
  profileRuleCopy.hidden=true; // no copy button: parked records are not exportable
 }
  function myRecordCount(account){
  if(!account)return 0;
  let count=0;
  try{
   const index=JSON.parse(persistentStore.getItem('smartmaktab.offline.ownership.v1')||'null')?.records||{};
   for(const stamp of Object.values(index))if(stamp?.userId===account)count+=1;
  }catch{}
  return count;
 }
 function currentAccountId(){
  const readId=key=>{try{const value=JSON.parse(persistentStore.getItem(key)||'null');return typeof value?.userId==='string'?value.userId:(typeof value?.user?.id==='string'?value.user.id:'');}catch{return '';}};
  const fromProfile=readId('smartmaktab.profile.v1'),fromSession=readId('smartmaktab.cloud.session.v1');
  // While a switch is in progress (profile and session name different people) the page
  // cannot tell whose copy it would build, so it offers no copy at all.
  if(fromProfile&&fromSession&&fromProfile!==fromSession)return '';
  return fromProfile||fromSession;
 }
 function parkedItems(){
  let raw=null;
  try{raw=persistentStore.getItem(OFFLINE_FOREIGN_KEY);}catch{}
  try{const parsed=raw?JSON.parse(raw):null;return Array.isArray(parsed?.items)?parsed.items:[];}catch{return [];}
 }
 function unprovenPresentCount(){
  // How many records on this computer have no owner evidence. Counted from the raw store
  // (not through the per-account filter), because a colleague must be told that such
  // records exist here even though they are not shown to them.
  let count=0;
  try{
   const index=JSON.parse(localStorage.getItem('smartmaktab.offline.ownership.v1')||'null')?.records||{};
   for(let i=0;i<localStorage.length;i+=1){
    const key=localStorage.key(i);
    if(!key||!/^smartmaktab\.(?:demo|rw)\./.test(key))continue;
    if(key==='smartmaktab.demo.workspace.v1'||key==='smartmaktab.demo.teacher-workplaces.v1'||key==='smartmaktab.demo.teacher-school-names.v1')continue;
    if(index[key])continue;
    if(typeof localStorage.getItem(key)==='string')count+=1;
   }
  }catch{return 0;}
  return count;
 }
 // The four-step recovery, rendered from the same list the tests use.
 const recoveryPanel=document.createElement('div');
 recoveryPanel.id='smRecoveryPanel';
 recoveryPanel.hidden=true;
 const recoveryList=document.createElement('ol');
 recoveryList.className='small';
 recoveryList.id='smRecoverySteps';
 const recoveryRecords=document.createElement('div');
 recoveryRecords.className='small';
 recoveryRecords.id='smRecoveryRecords';
 const recoveryStatus=document.createElement('p');
 recoveryStatus.className='notice';
 recoveryStatus.id='smRecoveryStatus';
 recoveryStatus.setAttribute('role','status');
 const recoveryDone=document.createElement('button');
 recoveryDone.type='button';
 recoveryDone.className='button alt';
 recoveryDone.id='smRecoveryDone';
 recoveryPanel.append(recoveryList,recoveryRecords,recoveryDone,recoveryStatus);
 parkedHost.append(recoveryPanel);
 function currentRecoveryScope(){
  try{
   const userId=currentAccountId();
   const prof=JSON.parse(persistentStore.getItem('smartmaktab.profile.v1')||'null');
   const organizationId=typeof prof?.organizationId==='string'?prof.organizationId:'';
   const cab=document.querySelector('[data-cabinet-id]')?.dataset.cabinetId||'';
   if(userId&&organizationId&&cab)return {userId,organizationId,cabinetId:cab};
  }catch{}
  return null;
 }
 function recoveredKeys(){
  try{return parseRecoveredStore(persistentStore.getItem(OFFLINE_RECOVERED_KEY))?.records||{};}catch{return {};}
 }
 function renderRecovery(){
  const done=recoveredKeys();
  recoveryList.replaceChildren(...OFFLINE_RECOVERY_STEPS.map(step=>{
   const item=document.createElement('li');
   const title=document.createElement('strong');
   title.textContent=label(step.title.ru,step.title.tg);
   const detail=document.createElement('span');
   detail.textContent=' '+label(step.detail.ru,step.detail.tg);
   const risk=document.createElement('em');
   risk.textContent=' '+label('Риск: '+step.risk.ru,'Хатар: '+step.risk.tg);
   item.append(title,detail,risk);
   return item;
  }));
  const scope=currentRecoveryScope();
  let rawStore=null;
  try{rawStore=localStorage;}catch{}
  const assessment=assessLegacyRecords({storage:rawStore,scope});
  if(!assessment.disclosed&&assessment.unownedCount>0){
   const guardNote=document.createElement('p');
   guardNote.className='small';
   guardNote.textContent=label(
    'Содержимое старых записей скрыто: невозможно доказать первоначального владельца на этом профиле. Исходные данные сохранены без изменений.',
    'Мундариҷаи сабтҳои кӯҳна пинҳон аст: дар ин профил соҳиби аввалияро исбот кардан ғайриимкон аст. Маълумоти аслӣ бе тағйир нигоҳ дошта шудааст.'
   );
   recoveryRecords.replaceChildren(guardNote);
  }else{
   recoveryRecords.replaceChildren(...assessment.records.map(entry=>{
    const row=document.createElement('div');
    row.className='recovery-record-item';
    row.dataset.legacyKey=entry.key;
    const info=document.createElement('div');
    const shortKey=entry.key.replace(/^smartmaktab\.(?:demo|rw)\./,'');
    const statusTag=entry.handled?label(' [обработано]',' [коркардшуда]'):'';
    info.textContent=`${shortKey}${statusTag}`;
    const actions=document.createElement('div');
    actions.className='control';
    if(!entry.handled){
     const note=document.createElement('span');
     note.textContent=label(
      'Автоприсвоение запрещено: если запись ваша, внесите данные заново вручную (шаг 3).',
      'Худкор нисбат додан манъ аст: агар сабт моли шумо бошад, маълумотро дастӣ аз нав ворид кунед (қадами 3).'
     );
     actions.append(note);
     const markOne=document.createElement('button');
     markOne.type='button';
     markOne.className='button alt';
     markOne.textContent=label('Отметить обработанной','Коркардшуда қайд кардан');
     markOne.addEventListener('click',async()=>{
      await flushOwnershipWrites();
      const account=currentAccountId();
      if(!account){recoveryStatus.textContent=label('Сначала войдите под своим аккаунтом.','Аввал бо ҳисоби худ ворид шавед.');return;}
      const next=markRecovered(persistentStore.getItem(OFFLINE_RECOVERED_KEY),{keys:[entry.key],userId:account});
      if(next){try{persistentStore.setItem(OFFLINE_RECOVERED_KEY,next);localStorage.setItem(OFFLINE_RECOVERED_KEY,next);}catch{}}
      renderRecovery();
      refreshParkedRecords();
     });
     actions.append(markOne);
    }
    row.append(info,actions);
    return row;
   }));
  }
  recoveryDone.textContent=label('Отметить старые записи как обработанные','Сабтҳои кӯҳнаро ҳамчун коркардшуда қайд кардан');
  recoveryDone.hidden=Object.keys(done).length>0&&unprovenKeptKeys().every(key=>done[key]);
  recoveryStatus.textContent='';
 }
 function unprovenKeptKeys(){
  const keys=[];
  try{
   const index=JSON.parse(localStorage.getItem('smartmaktab.offline.ownership.v1')||'null')?.records||{};
   for(let i=0;i<localStorage.length;i+=1){
    const key=localStorage.key(i);
    if(!key||!/^smartmaktab\.(?:demo|rw)\./.test(key))continue;
    if(key==='smartmaktab.demo.workspace.v1'||key==='smartmaktab.demo.teacher-workplaces.v1'||key==='smartmaktab.demo.teacher-school-names.v1')continue;
    if(!index[key]&&typeof localStorage.getItem(key)==='string')keys.push(key);
   }
  }catch{return [];}
  return keys;
 }
 function refreshParkedRecords(){
  const items=parkedItems();
  const account=currentAccountId();
  const mine=account?items.filter(item=>item?.stamp?.userId===account).length:0;
  const other=items.filter(item=>item?.stamp&&item.stamp.userId!==account).length;
  const legacy=items.filter(item=>!item?.stamp).length;
  // The records this account is working with right now can be in the file too, so the
  // button depends on proven records of both kinds.
  const mineTotal=account?myRecordCount(account):0;
  const unproven=unprovenPresentCount();
  const summary=parkedSummary({unproven,foreign:other,mine,mineTotal});
  parkedHost.hidden=unproven+other+mine===0;
  parkedTitle.textContent=label('Данные без подтверждённого владельца','Маълумоти бе соҳиби исботшуда');
  parkedText.textContent=[
   unproven?label(`${unproven} записей на этом компьютере не имеют отметки владельца. Они сохранены без изменений, но скрыты от автоматического показа и скачивания: программа не может доказать, чьи они.`,
    `${unproven} сабт дар ҳамин компютер нишонаи соҳиб надоранд. Онҳо бе тағйир нигоҳ дошта шудаанд, аммо аз нишондиҳии худкор ва зеркашӣ пинҳон ҳастанд: барнома исбот карда наметавонад, ки онҳо моли кӣ ҳастанд.`):'',
   other?label(`${other} записей другого аккаунта отложены и вернутся, когда их владелец войдёт на этом компьютере.`,
    `${other} сабти ҳисоби дигар бартараф нигоҳ дошта шуданд ва вақте соҳиби онҳо дар ҳамин компютер ворид шавад, бармегарданд.`):'',
   mine?label(`${mine} отложенных записей принадлежат вашему аккаунту — их можно скачать копией.`,
    `${mine} сабти бартарафшуда ба ҳисоби шумо тааллуқ доранд — онҳоро ҳамчун нусха зеркашӣ кардан мумкин аст.`):'',
   label('Ничего не удалено. Записи без отметки владельца не присваиваются ни одному аккаунту. Если данные ваши, внесите их заново под своим аккаунтом.',
    'Ҳеҷ чиз нест нашудааст. Сабтҳои бе нишонаи соҳиб ба ягон ҳисоб нисбат дода намешаванд. Агар маълумот моли шумо бошад, онро бо ҳисоби худ аз нав ворид кунед.'),
  ].filter(Boolean).join(' ');
  parkedCopyBtn.textContent=label('Скачать копию моих отложенных записей','Нусхаи сабтҳои бартарафшудаи худро зеркашӣ кардан');
  // Moving data off this computer is switched off until the release decision that enables it.
  parkedCopyBtn.hidden=true;
  // A person sees the process only when there is something to recover, and only on a page
  // that can name its account.
  parkedRecoveryBtn.hidden=unproven===0;
  parkedRecoveryBtn.textContent=label('Как восстановить старые записи','Чӣ тавр сабтҳои кӯҳнаро барқарор кардан');
  parkedCopyBtn.disabled=!summary.canExportCopy;
  // The same facts, stated at the top of the page without jargon.
  renderProfileRule();
  parkedBanner.hidden=unproven+other+mine===0||dismissedParkedBanner===currentAccountId();
  if(!parkedBanner.hidden){
   parkedBannerTitle.textContent=label('На этом компьютере есть записи без подтверждённого владельца','Дар ҳамин компютер сабтҳои бе соҳиби исботшуда ҳастанд');
   parkedBannerText.textContent=[
    unproven?label(`Записей без отметки владельца: ${unproven}. Они сохранены на компьютере, но скрыты от показа и скачивания: программа не может доказать, чьи они.`,
     `Сабтҳо бе нишонаи соҳиб: ${unproven}. Онҳо дар компютер нигоҳ дошта шудаанд, аммо аз нишондиҳӣ ва зеркашӣ пинҳон ҳастанд: барнома исбот карда наметавонад, ки онҳо моли кӣ ҳастанд.`):'',
    other?label(`Записей другого аккаунта: ${other}. Они вернутся только своему владельцу.`,
     `Сабтҳои ҳисоби дигар: ${other}. Онҳо танҳо ба соҳиби худ бармегарданд.`):'',
    mine?label(`Ваших отложенных записей: ${mine}. Их можно скачать копией.`,
     `Сабтҳои бартарафшудаи шумо: ${mine}. Онҳоро ҳамчун нусха зеркашӣ кардан мумкин аст.`):'',
    label('Ничего не удалено и не перемещено.','Ҳеҷ чиз нест ё кӯчонида нашудааст.'),
   ].filter(Boolean).join(' ');
   parkedBannerOpen.textContent=label('Подробнее','Тафсилот');
   parkedBannerBackup.textContent=label('Скачать резервную копию моих записей','Нусхаи эҳтиётии сабтҳои манро зеркашӣ кардан');
   // The file only ever contains records proven to be this account's.
   parkedBannerBackup.hidden=true;
  }
 }
 parkedRecoveryBtn.addEventListener('click',()=>{
  recoveryPanel.hidden=!recoveryPanel.hidden;
  if(!recoveryPanel.hidden)renderRecovery();
 });
 recoveryDone.addEventListener('click',async()=>{
  await flushOwnershipWrites();
  const account=currentAccountId();
  if(!account){recoveryStatus.textContent=label('Сначала войдите под своим аккаунтом: отметка делается от имени аккаунта.','Аввал бо ҳисоби худ ворид шавед: қайд аз номи ҳисоб гузошта мешавад.');return;}
  const next=markRecovered(persistentStore.getItem(OFFLINE_RECOVERED_KEY),{keys:unprovenKeptKeys(),userId:account});
  if(!next){recoveryStatus.textContent=label('Отмечать нечего или хранилище недоступно.','Қайд кардан чизе нест ё анбор дастрас нест.');return;}
  try{persistentStore.setItem(OFFLINE_RECOVERED_KEY,next);}catch{}
  renderRecovery();
  refreshParkedRecords();
  recoveryStatus.textContent=label('Отмечено. Записи не удалены: они остаются на этом компьютере.','Қайд шуд. Сабтҳо нест нашудаанд: онҳо дар ҳамин компютер мемонанд.');
 });
 parkedCopyBtn.addEventListener('click',async()=>{
  try{
   await flushOwnershipWrites();
   // Only records whose own stamp names this account go into the file; everything else
   // stays on the device, so the button cannot become a way to read a colleague's data.
   const copy=await buildParkedCopy(persistentStore.getItem(OFFLINE_FOREIGN_KEY),{userId:currentAccountId()});
   if(!copy){parkedStatus.textContent=label('Копия не создана: на этом компьютере нет отложенных записей, которые доказуемо принадлежат вашему аккаунту. Записи без отметки владельца не выдаются никому.','Нусха сохта нашуд: дар ҳамин компютер сабтҳои бартарафшудае нест, ки ба ҳисоби шумо исботшуда тааллуқ дошта бошанд. Сабтҳои бе нишони соҳиб ба ягон кас дода намешаванд.');return;}
   const blob=new Blob([copy],{type:'application/json'});
   const url=URL.createObjectURL(blob),a=document.createElement('a');
   a.href=url;a.download='SmartMaktab-old-records-no-owner.json';a.hidden=true;
   document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
   parkedStatus.textContent=label('Копия сохранена. В ней только записи, которые на этом компьютере доказанно принадлежат вашему аккаунту.','Нусха захира шуд. Дар он танҳо сабтҳое ҳастанд, ки дар ҳамин компютер ба ҳисоби шумо исботшуда тааллуқ доранд.');
  }catch{parkedStatus.textContent=label('Копию создать не удалось.','Нусха сохта нашуд.');}
 });
 // A backup of this device's records: a person who is about to lose sight of their work
 // must be able to save it first. Every record is labelled with the stamp it already has,
 // so the file never claims an owner that the device cannot prove.
 async function downloadLocalBackup(){
  await flushOwnershipWrites();
  const account=currentAccountId();
  const records=[];
  let keys=[];
  try{for(let i=0;i<localStorage.length;i+=1){const key=localStorage.key(i);if(key)keys.push(key);}}catch{}
  const stampIndex=(()=>{try{return JSON.parse(persistentStore.getItem('smartmaktab.offline.ownership.v1')||'null')?.records||{};}catch{return {};}})();
  for(const key of keys){
   if(!/^smartmaktab\.(?:demo|rw)\./.test(key))continue;
   let value=null;
   try{value=persistentStore.getItem(key);}catch{}
   if(typeof value!=='string')continue;
   records.push({key,value,stamp:stampIndex[key]||null});
  }
  // Only proven records of this account go into the file.
  const copy=await buildLocalDataCopy({records,parked:parkedItems(),userId:account});
  if(!copy){parkedStatus.textContent=label('Копия не создана: на этом компьютере нет записей, доказуемо принадлежащих вашему аккаунту. Записи без отметки владельца не скачиваются никому.','Нусха сохта нашуд: дар ҳамин компютер сабтҳое нест, ки ба ҳисоби шумо исботшуда тааллуқ дошта бошанд. Сабтҳои бе нишонаи соҳиб ба ягон кас зеркашӣ карда намешаванд.');return;}
  const blob=new Blob([copy],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='SmartMaktab-local-data-backup.json';a.hidden=true;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  parkedStatus.textContent=label('Резервная копия сохранена. В ней только записи, доказуемо принадлежащие вашему аккаунту.','Нусхаи эҳтиётӣ захира шуд. Дар он танҳо сабтҳое ҳастанд, ки ба ҳисоби шумо исботшуда тааллуқ доранд.');
 }
 // The inline block is the reliable way to show the detailed text: it lives inside the
 // settings screen, and this button must never promise a screen it cannot open.
 parkedBannerOpen.addEventListener('click',()=>{
  if(parkedHost.hidden){parkedBannerText.textContent=label('Подробностей нет: записей, скрытых от показа, на этом компьютере сейчас не осталось.','Тафсилот нест: сабтҳое, ки аз нишон додан пинҳон шудаанд, дар ҳамин компютер намондаанд.');return;}
  parkedHost.scrollIntoView({block:'center'});
 });
 parkedBannerBackup.addEventListener('click',()=>{void downloadLocalBackup();});

 document.addEventListener('cabinet:school',refreshParkedRecords);
 document.addEventListener('cabinet:language',refreshParkedRecords);
 refreshParkedRecords();

 function wrapAccordion(el,customTitle,defaultOpen=false,group='school'){
  if(!el)return null;
  const det=document.createElement('details');
  det.className='sm-prof-accordion';
  det.dataset.profGroup=group;
  det.dataset.accTarget=el.id||'smUnifiedProfileCard';
  det.dataset.accKind=group;
  if(keepInitialIntakeOpen||missingSchoolAtBuild)det.dataset.accFilled='';
  det.open=Boolean(defaultOpen);
  const titleEl=el.querySelector('h2,h3,h4,.eyebrow');
  const sum=document.createElement('summary');
  sum.className='sm-prof-acc-summary';
  const sumTxt=document.createElement('span');
  // These wrappers are created before cabinet applyLanguage() translates the
  // original HTML. Copy the Tajik source label, not the still-Russian fallback.
  const tajikTitle=titleEl?.dataset.tg||titleEl?.querySelector('[data-tg]')?.dataset.tg;
  sumTxt.textContent=(customTitle||tajikTitle||titleEl?.textContent||el.id).trim();
  const arrow=document.createElement('span');
  arrow.className='sm-prof-acc-chevron';
  arrow.innerHTML=smIcon('chevronDown',16);
  sum.append(sumTxt,arrow);
  det.append(sum,el);
  return det;
 }

 const keepInitialIntakeOpen=!configured;
 // Two different reasons to open the profile screen: the workshop is not set up at all, or
 // it has a name but no school. The first is already `keepInitialIntakeOpen`; the second is
 // remembered here because by the time the screen opens the name may already be saved.
 const missingSchoolAtBuild=!school?.()?.id;
 // A first visit has to fill the intake form, so its section starts open; otherwise the
 // profile screen would show a collapsed row and the form a person must fill would be hidden.
 const openIntakeSections=()=>{
  if(!keepInitialIntakeOpen&&!missingSchoolAtBuild)return;
  drawer.querySelectorAll('details.sm-prof-accordion[data-acc-filled]').forEach(details=>{details.open=true;});
 };
 drawer.append(wrapAccordion(profCard.card,label('Личные данные и анкета','Маълумоти шахсӣ ва анкета'),false,'personal'));
 const personalSectionIds=new Set(['directorPersonnel','directorCourses','directorProfilePanel','teacherProfilePanel','libraryProfilePanel']);
 // Keep the legacy data nodes for cabinet scripts, but do not expose this redundant section in Profile.
 const legacyInstitution=$('directorInstitution');
 if(legacyInstitution){legacyInstitution.hidden=true;drawer.append(legacyInstitution);}
 const ids=['directorPersonnel','institutionPicker','roleIntake','directorCourses','directorProfilePanel','teacherWorkplaceScope','teacherWorkplaces','teacherProfilePanel','libraryWorkplaceScope','libraryProfilePanel'];
 const openByDefault=new Set(['directorPersonnel','directorCourses','institutionPicker','roleIntake','directorProfilePanel','teacherWorkplaceScope','teacherWorkplaces','teacherProfilePanel','libraryWorkplaceScope','libraryProfilePanel']);
 for(const id of ids){
  const element=$(id);
  if(element)drawer.append(wrapAccordion(element,null,keepInitialIntakeOpen&&openByDefault.has(id),personalSectionIds.has(id)?'personal':'school'));
 }

 const homeLayout=document.createElement('div');homeLayout.id='smHomeLayout';homeLayout.className='sm-home-layout no-print';
 const homeMain=document.createElement('div');homeMain.id='smHomeMain';homeLayout.className='sm-home-layout no-print';homeMain.className='sm-home-main';
 const homeSplitGrid=document.createElement('div');homeSplitGrid.id='smHomeSplitGrid';homeSplitGrid.className='sm-home-split-grid';
 const homeLeftCol=document.createElement('div');homeLeftCol.id='smHomeLeftCol';homeLeftCol.className='sm-home-left-col';
 const homeCenterCol=document.createElement('div');homeCenterCol.id='smHomeCenterCol';homeCenterCol.className='sm-home-center-col';
 const homeRightCol=document.createElement('div');homeRightCol.id='smHomeRightCol';homeRightCol.className='sm-home-right-col';
 const mainModules=document.createElement('section');mainModules.id='smMainModules';mainModules.className='sm-module-grid no-print';
 const homeFolderBarHost=document.createElement('div');homeFolderBarHost.id='smHomeFolderBarHost';
 homeRightCol.append(mainModules);

 const teacher=!!$('teacherSubjects');
 if(!teacher){
  const centerCard=document.createElement('div');
  centerCard.className='sm-right-switcher-card sm-home-dual-grid no-print';
  centerCard.id='smHomeDualGrid';
  const segTabs=document.createElement('div');
  segTabs.className='sm-doc-tabs sm-right-seg-tabs';
  segTabs.setAttribute('role','tablist');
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
  segTabs.append(tabBooksBtn,tabFoldersBtn);

  const booksPane=document.createElement('section');
  booksPane.className='sm-center-books-panel no-print';
  const filterRow=document.createElement('div');
  filterRow.className='sm-center-books-toolbar';
  const searchInp=document.createElement('input');
  searchInp.type='search';
  searchInp.className='sm-hub-search sm-center-books-search';
  const gradeRow=document.createElement('div');
  gradeRow.className='sm-hub-grade-pills';
  const booksListEl=document.createElement('ul');
  booksListEl.className='sm-center-books-list';
  filterRow.append(searchInp,gradeRow);
  booksPane.append(filterRow,booksListEl);

  let searchQuery='';
  gradeRow.hidden=true;

  function renderCenterBooks(){
   const myBooks=readUserMyBooks();
   filterRow.hidden=myBooks.length<4;
   const q=searchQuery.trim().toLowerCase();
   const filtered=q
    ? myBooks.filter(b=>b.title.toLowerCase().includes(q)||(b.author||'').toLowerCase().includes(q))
    : myBooks;
   booksListEl.replaceChildren();
   if(!myBooks.length){
    const emptyLi=document.createElement('li');
    emptyLi.className='small sm-mybooks-empty';
    emptyLi.textContent=label(
     'Вы ещё не выбрали книги. В разделе «Китобхона» нажмите «⋯» на нужной книге и выберите «+ Ба бахши ман».',
     'Шумо ҳоло китоб интихоб накардаед. Дар «Китобхона» тугмаи «⋯»-ро дар паҳлӯи китоб пахш карда, «+ Ба бахши ман»-ро интихоб намоед.',
    );
    booksListEl.append(emptyLi);
    return;
   }
   if(!filtered.length){
    const emptyLi=document.createElement('li');
    emptyLi.className='small sm-mybooks-empty';
    emptyLi.textContent=label('Книги не найдены.','Китоби мувофиқ ёфт нашуд.');
    booksListEl.append(emptyLi);
    return;
   }
   for(const b of filtered){
    const li=document.createElement('li');
    li.className='sm-center-book-row';
    const info=document.createElement('div');
    info.className='sm-hub-book-info';
    const titleEl=document.createElement('strong');
    titleEl.textContent=b.title;
    const subEl=document.createElement('small');
    subEl.textContent=[b.author||label('Китобхона · Бахши ман','Китобхона · Бахши ман'),b.size?readableSize(b.size):''].filter(Boolean).join(' · ');
    info.append(titleEl,subEl);
    const actRow=document.createElement('div');
    actRow.className='teacher-book-actions';
    const readBtn=document.createElement('button');
    readBtn.type='button';
    readBtn.className='button sm-compact-btn';
    readBtn.innerHTML=`${smIcon('bookOpen',14)}<span>${label('Читать','Хондан')}</span>`;
    readBtn.addEventListener('click',()=>{
     if(isHttpRuntime()){
      openKitobkhonaBookModal(b,{orgId:school?.()?.id||'',activePosition:cabinetId,trigger:readBtn});
     }else{
      window.open(b.url,'_blank','noopener,noreferrer');
     }
    });
    const remBtn=document.createElement('button');
    remBtn.type='button';
    remBtn.className='button alt sm-compact-btn sm-mybook-remove-btn';
    remBtn.title=label('Убрать из моих книг','Аз бахши ман хориҷ кардан');
    remBtn.setAttribute('aria-label',remBtn.title);
    remBtn.textContent='✕';
    remBtn.addEventListener('click',()=>{
     removeUserMyBook(b.id||b.url);
     renderCenterBooks();
    });
    actRow.append(readBtn,remBtn);
    li.append(info,actRow);
    booksListEl.append(li);
   }
  }

  function syncCenterSegLabels(){
   tabBooksBtn.innerHTML=`${smIcon('bookOpen',13)}<span>${label('Мои учебники','Китобҳои дарсии ман')}</span>`;
   tabFoldersBtn.innerHTML=`${smIcon('folder',13)}<span>${label('Мои папки и документы','Папкаҳои ман ва ҳуҷҷатҳо')}</span>`;
   searchInp.placeholder=label('Поиск книги…','Ҷустуҷӯи китоб…');
   renderCenterBooks();
  }
  searchInp.addEventListener('input',()=>{searchQuery=searchInp.value||'';renderCenterBooks();});
  document.addEventListener('cabinet:language',syncCenterSegLabels);
  window.addEventListener('sm:mybooks-updated',renderCenterBooks);
  window.addEventListener('storage',ev=>{if(!ev.key||ev.key.startsWith('kk_my_books'))renderCenterBooks();});
  window.addEventListener('message',ev=>{if(ev.data&&ev.data.type==='sm-kitobkhona-mybooks-changed')renderCenterBooks();});

  homeFolderBarHost.dataset.inSwitcher='1';
  homeFolderBarHost.hidden=true;
  centerCard.append(segTabs,booksPane,homeFolderBarHost);

  const setCenterTab=(which)=>{
   const isBooks=which!=='folders';
   tabBooksBtn.classList.toggle('active',isBooks);
   tabBooksBtn.setAttribute('aria-selected',String(isBooks));
   tabFoldersBtn.classList.toggle('active',!isBooks);
   tabFoldersBtn.setAttribute('aria-selected',String(!isBooks));
   booksPane.hidden=!isBooks;
   homeFolderBarHost.hidden=isBooks;
  };
  tabBooksBtn.addEventListener('click',()=>setCenterTab('books'));
  tabFoldersBtn.addEventListener('click',()=>setCenterTab('folders'));
  syncCenterSegLabels();
  homeCenterCol.append(centerCard);
 }else{
  // Teacher entry mounts its existing subject-aware shelf here, including pinned books.
  homeFolderBarHost.dataset.inSwitcher='1';
  homeCenterCol.append(homeFolderBarHost);
 }

 homeSplitGrid.append(homeLeftCol,homeCenterCol,homeRightCol);
 homeMain.append(homeSplitGrid);
 homeLayout.append(homeMain);
 if(!mainFrame)homeLayout.prepend(docSidebarHost);
 article.prepend(drawer,homeLayout);

 homeLayout.before(parkedBanner);
 // The profile rule sits above the home layout, before the parked-record banner: it is the
 // first thing a second account has to read.
 article.insertBefore(profileRule,homeLayout);


 if(teacher)drawer.append(wrapAccordion($('teacherSubjects'),null,keepInitialIntakeOpen,'personal'));

 const settingsFooter=document.createElement('div');
 settingsFooter.className='control sm-prof-footer';
 settingsFooter.dataset.profGroup='account';
 settingsFooter.append(switchRole,signOutApp);
 drawer.append(settingsFooter);

 const dangerZone=document.createElement('div');
 dangerZone.id='smProfileDangerZone';
 dangerZone.className='sm-prof-danger-zone';
 dangerZone.dataset.profGroup='account';
 const dangerInfo=document.createElement('div');
 dangerInfo.className='small';
 dangerInfo.style.margin='0';
 const deleteAccountBtn=document.createElement('button');
 deleteAccountBtn.type='button';
 deleteAccountBtn.id='deleteMyAccountBtn';
 deleteAccountBtn.className='button alt sm-prof-delete-btn';
 const deleteAccountStatus=document.createElement('p');
 deleteAccountStatus.id='deleteMyAccountStatus';
 deleteAccountStatus.className='small';
 deleteAccountStatus.setAttribute('role','status');
 deleteAccountStatus.style.cssText='margin:0;color:#dc2626;';
 dangerZone.append(dangerInfo,deleteAccountBtn,deleteAccountStatus);
 drawer.append(dangerZone);
 const ownershipFooter=document.querySelector('footer.ownership-notice');
 if(ownershipFooter){
  ownershipFooter.dataset.profGroup='account';
  ownershipFooter.classList.add('sm-prof-ownership-footer');
  drawer.append(ownershipFooter);
 }
 if($('teacherBookPanel'))article.append($('teacherBookPanel'));

 const actionsEl=document.querySelector('header.top .actions');

 // Tablet/Mobile Document Drawer Button & Quick Search Trigger
 const docsMobileToggle=document.createElement('button');
 docsMobileToggle.type='button';
 docsMobileToggle.id='smDocsDrawerToggle';
 docsMobileToggle.className='theme-toggle sm-docs-drawer-btn';
 docsMobileToggle.addEventListener('click',()=>{
  document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar'));
 });

 const quickSearchBtn=document.createElement('button');
 quickSearchBtn.type='button';
 quickSearchBtn.id='smQuickSearchBtn';
 quickSearchBtn.className='theme-toggle sm-quick-search-btn';

 const bellWrap=document.createElement('div');
 bellWrap.className='sm-bell-wrap';
 const bellBtn=document.createElement('button');
 bellBtn.type='button';
 bellBtn.id='smBellBtn';
 bellBtn.className='sm-bell-btn';
 bellBtn.setAttribute('aria-haspopup','true');
 bellBtn.setAttribute('aria-expanded','false');
 bellBtn.innerHTML=smIcon('bell',16);
 const bellCount=document.createElement('span');
 bellCount.id='smBellCount';
 bellCount.className='sm-bell-count';
 bellCount.hidden=true;
 bellBtn.append(bellCount);
 const bellPopover=document.createElement('div');
 bellPopover.id='smBellPopover';
 bellPopover.className='sm-bell-popover';
 bellPopover.hidden=true;
 bellWrap.append(bellBtn,bellPopover);

 const dismissedBellKey='smartmaktab.dismissed_bell.v1';
 function readDismissedBellIds(){
  try{
   const arr=JSON.parse(persistentStore.getItem(dismissedBellKey)||'[]');
   return new Set(Array.isArray(arr)?arr.map(String):[]);
  }catch{return new Set();}
 }
 function rememberDismissedBellIds(ids){
  if(!ids?.length)return;
  try{
   const set=readDismissedBellIds();
   for(const id of ids)if(id)set.add(String(id));
   persistentStore.setItem(dismissedBellKey,JSON.stringify([...set].slice(-250)));
  }catch{}
 }
 const accReqKey=req=>`acc:${req?.membership_id||req?.user_id||req?.login_name||req?.full_name||''}`;
 const stuReqKey=req=>`stu:${req?.id||req?.request_id||`${req?.class_code||''}:${req?.summary_text||''}`}`;

 const notifState={studentRequests:[],accountVerifications:[],cloudNotifications:[],markCloudRead:null,subscriptionReminder:null};
 function getActiveBellLists(){
  const dismissed=readDismissedBellIds();
  const stuReqs=(Array.isArray(notifState.studentRequests)?notifState.studentRequests:[]).filter(r=>!dismissed.has(stuReqKey(r)));
  const accReqs=(Array.isArray(notifState.accountVerifications)?notifState.accountVerifications:[]).filter(r=>!dismissed.has(accReqKey(r)));
  const unreadCloud=(Array.isArray(notifState.cloudNotifications)?notifState.cloudNotifications:[]).filter(n=>!n.is_read);
  const reminder=notifState.subscriptionReminder&&!dismissed.has(notifState.subscriptionReminder.key)?notifState.subscriptionReminder:null;
  return {stuReqs,accReqs,unreadCloud,reminder};
 }
 function clampBellPopover(){
  if(bellPopover.hidden)return;
  bellPopover.style.transform='';
  if(globalThis.innerWidth&&globalThis.innerWidth<=680)return;
  try{
   const rect=bellPopover.getBoundingClientRect();
   const pad=10;
   const maxRight=(document.documentElement?.clientWidth||globalThis.innerWidth||1024)-pad;
   let dx=0;
   if(rect.left<pad)dx=pad-rect.left;
   else if(rect.right>maxRight)dx=maxRight-rect.right;
   if(dx)bellPopover.style.transform=`translateX(${Math.round(dx)}px)`;
  }catch{}
 }
 function purgeViewedBellNotifications(){
  const {stuReqs,accReqs,unreadCloud,reminder}=getActiveBellLists();
  const cloudIds=unreadCloud.map(n=>n.id).filter(Boolean);
  if(cloudIds.length&&typeof notifState.markCloudRead==='function'){
   notifState.markCloudRead(cloudIds);
  }
  notifState.cloudNotifications=[];
  rememberDismissedBellIds([
   ...(reminder?[reminder.key]:[]),
   ...accReqs.map(accReqKey),
   ...stuReqs.map(stuReqKey),
  ]);
  renderBell();
 }
 function closeBellPopover(purgeViewed=true){
  if(bellPopover.hidden)return;
  bellPopover.hidden=true;
  bellBtn.setAttribute('aria-expanded','false');
  if(purgeViewed)purgeViewedBellNotifications();
 }
 function renderBell(){
  const {stuReqs,accReqs,unreadCloud,reminder}=getActiveBellLists();
  const total=stuReqs.length+accReqs.length+unreadCloud.length+(reminder?1:0);
  bellBtn.setAttribute('aria-label',label(`Уведомления (${total})`,`Огоҳиномаҳо (${total})`));
  if(total>0){
   bellCount.textContent=total>99?'99+':String(total);
   bellCount.hidden=false;
  }else{
   bellCount.textContent='';
   bellCount.hidden=true;
  }
  bellPopover.replaceChildren();
  const titleEl=document.createElement('div');
  titleEl.style.cssText='font-weight:700;font-size:.92rem;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;';
  const titleSpan=document.createElement('span');
  titleSpan.textContent=label(`Уведомления (${total})`,`Огоҳиномаҳо (${total})`);
  titleEl.className='sm-v5-bell-heading';
  const bellBack=document.createElement('button');bellBack.type='button';bellBack.className='button alt sm-v5-bell-back';
  bellBack.innerHTML=`${smIcon('arrowLeft',15)}<span>${label('Назад','Бозгашт')}</span>`;
  bellBack.addEventListener('click',()=>closeBellPopover(true));
  titleEl.append(bellBack,titleSpan);
  if(total>0){
   const markBtn=document.createElement('button');
   markBtn.type='button';
   markBtn.className='small';
   markBtn.style.cssText='background:transparent;border:0;color:var(--accent,#059669);cursor:pointer;font-weight:600;padding:2px 4px;';
   markBtn.textContent=label('Очистить','Тоза кардан');
   markBtn.addEventListener('click',ev=>{
    ev.stopPropagation();
    purgeViewedBellNotifications();
    bellPopover.hidden=true;
    bellBtn.setAttribute('aria-expanded','false');
   });
   titleEl.append(markBtn);
  }
  bellPopover.append(titleEl);
  if(!total){
   const emptyEl=document.createElement('div');
   emptyEl.className='small';
   emptyEl.textContent=label('Новых уведомлений пока нет.','Ҳоло огоҳиномаи нав нест.');
   bellPopover.append(emptyEl);
   return;
  }
  if(reminder){
   const item=document.createElement('button');item.type='button';item.className='sm-bell-item';
   item.style.cssText='width:100%;text-align:left;padding:8px 10px;margin-bottom:6px;border-radius:10px;border:0;border-left:3px solid #d97706;background:rgba(217,119,6,.08);color:inherit;cursor:pointer;';
   const title=document.createElement('strong');title.textContent=label('Скоро окончание подписки','Муҳлати обуна наздик аст');
   const desc=document.createElement('span');desc.className='small';desc.style.cssText='display:block;margin-top:3px;line-height:1.4;';desc.textContent=tg()?reminder.body_tg:reminder.body_ru;
   item.append(title,desc);item.addEventListener('click',()=>{rememberDismissedBellIds([reminder.key]);renderBell();bellPopover.hidden=true;bellBtn.setAttribute('aria-expanded','false');document.dispatchEvent(new CustomEvent('sm:open-payment-wizard'));});
   bellPopover.append(item);
  }
  for(const n of unreadCloud.slice(0,12)){
   const item=document.createElement('div');
   item.className='sm-bell-item';
   item.dataset.cloudNotifId=String(n.id||'');
   item.dataset.cloudNotifKind=String(n.kind||'');
   const isFraud=n.kind==='payment_fraud_warning';
   const isOverpay=n.kind==='payment_overpayment';
   const borderCol=isFraud?'#dc2626':isOverpay?'#d97706':'#059669';
   item.style.cssText=`width:100%;text-align:left;padding:8px 10px;margin-bottom:6px;border-radius:10px;border-left:3px solid ${borderCol};background:rgba(5,150,105,.07);cursor:pointer;`;
   const st=document.createElement('strong');
   st.style.cssText='display:flex;align-items:center;gap:6px;font-size:.86rem;';
   st.innerHTML=smIcon(isFraud?'alertTriangle':isOverpay?'info':'checkCircle',14);
   const stTxt=document.createElement('span');
   stTxt.textContent=tg()?(n.title_tg||n.title_ru||''):(n.title_ru||n.title_tg||'');
   st.append(stTxt);
   const desc=document.createElement('span');
   desc.className='small';
   desc.style.cssText='display:block;margin-top:3px;line-height:1.4;';
   desc.textContent=tg()?(n.body_tg||n.body_ru||''):(n.body_ru||n.body_tg||'');
   item.append(st,desc);
   item.addEventListener('click',()=>{
    if(n.id)notifState.markCloudRead?.([n.id]);
    notifState.cloudNotifications=(notifState.cloudNotifications||[]).filter(x=>x.id!==n.id);
    renderBell();
    bellPopover.hidden=true;
    bellBtn.setAttribute('aria-expanded','false');
   });
   bellPopover.append(item);
  }
  for(const req of accReqs.slice(0,5)){
   const item=document.createElement('button');
   item.type='button';
   item.className='sm-bell-item';
   item.dataset.bellOpen='smUsersPanel';
   item.style.cssText='width:100%;text-align:left;background:transparent;border:0;color:inherit;cursor:pointer;';
   const st=document.createElement('strong');
   st.style.cssText='display:inline-flex;align-items:center;gap:6px;';
   st.innerHTML=smIcon('userCheck',14);
   const stTxt=document.createElement('span');
   stTxt.textContent=req.full_name||req.login_name||'—';
   st.append(stTxt);
   const desc=document.createElement('span');
   desc.className='small';
   desc.style.display='block';
   desc.textContent=label('Новая заявка на подтверждение аккаунта','Дархости нави тасдиқи аккаунт');
   item.append(st,desc);
   item.addEventListener('click',()=>{
    rememberDismissedBellIds([accReqKey(req)]);
    renderBell();
    bellPopover.hidden=true;
    bellBtn.setAttribute('aria-expanded','false');
    document.dispatchEvent(new CustomEvent('sm:open-phase2-panel',{detail:{panelId:'smUsersPanel'}}));
   });
   bellPopover.append(item);
  }
  for(const req of stuReqs.slice(0,5)){
   const item=document.createElement('button');
   item.type='button';
   item.className='sm-bell-item';
   item.dataset.bellOpen='smStudentsPanel';
   item.style.cssText='width:100%;text-align:left;background:transparent;border:0;color:inherit;cursor:pointer;';
   const st=document.createElement('strong');
   st.style.cssText='display:inline-flex;align-items:center;gap:6px;';
   st.innerHTML=smIcon('fileText',14);
   const stTxt=document.createElement('span');
   stTxt.textContent=`${req.requested_by_name||req.submitted_by_name||'—'}${req.requested_by_position?` (${req.requested_by_position})`:''}`;
   st.append(stTxt);
   const desc=document.createElement('span');
   desc.className='small';
   desc.style.display='block';
   desc.textContent=req.summary_text||`${req.class_code||''} · ${label('Заявка на изменение ученика','Дархости тағйири хонанда')}`;
   item.append(st,desc);
   item.addEventListener('click',()=>{
    rememberDismissedBellIds([stuReqKey(req)]);
    renderBell();
    bellPopover.hidden=true;
    bellBtn.setAttribute('aria-expanded','false');
    document.dispatchEvent(new CustomEvent('sm:open-phase2-panel',{detail:{panelId:'smStudentsPanel',subtab:'requests'}}));
   });
   bellPopover.append(item);
  }
 }
 bellBtn.addEventListener('click',ev=>{
  ev.stopPropagation();
  if(bellPopover.hidden){
   bellPopover.hidden=false;
   bellBtn.setAttribute('aria-expanded','true');
   clampBellPopover();
   const unreadIds=(notifState.cloudNotifications||[]).filter(n=>!n.is_read).map(n=>n.id).filter(Boolean);
   if(unreadIds.length&&typeof notifState.markCloudRead==='function'){
    notifState.markCloudRead(unreadIds);
   }
  }else{
   closeBellPopover(true);
  }
 });
 document.addEventListener('sm:close-bell-popover',()=>closeBellPopover(true));
 globalThis.window?.addEventListener?.('resize',clampBellPopover);
 document.addEventListener('click',ev=>{
  if(!bellPopover.hidden&&!bellWrap.contains(ev.target)){
   closeBellPopover(true);
  }
 });
 document.addEventListener('sm:notifications-updated',ev=>{
  const d=ev?.detail||{};
  if(Array.isArray(d.studentRequests))notifState.studentRequests=d.studentRequests;
  if(Array.isArray(d.accountVerifications))notifState.accountVerifications=d.accountVerifications;
  renderBell();
 });
 document.addEventListener('sm:subscription-reminder',ev=>{notifState.subscriptionReminder=ev?.detail||null;renderBell();});
 document.addEventListener('sm:cloud-notifications',ev=>{
  const d=ev?.detail||{};
  if(Array.isArray(d.items))notifState.cloudNotifications=d.items.filter(x=>!x.is_read).map(x=>({...x}));
  if(typeof d.markRead==='function')notifState.markCloudRead=d.markRead;
  renderBell();
 });
 renderBell();

 const themeEl=$('themeToggle');
 if(themeEl)themeEl.before(docsMobileToggle,quickSearchBtn,bellWrap,toggle);
 else actionsEl?.append(docsMobileToggle,quickSearchBtn,bellWrap,toggle);
 mountAliyaHeaderTrigger(actionsEl,()=>({orgId:school?.()?.id||'',activePosition:cabinetId}));

 setupCloudWorkspace(article,profCard.cloudHost,school);
 const views=initWorkspaceViews(article);

 setupUnifiedUpdateMenu($('themeToggle')||actionsEl);

 for(const id of ['workspaceSettings','directorPlanPanel','teacherBookPanel','cloudWorkspacePanel'])$(id)?.classList.add('sm-screen');
 const entries={libraryPlanPanel:['План библиотеки','Нақшаи китобхона','▤'],raesatCoverage:['Полнота сведений','Пуррагии маълумот','▤']};
 for(const [id,values] of Object.entries(entries))views.shortcut(id,...values);
 setupPhase2Panels(article,mainModules,school,views);
 setupDocumentSidebar({
  shellHost:workspaceShell,
  layoutHost:homeLayout,
  sidebarHost:docSidebarHost,
  homeFolderBarHost,
  cabinetId,
  getSchool:school,
  persistentStore,
 });

 function setSettings(open){
  if(open){
   drawer.querySelectorAll('details.sm-prof-accordion').forEach((d,index)=>{d.open=globalThis.innerWidth<=960&&index===0;});
   applyProfFilter('all');
   views.open('workspaceSettings',toggle);
  }else{
   views.close('workspaceSettings');
  }
  sync();
 }

 const cmdPalette=setupQuickSearchCommandPalette({label,views,cabinetId,school,setSettings});
 quickSearchBtn.addEventListener('click',()=>cmdPalette.openCmd());

 // Smartphone 4-Tab Bottom Navigation Bar (< 820px)
 // Note: 4th tab intentionally avoids matching /Профил/ so strict header button locators remain unambiguous.
 const mobileBar=document.createElement('nav');
 mobileBar.id='smMobileBottomBar';
 mobileBar.className='sm-mobile-bottom-bar no-print';
 const mobHomeBtn=document.createElement('button');mobHomeBtn.type='button';mobHomeBtn.className='sm-mob-tab';mobHomeBtn.dataset.mobTab='home';
 const mobDocsBtn=document.createElement('button');mobDocsBtn.type='button';mobDocsBtn.className='sm-mob-tab';mobDocsBtn.dataset.mobTab='docs';
 const mobAliyaBtn=document.createElement('button');mobAliyaBtn.type='button';mobAliyaBtn.className='sm-mob-tab';mobAliyaBtn.dataset.mobTab='aliya';
 const mobLibraryBtn=document.createElement('button');mobLibraryBtn.type='button';mobLibraryBtn.className='sm-mob-tab';mobLibraryBtn.dataset.mobTab='library';
 const mobSettingsBtn=document.createElement('button');mobSettingsBtn.type='button';mobSettingsBtn.className='sm-mob-tab';mobSettingsBtn.dataset.mobTab='settings';
 mobileBar.append(mobHomeBtn,mobDocsBtn,mobAliyaBtn,mobLibraryBtn,mobSettingsBtn);
 workspaceShell.after(mobileBar);

 let docDrawerOpen=false;
 let aliyaPanelOpen=false;

 function syncMobileBarState(){
  const curScreen=views.current();
  const activeTab=aliyaPanelOpen
   ? 'aliya'
   : docDrawerOpen
    ? 'docs'
    : curScreen==='smPersonalLibraryPanel'
     ? 'library'
    : curScreen==='workspaceSettings'
     ? 'settings'
     : 'home';
  for(const btn of [mobHomeBtn,mobDocsBtn,mobAliyaBtn,mobLibraryBtn,mobSettingsBtn]){
   btn.classList.toggle('is-active',btn.dataset.mobTab===activeTab);
  }
 }

 mobHomeBtn.addEventListener('click',()=>{
  document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar',{detail:{open:false}}));
  document.querySelector('dialog.sm-aliya-iframe-dialog[open] [data-close-iframe], dialog.sm-aliya-iframe-dialog[open] [data-close-reader]')?.click();
  views.closeAll?.();
  syncMobileBarState();
 });
 mobDocsBtn.addEventListener('click',()=>{
  document.querySelector('dialog.sm-aliya-iframe-dialog[open] [data-close-iframe]')?.click();
  document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar'));
 });
 mobAliyaBtn.addEventListener('click',()=>{
  document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar',{detail:{open:false}}));
  void openAliyaSchoolModal({orgId:school?.()?.id||'',activePosition:cabinetId,trigger:mobAliyaBtn});
 });
 mobLibraryBtn.addEventListener('click',()=>{
  document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar',{detail:{open:false}}));
  design.openKitobkhona(mobLibraryBtn);
 });
 mobSettingsBtn.addEventListener('click',()=>{
  document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar',{detail:{open:false}}));
  document.querySelector('dialog.sm-aliya-iframe-dialog[open] [data-close-iframe]')?.click();
  setSettings(views.current()!=='workspaceSettings');
 });

 document.addEventListener('sm:doc-sidebar-state',ev=>{
  docDrawerOpen=Boolean(ev?.detail?.mobileOpen);
  syncMobileBarState();
 });
 document.addEventListener('sm:aliya-state',ev=>{
  aliyaPanelOpen=Boolean(ev?.detail?.open);
  syncMobileBarState();
 });

 function sync(){
  const title=label('Профиль','Профил');
  toggle.innerHTML=`${smIcon('user',15)}<span>${title}</span>`;toggle.setAttribute('aria-label',title);
  toggle.setAttribute('aria-expanded',String(views.current()==='workspaceSettings'));

  const docsLbl=label('Документы','Ҳуҷҷатҳо');
  docsMobileToggle.innerHTML=`${smIcon('folder',15)}<span>${docsLbl}</span>`;
  docsMobileToggle.setAttribute('aria-label',docsLbl);

  const searchLbl=label('Быстрый поиск (Ctrl+K)','Ҷустуҷӯи зуд (Ctrl+K)');
  quickSearchBtn.innerHTML=`${smIcon('search',15)}<kbd class="sm-kbd-hint">Ctrl K</kbd>`;
  quickSearchBtn.setAttribute('aria-label',searchLbl);
  quickSearchBtn.title=searchLbl;

  mobileBar.setAttribute('aria-label',label('Нижняя навигация','Паймоиши поёнӣ'));
  mobHomeBtn.innerHTML=`${smIcon('home',18)}<span>${label('Главная','Асосӣ')}</span>`;
  mobDocsBtn.innerHTML=`${smIcon('folder',18)}<span>${label('Документы','Ҳуҷҷатҳо')}</span>`;
  mobAliyaBtn.innerHTML=`${smIcon('sparkles',18)}<span>${label('Алия ИИ','Алия AI')}</span>`;
  mobLibraryBtn.innerHTML=`${smIcon('bookOpen',18)}<span>${label('Китобхона','Китобхона')}</span>`;
  mobSettingsBtn.innerHTML=`${smIcon('sliders',18)}<span>${label('Настройки','Танзимот')}</span>`;

  heading.textContent=label('Профиль и настройки','Профил ва танзимот');
  close.innerHTML=`${smIcon('x',15)}<span>${label('Закрыть','Пӯшидан')}</span>`;
  switchRole.innerHTML=`${smIcon('users',15)}<span>${label('Сменить должность','Иваз кардани вазифа')}</span>`;
  signOutApp.innerHTML=`${smIcon('logOut',15)}<span>${label('Выйти','Баромадан')}</span>`;
  const syncDangerZone=()=>{
   const hasCloudSession=Boolean(readJsonStore(cloudSessionKey)?.access_token);
   const isSuperAdmin=readJsonStore(profileKey)?.isSuperAdmin===true;
   const shouldShow=hasCloudSession&&!isSuperAdmin&&activeFilter==='account';
   dangerZone.hidden=!shouldShow;
   dangerZone.dataset.canShow=String(hasCloudSession&&!isSuperAdmin);
   dangerInfo.textContent=label(
    'Удаление аккаунта навсегда сотрёт вашу учётную запись, привязки, личные папки, черновики документов, чеки и устройства.',
    'Нест кардани ҳисоб сабти корбарӣ, пайвастшавиҳо, папкаҳои шахсӣ, лоиҳаҳои ҳуҷҷатҳо, чекҳо ва дастгоҳҳои шуморо бебозгашт пок мекунад.',
   );
   if(!deleteAccountBtn.disabled){
    deleteAccountBtn.innerHTML=`${smIcon('trash',15)}<span>${label('Удалить аккаунт навсегда','Нест кардани ҳисоб (пурра)')}</span>`;
   }
  };
  syncFilterBar();
  applyProfFilter(activeFilter);
  syncDangerZone();
  const badge=$('workspaceSchool');
  if(badge)badge.textContent=school()?.name||label('Не выбрано','Интихоб нашудааст');
  profCard.syncLabels();
  syncProfTopBar();
  syncProfSubBar();
  renderBell();
  views.refresh();
  syncMobileBarState();
  document.dispatchEvent(new CustomEvent('sm:v5-identity-updated'));
 }
 toggle.addEventListener('click',()=>setSettings(views.current()!=='workspaceSettings'));
 close.addEventListener('click',()=>setSettings(false));
 switchRole.addEventListener('click',()=>{
  clearActiveResume();
  const dest=new URL('index.html',appRoot);
  dest.searchParams.set('register','1');
  dest.searchParams.set('lang','tg');
  openCabinetView(dest);
 });
 signOutApp.addEventListener('click',()=>{
  clearActiveResume();
  persistentStore.removeItem(cloudSessionKey);
  persistentStore.removeItem('smartmaktab.cloud.last_org.v1');
  persistentStore.removeItem(workspaceKey);
  persistentStore.removeItem(profileKey);
  const dest=new URL('index.html',appRoot);
  dest.searchParams.set('setup','1');
  dest.searchParams.set('lang','tg');
  openCabinetView(dest);
 });
 deleteAccountBtn.addEventListener('click',async()=>{
  deleteAccountStatus.textContent='';
  const step1=await smConfirm({
   title:label('Удаление аккаунта','Нест кардани ҳисоб'),
   message:label(
    'Вы действительно хотите удалить свой аккаунт безвозвратно?\n\nБудут полностью удалены:\n• логин и учётная запись\n• все привязки к организациям, устройства и заявки\n• личные папки, черновики документов и чеки.\n\nВосстановить аккаунт будет невозможно.',
    'Оё шумо дар ҳақиқат мехоҳед ҳисоби худро бебозгашт нест кунед?\n\nПурра нест карда мешаванд:\n• логин ва ҳисоби корбарӣ\n• ҳамаи пайвастшавиҳо, дастгоҳҳо ва дархостҳо\n• папкаҳои шахсӣ, лоиҳаҳои ҳуҷҷатҳо ва чекҳо.\n\nБарқарор кардани ҳисоб ғайриимкон мешавад.',
   ),
   confirmLabel:label('Продолжить','Давом додан'),
   cancelLabel:label('Отмена','Бекор'),
   danger:true,
  });
  if(!step1)return;
  const step2=await smConfirm({
   title:label('Подтвердите удаление','Тасдиқи несткунӣ'),
   message:label(
    'Точно удалить аккаунт навсегда? Отменить это действие невозможно.',
    'Дар ҳақиқат ҳисобро пурра нест кунем? Ин амалро бекор кардан ғайриимкон аст.',
   ),
   confirmLabel:label('Удалить навсегда','Пурра нест кардан'),
   cancelLabel:label('Отмена','Бекор'),
   danger:true,
  });
  if(!step2)return;

  setBtnLoading(deleteAccountBtn,true);
  deleteAccountBtn.innerHTML=`<span>${label('Удаление аккаунта…','Ҳисоб нест шуда истодааст…')}</span>`;
  try{
   const client=createCloudClient({storage:persistentStore});
   if(!client.session?.access_token){
    throw new Error(label('Требуется вход в облачный аккаунт.','Воридшавӣ ба ҳисоби абрӣ лозим аст.'));
   }
   await client.deleteMyAccount();
   clearActiveResume();
   try{await client.signOut();}catch{}
   for(const storeObj of [globalThis.localStorage,globalThis.sessionStorage]){
    try{
     if(!storeObj)continue;
     for(const key of Object.keys(storeObj)){
      if(key.startsWith('smartmaktab.')||key.startsWith('sm:')){
       try{storeObj.removeItem(key);}catch{}
       persistentStore.removeItem(key);
       tabStorage.removeItem(key);
      }
     }
    }catch{}
   }
   persistentStore.removeItem(cloudSessionKey);
   persistentStore.removeItem('smartmaktab.cloud.last_org.v1');
   persistentStore.removeItem(workspaceKey);
   persistentStore.removeItem(profileKey);
   const dest=new URL('index.html',appRoot);
   dest.searchParams.set('setup','1');
   dest.searchParams.set('lang',tg()?'tg':'ru');
   dest.searchParams.set('account_deleted','1');
   openCabinetView(dest);
  }catch(err){
   const rawMsg=String(err?.message||'');
   deleteAccountStatus.textContent=rawMsg.includes('cannot_delete_super_admin')
    ? label('Учётную запись главного разработчика нельзя удалить.','Ҳисоби барномасози асосиро нест кардан мумкин нест.')
    : (rawMsg||label('Не удалось удалить аккаунт. Попробуйте ещё раз.','Нест кардани ҳисоб нашуд. Бори дигар кӯшиш кунед.'));
   setBtnLoading(deleteAccountBtn,false);
   sync();
  }
 });
 const navState=new MutationObserver(sync);navState.observe(article,{attributes:true,attributeFilter:['data-sm-screen']});
 document.addEventListener('cabinet:language',sync);
 document.addEventListener('cabinet:school',()=>{profCard.loadData();sync();});
 document.addEventListener('sm:cloud-context-changed',()=>{syncProfTopBar();syncProfSubBar();sync();});
 const design=mountDesignV5({article,views,school,store:persistentStore});
 sync();
 // Home is the default screen from v5 on. Opening the profile screen on every
 // visit made every first visit look like settings, so that was removed. But a
 // cabinet with no school chosen yet has nothing on Home: the intake form is the
 // only way forward, and it lives in that screen. Open it for that case only.
 // A name alone is not a finished cabinet: without a school chosen the intake form is still
 // the way forward, so it opens Home's profile screen too.
 const needsIntake=drawer.querySelector('details.sm-prof-accordion[data-acc-filled]')!==null;
 // setSettings() resets the accordions itself, so the sections open after it.
 if(needsIntake){
  setSettings(true);openIntakeSections();
  // Marking a screen current is what gives its frame the room to scroll. A view opened
  // before the workspace has its own height would otherwise stay clipped to the shell.
  const frame=article.closest('main');
  if(frame&&article.dataset.smScreen&&!article.querySelector('.sm-screen-current'))frame.scrollTop=0;
 }
 document.documentElement.classList.add('sm-workspace-ready');
}
