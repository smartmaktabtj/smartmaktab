import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const source = await fs.readFile('kitobkhona/portal/president.js', 'utf8');
function makeEnvironment({apiEmpty = false} = {}) {
 const data = new Map(); const calls = [];
 const items = [
  {title:'Навтарин хабар', source:'Президенти Тоҷикистон', url:'https://khovar.tj/news/test', published:'2026-11-30T12:00:00Z', image:'https://example.com/photo.jpg', desc:'Матни <нав> & хабар'},
  {title:'Ахбори дигар', source:'Вазорати маориф', url:'https://example.com/other'},
 ];
 const window = {AbortController};
 const localStorage = {getItem:k=>data.get(k) ?? null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),key:i=>[...data.keys()][i],get length(){return data.size}};
 const fetch = async url => {
  calls.push(String(url));
  if (String(url).includes('controlpanel')) return apiEmpty ? {ok:true,json:async()=>({success:true,data:[]})} : {ok:false,status:500};
  if (String(url).includes('/kitobkhona/main/news.json')) return {ok:true,json:async()=>({items})};
  if (String(url).includes('president/index.json')) return {ok:true,json:async()=>({cats:{meetings:[{id:7,title:'Вохӯрӣ'}]}})};
  return {ok:false,status:404};
 };
 const context = {window,localStorage,fetch,AbortController,setTimeout,clearTimeout,URL};
 vm.runInNewContext(source,context);
 return {P:window.PresidentNews,calls};
}
for (const apiEmpty of [false,true]) test(`new president feed used when API ${apiEmpty ? 'is empty' : 'fails'}`, async () => {
 const {P,calls} = makeEnvironment({apiEmpty});
 const list = await P.loadCategory('news');
 assert.equal(list.length,1); assert.equal(list[0].title,'Навтарин хабар');
 assert.equal(list[0].publish,'2026-11-30 17:00:00');
 const bundle = await P.fetchArticleBundle(list[0].id,'news');
 assert.equal(bundle.a.site_path,'https://khovar.tj/news/test');
 assert.equal(bundle.a._fallback,true);
 assert.match(bundle.a.text,/Матни &lt;нав&gt; &amp; хабар/);
 assert.equal(bundle.ph.thumbs[0],'https://example.com/photo.jpg');
 assert.ok(calls.some(x=>x.includes('raw.githubusercontent.com/sharipovip/kitobkhona/main/news.json')));
 assert.ok(!calls.some(x=>/onrender|workers\.dev|vercel\.app|firebase/i.test(x)));
});
test('live fallback retains archived categories and homepage starts with newest news',async()=>{
 const {P} = makeEnvironment();
 const result=await P.loadAll();
 assert.equal(result.byCat.news[0].title,'Навтарин хабар');
 assert.equal(result.byCat.meetings[0].title,'Вохӯрӣ');
 const html=await fs.readFile('kitobkhona/portal/index.html','utf8');
 assert.match(html,/qIdx = 0; \/\/ Показываем последнюю новость/);
 const article=await fs.readFile('kitobkhona/portal/president.html','utf8');
 assert.match(article,/if \(!a\._fallback\) P\.articleCachePut/);
 assert.match(article,/'president\.tj', 'khovar\.tj'/);
});
