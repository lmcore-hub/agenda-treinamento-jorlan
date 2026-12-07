const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const source=path.resolve(__dirname,'../assets/js');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function boot({allInactive=false,noClients=false,saveFailure=null,saveGate=null}={}){
  const dom=new JSDOM('<!doctype html><section id="panel-agenda"></section>',{url:'https://example.test/painel-administrador.html',runScripts:'outside-only'}),w=dom.window,doc=w.document;
  const courses=noClients?[]:[{id:'course-a',name:'Nome original A',slug:'curso-a',description:'Descrição original',default_duration_minutes:120,exam_duration_minutes:15,is_active:true},{id:'course-old',name:'Nome original antigo',slug:'curso-antigo',description:'Histórico original',default_duration_minutes:120,exam_duration_minutes:15,is_active:true}];
  const clients=noClients?[]:[{id:'jorlan',name:'Grupo Jorlan',slug:'grupo-jorlan',logo_path:'assets/clientes/grupo-jorlan.png',is_active:!allInactive,courses:[{...courses[0]}]},{id:'empty',name:'Novo Cliente',slug:'novo-cliente',logo_path:null,is_active:!allInactive,courses:[]},{id:'inactive',name:'Cliente antigo',slug:'cliente-antigo',logo_path:null,is_active:false,courses:[{...courses[1]}]}];
  const calls=[],alerts=[];w.alert=message=>alerts.push(message);w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.localStorage.setItem('jorlan_admin_session_token','test-session');w.JORLAN_TRAINING_CONFIG={SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'test'};w.supabase={createClient:()=>({})};
  w.JorlanAdminSession={isLocked:()=>false,rpc:async(_,name,params)=>{
    calls.push({name,params});
    if(name==='training_admin_get_state')return{courses,slots:[]};
    if(name==='training_admin_get_client_catalog')return{clients};
    if(['training_admin_get_pending_slot_changes','training_admin_get_course_messages','training_admin_get_whatsapp_dispatches'].includes(name))return[];
    if(name==='training_admin_save_client'){
      if(saveGate)await saveGate;if(saveFailure)throw new Error(saveFailure);
      const client=params.p_client_id?clients.find(c=>c.id===params.p_client_id):{id:'created-client',slug:'cliente-criado',logo_path:null,courses:[]};
      client.name=params.p_name;client.is_active=params.p_is_active;if(!params.p_client_id)clients.push(client);return{success:true,client};
    }
    if(name==='training_admin_save_course_for_client'){
      if(saveGate)await saveGate;if(saveFailure)throw new Error(saveFailure);
      let course=params.p_course_id?courses.find(c=>c.id===params.p_course_id):{id:'created-course',slug:'curso-criado'};
      Object.assign(course,{name:params.p_name,description:params.p_description,default_duration_minutes:params.p_default_duration_minutes,exam_duration_minutes:params.p_exam_duration_minutes,is_active:params.p_is_active});
      if(!params.p_course_id)courses.push(course);
      clients.forEach(client=>{client.courses=client.courses.filter(c=>c.id!==course.id)});clients.find(c=>c.id===params.p_client_id).courses.push({...course});
      return{success:true,course:{...course,client_id:params.p_client_id}};
    }
    throw new Error('Unexpected RPC '+name);
  }};
  w.eval(fs.readFileSync(path.join(source,'course-messages.js'),'utf8'));w.eval(fs.readFileSync(path.join(source,'admin-scheduler.js'),'utf8'));
  for(let i=0;i<20&&!doc.getElementById('opNewClient');i++)await tick();assert.ok(doc.getElementById('opNewClient'));
  const submit=async id=>{doc.getElementById(id).dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick()};
  return{dom,w,doc,calls,alerts,clients,courses,submit};
}
const saves=calls=>calls.filter(c=>c.name.startsWith('training_admin_save_'));
test('empty and inactive clients remain editable; clients without logo use initials',async()=>{
  const{dom,doc}=await boot();try{
    assert.ok(doc.querySelector('[data-client-id="empty"] [data-edit-client="empty"]'));
    assert.equal(doc.querySelector('[data-client-id="empty"] .op-client-initials').textContent,'NC');
    assert.match(doc.querySelector('[data-client-id="empty"]').textContent,/0 cursos/);
    assert.equal(doc.querySelector('[data-new-course-client="inactive"]').disabled,true);
    assert.equal(doc.querySelector('[data-client-id="jorlan"] img').getAttribute('src'),'assets/clientes/grupo-jorlan.png');
  }finally{dom.window.close()}
});
test('new client saves only explicit fields and is visible after refreshing the catalog',async()=>{
  const{dom,doc,calls,submit}=await boot();try{
    doc.getElementById('opNewClient').click();doc.getElementById('opClientName').value='  Cliente adicionado  ';
    assert.equal(saves(calls).length,0);await submit('opClientForm');
    const call=saves(calls)[0];assert.equal(call.name,'training_admin_save_client');assert.equal(call.params.p_client_id,null);assert.equal(call.params.p_name,'Cliente adicionado');assert.equal(call.params.p_is_active,true);
    assert.deepEqual(Object.keys(call.params).sort(),['p_client_id','p_is_active','p_name','p_session_token']);
    assert.ok(doc.querySelector('[data-client-id="created-client"]'));assert.ok(calls.filter(c=>c.name==='training_admin_get_client_catalog').length>=2);
  }finally{dom.window.close()}
});
test('editing a client retains its ID, logo and course identities',async()=>{
  const{dom,doc,calls,clients,courses,submit}=await boot();try{
    doc.querySelector('[data-edit-client="jorlan"]').click();assert.equal(doc.getElementById('opClientName').value,'Grupo Jorlan');
    doc.getElementById('opClientName').value='Grupo Jorlan atualizado';doc.getElementById('opClientActive').value='false';await submit('opClientForm');
    assert.equal(saves(calls)[0].params.p_client_id,'jorlan');assert.equal(clients[0].logo_path,'assets/clientes/grupo-jorlan.png');assert.equal(courses[0].name,'Nome original A');assert.equal(clients[0].courses[0].id,'course-a');
    assert.equal(doc.querySelector('[data-new-course-client="jorlan"]').disabled,true);
  }finally{dom.window.close()}
});
test('invalid client name and save failure preserve the entered form without false success',async()=>{
  const invalid=await boot();try{
    invalid.doc.getElementById('opNewClient').click();invalid.doc.getElementById('opClientName').value=' ';await invalid.submit('opClientForm');
    assert.equal(saves(invalid.calls).length,0);assert.match(invalid.alerts[0],/nome do cliente/);
  }finally{invalid.dom.window.close()}
  const failed=await boot({saveFailure:'Falha simulada'});try{
    failed.doc.getElementById('opNewClient').click();failed.doc.getElementById('opClientName').value='Cliente digitado';await failed.submit('opClientForm');
    assert.equal(failed.doc.getElementById('opClientName').value,'Cliente digitado');assert.ok(failed.doc.getElementById('opClientModal').classList.contains('show'));assert.equal(failed.doc.querySelector('#opClientForm button[type="submit"]').disabled,false);assert.match(failed.alerts[0],/Falha simulada/);
  }finally{failed.dom.window.close()}
});
test('client save locks the modal while pending and prevents duplicate submits',async()=>{
  let resolve;const saveGate=new Promise(r=>resolve=r);const{dom,w,doc,calls}=await boot({saveGate});try{
    doc.getElementById('opNewClient').click();doc.getElementById('opClientName').value='Cliente';
    const form=doc.getElementById('opClientForm');form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
    assert.ok([...doc.querySelectorAll('#opClientModal button,#opClientModal input,#opClientModal select')].every(control=>control.disabled));
    form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));assert.equal(saves(calls).length,1);resolve();await tick();
  }finally{dom.window.close()}
});
test('new course requires a selected active client and a client-context button preselects that client',async()=>{
  const{dom,doc,calls,alerts,submit}=await boot();try{
    doc.getElementById('opNewCourse').click();assert.equal(doc.getElementById('opCourseClient').value,'');doc.getElementById('opCourseName').value='Curso novo';await submit('opCourseForm');assert.equal(saves(calls).length,0);assert.match(alerts[0],/Selecione o cliente/);
    doc.querySelector('[data-new-course-client="empty"]').click();assert.equal(doc.getElementById('opCourseClient').value,'empty');
    doc.getElementById('opCourseName').value='Curso novo';await submit('opCourseForm');
    const call=saves(calls)[0];assert.equal(call.name,'training_admin_save_course_for_client');assert.equal(call.params.p_client_id,'empty');assert.equal(call.params.p_course_id,null);assert.ok(doc.querySelector('[data-client-id="empty"] [data-course-card="created-course"]'));
  }finally{dom.window.close()}
});
test('editing an existing inactive-client course preserves that client without silent transfer',async()=>{
  const{dom,doc,calls,submit}=await boot();try{
    doc.querySelector('[data-edit-course="course-old"]').click();assert.equal(doc.getElementById('opCourseClient').value,'inactive');assert.equal(doc.querySelector('#opCourseClient option[value="inactive"]').disabled,false);
    assert.match(doc.getElementById('opCourseClientHint').textContent,/inativo.*vínculo atual/s);await submit('opCourseForm');
    assert.equal(saves(calls)[0].params.p_client_id,'inactive');assert.equal(saves(calls)[0].params.p_course_id,'course-old');assert.equal(saves(calls)[0].params.p_name,'Nome original antigo');
  }finally{dom.window.close()}
});
test('new course cannot use an inactive client even if the selector is changed programmatically',async()=>{
  const{dom,doc,calls,alerts,submit}=await boot();try{
    doc.querySelector('[data-new-course-client="empty"]').click();assert.equal(doc.querySelector('#opCourseClient option[value="inactive"]').disabled,true);
    doc.getElementById('opCourseClient').value='inactive';doc.getElementById('opCourseName').value='Curso';await submit('opCourseForm');assert.equal(saves(calls).length,0);assert.match(alerts[0],/cliente ativo/);
  }finally{dom.window.close()}
});
test('no active clients blocks creation but leaves existing course edits available',async()=>{
  const{dom,doc,calls,submit}=await boot({allInactive:true});try{
    assert.equal(doc.getElementById('opNewCourse').disabled,true);doc.querySelector('[data-edit-course="course-a"]').click();assert.equal(doc.getElementById('opCourseClient').value,'jorlan');await submit('opCourseForm');assert.equal(saves(calls)[0].params.p_client_id,'jorlan');
  }finally{dom.window.close()}
});
test('explicit course transfer shows the destination and preserves the original selection if rejected',async()=>{
  const{dom,w,doc,calls,alerts,submit}=await boot({saveFailure:'Não é possível mover um curso com unificações vinculadas.'});try{
    doc.querySelector('[data-edit-course="course-a"]').click();assert.equal(doc.getElementById('opCourseClient').value,'jorlan');
    doc.getElementById('opCourseClient').value='empty';doc.getElementById('opCourseClient').dispatchEvent(new w.Event('change'));assert.match(doc.getElementById('opCourseClientHint').textContent,/passará ao cliente selecionado/);await submit('opCourseForm');
    assert.equal(saves(calls)[0].params.p_client_id,'empty');assert.equal(doc.getElementById('opCourseClient').value,'empty');assert.ok(doc.querySelector('[data-client-id="jorlan"] [data-course-card="course-a"]'));assert.match(alerts[0],/unificações/);
  }finally{dom.window.close()}
});
test('first client can be created from an empty catalog and becomes the sole course default',async()=>{
  const{dom,doc,submit}=await boot({noClients:true});try{
    assert.equal(doc.getElementById('opNewCourse').disabled,true);doc.getElementById('opNewClient').click();doc.getElementById('opClientName').value='Primeiro Cliente';await submit('opClientForm');doc.getElementById('opNewCourse').click();assert.equal(doc.getElementById('opCourseClient').value,'created-client');
  }finally{dom.window.close()}
});
