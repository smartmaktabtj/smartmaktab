import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from './helpers/launch.mjs';
import {installMockSupabase,TEST_SCHOOL_UUID_1} from './onboarding-fixtures.mjs';

const base=process.env.SM_BASE_URL??'http://localhost:4180';
// Synthetic cloud responses only; production data is never written by these tests.
const library={
 categories:[{id:'redesign-cat',title_tg:'Нақшаи солона',position_codes:['school-director']}],
 subcategories:[{id:'redesign-sub',category_id:'redesign-cat',title_tg:'Нақшаи моҳона'}],
 templates:[{id:'redesign-doc',category_id:'redesign-cat',subcategory_id:'redesign-sub',title_tg:'Нақшаи санҷишӣ',position_codes:['school-director'],edit_mode:'full',doc_format:'html',content_json:{html:'<p>Ҳуҷҷати санҷишӣ</p>'}}],
 folders:[],items:[],quota:{folders_used:2,folders_limit:20,drafts_used:5,drafts_limit:50},autofill:{},
};

for(const [width,theme] of [[320,'dark'],[390,'dark'],[768,'light'],[1024,'dark'],[1440,'dark'],[1440,'light']]){
 test(`redesign document tree, compact real login and phone order: ${width}px ${theme}`,async()=>{
  const browser=await chromium.launch();
  try{
   const page=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
   page.setDefaultTimeout(7000);
   const errors=[];page.on('pageerror',error=>errors.push(error.message));
   await installMockSupabase(page,{primaryPosition:'school-director'});
   await page.route('**/rest/v1/rpc/get_position_document_library',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(library)}));
   await page.addInitScript(theme=>localStorage.setItem('smartmaktab.theme.v1',theme),theme);
   await page.goto(`${base}/?setup=1&lang=tg`);
   await page.locator('#loginIdentifier').waitFor();
   const geometry=await page.evaluate(()=>{
    const card=document.querySelector('#loginForm').getBoundingClientRect(),head=document.querySelector('#startupShell>.top').getBoundingClientRect();
    return {cardWidth:card.width,headWidth:head.width,gap:card.top-head.bottom,overflow:document.documentElement.scrollWidth>innerWidth};
   });
   assert.ok(geometry.cardWidth<=430,JSON.stringify(geometry));
   assert.equal(geometry.headWidth,geometry.cardWidth);
   assert.ok(Math.abs(geometry.gap)<=1,'one joined brand/login card');
   assert.equal(geometry.overflow,false);
   assert.equal(await page.locator('footer.ownership-notice').count(),0);
   await page.locator('#goAuthorityLogin').click();
   assert.equal(await page.locator('#backAuthorityLogin').isVisible(),true);
   await page.locator('#backAuthorityLogin').click();
   await page.locator('#loginIdentifier').fill('synthetic_director');
   await page.locator('#loginPassword').fill('Password123');
   await page.locator('#toggleLoginPassword').click();
   assert.equal(await page.locator('#loginPassword').getAttribute('type'),'text');
   await page.locator('#toggleLoginPassword').click();
   await mkdir('.cache/redesign',{recursive:true});
   await page.screenshot({path:`.cache/redesign/login-${width}-${theme}.png`});
   await page.locator('#loginSubmit').click();
   await page.waitForURL(`**/director.html?school=${TEST_SCHOOL_UUID_1}&lang=tg`);
   await page.locator('#smMainModules button').first().waitFor();
   await page.locator('#smDocSidebar .sm-doc-cat').waitFor({state:'attached'});
   assert.equal(await page.locator('.sm-v5-footer,footer.ownership-notice').count(),0);
   if(width<=960){
    await page.locator('.sm-v5-news-card').first().waitFor();
    const order=await page.evaluate(()=>['.sm-v5-greeting','#smAliyaModuleCard','.sm-v5-modules-title','#smMainModules','.sm-v5-phone-news','#smV5Metrics'].map(s=>document.querySelector(s).getBoundingClientRect().top));
    for(let i=1;i<order.length;i++)assert.ok(order[i]>=order[i-1],`phone section order: ${order}`);
   }
   await page.screenshot({path:`.cache/redesign/home-${width}-${theme}.png`});
   if(width<=960)await page.locator('[data-mob-tab=docs]').click();
   const sidebar=page.locator('#smDocSidebar');
   await sidebar.locator('.sm-doc-file-open').first().waitFor();
   const blocks=await sidebar.evaluate(el=>{
    const y=s=>el.querySelector(s).getBoundingClientRect().top;
    const cat=el.querySelector('.sm-doc-cat');
    return {tree:y('.sm-doc-sidebar-body'),newDoc:y('.sm-v5-new-document'),quota:y('.sm-doc-footer-zone'),recent:y('.sm-doc-recent'),border:getComputedStyle(cat).borderTopWidth,overflow:el.scrollWidth>el.clientWidth,quotaWidth:el.querySelector('.sm-doc-quota').getBoundingClientRect().width,proWidth:el.querySelector('.sm-doc-pro-link').getBoundingClientRect().width};
   });
   assert.ok(blocks.tree<blocks.newDoc&&blocks.newDoc<blocks.quota&&blocks.quota<blocks.recent,JSON.stringify(blocks));
   assert.equal(blocks.border,'0px','flat tree, not category cards');
   assert.ok(blocks.quotaWidth>180,'quota indicators span the document rail');
   assert.ok(Math.abs(blocks.quotaWidth-blocks.proWidth)<1,'PRO action spans the same width as the usage indicators');
   assert.equal(blocks.overflow,false);
   assert.equal(await sidebar.locator('[role=progressbar]').count(),2);
   for(const bar of await sidebar.locator('[role=progressbar]').all())assert.equal(await bar.getAttribute('aria-valuenow'),'10');
   assert.match(await sidebar.locator('.sm-doc-recent').innerText(),/Ҳанӯз ҳуҷҷат накушодаед/);
   await sidebar.locator('.sm-doc-search').fill('нест');
   // Search is debounced: wait for filtering instead of racing the input handler.
   await page.waitForFunction(()=>document.querySelectorAll('#smDocSidebar .sm-doc-file-open').length===0);
   assert.equal(await sidebar.locator('.sm-doc-file-open').count(),0);
   await sidebar.locator('.sm-doc-search-clear').click();
   await sidebar.locator('.sm-doc-file-open').first().waitFor();
   await page.screenshot({path:`.cache/redesign/documents-${width}-${theme}.png`});
   const sub=sidebar.locator('.sm-doc-sub-details');
   await sub.locator('summary').click();assert.equal(await sub.evaluate(el=>el.open),false);
   await sub.locator('summary').click();
   await sidebar.locator('.sm-doc-file-open').first().click();
   await page.locator('#smWordEditorModal').waitFor();
   await page.locator('#smWordEditorModal [data-we-close]').first().click();
   if(width<=960)await page.locator('[data-mob-tab=docs]').click();
   assert.match(await sidebar.locator('.sm-doc-recent').innerText(),/Нақшаи санҷишӣ/);
   await sidebar.locator('.sm-doc-recent-clear').click();
   assert.match(await sidebar.locator('.sm-doc-recent').innerText(),/Ҳанӯз ҳуҷҷат накушодаед/);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   assert.deepEqual(errors,[]);
  }finally{await browser.close();}
 });
}
