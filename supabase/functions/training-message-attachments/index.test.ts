import{inspectFile,readBounded,handler}from './index.ts';
function assert(value:unknown,message='Assertion failed'){if(!value)throw new Error(message)}
function reject(fn:()=>unknown){let failed=false;try{fn()}catch{failed=true}assert(failed)}
Deno.test('file formats and display names cannot become executable paths',()=>{
 const enc=new TextEncoder();assert(inspectFile('../apresentacao.pdf',enc.encode('%PDF-1.7\n')).filename==='.._apresentacao.pdf');
 assert(inspectFile('nomes.csv',enc.encode('nome,curso\nPessoa,Curso')).mime==='text/csv');
 for(const name of['x.html','x.svg','x.exe'])reject(()=>inspectFile(name,enc.encode('hello')));
 reject(()=>inspectFile('x.pdf',enc.encode('<script>hi</script>')));reject(()=>inspectFile('x.txt',enc.encode('<html>hello</html>')));reject(()=>inspectFile('x.csv',new Uint8Array([65,0,66])));
 reject(()=>inspectFile('x.txt',new Uint8Array()));reject(()=>inspectFile('x.txt',new Uint8Array(10485761)));
});
Deno.test('bounded reader rejects oversized body before parsing',async()=>{
 let failed=false;try{await readBounded(new Request('https://test.invalid',{method:'POST',headers:{'content-length':'20000000'},body:'small'}))}catch{failed=true}assert(failed);
});
Deno.test('missing session and foreign origin never reach database or storage',async()=>{
 const original=globalThis.fetch;let calls=0;globalThis.fetch=()=>{calls++;throw new Error('must not fetch')};Deno.env.set('SUPABASE_URL','https://test.invalid');Deno.env.set('SUPABASE_SERVICE_ROLE_KEY','test-only');
 try{const a=await handler(new Request('https://test.invalid',{method:'POST'}));assert(a.status===401);const b=await handler(new Request('https://test.invalid',{method:'POST',headers:{origin:'https://evil.invalid'}}));assert(b.status===403);assert(calls===0)}finally{globalThis.fetch=original}
});
Deno.test('authenticated upload saves metadata only after storage and recovers a lost committed response',async()=>{
 const original=globalThis.fetch,paths:string[]=[],id='11111111-1111-4111-8111-111111111111',slot='22222222-2222-4222-8222-222222222222';let saved:any=null,loseResponse=false;
 Deno.env.set('SUPABASE_URL','https://test.invalid');Deno.env.set('SUPABASE_SERVICE_ROLE_KEY','test-only');
 globalThis.fetch=async(input:any,init?:RequestInit)=>{
  const url=String(input);paths.push(url);const reply=(data:unknown)=>Promise.resolve(new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}}));
  if(url.includes('training_admin_sessions?'))return reply([{user_id:'admin',training_admin_users:{is_active:true}}]);
  if(url.endsWith('/rpc/training_whatsapp_campaign_json'))return reply({id,slot_id:slot,attachment:saved});
  if(url.endsWith('/rpc/training_admin_list_whatsapp_campaigns'))return reply([{id,slot_id:slot}]);
  if(url.includes('training_whatsapp_dispatches?'))return reply([]);
  if(url.includes('/storage/v1/object/training-message-attachments/')){assert(init?.method==='POST');return reply({Key:'stored'})}
  if(url.endsWith('/rpc/training_store_campaign_attachment')){const args=JSON.parse(String(init?.body));saved={campaign_id:id,storage_path:args.p_storage_path,filename:args.p_filename,public_url:'https://test.invalid/file'};if(loseResponse)throw new Error('lost response');return reply(saved)}
  throw new Error('Unexpected '+url);
 };
 const upload=()=>{const body=new FormData();body.set('campaign_id',id);body.set('file',new File(['%PDF-1.7\n'],'documento.pdf',{type:'application/pdf'}));return handler(new Request('https://test.invalid',{method:'POST',headers:{'x-admin-token':'test-session-123456789'},body}))};
 try{let response=await upload();assert(response.status===200);assert((await response.json()).attachment.filename==='documento.pdf');assert(paths.findIndex(p=>p.includes('/storage/'))<paths.findIndex(p=>p.includes('store_campaign_attachment')));saved=null;loseResponse=true;response=await upload();assert(response.status===200);assert((await response.json()).success);assert(!paths.some(p=>p.endsWith('/storage/v1/object/training-message-attachments')))}finally{globalThis.fetch=original}
});
