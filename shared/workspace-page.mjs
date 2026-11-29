import {smIcon,setBtnLoading} from './sm-icons.mjs';
import {setupUnifiedUpdateMenu} from './native-shell.mjs';
import {initWorkspaceViews} from './workspace-view.mjs';
import {setupSchoolForms} from './school-forms.mjs';
import {setupCloudWorkspace} from './cloud-workspace-ui.mjs';
import {setupPhase2Panels} from './phase2-panels.mjs';
import {setupDocumentSidebar} from './doc-sidebar.mjs';
import {mountAliyaHeaderTrigger} from './aliya-school-assistant.mjs';
import {createCloudClient} from './cloud-client.mjs';
import {getCloudConfig} from './cloud-config.mjs';
import {readCachedLicense} from './license-guard.mjs';
import {smConfirm} from './sm-dialog.mjs';
import {cabinetFormAction,clearActiveResume,appRoot,openCabinetView,persistentStore,tabStorage} from './cabinet-runtime.mjs';

const $=id=>document.getElementById(id);
const profileKey='smartmaktab.profile.v1';
const workspaceKey='smartmaktab.demo.workspace.v1';
const cloudSessionKey='smartmaktab.cloud.session.v1';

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

function createProfileManager(cabinetId,tg,label){
 const card=document.createElement('section');
 card.className='section no-print';
 card.id='smUnifiedProfileCard';

 const head=document.createElement('div');
 head.className='pill-row';
 head.style.justifyContent='space-between';
 const title=document.createElement('h3');
 const cloudHost=document.createElement('div');
 cloudHost.className='control';
 cloudHost.style.cssText='margin:6px 0 8px 0;display:flex;gap:8px;flex-wrap:wrap;';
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
 inheritBox.style.display='flex';
 inheritBox.style.alignItems='center';
 inheritBox.style.gap='8px';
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
 const fLangs=makeInput('profLangsText','text',{maxLength:160});
 grid.append(fFirst.lbl,fLast.lbl,fMiddle.lbl,fBirth.lbl,fGender.lbl,fSpec.lbl,fExp.lbl,fEdu.lbl,fMethod.lbl,fLangs.lbl);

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
  fLangs.inp.value=Array.isArray(src.languages)?src.languages.join(', '):(src.languages||'');

  const disabled=!isPrimary&&usePrimary;
  for(const x of [fFirst,fLast,fMiddle,fBirth,fGender,fSpec,fExp,fEdu,fLangs])x.inp.disabled=disabled;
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
  fLangs.sp.textContent=label('Языки','Забонҳо');
  saveBtn.textContent=label('Сохранить анкету профиля','Сабти маълумоти профил');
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
   languages:fLangs.inp.value.split(',').map(s=>s.trim()).filter(Boolean),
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

  // Sync to Supabase if signed in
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
 });

 return {card,cloudHost,syncLabels,loadData};
}

export function setupWorkspace({configured,school}){
 const article=document.querySelector('article[data-cabinet-id]');if(!article)return;
 const cabinetId=article.dataset.cabinetId;
 const toggle=document.createElement('button');toggle.type='button';toggle.id='workspaceSettingsToggle';toggle.className='theme-toggle';
 toggle.setAttribute('aria-controls','workspaceSettings');
 const drawer=document.createElement('section');drawer.className='section no-print workspace-settings';drawer.id='workspaceSettings';
 const heading=document.createElement('h2');heading.id='workspaceSettingsTitle';heading.tabIndex=-1;drawer.setAttribute('aria-labelledby',heading.id);
 const settingsHeader=document.createElement('div');settingsHeader.className='pill-row';
 const close=document.createElement('button');close.type='button';close.className='button alt';close.id='closeWorkspaceSettings';
 const switchRole=document.createElement('button');switchRole.type='button';switchRole.className='button alt';switchRole.id='switchWorkspaceRole';
 const signOutApp=document.createElement('button');signOutApp.type='button';signOutApp.className='button alt';signOutApp.id='signOutWorkspaceBtn';
 settingsHeader.append(heading,close);drawer.append(settingsHeader);

 const tg=()=>document.documentElement.lang==='tg';
 const label=(ru,tj)=>tg()?tj:ru;

 const profTopBar=document.createElement('div');
 profTopBar.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;margin:8px 0;border-radius:10px;border:1px solid var(--line,#d1d5db);background:rgba(255,255,255,0.03);';
 const profNameEl=document.createElement('strong');
 profNameEl.style.fontSize='15px';
 const profVerifEl=document.createElement('span');
 function syncProfTopBar(){
  let p=null;
  try{p=JSON.parse(persistentStore.getItem('smartmaktab.profile.v1')||'null');}catch{}
  profNameEl.textContent=(p?.fullName||[p?.person?.last,p?.person?.first].filter(Boolean).join(' ')||label('Пользователь','Корбар')).trim();
  const isVer=p?.verificationStatus==='verified';
  profVerifEl.replaceChildren();
  if(isVer){
   const ok=document.createElement('span');
   ok.style.cssText='color:#16a34a;font-weight:650;font-size:13px;display:inline-flex;align-items:center;gap:5px;';
   ok.innerHTML=`${smIcon('checkCircle',15)}<span>${label('Подтверждён','Тасдиқшуда')}</span>`;
   profVerifEl.append(ok);
  }else{
   const vb=document.createElement('button');
   vb.type='button';
   vb.className='button danger';
   vb.style.cssText='padding:5px 12px;min-height:32px;font-size:13px;';
   vb.innerHTML=`${smIcon('shieldCheck',14)}<span>${label('Верификация','Верификатсия')}</span>`;
   vb.addEventListener('click',()=>{
    document.dispatchEvent(new CustomEvent('sm:open-account-verification'));
   });
   profVerifEl.append(vb);
  }
 }
 profTopBar.append(profNameEl,profVerifEl);
 drawer.append(profTopBar);

 const profSubBar=document.createElement('button');
 profSubBar.type='button';
 profSubBar.id='smProfSubBtn';
 profSubBar.style.cssText='width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;margin:0 0 8px 0;border-radius:10px;border:1px solid var(--line,#d1d5db);background:rgba(255,255,255,0.03);color:inherit;text-align:left;font-size:13px;';
 function syncProfSubBar(){
  let p=null;
  try{p=JSON.parse(persistentStore.getItem('smartmaktab.profile.v1')||'null');}catch{}
  const orgId=p?.organizationId||school()?.id||persistentStore.getItem('smartmaktab.cloud.last_org.v1')||'';
  const lic=readCachedLicense(orgId,persistentStore);
  const exp=lic?.expires_at||lic?.trial_ends_at||'';
  const expStr=exp?new Date(exp).toLocaleDateString('ru-RU'):'';
  const isPaid=Boolean(lic?.is_paid||(lic?.status==='active'&&lic?.plan_code&&lic?.plan_code!=='trial'));
  profSubBar.replaceChildren();
  const left=document.createElement('strong');
  left.textContent=label('Услуги','Хизматрасонӣ');
  const right=document.createElement('span');
  if(isPaid){
   right.style.cssText='color:#16a34a;font-weight:600;';
   right.textContent=expStr?label(`Активна · Следующая оплата: ${expStr} · +Pro`,`Обуна фаъол · Пардохти навбатӣ: ${expStr} · +Pro`):label('Оплата активна · +Pro','Обуна фаъол · +Pro');
   profSubBar.style.cursor='pointer';
   profSubBar.disabled=false;
  }else if(lic?.status==='expired'||lic?.status==='suspended'||(exp&&Date.parse(exp)<Date.now())){
   right.style.cssText='color:#dc2626;font-weight:600;';
   right.textContent=label('Срок истёк · Оплатить →','Муҳлати дастрасӣ ба охир расид · Пардохт →');
   profSubBar.style.cursor='pointer';
   profSubBar.disabled=false;
  }else{
   right.style.cssText='color:#d97706;font-weight:600;';
   right.textContent=expStr?label(`Пробный период до ${expStr} →`,`Давраи санҷишӣ то ${expStr} →`):label('Пробный период · Оплатить →','Давраи санҷишӣ · Пардохт →');
   profSubBar.style.cursor='pointer';
   profSubBar.disabled=false;
  }
  profSubBar.append(left,right);
 }
 profSubBar.addEventListener('click',()=>{
  if(profSubBar.disabled)return;
  document.dispatchEvent(new CustomEvent('sm:open-payment-wizard'));
 });
 syncProfSubBar();
 drawer.append(profSubBar);

 const profCard=createProfileManager(cabinetId,tg,label);
 drawer.append(profCard.cloudHost);
 function wrapAccordion(el,customTitle,defaultOpen=false){
  if(!el)return null;
  const det=document.createElement('details');
  det.className='sm-prof-accordion';
  det.open=Boolean(defaultOpen);
  det.style.cssText='margin:8px 0;border:1px solid var(--line,#d1d5db);border-radius:10px;padding:8px 12px;';
  const titleEl=el.querySelector('h2,h3,h4,.eyebrow');
  const sum=document.createElement('summary');
  sum.style.cssText='cursor:pointer;font-weight:600;font-size:14px;list-style:none;display:flex;align-items:center;justify-content:space-between;';
  sum.textContent=(customTitle||titleEl?.textContent||el.id).trim();
  const arrow=document.createElement('span');arrow.style.cssText='opacity:0.65;display:inline-flex;';arrow.innerHTML=smIcon('chevronDown',16);
  sum.append(arrow);
  det.append(sum,el);
  return det;
 }
 drawer.append(wrapAccordion(profCard.card,label('Личные данные и профиль','Маълумоти шахсӣ ва профил'),true));
 const ids=['directorPersonnel','institutionPicker','roleIntake','directorInstitution','directorCourses','directorProfilePanel','teacherWorkplaceScope','teacherWorkplaces','teacherProfilePanel','libraryWorkplaceScope','libraryProfilePanel'];
 const openByDefault=new Set(['directorPersonnel','directorCourses','institutionPicker','roleIntake','directorProfilePanel','teacherWorkplaceScope','teacherWorkplaces','teacherProfilePanel','libraryWorkplaceScope','libraryProfilePanel']);
 for(const id of ids){
  const element=$(id);
  if(element)drawer.append(wrapAccordion(element,null,openByDefault.has(id)));
 }
 const homeLayout=document.createElement('div');homeLayout.id='smHomeLayout';homeLayout.className='sm-home-layout no-print';
 const docSidebarHost=document.createElement('aside');docSidebarHost.id='smDocSidebar';docSidebarHost.className='sm-doc-sidebar';
 const homeMain=document.createElement('div');homeMain.id='smHomeMain';homeMain.className='sm-home-main';
 const mainModules=document.createElement('section');mainModules.id='smMainModules';mainModules.className='sm-module-grid no-print';
 const homeFolderBarHost=document.createElement('div');homeFolderBarHost.id='smHomeFolderBarHost';
 const formsBar=document.createElement('section');formsBar.id='roleFormsBar';formsBar.className='role-forms-bar no-print';
 homeMain.append(mainModules,homeFolderBarHost,formsBar);
 homeLayout.append(docSidebarHost,homeMain);
 article.prepend(drawer,homeLayout);
 const teacher=!!$('teacherSubjects');if(teacher)drawer.append(wrapAccordion($('teacherSubjects'),null,true));
 const settingsFooter=document.createElement('div');
 settingsFooter.className='control';
 settingsFooter.style.cssText='margin-top:16px;padding-top:12px;border-top:1px solid var(--line,#d1d5db);display:flex;gap:10px;flex-wrap:wrap;';
 settingsFooter.append(switchRole,signOutApp);
 drawer.append(settingsFooter);

 const dangerZone=document.createElement('div');
 dangerZone.id='smProfileDangerZone';
 dangerZone.style.cssText='margin-top:14px;padding:12px 14px;border:1px solid rgba(220,38,38,0.35);border-radius:12px;background:rgba(220,38,38,0.05);display:grid;gap:8px;';
 const dangerInfo=document.createElement('div');
 dangerInfo.className='small';
 dangerInfo.style.margin='0';
 const deleteAccountBtn=document.createElement('button');
 deleteAccountBtn.type='button';
 deleteAccountBtn.id='deleteMyAccountBtn';
 deleteAccountBtn.className='button alt';
 deleteAccountBtn.style.cssText='border-color:#dc2626;color:#dc2626;justify-self:start;';
 const deleteAccountStatus=document.createElement('p');
 deleteAccountStatus.id='deleteMyAccountStatus';
 deleteAccountStatus.className='small';
 deleteAccountStatus.setAttribute('role','status');
 deleteAccountStatus.style.cssText='margin:0;color:#dc2626;';
 dangerZone.append(dangerInfo,deleteAccountBtn,deleteAccountStatus);
 drawer.append(dangerZone);
 if($('teacherBookPanel'))article.append($('teacherBookPanel'));

 const actionsEl=document.querySelector('header.top .actions');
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

 const notifState={studentRequests:[],accountVerifications:[]};
 function renderBell(){
  const stuReqs=Array.isArray(notifState.studentRequests)?notifState.studentRequests:[];
  const accReqs=Array.isArray(notifState.accountVerifications)?notifState.accountVerifications:[];
  const total=stuReqs.length+accReqs.length;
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
  titleEl.style.cssText='font-weight:700;font-size:.92rem;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;';
  titleEl.textContent=label(`Уведомления (${total})`,`Огоҳиномаҳо (${total})`);
  bellPopover.append(titleEl);
  if(!total){
   const emptyEl=document.createElement('div');
   emptyEl.className='small';
   emptyEl.textContent=label('Новых уведомлений пока нет.','Ҳоло огоҳиномаи нав нест.');
   bellPopover.append(emptyEl);
   return;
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
    bellPopover.hidden=true;
    bellBtn.setAttribute('aria-expanded','false');
    document.dispatchEvent(new CustomEvent('sm:open-phase2-panel',{detail:{panelId:'smStudentsPanel',subtab:'requests'}}));
   });
   bellPopover.append(item);
  }
 }
 bellBtn.addEventListener('click',ev=>{
  ev.stopPropagation();
  const nextOpen=bellPopover.hidden;
  bellPopover.hidden=!nextOpen;
  bellBtn.setAttribute('aria-expanded',String(nextOpen));
 });
 document.addEventListener('click',ev=>{
  if(!bellPopover.hidden&&!bellWrap.contains(ev.target)){
   bellPopover.hidden=true;
   bellBtn.setAttribute('aria-expanded','false');
  }
 });
 document.addEventListener('sm:notifications-updated',ev=>{
  const d=ev?.detail||{};
  if(Array.isArray(d.studentRequests))notifState.studentRequests=d.studentRequests;
  if(Array.isArray(d.accountVerifications))notifState.accountVerifications=d.accountVerifications;
  renderBell();
 });
 renderBell();

 const themeEl=$('themeToggle');
 if(themeEl)themeEl.before(bellWrap,toggle); else actionsEl?.append(bellWrap,toggle);
 mountAliyaHeaderTrigger(actionsEl,()=>({orgId:school?.()?.id||'',activePosition:cabinetId}));

 setupSchoolForms(article,formsBar,school);setupCloudWorkspace(article,profCard.cloudHost,school);
 const views=initWorkspaceViews(article);

 setupUnifiedUpdateMenu($('themeToggle')||actionsEl);

 for(const id of ['workspaceSettings','teacherBookPanel','schoolOperations','schoolForms','pilotCertificate','cloudWorkspacePanel'])$(id)?.classList.add('sm-screen');
 const entries={directorPlanPanel:['План работы','Нақшаи кор','▤'],libraryPlanPanel:['План библиотеки','Нақшаи китобхона','▤'],raesatCoverage:['Полнота сведений','Пуррагии маълумот','▤']};
 for(const [id,values] of Object.entries(entries))views.shortcut(id,...values);
 setupPhase2Panels(article,mainModules,school,views);
 setupDocumentSidebar({
  layoutHost:homeLayout,
  sidebarHost:docSidebarHost,
  homeFolderBarHost,
  cabinetId,
  getSchool:school,
  persistentStore,
 });

 function sync(){
  const title=label('Профиль','Профил');
  toggle.innerHTML=`${smIcon('user',15)}<span>${title}</span>`;toggle.setAttribute('aria-label',title);
  toggle.setAttribute('aria-expanded',String(views.current()==='workspaceSettings'));
  heading.textContent=label('Профиль и настройки','Профил ва танзимот');
  close.innerHTML=`${smIcon('x',15)}<span>${label('Закрыть','Пӯшидан')}</span>`;
  switchRole.innerHTML=`${smIcon('users',15)}<span>${label('Сменить должность','Иваз кардани вазифа')}</span>`;
  signOutApp.innerHTML=`${smIcon('logOut',15)}<span>${label('Выйти','Баромадан')}</span>`;
  const syncDangerZone=()=>{
   const hasCloudSession=Boolean(readJsonStore(cloudSessionKey)?.access_token);
   const isSuperAdmin=readJsonStore(profileKey)?.isSuperAdmin===true;
   dangerZone.hidden=!hasCloudSession||isSuperAdmin;
   dangerInfo.textContent=label(
    'Удаление аккаунта навсегда сотрёт вашу учётную запись, привязки, личные папки, черновики документов, чеки и устройства.',
    'Нест кардани ҳисоб сабти корбарӣ, пайвастшавиҳо, папкаҳои шахсӣ, лоиҳаҳои ҳуҷҷатҳо, чекҳо ва дастгоҳҳои шуморо бебозгашт пок мекунад.',
   );
   if(!deleteAccountBtn.disabled){
    deleteAccountBtn.innerHTML=`${smIcon('trash',15)}<span>${label('Удалить аккаунт навсегда','Нест кардани ҳисоб (пурра)')}</span>`;
   }
  };
  syncDangerZone();
  const badge=$('workspaceSchool');
  if(badge)badge.textContent=school()?.name??label('Не выбрано','Интихоб нашудааст');
  profCard.syncLabels();
  syncProfTopBar();
  syncProfSubBar();
  renderBell();
  views.refresh();
 }
 function setSettings(open){if(open)views.open('workspaceSettings',toggle);else views.close('workspaceSettings');sync();}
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
 sync();
 if(!configured)views.open('workspaceSettings',toggle,{focus:false});
}
