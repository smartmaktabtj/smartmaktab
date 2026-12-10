import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {chromium} from './helpers/launch.mjs';
import {installMockSupabase,TEST_SCHOOL_UUID_1,TEST_SCHOOL_UUID_88} from './onboarding-fixtures.mjs';
const base=process.env.SM_BASE_URL??'http://localhost:4180';
for(const width of [320,390,1440])test(`ordered fixes: compact header, real schools, device file and full-page tools ${width}`,async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block',reducedMotion:'reduce'});page.setDefaultTimeout(10000);
  await installMockSupabase(page,{primaryPosition:'school-director'});
  await page.addInitScript(()=>localStorage.setItem('smartmaktab.theme.v1','dark'));
  await page.goto(`${base}/?setup=1&lang=tg`);
  await page.locator('#loginIdentifier').fill('synthetic_director');await page.locator('#loginPassword').fill('Password123');await page.locator('#loginSubmit').click();
  await page.waitForURL('**/director.html?**');await page.locator('html.sm-workspace-ready').waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('#institutionChoice option').length>1);
  const ids=await page.locator('#institutionChoice option').evaluateAll(ns=>ns.map(n=>n.value).filter(Boolean));
  assert.ok(ids.includes(TEST_SCHOOL_UUID_1));assert.ok(ids.includes(TEST_SCHOOL_UUID_88));assert.ok(ids.every(id=>!id.startsWith('demo-')));
  await page.waitForFunction(()=>document.getElementById('institutionChoice').disabled);
  const before=new URL(page.url()).searchParams.get('school');
  await page.evaluate(id=>{const select=document.getElementById('institutionChoice');select.disabled=false;select.value=id;const confirm=document.getElementById('confirmInstitution');confirm.disabled=false;confirm.click();},TEST_SCHOOL_UUID_88);
  assert.equal(new URL(page.url()).searchParams.get('school'),before,'verified director cannot change school even through handler');
  assert.equal(await page.getByText('APK барои Android · ҳанӯз нашр нашудааст',{exact:true}).count(),0);
  if(width<961){
   const header=await page.locator('header.top').boundingBox();assert.ok(header.height<=48);
   const brand=await page.locator('.top .brand').boundingBox(),role=await page.locator('.top .crumb').boundingBox();assert.ok(role.x>=brand.x+brand.width);
   await page.locator('[data-mob-tab=library]').click();await page.locator('#smV5KitobkhonaPanel').waitFor();
   assert.equal(await page.locator('.sm-v5-portal-books').count(),0);
   assert.equal(await page.locator('header.top').isVisible(),false);
   await page.locator('.sm-view-bar>button').click();
  }
  await page.evaluate(async()=>{
   const {openDocumentEditorModal}=await import('/shared/doc-word-editor.mjs');
   openDocumentEditorModal({title:'Санҷиши дастгоҳ',initialHtml:'<p><b>Матни тоҷикӣ</b></p><table><tr><td>Ҷадвал</td></tr></table>',onSave:async()=>({})});
  });
  await page.locator('[data-we-save-device]').waitFor();
  if(width<961){for(const q of ['[data-we-save]','[data-we-save-device]','[data-we-close]'])assert.ok((await page.locator(q).boundingBox()).height<=33);}
  const downloadEvent=page.waitForEvent('download');await page.locator('[data-we-save-device]').click();const dl=await downloadEvent;
  assert.match(dl.suggestedFilename(),/\.html$/);const html=await readFile(await dl.path(),'utf8');assert.match(html,/Матни тоҷикӣ/);assert.match(html,/<table/);assert.match(html,/A4 portrait/);
  await mkdir('.cache/ordered-fixes',{recursive:true});await page.screenshot({path:`.cache/ordered-fixes/word-${width}.png`});
  await page.locator('[data-we-close]').click();
  await page.screenshot({path:`.cache/ordered-fixes/home-${width}.png`});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 }finally{await browser.close();}
});
