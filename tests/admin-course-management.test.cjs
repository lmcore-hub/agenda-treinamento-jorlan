const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const scheduler=path.resolve(__dirname,'../assets/js/admin-scheduler.js');
const messages=path.resolve(__dirname,'../assets/js/course-messages.js');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const counts=(overrides={})=>({slots:0,active_bookings:0,total_bookings:0,exam_batches:0,question_banks:0,drafts:0,...overrides});
async function boot({preview=null,previewFailure=null,previewGate=null,mutationFailure=null,mutationGate=null}={}){
  const dom=new JSDOM('<!doctype html><section id="panel-agenda"></section>',{url:'https://example.test/painel-administrador.html',runScripts:'outside-only'}),w=dom.window,doc=w.document;
  const courses=[{id:'source',name:'LECOM',slug:'lecom-duplicado',is_active:true},{id:'target',name:'LECOM',slug:'lecom-original',is_active:true},{id:'target2',name:'LECOM',slug:'lecom-outro',is_active:true},{id:'inactive',name:'Curso histórico',slug:'historico',is_active:false}];
  const clients=[{id:'jorlan',name:'Grupo Jorlan',courses:courses.map(c=>({...c}))}],calls=[];
  const source={...courses[0],counts:counts({slots:1,active_bookings:10,total_bookings:11}),slots_preview:[{id:'slot',date:'2026-12-07',time:'15:00',active_bookings:10}]};
  const defaultPreview={source,targets:[{...courses[1],counts:counts({slots:1,active_bookings:20}),slots_preview:[{id:'keep-slot',date:'2026-12-08',time:'15:00',active_bookings:20}],can_merge:true},{...courses[2],counts:counts(),can_merge:true}],can_delete:false,can_merge:true,delete_reason:'Este curso possui turmas ou histórico.'};
  w.HTMLElement.prototype.scrollIntoView=()=>{};w.alert=()=>{};w.localStorage.setItem('jorlan_admin_session_token','test-session');
  w.JORLAN_TRAINING_CONFIG={SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'test'};w.supabase={createClient:()=>({})};
  w.JorlanAdminSession={isLocked:()=>false,rpc:async(_,name,params)=>{
    calls.push({name,params});
    if(name==='training_admin_get_state')return{courses,slots:[]};
    if(name==='training_admin_get_client_catalog')return{clients};
    if(['training_admin_get_pending_slot_changes','training_admin_get_course_messages','training_admin_get_whatsapp_dispatches'].includes(name))return[];
    if(name==='training_admin_course_management_preview'){if(previewGate)await previewGate;if(previewFailure)throw new Error(previewFailure);return preview||defaultPreview}
    if(name==='training_admin_delete_empty_course'||name==='training_admin_merge_duplicate_course'){
      if(mutationGate)await mutationGate;if(mutationFailure)throw new Error(mutationFailure);
      if(name==='training_admin_delete_empty_course'){const index=courses.findIndex(c=>c.id===params.p_course_id);if(index>=0)courses.splice(index,1);return{success:true,deleted_course_id:params.p_course_id}}
      clients[0].courses.find(c=>c.id===params.p_source_course_id).merged_into_course_id=params.p_target_course_id;
      courses.find(c=>c.id===params.p_source_course_id).is_active=false;
      return{success:true,source_course_id:params.p_source_course_id,target_course_id:params.p_target_course_id,moved_slots:1,moved_bookings:11,archived:true};
    }
    throw new Error('Unexpected RPC '+name);
  }};
  w.eval(fs.readFileSync(messages,'utf8'));w.eval(fs.readFileSync(scheduler,'utf8'));
  for(let i=0;i<20&&!doc.getElementById('opNewCourse');i++)await tick();
  assert.ok(doc.getElementById('opNewCourse'));
  const open=async()=>{doc.querySelector('[data-manage-course="source"]').click();await tick();};
  return{dom,w,doc,calls,courses,clients,open};
}
const mutations=calls=>calls.filter(c=>['training_admin_delete_empty_course','training_admin_merge_duplicate_course'].includes(c.name));
test('opening management loads a read-only preview with source counts and distinct target dates',async()=>{
  const{dom,doc,calls,open}=await boot();try{
    await open();assert.equal(mutations(calls).length,0);
    assert.match(doc.getElementById('opCourseManagementBody').textContent,/10.*Inscrições no histórico.*11/s);
    assert.match(doc.getElementById('opCourseManagementBody').textContent,/07\/12\/2026 às 15:00/);
    assert.match(doc.getElementById('opCourseMergeTargets').textContent,/lecom-original.*20 inscrições ativas.*08\/12\/2026/s);
    assert.equal(doc.getElementById('opDeleteEmptyCourse').disabled,true);
    assert.equal(doc.getElementById('opMergeCourses').disabled,true);
    assert.equal(calls.find(c=>c.name==='training_admin_course_management_preview').params.p_course_id,'source');
  }finally{dom.window.close()}
});
test('used courses with protected history have no enabled delete or merge operation',async()=>{
  const preview={source:{id:'source',name:'LECOM',counts:counts({slots:1,active_bookings:10,exam_batches:2})},can_delete:false,can_merge:false,merge_reason:'Este curso possui provas ou sondagens vinculadas.',targets:[]};
  const{dom,doc,calls,open}=await boot({preview});try{
    await open();doc.getElementById('opDeleteEmptyCourse').onclick();doc.getElementById('opMergeCourses').onclick();await tick();
    assert.equal(mutations(calls).length,0);assert.match(doc.getElementById('opCourseManagementBody').textContent,/provas ou sondagens vinculadas/);
  }finally{dom.window.close()}
});
test('empty course deletion requires review and a separate final button',async()=>{
  const preview={source:{id:'source',name:'LECOM',slug:'lecom-duplicado',counts:counts()},can_delete:true,can_merge:false,targets:[]};
  const{dom,w,doc,calls,open}=await boot({preview});try{
    await open();assert.equal(mutations(calls).length,0);
    const check=doc.getElementById('opDeleteCourseReviewed');check.checked=true;check.dispatchEvent(new w.Event('change'));
    assert.equal(mutations(calls).length,0);assert.equal(doc.getElementById('opDeleteEmptyCourse').disabled,false);
    doc.getElementById('opDeleteEmptyCourse').click();await tick();
    assert.equal(mutations(calls).length,1);assert.equal(mutations(calls)[0].params.p_course_id,'source');
    assert.equal(doc.querySelector('[data-course-card="source"]'),null);assert.ok(doc.querySelector('[data-course-card="inactive"]'));
  }finally{dom.window.close()}
});
test('merge target change invalidates review and only the reviewed source/target IDs are submitted',async()=>{
  const{dom,w,doc,calls,open,courses}=await boot();try{
    await open();doc.getElementById('opMergeTarget0').click();assert.equal(doc.getElementById('opMergeCourses').disabled,true);
    const review=doc.getElementById('opMergeCourseReviewed');review.checked=true;review.dispatchEvent(new w.Event('change'));
    assert.equal(doc.getElementById('opMergeCourses').disabled,false);assert.equal(mutations(calls).length,0);
    doc.getElementById('opMergeTarget1').click();assert.equal(review.checked,false);assert.equal(doc.getElementById('opMergeCourses').disabled,true);
    doc.getElementById('opMergeTarget0').click();review.checked=true;review.dispatchEvent(new w.Event('change'));
    doc.getElementById('opMergeCourses').click();await tick();
    const call=mutations(calls)[0];assert.equal(call.name,'training_admin_merge_duplicate_course');assert.equal(call.params.p_source_course_id,'source');assert.equal(call.params.p_target_course_id,'target');
    assert.deepEqual(Object.keys(call.params).sort(),['p_session_token','p_source_course_id','p_target_course_id']);
    assert.equal(doc.querySelector('[data-course-card="source"]'),null);assert.ok(doc.querySelector('[data-course-card="target"]'));assert.ok(doc.querySelector('[data-course-card="inactive"]'));
    assert.equal(courses.find(c=>c.id==='source').name,'LECOM');assert.equal(courses.find(c=>c.id==='target').name,'LECOM');
  }finally{dom.window.close()}
});
test('disallowed target remains disabled and cannot be submitted even with direct events',async()=>{
  const preview={source:{id:'source',name:'LECOM',counts:counts({slots:1})},can_delete:false,can_merge:true,targets:[{id:'target',name:'LECOM',counts:counts({exam_batches:1}),can_merge:false,reason:'Destino possui provas vinculadas.'}]};
  const{dom,w,doc,calls,open}=await boot({preview});try{
    await open();const target=doc.getElementById('opMergeTarget0');assert.equal(target.disabled,true);target.onchange();
    const review=doc.getElementById('opMergeCourseReviewed');review.checked=true;review.dispatchEvent(new w.Event('change'));doc.getElementById('opMergeCourses').onclick();await tick();
    assert.equal(mutations(calls).length,0);assert.match(doc.getElementById('opCourseMergeTargets').textContent,/Destino possui provas/);
  }finally{dom.window.close()}
});
test('failed preview gives an error without mutation controls or HTML interpretation',async()=>{
  const attack='<img src=x onerror="window.injected=true">';const{dom,w,doc,calls,open}=await boot({previewFailure:attack});try{
    await open();assert.equal(doc.getElementById('opCourseManagementBody').textContent,attack);assert.equal(doc.querySelector('#opCourseManagementBody img'),null);assert.equal(w.injected,undefined);assert.equal(mutations(calls).length,0);assert.equal(doc.getElementById('opMergeCourses'),null);
  }finally{dom.window.close()}
});
test('failed merge retains review context for retry and does not hide source',async()=>{
  const{dom,w,doc,calls,open}=await boot({mutationFailure:'Falha simulada'});try{
    await open();doc.getElementById('opMergeTarget0').click();const review=doc.getElementById('opMergeCourseReviewed');review.checked=true;review.dispatchEvent(new w.Event('change'));doc.getElementById('opMergeCourses').click();await tick();
    assert.match(doc.getElementById('opCourseManagementFeedback').textContent,/Falha simulada/);assert.equal(doc.getElementById('opMergeCourses').disabled,false);assert.ok(doc.querySelector('[data-course-card="source"]'));assert.equal(mutations(calls).length,1);
  }finally{dom.window.close()}
});
test('pending mutation blocks duplicate clicks and closing until the server finishes',async()=>{
  let resolve;const mutationGate=new Promise(r=>resolve=r);const{dom,w,doc,calls,open}=await boot({mutationGate});try{
    await open();doc.getElementById('opMergeTarget0').click();const review=doc.getElementById('opMergeCourseReviewed');review.checked=true;review.dispatchEvent(new w.Event('change'));doc.getElementById('opMergeCourses').click();await tick();
    assert.equal(doc.getElementById('opCloseCourseManagement').disabled,true);doc.getElementById('opMergeCourses').onclick();assert.equal(mutations(calls).length,1);resolve();await tick();assert.equal(doc.getElementById('opCourseManagementModal'),null);
  }finally{dom.window.close()}
});
test('preview distinguishes custom messages and explains copying source text only into an empty target',async()=>{
  const preview={source:{id:'source',name:'LECOM',slug:'lecom-duplicado',has_custom_message:true,counts:counts({slots:1,active_bookings:36})},can_delete:false,can_merge:true,targets:[{id:'target',name:'LECOM',slug:'lecom-original',has_custom_message:false,message_action:'copy_source_to_empty_target',counts:counts({slots:1,active_bookings:68}),can_merge:true}]};
  const{dom,doc,calls,open}=await boot({preview});try{
    await open();assert.match(doc.getElementById('opCourseManagementBody').textContent,/WhatsApp personalizado: Sim/);
    assert.match(doc.getElementById('opCourseMergeTargets').textContent,/WhatsApp personalizado: Não.*68 inscrições ativas/s);
    doc.getElementById('opMergeTarget0').click();assert.match(doc.getElementById('opCourseMergeSummary').textContent,/mensagem personalizada.*será copiada.*ainda não tem texto/s);
    assert.equal(mutations(calls).length,0);
  }finally{dom.window.close()}
});
test('refresh redirects a stale merged-course filter to its surviving target',async()=>{
  const{dom,w,doc,courses,clients}=await boot();try{
    const filter=doc.getElementById('opCourseFilter');filter.value='source';filter.dispatchEvent(new w.Event('change'));
    assert.equal(doc.getElementById('opCourseFilter').value,'source');
    clients[0].courses.find(c=>c.id==='source').merged_into_course_id='target';courses.find(c=>c.id==='source').is_active=false;
    doc.getElementById('opRefresh').click();await tick();
    assert.equal(doc.getElementById('opCourseFilter').value,'target');assert.equal(doc.querySelector('[data-course-card="source"]'),null);
  }finally{dom.window.close()}
});
test('refresh preserves a valid filter and resets a deleted course filter to all',async()=>{
  const{dom,w,doc,courses,clients}=await boot();try{
    let filter=doc.getElementById('opCourseFilter');filter.value='target';filter.dispatchEvent(new w.Event('change'));
    doc.getElementById('opRefresh').click();await tick();assert.equal(doc.getElementById('opCourseFilter').value,'target');
    courses.splice(courses.findIndex(c=>c.id==='target'),1);clients[0].courses.splice(clients[0].courses.findIndex(c=>c.id==='target'),1);
    doc.getElementById('opRefresh').click();await tick();assert.equal(doc.getElementById('opCourseFilter').value,'all');
  }finally{dom.window.close()}
});
