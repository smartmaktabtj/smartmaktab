import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from './helpers/launch.mjs';
import {installMockSupabase,TEST_SCHOOL_UUID_1} from './onboarding-fixtures.mjs';
const base=process.env.SM_BASE_URL??'http://localhost:4180';
for(const width of [320,390,768,1024,1440,1920]){
 test(`compact identity, real home bookshelf and Aliya dock at ${width}px`,async()=>{
  const browser=await chromium.launch();
  try{
   const page=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block',reducedMotion:'reduce'});page.setDefaultTimeout(7000);
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await installMockSupabase(page,{primaryPosition:'school-director'});
   await page.addInitScript(()=>localStorage.setItem('smartmaktab.theme.v1','dark'));
   await page.route('**/rest/v1/rpc/get_aliya_school_context',r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({allowed:true,scope:'director',school:{id:TEST_SCHOOL_UUID_1,name:'Мактаби санҷишӣ'}})}));
   await page.goto(`${base}/?setup=1&lang=tg`);
   await page.locator('#loginIdentifier').fill('synthetic_director');await page.locator('#loginPassword').fill('Password123');await page.locator('#loginSubmit').click();
   await page.waitForURL('**/director.html?**');await page.locator('#smMainModules button').first().waitFor();
   await page.evaluate(()=>{
    localStorage.setItem('kk_my_books_v1',JSON.stringify([{id:'synthetic-book',title:'Китоби санҷишии ман',url:location.origin+'/kitobkhona/portal/index.html'}]));
    window.dispatchEvent(new Event('sm:mybooks-updated'));
   });
   const header=await page.locator('header.top').evaluate(el=>{
    const rect=s=>{const r=el.querySelector(s).getBoundingClientRect();return {x:r.x,right:r.right,y:r.y,height:r.height}};
    return {height:el.getBoundingClientRect().height,brand:rect('.brand'),role:rect('h1.crumb'),school:rect('#workspaceSchool'),text:el.querySelector('.brand').innerText};
   });
   assert.ok(header.height<=(width>960?52:66),JSON.stringify(header));
   assert.match(header.text,/SmartMaktab/);
   assert.ok(header.school.x>=header.role.right-1,'selected school immediately follows the role');
   if(width>960){
    assert.ok(header.role.x>=header.brand.right,'brand precedes role');
    await page.locator('#smHomeSplitGrid #smHomeCenterCol .sm-center-book-row').waitFor();
    const geometry=await page.locator('#smHomeSplitGrid').evaluate(el=>{const r=el.getBoundingClientRect(),b=el.querySelector('#smHomeCenterCol').getBoundingClientRect();return {total:r.width,books:b.width};});
    if(width>=1440)assert.ok(geometry.books/geometry.total>=.47&&geometry.books/geometry.total<=.52,JSON.stringify(geometry));
   }else{
    await page.locator('#smHomeSplitGrid .sm-center-book-row').waitFor();
    await page.locator('#smHomeCenterCol .sm-v5-books-heading button').click();
    await page.locator('#smPersonalLibraryPanel .sm-center-book-row').waitFor();
    await page.locator('.sm-view-bar>button').click();
    await page.locator('#smHomeSplitGrid .sm-center-book-row').waitFor();
   }
   await mkdir('.cache/compact-workspace',{recursive:true});
   await page.screenshot({path:`.cache/compact-workspace/home-${width}.png`});
   // Synthetic paid account only. The real gate/server RPC and iframe UI still execute.
   await page.evaluate(org=>{
    const key=`smartmaktab.license.v1.${org}`,license=JSON.parse(localStorage.getItem(key)||'{}');license.aliya_enabled=true;localStorage.setItem(key,JSON.stringify(license));
    const pk='smartmaktab.profile.v1',profile=JSON.parse(localStorage.getItem(pk)||'{}');profile.aliyaEnabled=true;localStorage.setItem(pk,JSON.stringify(profile));
   },TEST_SCHOOL_UUID_1);
   await page.locator(width>960?'.sm-aliya-header-btn':'[data-mob-tab=aliya]').click();
   const dock=page.locator('.sm-aliya-iframe-dialog[open]');await dock.waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   if(width>960){
    const geometry=await page.evaluate(()=>{const c=document.querySelector('.sm-workspace-center').getBoundingClientRect(),d=document.querySelector('.sm-aliya-iframe-dialog[open]').getBoundingClientRect(),g=document.querySelector('#smHomeSplitGrid').getBoundingClientRect();return {gap:d.left-c.right,center:c.width,dock:d.width,grid:g.width,tracks:getComputedStyle(document.querySelector('#smHomeSplitGrid')).gridTemplateColumns};});
    assert.ok(geometry.gap>=0&&geometry.gap<=12,JSON.stringify(geometry));
    assert.ok(geometry.grid>geometry.center-40,JSON.stringify(geometry));
    assert.ok(geometry.tracks.split(' ').length<=2,'no phantom third grid column');
    await dock.locator('[data-toggle-aliya-mode]').click();
    const expanded=await dock.boundingBox();assert.ok(expanded.width>width*.9,'expand fills workspace');
    await dock.locator('[data-toggle-aliya-mode]').click();
   }else{
    const r=await dock.boundingBox();assert.equal(r.x,0);assert.equal(r.width,width);
   }
   await page.screenshot({path:`.cache/compact-workspace/aliya-${width}.png`});
   await dock.locator('[data-close-iframe]').click();
   if(width>960){
    await page.locator('.sm-doc-collapse-btn').click();
    await page.locator('#smHomeSplitGrid #smHomeCenterCol').waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await page.locator('#smPersonalLibraryToggle').click();await page.locator('#smPersonalLibraryPanel .sm-center-book-row').waitFor();
    await page.locator('.sm-view-bar>button').click();await page.locator('#smHomeSplitGrid .sm-center-book-row').waitFor();
   }
   assert.deepEqual(errors,[]);
  }finally{await browser.close();}
 });
}
