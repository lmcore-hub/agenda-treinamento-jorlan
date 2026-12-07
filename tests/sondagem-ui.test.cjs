const fs=require('node:fs');
const assert=require('node:assert/strict');
const test=require('node:test');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(require('node:path').join(__dirname,'../prova.html'),'utf8');
const inline=[...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).join('\n').replace("if(token)candidate();else if(!window.JorlanAdminSession.isLocked())admin();",'');
const questions=Array.from({length:10},(_,i)=>({topic:'Conceito '+i,stem:'Situação prática do treinamento número '+i,option_a:'Primeira',option_b:'Segunda',option_c:'Terceira',option_d:'Quarta',correct_option:'B',explanation:'Justificativa '+i}));
function setup(){
  const dom=new JSDOM('<div id="app"></div>',{url:'https://example.com/prova.html',runScripts:'outside-only'}),w=dom.window;
  w.JorlanAdminSession={isLocked:()=>false};w.HTMLElement.prototype.scrollIntoView=()=>{};w.alert=()=>{};
  w.eval(inline+'\nwindow.setBankData=x=>{banksInfo=x};');
  w.setBankData({slots:[{id:'slot-a',course_id:'a',course_name:'LECOM',slot_date:'2026-12-07',slot_time:'15:00'},{id:'slot-b',course_id:'b',course_name:'LECOM',slot_date:'2026-12-08',slot_time:'15:00'}],courses:[{id:'a',name:'LECOM',slug:'lecom-a'},{id:'b',name:'LECOM',slug:'lecom-b'}],banks:[{id:'old',course_id:'a',version:1,title:'Anterior',question_count:10,created_at:'2026-12-01T10:00:00Z'},{id:'other',course_id:'b',version:1,title:'Outro',question_count:10,created_at:'2026-12-01T10:00:00Z'}]});
  return {dom,w};
}
test('exactly 10 valid difficult questions, with distinct alternatives and a valid answer',()=>{
  const {dom,w}=setup();
  const q=w.parseSondagemQuestions(JSON.stringify({questions}));assert.equal(q.length,10);assert.equal(q[0].difficulty,'muito_dificil');
  assert.throws(()=>w.parseSondagemQuestions(JSON.stringify({questions:questions.slice(1)})),/exatamente 10/);
  assert.throws(()=>w.parseSondagemQuestions(JSON.stringify({questions:questions.map((q,i)=>i?q:{...q,correct_option:'E'})})),/A, B, C ou D/);
  assert.throws(()=>w.parseSondagemQuestions(JSON.stringify({questions:questions.map((q,i)=>i?q:{...q,option_a:q.option_b})})),/alternativas precisam ser diferentes/);
  dom.window.close();
});
test('same course names remain distinct and versions are scoped by course ID',()=>{
  const {dom,w}=setup();w.renderSondagemBanks();
  const select=w.document.getElementById('bankCourse');assert.equal(select.options[1].textContent,'LECOM — lecom-a');assert.equal(select.options[2].textContent,'LECOM — lecom-b');
  select.value='a';w.renderBankVersions();assert.match(w.document.getElementById('bankVersions').textContent,/Anterior/);assert.doesNotMatch(w.document.getElementById('bankVersions').textContent,/Outro/);
  dom.window.close();
});
test('review shows all questions and answers safely before any request; approval is the write boundary',async()=>{
  const {dom,w}=setup();const calls=[];w.localStorage.setItem('jorlan_admin_session_token','test');
  w.fetch=async(url,opt)=>{calls.push({url,opt});return{ok:true,json:async()=>({id:'new',course_id:'a',version:2,title:'Nova',question_count:10,created_at:'2026-12-07T10:00:00Z'})}};
  w.renderSondagemBanks();const doc=w.document;
  doc.getElementById('bankCourse').value='a';w.renderBankSlots();doc.getElementById('bankSlot').value='slot-a';doc.getElementById('bankTitle').value='<img src=x onerror=alert(1)>';doc.getElementById('bankSource').value='Plaud transcrição';doc.getElementById('bankConcept').value='Conceitos';doc.getElementById('bankJson').value=JSON.stringify({questions});
  w.reviewSondagemBank({preventDefault(){}});
  assert.equal(calls.length,0);assert.equal(doc.getElementById('bankReview').querySelectorAll('article').length,10);assert.equal(doc.getElementById('bankReview').querySelectorAll('img').length,0);assert.equal(doc.getElementById('bankForm').hidden,true);
  doc.getElementById('bankApprove').click();await new Promise(r=>setTimeout(r,0));
  assert.equal(calls.length,1);assert.match(calls[0].url,/admin_create_sondagem_bank/);const payload=JSON.parse(calls[0].opt.body);assert.equal(payload.course_id,'a');assert.equal(payload.slot_id,'slot-a');assert.equal(payload.questions.length,10);assert.equal(payload.source_ref,'Plaud transcrição');assert.equal(doc.getElementById('bankForm').hidden,false);
  dom.window.close();
});
const plaudBankData={courses:[{id:'a',name:'LECOM',slug:'lecom-a'}],slots:[{id:'slot-a',course_id:'a',course_name:'LECOM',slot_date:'2026-12-07',slot_time:'15:00'}],banks:[]};
function plaudMock(w){
  const calls=[];let actual=null;
  w.localStorage.setItem('jorlan_admin_session_token','test');
  w.fetch=async(url,opt={})=>{
    const action=new URL(url).searchParams.get('api');const body=opt.body?JSON.parse(opt.body):null;calls.push({action,body});let result;
    if(action==='admin_sondagem_banks')result=plaudBankData;
    else if(action==='admin_status')result={connected:true,account:{name:'Conta Plaud'}};
    else if(action==='admin_recordings')result={slot:{id:'slot-a',scheduled_start_at:'2026-12-07T18:00:00Z',actual_start_at:actual},recordings:[{id:'rec-a',title:'Treinamento LECOM',start_at:'2026-12-07T18:05:00Z',duration_seconds:3600,transcript_available:true,suggested:true},{id:'rec-b',title:'Sem transcrição',start_at:'2026-12-07T17:55:00Z',transcript_available:false}]};
    else if(action==='admin_save_slot_source'){actual=body.actual_started_at;result={ok:true}}
    else if(action==='admin_generate')result={draft_id:'draft-a',status:'draft',course_id:'a',title:'Sondagem LECOM',concept:'Conceitos do treinamento',source_ref:'Plaud: rec-a',questions,recording:{id:'rec-a',title:'Treinamento LECOM'}};
    else if(action==='admin_approve')result={status:'approved',draft_id:'draft-a',bank:{id:'bank-a',course_id:'a',slot_id:'slot-a',version:1,title:'Sondagem revisada',question_count:10,created_at:'2026-12-07T20:00:00Z'}};
    else throw new Error('Unexpected action '+action);
    return{ok:true,json:async()=>result};
  };return calls;
}
test('Plaud source requires explicit recording and human confirmation; generated draft still requires approval',async()=>{
  const{dom,w}=setup(),calls=plaudMock(w);await w.openPlaudSondagem('slot-a');const doc=w.document;
  assert.equal(doc.getElementById('plaudGenerate').disabled,true);assert.equal(doc.querySelector('input[name="plaudRecording"]:checked'),null);assert.equal(doc.querySelector('input[value="rec-b"]').disabled,true);
  const recording=doc.querySelector('input[value="rec-a"]');recording.checked=true;recording.dispatchEvent(new w.Event('change'));
  assert.equal(doc.getElementById('plaudGenerate').disabled,true);
  doc.getElementById('plaudConfirmSource').checked=true;doc.getElementById('plaudConfirmSource').dispatchEvent(new w.Event('change'));
  await w.generatePlaudDraft();
  assert.deepEqual(calls.find(c=>c.action==='admin_generate').body,{slot_id:'slot-a',recording_id:'rec-a',confirm_source:true});
  assert.equal(calls.filter(c=>c.action==='admin_approve').length,0);assert.equal(calls.filter(c=>c.action==='admin_create_sondagem_bank').length,0);
  assert.equal(doc.querySelectorAll('#bankReview article').length,10);
  doc.getElementById('reviewTitle').value='Sondagem revisada';doc.getElementById('reviewStem0').value='Nova situação revisada sobre os conceitos ensinados no treinamento.';
  doc.getElementById('bankApprove').click();await new Promise(r=>setTimeout(r,0));
  const approval=calls.find(c=>c.action==='admin_approve');assert.equal(approval.body.draft_id,'draft-a');assert.equal(approval.body.reviewed,true);assert.equal(approval.body.questions.length,10);assert.equal(approval.body.title,'Sondagem revisada');assert.match(approval.body.questions[0].stem,/Nova situação revisada/);
  dom.window.close();
});
test('real start saves separate Brasília timestamp and refreshes sources without changing scheduled time',async()=>{
  const{dom,w}=setup(),calls=plaudMock(w);await w.openPlaudSondagem('slot-a');const doc=w.document;
  doc.getElementById('plaudActualStart').value='2026-12-07T15:25';doc.getElementById('plaudActualStart').dispatchEvent(new w.Event('input'));
  assert.equal(doc.querySelectorAll('input[name="plaudRecording"]').length,0);
  await w.savePlaudStartAndSearch();
  assert.deepEqual(calls.find(c=>c.action==='admin_save_slot_source').body,{slot_id:'slot-a',actual_started_at:'2026-12-07T18:25:00.000Z'});
  assert.equal(plaudBankData.slots[0].slot_time,'15:00');assert.equal(doc.getElementById('plaudActualStart').value,'2026-12-07T15:25');assert.match(doc.getElementById('plaudSlotDetails').textContent,/15:00/);assert.match(doc.getElementById('plaudSlotDetails').textContent,/15:25/);
  dom.window.close();
});
test('Plaud service respects administrative logout guard before and after requests',async()=>{
  const{dom,w}=setup();let calls=0;w.localStorage.setItem('jorlan_admin_session_token','test');w.JorlanAdminSession={isLocked:()=>true};w.fetch=async()=>{calls++;return{ok:true,json:async()=>({connected:true})}};
  await assert.rejects(w.sondagemApi('admin_status'),/Saída pendente/);assert.equal(calls,0);
  let locked=false;w.JorlanAdminSession={isLocked:()=>locked};w.fetch=async()=>{locked=true;calls++;return{ok:true,json:async()=>({connected:true})}};
  await assert.rejects(w.sondagemApi('admin_status'),/Sessão encerrando/);assert.equal(calls,1);
  dom.window.close();
});
test('credit error preserves the selected Plaud source and shows only the trusted billing action',async()=>{
 const{dom,w}=setup();const calls=plaudMock(w);await w.openPlaudSondagem('slot-a');const doc=w.document;
 const recording=doc.querySelector('input[value="rec-a"]');recording.checked=true;recording.dispatchEvent(new w.Event('change'));doc.getElementById('plaudConfirmSource').checked=true;doc.getElementById('plaudConfirmSource').dispatchEvent(new w.Event('change'));
 const fetch=w.fetch;w.fetch=async(url,opt)=>new URL(url).searchParams.get('api')==='admin_generate'?{ok:false,status:402,json:async()=>({error:'A conta da API OpenAI está sem créditos.',code:'credit_balance_exhausted',action_url:'https://platform.openai.com/settings/organization/billing/'})}:fetch(url,opt);
 await w.generatePlaudDraft();const box=doc.getElementById('plaudStatus');assert.match(box.textContent,/sem créditos/);assert.equal(box.querySelector('a').href,'https://platform.openai.com/settings/organization/billing/');assert.equal(box.querySelector('a').rel,'noopener noreferrer');assert.equal(doc.querySelector('input[value="rec-a"]').checked,true);assert.equal(doc.getElementById('plaudConfirmSource').checked,true);assert.equal(doc.getElementById('plaudSlot').value,'slot-a');assert.equal(calls.filter(c=>c.action==='admin_approve').length,0);dom.window.close();
});
test('provider error details cannot inject links or markup into the Plaud message',()=>{
 const{dom,w}=setup();w.renderPlaudSondagem();const e=new Error('<img src=x onerror=alert(1)>');e.actionUrl='javascript:alert(1)';w.plaudError(e);const box=w.document.getElementById('plaudStatus');assert.equal(box.querySelector('img'),null);assert.equal(box.querySelector('a'),null);assert.equal(box.textContent,e.message);dom.window.close();
});
