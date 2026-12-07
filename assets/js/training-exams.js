(function () {
const API_BASE='https://knpcfkexhqpihpfrvpzg.supabase.co/functions/v1/training-exam';
const SONDAGEM_API_BASE='https://knpcfkexhqpihpfrvpzg.supabase.co/functions/v1/training-sondagem';
const app=document.getElementById('app');
const params=new URLSearchParams(location.search);
const token=location.pathname.endsWith('/prova.html')?params.get('token'):null;
const ADMIN_KEYS=['jorlan_admin_session_token','jorlanTrainingAdminToken'];
let banksInfo={courses:[],slots:[],banks:[]};
let plaudFlow={slotId:'',recordings:[],selectedId:'',connected:false};
let savedDraftRequest=0;
let batches=[],examSlots=[],slotBookings=[],currentExam=null,currentQuestionIndex=0,timerInterval=null;
const $=id=>document.getElementById(id);
function esc(s){return String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
function adminToken(){for(const k of ADMIN_KEYS){const v=localStorage.getItem(k)||sessionStorage.getItem(k);if(v)return v}return''}
async function api(name,opt={}){const r=await fetch(API_BASE+'?api='+name,{...opt,headers:{'Content-Type':'application/json',...(opt.headers||{})}});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||j.message||'Erro');return j}
async function adminApi(name,opt={}){if(window.JorlanAdminSession.isLocked())throw new Error('Saída pendente. Encerre a sessão antes de continuar.');const t=adminToken();if(!t)throw new Error('Sessão administrativa não encontrada. Faça login novamente.');const data=await api(name,{...opt,headers:{...(opt.headers||{}),'x-admin-token':t}});if(window.JorlanAdminSession.isLocked())throw new Error('Sessão encerrando.');return data}
async function sondagemApi(name,opt={}){
  if(window.JorlanAdminSession.isLocked())throw new Error('Saída pendente. Encerre a sessão antes de continuar.');
  const t=adminToken();if(!t)throw new Error('Sessão administrativa não encontrada. Faça login novamente.');
  const response=await fetch(SONDAGEM_API_BASE+'?api='+name,{...opt,headers:{'Content-Type':'application/json',...(opt.headers||{}),'x-admin-token':t}});
  const data=await response.json().catch(()=>({}));
  if(window.JorlanAdminSession.isLocked())throw new Error('Sessão encerrando.');
  if(!response.ok){const error=new Error(data.error||data.message||'Não foi possível concluir a operação.');error.code=data.code;error.actionUrl=data.action_url;throw error;}
  return data;
}
function fmtDateBR(date){const[y,m,d]=String(date||'').slice(0,10).split('-');return d&&m&&y?`${d}/${m}/${y}`:String(date||'')}
function fmtDateTime(v){if(!v)return'Não enviado';return new Date(v).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})}
function todayISO(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
function brasiliaDateISO(value=new Date()){
  if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value))return examValidDate(value)?value:'';
  const date=value instanceof Date?value:new Date(value);if(Number.isNaN(date.getTime()))return'';
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(item=>[item.type,item.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function examValidDate(value){return /^\d{4}-\d{2}-\d{2}$/.test(String(value))&&!Number.isNaN(new Date(value+'T00:00:00Z').getTime())&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value}
function examShiftDate(value,days){const date=new Date(value+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10)}
function examPeriodRange(preset,today){
  if(!examValidDate(today))throw new Error('Data de referência inválida.');
  const[y,m]=today.split('-').map(Number),iso=date=>date.toISOString().slice(0,10);
  if(preset==='last30')return{from:examShiftDate(today,-29),to:today};
  if(preset==='thisMonth')return{from:today.slice(0,8)+'01',to:iso(new Date(Date.UTC(y,m,0)))};
  if(preset==='previousMonth')return{from:iso(new Date(Date.UTC(y,m-2,1))),to:iso(new Date(Date.UTC(y,m-1,0)))};
  throw new Error('Período inválido.');
}
function examDateInRange(date,range){return examValidDate(date)&&date>=range.from&&date<=range.to}
function examPageSlice(rows,page,pageSize=10){
  pageSize=Math.max(1,Math.floor(Number(pageSize)||10));
  const total=rows.length,pages=Math.max(1,Math.ceil(total/pageSize)),current=Math.min(pages,Math.max(1,Math.floor(Number(page)||1))),offset=(current-1)*pageSize;
  return{rows:rows.slice(offset,offset+pageSize),page:current,pages,total,start:total?offset+1:0,end:Math.min(total,offset+pageSize)};
}
const examUi={period:{preset:'last30',...examPeriodRange('last30',brasiliaDateISO()),anchor:brasiliaDateISO()},pages:{recentSlots:1,upcomingSlots:1,batches:1,versions:1}};
function ensureExamPeriod(){
  const today=brasiliaDateISO();if(examUi.period.preset!=='custom'&&examUi.period.anchor!==today){examUi.period={preset:examUi.period.preset,...examPeriodRange(examUi.period.preset,today),anchor:today};resetExamPages()}
  return examUi.period;
}
function resetExamPages(){for(const key of Object.keys(examUi.pages))examUi.pages[key]=1}
function renderExamPeriodControls(prefix){
  const period=ensureExamPeriod(),custom=period.preset==='custom';
  return `<form id='${prefix}PeriodForm' class='exam-period-toolbar'><label>Período<select id='${prefix}PeriodPreset'>${[['last30','Últimos 30 dias'],['thisMonth','Este mês'],['previousMonth','Mês anterior'],['custom','Personalizado']].map(([value,label])=>`<option value='${value}' ${period.preset===value?'selected':''}>${label}</option>`).join('')}</select></label><label>De<input id='${prefix}PeriodFrom' type='date' value='${period.from}' ${custom?'':'disabled'} required></label><label>Até<input id='${prefix}PeriodTo' type='date' value='${period.to}' ${custom?'':'disabled'} required></label><button id='${prefix}PeriodApply' type='submit'>Aplicar</button><span id='${prefix}PeriodError' class='small' role='status' aria-live='polite'></span></form>`;
}
function bindExamPeriodControls(prefix,onApply){
  const select=$(`${prefix}PeriodPreset`),from=$(`${prefix}PeriodFrom`),to=$(`${prefix}PeriodTo`),error=$(`${prefix}PeriodError`);
  if(!select||!from||!to)return;
  const apply=()=>{
    const preset=select.value;let range;
    try{
      if(preset==='custom'){if(!examValidDate(from.value)||!examValidDate(to.value)||from.value>to.value)throw new Error('Informe um intervalo válido, com a data inicial até a data final.');range={from:from.value,to:to.value}}
      else range=examPeriodRange(preset,brasiliaDateISO());
      examUi.period={preset,...range,anchor:brasiliaDateISO()};resetExamPages();from.value=range.from;to.value=range.to;from.disabled=to.disabled=preset!=='custom';error.textContent='';onApply();
    }catch(e){error.textContent=e.message}
  };
  select.onchange=()=>{const custom=select.value==='custom';from.disabled=to.disabled=!custom;error.textContent='';if(!custom)apply()};
  $(`${prefix}PeriodForm`).onsubmit=event=>{event.preventDefault();apply()};
}
function examPage(rows,key){const page=examPageSlice(rows,examUi.pages[key]);examUi.pages[key]=page.page;return page}
function renderExamPagination(page,key){return`<nav class='exam-pagination' aria-label='Paginação ${key==='versions'?'das sondagens':key==='batches'?'das avaliações':key==='upcomingSlots'?'das próximas turmas':'das turmas recentes'}'><span>${page.total?page.start+'–'+page.end+' de '+page.total:'Nenhum registro'}</span><div class='actions'><button type='button' data-exam-page='${key}' data-page='${page.page-1}' ${page.page<=1?'disabled':''}>Anterior</button><span class='small'>Página ${page.page} de ${page.pages}</span><button type='button' data-exam-page='${key}' data-page='${page.page+1}' ${page.page>=page.pages?'disabled':''}>Próxima</button></div></nav>`}
function bindExamPagination(root,render){root.querySelectorAll('[data-exam-page]').forEach(button=>button.onclick=()=>{if(button.disabled)return;examUi.pages[button.dataset.examPage]=Number(button.dataset.page)||1;render()})}
function examStoresMarkup(stores){
  const values=Array.from(new Set((Array.isArray(stores)?stores:String(stores||'').split(';')).map(value=>String(value).trim()).filter(Boolean)));
  if(!values.length)return'';
  return`<details class='exam-stores'><summary>${values.length} loja${values.length===1?'':'s'}</summary><ul class='exam-store-list'>${values.map(value=>`<li>${esc(value)}</li>`).join('')}</ul></details>`;
}
function examBatchDate(batch){return examValidDate(String(batch.training_date||''))?String(batch.training_date):batch.created_at?brasiliaDateISO(batch.created_at):''}

function digitsOnly(v){return String(v||'').replace(/\D/g,'')}
function brPhone(v){let d=digitsOnly(v);if(!d)return'';if(d.startsWith('55')&&d.length>=12)return d;if(d.length>=10&&d.length<=11)return'55'+d;return d}
function ptStatus(s){return({not_started:'Não iniciada',in_progress:'Em andamento',submitted:'Concluída',expired:'Faltou'})[s]||s}
function badgeCls(s){return s==='submitted'||s==='present'?'ok':s==='expired'||s==='absent'?'bad':'wait'}
function legacyExamMsg(name,link){return `Olá, ${name}! Tudo bem?\n\nSegue sua avaliação do treinamento O Raio-X da Negociação.\n\nA partir deste envio, você tem 15 minutos para iniciar a prova. Após iniciar, o tempo de referência é de 15 minutos. Se ultrapassar esse tempo, a prova não será zerada; o sistema apenas registrará o tempo excedido.\n\nA prova possui 10 questões e será exibida uma questão por vez. Depois de avançar, não será possível voltar para alterar a resposta.\n\nSeu acesso é individual:\n${link}\n\nBoa prova!`}
function examMsg(name,link,batch){
  if(!batch?.is_sondagem)return legacyExamMsg(name,link);
  return `Olá, ${name}! Tudo bem?\n\nSegue sua sondagem: ${batch.title}.\n\nA partir deste envio, você tem 15 minutos para iniciar. Após iniciar, o tempo de referência é de ${batch.duration_minutes} minutos. Se ultrapassar esse tempo, a avaliação não será zerada; o sistema registrará o tempo excedido.\n\nSão 10 questões, exibidas uma por vez. Depois de avançar, não será possível voltar para alterar a resposta.\n\nSeu acesso é individual:\n${link}\n\nBoa sondagem!`;
}
function feedback(type,msg){const box=$('feedback');if(!box){alert(msg);return}box.className='feedback show '+(type==='success'?'success':'error');box.textContent=msg}
async function armLinks(payload){return adminApi('admin_arm_links',{method:'POST',body:JSON.stringify(payload)})}
function whatsappUrl(s){const phone=brPhone(s.phone);if(!phone)return'';const batch=batches.find(b=>String(b.id)===String(s.batch_id));return `https://wa.me/${phone}?text=${encodeURIComponent(examMsg(s.name,s.link,batch))}`}
function excelText(v){return String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function safeFileName(v){return String(v||'resultados').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,100)||'resultados'}
function exportResultsXls(rows,batch){
  const present=rows.filter(s=>s.attendance_status==='present').length;
  const absent=rows.filter(s=>s.attendance_status!=='present').length;
  const scores=rows.filter(s=>s.attendance_status==='present'&&s.score!=null).map(s=>Number(s.score));
  const avg=scores.length?(scores.reduce((a,b)=>a+b,0)/scores.length).toFixed(2):'-';
  const head=['Participante','Cargo','Loja','Cidade','Telefone','E-mail','Status da prova','Presença','Respostas','Nota','Início','Finalização','Tempo excedido','Link individual'];
  const data=rows.map(s=>[
    s.name||'',s.role||'',s.store||'',s.city||'',s.phone||'',s.email||'',ptStatus(s.status),s.attendance_status==='present'?'Presente':'Faltou',
    `${Number(s.responses_count||0)}/10`,s.score==null?'':Number(s.score).toFixed(1),fmtDateTime(s.started_at),fmtDateTime(s.submitted_at),Number(s.overtime_minutes||0)>0?`+${s.overtime_minutes} min`:'',s.link||''
  ]);
  const summary=[['Prova',batch?.title||''],['Data',fmtDateBR(batch?.training_date||'')],['Participantes',rows.length],['Presentes',present],['Faltas',absent],['Média das notas',avg]];
  const summaryHtml=summary.map(r=>`<tr><th>${excelText(r[0])}</th><td>${excelText(r[1])}</td></tr>`).join('');
  const tableHtml=`<tr>${head.map(h=>`<th>${excelText(h)}</th>`).join('')}</tr>`+data.map(r=>`<tr>${r.map(v=>`<td>${excelText(v)}</td>`).join('')}</tr>`).join('');
  const html=`<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Arial,sans-serif}table{border-collapse:collapse;margin-bottom:18px}th,td{border:1px solid #bbb;padding:6px}th{background:#eee;font-weight:bold}</style></head><body><h2>${excelText(batch?.title||'Resultados')}</h2><table>${summaryHtml}</table><table>${tableHtml}</table></body></html>`;
  const blob=new Blob(['\ufeff'+html],{type:'application/vnd.ms-excel;charset=utf-8'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=safeFileName((batch?.title||'resultados')+'_resultados')+'.xls';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1200);
}
async function candidate(){try{const i=await api('candidate_info&token='+encodeURIComponent(token));if(i.status==='submitted'){app.innerHTML=`<div class='card exam-card'><h2>Prova concluída</h2><p>${esc(i.name)}, sua avaliação foi registrada.</p></div>`;return}if(i.status==='expired'){app.innerHTML=`<div class='card exam-card'><h2>Prazo encerrado</h2><p>${esc(i.name)}, o prazo para iniciar esta avaliação foi encerrado.</p></div>`;return}const deadline=i.link_expires_at?`<p><b>Prazo para iniciar:</b> ${esc(fmtDateTime(i.link_expires_at))}</p>`:'';const label=i.status==='in_progress'?'Continuar prova':'Iniciar prova';app.innerHTML=`<div class='card exam-card'><h2>${esc(i.training_exam_batches.title)}</h2><p><b>Aluno:</b> ${esc(i.name)}</p><p><b>Referência de tempo:</b> ${esc(i.training_exam_batches.duration_minutes)} minutos • <b>10 questões</b></p>${deadline}<div class='notice'>Uma questão por vez. Depois de responder e avançar, não é possível voltar. Ultrapassar o tempo de referência não zera a prova.</div><button class='primary' id='start'>${label}</button></div>`;$('start').onclick=startExam}catch(e){app.innerHTML=`<div class='card bad'>${esc(e.message)}</div>`}}
async function startExam(){try{const d=await api('candidate_start',{method:'POST',body:JSON.stringify({token})});currentExam=d;const idx=d.questions.findIndex(q=>!q.selected);currentQuestionIndex=idx>=0?idx:d.questions.length;startTimer(new Date(d.student.expires_at).getTime());renderCurrentQuestion()}catch(e){alert(e.message);candidate()}}
function startTimer(exp){clearInterval(timerInterval);const tick=()=>{const diff=exp-Date.now(),t=$('timer');if(!t)return;if(diff>=0){const m=Math.floor(diff/60000),s=Math.floor((diff%60000)/1000);t.classList.remove('over');t.textContent='Tempo de referência restante: '+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0')}else{const over=Math.abs(diff),m=Math.floor(over/60000),s=Math.floor((over%60000)/1000);t.classList.add('over');t.textContent='Tempo de referência excedido: +'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0')+' — continue e finalize'}};tick();timerInterval=setInterval(tick,1000)}
function renderCurrentQuestion(){const qs=currentExam.questions||[];if(currentQuestionIndex>=qs.length){renderFinishScreen();return}const q=qs[currentQuestionIndex],answered=qs.filter(x=>x.selected).length,total=qs.length;let h=`<div class='timer' id='timer'></div><div class='card exam-card'><div class='small'><b>Questão ${currentQuestionIndex+1} de ${total}</b></div><div class='progress'><i style='width:${Math.round((answered/total)*100)}%'></i></div><b class='q-title'>${esc(q.stem)}</b><form id='answerForm'>`;for(const c of q.choices)h+=`<label class='choice'><input type='radio' name='answer' value='${esc(c.label)}'><span><b>${esc(c.label)})</b> ${esc(c.text)}</span></label>`;h+=`<div class='actions' style='justify-content:flex-end;margin-top:16px'><button class='primary' type='submit'>Responder e avançar</button></div></form><p class='muted'>Depois de avançar, esta questão não poderá ser alterada.</p></div>`;app.innerHTML=h;$('answerForm').onsubmit=submitCurrentAnswer}
async function submitCurrentAnswer(ev){ev.preventDefault();const selected=document.querySelector('input[name="answer"]:checked')?.value;if(!selected)return alert('Marque uma alternativa.');const q=currentExam.questions[currentQuestionIndex],btn=ev.currentTarget.querySelector('button[type="submit"]');btn.disabled=true;btn.textContent='Salvando...';try{await api('candidate_answer',{method:'POST',body:JSON.stringify({token,question_id:q.id,selected})});q.selected=selected;currentQuestionIndex++;renderCurrentQuestion()}catch(e){alert(e.message);btn.disabled=false;btn.textContent='Responder e avançar'}}
function renderFinishScreen(){app.innerHTML=`<div class='timer' id='timer'></div><div class='card exam-card'><h2>Questões respondidas</h2><p>Você respondeu as 10 questões.</p><button class='primary' id='finishExam'>Finalizar prova</button></div>`;$('finishExam').onclick=async()=>{if(!confirm('Finalizar a prova agora?'))return;try{await api('candidate_submit',{method:'POST',body:JSON.stringify({token})});clearInterval(timerInterval);candidate()}catch(e){alert(e.message)}}}
function availableBankCourses(){return banksInfo.courses.filter(c=>c.is_active!==false)}
function selectedBankCourse(){return banksInfo.courses.find(c=>String(c.id)===String($('bankCourse')?.value))}
function bankCourseLabel(course){
  const repeated=availableBankCourses().filter(c=>c.name===course.name).length>1;
  return course.name+(repeated?' — '+(course.slug||course.id):'')+(course.is_active===false?' (inativo)':'');
}
async function openSondagemBanks(){
  try{banksInfo=await adminApi('admin_sondagem_banks');renderSondagemBanks()}
  catch(e){feedback('error',e.message)}
}
function selectedBankSlot(){return(banksInfo.slots||[]).find(s=>String(s.id)===String($('bankSlot')?.value))}
function slotLabel(slot){return `${slot.course_name||slot.courseName||'Curso'} — ${fmtDateBR(slot.slot_date||slot.date)} às ${String(slot.slot_time||slot.time||'').slice(0,5)}`}
function renderBankSlots(){examUi.pages.versions=1;const course=selectedBankCourse();$('bankSlot').innerHTML="<option value=''>Selecione a turma</option>"+(banksInfo.slots||[]).filter(s=>String(s.course_id)===String(course?.id)).map(s=>`<option value='${esc(s.id)}'>${esc(slotLabel(s))}</option>`).join('');renderBankVersions()}
function bankVersionsFor(courseId){return banksInfo.banks.filter(b=>String(b.course_id)===String(courseId)).sort((a,b)=>Number(b.version)-Number(a.version))}
function renderBankVersions(){
  const course=selectedBankCourse(),allVersions=bankVersionsFor(course?.id),range=ensureExamPeriod();
  const versions=allVersions.filter(bank=>examDateInRange(bank.created_at?brasiliaDateISO(bank.created_at):'',range)),page=examPage(versions,'versions');
  $('bankPeriodControls').innerHTML=renderExamPeriodControls('bank');
  $('bankVersions').innerHTML=(page.rows.length?page.rows.map(bank=>`<article class='bank-version' data-bank-version='${esc(bank.id)}'><h3>${esc(bank.title)} <span class='badge'>Versão ${esc(bank.version)}</span> ${bank.slot_id?"<span class='badge ok'>Turma de origem</span>":''}</h3><p class='small'>${bank.slot_id?esc(slotLabel((banksInfo.slots||[]).find(slot=>String(slot.id)===String(bank.slot_id))||{}))+' • ':''}${esc(bank.question_count??bank.question_ids?.length??10)} questões • ${esc(fmtBrasilia(bank.created_at))}${bank.is_legacy?' • Acervo original preservado':''}</p><p>${esc(bank.concept||'')}</p>${bank.source_ref?`<p class='small'>Fonte: ${esc(bank.source_ref)}</p>`:''}</article>`).join(''):`<p class='muted'>${!course?'Selecione o curso para consultar as sondagens.':allVersions.length?'Nenhuma sondagem neste período. Altere o filtro para consultar o histórico.':'Este curso ainda não tem uma sondagem cadastrada.'}</p>`)+renderExamPagination(page,'versions');
  $('bankCourseName').textContent=course?bankCourseLabel(course):'selecione o curso';
  bindExamPeriodControls('bank',renderBankVersions);bindExamPagination($('bankVersions'),renderBankVersions);
}
function renderSondagemBanks(){
  app.innerHTML=`<div id='feedback' class='feedback'></div><section class='card'><div class='screen-head'><div><h2 style='margin:0'>Sondagens por curso</h2><p class='muted'>10 questões difíceis por sondagem, preparadas a partir da transcrição do treinamento.</p></div><button id='bankBack'>Voltar</button></div><div class='notice'>Cada sondagem preserva a turma e a transcrição de origem e pode ser reutilizada nas demais turmas do mesmo curso e assunto. Avaliações já geradas, perguntas atribuídas, notas e históricos permanecem preservados.</div><form id='bankForm' class='bank-form'><label>Curso<select id='bankCourse' required><option value=''>Selecione</option>${availableBankCourses().map(c=>`<option value='${esc(c.id)}'>${esc(bankCourseLabel(c))}</option>`).join('')}</select></label><label>Turma<select id='bankSlot' required><option value=''>Selecione primeiro o curso</option></select></label><div class='bank-grid'><label>Nome desta sondagem<input id='bankTitle' required minlength='3' maxlength='200' placeholder='Sondagem — nome do treinamento'></label><label>Referência da transcrição no Plaud<input id='bankSource' required minlength='3' maxlength='2000' placeholder='Título, data ou identificação da gravação'></label></div><label>Conceitos avaliados<textarea id='bankConcept' required minlength='3' maxlength='4000' placeholder='Conceitos ensinados que as 10 questões devem avaliar'></textarea></label><label>Importar arquivo da sondagem revisada<input id='bankFile' type='file' accept='.json,application/json'></label><label>Conteúdo da sondagem (JSON)<textarea id='bankJson' class='bank-json' required spellcheck='false' placeholder='Cole o conteúdo com as 10 questões ou importe o arquivo preparado a partir da transcrição.'></textarea></label><p class='small'>O arquivo deve conter uma lista “questions” com 10 questões: enunciado (stem), tema (topic), alternativas (option_a a option_d), resposta correta (correct_option) e justificativa (explanation). Novas perguntas devem usar situações diferentes e manter os conceitos da transcrição.</p><div id='bankStatus' class='bank-state' role='status' aria-live='polite'></div><div class='actions'><button id='bankSave' class='primary' type='submit'>Revisar as 10 questões</button></div></form><div id='bankReview'></div></section><section class='card'><h2>Versões de <span id='bankCourseName'>selecione o curso</span></h2><div id='bankPeriodControls'></div><div id='bankVersions'></div></section>`;
  $('bankBack').onclick=renderHome;
  $('bankCourse').onchange=renderBankSlots;
  $('bankFile').onchange=readBankFile;
  $('bankForm').onsubmit=reviewSondagemBank;
  renderBankVersions();
}
function bankStatus(message,error=false){const box=$('bankStatus');box.textContent=message;box.className='bank-state '+(error?'error':'success')}
async function readBankFile(event){
  const file=event.target.files?.[0];if(!file)return;
  try{
    if(file.size>200000)throw new Error('O arquivo deve ter no máximo 200 KB.');
    const text=await file.text(),parsed=JSON.parse(text);
    $('bankJson').value=JSON.stringify(parsed,null,2);
    if(parsed.title)$('bankTitle').value=String(parsed.title);
    if(parsed.concept)$('bankConcept').value=String(parsed.concept);
    if(parsed.source_ref)$('bankSource').value=String(parsed.source_ref);
    bankStatus('Arquivo carregado. Confira o curso, a fonte e as questões antes de cadastrar.');
  }catch(e){bankStatus(e instanceof SyntaxError?'O arquivo não contém um JSON válido.':e.message,true)}
}
function parseSondagemQuestions(text){
  let parsed;try{parsed=JSON.parse(text)}catch(_){throw new Error('Confira o conteúdo: o JSON da sondagem não é válido.')}
  const questions=Array.isArray(parsed)?parsed:parsed.questions;
  if(!Array.isArray(questions)||questions.length!==10)throw new Error('Cada sondagem deve conter exatamente 10 questões.');
  const required=['topic','stem','option_a','option_b','option_c','option_d','explanation'];const seen=new Set();const normalized=v=>v.trim().replace(/\s+/g,' ').toLocaleLowerCase('pt-BR');
  return questions.map((q,index)=>{
    if(!q||typeof q!=='object')throw new Error(`Questão ${index+1}: conteúdo inválido.`);
    const out={difficulty:'muito_dificil'};
    for(const key of required){if(typeof q[key]!=='string'||!q[key].trim())throw new Error(`Questão ${index+1}: preencha ${key}.`);out[key]=q[key].trim()}
    const limits={topic:[1,200],stem:[20,4000],option_a:[1,2000],option_b:[1,2000],option_c:[1,2000],option_d:[1,2000],explanation:[10,4000]};for(const [key,[min,max]] of Object.entries(limits)){if(out[key].length<min||out[key].length>max)throw new Error(`Questão ${index+1}: ${key} deve ter entre ${min} e ${max} caracteres.`)}const stem=normalized(out.stem);if(seen.has(stem))throw new Error('A sondagem contém enunciados repetidos.');seen.add(stem);out.correct_option=String(q.correct_option||'').trim().toUpperCase();
    if(!/^[ABCD]$/.test(out.correct_option))throw new Error(`Questão ${index+1}: a resposta correta deve ser A, B, C ou D.`);
    if(new Set(['option_a','option_b','option_c','option_d'].map(k=>normalized(out[k]))).size!==4)throw new Error(`Questão ${index+1}: as quatro alternativas precisam ser diferentes.`);
    for(const key of ['source_quote','source_time']){if(Object.prototype.hasOwnProperty.call(q,key)){if(typeof q[key]!=='string')throw new Error(`Questão ${index+1}: ${key} deve ser um texto.`);out[key]=q[key]}}
    return out;
  });
}
function reviewSondagemBank(event){
  event.preventDefault();
  try{
    const course=selectedBankCourse();if(!course)throw new Error('Selecione o curso desta sondagem.');
    const questions=parseSondagemQuestions($('bankJson').value);
    const title=$('bankTitle').value.trim(),concept=$('bankConcept').value.trim(),source_ref=$('bankSource').value.trim();
    if(title.length<3||concept.length<3||source_ref.length<3)throw new Error('Preencha nome, conceitos e referência da transcrição com pelo menos 3 caracteres.');
    const slot=selectedBankSlot();if(!slot||String(slot.course_id)!==String(course.id))throw new Error('Selecione a turma desta sondagem.');
    const payload={course_id:course.id,slot_id:slot.id,title,concept,source_ref,questions};
    showSondagemReview(payload,course);
  }catch(e){bankStatus(e.message,true)}
}
function showSondagemReview(payload,course,draftId=null){
    const {title,concept,source_ref,questions}=payload;const slot=(banksInfo.slots||[]).find(s=>String(s.id)===String(payload.slot_id));
    $('bankReview').innerHTML=`<section class='bank-version bank-form'><h2>Revisão da sondagem</h2><p><b>Curso:</b> ${esc(bankCourseLabel(course))}</p><p><b>Turma:</b> ${esc(slot?slotLabel(slot):payload.slot_id)}</p><label>Nome da sondagem<input id='reviewTitle' value='${esc(title)}' maxlength='200'></label><p><b>Fonte:</b> ${esc(source_ref)}</p><label>Conceitos avaliados<textarea id='reviewConcept' maxlength='4000'>${esc(concept)}</textarea></label><p class='notice'>Confira as 10 questões, os gabaritos e as justificativas. A versão só será cadastrada quando você aprovar abaixo.</p>${questions.map((q,index)=>`<article class='bank-version'><h3>Questão ${index+1} de 10</h3><label>Enunciado<textarea id='reviewStem${index}' maxlength='4000'>${esc(q.stem)}</textarea></label><label>Tema<input id='reviewTopic${index}' value='${esc(q.topic)}' maxlength='200'></label><p class='small'>Nível difícil</p>${['A','B','C','D'].map(key=>`<label>Alternativa ${key}<textarea id='reviewOption${index}${key}' maxlength='2000'>${esc(q['option_'+key.toLowerCase()])}</textarea></label>`).join('')}<label>Resposta correta<select id='reviewCorrect${index}'>${['A','B','C','D'].map(key=>`<option ${key===q.correct_option?'selected':''}>${key}</option>`).join('')}</select></label><label>Justificativa<textarea id='reviewExplanation${index}' maxlength='4000'>${esc(q.explanation)}</textarea></label>${typeof q.source_quote==='string'?`<aside class='notice'><b>Trecho da transcrição</b><p class='review-source-quote'>${esc(q.source_quote)}</p><p class='small'>Tempo: <span class='review-source-time'>${esc(q.source_time||'Não informado')}</span></p></aside>`:''}</article>`).join('')}<div id='bankApproveStatus' role='status' aria-live='polite'></div><div class='actions'><button id='bankApprove' class='primary' type='button'>Aprovar e cadastrar esta versão</button><button id='bankRevise' type='button'>Voltar para editar</button></div></section>`;
    $('bankForm').hidden=true;
    $('bankApprove').onclick=()=>{try{saveSondagemBank(readReviewedSondagem(payload),course,draftId)}catch(e){$('bankApproveStatus').textContent=e.message}};
    $('bankRevise').onclick=()=>{$('bankReview').innerHTML='';$('bankForm').hidden=false};
    $('bankReview').scrollIntoView({behavior:'smooth',block:'start'});
}
function readReviewedSondagem(payload){const questions=payload.questions.map((q,index)=>({...q,stem:$('reviewStem'+index).value,topic:$('reviewTopic'+index).value,option_a:$('reviewOption'+index+'A').value,option_b:$('reviewOption'+index+'B').value,option_c:$('reviewOption'+index+'C').value,option_d:$('reviewOption'+index+'D').value,correct_option:$('reviewCorrect'+index).value,explanation:$('reviewExplanation'+index).value}));const title=$('reviewTitle').value.trim(),concept=$('reviewConcept').value.trim();if(title.length<3||concept.length<3)throw new Error('Preencha nome e conceitos com pelo menos 3 caracteres.');return{...payload,title,concept,questions:parseSondagemQuestions(JSON.stringify(questions))}}
async function saveSondagemBank(payload,course,draftId=null){
  const button=$('bankApprove');if(button.disabled)return;
  try{
    button.disabled=true;button.textContent='Cadastrando...';$('bankRevise').disabled=true;
    const result=draftId?await sondagemApi('admin_approve',{method:'POST',body:JSON.stringify({draft_id:draftId,reviewed:true,title:payload.title,concept:payload.concept,questions:payload.questions})}):await adminApi('admin_create_sondagem_bank',{method:'POST',body:JSON.stringify(payload)});const bank=draftId?result.bank:result;
    banksInfo.banks.push(bank);examUi.period={preset:'last30',...examPeriodRange('last30',brasiliaDateISO()),anchor:brasiliaDateISO()};resetExamPages();renderBankVersions();$('bankJson').value='';$('bankFile').value='';
    $('bankReview').innerHTML='';$('bankForm').hidden=false;
    const slot=(banksInfo.slots||[]).find(item=>String(item.id)===String(payload.slot_id));
    bankStatus(`Sondagem aprovada para o curso ${course.name}${slot?', a partir da turma de '+fmtDateBR(slot.slot_date||slot.date)+' às '+String(slot.slot_time||slot.time||'').slice(0,5):''}. Pode ser reutilizada nas outras turmas deste curso e assunto. Versão ${bank.version}; avaliações já geradas foram preservadas.`);
    if(slot){const action=document.createElement('button');action.id='bankGenerateApproved';action.type='button';action.className='primary';action.textContent='Gerar avaliação desta turma';action.onclick=()=>generateOrUpdate(slot.id,action);$('bankStatus').append(document.createElement('br'),action)}
  }catch(e){$('bankApproveStatus').textContent=e.message;button.disabled=false;button.textContent='Aprovar e cadastrar esta versão';$('bankRevise').disabled=false}
}
function fmtBrasilia(value){if(!value)return'Horário não informado';const date=new Date(value);if(Number.isNaN(date.getTime()))return'Horário não informado';return date.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})}
function brasiliaInput(value){if(!value)return'';const date=new Date(value);if(Number.isNaN(date.getTime()))return'';return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(date).replace(' ','T')}
function inputBrasiliaIso(value){if(!value)return null;if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw new Error('Informe uma data e um horário de início válidos.');const date=new Date(value+':00-03:00');if(Number.isNaN(date.getTime()))throw new Error('Informe uma data e um horário de início válidos.');return date.toISOString()}
function currentPlaudSlot(){return(banksInfo.slots||[]).find(s=>String(s.id)===String(plaudFlow.slotId))}
function plaudStatus(message,error=false){const box=$('plaudStatus');if(box){box.textContent=message;box.className='bank-state '+(error?'error':'success')}}
function plaudError(error){
  plaudStatus(error.message,true);
  const actions={'https://platform.openai.com/settings/organization/billing/':'Abrir cobrança da API OpenAI','https://platform.openai.com/settings/organization/limits':'Consultar limites da API OpenAI'};
  const label=actions[error.actionUrl],box=$('plaudStatus');
  if(label&&box){const link=document.createElement('a');link.href=error.actionUrl;link.textContent=label;link.target='_blank';link.rel='noopener noreferrer';link.className='btn';box.append(document.createElement('br'),link)}
}
async function openPlaudSondagem(slotId=''){
  try{
    banksInfo=await adminApi('admin_sondagem_banks');
    plaudFlow={slotId:String(slotId||''),recordings:[],selectedId:'',connected:false};
    renderPlaudSondagem();
    await Promise.all([refreshPlaudConnection(),loadSavedPlaudDrafts()]);
  }catch(e){feedback('error',e.message)}
}
function renderPlaudSondagem(){
  app.innerHTML=`<div id='feedback' class='feedback'></div><section class='card'><div class='screen-head'><div><h2 style='margin:0'>Criar sondagem pelo Plaud</h2><p class='muted'>Escolha a turma, confirme a gravação e gere 10 questões difíceis para revisar.</p></div><button id='plaudBack' type='button'>Voltar</button></div><div class='bank-form'><label>Turma do treinamento<select id='plaudSlot'><option value=''>Selecione a turma</option>${(banksInfo.slots||[]).map(slot=>`<option value='${esc(slot.id)}'>${esc(slotLabel(slot))}${availableBankCourses().filter(c=>c.name===(slot.course_name||slot.courseName)).length>1?' — '+esc(banksInfo.courses.find(c=>String(c.id)===String(slot.course_id))?.slug||slot.course_id):''}</option>`).join('')}</select></label><div id='plaudSlotDetails' class='small'></div><label>Início real do treinamento, se começou em outro horário<input id='plaudActualStart' type='datetime-local'></label><p class='small'>Horários de Brasília. O início real ajuda a encontrar a gravação; a data e o horário agendados permanecem preservados.</p><div class='actions'><button id='plaudSearch' type='button'>Salvar início real e buscar gravações</button><button id='plaudConnect' type='button'>Conectar Plaud</button><button id='plaudRefresh' type='button'>Atualizar conexão</button></div><p id='plaudConnection' class='small' role='status'>Conferindo conexão...</p><div id='plaudStatus' class='bank-state' role='status' aria-live='polite'></div><div id='plaudRecordings'></div><label class='plaud-confirm'><input id='plaudConfirmSource' type='checkbox'>Confirmo que a gravação selecionada corresponde ao treinamento desta turma.</label><button id='plaudGenerate' class='primary' type='button' disabled>Gerar 10 questões para revisão</button><p class='small'>A geração prepara um rascunho. Você poderá conferir e editar cada pergunta, resposta e justificativa antes de aprovar a sondagem.</p></div></section><section class='card'><h2>Rascunhos salvos</h2><p class='small'>Retome a revisão de uma sondagem já preparada, sem gerar novamente.</p><div id='plaudDraftStatus' class='bank-state' role='status' aria-live='polite'></div><div id='plaudDrafts'></div></section>`;
  $('plaudBack').onclick=renderHome;$('plaudSlot').value=plaudFlow.slotId;
  $('plaudSlot').onchange=()=>{plaudFlow.slotId=$('plaudSlot').value;plaudFlow.recordings=[];plaudFlow.selectedId='';$('plaudActualStart').value='';$('plaudConfirmSource').checked=false;renderPlaudRecordings();renderPlaudSlotDetails();loadSavedPlaudDrafts();if(plaudFlow.connected&&plaudFlow.slotId)loadPlaudRecordings()};
  $('plaudActualStart').oninput=()=>{plaudFlow.recordings=[];plaudFlow.selectedId='';$('plaudConfirmSource').checked=false;renderPlaudRecordings();plaudStatus('Salve o início real para atualizar a busca de gravações.');};
  $('plaudSearch').onclick=savePlaudStartAndSearch;$('plaudConnect').onclick=connectPlaud;$('plaudRefresh').onclick=refreshPlaudConnection;
  $('plaudConfirmSource').onchange=updatePlaudGenerateButton;$('plaudGenerate').onclick=generatePlaudDraft;
  renderPlaudSlotDetails();renderPlaudRecordings();
}
async function loadSavedPlaudDrafts(){
  const container=$('plaudDrafts'),status=$('plaudDraftStatus');if(!container||!status)return;
  const request=++savedDraftRequest,slotId=String(plaudFlow.slotId||'');container.textContent='Carregando rascunhos...';status.textContent='';
  try{
    const response=await sondagemApi('admin_drafts'+(slotId?'&slot_id='+encodeURIComponent(slotId):''));
    if(request!==savedDraftRequest||$('plaudDrafts')!==container||String(plaudFlow.slotId||'')!==slotId)return;
    const rows=(Array.isArray(response?.drafts)?response.drafts:[]).filter(draft=>draft&&draft.id&&draft.status==='draft'&&(!slotId||String(draft.slot_id)===slotId));
    container.innerHTML=rows.length?rows.map(draft=>{const slot=(banksInfo.slots||[]).find(item=>String(item.id)===String(draft.slot_id));return`<article class='bank-version'><h3>${esc(draft.title||'Sondagem em revisão')}</h3><p class='small'>${esc(slot?slotLabel(slot):'Turma não localizada')} • ${esc(draft.question_count??10)} questões • ${esc(draft.created_at?fmtBrasilia(draft.created_at):'Data não informada')}</p><button type='button' data-resume-draft='${esc(draft.id)}'>Retomar revisão</button></article>`}).join(''):'<p class="muted">Nenhum rascunho salvo para esta seleção.</p>';
    container.querySelectorAll('[data-resume-draft]').forEach(button=>button.onclick=()=>resumeSavedPlaudDraft(button.dataset.resumeDraft,button));
  }catch(e){if(request===savedDraftRequest&&$('plaudDrafts')===container){container.textContent='';status.textContent=e.message;status.className='bank-state error'}}
}
async function resumeSavedPlaudDraft(draftId,button=null){
  if(button?.disabled)return;const selectedSlot=String(plaudFlow.slotId||'');if(button)button.disabled=true;
  try{
    const response=await sondagemApi('admin_draft&draft_id='+encodeURIComponent(draftId)),draft=response?.draft;
    if(!$('plaudDrafts'))return;
    if(!draft||String(draft.id)!==String(draftId)||draft.status!=='draft')throw new Error('Este rascunho não está disponível para revisão. Atualize a lista.');
    if(String(plaudFlow.slotId||'')!==selectedSlot)throw new Error('A turma selecionada mudou. Retome o rascunho na seleção correta.');
    if(selectedSlot&&String(draft.slot_id)!==selectedSlot)throw new Error('Este rascunho pertence a outra turma.');
    const slot=(banksInfo.slots||[]).find(item=>String(item.id)===String(draft.slot_id)),course=banksInfo.courses.find(item=>String(item.id)===String(draft.course_id));
    if(!slot||!course||String(slot.course_id)!==String(course.id))throw new Error('Não foi possível conferir o curso e a turma do rascunho. Atualize o painel.');
    const questions=parseSondagemQuestions(JSON.stringify(draft.questions)),payload={course_id:course.id,slot_id:slot.id,title:draft.title,concept:draft.concept,source_ref:draft.source_ref,questions};
    renderSondagemBanks();
    if(!Array.from($('bankCourse').options).some(option=>option.value===String(course.id))){const option=document.createElement('option');option.value=course.id;option.textContent=bankCourseLabel(course);$('bankCourse').append(option)}
    $('bankCourse').value=course.id;renderBankSlots();$('bankSlot').value=slot.id;$('bankTitle').value=draft.title;$('bankConcept').value=draft.concept;$('bankSource').value=draft.source_ref;$('bankJson').value=JSON.stringify({questions},null,2);showSondagemReview(payload,course,draft.id);
  }catch(e){if($('plaudDraftStatus')){$('plaudDraftStatus').textContent=e.message;$('plaudDraftStatus').className='bank-state error'}}finally{if(button&&document.body.contains(button))button.disabled=false}
}
function renderPlaudSlotDetails(){const slot=currentPlaudSlot();$('plaudSlotDetails').textContent=slot?'Turma selecionada: '+slotLabel(slot):'Selecione a turma para buscar as gravações próximas ao treinamento.';sessionStorage.setItem('jorlan_plaud_slot_id',plaudFlow.slotId)}
async function refreshPlaudConnection(){
  try{
    const status=await sondagemApi('admin_status');if(!$('plaudConnection'))return;
    plaudFlow.connected=Boolean(status.connected);$('plaudConnect').textContent=status.requires_reconnect?'Reconectar Plaud':'Conectar Plaud';$('plaudConnect').hidden=plaudFlow.connected;
    $('plaudConnection').textContent=plaudFlow.connected?'Plaud conectado'+(status.account?.name?' — '+status.account.name:'')+'.':'Conecte sua conta Plaud para consultar as transcrições.';
    if(plaudFlow.connected&&plaudFlow.slotId)await loadPlaudRecordings();
  }catch(e){plaudStatus(e.message,true)}
}
async function connectPlaud(){
  const popup=window.open('about:blank','_blank');
  try{const data=await sondagemApi('admin_connect',{method:'POST',body:'{}'});const url=new URL(data.authorization_url);if(url.protocol!=='https:')throw new Error('Endereço de conexão inválido.');if(popup&&!popup.closed)popup.location.replace(url.href);else window.location.assign(url.href);plaudStatus('Conclua a conexão com o Plaud e depois clique em Atualizar conexão.');}
  catch(e){if(popup&&!popup.closed)popup.close();plaudStatus(e.message,true)}
}
async function loadPlaudRecordings(){
  const slotId=plaudFlow.slotId;if(!slotId)return plaudStatus('Selecione uma turma.',true);
  try{
    plaudStatus('Buscando gravações próximas ao horário do treinamento...');
    const data=await sondagemApi('admin_recordings&slot_id='+encodeURIComponent(slotId));
    if(plaudFlow.slotId!==slotId||!$('plaudRecordings'))return;
    plaudFlow.recordings=data.recordings||[];plaudFlow.selectedId='';$('plaudConfirmSource').checked=false;
    $('plaudActualStart').value=brasiliaInput(data.slot?.actual_start_at);
    const schedule=data.slot?.scheduled_start_at;
    $('plaudSlotDetails').textContent=slotLabel(currentPlaudSlot()||{})+(schedule?' • Agendado: '+fmtBrasilia(schedule):'')+(data.slot?.actual_start_at?' • Início real: '+fmtBrasilia(data.slot.actual_start_at):'');
    renderPlaudRecordings();plaudStatus(plaudFlow.recordings.length?'Confira o título e o horário e selecione a gravação correta.':'Nenhuma gravação encontrada perto deste horário. Confira o início real e se a gravação já foi sincronizada no Plaud.');
  }catch(e){plaudStatus(e.message,true)}
}
async function savePlaudStartAndSearch(){
  const button=$('plaudSearch');if(button.disabled)return;
  try{
    if(!currentPlaudSlot())throw new Error('Selecione a turma do treinamento.');
    const actual_started_at=inputBrasiliaIso($('plaudActualStart').value);
    button.disabled=true;
    await sondagemApi('admin_save_slot_source',{method:'POST',body:JSON.stringify({slot_id:plaudFlow.slotId,actual_started_at})});
    if(!plaudFlow.connected)return plaudStatus('Início real salvo. Conecte o Plaud para buscar as gravações.');
    await loadPlaudRecordings();
  }catch(e){plaudStatus(e.message,true)}finally{if(document.body.contains(button))button.disabled=false}
}
function renderPlaudRecordings(){
  const recordings=plaudFlow.recordings||[];
  $('plaudRecordings').innerHTML=recordings.length?`<h3>Gravações próximas ao treinamento</h3>${recordings.map(r=>`<label class='bank-version plaud-recording'><input type='radio' name='plaudRecording' value='${esc(r.id)}' ${r.transcript_available===false?'disabled':''}><span><b>${esc(r.title||'Gravação sem título')}</b><br><span class='small'>${esc(fmtBrasilia(r.start_at))}${r.duration_seconds?' • '+Math.round(Number(r.duration_seconds)/60)+' min':''}${r.suggested?' • Horário próximo à turma':''}${r.transcript_available===false?' • Transcrição ainda indisponível':''}</span>${r.match_reason?`<br><span class='small'>${esc(r.match_reason)}</span>`:''}</span></label>`).join('')}`:'';
  document.querySelectorAll('input[name="plaudRecording"]').forEach(input=>input.onchange=()=>{plaudFlow.selectedId=input.value;$('plaudConfirmSource').checked=false;updatePlaudGenerateButton()});
  updatePlaudGenerateButton();
}
function updatePlaudGenerateButton(){if($('plaudGenerate'))$('plaudGenerate').disabled=!(plaudFlow.connected&&plaudFlow.slotId&&plaudFlow.selectedId&&$('plaudConfirmSource')?.checked)}
async function generatePlaudDraft(){
  const button=$('plaudGenerate');if(button.disabled)return;
  const slot=currentPlaudSlot(),recording=plaudFlow.recordings.find(r=>String(r.id)===String(plaudFlow.selectedId));
  try{
    if(!slot||!recording||!$('plaudConfirmSource').checked)throw new Error('Selecione a turma e confirme a gravação correta.');
    button.disabled=true;button.textContent='Preparando as 10 questões...';plaudStatus('Lendo a transcrição selecionada e preparando a sondagem para sua revisão...');
    const draft=await sondagemApi('admin_generate',{method:'POST',body:JSON.stringify({slot_id:slot.id,recording_id:recording.id,confirm_source:true})});
    if(!document.body.contains(button))return;if(String(plaudFlow.slotId)!==String(slot.id))throw new Error('A turma selecionada mudou. Selecione novamente a gravação para esta turma.');
    const course=banksInfo.courses.find(c=>String(c.id)===String(slot.course_id));
    if(!course||String(draft.course_id)!==String(course.id)||!draft.draft_id)throw new Error('Não foi possível conferir o curso do rascunho. Atualize a página e tente novamente.');
    const questions=parseSondagemQuestions(JSON.stringify(draft.questions));
    const payload={course_id:course.id,slot_id:slot.id,title:draft.title,concept:draft.concept,source_ref:draft.source_ref,questions};
    renderSondagemBanks();$('bankCourse').value=course.id;renderBankSlots();$('bankSlot').value=slot.id;$('bankTitle').value=draft.title;$('bankConcept').value=draft.concept;$('bankSource').value=draft.source_ref;$('bankJson').value=JSON.stringify({questions},null,2);
    showSondagemReview(payload,course,draft.draft_id);
  }catch(e){plaudError(e);if(document.body.contains(button)){button.textContent='Gerar 10 questões para revisão';updatePlaudGenerateButton()}}
}
async function loadHome(){[batches,examSlots]=await Promise.all([adminApi('admin_batches'),adminApi('admin_exam_slots')]);renderHome()}
function renderExamSlotRow(slot){
  const date=String(slot.slot_date||'').slice(0,10),today=brasiliaDateISO();
  return`<tr data-exam-slot='${esc(slot.id)}'><td><strong>${esc(slot.course_name||'Curso')}</strong><br><span class='small'>${esc(fmtDateBR(date))} às ${esc(String(slot.slot_time||'').slice(0,5))}</span>${date===today?" <span class='badge today'>Hoje</span>":''}${examStoresMarkup(slot.stores)}</td><td>${Number(slot.total||0)}</td><td><span class='badge ok'>${Number(slot.confirmed_count||0)}</span></td><td><span class='badge wait'>${Number(slot.pending_count||0)}</span></td><td><span class='badge bad'>${Number(slot.absent_count||0)}</span></td><td><div class='exam-row-actions'><button type='button' data-slot-view='${esc(slot.id)}'>Inscritos</button><details class='exam-actions-menu'><summary>Ações</summary><div><button type='button' data-slot-plaud='${esc(slot.id)}'>Sondagem pelo Plaud</button><button type='button' class='primary' data-slot-generate='${esc(slot.id)}'>Gerar / atualizar avaliação</button></div></details></div></td></tr>`;
}
function renderExamSlotsSection(rows,key,title,description,empty){
  const page=examPage(rows,key);
  return`<section class='card'><div class='screen-head'><div><h2>${title} <span class='badge'>${rows.length}</span></h2><p class='small'>${description}</p></div></div><div class='tablewrap'><table><thead><tr><th>Treinamento e turma</th><th>Inscritos</th><th>Confirmados</th><th>Pendentes</th><th>Faltas</th><th>Ações</th></tr></thead><tbody data-exam-list='${key}'>${page.rows.map(renderExamSlotRow).join('')||`<tr><td colspan='6'>${empty}</td></tr>`}</tbody></table></div>${renderExamPagination(page,key)}</section>`;
}
function renderExamBatchRow(batch){return`<tr data-exam-batch='${esc(batch.id)}'><td><strong>${esc(batch.title||'Avaliação')}</strong><br><span class='small'>${batch.is_sondagem?'Sondagem da turma':batch.slot_id?'Prova da turma':'Histórico'}</span></td><td>${esc(fmtDateBR(examBatchDate(batch)))}</td><td>${Number(batch.duration_minutes||0)} min</td><td>${batch.whatsapp_sent_at?esc(fmtBrasilia(batch.whatsapp_sent_at)):'Não enviado'}</td><td><div class='exam-row-actions'><button type='button' data-results='${esc(batch.id)}'>Resultados</button><details class='exam-actions-menu'><summary>Ações</summary><div><button type='button' class='success' data-send-batch='${esc(batch.id)}' ${batch.slot_id?'':'disabled'}>Enviar confirmados</button><button type='button' class='danger' data-delete='${esc(batch.id)}'>Excluir</button></div></details></div></td></tr>`}
function renderHome(){
  const range=ensureExamPeriod(),today=brasiliaDateISO();
  const recent=examSlots.filter(slot=>String(slot.slot_date||'').slice(0,10)<=today&&examDateInRange(String(slot.slot_date||'').slice(0,10),range)).sort((a,b)=>(String(b.slot_date)+String(b.slot_time)).localeCompare(String(a.slot_date)+String(a.slot_time)));
  const upcoming=examSlots.filter(slot=>String(slot.slot_date||'').slice(0,10)>today).sort((a,b)=>(String(a.slot_date)+String(a.slot_time)).localeCompare(String(b.slot_date)+String(b.slot_time)));
  const filteredBatches=batches.filter(batch=>examDateInRange(examBatchDate(batch),range)).sort((a,b)=>(examBatchDate(b)+String(b.created_at||'')).localeCompare(examBatchDate(a)+String(a.created_at||''))),batchPage=examPage(filteredBatches,'batches');
  app.innerHTML=`<div id='feedback' class='feedback'></div><section class='card'><div class='screen-head'><div><h2>Avaliações e sondagens</h2><p class='small'>Prepare sondagens, acompanhe as turmas e consulte os resultados.</p></div><div class='actions'><button id='newPlaudSondagem' class='primary'>Criar pelo Plaud</button><button id='manageSondagens'>Sondagens por curso</button><button id='refresh'>Atualizar</button></div></div>${renderExamPeriodControls('exam')}<div class='exam-metrics'><span><b>${recent.length}</b> turmas no período</span><span><b>${upcoming.length}</b> ${upcoming.length===1?'próxima turma':'próximas turmas'}</span><span><b>${filteredBatches.length}</b> avaliações no período</span></div></section>${renderExamSlotsSection(upcoming,'upcomingSlots','Próximas turmas','Agendadas após hoje, em ordem de início.','Nenhuma próxima turma com inscritos.')}${renderExamSlotsSection(recent,'recentSlots','Turmas recentes','Gerar ou atualizar mantém uma avaliação por turma.','Nenhuma turma com inscritos no período selecionado.')}<section class='card'><div class='screen-head'><div><h2>Provas e sondagens geradas <span class='badge'>${filteredBatches.length}</span></h2><p class='small'>O prazo individual começa quando você abre o WhatsApp do participante.</p></div></div><div class='tablewrap'><table><thead><tr><th>Avaliação</th><th>Data da turma</th><th>Duração</th><th>Último envio</th><th>Ações</th></tr></thead><tbody data-exam-list='batches'>${batchPage.rows.map(renderExamBatchRow).join('')||"<tr><td colspan='5'>Nenhuma avaliação no período selecionado.</td></tr>"}</tbody></table></div>${renderExamPagination(batchPage,'batches')}</section>`;
  bindHome();bindExamPeriodControls('exam',renderHome);bindExamPagination(app,renderHome);
}
function bindHome(){$('refresh').onclick=loadHome;$('manageSondagens').onclick=openSondagemBanks;$('newPlaudSondagem').onclick=()=>openPlaudSondagem();document.querySelectorAll('[data-slot-plaud]').forEach(b=>b.onclick=()=>openPlaudSondagem(b.dataset.slotPlaud));document.querySelectorAll('[data-slot-view]').forEach(b=>b.onclick=()=>viewSlot(b.dataset.slotView));document.querySelectorAll('[data-slot-generate]').forEach(b=>b.onclick=()=>generateOrUpdate(b.dataset.slotGenerate,b));document.querySelectorAll('[data-results]').forEach(b=>b.onclick=()=>viewResults(b.dataset.results));document.querySelectorAll('[data-send-batch]').forEach(b=>b.onclick=()=>prepareBatchQueue(b.dataset.sendBatch));document.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>deleteBatch(b.dataset.delete))}
async function viewSlot(slotId){try{slotBookings=await adminApi('admin_slot_bookings&slot_id='+encodeURIComponent(slotId));const slot=examSlots.find(s=>s.id===slotId);app.innerHTML=`<div class='card'><div class='screen-head'><div><h2 style='margin:0'>Inscritos — ${fmtDateBR(slot.slot_date)} ${esc(slot.slot_time)}</h2><p class='muted'>Todos entram na prova. A realização da avaliação define presença.</p></div><button id='back'>Voltar</button></div><div class='tablewrap'><table><thead><tr><th>Participante</th><th>Loja</th><th>Status atual</th></tr></thead><tbody>${slotBookings.map(b=>`<tr><td><b>${esc(b.name)}</b><br><span class='small'>${esc(b.email||'')} • ${esc(b.phone||'')}</span></td><td>${esc(b.store||'')}</td><td><span class='badge ${badgeCls(b.attendance_status)}'>${esc(b.attendance_status||'pending')}</span></td></tr>`).join('')}</tbody></table></div></div>`;$('back').onclick=renderHome}catch(e){alert(e.message)}}
async function generateOrUpdate(slotId,btn){if(btn?.disabled)return;const original=btn?.textContent||'Gerar / atualizar prova';if(btn){btn.disabled=true;btn.textContent='Atualizando...'}try{let r;try{r=await adminApi('admin_create_present_batch',{method:'POST',body:JSON.stringify({slot_id:slotId})})}catch(e){const msg=String(e?.message||'');if(/23505|duplicate key|training_exam_students_batch_id_name_key/i.test(msg)){await new Promise(resolve=>setTimeout(resolve,350));r=await adminApi('admin_create_present_batch',{method:'POST',body:JSON.stringify({slot_id:slotId})})}else throw e}alert(r.message||'Prova atualizada.');await loadHome()}catch(e){alert(e.message)}finally{if(btn&&document.body.contains(btn)){btn.disabled=false;btn.textContent=original}}}
async function viewResults(batchId){try{const rows=await adminApi('admin_results&batch_id='+encodeURIComponent(batchId));const batch=batches.find(b=>b.id===batchId);app.innerHTML=`<div id='feedback' class='feedback'></div><div class='card'><div class='screen-head'><div><h2 style='margin:0'>Resultados</h2><p class='muted'>${esc(batch?.title||'')}</p></div><div class='actions'><button id='back'>Voltar</button><button id='exportXls'>Baixar Excel (.xls)</button><button class='success' id='queue'>Preparar envio aos confirmados</button></div></div><div class='tablewrap'><table><thead><tr><th>Participante</th><th>Prova</th><th>Presença</th><th>Respostas</th><th>Nota</th><th>Tempo excedido</th><th>Ação</th></tr></thead><tbody>${rows.map(s=>`<tr><td><b>${esc(s.name)}</b><br><span class='small'>${esc(s.store||'')}</span></td><td><span class='badge ${badgeCls(s.status)}'>${ptStatus(s.status)}</span></td><td><span class='badge ${badgeCls(s.attendance_status)}'>${s.attendance_status==='present'?'Presente':'Faltou'}</span></td><td>${Number(s.responses_count||0)}/10</td><td>${s.score==null?'-':Number(s.score).toFixed(1)}</td><td>${Number(s.overtime_minutes||0)>0?`+${s.overtime_minutes} min`:'-'}</td><td><div class='actions'><button data-copy='${esc(s.link)}'>Copiar link</button><button class='success' data-send-one='${s.id}'>WhatsApp</button></div></td></tr>`).join('')}</tbody></table></div></div>`;$('back').onclick=renderHome;$('exportXls').onclick=()=>exportResultsXls(rows,batch);$('queue').onclick=()=>prepareBatchQueue(batchId);document.querySelectorAll('[data-copy]').forEach(b=>b.onclick=()=>navigator.clipboard.writeText(b.dataset.copy).then(()=>alert('Link copiado.')));document.querySelectorAll('[data-send-one]').forEach(b=>b.onclick=()=>sendOne(b.dataset.sendOne))}catch(e){alert(e.message)}}
function openWhatsAppDirect(s){const u=whatsappUrl(s);if(!u){alert('Telefone não localizado para '+(s?.name||'participante')+'.');return false}const w=window.open(u,'_blank');if(!w){window.location.href=u}return true}
async function sendOne(studentId){const popup=window.open('about:blank','_blank');try{const r=await armLinks({student_id:studentId}),s=r.students[0];if(!s)throw new Error('Participante não localizado.');const u=whatsappUrl(s);if(!u)throw new Error('Telefone não localizado.');if(popup&&!popup.closed){popup.location.replace(u)}else{window.location.href=u}return r}catch(e){if(popup&&!popup.closed)popup.close();alert(e.message);return null}}
async function prepareBatchQueue(batchId){try{const batch=batches.find(b=>b.id===batchId);if(!batch?.slot_id)throw new Error('Esta prova não está vinculada a uma turma oficial.');const [rows,bookings]=await Promise.all([adminApi('admin_results&batch_id='+encodeURIComponent(batchId)),adminApi('admin_slot_bookings&slot_id='+encodeURIComponent(batch.slot_id))]);const eligibleBookingIds=new Set(bookings.filter(b=>['confirmed','present'].includes(String(b.attendance_status||''))).map(b=>b.id));const eligible=rows.filter(s=>s.status==='not_started'&&s.booking_id&&eligibleBookingIds.has(s.booking_id));renderQueue(eligible,batchId)}catch(e){alert(e.message)}}
function renderQueue(rows,batchId){
  rows=(rows||[]).filter(s=>s&&s.id&&brPhone(s.phone));
  if(!rows.length){app.innerHTML=`<div class='card'><div class='screen-head'><div><h2 style='margin:0'>Fila de WhatsApp</h2><p class='muted'>Nenhum confirmado pendente de envio.</p></div><button id='back'>Voltar aos resultados</button></div></div>`;$('back').onclick=()=>viewResults(batchId);return}
  let idx=0,sent=0;
  function draw(){
    if(idx>=rows.length){app.innerHTML=`<div class='card'><div class='screen-head'><div><h2 style='margin:0'>Fila de WhatsApp concluída</h2><p class='muted'>WhatsApps abertos: ${sent} de ${rows.length}. Cada prova teve seu prazo iniciado somente no respectivo clique de WhatsApp.</p></div><button id='back'>Voltar aos resultados</button></div></div>`;$('back').onclick=()=>viewResults(batchId);return}
    const s=rows[idx];
    const msg=examMsg(s.name,s.link,batches.find(b=>String(b.id)===String(batchId)));
    app.innerHTML=`<div class='card'><div class='screen-head'><div><h2 style='margin:0'>Fila de WhatsApp — prova</h2><p class='queue-counter'>${idx+1} de ${rows.length} • ${sent} aberto(s)</p></div><button id='back'>Voltar aos resultados</button></div><div class='notice'>O prazo de 15 minutos deste participante só começa quando você clicar em <b>Abrir WhatsApp deste</b>.</div><div class='queue-item'><div><b>${esc(s.name)}</b><br><span class='small'>${esc(s.phone||'')}</span></div></div><div class='actions' style='margin-top:12px'><button class='primary' id='openCurrentWhats' type='button'>Abrir WhatsApp deste</button><button id='skipCurrentWhats' type='button'>Pular</button></div><div class='queue-preview'>${esc(msg)}</div></div>`;
    $('back').onclick=()=>viewResults(batchId);
    $('openCurrentWhats').onclick=async()=>{const btn=$('openCurrentWhats');if(btn.disabled)return;btn.disabled=true;btn.textContent='Liberando prova e abrindo...';const r=await sendOne(s.id);if(!r){btn.disabled=false;btn.textContent='Abrir WhatsApp deste';return}sent++;idx++;draw()};
    $('skipCurrentWhats').onclick=()=>{idx++;draw()};
  }
  draw();
}
async function deleteBatch(batchId){if(!confirm('Excluir esta prova?'))return;try{await adminApi('admin_delete_batch',{method:'POST',body:JSON.stringify({batch_id:batchId})});await loadHome()}catch(e){alert(e.message)}}
async function admin(){try{await loadHome();if(params.get('plaud_connected')==='1'){await openPlaudSondagem(sessionStorage.getItem('jorlan_plaud_slot_id')||'')}else if(params.has('plaud_error'))feedback('error','Não foi possível concluir a conexão com o Plaud. Tente conectar novamente.')}catch(e){if(window.JorlanAdminSession?.isLocked())return;app.innerHTML=`<div class='card'><p class='bad'>${esc(e.message)}</p><button id='examLoadRetry'>Tentar novamente</button></div>`;$('examLoadRetry').onclick=admin}}
/* TRAINING_EXAMS_AUTOSTART */
let examStarted=false;
function startTrainingExams(){
  if(examStarted||!app)return;
  if(token){examStarted=true;return candidate()}
  if(!window.JorlanAdminSession||window.JorlanAdminSession.isLocked())return;
  examStarted=true;
  app.innerHTML="<div class='card empty' role='status'>Carregando avaliações...</div>";
  return admin();
}
window.TrainingExams=Object.freeze({start:startTrainingExams});
if(token){startTrainingExams()}
else if(document.body.classList.contains('admin-workspace')){
  window.addEventListener('training-panel-selected',event=>{if(event.detail?.panel==='provas')startTrainingExams()});
  if(document.querySelector('[data-tab="provas"].active'))startTrainingExams();
}else if(window.JorlanAdminSession&&!window.JorlanAdminSession.isLocked()){
  const destination=new URL('painel-administrador.html',location.href);
  destination.searchParams.set('tab','provas');
  for(const name of ['plaud_connected','plaud_error'])if(params.has(name))destination.searchParams.set(name,params.get(name));
  location.replace(destination.href);
}
/* END_TRAINING_EXAMS_AUTOSTART */

})();
