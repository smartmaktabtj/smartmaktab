import {homeView} from './onboarding-fixtures.mjs';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {chromium} from './helpers/launch.mjs';

const base=process.env.SM_BASE_URL??'http://localhost:4180';
const route=(name,query='?school=demo-88&lang=tg')=>`${base}/cabinets/school/${name}.html${query}`;

test('Tajik-only UI, author metadata without footer strips, and no demo UI across all 24 pages',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'});await page.goto(base);
  assert.equal(await page.locator('html').getAttribute('lang'),'tg');
  assert.equal(await page.locator('#lang').count(),0);
  assert.equal(await page.locator('.ownership-notice,.sm-v5-footer').count(),0);
  assert.equal(await page.locator('meta[name=author]').getAttribute('content'),'Парвиз Шарипов');
  await page.goto(route('records-clerk','?school=demo-88'));assert.equal(await page.locator('html').getAttribute('lang'),'tg');
  assert.equal(await page.locator('#cabinetLang').count(),0);
  const list=JSON.parse(await readFile(new URL('../shared/cabinet-registry.json',import.meta.url),'utf8'));
  assert.equal(list.length,24);
  for(const row of list){const raw=(await readFile(new URL(`../${row.path}`,import.meta.url),'utf8')).split('<!-- SMARTMAKTAB INLINE START -->')[0];assert.match(raw,/<meta name="author" content="Парвиз Шарипов">/);assert.doesNotMatch(raw,/<footer class="ownership-notice/);assert.doesNotMatch(raw,/(?:\bDEMO\b|\bДемо[-\s])/iu);}
 }finally{await browser.close();}
});

test('legacy Варақаҳои корӣ / Маълумотнома DOCX are removed and desktop Home restores the real personal bookshelf beside Kitobkhona',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage({viewport:{width:1366,height:800},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));

  for(const cab of ['director','records-clerk','class-teacher','academic-deputy','education-quality']){
   await page.goto(route(cab));
   await homeView(page);
   if(await page.locator('.sm-view-bar>button').isVisible()){
    await page.locator('.sm-view-bar>button').click();
   }
   await page.locator('#smMainModules').waitFor({state:'visible'});
   await page.locator('#smKitobkhonaHub').waitFor({state:'visible'});

   // Legacy Варақаҳои корӣ & DOCX buttons/panels must not exist anywhere
   assert.equal(await page.locator('#roleFormsBar').count(),0,`${cab} should not render #roleFormsBar`);
   assert.equal(await page.locator('#schoolForms').count(),0,`${cab} should not render #schoolForms`);
   assert.equal(await page.locator('#schoolOperations').count(),0,`${cab} should not render #schoolOperations`);
   assert.equal(await page.locator('#pilotCertificate').count(),0,`${cab} should not render #pilotCertificate`);
   assert.equal(await page.getByText('Варақаҳои корӣ',{exact:true}).count(),0,`${cab} should not show Варақаҳои корӣ`);

   if(cab==='director'){
    const geom=await page.evaluate(()=>{
     const split=document.getElementById('smHomeSplitGrid')?.getBoundingClientRect();
     const left=document.getElementById('smHomeLeftCol')?.getBoundingClientRect();
     const center=document.getElementById('smHomeCenterCol')?.getBoundingClientRect();
     const right=document.getElementById('smHomeRightCol')?.getBoundingClientRect();
     const hub=document.getElementById('smKitobkhonaHub')?.getBoundingClientRect();
     const dual=document.getElementById('smHomeDualGrid')?.getBoundingClientRect();
     return {
      splitX:split?.x??0,splitW:split?.width??0,splitH:split?.height??0,
      leftX:left?.x??0,leftW:left?.width??0,leftH:left?.height??0,
      centerX:center?.x??0,centerW:center?.width??0,centerH:center?.height??0,
      rightX:right?.x??0,rightW:right?.width??0,rightH:right?.height??0,
      hubH:hub?.height??0,dualY:dual?.y??0,rightY:right?.y??0,
     };
    });
    assert.ok(geom.leftW>=350,`portal remains readable, got ${geom.leftW}px`);
    assert.ok(Math.abs(geom.centerW-geom.leftW)<2,'books occupy half of the usable Home grid');
    assert.ok(geom.centerX>=geom.leftX+geom.leftW-2,'personal books sit beside the portal');
    assert.ok(Math.abs(geom.rightX-geom.leftX)<2,'work modules use the portal column below it');
    assert.ok(geom.rightY>=geom.dualY,'work modules do not overlap the bookshelf');
    assert.ok(geom.hubH>=250,`portal keeps a usable height, got ${geom.hubH}px`);
    assert.equal(await page.locator('#smHomeSplitGrid #smHomeCenterCol').count(),1,'one real bookshelf is restored to Home');

   }
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
