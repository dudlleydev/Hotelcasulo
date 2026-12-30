'use strict';
/** Aviso automático por WhatsApp ao hotel (API da Meta e CallMeBot simulados localmente). */
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const calls = []; const st = { fail: false };
const fake = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; });
  req.on('end', () => {
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
    if (st.fail) { res.writeHead(401); return res.end('{"error":"token"}'); }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
  });
});
let H, ctx, anon, staff, db, config, wa;
const waitFor = async (fn, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };
const D = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const booking = (over = {}) => ({ room_type_id: 1, checkin: D(5), checkout: D(6), adults: 2, children: 1, guest_name: 'Maria da Silva', guest_email: 'maria@exemplo.com', guest_phone: '(67) 99999-1234', guest_cpf: '529.982.247-25', consent: true, ...over });

test.before(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  H = require('./helpers'); db = H.db;
  config = require(path.join(H.root, 'config')); wa = require(path.join(H.root, 'services/whatsappService'));
  Object.assign(config.whatsapp, { provider: 'cloud', token: 'tok-teste', phoneId: '12345', apiUrl: `http://127.0.0.1:${fake.address().port}/v21`, template: '' });
  ctx = await H.boot(); anon = H.client(ctx.base); staff = H.client(ctx.base);
  await anon.session(); await staff.login('recepcao@teste.com');
  db.run("INSERT INTO settings (key, value) VALUES ('pix_key', 'chave@exemplo.com')");
});
test.after(() => { ctx.server.close(); fake.close(); db.close(); });

test('WhatsApp automático: aviso ao criar a reserva e outro quando o pagamento é confirmado', async () => {
  const c = await anon.call('POST', '/api/bookings', booking());
  assert.equal(c.status, 201);
  assert.ok(await waitFor(() => calls.length >= 1));
  const m1 = calls[0]; const j1 = JSON.parse(m1.body);
  assert.equal(m1.method, 'POST'); assert.equal(m1.url, '/v21/12345/messages'); assert.equal(m1.auth, 'Bearer tok-teste');
  assert.equal(j1.to, '5567996879248'); assert.equal(j1.messaging_product, 'whatsapp'); assert.equal(j1.type, 'text');
  assert.match(j1.text.body, /NOVA RESERVA/); assert.match(j1.text.body, new RegExp(c.json.code)); assert.match(j1.text.body, /Maria da Silva/); assert.match(j1.text.body, /2 adulto/);
  const id = db.get('SELECT id FROM bookings WHERE code = ?', c.json.code).id;
  await staff.call('PUT', '/api/admin/bookings/' + id, { action: 'confirm_payment' });
  assert.ok(await waitFor(() => calls.length >= 2));
  const j2 = JSON.parse(calls[1].body);
  assert.match(j2.text.body, /CONFIRMADA E PAGA/); assert.match(j2.text.body, /wa\.me\/5567999991234/); assert.match(j2.text.body, /senhas de acesso/);
  await staff.call('PUT', '/api/admin/bookings/' + id, { action: 'save' });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(calls.length, 2, 'sem duplicar');
  const det = (await staff.call('GET', '/api/admin/bookings/' + id)).json;
  assert.equal(det.wa_auto, true); assert.equal(det.whatsapp.length, 2); assert.ok(det.whatsapp.every((w) => w.status === 'enviado'));
});

test('falha do provedor: reserva segue normal, mensagem fica na fila e é reenviada depois', async () => {
  st.fail = true; const n0 = calls.length;
  const c = await anon.call('POST', '/api/bookings', booking({ checkin: D(10), checkout: D(11) }));
  assert.equal(c.status, 201, 'a reserva não depende do WhatsApp');
  assert.ok(await waitFor(() => calls.length > n0));
  const id = db.get('SELECT id FROM bookings WHERE code = ?', c.json.code).id;
  assert.ok(await waitFor(() => db.get('SELECT tries FROM wa_messages WHERE booking_id = ?', id).tries === 1));
  const m = db.get('SELECT * FROM wa_messages WHERE booking_id = ?', id);
  assert.equal(m.status, 'pendente'); assert.match(m.last_error, /401/);
  st.fail = false;
  db.run("UPDATE wa_messages SET next_try_at = datetime('now','-1 minute')");
  await wa.processQueue();
  assert.equal(db.get('SELECT status FROM wa_messages WHERE booking_id = ?', id).status, 'enviado');
});

test('CallMeBot e provedor desligado', async () => {
  config.whatsapp.provider = 'callmebot'; config.whatsapp.callmebotKey = 'chave-teste'; config.whatsapp.callmebotUrl = `http://127.0.0.1:${fake.address().port}/cmb`;
  const n0 = calls.length;
  const c = await anon.call('POST', '/api/bookings', booking({ checkin: D(15), checkout: D(16) }));
  assert.equal(c.status, 201);
  assert.ok(await waitFor(() => calls.length > n0));
  const u = new URL('http://x' + calls[calls.length - 1].url);
  assert.equal(u.pathname, '/cmb'); assert.equal(u.searchParams.get('phone'), '+5567996879248'); assert.equal(u.searchParams.get('apikey'), 'chave-teste'); assert.match(u.searchParams.get('text'), /NOVA RESERVA/);
  config.whatsapp.provider = '';
  assert.equal(wa.enabled(), false);
});
