import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from './helpers/launch.mjs';
import {installMockSupabase,TEST_SCHOOL_UUID_1} from './onboarding-fixtures.mjs';
const base=process.env.SM_BASE_URL??'http://localhost:4180';
for(const width of [320,390,768,1024,1440,1920]){
 test(`remembered document books, reference Home and Aliya dock at ${width}px`,async()=>{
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
   if(width>960)assert.ok(header.school.x>=header.role.right-1,'selected school immediately follows the role');
   else assert.ok(header.role.x>=header.brand.right-1&&header.school.x>=header.brand.right-1,'role and school stay beside the brand');
   if(width>960)assert.ok(header.role.x>=header.brand.right,'brand precedes role');
   // The supplied layout now keeps the shelf in the fourth documents tab.
   assert.equal(await page.locator('#smHomeSplitGrid #smHomeCenterCol').count(),0);
   await page.evaluate(()=>{window.__shelfNode=document.getElementById('smHomeCenterCol');document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar',{detail:{open:true}}));});
   const tab=id=>page.locator(`#smDocSidebar [data-doc-tab="${id}"]`);
   assert.equal(await page.locator('#smDocSidebar [data-doc-tab]').count(),4);
   assert.equal(await tab('categories').textContent(),'Ҳуҷҷатҳо');
   await tab('books').click();
   await page.locator('#smDocBooksHost .sm-center-book-row').waitFor();
   assert.equal(await page.evaluate(()=>window.__shelfNode===document.getElementById('smHomeCenterCol')),true);
   const bookSearch=page.locator('#smDocSidebar .sm-doc-search');
   await bookSearch.fill('ин китоб нест');
   assert.equal(await page.locator('#smDocBooksHost .sm-center-book-row').isVisible(),false);
   await bookSearch.fill('санҷишии');
   await page.locator('#smDocBooksHost .sm-center-book-row').waitFor();
   await bookSearch.fill('');
   // The existing reader wrapper still receives the real stored book target.
   await page.route('**/kitobkhona/reader.html?**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Synthetic reader document</title>'}));
   await page.locator('#smDocBooksHost .sm-center-book-row .button:not(.alt)').click();
   const reader=page.locator('iframe[title="Kitobkhona Reader"]');await reader.waitFor();
   assert.match(await reader.getAttribute('src'),/name=/);
   await page.locator('[data-close-reader]').click();
   await page.locator('#smDocBooksHost .sm-center-book-row').waitFor();

   // Both close/reopen and a real reload preserve the selected tab.
   await page.evaluate(()=>document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar',{detail:{open:false}})));
   await page.evaluate(()=>document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar',{detail:{open:true}})));
   assert.equal(await tab('books').getAttribute('aria-pressed'),'true');
   await page.reload();await page.locator('html.sm-workspace-ready').waitFor();
   await page.evaluate(()=>document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar',{detail:{open:true}})));
   await page.locator('#smDocBooksHost .sm-center-book-row').waitFor();
   assert.equal(await tab('books').getAttribute('aria-pressed'),'true');
   await mkdir('.cache/compact-workspace',{recursive:true});
   await page.screenshot({path:`.cache/compact-workspace/books-${width}.png`});
   for(const id of ['favorites','folders','categories']){
    await tab(id).click();
    await page.reload();await page.locator('html.sm-workspace-ready').waitFor();
    await page.evaluate(()=>document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar',{detail:{open:true}})));
    assert.equal(await tab(id).getAttribute('aria-pressed'),'true',`${id} survives reload`);
   }
   if(width<=960)await page.locator('.sm-doc-mobile-close').click();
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
    const geometry=await page.evaluate(()=>{const c=document.querySelector('.sm-workspace-center').getBoundingClientRect(),d=document.querySelector('.sm-aliya-iframe-dialog[open]').getBoundingClientRect(),g=document.querySelector('#smHomeSplitGrid').getBoundingClientRect();return {gap:d.left-c.right,center:c.width,dock:d.width,grid:g.width,display:getComputedStyle(document.querySelector('#smHomeSplitGrid')).display,tracks:getComputedStyle(document.querySelector('#smHomeSplitGrid')).gridTemplateColumns};});
    assert.ok(geometry.gap>=0&&geometry.gap<=12,JSON.stringify(geometry));
    assert.ok(geometry.grid>geometry.center-40,JSON.stringify(geometry));
    if(geometry.display==='grid')assert.ok(geometry.tracks.split(' ').length<=2,'no phantom third grid column');
    else assert.equal(geometry.display,'flex','narrow center uses a real single-column stack');
    await dock.locator('[data-toggle-aliya-mode]').click();
    const expanded=await dock.boundingBox();assert.ok(expanded.width>width*.9,'expand fills workspace');
    await dock.locator('[data-toggle-aliya-mode]').click();
   }else{
    const r=await dock.boundingBox();assert.equal(r.x,0);assert.equal(r.width,width);
   }
   await page.screenshot({path:`.cache/compact-workspace/aliya-${width}.png`});
   await dock.locator('[data-close-iframe]').click();
   if(width>960){
    await page.locator('#smPersonalLibraryToggle').click();
    await page.locator('#smDocBooksHost .sm-center-book-row').waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   }
   assert.deepEqual(errors,[]);
  }finally{await browser.close();}
 });
}
