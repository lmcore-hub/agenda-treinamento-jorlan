const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

async function workspace({query='',loadExams=false,initiallyLocked=false}={}){
  const errors=[],rpcCalls=[],fetchCalls=[];
  const virtualConsole=new VirtualConsole();
  virtualConsole.on('jsdomError',error=>errors.push(error.message));
  const dom=new JSDOM(read('painel-administrador.html'),{url:'https://training.test/painel-administrador.html'+query,runScripts:'outside-only',virtualConsole});
  const w=dom.window;
  let locked=initiallyLocked;
  w.localStorage.setItem('jorlan_admin_session_token','synthetic-workspace-session');
  w.JORLAN_TRAINING_CONFIG={SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'public-test-key'};
  w.alert=()=>{};
  w.HTMLElement.prototype.scrollIntoView=function(){};
  const sb={rpc:async(name,params)=>{
    rpcCalls.push({name,params});
    if(name==='training_admin_session_profile')return{data:{display_name:'Test admin',role:'Administrador'}};
    if(name==='training_admin_get_state')return{data:{slots:[],courses:[]}};
    if(name==='training_admin_list_users')return{data:[]};
    throw new Error('Unexpected workspace RPC: '+name);
  }};
  w.supabase={createClient:()=>sb};
  w.JorlanAdminSession={isLocked:()=>locked,rpc:async(client,name,params)=>{
    if(locked)throw new Error('Saída pendente.');
    const result=await client.rpc(name,params);if(result.error)throw result.error;return result.data;
  },logout:async()=>{locked=true;return true}};
  w.fetch=async(url,options={})=>{
    const parsed=new URL(String(url)),api=parsed.searchParams.get('api');
    fetchCalls.push({url:String(url),api,options});
    let data;
    if(api==='admin_batches'||api==='admin_exam_slots')data=[];
    else if(api==='admin_sondagem_banks')data={courses:[],slots:[],banks:[]};
    else throw new Error('Unexpected exam API: '+api);
    return{ok:true,status:200,json:async()=>data};
  };
  // Match the host script order: navigation binds first, the exam module loads later.
  w.eval(read('assets/js/painel-unificado.js'));
  if(loadExams)w.eval(read('assets/js/training-exams.js'));
  await tick();await tick();await tick();
  return{dom,w,doc:w.document,errors,rpcCalls,fetchCalls,setLocked:value=>{locked=value}};
}
function selected(env,name){
  const tabs=[...env.doc.querySelectorAll('[role="tab"][data-tab]')];
  assert.equal(tabs.length,3);
  for(const tab of tabs){
    const active=tab.dataset.tab===name,panel=env.doc.getElementById(tab.getAttribute('aria-controls'));
    assert.equal(tab.getAttribute('aria-selected'),String(active),tab.dataset.tab+' aria-selected');
    assert.equal(tab.tabIndex,active?0:-1,tab.dataset.tab+' tabIndex');
    assert.equal(tab.classList.contains('active'),active,tab.dataset.tab+' active class');
    assert.ok(panel,tab.dataset.tab+' panel exists');
    assert.equal(panel.getAttribute('role'),'tabpanel');
    assert.equal(panel.getAttribute('aria-labelledby'),tab.id);
    assert.equal(panel.hidden,!active,tab.dataset.tab+' hidden');
    assert.equal(panel.classList.contains('active'),active,tab.dataset.tab+' panel active class');
  }
}

test('admin workspace has one page header and one exam mount without an iframe',async()=>{
  const env=await workspace();try{
    assert.ok(env.doc.body.classList.contains('admin-workspace'));
    assert.equal(env.doc.querySelectorAll('header.topbar').length,1);
    assert.equal(env.doc.querySelectorAll('main').length,1);
    assert.equal(env.doc.querySelectorAll('iframe').length,0);
    assert.equal(env.doc.querySelectorAll('#app').length,1);
    assert.equal(env.doc.getElementById('app').closest('[role="tabpanel"]').id,'panel-provas');
    assert.equal(env.doc.querySelectorAll('[role="tablist"]').length,1);
    selected(env,'agenda');assert.equal(env.errors.length,0);
  }finally{env.dom.window.close()}
});
test('tab clicks synchronize selection, hidden panels and URL while preserving other URL state',async()=>{
  const env=await workspace({query:'?origin=work#section'});try{
    for(const name of['usuarios','provas','agenda']){
      env.doc.querySelector('[data-tab="'+name+'"]').click();selected(env,name);
      assert.equal(new URL(env.w.location.href).searchParams.get('tab'),name);
      assert.equal(new URL(env.w.location.href).searchParams.get('origin'),'work');
      assert.equal(env.w.location.hash,'#section');
    }
    assert.equal(env.errors.length,0);
  }finally{env.dom.window.close()}
});
test('keyboard arrows wrap through tabs, Home and End move focus and select the matching panel',async()=>{
  const env=await workspace();try{
    env.doc.getElementById('tab-agenda').focus();
    for(const [key,name]of[['ArrowRight','provas'],['ArrowRight','usuarios'],['ArrowRight','agenda'],['ArrowLeft','usuarios'],['Home','agenda'],['End','usuarios']]){
      const event=new env.w.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true});
      env.doc.activeElement.dispatchEvent(event);
      assert.equal(event.defaultPrevented,true,key+' consumed');
      assert.equal(env.doc.activeElement.dataset.tab,name,key+' focus');
      selected(env,name);
    }
  }finally{env.dom.window.close()}
});
test('explicit tab URLs and browser popstate select the matching panel',async()=>{
  const env=await workspace({query:'?tab=provas'});try{
    selected(env,'provas');
    env.w.history.pushState({},'','?tab=usuarios');env.w.dispatchEvent(new env.w.PopStateEvent('popstate'));selected(env,'usuarios');
    env.w.history.pushState({},'','?tab=invalid');env.w.dispatchEvent(new env.w.PopStateEvent('popstate'));selected(env,'agenda');
  }finally{env.dom.window.close()}
});
test('agenda makes no exam requests; first exam visit loads once and returning preserves its mount',async()=>{
  const env=await workspace({loadExams:true});try{
    selected(env,'agenda');assert.equal(env.fetchCalls.length,0);
    assert.equal(typeof env.w.TrainingExams?.start,'function');
    env.doc.getElementById('tab-provas').click();await tick();await tick();await tick();
    selected(env,'provas');assert.ok(env.fetchCalls.length>0,'exam API loaded on first visit');
    const initialCalls=env.fetchCalls.length,content=env.doc.getElementById('app').innerHTML;
    assert.match(env.doc.getElementById('app').textContent,/Turmas|sondagens|Provas/i);
    env.doc.getElementById('tab-agenda').click();env.doc.getElementById('tab-provas').click();
    await tick();await tick();
    assert.equal(env.fetchCalls.length,initialCalls,'exam requests do not repeat on tab return');
    assert.equal(env.doc.getElementById('app').innerHTML,content,'exam screen is retained');
    await env.w.TrainingExams.start();await env.w.TrainingExams.start();
    assert.equal(env.fetchCalls.length,initialCalls,'explicit repeated start is idempotent');
    assert.equal(env.errors.length,0);
  }finally{env.dom.window.close()}
});
test('deep-linked exam tab initializes after the later-loaded exam module exactly once',async()=>{
  const env=await workspace({query:'?tab=provas',loadExams:true});try{
    selected(env,'provas');assert.ok(env.fetchCalls.length>0);
    assert.equal(env.fetchCalls.filter(call=>call.api==='admin_batches').length,1);
    assert.equal(env.fetchCalls.filter(call=>call.api==='admin_exam_slots').length,1);
    env.doc.getElementById('tab-usuarios').click();env.doc.getElementById('tab-provas').click();await tick();await tick();
    assert.equal(env.fetchCalls.filter(call=>call.api==='admin_batches').length,1);
    assert.equal(env.errors.length,0);
  }finally{env.dom.window.close()}
});
test('a blocked session does not start exams or request exam APIs',async()=>{
  const env=await workspace({query:'?tab=provas',loadExams:true,initiallyLocked:true});try{
    assert.equal(env.fetchCalls.length,0);assert.equal(env.rpcCalls.length,0);
    if(env.w.TrainingExams?.start)await env.w.TrainingExams.start();
    env.w.dispatchEvent(new env.w.CustomEvent('training-panel-selected',{detail:{panel:'provas'}}));
    await tick();await tick();
    assert.equal(env.fetchCalls.length,0);assert.equal(env.errors.length,0);
  }finally{env.dom.window.close()}
});
test('a session blocked after agenda bootstrap cannot start exams on a later tab visit',async()=>{
  const env=await workspace({loadExams:true});try{
    assert.equal(env.fetchCalls.length,0);env.setLocked(true);
    env.doc.getElementById('tab-provas').click();await tick();await tick();
    if(env.w.TrainingExams?.start)await env.w.TrainingExams.start();
    assert.equal(env.fetchCalls.length,0);assert.equal(env.errors.length,0);
  }finally{env.dom.window.close()}
});
