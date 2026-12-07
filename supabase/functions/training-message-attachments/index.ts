// Training message attachments. Legacy admin-session authentication; no automatic sends.
const MAX_FILE=10*1024*1024, MAX_REQUEST=MAX_FILE+128*1024, BUCKET='training-message-attachments';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TYPES:Record<string,string>={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',txt:'text/plain',csv:'text/csv',zip:'application/zip'};
class UploadError extends Error{constructor(message:string,public status=400){super(message)}}
export function inspectFile(name:string,bytes:Uint8Array){
  if(!bytes.length||bytes.length>MAX_FILE)throw new UploadError('Selecione um arquivo de até 10 MB.',413);
  const ext=String(name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]||'',mime=TYPES[ext];
  if(!mime)throw new UploadError('Use PDF, PNG, JPG, WebP, DOCX, XLSX, PPTX, TXT, CSV ou ZIP.',415);
  const starts=(seq:number[])=>seq.every((v,i)=>bytes[i]===v),ascii=(s:string,start=0)=>Array.from(s).every((c,i)=>bytes[start+i]===c.charCodeAt(0));
  let valid=true;
  if(ext==='pdf')valid=ascii('%PDF-');
  if(ext==='png')valid=starts([137,80,78,71,13,10,26,10]);
  if(ext==='jpg'||ext==='jpeg')valid=starts([255,216,255]);
  if(ext==='webp')valid=ascii('RIFF')&&ascii('WEBP',8);
  if(['zip','docx','xlsx','pptx'].includes(ext))valid=starts([80,75,3,4])||starts([80,75,5,6]);
  if(ext==='txt'||ext==='csv'){
    try{const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);valid=!text.includes('\u0000')&&!/^\s*<(?:!doctype\s+html|html|svg|script)\b/i.test(text)}catch{valid=false}
  }
  if(!valid)throw new UploadError('O conteúdo do arquivo não corresponde ao formato selecionado.',415);
  const clean=String(name).normalize('NFC').replace(/[\x00-\x1f\x7f/\\]/g,'_');
  const filename=clean.length<=180?clean:clean.slice(0,170)+'.'+ext;
  return{ext,mime,filename};
}
export async function readBounded(req:Request){
  if(Number(req.headers.get('content-length')||0)>MAX_REQUEST)throw new UploadError('O arquivo deve ter até 10 MB.',413);
  const reader=req.body?.getReader();if(!reader)throw new UploadError('Selecione o arquivo.');
  const chunks:Uint8Array[]=[];let total=0;
  try{while(true){const item=await reader.read();if(item.done)break;total+=item.value.length;if(total>MAX_REQUEST)throw new UploadError('O arquivo deve ter até 10 MB.',413);chunks.push(item.value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  const data=new Uint8Array(total);let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length}return data;
}
export async function handler(req:Request){
  const origin=req.headers.get('origin')||'',allowed=origin==='https://lmcore-hub.github.io'||/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const cors:Record<string,string>={'access-control-allow-headers':'x-admin-token,content-type,apikey,authorization','access-control-allow-methods':'POST,OPTIONS','vary':'Origin'};
  if(allowed)cors['access-control-allow-origin']=origin;
  const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,'content-type':'application/json','cache-control':'no-store'}});
  if(origin&&!allowed)return reply({success:false,error:'Origem não autorizada.'},403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(req.method!=='POST')return reply({success:false,error:'Método não permitido.'},405);
  let uploaded='';
  const base=Deno.env.get('SUPABASE_URL')||'',key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
  const api=async(route:string,init:RequestInit={})=>{
    const response=await fetch(base+route,{...init,headers:{apikey:key,authorization:'Bearer '+key,...init.headers},signal:AbortSignal.timeout(20000)});
    const data=await response.json().catch(()=>null);if(!response.ok)throw new UploadError('Não foi possível concluir a operação do arquivo. Tente novamente.',502);return data;
  };
  const rpc=(name:string,body:unknown)=>api('/rest/v1/rpc/'+name,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  try{
    if(!base||!key)throw new UploadError('Serviço de arquivos indisponível.',503);
    const token=req.headers.get('x-admin-token')||'';if(token.length<16||token.length>1024)throw new UploadError('Faça login novamente para enviar arquivos.',401);
    const rows=await api('/rest/v1/training_admin_sessions?token=eq.'+encodeURIComponent(token)+'&expires_at=gt.'+encodeURIComponent(new Date().toISOString())+'&select=user_id,training_admin_users!inner(id,is_active)');
    const admin=rows?.[0];if(!admin||admin.training_admin_users?.is_active!==true)throw new UploadError('Sessão administrativa inválida ou expirada.',401);
    if(!req.headers.get('content-type')?.startsWith('multipart/form-data;'))throw new UploadError('Envie um arquivo pelo formulário.',415);
    const bytes=await readBounded(req);let form:FormData;
    try{form=await new Request(req.url,{method:'POST',headers:{'content-type':req.headers.get('content-type')!},body:bytes}).formData()}catch{throw new UploadError('Formulário de arquivo inválido.')}
    const id=String(form.get('campaign_id')||''),file=form.get('file');
    if(!UUID.test(id)||!(file instanceof File)||form.getAll('file').length!==1)throw new UploadError('Selecione uma mensagem e um arquivo.');
    const content=new Uint8Array(await file.arrayBuffer()),info=inspectFile(file.name,content);
    const campaign=await rpc('training_whatsapp_campaign_json',{p_campaign_id:id});
    if(!campaign?.id)throw new UploadError('Mensagem personalizada não encontrada.',404);
    // Revalidate the session and membership using the same RPC as the admin interface.
    const list=await rpc('training_admin_list_whatsapp_campaigns',{p_session_token:token,p_slot_id:campaign.slot_id});
    const current=list.find((item:any)=>item.id===id);if(!current)throw new UploadError('Mensagem personalizada não encontrada nesta turma.',404);
    if(current.attachment)throw new UploadError('Esta mensagem já possui um arquivo. Crie outra mensagem para trocar o arquivo.',409);
    const receipts=await api('/rest/v1/training_whatsapp_dispatches?slot_id=eq.'+encodeURIComponent(campaign.slot_id)+'&message_kind=eq.'+encodeURIComponent('custom:'+id)+'&select=booking_id&limit=1');
    if(receipts.length)throw new UploadError('Esta mensagem já teve envio registrado. Crie outra mensagem para incluir um arquivo.',409);
    uploaded='campaigns/'+id+'/'+crypto.randomUUID()+'.'+info.ext;
    await api('/storage/v1/object/'+BUCKET+'/'+uploaded,{method:'POST',headers:{'content-type':info.mime,'x-upsert':'false'},body:content});
    const attachment=await rpc('training_store_campaign_attachment',{p_campaign_id:id,p_slot_id:campaign.slot_id,p_storage_path:uploaded,p_filename:info.filename,p_mime_type:info.mime,p_size_bytes:content.length,p_created_by:admin.user_id});
    uploaded='';return reply({success:true,attachment});
  }catch(error){
    if(uploaded){
      // A timed-out metadata response may have committed. Keep that referenced object.
      try{
        const campaignId=uploaded.split('/')[1],saved=await rpc('training_whatsapp_campaign_json',{p_campaign_id:campaignId});
        if(saved?.attachment?.storage_path===uploaded)return reply({success:true,attachment:saved.attachment});
        await api('/storage/v1/object/'+BUCKET,{method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify({prefixes:[uploaded]})});
      }catch{/* An uncertain outcome leaves the object intact rather than breaking a committed link. */}
    }
    return reply({success:false,error:error instanceof UploadError?error.message:'Não foi possível enviar o arquivo. Tente novamente.'},error instanceof UploadError?error.status:500);
  }
}
if(import.meta.main)Deno.serve(handler);
