(function(){
  'use strict';
  const CONFIG=window.JORLAN_TRAINING_CONFIG||{};
  let sb=null, slots=[], catalog={clients:[]};
  function client(){if(!window.supabase||!CONFIG.SUPABASE_URL||!CONFIG.SUPABASE_ANON_KEY)return null;if(!sb)sb=window.supabase.createClient(CONFIG.SUPABASE_URL,CONFIG.SUPABASE_ANON_KEY);return sb;}
  async function rpc(name,params){const c=client();if(!c)throw new Error('Supabase não configurado.');const{data,error}=await c.rpc(name,params||{});if(error)throw new Error(error.message||'Erro na comunicação com o banco.');return data;}
  function esc(s){return String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));}
  function parseLocalDate(dateStr){const[y,m,d]=String(dateStr).split('-').map(Number);return new Date(y,m-1,d);}
  function formatShortDate(dateStr){return parseLocalDate(dateStr).toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric'});}
  function formatFullDate(dateStr){return parseLocalDate(dateStr).toLocaleDateString('pt-BR',{weekday:'long',day:'2-digit',month:'long',year:'numeric'});}
  function dateParts(dateStr){const d=parseLocalDate(dateStr);return{weekday:d.toLocaleDateString('pt-BR',{weekday:'short'}).replace('.',''),day:d.toLocaleDateString('pt-BR',{day:'2-digit'}),month:d.toLocaleDateString('pt-BR',{month:'short'}).replace('.','')};}
  function slotStatus(slot){if(slot.blocked)return '<span class="pill blocked">Fechada</span>';if(Number(slot.remaining)<=0)return '<span class="pill full">Lotada</span>';return `<span class="pill ok">${slot.remaining} vaga${Number(slot.remaining)===1?'':'s'}</span>`;}
  function selectedSlotId(){return new URLSearchParams(location.search).get('slot')||new URLSearchParams(location.search).get('slot_id')||'';}
  async function loadSlots(){slots=await rpc('training_get_open_slots',{});return Array.isArray(slots)?slots:[];}
  function ensureParticipantsModal(){let modal=document.getElementById('publicParticipantsModal');if(modal)return modal;modal=document.createElement('div');modal.id='publicParticipantsModal';modal.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.38);display:none;align-items:center;justify-content:center;padding:18px;z-index:9999';modal.innerHTML='<div style="width:min(100%,680px);max-height:88vh;overflow:auto;background:#fff;border-radius:24px;padding:22px;box-shadow:0 20px 60px rgba(0,0,0,.18)"><div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><div><h2 id="publicParticipantsTitle" style="margin:0 0 6px;font-size:28px">Inscritos</h2><p id="publicParticipantsSub" style="margin:0;color:#6e727a"></p></div><button type="button" class="btn ghost small" id="publicParticipantsClose">Fechar</button></div><div id="publicParticipantsBody" style="margin-top:18px"></div></div>';document.body.appendChild(modal);document.getElementById('publicParticipantsClose').onclick=()=>modal.style.display='none';modal.addEventListener('click',e=>{if(e.target===modal)modal.style.display='none'});return modal;}
  async function openParticipants(slotId,courseName,slotDate,slotTime){const modal=ensureParticipantsModal();const title=document.getElementById('publicParticipantsTitle');const sub=document.getElementById('publicParticipantsSub');const body=document.getElementById('publicParticipantsBody');title.textContent='Inscritos na turma';sub.textContent=`${courseName} • ${formatFullDate(slotDate)} • ${slotTime}`;body.innerHTML='<div class="loading">Carregando inscritos...</div>';modal.style.display='flex';try{const data=await rpc('training_get_public_slot_participants',{p_slot_id:slotId});const rows=Array.isArray(data)?data:[];if(!rows.length){body.innerHTML='<div class="empty">Ainda não há participantes inscritos nesta turma.</div>';return;}body.innerHTML='<div style="overflow:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th style="text-align:left;padding:10px;border-bottom:1px solid #ddd">Nome</th><th style="text-align:left;padding:10px;border-bottom:1px solid #ddd">Loja</th><th style="text-align:left;padding:10px;border-bottom:1px solid #ddd">Cargo</th></tr></thead><tbody>'+rows.map(p=>`<tr><td style="padding:10px;border-bottom:1px solid #eee"><strong>${esc(p.name||'-')}</strong></td><td style="padding:10px;border-bottom:1px solid #eee">${esc(p.store||'-')}</td><td style="padding:10px;border-bottom:1px solid #eee">${esc(p.role||'-')}</td></tr>`).join('')+'</tbody></table></div>';}catch(e){body.innerHTML=`<div class="empty">Não foi possível carregar os inscritos. ${esc(e.message)}</div>`;}}
  async function loadCatalog(){
    const raw=await rpc('training_get_client_catalog',{});
    const data=typeof raw==='string'?JSON.parse(raw):raw;
    catalog={clients:Array.isArray(data?.clients)?data.clients:[]};return catalog;
  }
  function clientLogo(item){
    const path=String(item.logo_path||'');
    return /^assets\/clientes\/[a-zA-Z0-9_./-]+\.(png|svg|webp)$/.test(path)?`<span class="client-logo"><img src="${esc(path)}" alt="${esc(item.name)}"></span>`:'';
  }
  function clientInitials(item){return String(item.name||'Cliente').trim().split(/\s+/).slice(0,2).map(word=>word[0]||'').join('').toUpperCase();}
  function slotClientMark(item){
    if(!item)return '';
    const logo=clientLogo(item);
    return `<span class="slot-client-mark" aria-label="Cliente: ${esc(item.name)}">${logo||`<span class="client-initials" title="${esc(item.name)}">${esc(clientInitials(item))}</span>`}</span>`;
  }
  function renderBookingBrand(owner,chosen){
    const brand=document.getElementById('registrationClientBrand');if(!brand)return;
    if(!owner){brand.innerHTML='<span>Inscrição no treinamento</span>';return;}
    brand.setAttribute('aria-label','Cliente do treinamento: '+owner.name);
    brand.href=`agendamento.html?client=${encodeURIComponent(owner.slug||owner.id)}&course=${encodeURIComponent(chosen.course_id)}`;
    brand.innerHTML=clientLogo(owner)||`<span class="client-initials" aria-hidden="true">${esc(clientInitials(owner))}</span><span>${esc(owner.name)}</span>`;
    document.title=`Confirmar inscrição | ${owner.name}`;
  }
  function adaptClientFields(form,owner){
    if(!owner||owner.slug==='grupo-jorlan')return;
    for(const [name,placeholder,max] of [['store','Nome da unidade ou loja',160],['city','Cidade',120],['role','Cargo do participante',120]]){
      const select=form.querySelector(`select[name="${name}"]`);if(!select)continue;
      const input=document.createElement('input');input.name=name;input.required=select.required;input.maxLength=max;input.placeholder=placeholder;select.replaceWith(input);
    }
    const manager=form.querySelector('[name="manager_role"]');if(manager){manager.required=false;manager.closest('label').hidden=true;}
  }
  function clientCard(item,link=true){
    const courses=(item.courses||[]).filter(c=>c.is_active!==false);
    const target=`agendamento.html?client=${encodeURIComponent(item.slug||item.id)}`;
    return `<article class="catalog-client" data-client-card="${esc(item.id)}"><span class="catalog-label">Cliente</span>${clientLogo(item)}<h2>${esc(item.name)}</h2><p>${courses.length} curso${courses.length===1?'':'s'} cadastrado${courses.length===1?'':'s'}</p>${link?`<a class="catalog-open" href="${target}">Ver cursos e turmas →</a>`:`<button type="button" class="catalog-open" data-select-client="${esc(item.id)}">Ver cursos e turmas →</button>`}</article>`;
  }
  async function renderHomeClients(){
    const root=document.getElementById('publicClients');if(!root||!client())return;
    try{await loadCatalog();root.innerHTML=catalog.clients.map(item=>clientCard(item)).join('')||'<p class="catalog-note">Nenhum cliente disponível no momento.</p>';}
    catch(e){root.innerHTML=`<p class="catalog-note">Não foi possível carregar os clientes. ${esc(e.message)} <a href="agendamento.html">Abrir agenda</a></p>`;}
  }
  function availableSlots(courseId){return slots.filter(slot=>!slot.blocked&&Number(slot.remaining)>0&&(!courseId||String(slot.course_id)===String(courseId)));}
  function navigateCatalog(clientId='',courseId=''){
    const params=new URLSearchParams(location.search);
    if(clientId)params.set('client',clientId);else params.delete('client');
    if(courseId)params.set('course',courseId);else params.delete('course');
    history.replaceState({},'',location.pathname+(params.size?'?'+params.toString():'')+location.hash);renderAgendaCatalog();
  }
  function renderSlotCard(slot,owner){
    const p=dateParts(slot.slot_date),slotId=slot.id||slot.slot_id;
    const href=`inscricao.html?slot=${encodeURIComponent(slotId)}&date=${encodeURIComponent(slot.slot_date)}&time=${encodeURIComponent(slot.slot_time)}&course=${encodeURIComponent(slot.course_id||'')}&client=${encodeURIComponent(owner?.slug||owner?.id||'')}`;
    return `<div class="calendar-card public-slot-card" data-slot-card="${esc(slotId)}"><a class="calendar-card-main" href="${href}" aria-label="Selecionar ${esc(slot.course_name||'curso')} em ${esc(formatFullDate(slot.slot_date))} às ${esc(slot.slot_time)}"><div class="slot-date-stack"><div class="calendar-day"><span class="weekday">${esc(p.weekday)}</span><strong>${esc(p.day)}</strong><span class="month">${esc(p.month)}</span></div>${slotClientMark(owner)}</div><div class="calendar-info"><h3>${esc(slot.course_name||'Treinamento')}</h3><p><strong>${esc(formatFullDate(slot.slot_date))} às ${esc(slot.slot_time)}</strong><br>${esc(slot.occupied)} de ${esc(slot.capacity)} vagas preenchidas.</p></div><div class="calendar-status">${slotStatus(slot)}</div></a><div class="calendar-card-actions"><button type="button" class="btn ghost small" data-view-participants="${esc(slotId)}" data-course-name="${esc(slot.course_name||'Treinamento')}" data-slot-date="${esc(slot.slot_date)}" data-slot-time="${esc(slot.slot_time)}">Ver inscritos</button></div></div>`;
  }
  function courseMatches(course,id){return String(course.id)===String(id)||(course.alias_course_ids||[]).some(alias=>String(alias)===String(id));}
  function renderAgendaCatalog(){
    const root=document.getElementById('publicSlots');if(!root)return;
    const params=new URLSearchParams(location.search),courseId=params.get('course')||'',clientId=params.get('client')||'';
    let owner=catalog.clients.find(c=>String(c.id)===clientId||c.slug===clientId);
    if(!owner&&courseId&&!clientId)owner=catalog.clients.find(c=>(c.courses||[]).some(course=>courseMatches(course,courseId)));
    const course=owner&&(owner.courses||[]).find(c=>courseMatches(c,courseId)&&c.is_active!==false);
    let crumb='<nav class="catalog-breadcrumbs" aria-label="Localização na agenda"><button type="button" data-catalog-home>Clientes</button>';
    if(owner)crumb+=`<span aria-hidden="true">›</span><button type="button" data-select-client="${esc(owner.id)}">${esc(owner.name)}</button>`;
    if(course)crumb+=`<span aria-hidden="true">›</span><span aria-current="page">${esc(course.name)}</span>`;
    crumb+='</nav>';
    if(!owner){
      root.innerHTML=crumb+(clientId?'<p class="catalog-note">O cliente selecionado não está disponível. Escolha uma das opções abaixo.</p>':'')+`<div class="catalog-grid">${catalog.clients.map(c=>clientCard(c,false)).join('')||'<div class="catalog-empty">Nenhum cliente disponível no momento.</div>'}</div>`;
    }else if(!course){
      const courses=(owner.courses||[]).filter(c=>c.is_active!==false);
      root.innerHTML=crumb+`<div class="catalog-selection-head">${clientLogo(owner)}<div><span class="catalog-label">Cliente</span><h2>${esc(owner.name)}</h2><p>Selecione um curso para consultar suas turmas.</p></div></div>`+(courseId?'<p class="catalog-note">O curso selecionado não está disponível neste cliente.</p>':'')+`<div class="catalog-grid">${courses.map(c=>{const open=availableSlots(c.id),next=open[0];return `<article class="catalog-course" data-course-card="${esc(c.id)}"><span class="catalog-label">Curso</span><h2>${esc(c.name)}</h2>${c.description?`<p>${esc(c.description)}</p>`:''}<p class="catalog-meta">${open.length} turma${open.length===1?'':'s'} com vagas${next?' · Próxima: '+esc(formatShortDate(next.slot_date))+' às '+esc(next.slot_time):''}</p><button type="button" class="catalog-open" data-select-course="${esc(c.id)}" data-owner-client="${esc(owner.id)}">Ver turmas →</button></article>`;}).join('')||'<div class="catalog-empty">Nenhum curso ativo neste cliente.</div>'}</div>`;
    }else{
      const open=availableSlots(course.id);
      root.innerHTML=crumb+`<div class="catalog-selection-head"><div><span class="catalog-label">Curso · ${esc(owner.name)}</span><h2>${esc(course.name)}</h2><p>Escolha a data e o horário da sua turma.</p></div></div>`+(open.length?`<div class="calendar-grid">${open.map(slot=>renderSlotCard(slot,owner)).join('')}</div>`:'<div class="catalog-empty"><strong>Nenhuma turma com vagas no momento.</strong><br>Novas datas aparecerão aqui quando forem liberadas.</div>');
    }
    root.querySelector('[data-catalog-home]')?.addEventListener('click',()=>navigateCatalog());
    root.querySelectorAll('[data-select-client]').forEach(button=>button.addEventListener('click',()=>navigateCatalog(button.dataset.selectClient)));
    root.querySelectorAll('[data-select-course]').forEach(button=>button.addEventListener('click',()=>navigateCatalog(button.dataset.ownerClient,button.dataset.selectCourse)));
    root.querySelectorAll('[data-view-participants]').forEach(button=>button.addEventListener('click',()=>openParticipants(button.dataset.viewParticipants,button.dataset.courseName,button.dataset.slotDate,button.dataset.slotTime)));
  }
  async function renderPublicSlots(){
    const root=document.getElementById('publicSlots');if(!root||!client())return;
    root.innerHTML='<div class="loading">Carregando clientes e cursos...</div>';
    try{await Promise.all([loadCatalog(),loadSlots()]);renderAgendaCatalog();}
    catch(e){root.innerHTML=`<div class="empty">Não foi possível carregar a agenda. ${esc(e.message)}</div>`;}
  }
  const duplicateMessage='Usuário já agendado para este curso.';
  function bookingMessage(value){const text=String(value||'');return text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().includes('usuario ja agendado')?duplicateMessage:text;}
  async function setupBooking(){const form=document.getElementById('bookingForm');const summary=document.getElementById('selectedSlot');if(!form||!client())return;const params=new URLSearchParams(location.search);const slotId=selectedSlotId();const slotDate=params.get('date');const slotTime=params.get('time');let chosen=null;try{const data=await loadSlots();chosen=data.find(s=>String(s.id||s.slot_id)===String(slotId))||data.find(s=>s.slot_date===slotDate&&s.slot_time===slotTime&&(!params.get('course')||String(s.course_id)===params.get('course')))||null;}catch(_){chosen=null;}
    let owner=null;
    if(chosen){try{await loadCatalog();owner=catalog.clients.find(item=>(item.courses||[]).some(course=>courseMatches(course,chosen.course_id)))||null;}catch(_){/* Keep booking available if the optional client catalog cannot load. */}}
    renderBookingBrand(owner,chosen);
    if(summary){if(chosen)summary.innerHTML=`<span class="kicker">Curso selecionado</span><strong>${esc(chosen.course_name||'Treinamento')}</strong><p class="muted">${esc(formatFullDate(chosen.slot_date))} • ${esc(chosen.slot_time)}</p>`;else summary.innerHTML='<div class="empty">Nenhuma turma válida foi selecionada.</div>';}
    const old=form.cloneNode(true);form.parentNode.replaceChild(old,form);const newForm=old;
    adaptClientFields(newForm,owner);
    const storeSelect=newForm.querySelector('select[name="store"]');const citySelect=newForm.querySelector('select[name="city"]');if(storeSelect&&citySelect){const sync=()=>{const opt=storeSelect.options[storeSelect.selectedIndex];if(opt&&opt.dataset.city)citySelect.value=opt.dataset.city;};storeSelect.addEventListener('change',sync);sync();}
    newForm.querySelectorAll('input[type="tel"]').forEach(input=>input.addEventListener('input',()=>{const d=String(input.value||'').replace(/\D/g,'').slice(0,11);input.value=d.length<=2?d:d.length<=7?`(${d.slice(0,2)}) ${d.slice(2)}`:`(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`;}));
    newForm.addEventListener('submit',async ev=>{ev.preventDefault();const alert=document.getElementById('bookingAlert');if(alert){alert.className='alert';alert.innerHTML='';}const submit=newForm.querySelector('button[type="submit"]');submit.disabled=true;submit.textContent='Confirmando...';const fd=new FormData(newForm);try{const result=await rpc('training_create_booking_by_slot',{p_slot_id:chosen?.id||chosen?.slot_id||slotId,p_name:String(fd.get('name')||'').trim(),p_email:String(fd.get('email')||'').trim(),p_phone:String(fd.get('phone')||'').trim(),p_role:String(fd.get('role')||'').trim(),p_store:String(fd.get('store')||'').trim(),p_city:String(fd.get('city')||'').trim()});const res=Array.isArray(result)?result[0]:result;if(res&&res.success){if(alert){alert.className='alert show success';alert.innerHTML=`<strong>Inscrição confirmada.</strong><br>${esc(res.course_name||'Treinamento')} • ${esc(formatShortDate(res.slot_date))} às ${esc(res.slot_time)}.`;}newForm.reset();}else{if(alert){alert.className='alert show warning';alert.innerHTML=esc(bookingMessage(res?.message)||'Não foi possível confirmar a inscrição.');}}}catch(e){if(alert){const message=bookingMessage(e.message);alert.className='alert show '+(message===duplicateMessage?'warning':'danger');alert.textContent=message===duplicateMessage?message:'Erro ao salvar inscrição: '+message;}}finally{submit.disabled=false;submit.textContent='Confirmar inscrição';}});
  }
  function start(){if(document.body?.dataset.page==='inicio')setTimeout(renderHomeClients,0);if(document.body?.dataset.page==='agendamento')setTimeout(renderPublicSlots,50);if(document.body?.dataset.page==='inscricao')setTimeout(setupBooking,50);}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
