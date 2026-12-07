const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const source=path.resolve(__dirname,'../assets/js/admin-scheduler.js');
const messagesSource=path.resolve(__dirname,'../assets/js/course-messages.js');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function boot({catalog=null,customBookings=null,dispatches=null}={}){
  const dom=new JSDOM('<!doctype html><section id="panel-agenda"></section>',{url:'https://example.test/painel-administrador.html',runScripts:'outside-only'}),w=dom.window;
  const courses=[{id:'c1',name:'Curso igual',slug:'primeiro',is_active:true},{id:'c2',name:'Curso igual',slug:'segundo',is_active:false},{id:'c3',name:'Curso novo',slug:'terceiro',is_active:true}];
  const bookings=customBookings||Array.from({length:40},(_,i)=>({id:'b'+i,name:'Pessoa '+i,phone:'6199999'+String(i).padStart(4,'0'),email:'p'+i+'@example.invalid',attendance_status:'confirmed'}));
  const sent=dispatches||Array.from({length:30},(_,i)=>({slot_id:'s1',booking_id:'b'+i,message_kind:'orientation',sent_at:'2026-12-07T18:00:00Z'}));
  const slots=courses.map((c,i)=>({id:'s'+(i+1),course_id:c.id,course_name:c.name,slot_date:'2099-12-07',slot_time:'15:00',capacity:50,is_open:true,bookings}));
  const clients=catalog||{clients:[{id:'jorlan',name:'Grupo Jorlan',slug:'grupo-jorlan',logo_path:'assets/clientes/grupo-jorlan.png',courses:courses.slice(0,2)},{id:'outro',name:'Outro cliente',courses:courses.slice(2)}]};
  const calls=[],opened=[];w.alert=()=>{};w.open=(...args)=>{opened.push(args);return{}};
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.localStorage.setItem('jorlan_admin_session_token','test-session');
  w.JORLAN_TRAINING_CONFIG={SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'test'};w.supabase={createClient:()=>({})};
  w.JorlanAdminSession={isLocked:()=>false,rpc:async(_,name,params)=>{
    calls.push({name,params});
    if(name==='training_admin_get_state')return{courses,slots};
    if(name==='training_admin_get_pending_slot_changes'||name==='training_admin_get_course_messages')return[];
    if(name==='training_admin_get_whatsapp_dispatches')return sent;
    if(name==='training_admin_get_client_catalog')return clients;
    if(name==='training_admin_mark_whatsapp_sent')return{slot_id:params.p_slot_id,booking_id:params.p_booking_id,message_kind:params.p_message_kind,sent_at:'2026-12-07T19:00:00Z'};
    throw new Error('Unexpected RPC '+name);
  }};
  w.eval(fs.readFileSync(messagesSource,'utf8'));w.eval(fs.readFileSync(source,'utf8'));
  for(let i=0;i<20&&!w.document.getElementById('opNewCourse');i++)await tick();
  assert.ok(w.document.getElementById('opNewCourse'));
  return{dom,w,doc:w.document,calls,opened};
}
const checked=doc=>[...doc.querySelectorAll('.op-orient-check:checked')].map(x=>x.value);
const visibleRows=doc=>[...doc.querySelectorAll('#opOrientationList .op-select-row')].filter(x=>!x.hidden);
test('client groups retain same-name and inactive courses under their actual client IDs',async()=>{
  const{dom,doc,calls}=await boot();try{
    const group=doc.querySelector('[data-client-id="jorlan"]');
    assert.match(group.querySelector('summary').textContent,/Cliente.*Grupo Jorlan.*2 cursos/s);
    assert.deepEqual([...group.querySelectorAll('[data-course-card]')].map(e=>e.dataset.courseCard),['c1','c2']);
    assert.equal(group.querySelector('[data-course-card="c2"] h3').textContent,'Curso igual');
    assert.match(group.querySelector('[data-course-card="c2"]').textContent,/Inativo/);
    assert.equal(group.querySelector('img').getAttribute('src'),'assets/clientes/grupo-jorlan.png');
    assert.equal(doc.querySelector('[data-client-id="outro"] [data-course-card]').dataset.courseCard,'c3');
    assert.equal(calls.find(c=>c.name==='training_admin_get_client_catalog').params.p_session_token,'test-session');
  }finally{dom.window.close()}
});
test('client names and course metadata remain text; untrusted logo destinations are rejected',async()=>{
  const attack='<img src=x onerror="window.injected=true">';
  const{dom,doc,w}=await boot({catalog:{clients:[{id:'jorlan',name:attack,logo_path:'javascript:alert(1)',courses:[{id:'c1'},{id:'c2'},{id:'c3'}]}]}});try{
    const group=doc.querySelector('[data-client-id="jorlan"]');
    assert.ok(group.querySelector('summary').textContent.includes(attack));
    assert.equal(group.querySelector('summary img'),null);assert.equal(w.injected,undefined);
  }finally{dom.window.close()}
});
test('30 recorded sends and 10 late arrivals default to only the ten unsent with visible counts',async()=>{
  const{dom,doc}=await boot();try{
    doc.querySelector('[data-orientation-slot="s1"]').click();
    assert.equal(visibleRows(doc).length,10);assert.equal(checked(doc).length,10);
    assert.equal(doc.querySelector('[data-orientation-filter="unsent"]').textContent,'Não enviados (10)');
    assert.equal(doc.querySelector('[data-orientation-filter="sent"]').textContent,'Já enviados (30)');
    assert.equal(doc.querySelector('[data-orientation-filter="all"]').textContent,'Todos (40)');
    assert.ok(visibleRows(doc).every(row=>row.textContent.includes('Ainda não enviado')));
  }finally{dom.window.close()}
});
test('filter changes never queue hidden prior selections and explicitly permit a resend',async()=>{
  const{dom,doc}=await boot();try{
    doc.querySelector('[data-orientation-slot="s1"]').click();
    doc.querySelector('[data-orientation-filter="sent"]').click();
    assert.equal(visibleRows(doc).length,30);assert.deepEqual(checked(doc),[]);
    doc.getElementById('opSelectAllOrientation').click();assert.equal(checked(doc).length,30);
    doc.getElementById('opMeetLink').value='https://meet.google.com/example';
    doc.getElementById('opSendOrientation').click();
    assert.match(doc.querySelector('#opWhatsQueueModal .op-queue-counter').textContent,/1 de 30/);
    assert.equal(doc.querySelector('#opWhatsQueueModal .op-queue-item b').textContent,'Pessoa 0');
    doc.getElementById('opCloseQueue').click();doc.querySelector('[data-orientation-filter="unsent"]').click();
    assert.equal(checked(doc).length,10);assert.ok(checked(doc).every(id=>Number(id.slice(1))>=30));
  }finally{dom.window.close()}
});
test('confirmed defaults are preserved while pending and absent recipients can be explicitly included',async()=>{
  const customBookings=['confirmed','present','pending','absent'].map((status,i)=>({id:'b'+i,name:'Pessoa '+i,phone:'6199999000'+i,attendance_status:status}));
  const{dom,doc}=await boot({customBookings,dispatches:[]});try{
    doc.querySelector('[data-orientation-slot="s1"]').click();assert.deepEqual(checked(doc),['b0','b1']);
    doc.getElementById('opSelectAllOrientation').click();assert.equal(checked(doc).length,4);
    doc.getElementById('opClearOrientation').click();assert.equal(checked(doc).length,0);
  }finally{dom.window.close()}
});
test('marking a queue item updates counts and retains the current filter',async()=>{
  const{dom,doc}=await boot();try{
    doc.querySelector('[data-orientation-slot="s1"]').click();doc.getElementById('opMeetLink').value='https://meet.google.com/example';
    doc.getElementById('opSendOrientation').click();doc.getElementById('opOpenCurrentWhats').click();
    doc.getElementById('opMarkCurrentSent').click();await tick();
    assert.equal(doc.querySelector('[data-orientation-filter="unsent"]').textContent,'Não enviados (9)');
    assert.equal(doc.querySelector('[data-orientation-filter="sent"]').textContent,'Já enviados (31)');
    assert.equal(visibleRows(doc).length,9);assert.equal(checked(doc).length,9);
    assert.match(doc.querySelector('#opWhatsQueueModal .op-queue-counter').textContent,/2 de 10/);
  }finally{dom.window.close()}
});
