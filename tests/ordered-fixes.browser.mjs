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
   // The header is still one compact row, but its tools now meet the 40px touch minimum:
   // three tools plus the avatar cannot fit in 48px, so the row grew to 52-53px.
   const header=await page.locator('header.top').boundingBox();assert.ok(header.height<=56,JSON.stringify(header));
   const tools=await page.evaluate(()=>['#smBellBtn','#cabinetUpdateTrigger','#workspaceSettingsToggle'].map(selector=>{
    const el=document.querySelector(selector);if(!el)return {selector,missing:true};
    const r=el.getBoundingClientRect();
    const hit=(dx,dy)=>{const t=document.elementFromPoint(r.x+r.width/2+dx,r.y+r.height/2+dy);return !!(t&&el.contains(t));};
    return {selector,w:Math.round(r.width),h:Math.round(r.height),hitEdge:hit(r.width/2-1,0)};
   }));
   for(const tool of tools){
    assert.ok(tool.w>=40&&tool.h>=40,`${tool.selector} touch target: ${JSON.stringify(tool)}`);
    assert.equal(tool.hitEdge,true,`${tool.selector} reaches its own edge`);
   }
   const brand=await page.locator('.top .brand').boundingBox(),role=await page.locator('.top .crumb').boundingBox();assert.ok(role.x>=brand.x+brand.width);
   await page.locator('[data-mob-tab=library]').click();await page.locator('#smV5KitobkhonaPanel').waitFor();
   assert.equal(await page.locator('.sm-v5-portal-books').count(),0);
   assert.equal(await page.locator('header.top').isVisible(),false);
   assert.ok((await page.locator('#smV5KitobkhonaPanel iframe').boundingBox()).height>=840,'library content fills phone, not the default 150px iframe');
   await page.locator('#smV5KitobkhonaPanel iframe').contentFrame().locator('.home-jumpbar').waitFor();
   await mkdir('.cache/ordered-fixes',{recursive:true});await page.screenshot({path:`.cache/ordered-fixes/library-${width}.png`});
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
  if(width<961){
   await page.route('**/rest/v1/rpc/get_aliya_school_context',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({allowed:true,school:{id:TEST_SCHOOL_UUID_1,name:'Synthetic school'}})}));
   await page.evaluate(org=>{
    const k=`smartmaktab.license.v1.${org}`;const license=JSON.parse(localStorage.getItem(k)||'{}');license.aliya_enabled=true;localStorage.setItem(k,JSON.stringify(license));
    const pk='smartmaktab.profile.v1',prof=JSON.parse(localStorage.getItem(pk)||'{}');prof.aliyaEnabled=true;localStorage.setItem(pk,JSON.stringify(prof));
   },TEST_SCHOOL_UUID_1);
   await page.locator('[data-mob-tab=aliya]').click();
   const aliya=page.locator('body>.sm-aliya-iframe-dialog.is-aliya-hub[open]');await aliya.waitFor();
   await aliya.locator('iframe').contentFrame().locator('textarea, input, button').first().waitFor();
   const bounds=await aliya.boundingBox();assert.equal(bounds.x,0);assert.equal(bounds.y,0);assert.equal(bounds.width,width);assert.equal(bounds.height,900);
   await page.screenshot({path:`.cache/ordered-fixes/aliya-${width}.png`});await page.locator('[data-close-iframe]').click();
  }

  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 }finally{await browser.close();}
});
test('readable dark receipts and dismissible profile notice do not change data ownership',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'});page.setDefaultTimeout(10000);
  await installMockSupabase(page,{primaryPosition:'school-director'});
  await page.route('**/rest/v1/rpc/get_my_payment_submissions',r=>r.fulfill({contentType:'application/json',body:JSON.stringify([{id:'synthetic-receipt',status:'verified',amount_declared:80,created_at:'2026-12-07T18:02:00Z',transaction_id:'synthetic-tx',subscription_expires_at:'2027-01-30T00:00:00Z'}])}));
  await page.addInitScript(()=>{localStorage.setItem('smartmaktab.theme.v1','dark');localStorage.setItem('smartmaktab.offline.profile-accounts.v1',JSON.stringify({first:'foreign-user',accounts:[{userId:'foreign-user'}]}));});
  await page.goto(`${base}/?setup=1&lang=tg`);await page.locator('#loginIdentifier').fill('synthetic_director');await page.locator('#loginPassword').fill('Password123');await page.locator('#loginSubmit').click();
  await page.waitForURL('**/director.html?**');await page.locator('#smProfileRule').waitFor();
  const before=await page.evaluate(()=>localStorage.getItem('smartmaktab.offline.profile-accounts.v1'));
  await page.locator('#smProfileRule .sm-notice-close').click();assert.equal(await page.locator('#smProfileRule').isVisible(),false);
  assert.equal(await page.evaluate(()=>localStorage.getItem('smartmaktab.offline.profile-accounts.v1')),before);
  await page.evaluate(()=>document.dispatchEvent(new CustomEvent('sm:open-payment-wizard')));
  const receipt=page.locator('#cloudMyReceiptsList>li');await receipt.waitFor();
  await page.waitForFunction(()=>document.querySelector('#cloudMyReceiptsList>li')?.textContent.includes('synthetic-tx'));
  const colors=await (await page.waitForFunction(()=>{const el=document.querySelector('#cloudMyReceiptsList>li');if(!el?.isConnected)return false;const css=getComputedStyle(el);return css.color?{bg:css.backgroundColor,fg:css.color}:false;})).jsonValue();
  assert.notEqual(colors.bg,'rgb(255, 255, 255)');assert.notEqual(colors.fg,colors.bg);assert.match(await receipt.innerText(),/synthetic-tx/);
  await mkdir('.cache/ordered-fixes',{recursive:true});await page.screenshot({path:'.cache/ordered-fixes/payment.png'});
 }finally{await browser.close();}
});
