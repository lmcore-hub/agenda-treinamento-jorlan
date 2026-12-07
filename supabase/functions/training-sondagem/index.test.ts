const assert=(value:unknown,message="Assertion failed")=>{if(!value)throw new Error(message)};
const eq=(a:unknown,b:unknown)=>assert(JSON.stringify(a)===JSON.stringify(b),`${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const reject=async(fn:()=>unknown,pattern:string)=>{try{await fn();throw new Error("Expected rejection")}catch(e){assert(String(e).includes(pattern),String(e))}};
Deno.env.set("SUPABASE_URL","https://local-test.invalid");Deno.env.set("SUPABASE_SERVICE_ROLE_KEY","dummy-service-key");
Deno.env.set("PLAUD_TOKEN_ENCRYPTION_KEY",btoa("0123456789abcdef0123456789abcdef"));Deno.env.set("OPENAI_API_KEY","dummy-openai-key");
const serve=Deno.serve;(Deno as any).serve=()=>({});
const source=await Deno.readTextFile(new URL("./index.ts",import.meta.url));
const api=await import("data:application/typescript,"+encodeURIComponent(source+"\nexport {handler,seal,unseal,hash,connect,safeEndpoint,parseMcp,mcpReply,recording,localStart,readTranscript,listRecordings,validateDraft,generateQuestions,generate,approve,callback,getSetting,settingCache,configure,openAIError,restoreDraftProvenance,listOwnDrafts,ownDraft};"));
(Deno as any).serve=serve;
const fetchOriginal=globalThis.fetch;
type Call={url:URL,body:any,method:string,headers:Headers};
function mock(fn:(c:Call)=>unknown){const calls:Call[]=[];globalThis.fetch=(async(input:any,init:any={})=>{const c={url:new URL(String(input)),body:init.body instanceof URLSearchParams?Object.fromEntries(init.body):init.body?JSON.parse(init.body):null,method:init.method||"GET",headers:new Headers(init.headers)};calls.push(c);const data=await fn(c);return data instanceof Response?data:new Response(JSON.stringify(data),{headers:{"Content-Type":"application/json"}})}) as typeof fetch;return calls}
const transcript="[00:10] Primeiro, a conferência documental deve ocorrer antes da aprovação. O responsável precisa registrar a justificativa da decisão e revisar todas as inconsistências encontradas antes de seguir para a próxima etapa. Essa verificação é essencial para preservar a rastreabilidade de cada processo apresentado no treinamento.";
const quote="a conferência documental deve ocorrer antes da aprovação";
const questions=Array.from({length:10},(_,i)=>({topic:"Conferência",stem:`Caso prático ${i+1}: qual decisão preserva a rastreabilidade do processo?`,option_a:"Conferir antes de aprovar",option_b:"Aprovar sem conferir",option_c:"Apagar a justificativa",option_d:"Ignorar as inconsistências",correct_option:"A",explanation:"A conferência anterior à aprovação foi ensinada no áudio.",difficulty:"muito_dificil",source_quote:quote,source_time:"00:10"}));
const draft={title:"Sondagem do treinamento",concept:"Conferência e rastreabilidade",questions};
const slot={id:"slot",course_id:"course",course_name:"Treinamento",slot_date:"2026-12-07",slot_time:"15:00",scheduled_start_at:"2026-12-07T18:00:00.000Z",actual_start_at:"2026-12-07T18:20:00.000Z"};
const tool=(name:string,props:string[])=>({name,inputSchema:{type:"object",properties:Object.fromEntries(props.map(p=>[p,{type:"string"}]))}});
const tools=[tool("get_file",["file_id"]),tool("get_transcript",["file_id","block","limit","cursor"]),tool("get_current_user",[]),tool("list_files",["page","page_size","date_from","date_to"])];
function mcpResponse(c:Call){const b=c.body;if(b.method==="notifications/initialized")return new Response(null,{status:202});let result:any={};if(b.method==="initialize")result={protocolVersion:"2025-03-26"};else if(b.method==="tools/list")result={tools};else if(b.method==="tools/call"){if(b.params.name==="get_file")result={content:[{type:"text",text:JSON.stringify({data:{id:"recording",name:"Treinamento de hoje",start_at:"2026-12-07T18:21:00Z",duration_ms:3600000}})}]};else if(b.params.name==="get_transcript")result={content:[{type:"text",text:JSON.stringify({segments:[{text:transcript}],complete:true})}]};else if(b.params.name==="get_current_user")result={structuredContent:{id:"plaud-owner",name:"Owner",email:"owner@example.invalid"}}}return{jsonrpc:"2.0",id:b.id,result}}
function openaiResponse(){return{id:"response-test",status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(draft)}]}]}}

Deno.test("Tokens are encrypted with randomized authenticated encryption",async()=>{const a=await api.seal("dummy-secret"),b=await api.seal("dummy-secret");assert(!a.includes("dummy-secret"));assert(a!==b);eq(await api.unseal(a),"dummy-secret");await reject(()=>api.unseal(a.slice(0,-2)+"AA"),"Reconecte")});
Deno.test("OAuth endpoint discovery never follows another origin",()=>{eq(api.safeEndpoint("https://mcp.plaud.ai/token"),"https://mcp.plaud.ai/token");for(const url of["http://mcp.plaud.ai/token","https://evil.invalid/token","http://127.0.0.1"]){try{api.safeEndpoint(url);throw new Error("Expected rejection")}catch(e){assert(String(e).includes("não reconhecido"))}}});
Deno.test("Old admin session is required and no token is exposed",async()=>{const calls=mock(()=>{throw new Error("No network expected")});const r=await api.handler(new Request("https://local-test.invalid?api=admin_status"));eq(r.status,401);eq(calls.length,0);assert(!(await r.text()).includes("dummy-service-key"))});
Deno.test("Connect creates its own PKCE OAuth state and fixed callback",async()=>{
  let saved:any;const calls=mock(c=>{
    if(c.url.pathname==="/.well-known/oauth-protected-resource/mcp")return{resource:"https://mcp.plaud.ai/mcp",authorization_servers:["https://mcp.plaud.ai/"]};
    if(c.url.pathname==="/.well-known/oauth-authorization-server")return{authorization_endpoint:"https://mcp.plaud.ai/authorize",token_endpoint:"https://mcp.plaud.ai/token",registration_endpoint:"https://mcp.plaud.ai/register",code_challenge_methods_supported:["S256"],scopes_supported:["recordings:read"]};
    if(c.url.pathname==="/register"){eq(c.body.token_endpoint_auth_method,"none");assert(c.body.redirect_uris[0].includes("training-sondagem?api=oauth_callback"));return{client_id:"registered-client"}}
    if(c.url.pathname.endsWith("training_sondagem_oauth_states")){saved=c.body;return null}throw new Error(c.url.pathname);
  });
  const result=await api.connect({user_id:"admin"});const u=new URL(result.authorization_url);
  eq(u.origin,"https://mcp.plaud.ai");eq(u.searchParams.get("code_challenge_method"),"S256");eq(u.searchParams.get("scope"),"recordings:read");eq(saved.state_hash,await api.hash(u.searchParams.get("state")));assert(saved.verifier_encrypted);assert(!JSON.stringify(saved).includes(u.searchParams.get("state")!));
  assert(calls.every(c=>!c.headers.has("x-admin-token")));
});
Deno.test("OAuth callback consumes one-time state before authorization",async()=>{const calls=mock(c=>{assert(c.method==="DELETE");return[]});const r=await api.handler(new Request("https://local-test.invalid?api=oauth_callback&state=unknown&code=dummy"));eq(r.status,302);eq(r.headers.get("location"),"https://lmcore-hub.github.io/agenda-treinamento-jorlan/prova.html?plaud_error=authorization_failed");eq(calls.length,1)});
Deno.test("MCP accepts JSON and paged SSE response envelopes",()=>{eq(api.parseMcp('{"jsonrpc":"2.0","id":4,"result":{"ok":true}}',4),{ok:true});eq(api.parseMcp('event: ping\ndata: {}\n\nevent: message\ndata: {"id":4,"result":{"ok":true}}\n\n',4),{ok:true})});
Deno.test("MCP resolves an SSE result without waiting for the server to close",async()=>{let cancelled=false;const stream=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('event: message\ndata: {"id":7,"result":{"complete":true}}\n\n'))},cancel(){cancelled=true}});eq(await api.mcpReply(new Response(stream,{headers:{"Content-Type":"text/event-stream"}}),7),{complete:true});eq(cancelled,true)});
Deno.test("Recording normalization supports epochs and explicit millisecond durations",()=>{eq(api.recording({data:{id:"r",name:"Name",start_at:1796667600000,duration_ms:60000,has_transcript:true}}),{id:"r",title:"Name",start_at:new Date(1796667600000).toISOString(),duration_seconds:60,transcript_available:true})});
Deno.test("Schedule preserves local date and actual delay matches independently",async()=>{eq(api.localStart("2026-12-07","15:00"),"2026-12-07T18:00:00.000Z");const client={tool:()=>tools[3],call:async()=>({files:[{id:"r",name:"Training",start_at:"2026-12-07T18:21:00Z"}],has_more:false})};const rows=await api.listRecordings(client,slot);eq(rows[0].suggested,true);assert(rows[0].match_reason.includes("1 min"));assert(rows[0].match_reason.includes("real informado"))});
Deno.test("Transcript pages are fully read and retain literal text",async()=>{let pages=0;const client={tools,tool:(names:string[])=>tools.find(t=>names.includes(t.name)),call:async(t:any,args:any)=>{if(t.name==="get_file")return{data:{id:"recording",name:"Training",start_at:"2026-12-07T18:21:00Z"}};pages++;return args.cursor?{segments:[{text:"Segundo trecho literal."}],complete:true}:{segments:[{text:"Primeiro trecho literal."}],next_cursor:"page2",complete:false}}};const r=await api.readTranscript(client,"recording");eq(pages,2);eq(r.text,"Primeiro trecho literal.\nSegundo trecho literal.")});
Deno.test("Incomplete transcript is rejected rather than silently truncated",async()=>{const client={tools,tool:(names:string[])=>tools.find(t=>names.includes(t.name)),call:async(t:any)=>t.name==="get_file"?{id:"recording"}:{text:"Incomplete text",complete:false}};await reject(()=>api.readTranscript(client,"recording"),"incompleta")});
Deno.test("Plaud 4 content inventory is read with its content id and version",async()=>{let args:any;const fresh=[tool("get_recording",["recording_id"]),tool("read_content",["recording_id","content_id","version","cursor","limit"])];const client={tools:fresh,tool:(names:string[])=>fresh.find(t=>names.includes(t.name)),call:async(t:any,a:any)=>{if(t.name==="get_recording")return{recording:{id:"r",title:"Training",contents:[{id:"transcript-id",kind:"transcript",version:3}]}};args=a;return{text:transcript,complete:true}}};const r=await api.readTranscript(client,"r");eq(args.content_id,"transcript-id");eq(args.version,3);eq(r.text,transcript)});
Deno.test("Draft validation rejects repeats and unsupported source quotes",async()=>{eq(api.validateDraft(draft,transcript).questions.length,10);await reject(()=>api.validateDraft(draft,transcript,[questions[0].stem]),"repetiu");await reject(()=>api.validateDraft({...draft,questions:questions.map((q,i)=>i?{...q}:{...q,source_quote:"An invented supporting sentence absent from this source"})},transcript),"apoio");await reject(()=>api.validateDraft({...draft,questions:questions.slice(0,9)},transcript),"10 questões")});
Deno.test("Responses request is strict structured draft only and never includes credentials",async()=>{const calls=mock(c=>{eq(c.url.toString(),"https://api.openai.com/v1/responses");eq(c.body.store,false);eq(c.body.text.format.strict,true);eq(c.body.text.format.schema.properties.questions.minItems,10);assert(!JSON.stringify(c.body).includes("dummy-openai-key"));assert(!c.body.tools);return openaiResponse()});const r=await api.generateQuestions(slot,{id:"r"},transcript,{questions:[],concepts:[]});eq(r.draft.questions.length,10);eq(calls.length,1)});
Deno.test("Full generation appends only a draft and confirmed source, never questions or old users",async()=>{
  const encrypted=await api.seal("dummy-plaud-access");const calls=mock(c=>{
    const p=c.url.pathname;
    if(c.url.hostname==="api.openai.com")return openaiResponse();if(c.url.hostname==="mcp.plaud.ai")return mcpResponse(c);
    if(p.endsWith("training_slots"))return[{id:slot.id,course_id:slot.course_id,slot_date:slot.slot_date,slot_time:slot.slot_time}];
    if(p.endsWith("training_courses"))return[{id:slot.course_id,name:slot.course_name}];
    if(p.endsWith("training_slot_sources"))return c.method==="GET"?[{slot_id:slot.id,actual_started_at:slot.actual_start_at}]:null;
    if(p.endsWith("training_sondagem_connections"))return[{access_token_encrypted:encrypted,expires_at:new Date(Date.now()+3600000).toISOString()}];
    if(p.endsWith("training_sondagem_banks"))return[];
    if(p.endsWith("training_sondagem_drafts"))return c.method==="GET"?[]:[{id:"draft-created"}];
    throw new Error(p);
  });
  const result=await api.generate({user_id:"admin"},{slot_id:slot.id,recording_id:"recording",confirm_source:true});eq(result.status,"draft");eq(result.draft_id,"draft-created");
  const writes=calls.filter(c=>c.url.hostname==="local-test.invalid"&&c.method!=="GET");eq(writes.map(c=>c.url.pathname.split("/").pop()),["training_sondagem_drafts","training_slot_sources"]);
  assert(!writes.some(c=>c.body.actual_started_at));assert(!calls.some(c=>c.url.pathname.includes("training_exam_questions")));
});
Deno.test("Missing source confirmation and review are rejected before any operation",async()=>{const calls=mock(()=>{throw new Error("No network")});await reject(()=>api.generate({user_id:"admin"},{slot_id:"slot",recording_id:"r"}),"Confirme");await reject(()=>api.approve({user_id:"admin"},{draft_id:"draft"}),"Revise");eq(calls.length,0)});
Deno.test("Approval uses owner-bound draft and one atomic RPC",async()=>{const calls=mock(c=>{if(c.url.pathname.endsWith("training_sondagem_drafts")){eq(c.url.searchParams.get("admin_user_id"),"eq.admin");return[{id:"draft",course_id:"course",slot_id:"slot",title:draft.title,concept:draft.concept,questions,transcript,status:"draft"}]}if(c.url.pathname.endsWith("training_sondagem_banks"))return[];if(c.url.pathname.endsWith("rpc/training_approve_sondagem_draft"))return{status:"approved",draft_id:"draft",bank:{id:"bank"}};throw new Error(c.url.pathname)});const r=await api.approve({user_id:"admin"},{draft_id:"draft",reviewed:true});eq(r.status,"approved");const writes=calls.filter(c=>c.method!=="GET");eq(writes.length,1);assert(writes[0].url.pathname.endsWith("rpc/training_approve_sondagem_draft"));eq(writes[0].body.p_admin_user_id,"admin")});
const configKey="sk-"+"local-test-key-only-".repeat(3),configPlaud=btoa("0123456789abcdef0123456789abcdef");
const configRequest=(body:any)=>new Request("https://local-test.invalid?api=admin_configure",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
async function withoutEnv(fn:()=>Promise<void>){const a=Deno.env.get("OPENAI_API_KEY"),p=Deno.env.get("PLAUD_TOKEN_ENCRYPTION_KEY");Deno.env.delete("OPENAI_API_KEY");Deno.env.delete("PLAUD_TOKEN_ENCRYPTION_KEY");api.settingCache.clear();try{await fn()}finally{if(a)Deno.env.set("OPENAI_API_KEY",a);if(p)Deno.env.set("PLAUD_TOKEN_ENCRYPTION_KEY",p);api.settingCache.clear()}}
Deno.test("Environment settings take precedence over Vault",async()=>{const calls=mock(()=>{throw new Error("No Vault request expected")});eq(await api.getSetting("OPENAI_API_KEY"),"dummy-openai-key");eq(calls.length,0)});
Deno.test("Vault fallback is fixed-name and cached only on the server",async()=>{await withoutEnv(async()=>{const calls=mock(c=>{assert(c.url.pathname.endsWith("rpc/training_get_sondagem_settings"));eq(c.body,{});return{OPENAI_API_KEY:configKey,PLAUD_TOKEN_ENCRYPTION_KEY:configPlaud}});eq(await api.getSetting("OPENAI_API_KEY"),configKey);eq(await api.getSetting("PLAUD_TOKEN_ENCRYPTION_KEY"),configPlaud);eq(calls.length,1);eq(await api.unseal(await api.seal("value")),"value");eq(calls.length,1)})});
Deno.test("Configuration requires actual is_super_admin flag before reading the payload",async()=>{const calls=mock(()=>{throw new Error("No DB access expected")});await reject(()=>api.configure({is_super_admin:false,is_super:true},configRequest({OPENAI_API_KEY:configKey,PLAUD_TOKEN_ENCRYPTION_KEY:configPlaud})),"superadministrador");eq(calls.length,0)});
Deno.test("First configuration passes secrets only into atomic server RPC and returns booleans",async()=>{await withoutEnv(async()=>{const calls=mock(c=>{if(c.url.pathname.endsWith("rpc/training_get_sondagem_settings"))return{OPENAI_API_KEY:null,PLAUD_TOKEN_ENCRYPTION_KEY:null};if(c.url.pathname.endsWith("rpc/training_configure_sondagem_settings")){eq(c.body.p_openai_key,configKey);eq(c.body.p_plaud_key,configPlaud);eq(c.body.p_session_token,"trusted-session");return{configured:true}}throw new Error(c.url.pathname)});const r=await api.configure({is_super_admin:true,session_token:"trusted-session"},configRequest({OPENAI_API_KEY:configKey,PLAUD_TOKEN_ENCRYPTION_KEY:configPlaud}));eq(r,{configured:true});assert(!JSON.stringify(r).includes(configKey));eq(calls.filter(c=>c.url.pathname.endsWith("rpc/training_configure_sondagem_settings")).length,1);eq(api.settingCache.size,0)})});
Deno.test("Configuration never overwrites an existing environment key",async()=>{const calls=mock(()=>{throw new Error("No Vault access expected")});await reject(()=>api.configure({is_super_admin:true},configRequest({OPENAI_API_KEY:configKey,PLAUD_TOKEN_ENCRYPTION_KEY:configPlaud})),"já foi configurada");eq(calls.length,0)});
Deno.test("Partial Vault configuration is protected against replacement",async()=>{await withoutEnv(async()=>{const calls=mock(()=>({OPENAI_API_KEY:null,PLAUD_TOKEN_ENCRYPTION_KEY:configPlaud}));await reject(()=>api.configure({is_super_admin:true},configRequest({OPENAI_API_KEY:configKey,PLAUD_TOKEN_ENCRYPTION_KEY:configPlaud})),"já foi configurada");eq(calls.length,1)})});
Deno.test("Configuration rejects invalid keys and oversized body without sending credentials",async()=>{const calls=mock(()=>{throw new Error("No network expected")});await reject(()=>api.configure({is_super_admin:true},configRequest({OPENAI_API_KEY:"invalid",PLAUD_TOKEN_ENCRYPTION_KEY:configPlaud})),"chave da API inválido");await reject(()=>api.configure({is_super_admin:true},configRequest({OPENAI_API_KEY:configKey,PLAUD_TOKEN_ENCRYPTION_KEY:"short"})),"32 bytes");await reject(()=>api.configure({is_super_admin:true},configRequest({padding:"x".repeat(9000)})),"tamanho permitido");eq(calls.length,0)});
Deno.test("Status exposes configuration flags and never plaintext settings",async()=>{mock(c=>{if(c.url.pathname.endsWith("training_admin_sessions"))return[{user_id:"admin",training_admin_users:{id:"admin",is_active:true,is_super_admin:false}}];if(c.url.pathname.endsWith("training_sondagem_connections"))return[];throw new Error(c.url.pathname)});const r=await api.handler(new Request("https://local-test.invalid?api=admin_status",{headers:{"x-admin-token":"test"}}));eq(r.status,200);const text=await r.text();assert(!text.includes("dummy-openai-key"));assert(!text.includes(configPlaud));eq(JSON.parse(text).ai_configured,true);eq(JSON.parse(text).configured,true)});
Deno.test("Cleanup",()=>{globalThis.fetch=fetchOriginal});
Deno.test('exhausted prepaid credits give billing action and never suggest waiting',()=>{
 const err=api.openAIError(new Response('{}',{status:429}),{error:{code:'credit_balance_exhausted',type:'insufficient_quota',message:'Raw private provider detail'}});
 eq(err.status,402);eq(err.details.code,'credit_balance_exhausted');eq(err.details.retryable,false);assert(err.message.includes('sem créditos'));assert(!err.message.includes('Aguarde'));eq(err.details.action_url,'https://platform.openai.com/settings/organization/billing/');assert(!err.message.includes('Raw private'));
});
Deno.test('specific spend and usage limits take precedence over insufficient quota',()=>{
 for(const code of['organization_spend_limit_exceeded','project_spend_limit_exceeded','api_key_spend_limit_exceeded','organization_usage_limit_exceeded']){
  const err=api.openAIError(new Response('{}',{status:429}),{error:{code,type:'insufficient_quota'}});eq(err.details.code,code);eq(err.details.retryable,false);assert(!err.message.includes('sem créditos'));assert(err.details.action_url.endsWith('/limits'));
 }
 const unknown=api.openAIError(new Response('{}',{status:429}),{error:{type:'insufficient_quota'}});eq(unknown.details.code,'insufficient_quota');eq(unknown.details.retryable,false);
});
Deno.test('temporary token limits and oversized single requests require distinct actions',()=>{
 const response=new Response('{}',{status:429,headers:{'retry-after':'12.5'}});
 const temporary=api.openAIError(response,{error:{code:'rate_limit_exceeded',message:'Tokens per min (TPM)'}});eq(temporary.details.code,'tokens_per_minute_exceeded');eq(temporary.details.retry_after_seconds,13);eq(temporary.details.retryable,true);
 const oversized=api.openAIError(response,{error:{code:'rate_limit_exceeded',message:'Request too large for tokens per min'}});eq(oversized.details.code,'request_too_large');eq(oversized.details.retryable,false);assert(!oversized.message.includes('Aguarde'));
 const unknown=api.openAIError(response,{error:{code:'unknown'}});eq(unknown.details.retryable,false);eq(unknown.details.code,'openai_limit_unidentified');
});
Deno.test('failed generation performs one API request without saving or automatic retries',async()=>{
 const calls=mock(()=>new Response(JSON.stringify({error:{code:'credit_balance_exhausted',type:'insufficient_quota'}}),{status:429}));
 let caught:any;try{await api.generateQuestions(slot,{id:'r'},transcript,{questions:[],concepts:[]})}catch(e){caught=e}
 eq(caught.details.code,'credit_balance_exhausted');eq(calls.length,1);eq(calls[0].url.hostname,'api.openai.com');
});
Deno.test('old review payload restores only source provenance and preserves all reviewed wording',()=>{
 const old=questions.map(({source_quote,source_time,...q})=>q);old[0].stem='Enunciado alterado e aprovado pelo responsável.';
 const restored=api.restoreDraftProvenance(old,questions);eq(restored[0].stem,old[0].stem);eq(restored[0].source_quote,questions[0].source_quote);eq(restored[0].source_time,questions[0].source_time);eq((old[0] as any).source_quote,undefined);api.validateDraft({...draft,questions:restored},transcript);
});
Deno.test('restoring provenance never relaxes source validation or question count',async()=>{
 const changed=questions.map(q=>({...q,source_quote:'Invented quote absent from the training transcript.'}));
 await reject(()=>api.validateDraft({...draft,questions:api.restoreDraftProvenance(changed,questions)},transcript),'apoio');
 await reject(()=>api.validateDraft({...draft,questions:api.restoreDraftProvenance(questions.slice(1),questions)},transcript),'10 questões');
});
Deno.test('saved draft list is owner and slot scoped and excludes transcript and questions',async()=>{
 const calls=mock(c=>{assert(c.url.searchParams.get('admin_user_id')==='eq.owner');eq(c.url.searchParams.get('slot_id'),'eq.slot');eq(c.url.searchParams.get('status'),'eq.draft');assert(!c.url.searchParams.get('select')?.includes('transcript'));assert(!c.url.searchParams.get('select')?.includes('questions'));return[{id:'draft',slot_id:'slot',course_id:'course',status:'draft'}]});
 const result=await api.listOwnDrafts({user_id:'owner'},'slot');eq(result.drafts[0].question_count,10);eq(calls.length,1);assert(!('transcript' in result.drafts[0]));
});
Deno.test('a saved draft can only be reopened by its owner without a new AI call',async()=>{
 const calls=mock(c=>{eq(c.url.searchParams.get('admin_user_id'),'eq.owner');eq(c.url.searchParams.get('id'),'eq.saved');return[{id:'saved',questions,slot_id:'slot',status:'draft'}]});
 const result=await api.ownDraft({user_id:'owner'},'saved');eq(result.draft.questions.length,10);eq(calls.length,1);assert(!calls.some(c=>c.url.hostname==='api.openai.com'));
 mock(()=>[]);await reject(()=>api.ownDraft({user_id:'another-owner'},'saved'),'não encontrado');
});
Deno.test('approval accepts the old UI payload with stored provenance and keeps reviewed edits',async()=>{
 const original={id:'d',admin_user_id:'owner',course_id:'course',slot_id:'slot',status:'draft',transcript,title:draft.title,concept:draft.concept,questions};
 const reviewed=questions.map(({source_quote,source_time,...q})=>q);reviewed[0].explanation='Justificativa revisada e aprovada pelo responsável.';
 const calls=mock(c=>{
  if(c.url.pathname.endsWith('/training_sondagem_drafts'))return[original];
  if(c.url.pathname.endsWith('/training_sondagem_banks'))return[];
  if(c.url.pathname.endsWith('/rpc/training_approve_sondagem_draft')){eq(c.body.p_questions[0].explanation,reviewed[0].explanation);eq(c.body.p_questions[0].source_quote,questions[0].source_quote);return{status:'approved',bank:{id:'bank',slot_id:'slot',course_id:'course'}}}
  throw Error(c.url.toString());
 });
 const result=await api.approve({user_id:'owner'},{draft_id:'d',reviewed:true,questions:reviewed});eq(result.status,'approved');eq(calls.filter(c=>c.url.pathname.includes('/rpc/')).length,1);assert(!calls.some(c=>c.url.hostname==='api.openai.com'));
});
