/* v5 inner screens: one set of live controls, two intentional layouts.
 * No sample records, simulated payments, sessions or notification settings. */
import {smIcon} from './sm-icons.mjs';

export function mountV5Panels({article,views,store}){
 const $=id=>document.getElementById(id);
 const text=(tg,ru)=>document.documentElement.lang==='ru'?ru:tg;
 const make=(tag,cls,value)=>{const n=document.createElement(tag);n.className=cls||'';if(value)n.textContent=value;return n;};
 const root=document.documentElement;
 const phone=matchMedia('(max-width:960px)');
 const titles={smStudentsPanel:'graduationCap',smTeacherWorkloadPanel:'clock',smPayrollPanel:'creditCard',smGradesPanel:'barChart',smAnalyticsPanel:'trendingUp',smUsersPanel:'users',workspaceSettings:'user',smPersonalLibraryPanel:'bookOpen',cloudWorkspacePanel:'shieldCheck'};
 const bar=document.querySelector('.sm-view-bar');
 const subtitle=make('small','sm-v5-view-subtitle');
 const titleIcon=make('span','sm-v5-view-icon');titleIcon.setAttribute('aria-hidden','true');
 bar?.append(subtitle,titleIcon);
 function syncScreen(){
  root.dataset.smViewport=phone.matches?'phone':'desktop';
  const id=article.dataset.smScreen||'';
  root.classList.toggle('sm-v5-inner-screen',Boolean(id));
  if(!id)return;
  const panel=$(id);if(!panel)return;
  // The section name can arrive after the asynchronous panel render.
  const heading=panel.querySelector('h2,h3');
  const label=bar?.querySelector(':scope>span:not(.sm-v5-view-icon)');
  if(label&&heading&&label.textContent!==heading.textContent)label.textContent=heading.textContent;
  const totals=[...panel.querySelectorAll('.sm-p2-kpi')].slice(0,2).map(k=>`${k.querySelector('b')?.textContent||'—'} ${k.querySelector('span')?.textContent||''}`);
  const sub=id==='workspaceSettings'?panel.querySelector('.sm-prof-subline')?.textContent:totals.join(' · ');
  if(subtitle.textContent!==(sub||''))subtitle.textContent=sub||'';
  const icon=titles[id]||'clipboard';
  if(titleIcon.dataset.icon!==icon){titleIcon.dataset.icon=icon;titleIcon.innerHTML=smIcon(icon,18);}
 }
 new MutationObserver(syncScreen).observe(article,{attributes:true,attributeFilter:['data-sm-screen']});
 document.addEventListener('sm:v5-panel-rendered',syncScreen);
 phone.addEventListener('change',syncScreen);

 // Match the v5 registry composition: search + import/add actions before the
 // list. On phones, the existing editing forms expand in place only when needed.
 const formState=new Map();let studentQuery='';
 function decorateRegistry(){
  const panel=$('smStudentsPanel');if(!panel||panel.querySelector('.sm-v5-registry-toolbar'))return;
  const file=$('smStuFile'),addForm=$('smStuAddForm');
  if(!file||!addForm)return; // requests tab has its own live controls
  const toolbar=make('div','sm-v5-registry-toolbar');
  const searchLabel=make('label','sm-v5-registry-search');searchLabel.innerHTML=smIcon('search',16);
  const search=make('input');search.type='search';search.value=studentQuery;
  search.placeholder=text('Ҷустуҷӯи ном ё синф…','Поиск по имени или классу…');search.setAttribute('aria-label',search.placeholder);searchLabel.append(search);
  const wrapForm=(node,key,label)=>{
   if(!node)return null;
   const details=make('details','sm-v5-registry-form');details.dataset.v5Form=key;
   details.open=formState.get(key)??!phone.matches;
   const summary=make('summary','sm-v5-registry-form-label',label);node.before(details);details.append(summary,node);
   details.addEventListener('toggle',()=>formState.set(key,details.open));return details;
  };
  const importDetails=wrapForm(file.closest('.sm-p2-grid'),'import',text('Воридоти рӯйхати хонандагон','Импорт списка учеников'));
  const addDetails=wrapForm(addForm,'add',text('Иловаи хонанда','Добавить ученика'));
  for(const [key,icon,label,target,input] of [
   ['import','upload',text('Воридот','Импорт'),importDetails,file],
   ['add','plus',text('Хонанда','Ученик'),addDetails,$('smStuName')],
  ]){
   const b=make('button',`button ${key==='add'?'':'alt'}`);b.type='button';b.dataset.v5RegistryAction=key;b.innerHTML=`${smIcon(icon,15)}<span>${label}</span>`;
   b.addEventListener('click',()=>{target.open=true;formState.set(key,true);target.scrollIntoView({block:'nearest',behavior:'instant'});input?.focus({preventScroll:true});});toolbar.append(b);
  }
  toolbar.prepend(searchLabel);
  const kpis=panel.querySelector('.sm-p2-kpis');if(kpis)kpis.after(toolbar);else panel.prepend(toolbar);
  const filter=()=>{
   studentQuery=search.value.trim().toLocaleLowerCase();
   for(const row of panel.querySelectorAll('.sm-v5-card-table tbody tr')){
    const values=[...row.querySelectorAll('input:not([type=checkbox]),select')].map(n=>n.value).join(' ');
    row.hidden=Boolean(studentQuery&&!`${values} ${row.textContent}`.toLocaleLowerCase().includes(studentQuery));
   }
  };
  search.addEventListener('input',filter);
  // Rendering decorators finish in the current frame, then apply the same query.
  requestAnimationFrame(filter);
 }
 document.addEventListener('sm:v5-panel-rendered',decorateRegistry);
 decorateRegistry();
 // Add the icon tile and field-count subtitle from the supplied profile layout.
 for(const details of document.querySelectorAll('.sm-prof-accordion')){
  const summary=details.querySelector(':scope>summary');if(!summary)continue;
  const name=summary.firstElementChild;if(name)name.classList.add('sm-v5-acc-title');
  const body=make('span','sm-v5-acc-copy');
  const count=make('small','sm-v5-acc-count');
  const tile=make('span','sm-v5-acc-icon');tile.setAttribute('aria-hidden','true');
  const icon=details.dataset.profGroup==='school'?'building':details.dataset.accTarget==='smUnifiedProfileCard'?'info':'fileText';
  tile.innerHTML=smIcon(icon,18);
  name?.before(tile,body);if(name)body.append(name);body.append(count);
  const updateCount=()=>{
   const fields=[...details.querySelectorAll('input:not([type=hidden]):not([type=checkbox]),select,textarea')].filter(n=>!n.closest('[hidden]'));
   const filled=fields.filter(n=>n.value?.trim()).length;
   count.textContent=fields.length?text(`${fields.length} майдон · ${filled} пур шудааст`,`${fields.length} полей · заполнено ${filled}`):text('Маълумот ва танзимот','Данные и настройки');
  };
  details.addEventListener('input',updateCount);details.addEventListener('toggle',updateCount);document.addEventListener('cabinet:language',updateCount);updateCount();
 }
 const profile=$('workspaceSettings');
 const appearance=make('section','sm-v5-preferences');appearance.dataset.profGroup='account';appearance.hidden=true;
 const appearanceTitle=make('h3','sm-v5-settings-heading');
 const appearanceCard=make('div','sm-v5-settings-card');
 const themeRow=make('div','sm-v5-settings-row');
 const themeLabel=make('span','sm-v5-settings-label');
 const themeOptions=make('div','sm-v5-segment');themeOptions.setAttribute('role','group');
 const themeButtons=['light','dark'].map(value=>{
  const b=make('button');b.type='button';b.dataset.v5Theme=value;b.setAttribute('aria-pressed','false');
  b.addEventListener('click',()=>{if(root.dataset.theme!==value)$('themeToggle')?.click();});themeOptions.append(b);return b;
 });
 themeRow.append(themeLabel,themeOptions);
 const compactRow=make('div','sm-v5-settings-row');
 const compactLabel=make('span','sm-v5-settings-label');
 const compactText=make('b'),compactNote=make('small');compactLabel.append(compactText,compactNote);
 const compact=make('button','sm-v5-switch');compact.type='button';compact.setAttribute('role','switch');compact.id='smV5CompactToggle';compact.append(make('i'));
 let dense=false;try{dense=store?.getItem('smartmaktab.ui.compact.v1')==='1';}catch{}
 const setDense=value=>{dense=value;root.classList.toggle('sm-v5-compact',value);compact.setAttribute('aria-checked',String(value));};
 setDense(dense);compact.addEventListener('click',()=>{setDense(!dense);try{store?.setItem('smartmaktab.ui.compact.v1',dense?'1':'0');}catch{}});
 compactRow.append(compactLabel,compact);appearanceCard.append(themeRow,compactRow);
 const securityTitle=make('h3','sm-v5-settings-heading');
 const securityCard=make('div','sm-v5-settings-card');
 const securityButton=make('button','sm-v5-settings-row sm-v5-settings-link');securityButton.type='button';
 securityButton.addEventListener('click',()=>$('cloudSystemTriggerBtn')?.click());
 securityCard.append(securityButton);
 appearance.append(appearanceTitle,appearanceCard,securityTitle,securityCard);
 const firstAccount=profile?.querySelector('[data-prof-group=account]');
 if(firstAccount)firstAccount.before(appearance);else profile?.append(appearance);
 function syncAppearance(){
  appearanceTitle.textContent=text('Намуди барнома','Внешний вид');themeLabel.textContent=text('Мавзӯъ','Тема');
  themeOptions.setAttribute('aria-label',themeLabel.textContent);
  themeButtons.forEach((b,i)=>{const value=i?'dark':'light';b.innerHTML=`${smIcon(i?'moon':'sun',15)}<span>${i?text('Торик','Тёмная'):text('Равшан','Светлая')}</span>`;b.setAttribute('aria-pressed',String(root.dataset.theme===value));});
  compactText.textContent=text('Намуди зич','Компактный вид');compactNote.textContent=text('Камтар фосила, бештар маълумот','Меньше отступов, больше данных');compact.setAttribute('aria-label',compactText.textContent);
  securityTitle.textContent=text('Амният ва дастгоҳҳо','Безопасность и устройства');
  securityButton.innerHTML=`${smIcon('shieldCheck',20)}<span class="sm-v5-settings-label"><b>${text('Ҳисоб, верификатсия ва дастгоҳҳо','Аккаунт, верификация и устройства')}</b><small>${text('Идоракунии пайвастшавии воқеии ҳисоб','Управление реальным подключением аккаунта')}</small></span>${smIcon('chevronRight',16)}`;
 }
 new MutationObserver(syncAppearance).observe(root,{attributes:true,attributeFilter:['data-theme']});
 // The original single toggle remains supported; segmented controls replace its UI.
 document.querySelector('.sm-v5-profile-theme')?.setAttribute('hidden','');
 document.addEventListener('cabinet:language',()=>{syncAppearance();syncScreen();});
 syncAppearance();syncScreen();
}
