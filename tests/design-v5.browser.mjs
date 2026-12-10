import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from './helpers/launch.mjs';
import {installMockSupabase,TEST_SCHOOL_UUID_1} from './onboarding-fixtures.mjs';

const base=process.env.SM_BASE_URL??'http://localhost:4180';
const route=`${base}/cabinets/school/director.html?school=${TEST_SCHOOL_UUID_1}&lang=tg`;

for(const width of [320,390,768,1024,1440]){
 test(`v5 design uses real views, identity and responsive geometry at ${width}px`,async()=>{
  const browser=await chromium.launch();
  try{
   const page=await browser.newPage({viewport:{width,height:920},serviceWorkers:'block',reducedMotion:'reduce'});
   page.setDefaultTimeout(5000);
   const errors=[];page.on('pageerror',error=>errors.push(error.message));
   await installMockSupabase(page);
   await page.addInitScript(()=>{
    localStorage.setItem('smartmaktab.theme.v1','light');
    localStorage.setItem('smartmaktab.profile.v1',JSON.stringify({person:{first:'Озмоиш',last:'Санҷиш'},fullName:'Санҷиш Озмоиш'}));
   });
   await page.goto(route);
   await page.locator('html.sm-workspace-ready').waitFor();
   assert.equal(await page.locator('html').getAttribute('data-sm-design'),'v5');
   assert.equal(await page.locator('.sm-v5-header-person b').textContent(),'Санҷиш Озмоиш');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   if(width>960){
    const columns=await page.evaluate(()=>['#smDocSidebar','#smHomeLeftCol','#smHomeRightCol'].map(selector=>{
     const r=document.querySelector(selector).getBoundingClientRect();return {left:r.left,right:r.right,height:r.height,width:r.width};
    }));
    assert.ok(columns[0].right<=columns[1].left);
    assert.ok(columns[2].height>=350,'work aside uses the reference desktop column');
    if(width>=1440){assert.ok(columns[1].right<=columns[2].left);assert.ok(columns[2].width<=302,'compact vertical work aside');}
    const dimensions=await page.locator('main#cabinetHome').evaluate(el=>({height:el.clientHeight,scroll:el.scrollHeight}));
    assert.ok(dimensions.scroll<=dimensions.height+2,'desktop home does not vertically overflow');
    await page.locator('#themeToggle').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
    assert.equal(await page.locator('html').evaluate(el=>getComputedStyle(el).getPropertyValue('--card').trim()),'#152219');
    await page.locator('#smPersonalLibraryToggle').click();
   }else{
    assert.equal(await page.locator('#smMobileBottomBar button').count(),5);
    assert.equal(await page.locator('#smAliyaModuleCard').evaluate(el=>el.parentElement.id),'smHomeRightCol');
    const rail=page.locator('#smMainModules');
    assert.equal(await rail.evaluate(el=>getComputedStyle(el).flexDirection),'row');
    const last=rail.locator('button').last();await last.scrollIntoViewIfNeeded();
    const rect=await last.boundingBox();assert.ok(rect.x>=0&&rect.x+rect.width<=width+1,'last module reachable by scrolling');
    await page.locator('[data-mob-tab="library"]').click();
    await page.locator('#smV5KitobkhonaPanel').waitFor();
    assert.equal(await page.locator('.sm-v5-portal-books').count(),0);
    await page.locator('.sm-view-bar>button').click();
    await page.locator('[data-mob-tab=docs]').click();
    await page.locator('[data-doc-tab=books]').click();
   }
   await page.locator('#smDocSidebar [data-doc-tab=books].active').waitFor();
   assert.equal(await page.locator('#smDocBooksHost .sm-home-center-col').isVisible(),true);
   if(width<=960)await page.locator('.sm-doc-mobile-close').click();
   await page.locator('#workspaceSettingsToggle').click();
   await page.locator('#workspaceSettings').waitFor();
   const tabs=page.locator('.sm-v5-profile-tabs button');assert.equal(await tabs.count(),3);
   if(!await page.locator('[data-acc-target="smUnifiedProfileCard"]').evaluate(n=>n.open))await page.locator('[data-acc-target="smUnifiedProfileCard"]>summary').click();
   assert.equal(await page.locator('#profFirst').inputValue(),'Озмоиш','profile uses the existing data-bound field');
   await page.locator('[data-profile-tab="settings"]').click();
   assert.equal(await page.locator('#signOutWorkspaceBtn').isVisible(),true,'real sign out remains available');
   if(width<=960){
    await page.locator('[data-v5-theme="dark"]').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
   }
   await page.locator('[data-profile-tab="subscription"]').click();
   assert.equal(await page.locator('#smProfSubBtn').isVisible(),true,'real payment entry, not a prototype toast');
   await page.locator('.sm-view-bar>button').click();
   await page.locator('[data-open-phase2="smStudentsPanel"]').scrollIntoViewIfNeeded();
   await page.locator('[data-open-phase2="smStudentsPanel"]').click();
   await page.locator('#smStudentsPanel').waitFor();
   if(width<=960)await page.locator('[data-v5-registry-action="add"]').click();
   assert.equal(await page.locator('#smStuAddForm').isVisible(),true,'existing registry form mounted');
   assert.deepEqual(errors,[]);
  }finally{await browser.close();}
 });
}

test('v5 new document opens the real editor and downloads the edited file',async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:1440,height:920},serviceWorkers:'block',reducedMotion:'reduce'});
  await installMockSupabase(page);await page.goto(route);
  await page.locator('.sm-v5-new-document').click();
  const modal=page.locator('#smWordEditorModal');await modal.waitFor();
  const editor=modal.locator('[contenteditable="true"]').first();await editor.fill('Матни санҷишии тарҳи нав');
  const download=page.waitForEvent('download');await modal.locator('[data-we-save]').click();
  const file=await download;assert.equal(file.suggestedFilename(),'SmartMaktab-document.html');
  const stream=await file.createReadStream();const chunks=[];for await(const chunk of stream)chunks.push(chunk);
  assert.match(Buffer.concat(chunks).toString(),/Матни санҷишии тарҳи нав/);
 }finally{await browser.close();}
});
