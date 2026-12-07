import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from './helpers/launch.mjs';
import {installMockSupabase,TEST_SCHOOL_UUID_1} from './onboarding-fixtures.mjs';
import {buildSimpleDocxBytes} from '../shared/spreadsheet-import.mjs';

const base=process.env.SM_BASE_URL??'http://localhost:4180';
const back=page=>page.locator('.sm-view-bar>button').click();
async function login(page){
 await page.goto(`${base}/?setup=1&lang=tg`);
 await page.locator('#startupUpdateBtn').click();
 if(await page.evaluate(()=>innerWidth<=960)){
  const rect=await page.locator('#startupUpdateMenu>div').boundingBox();assert.ok(rect.x===0&&rect.y===0);
  await page.locator('#startupUpdateBack').click();
 }else await page.locator('#startupUpdateBtn').click();
 await page.locator('#loginIdentifier').fill('synthetic_director');
 await page.locator('#loginPassword').fill('Password123');
 await page.locator('#loginSubmit').click();
 await page.waitForURL(`**/cabinets/school/director.html?school=${TEST_SCHOOL_UUID_1}&lang=tg`);
 await page.locator('html.sm-workspace-ready').waitFor();
 await page.locator('#smMainModules [data-open-phase2]').first().waitFor();
}
async function noOverflow(page,label){
 const geometry=await page.evaluate(()=>({width:innerWidth,page:document.documentElement.scrollWidth,frame:document.querySelector('.sm-workspace-center>.frame')?.getBoundingClientRect().width}));
 assert.ok(geometry.page<=geometry.width+1,`${label}: ${JSON.stringify(geometry)}`);
}

for(const width of [320,390,768,1024,1440]){
 test(`v5 complete screen layouts and real controls at ${width}px`,async()=>{
  const browser=await chromium.launch();
  try{
   const page=await browser.newPage({viewport:{width,height:920},serviceWorkers:'block',reducedMotion:'reduce'});
   page.setDefaultTimeout(7000);
   await installMockSupabase(page,{primaryPosition:'school-director'});
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await login(page);
   if(width<=960){
    await page.locator('.sm-v5-news-card').first().waitFor();
    assert.equal(await page.locator('#smHomeLeftCol').isVisible(),false,'phone home uses news cards, not cropped desktop iframe');
    await page.locator('[data-mob-tab=library]').click();
    assert.equal(await page.locator('#smV5KitobkhonaPanel #smKitobkhonaPortalFrame').isVisible(),true);
    await back(page);
   }
   // Every real director module, not just the home-page cards.
   const panelIds=await page.locator('#smMainModules [data-open-phase2]').evaluateAll(nodes=>nodes.map(n=>n.dataset.openPhase2));
   assert.ok(panelIds.length>=6);
   for(const id of panelIds){
    await page.locator(`#smMainModules [data-open-phase2="${id}"]`).scrollIntoViewIfNeeded();
    await page.locator(`#smMainModules [data-open-phase2="${id}"]`).click();
    await page.locator(`#${id}.sm-screen-current`).waitFor();
    assert.equal(await page.locator('#smDocSidebar').isVisible(),false,`${id}: no desktop rail inside full page`);
    assert.equal(await page.locator('header.top').isVisible(),width>960,`${id}: phone sheet has no duplicated app header`);
    if(width<=960)assert.equal(await page.locator('#smMobileBottomBar').isVisible(),false);
    await noOverflow(page,id);
    await back(page);
   }
   // Actual phone document navigation uses the original sidebar tree as a full screen.
   if(width<=960){
    await page.locator('[data-mob-tab=docs]').click();
    const rect=await page.locator('#smDocSidebar').boundingBox();
    assert.ok(Math.abs(rect.x)<1&&Math.abs(rect.y)<1&&Math.abs(rect.width-width)<1);
    assert.ok(rect.height>=919);
    await page.locator('.sm-doc-mobile-close').click();
   }
   if(width<=960)await page.locator('[data-mob-tab=docs]').click();
   await page.locator('.sm-v5-new-document').click();
   await page.locator('#smWordEditorModal [data-we-template]').click();
   await page.locator('#smV5TemplatesPanel.sm-screen-current').waitFor();
   assert.equal(await page.locator('#smWordEditorModal').count(),0);
   await noOverflow(page,'real template picker');await back(page);
   await page.locator('#workspaceSettingsToggle').click();
   await page.locator('[data-profile-tab=settings]').click();
   await page.locator('.sm-v5-preferences').waitFor();
   await page.locator('[data-v5-theme=dark]').click();
   assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
   await page.locator('#smV5CompactToggle').click();
   assert.equal(await page.locator('#smV5CompactToggle').getAttribute('aria-checked'),'true');
   assert.equal(await page.locator('html').evaluate(n=>n.classList.contains('sm-v5-compact')),true);
   await noOverflow(page,'settings');
   await page.locator('.sm-v5-settings-link').click();
   await page.locator('#cloudWorkspacePanel.sm-screen-current').waitFor();
   await noOverflow(page,'real devices/system');
   await back(page);
   await page.locator('[data-profile-tab=subscription]').click();
   await page.locator('#smProfSubBtn').waitFor();
   await noOverflow(page,'subscription');
   await page.locator('[data-profile-tab=info]').click();
   if(!await page.locator('[data-acc-target=smUnifiedProfileCard]').evaluate(n=>n.open))await page.locator('[data-acc-target=smUnifiedProfileCard]>summary').click();
   const field=page.locator('#profFirst');await field.fill('Санҷиши тарҳ');
   await page.setViewportSize({width:width<=960?1440:390,height:920});
   assert.equal(await field.inputValue(),'Санҷиши тарҳ','same data-bound field survives phone/desktop transition');
   await noOverflow(page,'resize with unsaved data');
   await back(page);
   await page.reload();await page.locator('html.sm-workspace-ready').waitFor();
   assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
   assert.equal(await page.locator('html').evaluate(n=>n.classList.contains('sm-v5-compact')),true);
   await page.setViewportSize({width,height:920});
   await page.locator('#smBellBtn').click();
   await page.locator('#smBellPopover').waitFor();
   if(width<=960){const rect=await page.locator('#smBellPopover').boundingBox();assert.ok(rect.x===0&&rect.y===0&&rect.width===width);await page.locator('.sm-v5-bell-back').click();}
   else await page.locator('#smBellBtn').click();
   await page.locator('#cabinetUpdateTrigger').click();
   if(width<=960){const rect=await page.locator('#cabinetUpdateMenu>div').boundingBox();assert.ok(rect.x===0&&rect.y===0&&rect.width===width);await page.locator('.sm-v5-update-heading button').click();}
   else await page.locator('#cabinetUpdateTrigger').click();
   assert.deepEqual(errors,[]);
  }finally{await browser.close();}
 });
}

test('v5 phone student cards search and edit the actual imported rows',async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(7000);await installMockSupabase(page,{primaryPosition:'school-director'});await login(page);
  await page.locator('[data-open-phase2=smStudentsPanel]').click();
  await page.locator('[data-v5-registry-action=import]').click();
  const bytes=buildSimpleDocxBytes('5А',['№','ФИО','Санаи таваллуд','Пол'],[['1','Алиев Беҳрӯз','14.05.2013','М'],['2','Саидова Мадина','22.08.2013','Ж']]);
  await page.locator('#smStuFile').setInputFiles({name:'5a.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from(bytes)});
  await page.locator('.sm-v5-row-summary').first().waitFor();
  assert.equal(await page.locator('.sm-v5-row-summary').count(),2);
  const query=page.locator('.sm-v5-registry-search input');await query.fill('Мадина');
  assert.equal(await page.locator('.sm-v5-row-summary:visible').count(),1);
  await query.fill('');
  const row=page.locator('[data-stu-tr]').first();await row.locator('.sm-v5-row-open').click();
  await row.locator('[data-stu-field=full_name]').fill('Алиев Беҳрӯз Рустамович');
  await row.locator('.sm-v5-row-open').click();
  await page.waitForFunction(()=>document.querySelector('.sm-v5-row-info b')?.textContent==='Алиев Беҳрӯз Рустамович');
  await noOverflow(page,'edited card');
  await mkdir('.cache/ui-fix',{recursive:true});await page.screenshot({path:'.cache/ui-fix/v5-live-student-cards-390.png'});
 }finally{await browser.close();}
});
