import {installMockSupabase,TEST_SCHOOL_UUID_88,openView,backView,homeView} from './onboarding-fixtures.mjs';
import {pickClass} from './onboarding-fixtures.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {chromium} from './helpers/launch.mjs';
const base=process.env.SM_BASE_URL??'http://localhost:4180';
async function openProfileSection(page,id){
 const section=page.locator(`details[data-acc-target="${id}"]`);
 if(!await section.evaluate(node=>node.open))await section.locator(':scope > summary').click();
}
async function fillDirector(page){
 for(const [key,value] of Object.entries({directorFirst:'Демо',directorLast:'Озмоиш',directorBirth:'1980',directorEduYears:'20',directorLeadYears:'10',directorUniversity:'Донишгоҳи шартӣ',directorSpecialty:'Ихтисоси шартӣ'})) await page.locator(`#${key}`).fill(value);
 await page.locator('#directorDiploma').selectOption('master');
 await page.locator('#directorCategory').selectOption('none');
 await page.locator('#directorPersonnelSave').click();
}
async function fillBasic(page){
 for(const node of await page.locator('#roleIntake input[required]').all())await node.fill('Демо');
 for(const node of await page.locator('#roleIntake [data-role-class]').all())await pickClass(node,'5В',(await node.locator('[data-add-class]').count())>0);
 await page.locator('#saveRoleIntake').click();
}
test('all 24 cabinets unlock a picker with the complete roster after their own profile',async()=>{
 const roster=JSON.parse(await readFile(new URL('../shared/cabinet-registry.json',import.meta.url),'utf8'));
 assert.equal(roster.length,24);
 const browser=await chromium.launch();
 try{
  const workers=3;
  await Promise.all(Array.from({length:workers},async(_,worker)=>{
   const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
   page.setDefaultTimeout(12000);
   await installMockSupabase(page);
   const errors=[];page.on('pageerror',error=>errors.push(error.message));
   for(const role of roster.filter((_,i)=>i%workers===worker)){
    await page.goto(`${base}/${role.path}?lang=tg`);
    await page.locator('html.sm-workspace-ready').waitFor();
    assert.equal(await page.locator('#workspaceSettings').isVisible(),false,'main keeps Home as the initial view');
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('#workspaceSettings').waitFor();
    const picker=page.locator('#institutionPicker');assert.equal(await picker.isVisible(),false,role.id);
    await openProfileSection(page,role.id==='school-director'?'directorPersonnel':'roleIntake');
    await (role.id==='school-director'?fillDirector:fillBasic)(page);
    await openProfileSection(page,'institutionPicker');
    await picker.waitFor();
    const choices=await page.locator('#institutionChoice option').allTextContents();
    assert.deepEqual(choices.slice(1),['МТМУ № 1','МТМУ № 4','МТМУ № 88'],role.id);
    await page.locator('#institutionSearch').fill('МТМУ № 88');
    assert.equal(await page.locator('#institutionChoice').inputValue(),TEST_SCHOOL_UUID_88);
    await page.locator('#confirmInstitution').click();
    assert.equal(new URL(page.url()).searchParams.get('school'),TEST_SCHOOL_UUID_88,role.id);
    if(role.id==='school-director'){
     await openProfileSection(page,'directorProfilePanel');
     assert.match(await page.locator('#directorPersonnelValues').textContent(),/Донишгоҳи шартӣ/);
     assert.equal(await page.locator('#directorProfilePanel').isVisible(),true);
    }
    assert.match(await page.locator('#institutionStatus').textContent(),/МТМУ № 88/);
   }
   assert.deepEqual(errors,[]);
   await page.close();
  }));
 }finally{await browser.close();}
});
test('clean single-column header stays pinned at top without sidebar rail across desktop and mobile',async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:1150,height:640},serviceWorkers:'block'});
  await page.goto(`${base}/cabinets/school/director.html?school=demo-a&lang=tg`);
  assert.equal(await page.locator('.rail').count(),0);
  assert.equal(await page.locator('#cabinetRailToggle').count(),0);
  assert.equal(await page.locator('#cabinetRailNav').count(),0);
  assert.equal(await page.locator('#cabinetLang').count(),0);
  const top=page.locator('header.top');
  assert.equal(Math.round((await top.boundingBox()).y),0);
  assert.equal(await page.locator('header.top h1.crumb').textContent(),'Директор');
  assert.equal(await page.locator('#workspaceSchool').textContent(),'МТМУ № 1');
  await page.evaluate(()=>document.getElementById('cabinetHome').scrollTo(0,500));
  assert.equal(Math.round((await top.boundingBox()).y),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 }finally{await browser.close();}
});

test('role home exposes unified profile drawer, Phase 2 cards, and role forms without template clutter',async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`${base}/cabinets/school/class-teacher.html?school=demo-88&lang=tg`);
  await page.locator('html.sm-workspace-ready').waitFor();
  assert.equal(await page.locator('#workspaceSettings').isVisible(),false,'a new role opens Home, not settings');
  await page.locator('#workspaceSettingsToggle').click();
  await page.locator('#workspaceSettings').waitFor();
  assert.equal(await page.locator('#workspaceDocs').count(),0);
  assert.equal(await page.locator('#workspaceMaterials').count(),0);
  assert.equal(await page.locator('.hero').count(),0);
  await page.locator('.sm-view-bar>button').click();
  await page.locator('#smMainModules').waitFor();
  assert.equal(await page.locator('#smMainModules [data-open-phase2]').count(),5);
  assert.equal(await page.locator('#smMainModules [data-open-phase2="smTeacherWorkloadPanel"]').count(),0);
  assert.equal(await page.locator('#roleFormsBar').count(),0);
  assert.equal(await page.locator('#schoolForms').count(),0);
  await page.getByRole('button',{name:/Профил/}).click();
  await page.locator('details[data-acc-target="roleIntake"] > summary').click();
  const picker=page.locator('#roleIntake [data-role-class]');
  await picker.locator('[data-class-grade]').selectOption('5');
  assert.deepEqual(await picker.locator('[data-class-letter] option').evaluateAll(nodes=>nodes.map(node=>node.value).slice(1,7)),['А','Б','В','Г','Ғ','Д']);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
