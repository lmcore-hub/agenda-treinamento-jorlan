// Local behavioral tests: fetch is fully mocked; no production reads or writes.
const assert=(condition:unknown,message="Assertion failed")=>{if(!condition)throw new Error(message)};
const equal=(a:unknown,b:unknown)=>assert(JSON.stringify(a)===JSON.stringify(b),`${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const originalServe=Deno.serve;
(Deno as any).serve=()=>({});
Deno.env.set("SUPABASE_URL","https://example.invalid");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY","local-test-key");
const load=async(path:string)=>{
  const source=await Deno.readTextFile(new URL(path,import.meta.url));
  return await import("data:application/typescript,"+encodeURIComponent(source+"\nexport {pickQuestions,pickBankQuestions,bankForSlot,bindBatchBank,createBatchFromSlot,createSondagemBank,api,sondagemBanks};"));
};
const patched=await load("./index.ts");
const legacySource=await Deno.readTextFile(new URL("./legacy-v24.ts",import.meta.url));
const legacy=await import("data:application/typescript,"+encodeURIComponent(legacySource+"\nexport {pickQuestions};"));
(Deno as any).serve=originalServe;

const originalFetch=globalThis.fetch;
type Call={table:string,query:URLSearchParams,method:string,body:any};
function mock(handler:(call:Call)=>unknown){
  const calls:Call[]=[];
  globalThis.fetch=(async(input:any,init:any={})=>{
    const url=new URL(String(input));
    const call={table:url.pathname.replace("/rest/v1/",""),query:url.searchParams,method:init.method||"GET",body:init.body?JSON.parse(init.body):null};
    calls.push(call);
    return new Response(JSON.stringify(handler(call)),{headers:{"Content-Type":"application/json"}});
  }) as typeof fetch;
  return calls;
}
const legacyPool=Array.from({length:32},(_,i)=>({id:i+1,difficulty:i<16?"medio":i<24?"medio_dificil":"muito_dificil"}));
const hardPool=Array.from({length:10},(_,i)=>({id:100+i,difficulty:"muito_dificil"}));
const courseId="new-course";
const bank={id:"new-bank",course_id:courseId,version:1,slot_id:"slot",is_legacy:false,question_ids:hardPool.map(q=>q.id)};
const slot={id:"slot",course_id:courseId,slot_date:"2026-12-07",slot_time:"15:00"};

Deno.test("Legacy selection is identical to v24 for all 99 variants",()=>{
  for(let variant=1;variant<=99;variant++)equal(patched.pickBankQuestions({is_legacy:true},legacyPool,variant),legacy.pickQuestions(legacyPool,variant));
});
Deno.test("New sondagem assigns exactly its own ten distinct questions",()=>{
  for(let variant=1;variant<=99;variant++){
    const chosen=patched.pickBankQuestions(bank,hardPool,variant);
    equal(chosen.length,10);equal(new Set(chosen.map((q:any)=>q.id)).size,10);
    equal(chosen.map((q:any)=>q.id).sort(),hardPool.map(q=>q.id).sort());
  }
});
Deno.test("Unconfigured course fails before any mutation",async()=>{
  const calls=mock(c=>{
    if(c.table==="training_slots")return[slot];
    if(c.table==="training_courses")return[{id:courseId,name:"LECOM",exam_duration_minutes:5}];
    if(c.table==="training_bookings")return[{id:"booking",name:"Luís Carlos",email:"example@example.invalid"}];
    if(["training_exam_batches","training_sondagem_banks"].includes(c.table))return[];
    throw new Error("Unexpected: "+c.table);
  });
  try{await patched.createBatchFromSlot(new Request("https://example.invalid"),{slot_id:slot.id},{user_id:"admin"});throw new Error("Expected failure")}catch(e){assert(String(e).includes("10 questões difíceis"))}
  assert(calls.every(c=>c.method==="GET"));
});
Deno.test("Existing batch stays pinned to original bank after a new version",async()=>{
  const calls=mock(c=>{
    if(c.table==="training_exam_batches")return[{id:"old-batch"}];
    if(c.table==="training_exam_batch_banks")return[{bank_id:"old-bank"}];
    if(c.table==="training_sondagem_banks"){equal(c.query.get("id"),"eq.old-bank");return[{...bank,id:"old-bank",version:1}]}
    if(c.table==="training_exam_questions")return hardPool;
    throw new Error("Unexpected: "+c.table);
  });
  const result=await patched.bankForSlot(slot,"existing title");equal(result.bank.id,"old-bank");assert(calls.every(c=>c.method==="GET"));
});
Deno.test("New batch binds its bank and preserves participant name",async()=>{
  let storedStudent:any=null;let assignments:any[]=[];let binding:any=null;
  const calls=mock(c=>{
    if(c.table==="training_slots")return[slot];
    if(c.table==="training_courses")return[{id:courseId,name:"LECOM",exam_duration_minutes:5}];
    if(c.table==="training_bookings")return[{id:"booking",name:"Luís Carlos",email:"example@example.invalid"}];
    if(c.table==="training_exam_batches")return c.method==="POST"?[{id:"batch",...c.body}]:[];
    if(c.table==="training_sondagem_banks")return[bank];
    if(c.table==="training_exam_questions")return hardPool;
    if(c.table==="training_exam_batch_banks"){if(c.method==="POST"){binding=c.body;return null}return[binding]}
    if(c.table==="training_exam_students"){if(c.method==="POST"){storedStudent={id:"student",...c.body};return[storedStudent]}return storedStudent?[storedStudent]:[]}
    if(c.table==="training_exam_student_questions"){assignments=c.body;return null}
    throw new Error("Unexpected: "+c.table);
  });
  const r=await patched.createBatchFromSlot(new Request("https://example.invalid"),{slot_id:slot.id},{user_id:"admin"});
  equal(r.status,200);equal(storedStudent.name,"Luís Carlos");equal(binding,{batch_id:"batch",bank_id:"new-bank"});
  equal(assignments.length,10);assert(assignments.every(q=>q.question_id>=100));
  assert(!calls.some(c=>["PATCH","DELETE"].includes(c.method)));
  assert(!calls.some(c=>c.table==="training_admin_users"));
});
Deno.test("Bank mismatch refuses rebind rather than replacing the snapshot",async()=>{
  const calls=mock(c=>c.method==="POST"?null:[{bank_id:"old-bank"}]);
  try{await patched.bindBatchBank("batch","new-bank");throw new Error("Expected failure")}catch(e){assert(String(e).includes("outra versão"))}
  assert(!calls.some(c=>["PATCH","DELETE"].includes(c.method)));
});
Deno.test("Import/list endpoints require the existing admin session",async()=>{
  const calls=mock(()=>{throw new Error("No DB request expected")});
  for(const action of["admin_sondagem_banks","admin_create_sondagem_bank"]){
    const u=new URL("https://example.invalid?api="+action);
    try{await patched.api(new Request(u,{method:action.includes("create")?"POST":"GET"}),u);throw new Error("Expected unauthorized")}catch(e){assert(String(e).includes("Sessão administrativa"))}
  }
  equal(calls.length,0);
});
Deno.test("Import only calls the atomic RPC and attributes trusted admin",async()=>{
  const calls=mock(c=>{equal(c.table,"rpc/training_create_sondagem_bank");return bank});
  const questions=hardPool.map(q=>({...q,stem:"Local test, not published"}));
  await patched.createSondagemBank({course_id:courseId,slot_id:"slot",title:"Title",concept:"Concept",source_ref:"Plaud reference",questions,created_by:"forged"},{user_id:"trusted-admin"});
  equal(calls.length,1);equal(calls[0].body.p_created_by,"trusted-admin");equal(calls[0].body.p_questions,questions);
});
Deno.test("Course selector preserves duplicate names with distinct IDs",async()=>{
  const courses=[{id:"first",name:"LECOM"},{id:"second",name:"LECOM"}];
  mock(c=>c.table==="training_courses"?courses:c.table==="training_slots"?[slot]:[bank]);
  const data=await patched.sondagemBanks();equal(data.courses,courses);equal(data.banks[0].question_count,10);
});
Deno.test("Batch listing explicitly distinguishes legacy and new sondagem metadata",async()=>{
  mock(c=>{
    if(c.table==="training_admin_sessions")return[{user_id:"admin",training_admin_users:{id:"admin",is_active:true}}];
    if(c.table==="training_exam_batches")return[{id:"old",title:"Unchanged old title"},{id:"new",title:"Sondagem LECOM"}];
    if(c.table==="training_exam_batch_banks")return[{batch_id:"old",bank_id:"legacy"},{batch_id:"new",bank_id:"fresh"}];
    if(c.table==="training_sondagem_banks")return[{id:"legacy",version:1,is_legacy:true},{id:"fresh",version:2,is_legacy:false}];
    throw new Error("Unexpected "+c.table);
  });
  const url=new URL("https://example.invalid?api=admin_batches");
  const response=await patched.api(new Request(url,{headers:{"x-admin-token":"test"}}),url);
  const data=await response.json();equal(data[0].title,"Unchanged old title");equal(data[0].is_legacy,true);equal(data[0].is_sondagem,false);
  equal(data[1].is_sondagem,true);equal(data[1].sondagem_version,2);
});
Deno.test("Cleanup",()=>{globalThis.fetch=originalFetch});
