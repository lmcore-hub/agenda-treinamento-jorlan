const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const source = path.resolve(__dirname, '../assets/js');
const messages = require(path.join(source, 'course-messages.js'));
const legacyCourse = { id: 'legacy', name: 'O Raio-X da Negociação', slug: 'o-raio-x-da-negociacao' };
const lecom = { id: 'lecom1', name: 'Novo Processo de Pesquisas Veiculares – LECOM', slug: 'lecom' };
const values = { nome: 'Luis Carlos', curso: legacyCourse.name, data: '07/12/2026', horario: '15:00', link_reuniao: 'https://meet.google.com/exemplo' };

test('legacy default reproduces original orientation text exactly', () => {
  const oldText = `Olá, Luis Carlos. Tudo bem?\n\nPassando para reforçar a sua participação no treinamento O Raio-X da Negociação.\n\nSua participação já está confirmada para a turma de 07/12/2026 às 15:00.\n\nPara melhor aproveitamento, recomendamos que você acompanhe a apresentação pelo computador, acessando o site abaixo:\n\nhttps://grupojorlaninforma.online\n\nO acesso à videochamada será pelo link:\n\nhttps://meet.google.com/exemplo\n\nPeço que acesse alguns minutos antes do horário marcado para evitar atrasos.\n\nQualquer problema de conexão, favor me informar por aqui.\n\nObrigado.`;
  assert.equal(messages.render(messages.templateFor(legacyCourse), values), oldText);
});

test('LECOM default uses its course name and has no old presentation instructions', () => {
  const rendered = messages.render(messages.templateFor(lecom), { ...values, curso: lecom.name });
  assert.ok(rendered.includes(lecom.name));
  assert.ok(rendered.includes(values.link_reuniao));
  assert.doesNotMatch(rendered, /Raio-X|grupojorlaninforma|apresentação/);
  assert.equal(messages.templateFor({ ...lecom, whatsapp_template: '   ' }), messages.defaultTemplate(lecom));
});

test('personalization substitutes in one pass, preserves literal content in names', () => {
  assert.equal(messages.render('{nome} / {curso} / {nome}', { nome: 'Ana {curso}', curso: 'Curso {data}' }), 'Ana {curso} / Curso {data} / Ana {curso}');
});

test('template validation rejects unknown placeholders and excessive size', () => {
  assert.throws(() => messages.validate('Olá {usuario}'), /Campo desconhecido/);
  assert.throws(() => messages.validate('x'.repeat(10001)), /10.000/);
  assert.doesNotThrow(() => messages.validate('x'.repeat(10000)));
});

async function boot({ templates = [], dispatches: initialDispatches = [], bookings: customBookings = null, markFailureCount = 0, markGate = null } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><section id="panel-agenda"></section></body></html>', { url: 'https://example.test/painel-administrador.html', runScripts: 'outside-only' });
  const w = dom.window;
  const calls = [], alerts = [], opened = [];
  const dispatches=initialDispatches.map(d=>({...d}));
  const courses = [legacyCourse, lecom, { ...lecom, id: 'lecom2', slug: 'lecom-2' }].map(c => ({ ...c, description: 'Descrição original', default_duration_minutes: 120, exam_duration_minutes: 15, is_active: true }));
  const bookings = customBookings || ['confirmed', 'present', 'pending', 'absent'].map((status, i) => ({ id: 'b' + i, name: 'Pessoa ' + i, email: 'p' + i + '@example.test', phone: '6199999000' + i, attendance_status: status, attendance_token: 'presence-' + i }));
  const slots = courses.map((c, i) => ({ id: 'slot' + i, course_id: c.id, course_name: c.name, course_slug: c.slug, slot_date: '2099-12-07', slot_time: '15:00', capacity: 20, is_open: true, bookings }));
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.alert = msg => alerts.push(msg);
  w.open = (...args) => { opened.push(args); return {}; };
  w.localStorage.setItem('jorlan_admin_session_token', 'test-session');
  w.JORLAN_TRAINING_CONFIG = { SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'test' };
  w.supabase = { createClient: () => ({}) };
  w.JorlanAdminSession = { isLocked: () => false, rpc: async (_, name, params) => {
    calls.push({ name, params });
    if (name === 'training_admin_get_state') return { courses, slots };
    if (name === 'training_admin_get_client_catalog') return {clients:[{id:'jorlan',name:'Grupo Jorlan',courses}]};
    if (name === 'training_admin_get_pending_slot_changes') return [];
    if (name === 'training_admin_get_course_messages') return templates;
    if (name === 'training_admin_get_whatsapp_dispatches') return dispatches.map(d=>({...d}));
    if (name === 'training_admin_mark_whatsapp_sent') {
      if(markFailureCount-- > 0) throw new Error('Falha de conexão simulada');
      if(markGate)await markGate;
      const row={slot_id:params.p_slot_id,booking_id:params.p_booking_id,message_kind:params.p_message_kind,sent_at:'2099-12-07T18:00:00Z'};
      const at=dispatches.findIndex(d=>d.slot_id===row.slot_id&&d.booking_id===row.booking_id&&d.message_kind===row.message_kind);
      if(at>=0)dispatches[at]=row;else dispatches.push(row);
      return row;
    }
    if (name === 'training_admin_save_course_for_client') return { success: true, course: { id: params.p_course_id || 'created' } };
    throw new Error('Unexpected RPC: ' + name);
  } };
  w.eval(fs.readFileSync(path.join(source, 'course-messages.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(source,'admin-scheduler.js'), 'utf8'));
  for (let i = 0; i < 20 && !w.document.getElementById('opNewCourse'); i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(w.document.getElementById('opNewCourse'), 'scheduler must finish booting');
  return { dom, w, doc: w.document, calls, alerts, opened, dispatches };
}

test('same-name courses use independent templates keyed by course id', async () => {
  const { dom, doc, calls } = await boot({ templates: [{ course_id: 'lecom1', whatsapp_template: 'Primeiro curso: {curso}' }, { course_id: 'lecom2', whatsapp_template: 'Segundo curso: {curso}' }] });
  try {
    doc.querySelector('[data-orientation-slot="slot1"]').click();
    assert.ok(doc.getElementById('opOrientationPreview').textContent.startsWith('Primeiro curso: '));
    doc.querySelector('[data-orientation-slot="slot2"]').click();
    assert.ok(doc.getElementById('opOrientationPreview').textContent.startsWith('Segundo curso: '));
    doc.querySelector('[data-orientation-slot="slot0"]').click();
    assert.match(doc.getElementById('opOrientationPreview').textContent, /Raio-X da Negociação/);
    assert.deepEqual(calls.map(c => c.name).sort(), ['training_admin_get_course_messages','training_admin_get_pending_slot_changes','training_admin_get_state','training_admin_get_whatsapp_dispatches','training_admin_get_client_catalog'].sort());
  } finally { dom.window.close(); }
});

test('orientation selects only confirmed/present by default, still permits select all', async () => {
  const { dom, doc } = await boot();
  try {
    doc.querySelector('[data-orientation-slot="slot1"]').click();
    const checked = () => [...doc.querySelectorAll('.op-orient-check:checked')].map(el => el.value);
    assert.deepEqual(checked(), ['b0', 'b1']);
    doc.getElementById('opSelectAllOrientation').click();
    assert.deepEqual(checked(), ['b0', 'b1', 'b2', 'b3']);
    doc.getElementById('opClearOrientation').click();
    assert.deepEqual(checked(), []);
  } finally { dom.window.close(); }
});

test('preview renders saved template as plain text and updates meeting link', async () => {
  const { dom, doc, w } = await boot({ templates: [{ course_id: 'lecom1', whatsapp_template: '<img src=x onerror="window.injected=true"> {nome} {curso} {link_reuniao}' }] });
  try {
    doc.querySelector('[data-orientation-slot="slot1"]').click();
    const preview = doc.getElementById('opOrientationPreview');
    assert.equal(preview.querySelector('img'), null);
    assert.match(preview.textContent, /^<img/);
    const meet = doc.getElementById('opMeetLink');
    meet.value = 'https://meet.google.com/novo';
    meet.dispatchEvent(new w.Event('input'));
    assert.ok(preview.textContent.includes(meet.value));
    assert.equal(w.injected, undefined);
  } finally { dom.window.close(); }
});

test('course edit saves message and existing course fields atomically with exact course id', async () => {
  const { dom, doc, w, calls, alerts } = await boot();
  try {
    doc.querySelector('[data-edit-course="lecom2"]').click();
    const name = doc.getElementById('opCourseName').value;
    doc.getElementById('opCourseWhatsApp').value = 'Olá {nome}, {curso}, {data} {horario}: {link_reuniao}';
    doc.getElementById('opCourseForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(resolve => setImmediate(resolve));
    const saves = calls.filter(c => c.name.startsWith('training_admin_save'));
    assert.equal(saves.length, 1);
    assert.equal(saves[0].name, 'training_admin_save_course_for_client');
    assert.equal(saves[0].params.p_course_id, 'lecom2');
    assert.equal(saves[0].params.p_client_id, 'jorlan');
    assert.equal(saves[0].params.p_name, name);
    assert.equal(saves[0].params.p_description, 'Descrição original');
    assert.equal(saves[0].params.p_whatsapp_template, 'Olá {nome}, {curso}, {data} {horario}: {link_reuniao}');
    assert.deepEqual(alerts, []);
    assert.ok(!calls.some(c => /booking|user|attendance/.test(c.name)));
  } finally { dom.window.close(); }
});

test('failed template validation leaves course untouched', async () => {
  const { dom, doc, w, calls, alerts } = await boot();
  try {
    doc.querySelector('[data-edit-course="lecom1"]').click();
    doc.getElementById('opCourseWhatsApp').value = 'Olá {campo_errado}';
    doc.getElementById('opCourseForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!calls.some(c => c.name.startsWith('training_admin_save')));
    assert.match(alerts[0], /Campo desconhecido/);
  } finally { dom.window.close(); }
});

test('prepared queue uses personalized course message and confirmed recipients only', async () => {
  const { dom, doc } = await boot({ templates: [{ course_id: 'lecom1', whatsapp_template: '{nome} — {curso}: {link_reuniao}' }] });
  try {
    doc.querySelector('[data-orientation-slot="slot1"]').click();
    doc.getElementById('opMeetLink').value = 'https://meet.google.com/curso';
    doc.getElementById('opSendOrientation').click();
    const queue = doc.getElementById('opWhatsQueueModal');
    assert.ok(queue);
    assert.match(queue.querySelector('.op-queue-counter').textContent, /^1 de 2/);
    assert.equal(queue.querySelector('.op-queue-msg').textContent, `Pessoa 0 — ${lecom.name}: https://meet.google.com/curso`);
    assert.doesNotMatch(queue.textContent, /Raio-X|Pessoa 2|Pessoa 3/);
  } finally { dom.window.close(); }
});

test('invalid meeting URL blocks queue preparation', async () => {
  const { dom, doc, alerts } = await boot();
  try {
    doc.querySelector('[data-orientation-slot="slot1"]').click();
    doc.getElementById('opMeetLink').value = 'javascript:alert(1)';
    doc.getElementById('opSendOrientation').click();
    assert.equal(doc.getElementById('opWhatsQueueModal'), null);
    assert.match(alerts[0], /link válido/);
  } finally { dom.window.close(); }
});

function prepareOrientationQueue(doc,slot='slot1') {
  doc.querySelector(`[data-orientation-slot="${slot}"]`).click();
  doc.getElementById('opMeetLink').value='https://meet.google.com/curso';
  doc.getElementById('opSendOrientation').click();
  return doc.getElementById('opWhatsQueueModal');
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const markCalls=calls=>calls.filter(c=>c.name==='training_admin_mark_whatsapp_sent');

test('30 prior orientation sends plus 10 late confirmations selects only the 10 remaining',async()=>{
  const bookings=Array.from({length:40},(_,i)=>({id:'p'+i,name:'Pessoa '+i,email:`p${i}@example.test`,phone:'6199999'+String(i).padStart(4,'0'),attendance_status:'confirmed'}));
  const dispatches=bookings.slice(0,30).map(b=>({slot_id:'slot1',booking_id:b.id,message_kind:'orientation',sent_at:'2099-12-07T14:00:00Z'}));
  const {dom,doc}=await boot({bookings,dispatches});
  try {
    doc.querySelector('[data-orientation-slot="slot1"]').click();
    const selected=[...doc.querySelectorAll('.op-orient-check:checked')].map(c=>c.value);
    assert.deepEqual(selected,bookings.slice(30).map(b=>b.id));
    assert.equal([...doc.querySelectorAll('.op-dispatch-status')].filter(el=>el.textContent.startsWith('Envio registrado')).length,30);
    assert.equal([...doc.querySelectorAll('.op-dispatch-status')].filter(el=>el.textContent==='Ainda não enviado').length,10);
    doc.querySelector('[data-orientation-filter="all"]').click();
    doc.getElementById('opSelectAllOrientation').click();
    assert.equal(doc.querySelectorAll('.op-orient-check:checked').length,40,'previously sent recipients remain available for deliberate resend');
  }finally{dom.window.close()}
});

test('prior send is isolated by both slot and message kind',async()=>{
  const {dom,doc}=await boot({dispatches:[
    {slot_id:'slot0',booking_id:'b0',message_kind:'orientation',sent_at:'2099-12-07T14:00:00Z'},
    {slot_id:'slot1',booking_id:'b1',message_kind:'presence',sent_at:'2099-12-07T14:00:00Z'}
  ]});
  try {
    doc.querySelector('[data-orientation-slot="slot1"]').click();
    assert.deepEqual([...doc.querySelectorAll('.op-orient-check:checked')].map(c=>c.value),['b0','b1']);
    doc.querySelector('[data-orientation-slot="slot0"]').click();
    assert.deepEqual([...doc.querySelectorAll('.op-orient-check:checked')].map(c=>c.value),['b1']);
  }finally{dom.window.close()}
});

test('opening WhatsApp alone does not record send or advance queue; explicit mark persists and advances',async()=>{
  const {dom,doc,calls,opened,dispatches}=await boot();
  try {
    prepareOrientationQueue(doc);
    assert.equal(doc.getElementById('opMarkCurrentSent').disabled,true);
    doc.getElementById('opMarkCurrentSent').click();
    assert.equal(markCalls(calls).length,0);
    doc.getElementById('opOpenCurrentWhats').click();await flush();
    assert.equal(opened.length,1);
    assert.ok(opened[0][0].startsWith('https://wa.me/'));
    assert.equal(markCalls(calls).length,0);
    assert.equal(dispatches.length,0);
    assert.match(doc.querySelector('.op-queue-counter').textContent,/^1 de 2/);
    assert.equal(doc.getElementById('opMarkCurrentSent').disabled,false);
    doc.getElementById('opMarkCurrentSent').click();await flush();
    assert.equal(markCalls(calls).length,1);
    assert.deepEqual(JSON.parse(JSON.stringify(markCalls(calls)[0].params)),{
      p_session_token:'test-session',p_slot_id:'slot1',p_booking_id:'b0',p_message_kind:'orientation'
    });
    assert.equal(dispatches.length,1);
    assert.match(doc.querySelector('.op-queue-counter').textContent,/^2 de 2/);
    assert.equal(doc.getElementById('opMarkCurrentSent').disabled,true,'next recipient requires opening their own WhatsApp');
    doc.getElementById('opCloseQueue').click();
    doc.querySelector('[data-orientation-slot="slot1"]').click();
    assert.deepEqual([...doc.querySelectorAll('.op-orient-check:checked')].map(c=>c.value),['b1']);
  }finally{dom.window.close()}
});

test('skip and close leave recipients unmarked',async()=>{
  const {dom,doc,calls,dispatches}=await boot();
  try {
    prepareOrientationQueue(doc);
    doc.getElementById('opSkipCurrentWhats').click();
    assert.match(doc.querySelector('.op-queue-counter').textContent,/^2 de 2/);
    doc.getElementById('opCloseQueue').click();
    assert.equal(markCalls(calls).length,0);
    assert.equal(dispatches.length,0);
    doc.querySelector('[data-orientation-slot="slot1"]').click();
    assert.deepEqual([...doc.querySelectorAll('.op-orient-check:checked')].map(c=>c.value),['b0','b1']);
  }finally{dom.window.close()}
});

test('failed explicit mark keeps current recipient and allows retry',async()=>{
  const {dom,doc,calls,dispatches}=await boot({markFailureCount:1});
  try {
    prepareOrientationQueue(doc);
    doc.getElementById('opOpenCurrentWhats').click();await flush();
    doc.getElementById('opMarkCurrentSent').click();await flush();
    assert.equal(markCalls(calls).length,1);
    assert.equal(dispatches.length,0);
    assert.match(doc.querySelector('.op-queue-counter').textContent,/^1 de 2/);
    assert.equal(doc.getElementById('opMarkCurrentSent').disabled,false);
    assert.match(doc.getElementById('opFeedback').textContent,/Falha de conexão simulada/);
    doc.getElementById('opMarkCurrentSent').click();await flush();
    assert.equal(markCalls(calls).length,2);
    assert.equal(dispatches.length,1);
    assert.match(doc.querySelector('.op-queue-counter').textContent,/^2 de 2/);
  }finally{dom.window.close()}
});

test('skip cannot cause a second advance while sent confirmation is pending',async()=>{
  let release;
  const markGate=new Promise(resolve=>{release=resolve});
  const {dom,doc,dispatches}=await boot({markGate});
  try {
    prepareOrientationQueue(doc);
    doc.getElementById('opOpenCurrentWhats').click();await flush();
    doc.getElementById('opMarkCurrentSent').click();
    doc.getElementById('opSkipCurrentWhats').click();
    release();await flush();
    assert.equal(dispatches.length,1);
    assert.ok(doc.getElementById('opWhatsQueueModal'),'next recipient must remain in the queue');
    assert.match(doc.querySelector('.op-queue-counter').textContent,/^2 de 2/);
    assert.match(doc.querySelector('.op-queue-item').textContent,/Pessoa 1/);
  }finally{release();dom.window.close()}
});
