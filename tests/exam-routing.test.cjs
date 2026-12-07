const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {JSDOM}=require('jsdom');

const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const exams=read('assets/js/training-exams.js');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('candidate token works without an admin session even while an unrelated admin logout is pending',async()=>{
  const dom=new JSDOM(read('prova.html'),{url:'https://training.test/prova.html?token=synthetic-candidate',runScripts:'outside-only'});
  const w=dom.window,calls=[];
  try{
    w.localStorage.setItem('jorlan_admin_logout_pending','true');
    w.fetch=async(url,options={})=>{
      calls.push({url:String(url),options});
      return{ok:true,json:async()=>({status:'submitted',name:'Participante de teste'})};
    };
    w.eval(read('assets/js/admin-session.js'));
    assert.equal(w.JorlanAdminSession,undefined,'candidate does not initialize administrative logout');
    w.eval(exams);await tick();
    await w.TrainingExams.start();
    assert.equal(calls.length,1,'candidate mounts only once');
    const request=new URL(calls[0].url);
    assert.equal(request.searchParams.get('api'),'candidate_info');
    assert.equal(request.searchParams.get('token'),'synthetic-candidate');
    assert.equal(calls[0].options.headers['x-admin-token'],undefined);
    assert.match(w.document.getElementById('app').textContent,/Prova concluída/);
    assert.equal(w.localStorage.getItem('jorlan_admin_logout_pending'),'true');
  }finally{w.close()}
});

test('standalone Plaud callback forwards its result to the unified exam tab and preserves the selected slot',()=>{
  for(const query of ['?plaud_connected=1','?plaud_error=authorization_failed']){
    let redirected='';const saved=new Map([['jorlan_plaud_slot_id','synthetic-slot']]);
    const context={
      URL,URLSearchParams,
      location:{pathname:'/prova.html',search:query,href:'https://training.test/prova.html'+query,replace:value=>{redirected=value}},
      document:{getElementById:()=>({}),body:{classList:{contains:()=>false}}},
      localStorage:{getItem:()=>null},
      sessionStorage:{getItem:key=>saved.get(key)||null,setItem:(key,value)=>saved.set(key,value)},
      window:{JorlanAdminSession:{isLocked:()=>false}},
      fetch:()=>{throw new Error('Redirect must not request an API')}
    };
    vm.runInNewContext(exams,context);
    const destination=new URL(redirected),source=new URLSearchParams(query);
    assert.equal(destination.origin,'https://training.test');
    assert.equal(destination.pathname,'/painel-administrador.html');
    assert.equal(destination.searchParams.get('tab'),'provas');
    for(const [key,value]of source)assert.equal(destination.searchParams.get(key),value);
    assert.equal(saved.get('jorlan_plaud_slot_id'),'synthetic-slot');
  }
});

test('a token parameter on the administrative panel never starts the candidate flow',async()=>{
  const dom=new JSDOM(read('painel-administrador.html'),{url:'https://training.test/painel-administrador.html?tab=provas&token=synthetic-candidate',runScripts:'outside-only'});
  const w=dom.window,calls=[];
  try{
    w.JorlanAdminSession={isLocked:()=>false};
    w.localStorage.setItem('jorlan_admin_session_token','synthetic-admin');
    w.fetch=async(url,options={})=>{
      const request=new URL(String(url)),api=request.searchParams.get('api');calls.push({request,options});
      assert.ok(['admin_batches','admin_exam_slots'].includes(api),'only administrative APIs are allowed');
      return{ok:true,json:async()=>[]};
    };
    w.eval(exams);await w.TrainingExams.start();await tick();
    assert.equal(calls.length,2);
    for(const {request,options}of calls){
      assert.equal(request.searchParams.has('token'),false);
      assert.equal(options.headers['x-admin-token'],'synthetic-admin');
    }
    assert.match(w.document.getElementById('app').textContent,/Turmas|sondagens|Provas/i);
  }finally{w.close()}
});
