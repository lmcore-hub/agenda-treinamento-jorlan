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
    else if(action==='admin_drafts')result={drafts:[]};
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
const proofQuestions=questions.map((q,i)=>({...q,source_quote:'Trecho literal da transcrição sobre o conceito '+i+' <img src=x onerror=alert(1)>',source_time:'00:'+String(i).padStart(2,'0')}));
test('review displays immutable provenance as safe text and approval preserves both source fields',async()=>{
 const{dom,w}=setup(),calls=plaudMock(w);const doc=w.document;w.renderSondagemBanks();doc.getElementById('bankCourse').value='a';w.renderBankSlots();doc.getElementById('bankSlot').value='slot-a';
 const payload={course_id:'a',slot_id:'slot-a',title:'Sondagem preservada',concept:'Conceitos ensinados',source_ref:'Plaud salvo',questions:w.parseSondagemQuestions(JSON.stringify(proofQuestions))};
 w.showSondagemReview(payload,{id:'a',name:'LECOM',slug:'lecom-a'},'draft-saved');
 assert.equal(doc.querySelectorAll('.review-source-quote').length,10);assert.equal(doc.querySelector('.review-source-quote').textContent,proofQuestions[0].source_quote);assert.equal(doc.querySelector('.review-source-time').textContent,'00:00');assert.equal(doc.querySelector('#bankReview img'),null);assert.equal(doc.querySelector('.review-source-quote input,.review-source-quote textarea'),null);
 doc.getElementById('reviewStem0').value='Enunciado revisado sem perder a referência original da transcrição.';doc.getElementById('bankApprove').click();await new Promise(resolve=>setTimeout(resolve,0));
 const approval=calls.find(c=>c.action==='admin_approve');assert.equal(approval.body.questions[0].source_quote,proofQuestions[0].source_quote);assert.equal(approval.body.questions[0].source_time,'00:00');assert.equal(approval.body.draft_id,'draft-saved');
 assert.match(doc.getElementById('bankStatus').textContent,/curso LECOM.*07\/12\/2026 às 15:00.*reutilizada/s);assert.equal(doc.getElementById('bankGenerateApproved').textContent,'Gerar avaliação desta turma');assert.equal(calls.filter(c=>c.action==='admin_create_present_batch').length,0);dom.window.close();
});
test('saved draft resumes its own course and slot with all source proofs without invoking AI again',async()=>{
 const{dom,w}=setup(),calls=plaudMock(w),readCalls=[],originalFetch=w.fetch;
 const draft={id:'draft-saved',course_id:'a',slot_id:'slot-a',title:'Sondagem já preparada',concept:'Conceitos salvos',source_ref:'Plaud origem salva',questions:proofQuestions,status:'draft',created_at:'2026-12-07T19:00:00Z',recording:{id:'recording-saved'}};
 w.fetch=async(url,opt)=>{const u=new URL(url),action=u.searchParams.get('api');if(action==='admin_drafts'){readCalls.push({action,slot:u.searchParams.get('slot_id')});return{ok:true,json:async()=>({drafts:[{...draft,questions:undefined,question_count:10}]})}}if(action==='admin_draft'){readCalls.push({action,id:u.searchParams.get('draft_id')});return{ok:true,json:async()=>({draft})}}return originalFetch(url,opt)};
 await w.openPlaudSondagem('slot-a');const doc=w.document;assert.ok(doc.querySelector('[data-resume-draft="draft-saved"]'));assert.equal(readCalls[0].slot,'slot-a');
 await w.resumeSavedPlaudDraft('draft-saved',doc.querySelector('[data-resume-draft]'));
 assert.equal(doc.getElementById('bankCourse').value,'a');assert.equal(doc.getElementById('bankSlot').value,'slot-a');assert.equal(doc.querySelectorAll('#bankReview article').length,10);assert.equal(doc.querySelector('.review-source-quote').textContent,proofQuestions[0].source_quote);assert.equal(calls.filter(c=>c.action==='admin_generate').length,0);
 doc.getElementById('bankApprove').click();await new Promise(resolve=>setTimeout(resolve,0));const approval=calls.find(c=>c.action==='admin_approve');assert.equal(approval.body.draft_id,'draft-saved');assert.equal(approval.body.reviewed,true);assert.equal(approval.body.questions[4].source_time,proofQuestions[4].source_time);assert.equal(calls.filter(c=>c.action==='admin_create_sondagem_bank').length,0);dom.window.close();
});
test('saved draft list refilters when the selected training slot changes',async()=>{
 const{dom,w}=setup(),calls=plaudMock(w),originalFetch=w.fetch,requests=[];
 const second={id:'slot-b',course_id:'a',course_name:'LECOM',slot_date:'2026-12-08',slot_time:'16:30'};
 const drafts=[{id:'draft-a',course_id:'a',slot_id:'slot-a',title:'Primeiro dia',question_count:10,status:'draft'},{id:'draft-b',course_id:'a',slot_id:'slot-b',title:'Segundo dia',question_count:10,status:'draft'}];
 w.fetch=async(url,opt)=>{const u=new URL(url),action=u.searchParams.get('api');if(action==='admin_sondagem_banks')return{ok:true,json:async()=>({...plaudBankData,slots:[...plaudBankData.slots,second]})};if(action==='admin_drafts'){requests.push(u.searchParams.get('slot_id'));return{ok:true,json:async()=>({drafts})}}return originalFetch(url,opt)};
 await w.openPlaudSondagem('slot-a');const doc=w.document;assert.match(doc.getElementById('plaudDrafts').textContent,/Primeiro dia/);assert.doesNotMatch(doc.getElementById('plaudDrafts').textContent,/Segundo dia/);
 doc.getElementById('plaudSlot').value='slot-b';doc.getElementById('plaudSlot').dispatchEvent(new w.Event('change'));await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(requests.at(-1),'slot-b');assert.match(doc.getElementById('plaudDrafts').textContent,/Segundo dia.*08\/12\/2026 às 16:30/s);assert.doesNotMatch(doc.getElementById('plaudDrafts').textContent,/Primeiro dia/);assert.equal(calls.filter(c=>c.action==='admin_generate').length,0);dom.window.close();
});
test('unavailable or mismatched saved draft is rejected without generating or approving anything',async()=>{
 const{dom,w}=setup(),calls=plaudMock(w),originalFetch=w.fetch;
 w.fetch=async(url,opt)=>{const action=new URL(url).searchParams.get('api');if(action==='admin_drafts')return{ok:true,json:async()=>({drafts:[]})};if(action==='admin_draft')return{ok:true,json:async()=>({draft:{id:'other-id',slot_id:'slot-b',course_id:'b',status:'draft',questions:proofQuestions}})};return originalFetch(url,opt)};
 await w.openPlaudSondagem('slot-a');await w.resumeSavedPlaudDraft('requested-id');assert.match(w.document.getElementById('plaudDraftStatus').textContent,/não está disponível/);assert.equal(w.document.getElementById('bankReview'),null);assert.equal(calls.filter(c=>['admin_generate','admin_approve'].includes(c.action)).length,0);dom.window.close();
});
