const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const test=require('node:test');
const html=fs.readFileSync(require('node:path').join(__dirname,'../prova.html'),'utf8');
const inline=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).join('\n');
const context={document:{getElementById:()=>null},location:{search:''},URLSearchParams,window:{JorlanAdminSession:{isLocked:()=>true}},localStorage:{getItem:()=>null},sessionStorage:{getItem:()=>null}};
vm.createContext(context);vm.runInContext(inline,context);
const questions=Array.from({length:10},(_,i)=>({topic:'Conceito '+i,stem:'Situação prática do treinamento número '+i,option_a:'Primeira',option_b:'Segunda',option_c:'Terceira',option_d:'Quarta',correct_option:'B',explanation:'Justificativa '+i}));
test('sondagem parser enforces 10 valid hard questions',()=>{
  assert.equal(context.parseSondagemQuestions(JSON.stringify({questions})).length,10);
  assert.equal(context.parseSondagemQuestions(JSON.stringify({questions}))[0].difficulty,'muito_dificil');
  assert.throws(()=>context.parseSondagemQuestions(JSON.stringify({questions:questions.slice(1)})),/exatamente 10/);
  assert.throws(()=>context.parseSondagemQuestions(JSON.stringify({questions:questions.map((q,i)=>i?q:{...q,correct_option:'E'})})),/A, B, C ou D/);
  assert.throws(()=>context.parseSondagemQuestions(JSON.stringify({questions:questions.map((q,i)=>i?q:{...q,option_a:q.option_b})})),/alternativas precisam ser diferentes/);
});
test('existing exam message remains exact, new sondagem identifies its own course and duration',()=>{
  const name='Luis',link='https://example.com/prova.html?token=x';
  const legacy=context.legacyExamMsg(name,link);
  assert.equal(context.examMsg(name,link,{is_legacy:true,title:'Original',duration_minutes:20}),legacy);
  assert.match(legacy,/O Raio-X da Negociação/);
  const newMsg=context.examMsg(name,link,{is_sondagem:true,title:'Sondagem LECOM',duration_minutes:25});
  assert.match(newMsg,/Sondagem LECOM/);assert.match(newMsg,/referência é de 25 minutos/);assert.match(newMsg,/10 questões/);assert.doesNotMatch(newMsg,/O Raio-X da Negociação/);
});
test('parser retains literal transcript quote and time through normalization',()=>{
  const proof='  Trecho literal que deve permanecer exatamente como recebido.\nSegunda linha.  ',time='00:13:27';
  const enriched=questions.map(q=>({...q,source_quote:proof,source_time:time}));
  const parsed=context.parseSondagemQuestions(JSON.stringify({questions:enriched}));
  assert.equal(parsed[0].source_quote,proof);assert.equal(parsed[0].source_time,time);
  assert.throws(()=>context.parseSondagemQuestions(JSON.stringify({questions:enriched.map((q,i)=>i?q:{...q,source_quote:42})})),/source_quote.*texto/);
});
