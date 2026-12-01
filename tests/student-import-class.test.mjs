import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStudentImportFile, normalizeClassCode, buildSimpleDocxBytes, refineListWithAliya } from '../shared/spreadsheet-import.mjs';

test('Word title and per-row class in CSV take priority over the chosen default', () => {
 const doc = buildSimpleDocxBytes('Рӯйхати хонандагони синфи 9А', ['№','Ному насаб'], [['1','Алиев Беҳрӯз'],['2','Саидова Мадина']]);
 const word = parseStudentImportFile(doc, 'students.docx', '5А');
 assert.deepEqual(word.rows.map(r=>r.class_code), ['9А','9А']);
 const csv = 'Ному насаб,Синф\nАлиев Беҳрӯз,синфи 7 Б\nСаидова Мадина,9А\nРаҳимов Далер,\n';
 const rows = parseStudentImportFile(csv, 'students.csv', '5А').rows;
 assert.deepEqual(rows.map(r=>r.class_code), ['7Б','9А','5А']);
 assert.equal(normalizeClassCode('Синфи 7 Б'), '7Б');
});

test('class stays tied to each original student even if Aliya changes classes or reorders results', async () => {
 const rows = [{full_name:'Алиев Беҳрӯз',class_code:'7Б'},{full_name:'Саидова Мадина',class_code:'9А'}];
 const fetchImpl=async (_url, opts) => {
  const sent=JSON.parse(JSON.parse(opts.body).messages[1].content);
  assert.deepEqual(sent.map(x=>x.row_index),[0,1]);
  return {ok:true,json:async()=>({reply:JSON.stringify([
   {row_index:1,full_name:'Саидова Мадина',class_code:'5А'},
   {row_index:0,full_name:'Алиев Беҳрӯз',class_code:'5А'},
  ])})};
 };
 const out=await refineListWithAliya({rows,defaultClassCode:'5А',fetchImpl});
 assert.deepEqual(out.map(r=>[r.full_name,r.class_code]),[['Алиев Беҳрӯз','7Б'],['Саидова Мадина','9А']]);
 const unsafe=async()=>({ok:true,json:async()=>({reply:JSON.stringify([{full_name:'Саидова Мадина'},{full_name:'Алиев Беҳрӯз'}])})});
 await assert.rejects(refineListWithAliya({rows,fetchImpl:unsafe}),/тартиби/);
});

test('large lists are processed in batches without losing students or classes', async () => {
 const rows=Array.from({length:121},(_,i)=>({full_name:`Хонанда ${String.fromCharCode(1040+i%20)}${String.fromCharCode(1040+Math.floor(i/20))}`,class_code:i%2?'9А':'7Б'}));
 let calls=0;
 const fetchImpl=async (_url,opts)=>{calls++;const batch=JSON.parse(JSON.parse(opts.body).messages[1].content);return {ok:true,json:async()=>({reply:JSON.stringify(batch)})};};
 const result=await refineListWithAliya({rows,fetchImpl});
 assert.equal(calls,2); assert.equal(result.length,121); assert.deepEqual(result.map(r=>r.class_code),rows.map(r=>r.class_code));
});
