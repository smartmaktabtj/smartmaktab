import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from './helpers/launch.mjs';
import {installMockSupabase,TEST_SCHOOL_UUID_1} from './onboarding-fixtures.mjs';

const base=process.env.SM_BASE_URL??'http://localhost:4180';
const route=`${base}/cabinets/school/director.html?school=${TEST_SCHOOL_UUID_1}&lang=tg`;

// A device save belongs to an account, so these tests sign in once. A direct visit to the
// cabinet route is a valid read-only view but has no verified identity to file a document under.
async function signIn(page){
 await page.goto(`${base}/?setup=1&lang=tg`);
 await page.locator('#loginIdentifier').fill('synthetic_director');
 await page.locator('#loginPassword').fill('Password123');
 await page.locator('#loginSubmit').click();
 await page.waitForURL('**/director.html?**');
 await page.locator('html.sm-workspace-ready').waitFor();
 // The cabinet may still replace its own URL right after boot; measuring before that
 // settles destroys the evaluation context instead of returning geometry.
 await page.waitForLoadState('networkidle').catch(()=>{});
}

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

// The "Save in the system" button of a new document must keep the text somewhere it can be
// found again, and must not download a file while claiming it was saved.
test('v5 new document is saved on the device and survives a reload',async()=>{
 const browser=await chromium.launch();
 try{
  for(const width of [1440,390]){
   const page=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
   const downloads=[];page.on('download',d=>downloads.push(d.suggestedFilename()));
   await installMockSupabase(page,{primaryPosition:'school-director'});await signIn(page);
   if(width<=960)await page.locator('[data-mob-tab=docs]').click();
   await page.locator('.sm-v5-new-document').click();
   const modal=page.locator('#smWordEditorModal');await modal.waitFor();
   assert.equal((await modal.locator('[data-we-save]').innerText()).trim(),'Сабт дар система');
   const editor=modal.locator('[contenteditable="true"]').first();await editor.fill('Матни санҷишии тарҳи нав');
   await modal.locator('[data-we-save]').click();
   const dialog=page.locator('.sm-dlg-backdrop');await dialog.waitFor();
   assert.equal(await page.locator('.sm-dlg-title').innerText(),'Номи ҳуҷҷат');
   await page.locator('.sm-dlg-input').fill('Ҳуҷҷати тарҳи нав');
   await page.locator('.sm-dlg-btn.primary').click();
   await page.waitForFunction(()=>document.querySelector('#smWeToast')?.textContent?.includes('Дар дастгоҳ сабт шуд'));
   assert.deepEqual(downloads,[],'a save must not download a file');
   await modal.locator('[data-we-close]').click();
   await page.waitForFunction(()=>!document.getElementById('smWordEditorModal'));
   assert.equal(await page.locator('.sm-doc-local .sm-doc-recent-open').count(),1);
   assert.match(await page.locator('.sm-doc-local .sm-doc-recent-open').first().innerText(),/Ҳуҷҷати тарҳи нав/);
   await page.reload();
   await page.locator('html.sm-workspace-ready').waitFor();
   if(width<=960)await page.locator('[data-mob-tab=docs]').click();
   // Without a cloud session the local list is still the way in: it must not hide behind
   // the sign-in hint.
   await page.evaluate(()=>{ try{ localStorage.removeItem('smartmaktab.cloud.session.v1'); }catch{} });
   await page.reload();
   await page.locator('html.sm-workspace-ready').waitFor();
   if(width<=960)await page.locator('[data-mob-tab=docs]').click();
   await page.locator('.sm-doc-local .sm-doc-recent-open').first().click();
   await page.locator('#smWordEditorModal').waitFor();
   assert.match(await page.locator('#smWordEditorModal [contenteditable="true"]').first().innerText(),/Матни санҷишии тарҳи нав/);
   await page.keyboard.press('Escape');
   await page.waitForFunction(()=>!document.getElementById('smWordEditorModal'));
   await page.close();
  }
 }finally{await browser.close();}
});

// Phone: the header tools are what a thumb reaches first, so they are real targets, and a
// new document is reachable from Home where a phone actually lands.
test('v5 phone header tools are touch-sized and Home offers a new document',async()=>{
 const browser=await chromium.launch();
 try{
  for(const width of [320,390]){
   const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
   await installMockSupabase(page,{primaryPosition:'school-director'});
   await signIn(page);
   const geometry=await page.evaluate(()=>{
    const box=el=>{const r=el.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};};
    const title=document.querySelector('.sm-v5-modules-title');
    const count=title?.querySelector('span');
    const all=document.querySelector('.sm-v5-news-heading button');
    return {
     header:box(document.querySelector('header.top')),
     tools:['#smBellBtn','#cabinetUpdateTrigger','#workspaceSettingsToggle'].map(selector=>{
      const el=document.querySelector(selector);
      if(!el)return {selector,missing:true};
      const r=el.getBoundingClientRect();
      const t=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {selector,...box(el),hit:!!(t&&el.contains(t))};
     }),
     count:count?{...box(count),background:getComputedStyle(count).backgroundColor,text:count.textContent.trim()}:null,
     allNews:all?box(all):null,
     overflow:document.documentElement.scrollWidth-innerWidth
    };
   });
   assert.ok(geometry.header.h<=56,`header stays one compact row: ${JSON.stringify(geometry)}`);
   for(const tool of geometry.tools){
    assert.ok(tool.w>=40&&tool.h>=40,`${width}px ${tool.selector} is a real touch target: ${JSON.stringify(tool)}`);
    assert.equal(tool.hit,true,`${width}px ${tool.selector} is the node on top`);
   }
   // The module count is a pill, not a digit glued to the title.
   assert.match(geometry.count.text,/^\d+$/);
   assert.notEqual(geometry.count.background,'rgba(0, 0, 0, 0)');
   assert.ok(geometry.allNews.h>=40,`"Ҳама →" is tappable: ${JSON.stringify(geometry.allNews)}`);
   assert.equal(geometry.overflow,0);
   const homeNewDoc=page.locator('.sm-v5-home-new-doc');
   assert.equal(await homeNewDoc.isVisible(),true,'new document is reachable from Home');
   const buttonBox=await homeNewDoc.boundingBox();
   assert.ok(buttonBox.height>=40);
   await homeNewDoc.click();
   await page.locator('#smWordEditorModal').waitFor();
   await page.locator('#smWordEditorModal [data-we-close]').click();
   await page.waitForFunction(()=>!document.getElementById('smWordEditorModal'));
   await page.close();
  }
 }finally{await browser.close();}
});

// The other half of the same story: the button that downloads keeps working and says so.
test('v5 new document "save on device" downloads a copy and says it is a copy',async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:1440,height:920},serviceWorkers:'block',reducedMotion:'reduce'});
  await installMockSupabase(page,{primaryPosition:'school-director'});await signIn(page);
  await page.locator('.sm-v5-new-document').click();
  const modal=page.locator('#smWordEditorModal');await modal.waitFor();
  await modal.locator('[contenteditable="true"]').first().fill('Матни нусха');
  const download=page.waitForEvent('download');await modal.locator('[data-we-save-device]').click();
  const file=await download;assert.match(file.suggestedFilename(),/^SmartMaktab-document-\d+\.html$/);
  const stream=await file.createReadStream();const chunks=[];for await(const chunk of stream)chunks.push(chunk);
  assert.match(Buffer.concat(chunks).toString(),/Матни нусха/);
  await page.waitForFunction(()=>document.querySelector('#smWeToast')?.textContent?.includes('дар система сабт нашудааст'));
 }finally{await browser.close();}
});

// Escape and the system back are the same exit as the close button: unsaved work asks first.
test('v5 document editor confirms before leaving unsaved work',async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
  await installMockSupabase(page,{primaryPosition:'school-director'});await signIn(page);
  await page.locator('[data-mob-tab=docs]').click();
  await page.locator('.sm-v5-new-document').click();
  const modal=page.locator('#smWordEditorModal');await modal.waitFor();
  await modal.locator('[contenteditable="true"]').first().fill('Матни беном');
  await page.keyboard.press('Escape');
  await page.locator('.sm-dlg-backdrop').waitFor();
  assert.equal(await page.locator('.sm-dlg-title').innerText(),'Ҳуҷҷат пӯшида шавад?');
  assert.equal(await page.evaluate(()=>window.smartMaktabBack()),true,'the system back is handled');
  await page.locator('.sm-dlg-actions .sm-dlg-btn').first().click();
  assert.equal(await page.locator('#smWordEditorModal').count(),1,'a cancelled question keeps the editor');
  await page.evaluate(()=>window.smartMaktabBack());
  await page.locator('.sm-dlg-actions .sm-dlg-btn').last().click();
  await page.waitForFunction(()=>!document.getElementById('smWordEditorModal'));
 }finally{await browser.close();}
});

// Phone settings: every control a person touches there is at least 40px tall, and none of
// them pushes the page sideways.
test('v5 phone settings has no sub-40px controls',async()=>{
 const browser=await chromium.launch();
 try{
  for(const width of [320,390]){
   const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
   await installMockSupabase(page,{primaryPosition:'school-director'});
   await signIn(page);
   await page.locator('#workspaceSettingsToggle').click();
   await page.locator('#workspaceSettings').waitFor();
   const report=await page.evaluate(()=>{
    const root=document.getElementById('workspaceSettings');
    const small=[];
    for(const el of root.querySelectorAll('button,a[href],summary,select,textarea')){
     if(el.closest('[hidden]'))continue;
     const r=el.getBoundingClientRect();
     if(!r.width||!r.height)continue;
     if(r.height<40)small.push({tag:el.tagName,text:(el.textContent||'').trim().slice(0,24),h:Math.round(r.height)});
    }
    for(const el of root.querySelectorAll('input')){
     if(el.closest('[hidden]'))continue;
     if(el.type==='checkbox'||el.type==='radio'){
      const label=el.closest('label');
      const r=label?label.getBoundingClientRect():el.getBoundingClientRect();
      if(!r.width||!r.height)continue;
      if(r.height<40)small.push({tag:'label',text:(label?.textContent||'').trim().slice(0,24),h:Math.round(r.height)});
      continue;
     }
     const r=el.getBoundingClientRect();
     if(r.width&&r.height&&r.height<40)small.push({tag:'input',type:el.type,h:Math.round(r.height)});
    }
    return {small,overflow:document.documentElement.scrollWidth-innerWidth};
   });
   assert.deepEqual(report.small,[],`${width}px settings controls: ${JSON.stringify(report)}`);
   assert.equal(report.overflow,0);
   await page.close();
  }
 }finally{await browser.close();}
});

// Desktop work mode / library mode. The default Home is the work mode and must not change;
// library mode puts the real shelf on the whole centre of the screen, hides both side
// columns, keeps the documents rail, and is remembered across a reload.
test('v5 desktop library mode takes the whole screen and can be left again',async()=>{
 const browser=await chromium.launch();
 try{
  for(const width of [1024,1440]){
   const page=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
   await installMockSupabase(page,{primaryPosition:'school-director'});
   await signIn(page);
   const switchCount=await page.locator('.sm-v5-mode-switch').count();
   assert.equal(switchCount,1,'one switch on Home');
   const modeButtons=page.locator('.sm-v5-mode-btn');
   assert.equal(await modeButtons.count(),2);
   assert.equal(await modeButtons.first().getAttribute('aria-pressed'),'true','work mode is the default');
   const work=await page.evaluate(()=>{
    const box=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};};
    return {left:box('#smHomeLeftCol'),right:box('#smHomeRightCol'),portal:box('#smKitobkhonaHub'),split:box('#smHomeSplitGrid')};
   });
   assert.ok(work.left.w>300&&work.right.w>150,'work mode keeps both side columns');
   assert.ok(work.portal.w>300&&work.portal.h>300,'work mode keeps the shelf in the left column');

   await modeButtons.nth(1).click();
   await page.waitForFunction(()=>document.documentElement.classList.contains('sm-v5-home-library'));
   await page.waitForTimeout(150);
   const library=await page.evaluate(()=>{
    const el=selector=>document.querySelector(selector);
    const box=selector=>{const r=el(selector).getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};};
    return {
     split:box('#smHomeSplitGrid'),portal:box('#smKitobkhonaHub'),sidebar:box('#smDocSidebar'),
     leftDisplay:getComputedStyle(el('#smHomeLeftCol')).display,
     rightDisplay:getComputedStyle(el('#smHomeRightCol')).display,
     portalParent:el('#smKitobkhonaHub').parentElement.id,
     overflow:document.documentElement.scrollWidth-innerWidth
    };
   });
   assert.equal(library.leftDisplay,'none','library mode hides the left column');
   assert.equal(library.rightDisplay,'none','library mode hides the right column');
   assert.equal(library.portalParent,'smHomeSplitGrid');
   assert.ok(library.portal.w>=library.split.w-2,`shelf fills the split: ${JSON.stringify(library)}`);
   assert.ok(library.portal.h>=400,`shelf is tall enough: ${JSON.stringify(library)}`);
   assert.ok(library.sidebar.w>0,'the documents rail stays');
   assert.equal(library.overflow,0);
   assert.equal(await modeButtons.nth(1).getAttribute('aria-pressed'),'true');

   // The choice survives a reload.
   await page.reload();
   await page.locator('html.sm-workspace-ready').waitFor();
   await page.waitForLoadState('networkidle').catch(()=>{});
   assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('sm-v5-home-library')),true);
   assert.equal(await page.locator('.sm-v5-mode-btn').nth(1).getAttribute('aria-pressed'),'true');

   // And the switch is still reachable, so the person can go back.
   await page.locator('.sm-v5-mode-btn').nth(0).click();
   await page.waitForFunction(()=>!document.documentElement.classList.contains('sm-v5-home-library'));
   await page.waitForTimeout(150);
   const back=await page.evaluate(()=>{
    const box=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};};
    return {
     leftDisplay:getComputedStyle(document.querySelector('#smHomeLeftCol')).display,
     rightDisplay:getComputedStyle(document.querySelector('#smHomeRightCol')).display,
     portal:box('#smKitobkhonaHub'),left:box('#smHomeLeftCol')
    };
   });
   assert.notEqual(back.leftDisplay,'none');
   assert.notEqual(back.rightDisplay,'none');
   assert.ok(Math.abs(back.portal.w-back.left.w)<=2,`shelf is back in the left column: ${JSON.stringify(back)}`);
   await page.close();
  }
 }finally{await browser.close();}
});

// The phone layout has no library mode: the switch is hidden and Home stays as it was.
test('v5 phone keeps the existing home without the desktop mode switch',async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
  await installMockSupabase(page,{primaryPosition:'school-director'});
  await signIn(page);
  assert.equal(await page.locator('.sm-v5-mode-switch').evaluate(el=>getComputedStyle(el).display),'none');
  assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('sm-v5-home-library')),false);
 }finally{await browser.close();}
});
