const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const catalog={clients:[{id:'jorlan',slug:'grupo-jorlan',name:'Grupo Jorlan',logo_path:'assets/clientes/grupo-jorlan.png',courses:[{id:'course-a',slug:'primeiro',name:'LECOM',description:'Fluxo de pesquisas',is_active:true},{id:'course-b',slug:'segundo',name:'LECOM',description:'Outro cadastro preservado',is_active:true}]},{id:'other-client',slug:'other',name:'Outro cliente',logo_path:'javascript:alert(1)',courses:[{id:'course-c',name:'Outro curso',is_active:true}]}]};
const slots=[{id:'slot-a',course_id:'course-a',course_name:'LECOM',slot_date:'2099-12-07',slot_time:'15:00',remaining:8,occupied:2,capacity:10,blocked:false},{id:'slot-b',course_id:'course-b',course_name:'LECOM',slot_date:'2099-12-08',slot_time:'15:00',remaining:4,occupied:6,capacity:10,blocked:false},{id:'slot-c',course_id:'course-c',course_name:'Outro curso',slot_date:'2099-12-09',slot_time:'10:00',remaining:5,capacity:5,blocked:false}];
async function boot(page,query='',handler){
 const dom=new JSDOM(read(page),{url:'https://training.test/'+page+query,runScripts:'outside-only'}),w=dom.window,calls=[];
 w.JORLAN_TRAINING_CONFIG={SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'public-test-key'};
 w.supabase={createClient:()=>({rpc:async(name,params)=>{calls.push({name,params});if(handler)return handler(name,params);if(name==='training_get_client_catalog')return{data:catalog};if(name==='training_get_open_slots')return{data:slots};throw new Error(name);}})};
 w.eval(read('assets/js/multicursos-public.js'));
 await new Promise(resolve=>setTimeout(resolve,90));
 return{dom,w,doc:w.document,calls};
}
test('homepage describes the platform and presents Jorlan as a client, preserving admin login IDs',async()=>{
 const e=await boot('index.html');try{
  assert.match(e.doc.querySelector('h1').textContent,/Do agendamento ao resultado/);
  assert.equal(e.doc.querySelector('.platform-brand').textContent,'Gestão deTreinamentos');
  const card=e.doc.querySelector('[data-client-card="jorlan"]');assert.equal(card.querySelector('.catalog-label').textContent,'Cliente');assert.equal(card.querySelector('h2').textContent,'Grupo Jorlan');
  assert.equal(new URL(card.querySelector('a').href).searchParams.get('client'),'grupo-jorlan');
  for(const id of['admin-login-form','admin-username','admin-password','admin-login-feedback'])assert.ok(e.doc.getElementById(id));
  assert.equal(e.doc.querySelector('[data-client-card="other-client"] img'),null);
 }finally{e.dom.window.close()}
});
test('agenda navigates client to distinct same-name courses to only the selected slots',async()=>{
 const e=await boot('agendamento.html');try{
  assert.equal(e.doc.querySelectorAll('[data-client-card]').length,2);assert.equal(e.doc.querySelector('[data-slot-card]'),null);
  e.doc.querySelector('[data-select-client="jorlan"]').click();
  assert.equal(e.doc.querySelectorAll('[data-course-card]').length,2);assert.equal(e.doc.querySelector('[data-course-card="course-c"]'),null);
  e.doc.querySelector('[data-select-course="course-b"]').click();
  assert.ok(e.doc.querySelector('[data-slot-card="slot-b"]'));assert.equal(e.doc.querySelector('[data-slot-card="slot-a"]'),null);
  const link=e.doc.querySelector('.calendar-card-main'),url=new URL(link.href);
  assert.equal(url.pathname,'/inscricao.html');assert.equal(url.searchParams.get('slot'),'slot-b');assert.equal(url.searchParams.get('course'),'course-b');assert.equal(url.searchParams.get('client'),'grupo-jorlan');
  assert.equal(url.searchParams.get('date'),'2099-12-08');assert.equal(url.searchParams.get('time'),'15:00');
 }finally{e.dom.window.close()}
});
test('existing course deep links select the owning client without renaming either course',async()=>{
 const e=await boot('agendamento.html','?course=course-a');try{
  assert.ok(e.doc.querySelector('[data-slot-card="slot-a"]'));assert.equal(e.doc.querySelector('[data-slot-card="slot-b"]'),null);
  assert.match(e.doc.querySelector('.catalog-selection-head').textContent,/Grupo Jorlan/);
 }finally{e.dom.window.close()}
});
test('a course from another client is never displayed under the selected client',async()=>{
 const e=await boot('agendamento.html','?client=grupo-jorlan&course=course-c');try{
  assert.equal(e.doc.querySelector('[data-slot-card="slot-c"]'),null);
  assert.equal(e.doc.querySelector('[data-course-card="course-c"]'),null);
  assert.match(e.doc.getElementById('publicSlots').textContent,/curso selecionado não está disponível neste cliente/);
 }finally{e.dom.window.close()}
});
test('client and course names are rendered as text',async()=>{
 const malicious=structuredClone(catalog);malicious.clients[0].name='<img src=x onerror="window.injected=true">';malicious.clients[0].courses[0].name='<svg onload="window.injected=true">';
 const e=await boot('agendamento.html','?client=grupo-jorlan',async(name)=>({data:name==='training_get_client_catalog'?malicious:slots}));try{
  assert.equal(e.doc.querySelector('[data-course-card="course-a"] h2').textContent,'<svg onload="window.injected=true">');
  assert.equal(e.doc.querySelector('[data-course-card="course-a"] svg'),null);assert.equal(e.w.injected,undefined);
 }finally{e.dom.window.close()}
});
for(const transport of['rpc','result'])test('duplicate '+transport+' is a clean warning and preserves participant form',async()=>{
 const e=await boot('inscricao.html','?slot=slot-b&course=course-b&date=2099-12-08&time=15%3A00',async(name)=>{
  if(name==='training_get_open_slots')return{data:slots};
  if(name==='training_create_booking_by_slot')return transport==='rpc'?{error:{message:'Usuário já agendado para este curso.'}}:{data:{success:false,message:'Usuário já agendado para este curso.'}};
  throw new Error(name);
 });try{
  const form=e.doc.getElementById('bookingForm');form.querySelector('[name="name"]').value='Nome preservado';form.querySelector('[name="phone"]').value='61999990000';
  form.dispatchEvent(new e.w.Event('submit',{bubbles:true,cancelable:true}));await new Promise(resolve=>setImmediate(resolve));
  assert.equal(e.doc.getElementById('bookingAlert').textContent,'Usuário já agendado para este curso.');
  assert.match(e.doc.getElementById('bookingAlert').className,/warning/);assert.doesNotMatch(e.doc.getElementById('bookingAlert').textContent,/Erro ao salvar/);
  assert.equal(form.querySelector('[name="name"]').value,'Nome preservado');assert.equal(form.querySelector('button[type="submit"]').disabled,false);
  assert.equal(e.calls.find(c=>c.name==='training_create_booking_by_slot').params.p_slot_id,'slot-b');
 }finally{e.dom.window.close()}
});


test('archived duplicate course links resolve to the kept course and preserve slot links',async()=>{
 const grouped=structuredClone(catalog);grouped.clients[0].courses=grouped.clients[0].courses.filter(c=>c.id==='course-a');grouped.clients[0].courses[0].alias_course_ids=['archived-duplicate'];
 const e=await boot('agendamento.html','?course=archived-duplicate',async(name)=>({data:name==='training_get_client_catalog'?grouped:slots}));try{
  assert.ok(e.doc.querySelector('[data-slot-card="slot-a"]'));assert.equal(e.doc.querySelector('[data-slot-card="slot-c"]'),null);
  assert.match(e.doc.querySelector('.catalog-selection-head').textContent,/Grupo Jorlan/);
  assert.equal(new URL(e.doc.querySelector('.calendar-card-main').href).searchParams.get('slot'),'slot-a');
 }finally{e.dom.window.close()}
});
