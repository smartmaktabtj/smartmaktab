import {createCloudClient} from './cloud-client.mjs';
import {getLanguage,saveLanguage} from './language.mjs';
import {setupWorkspace} from './workspace-page.mjs';
import {mountClassPicker} from './class-picker.mjs';
import {validSchools,schoolNames,findDemoSchools} from './schools.mjs';
import {installTheme} from './theme.mjs';
import {viewerContext,offlineViewer,tabStorage,persistentStore,saveActiveResume,cabinetPageURL,appRoot as root,openCabinetView,cabinetFormAction,publishTheme,publishLanguage} from './cabinet-runtime.mjs';
const $ = id => document.getElementById(id);
export {schoolNames as demoSchoolNames,findDemoSchools} from './schools.mjs';
export const teacherWorkplacesKey='smartmaktab.demo.teacher-workplaces.v1';
function isUuid(v){return typeof v==='string'&&/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|custom-[a-z0-9-]+)$/i.test(v);}
export function readTeacherWorkplaces(){
  try{ const value=JSON.parse(tabStorage.getItem(teacherWorkplacesKey));return Array.isArray(value)?[...new Set(value.filter(id=>validSchools.has(id)||isUuid(id)))]:[]; }catch{return [];}
}
const searchParams=cabinetPageURL.searchParams;
let lang='tg';
saveLanguage('tg');
const texts=[...document.querySelectorAll('[data-tg]')].map(node=>[node,node.textContent]);
const placeholders=[...document.querySelectorAll('[data-tg-placeholder]')].map(node=>[node,node.placeholder]);
const dict={
  selectSchool:'Аввал мактабро интихоб кунед, баъд утоқи онро кушоед.',
  noResults:'Натиҷа ёфт нашуд. Калимаи дигарро ҷустуҷӯ кунед.',
  count:'Саҳифаҳои намоён: ',
  noneSchool:'Мактаб интихоб нашудааст'
};
const t=key=>dict[key];
const section=$('cabinetSection'), query=$('cabinetQuery');
const listLinks=[...document.querySelectorAll('[data-cabinet-link]')];
const sections=[...document.querySelectorAll('[data-cabinet-section]')];
const listPath=new Map(listLinks.map(link=>[link,link.getAttribute('href')]));
const profileKey='smartmaktab.profile.v1';
function readSavedProfile(){
  try{const raw=persistentStore.getItem(profileKey)||tabStorage.getItem(profileKey);return raw?JSON.parse(raw):null;}catch{return null;}
}
const urlSchool=searchParams.get('school')||'';
const savedProf=readSavedProfile();
let verifiedSchoolId=savedProf?.verificationStatus==='verified'&&savedProf?.primaryPosition==='school-director'?savedProf.organizationId:'';
let registeredSchools=[];let schoolCatalogError='';
const schoolClient=createCloudClient({storage:persistentStore});
let fromURL=validSchools.has(urlSchool)?urlSchool:(isUuid(urlSchool)?urlSchool:(isUuid(savedProf?.organizationId)?savedProf.organizationId:''));
if(verifiedSchoolId)fromURL=verifiedSchoolId;
function schoolDisplayName(id){
  if(!id)return '';
  const registered=registeredSchools.find(s=>s.id===id);if(registered)return registered.name;
  if(schoolNames[id])return schoolNames[id];
  try{
    const customs=JSON.parse(persistentStore.getItem('smartmaktab.custom_schools.v1')||'[]');
    const hit=Array.isArray(customs)?customs.find(x=>x.id===id):null;
    if(hit?.name&&!isUuid(hit.name))return hit.name;
  }catch{}
  const prof=readSavedProfile();
  if(prof?.organizationId===id&&prof?.organizationName&&!isUuid(prof.organizationName))return prof.organizationName;
  return ''; // Never display an internal organization ID as a school name.
}
export let selectedDemoSchool=fromURL ? Object.freeze({id:fromURL,name:schoolDisplayName(fromURL)}) : null;
const cabinet=document.querySelector('[data-cabinet-id]');
const actionsEl=document.querySelector('header.top .actions');
const themeButton=cabinet?document.createElement('button'):null;
if(themeButton&&actionsEl){themeButton.id='themeToggle';themeButton.type='button';themeButton.className='theme-toggle';actionsEl.append(themeButton);}
const theme=themeButton?installTheme(themeButton,{initial:viewerContext?.theme,onChange:publishTheme}):null;
const workspaceKey='smartmaktab.demo.workspace.v1';
function getWorkspace(){
  if(!cabinet)return null;
  try{
    const rawWs=tabStorage.getItem(workspaceKey)||persistentStore.getItem(workspaceKey);
    const data=JSON.parse(rawWs);
    const assignedRaw=data?.schools?.[cabinet.dataset.cabinetId]??'';
    const assigned=typeof assignedRaw==='object'&&assignedRaw!==null?(assignedRaw.id??''):assignedRaw;
    const teacherAlternate=cabinet.dataset.cabinetId==='school-teacher'&&readTeacherWorkplaces().includes(fromURL);
    if(!data||(assigned!==fromURL&&!(isUuid(assigned)&&!fromURL)&&!teacherAlternate)||!Array.isArray(data.roles)||data.roles.length<1||data.roles.length>20||data.roles[0]?.id!==data.primary)return null;
    if(!data.roles.every(role=>role&&typeof role.id==='string'&&typeof role.title==='string'&&role.title.length<=150&&
      typeof role.path==='string'&&/^cabinets\/(?:[a-z-]+\/)*[a-z-]+\.html$/.test(role.path)))return null;
    if(new Set(data.roles.map(role=>role.path)).size!==data.roles.length)return null;
    const current=data.roles.find(role=>role.id===cabinet.dataset.cabinetId&&new URL(role.path,root).pathname===cabinetPageURL.pathname);
    return current?data:null;
  }catch{return null;}
}
const workspace=getWorkspace();
function currentResumeRoute(){
  if(!cabinet)return '';
  const rel=(cabinetPageURL.pathname.startsWith(root.pathname)?cabinetPageURL.pathname.slice(root.pathname.length):cabinetPageURL.pathname).replace(/^\//,'');
  const params=new URLSearchParams();
  if(fromURL)params.set('school',fromURL);
  params.set('lang',lang);
  return `${rel}?${params.toString()}`;
}
if(workspace&&cabinet){saveActiveResume({role:cabinet.dataset.cabinetId,school:fromURL,lang,route:currentResumeRoute()});}
const switcher=workspace&&workspace.roles.length>1?document.createElement('select'):null;
const switchLabel=switcher?document.createElement('label'):null;
const switchCaption=switcher?document.createElement('span'):null;
if(switcher){
  switcher.id='workspaceSwitch';switcher.className='lang-select';switchLabel.className='workspace-switch';
  switchLabel.append(switchCaption,switcher);
  const anchor=$('themeToggle')||actionsEl?.lastElementChild;
  if(anchor)anchor.before(switchLabel);else actionsEl?.append(switchLabel);
  switcher.addEventListener('change',()=>{
    const selected=workspace.roles.find(role=>role.id===switcher.value);
    if(!selected||selected.id===cabinet.dataset.cabinetId)return;
    const dest=new URL(selected.path,root);
    const target=workspace.schools?.[selected.id];
    if(validSchools.has(target)||isUuid(target))dest.searchParams.set('school',target);
    dest.searchParams.set('lang',lang);
    openCabinetView(dest);
  });
}
function refreshSwitcher(){
  if(!switcher)return;
  switchCaption.textContent='Утоқҳои ман';
  switcher.replaceChildren(...workspace.roles.map(role=>new Option(role.title+(role.id===workspace.primary?' · асосӣ':''),role.id)));
  switcher.value=cabinet.dataset.cabinetId;
}
function refreshLinks(){
  const chosen=cabinet?fromURL:'';
  for(const [link,original] of listPath) {
    const dest=new URL(original,cabinetPageURL);
    dest.searchParams.set('lang',lang);
    if(chosen && (!link.dataset.group || link.dataset.group==='school')) dest.searchParams.set('school',chosen);
    link.href=dest;
  }
  const brand=document.querySelector('.brand');
  if(cabinet&&brand){
    const setupDest=new URL('index.html',root);
    setupDest.searchParams.set('setup','1');
    setupDest.searchParams.set('lang',lang);
    brand.href=setupDest;
  }
}
function refreshDirectory(){
  if(!section) return;
  const term=query.value.trim().toLocaleLowerCase();
  let count=0;
  for(const group of sections){
    let found=0;
    const active=section.value==='all'||section.value===group.dataset.cabinetSection;
    for(const entry of group.querySelectorAll('[data-cabinet-entry]')){
      entry.hidden=!active||!entry.textContent.toLocaleLowerCase().includes(term);
      if(!entry.hidden) found++;
    }
    group.hidden=!found;
    count+=found;
  }
  $('directoryStatus').textContent=count?(t('count')+count):t('noResults');
}
function applyLanguage(){
  document.documentElement.lang='tg';theme?.refresh();
  for(const [node] of texts) node.textContent=node.dataset.tg;
  for(const [node] of placeholders)node.placeholder=node.dataset.tgPlaceholder;
  if($('selectedSchool')) $('selectedSchool').textContent=schoolDisplayName(fromURL)||t('noneSchool');
  refreshLinks(); refreshDirectory(); refreshSwitcher();refreshRoleUI();
  document.dispatchEvent(new Event('cabinet:language'));
}
function readHash(){
  const key=(viewerContext?.hash||location.hash).slice(1);
  if(section) { section.value=sections.some(el=>el.id===key)?key:'all'; refreshDirectory(); }
}
section?.addEventListener('change',()=>{ try { history.replaceState(null,'', section.value==='all'?'#all':`#${section.value}`); } catch {} refreshDirectory(); });
query?.addEventListener('input',refreshDirectory);
window.addEventListener('hashchange',readHash);

const roleCopy={saved:'Варақа пур шуд. Акнун мактабро интихоб кунед.',invalid:'Майдонҳои ҳатмиро пур кунед.',choose:'Аз рӯйхат интихоб кунед',nothing:'Мактаб ёфт нашуд.',selected:'Интихоб шуд: '};
const rt=key=>roleCopy[key];
const roleForm=$('roleIntakeForm'),picker=$('institutionPicker');
let intakeReady=!!fromURL,intakeNote='';
function takeSetup(){
 const id=cabinet?.dataset.cabinetId,key=`smartmaktab.demo.role-setup.v3.${id}`,savedKey=`smartmaktab.demo.saved-setup.v3.${id}`;
 if(!id)return null;
 try{
  const raw=tabStorage.getItem(key);
  if(raw){
   tabStorage.removeItem(key);
   const data=JSON.parse(raw);
   if(data?.school===fromURL&&data.expires>=Date.now()&&data.fields&&typeof data.fields==='object'){
    persistentStore.setItem(savedKey,JSON.stringify({school:data.school,fields:data.fields,first:data.first,last:data.last}));
    return data;
   }
  }
  const durable=JSON.parse(persistentStore.getItem(savedKey));
  return durable?.school===fromURL&&durable.fields&&typeof durable.fields==='object'?durable:null;
 }catch{return null;}
}
export const roleSetup=takeSetup();
let roleClassFields=[];

export function takeRolePerson(){
  const id=cabinet?.dataset.cabinetId;if(!id)return null;
  const key=`smartmaktab.demo.role-name.v2.${id}`,savedKey=`smartmaktab.demo.saved-name.v2.${id}`;
  try{
    const raw=tabStorage.getItem(key);
    if(raw){
      tabStorage.removeItem(key);
      const data=JSON.parse(raw);
      if(data?.expires>=Date.now()&&[data.first,data.last].every(v=>typeof v==='string'&&v.length<=60)){
        persistentStore.setItem(savedKey,JSON.stringify({first:data.first,last:data.last}));
        return data;
      }
    }
    const durable=JSON.parse(persistentStore.getItem(savedKey));
    if(durable&&[durable.first,durable.last].every(v=>typeof v==='string'&&v.length<=60))return durable;
  }catch{}
  return null;
}
export function enableInstitutionPicker(){
  intakeReady=true;refreshRoleUI();
  if(!selectedDemoSchool)$('institutionSearch')?.focus();
}
function renderSchools(){
  if(!picker)return;
  const choice=$('institutionChoice'),previous=choice.value,needle=$('institutionSearch').value.trim().toLocaleLowerCase();
  const rows=registeredSchools.filter(s=>`${s.name} ${s.school_code||''}`.toLocaleLowerCase().includes(needle));
  choice.replaceChildren(new Option(rt('choose'),''),...rows.map(s=>new Option(s.name,s.id)));
  const ids=rows.map(s=>s.id);
  choice.value=ids.includes(previous)?previous:(ids.includes(fromURL)?fromURL:(ids.length===1?ids[0]:''));
  const locked=Boolean(verifiedSchoolId&&cabinet?.dataset.cabinetId==='school-director');
  choice.disabled=locked;$('institutionSearch').disabled=locked;
  $('institutionStatus').textContent=locked?'Мактаб аз ҷониби маориф тасдиқ шудааст. Барои иваз кардан ба маориф муроҷиат кунед.':schoolCatalogError||(!rows.length?rt('nothing'):fromURL?rt('selected')+schoolDisplayName(fromURL):'');
  $('confirmInstitution').disabled=locked||!choice.value;

}
function refreshRoleUI(){
  roleClassFields.forEach(({picker})=>picker.refresh());
  if(picker){
    picker.hidden=!intakeReady;
    document.querySelectorAll('[data-institution-link]').forEach(link=>link.hidden=!intakeReady);
    if($('roleIntakeStatus'))$('roleIntakeStatus').textContent=intakeNote?rt(intakeNote):'';
    renderSchools();
  }
}
if(roleForm){
 const fields=[...roleForm.querySelectorAll('[data-intake-field]')],person=roleSetup??takeRolePerson();
 for(const input of fields){
  const key=input.dataset.intakeField;const data=['first','last'].includes(key)?person?.[key]:roleSetup?.fields?.[key];
  if(typeof data==='string'&&data.length<=input.maxLength)input.value=data;
 }
 roleClassFields=[...roleForm.querySelectorAll('[data-role-class]')].map(node=>({node,picker:mountClassPicker(node,{multiple:node.dataset.roleClass==='multi',value:roleSetup?.fields?.[node.dataset.field]??[]})}));
 roleForm.inert=false;
 cabinetFormAction(roleForm,$('saveRoleIntake'),()=>{
   const blank=fields.find(input=>input.required&&!input.value.trim());
   const missing=roleClassFields.find(({node,picker})=>node.dataset.required==='true'&&!picker.read().length);
   if(blank||missing){intakeNote='invalid';refreshRoleUI();if(blank)blank.focus();else missing.picker.focus();return;}
   intakeNote='saved';enableInstitutionPicker();
 });
}
$('institutionSearch')?.addEventListener('input',renderSchools);
$('institutionChoice')?.addEventListener('change',()=>{$('confirmInstitution').disabled=!$('institutionChoice').value;});
export function chooseInstitution(id,{setAsWorkspace=true}={}){
  if(verifiedSchoolId&&cabinet?.dataset.cabinetId==='school-director'&&id!==verifiedSchoolId){renderSchools();return false;}
  if((!validSchools.has(id)&&!isUuid(id))||id===fromURL)return;
  fromURL=id;selectedDemoSchool=Object.freeze({id,name:schoolDisplayName(id)});intakeReady=true;
  if(workspace&&setAsWorkspace){
    workspace.schools??={};workspace.schools[cabinet.dataset.cabinetId]=id;
    try{tabStorage.setItem(workspaceKey,JSON.stringify(workspace));}catch{}
  }
  cabinetPageURL.searchParams.set('school',id);
  cabinetPageURL.searchParams.set('lang',lang);
  if(!offlineViewer)try{history.replaceState(null,'',cabinetPageURL);}catch{}
  if((workspace&&setAsWorkspace)||globalThis.SmartMaktabSqlite)saveActiveResume({role:cabinet.dataset.cabinetId,school:id,lang,route:currentResumeRoute()});
  document.dispatchEvent(new Event('cabinet:school'));
  applyLanguage();
}
$('confirmInstitution')?.addEventListener('click',()=>{if(intakeReady)chooseInstitution($('institutionChoice').value);});
if(offlineViewer){
 document.addEventListener('click',event=>{
  const anchor=event.target.closest('a[href]');if(!anchor)return;
  const href=anchor.getAttribute('href');if(!href||href.startsWith('#'))return;
  const url=new URL(href,cabinetPageURL);
  if(url.origin!==cabinetPageURL.origin)return;
  event.preventDefault();openCabinetView(url);
 });
}
// A selected cloud school in the cabinet URL is enough to open Home. Session and
// profile hydration can happen later (or be unavailable on a reload); this is
// only a navigation decision, not an authorization check.
// Cloud membership may arrive after initial rendering; refresh the displayed name
// without changing the selected organization or using another account's name.
document.addEventListener('sm:cloud-context-changed',()=>{
  if(!selectedDemoSchool)return;
  const name=schoolDisplayName(selectedDemoSchool.id);
  selectedDemoSchool=Object.freeze({id:selectedDemoSchool.id,name});
  if($('selectedSchool'))$('selectedSchool').textContent=name||t('noneSchool');
});
const hasSelectedCloudSchool=Boolean(selectedDemoSchool&&isUuid(selectedDemoSchool.id));
setupWorkspace({configured:(!!workspace||hasSelectedCloudSchool)&&!!selectedDemoSchool,school:()=>selectedDemoSchool});
applyLanguage(); readHash();

if(picker){
 schoolClient.fetchRegistrationBootstrap().then(data=>{
  registeredSchools=(Array.isArray(data?.schools)?data.schools:[]).filter(s=>isUuid(s?.id)&&!String(s.id).startsWith('custom-')&&typeof s.name==='string');
  renderSchools();
 }).catch(()=>{schoolCatalogError='Рӯйхати мактабҳо дастрас нест. Баъдтар дубора кӯшиш кунед.';renderSchools();});
 if(schoolClient.session?.access_token)schoolClient.getWorkspaceContext().then(ctx=>{
  const m=(ctx?.memberships||[]).find(m=>m.primary_position==='school-director'&&m.verification_status==='verified');
  if(m){verifiedSchoolId=m.organization_id;if(fromURL!==verifiedSchoolId)chooseInstitution(verifiedSchoolId);renderSchools();}
 }).catch(()=>{});
}
