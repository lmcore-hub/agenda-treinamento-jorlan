(function(){
'use strict';
const messages=window.TrainingCourseMessages;
const session=window.JorlanAdminSession;
if(session.isLocked())return;
const CONFIG=window.JORLAN_TRAINING_CONFIG||window.APP_CONFIG||{};
const TOKEN_KEYS=['jorlan_admin_session_token','jorlanTrainingAdminToken'];
let sb=null;
const state={view:'future',slots:[],courses:[],expanded:new Set(),courseFilter:'all',editingSlot:null,editingCourse:null,editingClient:null,orientationSlot:null,changeAlerts:[],whatsappDispatches:[],clients:[],orientationFilter:'unsent',orientationSelected:new Set(),orientationCampaign:null,customMessageSlot:null,messageCampaigns:[],composerCampaign:null,messageLoadGeneration:0};
function $(id){return document.getElementById(id)}
function qs(sel,root=document){return root.querySelector(sel)}
function qsa(sel,root=document){return Array.from(root.querySelectorAll(sel))}
function token(){for(const k of TOKEN_KEYS){const v=localStorage.getItem(k)||sessionStorage.getItem(k);if(v)return v}return''}
function client(){if(!window.supabase||!CONFIG.SUPABASE_URL||!CONFIG.SUPABASE_ANON_KEY)return null;if(!sb)sb=window.supabase.createClient(CONFIG.SUPABASE_URL,CONFIG.SUPABASE_ANON_KEY);return sb}
async function rpc(name,params){const c=client();if(!c)throw new Error('Supabase não configurado.');return session.rpc(c,name,params)}
function esc(s){return String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
function today(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
function fmtDateBR(date){const[y,m,d]=String(date||'').slice(0,10).split('-');return d&&m&&y?`${d}/${m}/${y}`:String(date||'')}
function normDate(d){return String(d||'').slice(0,10)}
function normTime(t){return String(t||'').slice(0,5)}
function isFutureOrToday(s){return normDate(s.date)>=today()}
function digitsOnly(v){return String(v||'').replace(/\D/g,'')}
function brPhone(v){let d=digitsOnly(v);if(!d)return'';if(d.startsWith('55')&&d.length>=12)return d;if(d.length>=10&&d.length<=11)return'55'+d;return d}
function bName(b){return b.name||b.participant_name||''}
function bRole(b){return b.role||b.participant_role||''}
function bStore(b){return b.store||b.participant_store||''}
function bCity(b){return b.city||b.participant_city||''}
function bPhone(b){return b.phone||b.participant_phone||''}
function bEmail(b){return b.email||b.participant_email||''}
function mName(b){return b.managerName||b.manager_name||''}
function mPhone(b){return b.managerPhone||b.manager_phone||''}
function mDigits(b){return b.managerPhoneDigits||b.manager_phone_digits||digitsOnly(mPhone(b))}
function aStatus(b){return b.attendanceStatus||b.attendance_status||'pending'}
function aToken(b){return b.attendanceToken||b.attendance_token||''}
function presenceUrl(b){const t=aToken(b);return t?`${location.origin}${location.pathname.replace(/painel-administrador\.html$/,'presenca.html')}?token=${encodeURIComponent(t)}`:''}
function statusLabel(s){return({pending:'Pendente',confirmed:'Confirmou',present:'Presente',absent:'Faltou'})[String(s||'pending')]||s}
function chipClass(s){s=String(s||'pending');if(s==='present'||s==='confirmed')return'ok';if(s==='absent')return'bad';return'wait'}
function activeCourses(){return state.courses.filter(c=>c.is_active!==false)}
function defaultCourseId(){return activeCourses()[0]?.id||state.courses[0]?.id||''}
function normalizeCourseFilter(mergedTargets){
  if(state.courseFilter==='all')return;
  let candidate=String(state.courseFilter);const seen=new Set();
  while(mergedTargets.has(candidate)&&!seen.has(candidate)){seen.add(candidate);candidate=String(mergedTargets.get(candidate))}
  state.courseFilter=state.courses.some(c=>String(c.id)===candidate)?candidate:'all';
}
function normalizeSlot(s){const bookings=s.bookings||[];const capacity=Number(s.capacity||8);const occupied=Number(s.occupied??s.booked??bookings.length??0);const confirmed=bookings.filter(b=>['confirmed','present'].includes(aStatus(b))).length;return{raw:s,id:s.id||s.slot_id,course_id:s.course_id||s.courseId,courseName:s.courseName||s.course_name||'O Raio-X da Negociação',date:normDate(s.date||s.slot_date),time:normTime(s.time||s.slot_time),capacity,occupied,confirmed,remaining:Number(s.remaining??s.available??Math.max(0,capacity-occupied)),blocked:Boolean(s.blocked??!s.is_open),bookings}}
function injectStyles(){if($('schedulerOperationalStyles'))return;const style=document.createElement('style');style.id='schedulerOperationalStyles';style.textContent=`
#panel-agenda .stats,#panel-agenda .toolbar,#panel-agenda #agenda-grid,#panel-agenda #agenda-warning{display:none!important}
.op-card{background:#fff;border-radius:22px;box-shadow:0 10px 32px rgba(0,0,0,.06);padding:16px;margin-bottom:14px}.op-top{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:12px}.op-top h2{margin:0;font-size:25px;line-height:1;font-weight:950;letter-spacing:-.04em}.op-top p{margin:4px 0 0;color:#6e727a;font-size:13px;font-weight:650}.op-actions{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.op-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--line,#d9d4cc);background:#fff;color:var(--ink,#121314);border-radius:12px;padding:7px 10px;font-size:12px;font-weight:850;cursor:pointer;text-decoration:none;min-height:34px;white-space:nowrap}.op-btn.dark{background:#0a0a0b;color:#fff;border-color:#0a0a0b}.op-btn.danger{background:#fff7f6;color:#b33a2d;border-color:#ebcdc8}.op-btn.success{background:#f0fbf4;color:#256947;border-color:#cae7d7}.op-btn.active{background:#0a0a0b;color:#fff;border-color:#0a0a0b}.op-field{display:flex;flex-direction:column;gap:4px}.op-field label{font-size:10px;font-weight:900;color:#565960;text-transform:uppercase;letter-spacing:.05em}.op-field input,.op-field select,.op-field textarea{border:1px solid var(--line,#d9d4cc);border-radius:12px;padding:7px 10px;min-height:34px;background:#fff;font-size:12px}.op-field textarea{min-height:76px;resize:vertical}.op-table-wrap{overflow:auto;border:1px solid #ece7e0;border-radius:18px;background:#fff}.op-table{width:100%;border-collapse:collapse;min-width:1320px;background:#fff}.op-table th{text-align:left;padding:10px 9px;background:#f7f4f0;color:#565960;font-size:10px;text-transform:uppercase;letter-spacing:.05em;white-space:nowrap}.op-table td{padding:9px;border-top:1px solid #efebe5;vertical-align:middle;font-size:12px;line-height:1.25}.op-slot-row td{background:#fff}.op-slot-row strong{font-size:14px}.op-booking-row td{background:#fcfbfa}.op-booking-table{width:100%;border-collapse:collapse;min-width:1160px;background:#fcfbfa}.op-booking-table th{font-size:9px;padding:7px 8px;background:#f4f1ed}.op-booking-table td{font-size:12px;padding:8px;border-top:1px solid #eee8df;vertical-align:middle}.op-chip{display:inline-flex;align-items:center;justify-content:center;border-radius:999px;padding:5px 8px;font-size:11px;font-weight:900;white-space:nowrap}.op-chip.ok{background:#e7f5ee;color:#256947}.op-chip.bad{background:#f8e8e6;color:#b33a2d}.op-chip.wait{background:#fff8dd;color:#7c5c14}.op-chip.closed{background:#f8e8e6;color:#b33a2d}.op-chip.open{background:#e7f5ee;color:#256947}.op-empty{padding:18px;color:#6e727a;font-weight:750}.op-feedback{display:none;margin-bottom:12px;border-radius:14px;padding:11px 13px;font-size:13px;font-weight:800}.op-feedback.show{display:block}.op-feedback.success{background:#e7f5ee;color:#256947}.op-feedback.error{background:#f8e8e6;color:#b33a2d}.op-courses{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px}.op-course{border:1px solid #eee8df;border-radius:16px;padding:12px;background:#fcfbfa}.op-course h3{margin:0 0 5px;font-size:15px}.op-course p{margin:0;color:#6e727a;font-size:12px}.op-course small{display:block;margin-top:7px;color:#565960;font-weight:850}.op-modal{position:fixed;inset:0;background:rgba(0,0,0,.38);display:none;align-items:center;justify-content:center;padding:18px;z-index:999}.op-modal.show{display:flex}.op-modal-card{width:min(100%,760px);background:#fff;border-radius:24px;box-shadow:0 20px 60px rgba(0,0,0,.18);padding:22px;max-height:92vh;overflow:auto}.op-modal-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;margin-bottom:14px}.op-modal-head h3{margin:0;font-size:28px;line-height:1;font-weight:950;letter-spacing:-.04em}.op-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.op-select-list{border:1px solid #ece7e0;border-radius:16px;overflow:auto;max-height:360px;margin-top:12px}.op-select-row{display:grid;grid-template-columns:32px minmax(190px,1fr) 120px minmax(170px,1fr) 120px;gap:10px;align-items:center;padding:10px;border-top:1px solid #f0ece6;font-size:12px}.op-select-row:first-child{border-top:0}.op-select-row input{width:18px;height:18px}.op-select-row b{display:block;font-size:13px}.op-select-row span{display:block;color:#6e727a;font-size:11px}.op-orientation-preview{white-space:pre-wrap;background:#f6f3ef;border:1px solid #eee8df;border-radius:16px;padding:12px;font-size:12px;color:#565960;margin-top:10px}.op-queue-item{border:1px solid #eee8df;border-radius:16px;padding:12px;background:#fcfbfa;margin:10px 0}.op-queue-counter{font-size:12px;color:#6e727a;font-weight:900;text-transform:uppercase;letter-spacing:.05em}.op-queue-msg{white-space:pre-wrap;background:#f6f3ef;border:1px solid #eee8df;border-radius:16px;padding:12px;font-size:12px;color:#565960;margin-top:10px;max-height:180px;overflow:auto}@media(max-width:760px){.op-table{min-width:1120px}.op-grid{grid-template-columns:1fr}.op-top{align-items:flex-start}.op-select-row{grid-template-columns:28px 1fr}.op-select-row>div:nth-child(n+4){grid-column:2}}
#opCourseManagementModal .op-select-row{grid-template-columns:28px minmax(0,1fr)}
.op-client-group{border:1px solid #dbe5f0;border-radius:18px;margin-top:12px;overflow:hidden}.op-client-heading{display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:14px;background:#f4f8fd;cursor:pointer}.op-client-heading h3{margin:2px 0;font-size:20px}.op-client-heading small{font-size:11px;color:#565960}.op-client-logo{display:block;width:180px;height:58px;overflow:hidden;background:#fff;border-radius:12px;flex-shrink:0}.op-client-logo img{width:250px;height:auto;max-width:none}.op-client-initials{display:grid;place-items:center;width:58px;height:58px;border-radius:12px;background:#173c68;color:#fff;font-weight:900}.op-client-group .op-courses{padding:14px}.op-course-client{display:block;color:#6e727a;font-size:11px;margin-top:4px}.op-dispatch-filters{display:flex;gap:7px;flex-wrap:wrap;margin-top:12px}.op-select-row[hidden]{display:none}.op-dispatch-status{font-weight:800}.op-orientation-selection{font-size:12px;color:#565960;margin:8px 0 0}
`;document.head.appendChild(style)}
async function load(){const[data,changes,messageData,dispatchData,catalogData]=await Promise.all([rpc('training_admin_get_state',{p_session_token:token()}),rpc('training_admin_get_pending_slot_changes',{p_session_token:token()}),rpc('training_admin_get_course_messages',{p_session_token:token()}),rpc('training_admin_get_whatsapp_dispatches',{p_session_token:token()}),rpc('training_admin_get_client_catalog',{p_session_token:token()})]);const p=typeof data==='string'?JSON.parse(data):data;const ch=typeof changes==='string'?JSON.parse(changes):changes;state.changeAlerts=Array.isArray(ch)?ch:[];const catalog=typeof catalogData==='string'?JSON.parse(catalogData):catalogData;state.clients=Array.isArray(catalog?.clients)?catalog.clients:[];const mergedTargets=new Map(state.clients.flatMap(customer=>(customer.courses||[]).filter(c=>c.merged_into_course_id).map(c=>[String(c.id),String(c.merged_into_course_id)])));const mergedCourseIds=new Set(mergedTargets.keys());state.whatsappDispatches=typeof dispatchData==='string'?JSON.parse(dispatchData):dispatchData||[];const cm=typeof messageData==='string'?JSON.parse(messageData):messageData;const messageMap=new Map((cm||[]).map(m=>[String(m.course_id),m.whatsapp_template]));state.courses=(p.courses||[]).filter(c=>!mergedCourseIds.has(String(c.id))).map(c=>({id:c.id,name:c.name,slug:c.slug,whatsapp_template:messageMap.get(String(c.id))??null,description:c.description||'',default_duration_minutes:Number(c.default_duration_minutes||120),exam_duration_minutes:Number(c.exam_duration_minutes||15),is_active:c.is_active!==false}));normalizeCourseFilter(mergedTargets);state.slots=(p.slots||[]).map(normalizeSlot).sort((a,b)=>(a.date+a.time+a.courseName).localeCompare(b.date+b.time+b.courseName))}
function filteredSlots(){let rows=state.slots.filter(s=>{if(state.courseFilter!=='all'&&String(s.course_id)!==String(state.courseFilter))return false;if(state.view==='future')return isFutureOrToday(s);return!isFutureOrToday(s)&&Number(s.occupied)>0});rows.sort((a,b)=>state.view==='future'?(a.date+a.time+a.courseName).localeCompare(b.date+b.time+b.courseName):(b.date+b.time+b.courseName).localeCompare(a.date+a.time+a.courseName));return rows}
function ensureRoot(){const panel=$('panel-agenda');if(!panel)return null;let root=$('opAgenda');if(!root){root=document.createElement('div');root.id='opAgenda';panel.prepend(root)}return root}
function render(){const root=ensureRoot();if(!root)return;const rows=filteredSlots();root.innerHTML=`<div id="opFeedback" class="op-feedback"></div>${renderCourses()}${renderAgenda(rows)}${renderSlotModal()}${renderClientModal()}${renderCourseModal()}${renderCustomMessageModal()}${renderOrientationModal()}`;bindRendered()}
function clientGroups(){
  const seen=new Set(),groups=state.clients.map(customer=>{
    const ids=new Set((customer.courses||[]).map(c=>String(c.id)));
    const courses=state.courses.filter(c=>ids.has(String(c.id))&&!seen.has(String(c.id)));
    courses.forEach(c=>seen.add(String(c.id)));
    return{...customer,courses};
  });
  const remaining=state.courses.filter(c=>!seen.has(String(c.id)));
  if(remaining.length)groups.push({id:'unassigned',name:state.clients.length?'Cursos sem cliente':'Cursos',courses:remaining});
  return groups;
}
function clientForCourse(courseId){return state.clients.find(customer=>(customer.courses||[]).some(c=>String(c.id)===String(courseId)))}
function clientLogo(customer){
  const logo=String(customer.logo_path||'');
  return /^assets\/clientes\/[a-zA-Z0-9_.-]+\.(svg|png|jpg|webp)$/.test(logo)?`<span class="op-client-logo"><img src="${esc(logo)}" alt="${esc(customer.name)}" loading="lazy"></span>`:`<span class="op-client-initials" aria-hidden="true">${esc(String(customer.name||'C').trim().split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join('').toUpperCase()||'C')}</span>`;
}
function renderCourseCard(c){return`<article class="op-course" data-course-card="${esc(c.id)}"><div class="op-actions" style="justify-content:space-between"><h3>${esc(c.name)}</h3><span class="op-chip ${c.is_active?'ok':'bad'}">${c.is_active?'Ativo':'Inativo'}</span></div><p>${esc(c.description||'Sem descrição.')}</p><small>Curso: ${c.default_duration_minutes} min • Sondagem: ${c.exam_duration_minutes} min</small><div class="op-actions" style="margin-top:10px"><button class="op-btn" data-edit-course="${esc(c.id)}">Editar curso</button><button class="op-btn danger" data-manage-course="${esc(c.id)}">Excluir / unificar</button></div></article>`}
function renderCourses(){return`<section class="op-card"><div class="op-top"><div><h2>Clientes e cursos</h2><p>Gerencie os treinamentos de cada cliente, suas turmas e mensagens.</p></div><div class="op-actions"><button class="op-btn" id="opNewClient">+ Novo cliente</button><button class="op-btn dark" id="opNewCourse" ${state.clients.some(customer=>customer.is_active!==false)?'':'disabled'}>+ Novo curso</button></div></div>${clientGroups().map(customer=>`<details class="op-client-group" data-client-id="${esc(customer.id)}" open><summary class="op-client-heading">${clientLogo(customer)}<div><small>${customer.id==='unassigned'?'Organização dos cursos':'Cliente'}</small><h3>${esc(customer.name)}</h3><small>${customer.courses.length} curso${customer.courses.length===1?'':'s'}</small></div>${customer.id!=='unassigned'?`<span class="op-chip ${customer.is_active!==false?'ok':'bad'}">${customer.is_active!==false?'Ativo':'Inativo'}</span><div class="op-actions" style="margin-left:auto"><button class="op-btn" type="button" data-edit-client="${esc(customer.id)}">Editar cliente</button><button class="op-btn" type="button" data-new-course-client="${esc(customer.id)}" ${customer.is_active!==false?'':'disabled'}>+ Novo curso</button></div>`:''}</summary><div class="op-courses">${customer.courses.map(renderCourseCard).join('')||'<div class="op-empty">Nenhum curso cadastrado para este cliente.</div>'}</div></details>`).join('')||'<div class="op-empty">Cadastre um cliente para organizar seus cursos.</div>'}</section>`}

function renderAgenda(rows){return`<section class="op-card"><div class="op-top"><div><h2>Agenda de turmas</h2><p>${state.view==='future'?'Turmas futuras, começando de hoje.':'Turmas finalizadas com inscritos. Turma vazia no passado não aparece.'}</p></div><div class="op-actions"><button class="op-btn dark" id="opNewSlot">+ Nova turma</button><button class="op-btn ${state.view==='future'?'active':''}" data-view="future">Futuras</button><button class="op-btn ${state.view==='past'?'active':''}" data-view="past">Finalizadas</button><div class="op-field"><label>Curso</label><select id="opCourseFilter"><option value="all">Todos</option>${state.courses.map(c=>`<option value="${esc(c.id)}" ${state.courseFilter===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></div><button class="op-btn" id="opRefresh">Atualizar</button><button class="op-btn" id="opExport">Exportar Excel</button></div></div><div class="op-table-wrap"><table class="op-table"><thead><tr><th>Curso</th><th>Data</th><th>Hora</th><th>Status</th><th>Capacidade</th><th>Inscritos</th><th>Confirmados</th><th>Vagas</th><th>Ações</th></tr></thead><tbody>${rows.length?rows.map(renderSlotRow).join(''):'<tr><td colspan="9"><div class="op-empty">Nenhuma turma nesta visão.</div></td></tr>'}</tbody></table></div></section>`}
function changeAlertForSlot(id){return state.changeAlerts.find(a=>String(a.slot_id)===String(id)&&Number(a.pending_count||0)>0)}
function renderSlotRow(slot){const expanded=state.expanded.has(slot.id),change=changeAlertForSlot(slot.id);const row=`<tr class="op-slot-row"><td><strong>${esc(slot.courseName)}</strong>${clientForCourse(slot.course_id)?`<small class="op-course-client">${esc(clientForCourse(slot.course_id).name)}</small>`:''}</td><td><strong>${esc(fmtDateBR(slot.date))}</strong></td><td>${esc(slot.time)}</td><td><span class="op-chip ${slot.blocked?'closed':'open'}">${slot.blocked?'Fechada':'Aberta'}</span></td><td>${slot.capacity}</td><td>${slot.occupied}</td><td><span class="op-chip ok">${slot.confirmed}</span></td><td>${slot.remaining}</td><td><div class="op-actions"><button class="op-btn" data-toggle-expand="${esc(slot.id)}">${expanded?'Ocultar':'Inscritos'}</button><button class="op-btn" data-edit-slot="${esc(slot.id)}">Editar</button><button class="op-btn ${slot.blocked?'success':'danger'}" data-toggle-slot="${esc(slot.id)}">${slot.blocked?'Reabrir':'Fechar'}</button>${change?`<button class="op-btn danger" data-change-slot="${esc(slot.id)}">Avisar alteração (${Number(change.pending_count||0)})</button>`:''}<button class="op-btn" data-send-slot="${esc(slot.id)}">2ª confirmação pendentes</button><button class="op-btn success" data-orientation-slot="${esc(slot.id)}">WhatsApp orientação</button><button class="op-btn" data-custom-message-slot="${esc(slot.id)}">Mensagem personalizada</button><button class="op-btn danger" data-delete-slot="${esc(slot.id)}">Excluir</button></div></td></tr>`;return row+(expanded?renderBookings(slot):'')}
function renderBookings(slot){return`<tr class="op-booking-row"><td colspan="9"><div class="op-table-wrap"><table class="op-booking-table"><thead><tr><th>Participante</th><th>Cargo</th><th>Contato</th><th>Loja</th><th>Gerente</th><th>Presença</th><th>Ações</th></tr></thead><tbody>${slot.bookings.length?slot.bookings.map(b=>renderBooking(slot,b)).join(''):'<tr><td colspan="7">Sem inscritos ativos.</td></tr>'}</tbody></table></div></td></tr>`}
function renderBooking(slot,b){const phone=brPhone(bPhone(b)),md=brPhone(mDigits(b));return`<tr><td><b>${esc(bName(b))}</b><br><span style="color:#6e727a">${esc(bEmail(b))}</span></td><td>${esc(bRole(b)||'-')}</td><td>${esc(bPhone(b)||'-')}<br>${phone?`<a href="tel:+${phone}">Ligar</a>`:''}</td><td><b>${esc(bStore(b)||'-')}</b><br><span style="color:#6e727a">${esc(bCity(b)||'')}</span></td><td>${mName(b)?`<b>${esc(mName(b))}</b><br><span style="color:#6e727a">${esc(mPhone(b)||'')}</span>`:'-'}</td><td><span class="op-chip ${chipClass(aStatus(b))}">${esc(statusLabel(aStatus(b)))}</span></td><td><div class="op-actions"><button class="op-btn" data-wa-presence="${esc(slot.id)}|${esc(b.id)}">WhatsApp presença</button><button class="op-btn success" data-attendance="present" data-booking="${esc(b.id)}">Presente</button><button class="op-btn danger" data-attendance="absent" data-booking="${esc(b.id)}">Faltou</button><button class="op-btn" data-attendance="pending" data-booking="${esc(b.id)}">Pendente</button><button class="op-btn" data-edit-booking="${esc(slot.id)}|${esc(b.id)}">Editar</button><button class="op-btn danger" data-cancel-booking="${esc(b.id)}">Cancelar</button>${md?`<a class="op-btn" href="tel:+${md}">Ligar gerente</a><a class="op-btn" target="_blank" rel="noopener" href="https://wa.me/${md}">WhatsApp gerente</a>`:''}</div></td></tr>`}
function renderSlotModal(){return`<div class="op-modal" id="opSlotModal"><div class="op-modal-card"><div class="op-modal-head"><div><h3 id="opSlotTitle">Nova turma</h3><p style="margin:5px 0 0;color:#6e727a;font-size:13px">Dados da turma.</p></div><button class="op-btn" data-close-modal>Fechar</button></div><form id="opSlotForm"><input type="hidden" id="opSlotId"><div class="op-grid"><div class="op-field"><label>Curso</label><select id="opSlotCourse">${state.courses.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div><div class="op-field"><label>Data</label><input type="date" id="opSlotDate" required></div><div class="op-field"><label>Horário</label><input type="time" id="opSlotTime" required></div><div class="op-field"><label>Capacidade</label><input type="number" id="opSlotCapacity" min="1" max="99" value="20" required></div><div class="op-field"><label>Status</label><select id="opSlotOpen"><option value="true">Aberta</option><option value="false">Fechada</option></select></div></div><div class="op-actions" style="margin-top:16px;justify-content:flex-end"><button class="op-btn" type="button" data-close-modal>Cancelar</button><button class="op-btn dark" type="submit">Salvar</button></div></form></div></div>`}
function renderClientModal(){return`<div class="op-modal" id="opClientModal"><div class="op-modal-card"><div class="op-modal-head"><div><h3 id="opClientTitle">Novo cliente</h3><p>Organize os cursos da empresa ou organização atendida.</p></div><button class="op-btn" type="button" data-close-modal>Fechar</button></div><form id="opClientForm"><input type="hidden" id="opClientId"><div class="op-field"><label for="opClientName">Nome do cliente</label><input id="opClientName" required minlength="2" autocomplete="organization"></div><div class="op-field"><label for="opClientActive">Status</label><select id="opClientActive"><option value="true">Ativo</option><option value="false">Inativo</option></select></div><p>Clientes inativos não recebem novos cursos. Os cadastros e históricos existentes permanecem preservados.</p><div class="op-actions" style="margin-top:16px;justify-content:flex-end"><button class="op-btn" type="button" data-close-modal>Cancelar</button><button class="op-btn dark" type="submit">Salvar cliente</button></div></form></div></div>`}
function renderCourseModal(){return`<div class="op-modal" id="opCourseModal"><div class="op-modal-card"><div class="op-modal-head"><div><h3 id="opCourseTitle">Novo curso</h3><p style="margin:5px 0 0;color:#6e727a;font-size:13px">Cada curso mantém sua mensagem de WhatsApp e suas sondagens de forma independente.</p></div><button class="op-btn" data-close-modal>Fechar</button></div><form id="opCourseForm"><input type="hidden" id="opCourseId"><div class="op-field"><label for="opCourseClient">Cliente</label><select id="opCourseClient" required></select><small id="opCourseClientHint"></small></div><div class="op-field"><label>Nome</label><input id="opCourseName" required></div><div class="op-field"><label>Descrição</label><textarea id="opCourseDescription"></textarea></div><div class="op-grid"><div class="op-field"><label>Duração do curso em minutos</label><input type="number" id="opCourseDuration" min="15" value="120"></div><div class="op-field"><label>Duração da sondagem em minutos</label><input type="number" id="opCourseExam" min="5" value="15"></div><div class="op-field"><label>Status</label><select id="opCourseActive"><option value="true">Ativo</option><option value="false">Inativo</option></select></div></div><div class="op-field" style="margin-top:14px"><label for="opCourseWhatsApp">Mensagem de WhatsApp deste curso</label><textarea id="opCourseWhatsApp" rows="12" maxlength="10000"></textarea><small>Campos disponíveis: {nome}, {curso}, {data}, {horario}, {link_reuniao}. O nome e a data serão preenchidos para cada participante. Em branco, usa o modelo padrão deste curso.</small></div><div class="op-actions" style="margin-top:16px;justify-content:flex-end"><button class="op-btn" type="button" data-close-modal>Cancelar</button><button class="op-btn dark" type="submit">Salvar curso</button></div></form></div></div>`}
function customMessageFeedback(message,type='error'){const box=$('opMessageFeedback');if(!box)return;box.className='op-feedback show '+type;box.textContent=message}
function attachmentUrl(attachment){
  if(!attachment?.public_url)return'';
  try{const url=new URL(attachment.public_url),origin=new URL(CONFIG.SUPABASE_URL).origin;return url.protocol==='https:'&&url.origin===origin?url.href:''}catch(_){return''}
}
function attachmentMarkup(attachment){
  if(!attachment)return'';const url=attachmentUrl(attachment),filename=String(attachment.filename||'Arquivo');
  return `<p><strong>${esc(filename)}</strong>${url?` <a class="op-btn" href="${esc(url)}" target="_blank" rel="noopener" download="${esc(filename)}">Baixar arquivo</a>`:' — link indisponível'}</p>`;
}
function campaignText(campaign,name,slot,meet=''){
  const text=messages.render(campaign.template,{nome:name,curso:slot.courseName,data:fmtDateBR(slot.date),horario:slot.time,link_reuniao:meet});
  if(!campaign.attachment)return text;const url=attachmentUrl(campaign.attachment);if(!url)throw new Error('O link do arquivo desta mensagem não está disponível. Abra a mensagem novamente.');
  return `${text}\n\nArquivo: ${campaign.attachment.filename||'Arquivo'}\n${url}`;
}
function normalizedCampaign(response,slot){
  const data=typeof response==='string'?JSON.parse(response):response,campaign=data?.campaign||data;
  if(!campaign?.id||String(campaign.slot_id)!==String(slot.id)||typeof campaign.template!=='string')throw new Error('A mensagem retornada não corresponde a esta turma. Abra novamente.');
  return campaign;
}
function renderMessageCampaignChoices(selected=''){
  $('opMessageCampaignSelect').innerHTML='<option value="">Nova mensagem</option>'+state.messageCampaigns.map(campaign=>`<option value="${esc(campaign.id)}">${esc(campaign.title||'Mensagem personalizada')} — ${esc(campaign.created_at?new Date(campaign.created_at).toLocaleString('pt-BR'):'')}</option>`).join('');
  $('opMessageCampaignSelect').value=selected;
}
function selectComposerCampaign(id,keepFile=false){
  const campaign=state.messageCampaigns.find(item=>String(item.id)===String(id))||null;state.composerCampaign=campaign;
  $('opMessageCampaignSelect').value=campaign?.id||'';$('opMessageTitle').value=campaign?.title||'';$('opMessageTemplate').value=campaign?.template||'';
  $('opMessageTitle').readOnly=!!campaign;$('opMessageTemplate').readOnly=!!campaign;
  $('opMessageImmutableHint').textContent=campaign?'Mensagem salva. Para alterar o texto, crie uma nova mensagem; os registros de envio desta permanecem preservados.':'Cada nova mensagem terá seu próprio controle de envios.';
  if(!keepFile){$('opMessageFile').value='';$('opMessageMeetLink').value=''}
  $('opMessageFile').disabled=!!campaign?.attachment;$('opMessageAttachment').innerHTML=attachmentMarkup(campaign?.attachment);
  $('opSaveCustomMessage').textContent=campaign?'Escolher participantes':'Salvar mensagem e escolher participantes';
  $('opMessageFeedback').className='op-feedback';$('opMessageFeedback').textContent='';updateComposerFileStatus();updateComposerPreview();
}
function updateComposerFileStatus(){
  const file=$('opMessageFile')?.files?.[0],attachment=state.composerCampaign?.attachment;
  $('opMessageFileStatus').textContent=attachment?'Este arquivo já está vinculado à mensagem.':file?`${file.name} — ${(file.size/1024/1024).toFixed(2)} MB`:'Nenhum arquivo selecionado.';
}
function updateComposerPreview(){
  const slot=state.customMessageSlot;if(!slot)return;
  const template=$('opMessageTemplate').value,meet=$('opMessageMeetLink').value.trim();$('opMessageMeetField').hidden=!template.includes('{link_reuniao}');
  try{$('opMessageComposerPreview').textContent=template?campaignText({template,attachment:state.composerCampaign?.attachment||null},'[Nome do participante]',slot,meet||'[Link da reunião]'):'Digite o texto para conferir a prévia.'}catch(e){$('opMessageComposerPreview').textContent=e.message}
}
async function openCustomMessages(slot){
  if(!slot)return;state.customMessageSlot=slot;state.composerCampaign=null;state.messageCampaigns=[];const generation=++state.messageLoadGeneration,modal=$('opCustomMessageModal');
  $('opCustomMessageSub').textContent=`${slot.courseName} • ${fmtDateBR(slot.date)} às ${slot.time}`;renderMessageCampaignChoices();selectComposerCampaign('');modal.classList.add('show');
  customMessageFeedback('Carregando mensagens desta turma...','success');$('opSaveCustomMessage').disabled=true;
  try{
    const response=await rpc('training_admin_list_whatsapp_campaigns',{p_session_token:token(),p_slot_id:slot.id});
    if(generation!==state.messageLoadGeneration||state.customMessageSlot?.id!==slot.id||!modal.classList.contains('show'))return;
    const data=typeof response==='string'?JSON.parse(response):response;
    state.messageCampaigns=(Array.isArray(data)?data:data?.campaigns||[]).filter(campaign=>campaign?.id&&String(campaign.slot_id)===String(slot.id));renderMessageCampaignChoices();selectComposerCampaign('');$('opSaveCustomMessage').disabled=false;
  }catch(e){if(generation===state.messageLoadGeneration&&modal.classList.contains('show'))customMessageFeedback(e.message||'Não foi possível carregar as mensagens desta turma.')}
}
async function uploadMessageAttachment(campaign,file){
  if(session.isLocked()||!token())throw new Error('Faça login novamente antes de enviar o arquivo.');
  if(file.size>10*1024*1024)throw new Error('O arquivo deve ter no máximo 10 MB.');
  const authToken=token(),body=new FormData();body.append('campaign_id',campaign.id);body.append('file',file);
  const response=await fetch(String(CONFIG.SUPABASE_URL).replace(/\/$/,'')+'/functions/v1/training-message-attachments',{method:'POST',headers:{'x-admin-token':authToken},body});
  const data=await response.json().catch(()=>({}));
  if(session.isLocked()||token()!==authToken)throw new Error('Sessão encerrada. Entre novamente para continuar.');
  if(!response.ok||data.success===false)throw new Error(data.error||data.message||'Não foi possível incluir o arquivo.');
  const attachment=data.attachment;if(!attachment||String(attachment.campaign_id)!==String(campaign.id)||!attachmentUrl(attachment))throw new Error('O arquivo retornado não corresponde a esta mensagem.');
  return attachment;
}
async function saveCustomMessage(ev){
  ev.preventDefault();const button=$('opSaveCustomMessage'),slot=state.customMessageSlot;if(!slot||button.disabled)return;let controls=[],campaign=state.composerCampaign;
  try{
    let template=$('opMessageTemplate').value.trim();const title=$('opMessageTitle').value.trim(),file=$('opMessageFile').files?.[0],meet=$('opMessageMeetLink').value.trim();
    if(!template)throw new Error('Digite a mensagem de WhatsApp.');messages.validate(template);if(title.length>200)throw new Error('A identificação deve ter no máximo 200 caracteres.');
    if(file&&file.size>10*1024*1024)throw new Error('O arquivo deve ter no máximo 10 MB.');
    if(template.includes('{link_reuniao}')){if(!meet)throw new Error('Informe o link da reunião usado na mensagem.');try{const url=new URL(meet);if(!['https:','http:'].includes(url.protocol))throw new Error()}catch(_){throw new Error('Informe um link de reunião válido, começando por https://.')}if(!campaign)template=template.replaceAll('{link_reuniao}',meet);messages.validate(template)}
    controls=lockFormModal($('opCustomMessageModal'),true);
    if(!campaign){
      campaign=normalizedCampaign(await rpc('training_admin_create_whatsapp_campaign',{p_session_token:token(),p_slot_id:slot.id,p_title:title,p_template:template}),slot);
      state.messageCampaigns.unshift(campaign);renderMessageCampaignChoices(campaign.id);selectComposerCampaign(campaign.id,true);qsa('button,input,select,textarea',$('opCustomMessageModal')).forEach(control=>control.disabled=true);
    }
    if(file&&!campaign.attachment){
      try{campaign.attachment=await uploadMessageAttachment(campaign,file)}catch(e){
        // A lost upload response must not force a second campaign or attachment.
        try{const response=await rpc('training_admin_list_whatsapp_campaigns',{p_session_token:token(),p_slot_id:slot.id}),data=typeof response==='string'?JSON.parse(response):response;const found=(Array.isArray(data)?data:data?.campaigns||[]).find(item=>String(item.id)===String(campaign.id));if(found?.attachment&&attachmentUrl(found.attachment))campaign.attachment=found.attachment;else throw e}catch(_){throw new Error('A mensagem foi salva, mas o arquivo não foi incluído. Tente novamente ou remova o arquivo para continuar sem ele. '+(e.message||''))}
      }
    }
    state.composerCampaign=campaign;$('opCustomMessageModal').classList.remove('show');openCustomMessageRecipients(slot,campaign,meet);
  }catch(e){customMessageFeedback(e.message||'Não foi possível preparar esta mensagem.')}finally{lockFormModal($('opCustomMessageModal'),false,controls)}
}
function orientationKind(){return state.orientationCampaign?'custom:'+state.orientationCampaign.id:'orientation'}
function openCustomMessageRecipients(slot,campaign,meet=''){
  state.orientationSlot=slot;state.orientationCampaign=campaign;state.orientationFilter='unsent';orientationDefaults(slot);
  $('opOrientationTitle').textContent=campaign.title||'Mensagem personalizada';$('opOrientationSub').textContent=`${slot.courseName} • ${fmtDateBR(slot.date)} às ${slot.time}. Selecionados: confirmados sem envio registrado nesta mensagem.`;
  $('opMeetLink').value=meet;$('opMeetLinkField').hidden=!campaign.template.includes('{link_reuniao}');$('opOrientationAttachment').innerHTML=attachmentMarkup(campaign.attachment)+(campaign.attachment?'<p>O arquivo será incluído por link. Quem tiver o link poderá abrir o arquivo. Para enviar como anexo, baixe e adicione no WhatsApp.</p>':'');
  renderOrientationParticipants(slot);updateOrientationPreview();$('opOrientationModal').classList.add('show');
}

function renderCustomMessageModal(){return`<div class="op-modal" id="opCustomMessageModal"><div class="op-modal-card"><div class="op-modal-head"><div><h3>Mensagem personalizada</h3><p id="opCustomMessageSub"></p></div><button class="op-btn" type="button" data-close-modal>Fechar</button></div><div id="opMessageFeedback" class="op-feedback" role="alert"></div><div class="op-field"><label for="opMessageCampaignSelect">Mensagens desta turma</label><select id="opMessageCampaignSelect"><option value="">Nova mensagem</option></select></div><button class="op-btn" id="opNewCustomMessage" type="button" style="margin:10px 0">+ Nova mensagem</button><form id="opCustomMessageForm"><div class="op-field"><label for="opMessageTitle">Identificação da mensagem (opcional)</label><input id="opMessageTitle" maxlength="200" placeholder="Ex.: Material do treinamento"></div><div class="op-field"><label for="opMessageTemplate">Texto do WhatsApp</label><textarea id="opMessageTemplate" rows="10" maxlength="10000" required></textarea><small>Campos: {nome}, {curso}, {data}, {horario}, {link_reuniao}.</small><small id="opMessageImmutableHint"></small></div><div class="op-field" id="opMessageMeetField"><label for="opMessageMeetLink">Link da reunião (se usado no texto)</label><input id="opMessageMeetLink" type="url" placeholder="https://meet.google.com/..."></div><div class="op-field"><label for="opMessageFile">Arquivo opcional (até 10 MB)</label><input id="opMessageFile" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip"><small id="opMessageFileStatus"></small></div><p>O arquivo será incluído por link. Quem tiver o link poderá abrir o arquivo. Para enviar como anexo, baixe e adicione no WhatsApp.</p><div id="opMessageAttachment"></div><div id="opMessageComposerPreview" class="op-orientation-preview"></div><div class="op-actions" style="margin-top:14px;justify-content:flex-end"><button class="op-btn" type="button" data-close-modal>Cancelar</button><button class="op-btn dark" id="opSaveCustomMessage" type="submit">Salvar mensagem e escolher participantes</button></div></form></div></div>`}
function renderOrientationModal(){return`<div class="op-modal" id="opOrientationModal"><div class="op-modal-card"><div class="op-modal-head"><div><h3 id="opOrientationTitle">WhatsApp orientação</h3><p id="opOrientationSub" style="margin:5px 0 0;color:#6e727a;font-size:13px">Selecione os participantes e informe o link da videochamada.</p></div><button class="op-btn" data-close-modal>Fechar</button></div><div class="op-field" id="opMeetLinkField"><label>Link da videochamada</label><input id="opMeetLink" type="url" placeholder="https://meet.google.com/oph-gnzt-huw"></div><div class="op-actions" style="margin-top:10px"><button class="op-btn" id="opSelectAllOrientation" type="button">Selecionar todos do filtro</button><button class="op-btn" id="opClearOrientation" type="button">Limpar seleção</button><button class="op-btn dark" id="opSendOrientation" type="button">Preparar fila WhatsApp</button></div><div id="opOrientationFilters" class="op-dispatch-filters" role="group" aria-label="Filtrar participantes por envio"></div><p id="opOrientationSelection" class="op-orientation-selection" aria-live="polite"></p><div id="opOrientationList" class="op-select-list"></div><div id="opOrientationPreview" class="op-orientation-preview" role="status" aria-live="polite"></div><div id="opOrientationAttachment"></div></div></div>`}
function bindRendered(){qsa('[data-view]').forEach(b=>b.onclick=()=>{state.view=b.dataset.view;render()});$('opCourseFilter')?.addEventListener('change',e=>{state.courseFilter=e.target.value;render()});$('opRefresh')?.addEventListener('click',refresh);$('opExport')?.addEventListener('click',exportExcel);$('opNewSlot')?.addEventListener('click',()=>openSlotModal());$('opNewCourse')?.addEventListener('click',()=>openCourseModal());$('opNewClient')?.addEventListener('click',()=>openClientModal());qsa('[data-edit-client]').forEach(button=>button.onclick=event=>{event.preventDefault();event.stopPropagation();openClientModal(findClient(button.dataset.editClient))});qsa('[data-new-course-client]').forEach(button=>button.onclick=event=>{event.preventDefault();event.stopPropagation();openCourseModal(null,button.dataset.newCourseClient)});qsa('[data-toggle-expand]').forEach(b=>b.onclick=()=>{toggleExpand(b.dataset.toggleExpand)});qsa('[data-edit-slot]').forEach(b=>b.onclick=()=>openSlotModal(findSlot(b.dataset.editSlot)));qsa('[data-toggle-slot]').forEach(b=>b.onclick=()=>toggleSlot(findSlot(b.dataset.toggleSlot)));qsa('[data-delete-slot]').forEach(b=>b.onclick=()=>deleteSlot(findSlot(b.dataset.deleteSlot)));qsa('[data-change-slot]').forEach(b=>b.onclick=()=>openChangeNotice(findSlot(b.dataset.changeSlot)));qsa('[data-send-slot]').forEach(b=>b.onclick=()=>sendConfirmation(findSlot(b.dataset.sendSlot)));qsa('[data-orientation-slot]').forEach(b=>b.onclick=()=>openOrientation(findSlot(b.dataset.orientationSlot)));qsa('[data-custom-message-slot]').forEach(b=>b.onclick=()=>openCustomMessages(findSlot(b.dataset.customMessageSlot)));qsa('[data-wa-presence]').forEach(b=>b.onclick=()=>{const[id,bid]=b.dataset.waPresence.split('|');sendPresence(findSlot(id),findBooking(id,bid))});qsa('[data-attendance]').forEach(b=>b.onclick=()=>markAttendance(b.dataset.booking,b.dataset.attendance));qsa('[data-cancel-booking]').forEach(b=>b.onclick=()=>cancelBooking(b.dataset.cancelBooking));qsa('[data-edit-booking]').forEach(b=>b.onclick=()=>openEditBooking(b.dataset.editBooking));qsa('[data-edit-course]').forEach(b=>b.onclick=()=>openCourseModal(findCourse(b.dataset.editCourse)));qsa('[data-manage-course]').forEach(b=>b.onclick=()=>openCourseManagement(findCourse(b.dataset.manageCourse)));qsa('[data-close-modal]').forEach(b=>b.onclick=closeModals);$('opSlotForm')?.addEventListener('submit',saveSlot);$('opCourseForm')?.addEventListener('submit',saveCourse);$('opClientForm')?.addEventListener('submit',saveClient);$('opCustomMessageForm')?.addEventListener('submit',saveCustomMessage);$('opMessageCampaignSelect')?.addEventListener('change',()=>selectComposerCampaign($('opMessageCampaignSelect').value));$('opNewCustomMessage')?.addEventListener('click',()=>selectComposerCampaign(''));['opMessageTemplate','opMessageMeetLink'].forEach(id=>$(id)?.addEventListener('input',updateComposerPreview));$('opMessageFile')?.addEventListener('change',updateComposerFileStatus);$('opCourseClient')?.addEventListener('change',updateCourseClientHint);$('opSelectAllOrientation')?.addEventListener('click',()=>selectOrientationVisible(true));$('opClearOrientation')?.addEventListener('click',()=>selectOrientationVisible(false));$('opSendOrientation')?.addEventListener('click',sendOrientationSelected);$('opMeetLink')?.addEventListener('input',updateOrientationPreview)}
function findSlot(id){return state.slots.find(s=>String(s.id)===String(id))}
function findBooking(slotId,bid){return findSlot(slotId)?.bookings.find(b=>String(b.id)===String(bid))}
function findCourse(id){return state.courses.find(c=>String(c.id)===String(id))}
function findClient(id){return state.clients.find(customer=>String(customer.id)===String(id))}
function showFeedback(type,msg){const box=$('opFeedback');if(!box){alert(msg);return}box.className='op-feedback show '+type;box.textContent=msg;box.scrollIntoView({behavior:'smooth',block:'nearest'})}
async function refresh(){try{await load();render();showFeedback('success','Painel atualizado.')}catch(e){showFeedback('error',e.message)}}
function closeModals(){qsa('.op-modal').forEach(m=>m.classList.remove('show'));state.editingSlot=null;state.editingCourse=null;state.editingClient=null;state.orientationSlot=null;state.orientationCampaign=null;state.customMessageSlot=null;state.composerCampaign=null;state.messageLoadGeneration++}
function openSlotModal(slot=null){state.editingSlot=slot;$('opSlotTitle').textContent=slot?'Editar turma':'Nova turma';$('opSlotId').value=slot?.id||'';$('opSlotCourse').value=slot?.course_id||defaultCourseId();$('opSlotDate').value=slot?.date||today();$('opSlotTime').value=slot?.time||'10:00';$('opSlotCapacity').value=slot?.capacity||20;$('opSlotOpen').value=slot?.blocked?'false':'true';$('opSlotModal').classList.add('show')}
async function saveSlot(ev){ev.preventDefault();try{const id=$('opSlotId').value;const payload={p_session_token:token(),p_slot_date:$('opSlotDate').value,p_slot_time:$('opSlotTime').value,p_capacity:Number($('opSlotCapacity').value),p_is_open:$('opSlotOpen').value==='true',p_course_id:$('opSlotCourse').value||defaultCourseId()};if(id)await rpc('training_admin_update_slot',{...payload,p_slot_id:id});else await rpc('training_admin_create_custom_slot',payload);closeModals();await load();render();showFeedback('success',id?'Turma atualizada.':'Turma criada.')}catch(e){alert(e.message)}}
function openClientModal(customer=null){
  state.editingClient=customer;$('opClientTitle').textContent=customer?'Editar cliente':'Novo cliente';$('opClientId').value=customer?.id||'';$('opClientName').value=customer?.name||'';$('opClientActive').value=customer?.is_active===false?'false':'true';$('opClientModal').classList.add('show');
}
function lockFormModal(modal,locked,previous=[]){
  if(locked){const saved=qsa('button,input,select,textarea',modal).map(control=>({control,disabled:control.disabled}));saved.forEach(({control})=>control.disabled=true);return saved}
  previous.forEach(({control,disabled})=>control.disabled=disabled);return previous;
}
async function saveClient(ev){
  ev.preventDefault();const button=ev.currentTarget.querySelector('button[type="submit"]');if(button.disabled)return;
  let saved=false,controls=[];
  try{
    const name=$('opClientName').value.trim();if(name.length<2)throw new Error('Informe o nome do cliente.');
    const payload={p_session_token:token(),p_client_id:$('opClientId').value||null,p_name:name,p_is_active:$('opClientActive').value==='true'};
    controls=lockFormModal($('opClientModal'),true);
    const response=await rpc('training_admin_save_client',payload),result=typeof response==='string'?JSON.parse(response):response;
    if(result?.success===false)throw new Error(result.message||'Não foi possível salvar o cliente.');
    saved=true;closeModals();await load();render();showFeedback('success','Cliente salvo.');
  }catch(e){if(saved)showFeedback('error','O cliente foi salvo, mas não foi possível atualizar o painel. Clique em Atualizar.');else alert(e.message)}finally{lockFormModal($('opClientModal'),false,controls)}
}
function updateCourseClientHint(){
  const selected=findClient($('opCourseClient')?.value),original=state.editingCourse?clientForCourse(state.editingCourse.id):null;
  $('opCourseClientHint').textContent=!selected?'Escolha o cliente deste curso.':selected.is_active===false?'Este cliente está inativo. O vínculo atual será mantido; novos cursos exigem um cliente ativo.':original&&String(original.id)!==String(selected.id)?'Ao salvar, este curso passará ao cliente selecionado. O sistema preservará os vínculos e bloqueará mudanças incompatíveis com unificações anteriores.':'O curso e sua mensagem de WhatsApp ficarão organizados dentro deste cliente.';
}
function openCourseModal(course=null,contextClientId=''){
  const active=state.clients.filter(customer=>customer.is_active!==false),original=course?clientForCourse(course.id):null;
  if(!course&&!active.length)return alert('Cadastre ou ative um cliente antes de criar um curso.');
  const context=findClient(contextClientId);
  if(!course&&context?.is_active===false)return alert('Ative este cliente antes de criar um curso para ele.');
  state.editingCourse=course;
  const selected=course?original?.id||'':context?.id||(active.length===1?active[0].id:'');
  $('opCourseClient').innerHTML='<option value="">Selecione um cliente</option>'+state.clients.map(customer=>`<option value="${esc(customer.id)}" ${customer.is_active===false&&String(original?.id)!==String(customer.id)?'disabled':''}>${esc(customer.name)}${customer.is_active===false?' (Inativo)':''}</option>`).join('');
  $('opCourseClient').value=selected;
  $('opCourseTitle').textContent=course?'Editar curso':'Novo curso';$('opCourseId').value=course?.id||'';$('opCourseName').value=course?.name||'';$('opCourseDescription').value=course?.description||'';$('opCourseDuration').value=course?.default_duration_minutes||120;$('opCourseExam').value=course?.exam_duration_minutes||15;$('opCourseActive').value=course?.is_active===false?'false':'true';$('opCourseWhatsApp').value=messages.templateFor(course);updateCourseClientHint();$('opCourseModal').classList.add('show');
}
async function saveCourse(ev){
  ev.preventDefault();const button=ev.currentTarget.querySelector('button[type="submit"]');if(button.disabled)return;
  let saved=false,controls=[];
  try{
    const customer=findClient($('opCourseClient').value),original=state.editingCourse?clientForCourse(state.editingCourse.id):null;
    if(!customer)throw new Error('Selecione o cliente deste curso.');
    if(customer.is_active===false&&(!state.editingCourse||String(original?.id)!==String(customer.id)))throw new Error('Selecione um cliente ativo para cadastrar ou transferir o curso.');
    const template=$('opCourseWhatsApp').value.trim();messages.validate(template);
    const payload={p_session_token:token(),p_client_id:customer.id,p_course_id:$('opCourseId').value||null,p_name:$('opCourseName').value.trim(),p_description:$('opCourseDescription').value.trim(),p_default_duration_minutes:Number($('opCourseDuration').value),p_exam_duration_minutes:Number($('opCourseExam').value),p_is_active:$('opCourseActive').value==='true',p_whatsapp_template:template||null};
    controls=lockFormModal($('opCourseModal'),true);
    const response=await rpc('training_admin_save_course_for_client',payload),result=typeof response==='string'?JSON.parse(response):response;
    if(result?.success===false)throw new Error(result.message||'Não foi possível salvar o curso.');
    saved=true;closeModals();await load();render();showFeedback('success','Curso e mensagem salvos.');
  }catch(e){if(saved)showFeedback('error','O curso foi salvo, mas não foi possível atualizar o painel. Clique em Atualizar.');else alert(e.message)}finally{lockFormModal($('opCourseModal'),false,controls)}
}

function managementCounts(value){
  const counts=value?.counts||value||{};
  const labels=[['slots','Turmas'],['active_bookings','Inscrições ativas'],['total_bookings','Inscrições no histórico'],['exam_batches','Provas'],['question_banks','Sondagens'],['drafts','Rascunhos']];
  return `<div class="op-grid">${labels.map(([key,label])=>`<div class="op-course"><small>${label}</small><strong>${Number.isFinite(Number(counts[key]))&&counts[key]!==null?Number(counts[key]):'—'}</strong></div>`).join('')}</div>`;
}
function managementDates(value){
  const dates=value?.slots_preview||value?.slot_dates||value?.dates||[];
  if(!Array.isArray(dates)||!dates.length)return'';
  return dates.slice(0,8).map(item=>typeof item==='string'?esc(item):`${esc(fmtDateBR(item.slot_date||item.date))}${item.slot_time||item.time?' às '+esc(normTime(item.slot_time||item.time)):''}`).join(' • ');
}
function managementMessageLabel(value){
  const flag=typeof value?.has_custom_message==='boolean'?value.has_custom_message:typeof value?.custom_message==='boolean'?value.custom_message:typeof value?.has_custom_whatsapp_template==='boolean'?value.has_custom_whatsapp_template:null;
  return flag===null?'Não informado':flag?'Sim':'Não';
}
function managementMessageAction(target){
  return target?.message_action==='copy_source_to_empty_target'?'A mensagem personalizada deste cadastro será copiada para o curso mantido, que ainda não tem texto personalizado.':'A configuração de WhatsApp do curso mantido será preservada, sem substituir seu texto.';
}
async function openCourseManagement(course){
  if(!course)return;
  $('opCourseManagementModal')?.remove();
  const modal=document.createElement('div');modal.className='op-modal show';modal.id='opCourseManagementModal';modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-labelledby','opCourseManagementTitle');
  modal.innerHTML=`<div class="op-modal-card"><div class="op-modal-head"><div><h3 id="opCourseManagementTitle">Excluir ou unificar curso</h3><p>${esc(course.name)}<br><small>${esc(course.slug||'')}</small></p></div><button class="op-btn" id="opCloseCourseManagement" type="button">Fechar</button></div><div id="opCourseManagementBody"><p role="status">Conferindo turmas, inscrições e histórico deste cadastro...</p></div></div>`;
  document.body.appendChild(modal);
  const close=()=>modal.remove();$('opCloseCourseManagement').onclick=close;
  try{
    const response=await rpc('training_admin_course_management_preview',{p_session_token:token(),p_course_id:course.id});
    if(!modal.isConnected)return;
    const preview=typeof response==='string'?JSON.parse(response):response;
    const source=preview?.source||preview?.course||course;
    const sourceId=String(source.id||course.id);
    if(sourceId!==String(course.id))throw new Error('O cadastro retornado não corresponde ao curso selecionado. Feche e tente novamente.');
    const targets=Array.isArray(preview?.targets)?preview.targets.filter(target=>target&&String(target.id||target.course_id)!==String(course.id)):[];
    const canDelete=preview?.can_delete===true,canMerge=preview?.can_merge===true;
    const reason=String(preview?.merge_reason||preview?.reason||'');
    const deleteReason=String(preview?.delete_reason||'');
    $('opCourseManagementBody').innerHTML=`<div id="opCourseManagementFeedback" role="alert" class="op-feedback"></div><p><strong>Cadastro selecionado:</strong> ${esc(source.name||course.name)}<br><small>${esc(source.slug||course.slug||'')}</small><br><small>WhatsApp personalizado: ${managementMessageLabel(source)}</small></p>${managementCounts(source.counts?source:preview.counts?preview:source)}${managementDates(source)?`<p><strong>Turmas deste cadastro:</strong> ${managementDates(source)}</p>`:''}<section class="op-card" style="margin-top:14px;border:1px solid #eee8df"><h4>Excluir curso vazio</h4><p>${canDelete?'Este cadastro não possui turmas, inscrições ou avaliações vinculadas e pode ser excluído.':esc(deleteReason||'A exclusão está bloqueada para preservar as turmas, inscrições e o histórico deste curso.')}</p>${canDelete?`<label class="op-select-row"><input type="checkbox" id="opDeleteCourseReviewed"><div>Confirmo a exclusão definitiva somente de <strong>${esc(source.name||course.name)}</strong><small>${esc(source.slug||course.slug||'')}</small></div></label>`:''}<button class="op-btn danger" id="opDeleteEmptyCourse" type="button" disabled>Excluir curso vazio</button></section><section class="op-card" style="border:1px solid #eee8df"><h4>Unificar cadastros duplicados</h4><p>Escolha qual cadastro do mesmo curso será mantido. As turmas e inscrições serão reunidas nele, preservando os identificadores e registros. O cadastro selecionado acima ficará arquivado. A configuração de WhatsApp será conferida para preservar a mensagem personalizada.</p>${reason?`<p>${esc(reason)}</p>`:''}<div id="opCourseMergeTargets">${canMerge&&targets.length?targets.map((target,index)=>`<label class="op-select-row"><input type="radio" name="opMergeTarget" value="${esc(target.id||target.course_id)}" id="opMergeTarget${index}" ${target.can_merge===true?'':'disabled'}><div><b>Manter: ${esc(target.name||course.name)}</b><span>${esc(target.slug||'')}</span><span>WhatsApp personalizado: ${managementMessageLabel(target)}</span><span>${esc(String(target.active_bookings??target.counts?.active_bookings??'—'))} inscrições ativas • ${esc(String(target.slots??target.counts?.slots??'—'))} turmas</span>${managementDates(target)?`<span>${managementDates(target)}</span>`:''}${target.can_merge===true?`<span>${esc(managementMessageAction(target))}</span>`:''}${target.can_merge!==true?`<span>${esc(target.reason||'Este cadastro não está disponível para unificação.')}</span>`:''}</div></label>`).join(''):'<p>Nenhum cadastro duplicado compatível está disponível para unificação.</p>'}</div><p id="opCourseMergeSummary" class="op-orientation-selection" aria-live="polite"></p>${canMerge&&targets.length?'<label class="op-select-row"><input type="checkbox" id="opMergeCourseReviewed" disabled><div>Revisei o cadastro que será mantido e confirmo a transferência das turmas e inscrições.</div></label>':''}<button class="op-btn danger" id="opMergeCourses" type="button" disabled>Unificar cadastros</button></section>`;
    let targetId='',busy=false;
    const report=message=>{const box=$('opCourseManagementFeedback');box.className='op-feedback show error';box.textContent=message;box.scrollIntoView({block:'nearest'})};
    const updateActions=()=>{
      $('opDeleteEmptyCourse').disabled=busy||!canDelete||!$('opDeleteCourseReviewed')?.checked;
      $('opMergeCourses').disabled=busy||!canMerge||!targetId||!$('opMergeCourseReviewed')?.checked;
    };
    const lock=value=>{busy=value;modal.querySelectorAll('button,input,select').forEach(control=>control.disabled=value);if(!value){qsa('input[name="opMergeTarget"]',modal).forEach(radio=>{radio.disabled=targets.find(target=>String(target.id||target.course_id)===radio.value)?.can_merge!==true});if($('opMergeCourseReviewed'))$('opMergeCourseReviewed').disabled=!targetId;updateActions()}};
    $('opDeleteCourseReviewed')?.addEventListener('change',updateActions);
    qsa('input[name="opMergeTarget"]',modal).forEach(radio=>radio.onchange=()=>{
      targetId=radio.value;
      const target=targets.find(item=>String(item.id||item.course_id)===targetId);
      if(!target||target.can_merge!==true){targetId='';updateActions();return}
      $('opMergeCourseReviewed').disabled=false;$('opMergeCourseReviewed').checked=false;
      $('opCourseMergeSummary').textContent=`Será mantido: ${target.name||course.name} (${target.slug||targetId}). Será arquivado: ${source.name||course.name} (${source.slug||course.slug||course.id}). ${managementMessageAction(target)}`;
      updateActions();
    });
    $('opMergeCourseReviewed')?.addEventListener('change',updateActions);
    $('opDeleteEmptyCourse').onclick=async()=>{
      if(busy||!canDelete||!$('opDeleteCourseReviewed')?.checked)return;
      lock(true);
      try{const response=await rpc('training_admin_delete_empty_course',{p_session_token:token(),p_course_id:course.id});const result=typeof response==='string'?JSON.parse(response):response;if(result?.success===false)throw new Error(result.message||'Não foi possível excluir este curso.');close();if(state.courseFilter===course.id)state.courseFilter='all';await load();render();showFeedback('success',`Curso vazio excluído: ${source.name||course.name}.`)}catch(e){if(modal.isConnected){lock(false);report(e.message||'Não foi possível excluir este curso.')}else showFeedback('error','O curso foi excluído, mas não foi possível atualizar o painel. Clique em Atualizar.')} 
    };
    $('opMergeCourses').onclick=async()=>{
      if(busy||!canMerge||!targetId||!$('opMergeCourseReviewed')?.checked)return;
      const target=targets.find(item=>String(item.id||item.course_id)===targetId);if(!target||target.can_merge!==true)return;
      lock(true);
      try{const response=await rpc('training_admin_merge_duplicate_course',{p_session_token:token(),p_source_course_id:course.id,p_target_course_id:targetId});const result=typeof response==='string'?JSON.parse(response):response;if(result?.success===false)throw new Error(result.message||'Não foi possível unificar estes cadastros.');close();state.courseFilter=targetId;await load();render();showFeedback('success',`Cadastros unificados. Curso mantido: ${target.name||course.name}.`)}catch(e){if(modal.isConnected){lock(false);report(e.message||'Não foi possível unificar estes cadastros.')}else showFeedback('error','Os cadastros foram unificados, mas não foi possível atualizar o painel. Clique em Atualizar.')} 
    };
    updateActions();
  }catch(e){if(modal.isConnected)$('opCourseManagementBody').innerHTML=`<div class="op-feedback show error" role="alert">${esc(e.message||'Não foi possível conferir este cadastro.')}</div>`}
}

function toggleExpand(id){state.expanded.has(id)?state.expanded.delete(id):state.expanded.add(id);render()}
async function toggleSlot(slot){if(!slot)return;try{if(slot.blocked)await rpc('training_admin_open_slot',{p_session_token:token(),p_slot_id:slot.id});else await rpc('training_admin_close_slot',{p_session_token:token(),p_slot_id:slot.id});await load();render();showFeedback('success',slot.blocked?'Turma reaberta.':'Turma fechada.')}catch(e){showFeedback('error',e.message)}}
async function deleteSlot(slot){if(!slot)return;if(!confirm(`Excluir a turma ${slot.courseName} de ${fmtDateBR(slot.date)} às ${slot.time}?\n\nSe houver inscritos ativos, o sistema vai bloquear a exclusão para preservar o histórico.`))return;try{await rpc('training_admin_delete_slot',{p_session_token:token(),p_slot_id:slot.id});state.expanded.delete(slot.id);await load();render();showFeedback('success','Turma excluída.')}catch(e){showFeedback('error',e.message||'Não foi possível excluir a turma.')}}
async function markAttendance(bid,status){try{await rpc('training_admin_mark_attendance',{p_session_token:token(),p_booking_id:bid,p_attendance_status:status});await load();render();showFeedback('success','Presença atualizada.')}catch(e){showFeedback('error',e.message)}}
async function cancelBooking(bid){if(!confirm('Cancelar este inscrito? O registro fica preservado no histórico.'))return;try{await rpc('training_admin_cancel_booking',{p_session_token:token(),p_booking_id:bid});await load();render();showFeedback('success','Inscrição cancelada.')}catch(e){showFeedback('error',e.message)}}
function openEditBooking(key){
  const parts=String(key||'').split('|'),slot=findSlot(parts[0]),b=findBooking(parts[0],parts[1]);
  if(!slot||!b)return showFeedback('error','Inscrito não localizado.');
  document.getElementById('opBookingEditModal')?.remove();
  const modal=document.createElement('div');
  modal.className='op-modal show';modal.id='opBookingEditModal';
  modal.innerHTML=`<div class="op-modal-card"><div class="op-modal-head"><div><h3>Editar inscrito</h3><p style="margin:5px 0 0;color:#6e727a;font-size:13px">${esc(slot.courseName)} • ${esc(fmtDateBR(slot.date))} às ${esc(slot.time)}</p></div><button class="op-btn" id="opCloseBookingEdit" type="button">Fechar</button></div><form id="opBookingEditForm"><div class="op-grid"><div class="op-field"><label>Nome</label><input id="opEditName" value="${esc(bName(b))}" required></div><div class="op-field"><label>Cargo</label><input id="opEditRole" value="${esc(bRole(b))}"></div><div class="op-field"><label>E-mail</label><input id="opEditEmail" type="email" value="${esc(bEmail(b))}" required></div><div class="op-field"><label>Telefone</label><input id="opEditPhone" type="tel" value="${esc(bPhone(b))}" required></div><div class="op-field"><label>Loja</label><input id="opEditStore" value="${esc(bStore(b))}" required></div><div class="op-field"><label>Cidade</label><input id="opEditCity" value="${esc(bCity(b))}" required></div></div><div class="op-actions" style="margin-top:16px;justify-content:flex-end"><button class="op-btn" id="opCancelBookingEdit" type="button">Cancelar</button><button class="op-btn dark" type="submit">Salvar alterações</button></div></form></div>`;
  document.body.appendChild(modal);
  const close=()=>modal.remove();
  $('opCloseBookingEdit').onclick=close;$('opCancelBookingEdit').onclick=close;
  $('opBookingEditForm').onsubmit=async ev=>{
    ev.preventDefault();
    const btn=ev.currentTarget.querySelector('button[type="submit"]');btn.disabled=true;btn.textContent='Salvando...';
    try{
      await rpc('training_admin_update_booking',{
        p_session_token:token(),p_booking_id:b.id,
        p_name:$('opEditName').value.trim(),p_email:$('opEditEmail').value.trim(),
        p_phone:$('opEditPhone').value.trim(),p_role:$('opEditRole').value.trim(),
        p_store:$('opEditStore').value.trim(),p_city:$('opEditCity').value.trim(),
        p_slot_date:null,p_slot_time:null
      });
      close();await load();state.expanded.add(slot.id);render();showFeedback('success','Dados do inscrito atualizados.');
    }catch(e){alert(e.message);btn.disabled=false;btn.textContent='Salvar alterações'}
  };
}
function whatsappUrl(phone,msg){return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`}
function dispatchFor(slotId,bookingId,kind){return state.whatsappDispatches.find(d=>String(d.slot_id)===String(slotId)&&String(d.booking_id)===String(bookingId)&&d.message_kind===kind)}
async function markWhatsAppSent(slot,b,kind){
  const result=await rpc('training_admin_mark_whatsapp_sent',{p_session_token:token(),p_slot_id:slot.id,p_booking_id:b.id,p_message_kind:kind});
  const row=typeof result==='string'?JSON.parse(result):result;
  state.whatsappDispatches=state.whatsappDispatches.filter(d=>!(String(d.slot_id)===String(slot.id)&&String(d.booking_id)===String(b.id)&&d.message_kind===kind));
  state.whatsappDispatches.push(row);
  if(kind===orientationKind()&&state.orientationSlot?.id===slot.id){state.orientationSelected.delete(String(b.id));renderOrientationParticipants(slot);}
}
function showWhatsAppQueue(title,items){
  items=(items||[]).filter(x=>x&&x.url);
  if(!items.length)return showFeedback('error','Nenhum WhatsApp válido para envio.');
  let idx=0;const opened=new Set();
  document.getElementById('opWhatsQueueModal')?.remove();
  const modal=document.createElement('div');modal.className='op-modal show';modal.id='opWhatsQueueModal';document.body.appendChild(modal);
  function draw(){
    if(idx>=items.length){modal.remove();showFeedback('success',`Fila finalizada. WhatsApps abertos: ${opened.size}. Os envios confirmados foram registrados.`);return}
    const item=items[idx];
    modal.innerHTML=`<div class="op-modal-card"><div class="op-modal-head"><div><h3>${esc(title)}</h3><p class="op-queue-counter">${idx+1} de ${items.length} • ${opened.size} aberto(s)</p></div><button class="op-btn" id="opCloseQueue" type="button">Fechar</button></div><div class="op-queue-item"><b>${esc(item.name||'Participante')}</b><br><span style="color:#6e727a;font-size:12px">${esc(item.phoneLabel||'')}</span></div>${item.onSent?'<p>Depois de enviar no WhatsApp, volte aqui e marque como enviado. Abrir a janela não confirma o envio.</p>':''}<div class="op-actions"><button class="op-btn dark" id="opOpenCurrentWhats" type="button">Abrir WhatsApp deste</button>${item.onSent?`<button class="op-btn success" id="opMarkCurrentSent" type="button" ${opened.has(idx)?'':'disabled'}>Marcar como enviado e próximo</button>`:''}<button class="op-btn" id="opCopyCurrentWhats" type="button">Copiar mensagem</button><button class="op-btn" id="opSkipCurrentWhats" type="button">Pular</button></div><div class="op-queue-msg">${esc(item.msg||'')}</div>${item.attachment?attachmentMarkup(item.attachment)+'<p>O arquivo será incluído por link. Quem tiver o link poderá abrir o arquivo. Para enviar como anexo, baixe e adicione no WhatsApp.</p>':''}</div>`;
    $('opCloseQueue').onclick=()=>modal.remove();
    $('opOpenCurrentWhats').onclick=async()=>{
      window.open(item.url,'_blank','noopener');opened.add(idx);
      if(typeof item.onOpen==='function'){try{await item.onOpen()}catch(e){showFeedback('error',e.message||'Não foi possível registrar o aviso.');return}}
      if(!item.onSent)idx++;draw();
    };
    if(item.onSent)$('opMarkCurrentSent').onclick=async()=>{
      const buttons=Array.from(modal.querySelectorAll('button'));buttons.forEach(button=>button.disabled=true);
      try{await item.onSent();idx++;draw()}catch(e){buttons.forEach(button=>button.disabled=false);showFeedback('error',e.message||'Não foi possível registrar o envio.');}
    };
    $('opCopyCurrentWhats').onclick=()=>navigator.clipboard?.writeText(item.msg||'').then(()=>showFeedback('success','Mensagem copiada.')).catch(()=>alert(item.msg||''));
    $('opSkipCurrentWhats').onclick=()=>{idx++;draw()};
  }
  draw();showFeedback('success',`Fila preparada com ${items.length} WhatsApp(s).`);
}
function slotChangeMsg(alert,p){
  const oldDate=fmtDateBR(alert.old_slot_date),newDate=fmtDateBR(alert.new_slot_date);
  const oldTime=normTime(alert.old_slot_time),newTime=normTime(alert.new_slot_time);
  const course=alert.new_course_name||alert.old_course_name||'treinamento';
  return `Olá, ${p.name||'participante'}. Tudo bem?

Passando para informar uma alteração na sua turma do treinamento ${course}.

A turma estava programada para ${oldDate} às ${oldTime} e foi alterada para ${newDate} às ${newTime}.

Sua inscrição permanece confirmada normalmente. Por favor, considere a nova data e o novo horário.

Qualquer dúvida ou dificuldade por causa da alteração, me avise por aqui.

Obrigado.`;
}
function openChangeNotice(slot){
  if(!slot)return;
  const alertData=changeAlertForSlot(slot.id);
  if(!alertData)return showFeedback('success','Não há alteração pendente para esta turma.');
  const participants=(alertData.participants||[]).filter(p=>!p.notified_at);
  const items=participants.map(p=>{
    const phone=brPhone(p.phone);
    const msg=slotChangeMsg(alertData,p);
    return phone?{
      name:p.name||'Participante',
      phoneLabel:p.phone||'',
      msg,
      url:whatsappUrl(phone,msg),
      onOpen:async()=>{
        await rpc('training_admin_mark_slot_change_notified',{
          p_session_token:token(),
          p_event_id:alertData.event_id,
          p_booking_id:p.booking_id
        });
      }
    }:null;
  }).filter(Boolean);
  if(!items.length)return showFeedback('error','Os participantes pendentes não possuem telefone válido.');
  showWhatsAppQueue('Aviso de alteração da turma',items);
}
function presenceMsg(slot,b){return `Olá, ${bName(b)}! Tudo bem?\n\nConfirme sua presença no treinamento ${slot.courseName} de ${fmtDateBR(slot.date)} às ${slot.time}.\n\nClique aqui para confirmar:\n${presenceUrl(b)}\n\nObrigado.`}
function sendPresence(slot,b){if(!slot||!b)return;const phone=brPhone(bPhone(b));if(!phone)return showFeedback('error','Telefone do participante não localizado.');const msg=presenceMsg(slot,b);showWhatsAppQueue('WhatsApp presença',[{name:bName(b),phoneLabel:bPhone(b),msg,url:whatsappUrl(phone,msg),onSent:()=>markWhatsAppSent(slot,b,'presence')}])}
function presenceReminderMsg(slot,b){const customerName=clientForCourse(slot.course_id)?.name||'';const promotion=customerName?`promovido pelo ${customerName}`:'organizado pela equipe responsável';return `Prezado(a) ${bName(b)}, tudo bem?

Conforme a sua inscrição no treinamento ${slot.courseName}, ${promotion}, identificamos que a sua presença ainda não foi confirmada.

Para fazer parte desta turma, é necessário acessar o link abaixo e confirmar a sua participação:

${presenceUrl(b)}

Turma: ${fmtDateBR(slot.date)} às ${slot.time}.

A sua confirmação é importante para a organização da turma e para a preparação do treinamento.

O link de acesso ao treinamento será enviado aproximadamente 30 minutos antes do início aos participantes confirmados.

Agradecemos a atenção e contamos com a sua participação.

${customerName||'Organização do treinamento'}`}
function sendConfirmation(slot){if(!slot)return;const eligible=slot.bookings.filter(b=>aStatus(b)==='pending'&&brPhone(bPhone(b))&&presenceUrl(b)&&!dispatchFor(slot.id,b.id,'confirmation'));if(!eligible.length)return showFeedback('success','Nenhum participante pendente de confirmação sem envio registrado. Os botões individuais permitem reenviar.');const items=eligible.map(b=>{const msg=presenceReminderMsg(slot,b);return{name:bName(b),phoneLabel:bPhone(b),msg,url:whatsappUrl(brPhone(bPhone(b)),msg),onSent:()=>markWhatsAppSent(slot,b,'confirmation')}});showWhatsAppQueue('2ª confirmação — somente pendentes',items)}
function orientationText(name,slot,meet){
  if(state.orientationCampaign)return campaignText(state.orientationCampaign,name,slot,meet);
  const course=findCourse(slot.course_id)||{slug:slot.raw?.courseSlug||slot.raw?.course_slug};
  return messages.render(messages.templateFor(course),{nome:name,curso:slot.courseName,data:fmtDateBR(slot.date),horario:slot.time,link_reuniao:meet});
}
function updateOrientationPreview(){
  const slot=state.orientationSlot;if(!slot)return;
  try{$('opOrientationPreview').textContent=orientationText('[Nome do participante]',slot,$('opMeetLink').value.trim()||'[Link da reunião]')}catch(e){$('opOrientationPreview').textContent=e.message}
}
function orientationVisible(slot,b){
  const sent=Boolean(dispatchFor(slot.id,b.id,orientationKind()));
  return state.orientationFilter==='all'||(state.orientationFilter==='sent'?sent:!sent);
}
function orientationDefaults(slot){
  state.orientationSelected=new Set(slot.bookings.filter(b=>orientationVisible(slot,b)&&brPhone(bPhone(b))&&['confirmed','present'].includes(aStatus(b))&&!dispatchFor(slot.id,b.id,orientationKind())).map(b=>String(b.id)));
}
function selectOrientationVisible(selected){
  const slot=state.orientationSlot;if(!slot)return;
  slot.bookings.filter(b=>orientationVisible(slot,b)).forEach(b=>{const id=String(b.id);if(selected&&brPhone(bPhone(b)))state.orientationSelected.add(id);else state.orientationSelected.delete(id)});
  renderOrientationParticipants(slot);
}
function orientationSelectionCount(slot){
  const visible=slot.bookings.filter(b=>orientationVisible(slot,b));
  const selected=visible.filter(b=>state.orientationSelected.has(String(b.id))).length;
  $('opOrientationSelection').textContent=`${selected} selecionado(s) de ${visible.length} neste filtro. Já enviados podem ser selecionados para reenvio.`;
}
function renderOrientationParticipants(slot){
  const sentCount=slot.bookings.filter(b=>dispatchFor(slot.id,b.id,orientationKind())).length;
  const filters=[['unsent','Não enviados',slot.bookings.length-sentCount],['sent','Já enviados',sentCount],['all','Todos',slot.bookings.length]];
  $('opOrientationFilters').innerHTML=filters.map(([value,label,count])=>`<button type="button" class="op-btn ${state.orientationFilter===value?'active':''}" data-orientation-filter="${value}" aria-pressed="${state.orientationFilter===value}">${label} (${count})</button>`).join('');
  qsa('[data-orientation-filter]').forEach(button=>button.onclick=()=>{state.orientationFilter=button.dataset.orientationFilter;orientationDefaults(slot);renderOrientationParticipants(slot)});
  $('opOrientationList').innerHTML=slot.bookings.length?slot.bookings.map(b=>{
    const sent=dispatchFor(slot.id,b.id,orientationKind()),visible=orientationVisible(slot,b);
    const checked=visible&&state.orientationSelected.has(String(b.id));
    const sentLabel=sent?'Envio registrado em '+new Date(sent.sent_at).toLocaleString('pt-BR'):'Ainda não enviado';
    return `<label class="op-select-row" ${visible?'':'hidden'}><input class="op-orient-check" type="checkbox" value="${esc(b.id)}" ${checked?'checked':''}><div><b>${esc(bName(b))}</b><span>${esc(bEmail(b)||'-')}</span><span class="op-dispatch-status">${esc(sentLabel)}</span></div><div>${esc(bRole(b)||'-')}</div><div><b>${esc(bStore(b)||'-')}</b><span>${esc(bCity(b)||'')}</span></div><div>${brPhone(bPhone(b))?esc(bPhone(b)):'Sem telefone'}<span>${esc(statusLabel(aStatus(b)))}</span></div></label>`;
  }).join(''):'<div class="op-empty">Sem inscritos ativos nesta turma.</div>';
  qsa('.op-orient-check').forEach(box=>box.onchange=()=>{if(box.checked)state.orientationSelected.add(box.value);else state.orientationSelected.delete(box.value);orientationSelectionCount(slot)});
  if(slot.bookings.length&&!slot.bookings.some(b=>orientationVisible(slot,b)))$('opOrientationList').insertAdjacentHTML('beforeend','<div class="op-empty">Nenhum participante neste filtro.</div>');
  orientationSelectionCount(slot);
}
function openOrientation(slot){
  if(!slot)return;state.orientationSlot=slot;state.orientationCampaign=null;state.orientationFilter='unsent';orientationDefaults(slot);$('opOrientationTitle').textContent='WhatsApp orientação';$('opMeetLinkField').hidden=false;$('opOrientationAttachment').innerHTML='';
  $('opOrientationSub').textContent=`${slot.courseName} • ${fmtDateBR(slot.date)} às ${slot.time}. Selecionados: confirmados sem envio registrado.`;
  $('opMeetLink').value='';renderOrientationParticipants(slot);updateOrientationPreview();$('opOrientationModal').classList.add('show');
}
function sendOrientationSelected(){
  const slot=state.orientationSlot;if(!slot)return;const campaign=state.orientationCampaign,kind=orientationKind(),meet=($('opMeetLink')?.value||'').trim();
  const requiresMeet=!campaign||campaign.template.includes('{link_reuniao}');
  if(requiresMeet&&!meet)return alert('Informe o link da videochamada.');
  if(meet){try{const url=new URL(meet);if(!['https:','http:'].includes(url.protocol))throw new Error()}catch(_){return alert('Informe um link válido de videochamada, começando por https://.')}}
  const ids=qsa('.op-orient-check:checked').filter(c=>!c.closest('.op-select-row')?.hidden).map(c=>c.value);if(!ids.length)return alert('Selecione pelo menos um participante.');
  const withPhone=slot.bookings.filter(b=>ids.includes(String(b.id))&&brPhone(bPhone(b)));if(!withPhone.length)return alert('Nenhum selecionado possui telefone válido.');
  try{const items=withPhone.map(b=>{const msg=orientationText(bName(b),slot,meet);return{name:bName(b),phoneLabel:bPhone(b),msg,url:whatsappUrl(brPhone(bPhone(b)),msg),attachment:campaign?.attachment||null,onSent:()=>markWhatsAppSent(slot,b,kind)}});showWhatsAppQueue(campaign?campaign.title||'Mensagem personalizada':'WhatsApp orientação',items)}catch(e){alert(e.message)}
}

function exportExcel(){const rows=[['Curso','Data','Hora','Status turma','Capacidade','Inscritos','Vagas','Participante','Cargo','Telefone','Email','Loja','Cidade','Gerente','Telefone gerente','Presença']];filteredSlots().forEach(s=>{if(!s.bookings.length)rows.push([s.courseName,fmtDateBR(s.date),s.time,s.blocked?'Fechada':'Aberta',s.capacity,s.occupied,s.remaining,'','','','','','','','','']);s.bookings.forEach(b=>rows.push([s.courseName,fmtDateBR(s.date),s.time,s.blocked?'Fechada':'Aberta',s.capacity,s.occupied,s.remaining,bName(b),bRole(b),bPhone(b),bEmail(b),bStore(b),bCity(b),mName(b),mPhone(b),statusLabel(aStatus(b))]))});const html='<table>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</table>';const blob=new Blob(['\ufeff'+html],{type:'application/vnd.ms-excel'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='agenda_treinamentos.xls';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
async function start(){if(session.isLocked())return;const panel=$('panel-agenda');if(!panel||!token()||!client()){setTimeout(start,400);return}try{injectStyles();await load();render()}catch(e){showFeedback('error',e.message)}}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
