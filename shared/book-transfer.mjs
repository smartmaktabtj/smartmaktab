const maxBytes=150*1024*1024;
export function readableSize(bytes,lang=document.documentElement.lang){
 return Number.isSafeInteger(bytes)&&bytes>0?`${new Intl.NumberFormat(lang==='ru'?'ru':'tg-TJ',{minimumFractionDigits:1,maximumFractionDigits:1}).format(bytes/1000000)} ${lang==='ru'?'МБ':'МБ'}`:'—';
}
export function verifyCompletePdfBytes(bytes,{expectedLength=null,contentType=''}={}){
 const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes||0);
 const ct=String(contentType||'').toLowerCase();
 if(ct.includes('text/html')||ct.includes('application/json')||ct.includes('application/xhtml'))return {ok:false,reason:'not_pdf'};
 if(Number.isSafeInteger(expectedLength)&&expectedLength>0&&data.byteLength!==expectedLength)return {ok:false,reason:'incomplete_download'};
 if(data.byteLength<14)return {ok:false,reason:'not_pdf'};
 const headText=new TextDecoder('latin1').decode(data.subarray(0,Math.min(1024,data.byteLength)));
 if(!/^(?:.|\n|\r){0,1020}%PDF-/.test(headText))return {ok:false,reason:'not_pdf'};
 const tailText=new TextDecoder('latin1').decode(data.subarray(Math.max(0,data.byteLength-2048)));
 if(!tailText.includes('%%EOF'))return {ok:false,reason:'incomplete_pdf'};
 return {ok:true,sizeBytes:data.byteLength};
}
const safeDefaultFetch=()=>typeof globalThis.fetch==='function'?globalThis.fetch.bind(globalThis):null;
export async function fetchBookFile(book,{signal,onProgress=()=>{},fetcher=safeDefaultFetch(),headers=undefined,cache=undefined}={}){
 if(typeof fetcher!=='function')throw new Error('download_failed');
 const response=await fetcher(book.url,{signal,credentials:'omit',referrerPolicy:'no-referrer',...(cache?{cache}:{}),...(headers?{headers}:{})});
 if(!response.ok||!response.body)throw new Error('download_failed');
 const contentType=response.headers?.get?.('Content-Type')||'';
 if(/text\/html|application\/json/i.test(contentType)){await response.body.cancel().catch(()=>{});throw new Error('not_pdf');}
 const header=Number(response.headers.get('Content-Length')),reference=Number(book.size);
 const expectedLength=Number.isSafeInteger(header)&&header>0?header:null;
 const total=expectedLength||(Number.isSafeInteger(reference)&&reference>0?reference:null);
 if(total&&total>maxBytes){await response.body.cancel();throw new Error('too_large');}
 const input=response.body.getReader();const parts=[];let loaded=0;
 onProgress({loaded,total});
 try{
  for(;;){const {done,value}=await input.read();if(done)break;
   if(signal?.aborted)throw new DOMException('Aborted','AbortError');
   loaded+=value.byteLength;if(loaded>maxBytes)throw new Error('too_large');parts.push(value);onProgress({loaded,total});
  }
 }catch(error){await input.cancel().catch(()=>{});throw error;}finally{input.releaseLock();}
 if(signal?.aborted)throw new DOMException('Aborted','AbortError');
 if(expectedLength&&loaded!==expectedLength)throw new Error('incomplete_download');
 const merged=new Uint8Array(loaded);let offset=0;
 for(const chunk of parts){merged.set(chunk,offset);offset+=chunk.byteLength;}
 const check=verifyCompletePdfBytes(merged,{expectedLength,contentType});
 if(!check.ok)throw new Error(check.reason);
 const blob=new Blob([merged],{type:'application/pdf'});
 Object.defineProperty(blob,'bookMeta',{
  value:Object.freeze({
   etag:response.headers?.get?.('ETag')||null,
   lastModified:response.headers?.get?.('Last-Modified')||null,
   sizeBytes:loaded,
  }),
  enumerable:false,
 });
 return blob;
}
const translit={а:'a',б:'b',в:'v',г:'g',ғ:'gh',д:'d',е:'e',ё:'yo',ж:'zh',з:'z',и:'i',ӣ:'i',й:'y',к:'k',қ:'q',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ӯ:'u',ф:'f',х:'kh',ҳ:'h',ц:'ts',ч:'ch',ҷ:'j',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya'};
export function bookFilename(title){
 const latin=[...String(title).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()].map(c=>Object.hasOwn(translit,c)?translit[c]:c).join('');
 const slug=latin.replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,88).replace(/-+$/g,'');
 return `${slug||'smartmaktab-textbook'}.pdf`;
}
