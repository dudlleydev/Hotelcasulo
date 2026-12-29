'use strict';
/** E-mail (SMTP falso local), PDF anexo, aviso ao hotel, fila com falha e login do hóspede por código. */
const net = require('node:net');
const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');

// servidor SMTP falso: guarda as mensagens recebidas
const inbox = []; const st = { reject: false };
const smtp = net.createServer((sock) => {
  let mode = 'cmd', data = '', cur = { to: [] }, buf = '';
  sock.write('220 fake ESMTP\r\n');
  sock.on('data', (d) => {
    buf += d.toString('latin1');
    for (;;) {
      if (mode === 'data') {
        const i = buf.indexOf('\r\n.\r\n'); if (i < 0) return;
        cur.raw = buf.slice(0, i).replace(/\r\n\.\./g, '\r\n.'); buf = buf.slice(i + 5); mode = 'cmd';
        if (st.reject) { sock.write('550 rejeitado\r\n'); cur = { to: [] }; continue; }
        inbox.push(cur); cur = { to: [] }; sock.write('250 ok\r\n'); continue;
      }
      const i = buf.indexOf('\r\n'); if (i < 0) return;
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (/^EHLO/i.test(line)) sock.write('250-fake\r\n250 AUTH PLAIN LOGIN\r\n');
      else if (/^AUTH PLAIN/i.test(line)) { cur.auth = Buffer.from(line.slice(11), 'base64').toString(); sock.write('235 ok\r\n'); }
      else if (/^MAIL FROM/i.test(line)) { cur.from = line; sock.write('250 ok\r\n'); }
      else if (/^RCPT TO/i.test(line)) { cur.to.push(/<(.+)>/.exec(line)[1]); sock.write('250 ok\r\n'); }
      else if (/^DATA/i.test(line)) { mode = 'data'; sock.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) { sock.end('221 bye\r\n'); }
      else sock.write('250 ok\r\n');
    }
  });
});

let H, ctx, anon, staff, db, emails, config, root;
const flat = (raw) => { // junta os blocos base64 decodificados (texto) de uma mensagem
  let out = '';
  for (const m of raw.matchAll(/Content-Transfer-Encoding: base64\r\n(?:Content-Disposition:[^\r\n]*\r\n)?\r\n([A-Za-z0-9+/=\r\n]+?)(?=\r\n--|\r\n$|$)/g)) out += Buffer.from(m[1].replace(/\s/g, ''), 'base64').toString('utf8') + '\n';
  return out;
};
const waitFor = async (fn, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };

test.before(async () => {
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), SMTP_SECURE: 'false', SMTP_USER: 'casulonas@gmail.com', SMTP_PASS: 'senha-de-teste', MAIL_FROM: 'casulonas@gmail.com' });
  H = require('./helpers'); root = H.root; db = H.db;
  const path = require('node:path');
  config = require(path.join(root, 'config')); emails = require(path.join(root, 'services/emailService'));
  ctx = await H.boot();
  anon = H.client(ctx.base); staff = H.client(ctx.base);
  await anon.session(); await staff.login('recepcao@teste.com');
  db.run("INSERT INTO settings (key, value) VALUES ('pix_key', 'chave@exemplo.com')");
});
test.after(() => { ctx.server.close(); smtp.close(); db.close(); });

const D = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const booking = (over = {}) => ({ room_type_id: 1, checkin: D(5), checkout: D(6), adults: 2, children: 1, guest_name: 'Maria da Silva', guest_email: 'maria@exemplo.com', guest_phone: '(67) 99999-1234', guest_cpf: '529.982.247-25', consent: true, ...over });

test('pagamento confirmado: e-mail ao hóspede COM o PDF e aviso ao hotel com os dados da reserva', async () => {
  assert.equal(config.smtp.host, '127.0.0.1');
  const c = await anon.call('POST', '/api/bookings', booking());
  assert.equal(c.status, 201);
  assert.equal(inbox.length, 0, 'nada é enviado antes do pagamento');
  const id = db.get('SELECT id FROM bookings WHERE code = ?', c.json.code).id;
  assert.equal((await staff.call('PUT', '/api/admin/bookings/' + id, { action: 'confirm_payment' })).json.status, 'confirmada');
  assert.ok(await waitFor(() => inbox.length >= 2), 'dois e-mails enviados');
  const g = inbox.find((m) => m.to.includes('maria@exemplo.com')), h = inbox.find((m) => m.to.includes('casulonas@gmail.com'));
  assert.ok(g && h);
  assert.ok(g.auth.includes('casulonas@gmail.com') && g.auth.includes('senha-de-teste'));
  assert.match(g.raw, /multipart\/mixed/); assert.match(g.raw, /filename="Casulo_Hotel_Checkin\.pdf"/);
  const pdf = /filename="Casulo_Hotel_Checkin\.pdf"\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/.exec(g.raw);
  assert.ok(pdf, 'anexo presente'); assert.equal(Buffer.from(pdf[1].replace(/\s/g, ''), 'base64').subarray(0, 4).toString(), '%PDF');
  assert.ok(Buffer.from(pdf[1].replace(/\s/g, ''), 'base64').equals(fs.readFileSync(emails.PDF)), 'é o PDF original');
  const gt = flat(g.raw);
  assert.match(gt, /Acesso à recepção/); assert.match(gt, /WhatsApp/); assert.match(gt, new RegExp(c.json.code));
  const ht = flat(h.raw);
  assert.match(ht, /Maria da Silva/); assert.match(ht, /99999-1234/); assert.match(ht, /R\$\s?79,90/); assert.match(ht, /wa\.me\/5567996879248/);
  const subj = /Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(h.raw); assert.match(Buffer.from(subj[1], 'base64').toString(), /^Nova reserva paga HC-/);
  // confirmar de novo não duplica
  await staff.call('PUT', '/api/admin/bookings/' + id, { action: 'save' });
  assert.equal(db.get('SELECT COUNT(*) AS n FROM emails WHERE booking_id = ?', id).n, 2);
  // painel: status dos e-mails e atalhos de WhatsApp
  const det = (await staff.call('GET', '/api/admin/bookings/' + id)).json;
  assert.equal(det.emails.length, 2); assert.ok(det.emails.every((e) => e.status === 'enviado'));
  assert.match(det.wa_guest, /^https:\/\/wa\.me\/5567999991234\?text=/); assert.match(det.wa_hotel, /^https:\/\/wa\.me\/5567996879248\?text=/);
  // página do hóspede também oferece o botão de WhatsApp
  const v = (await anon.call('GET', `/api/bookings/${c.json.code}?t=${c.json.token}`)).json;
  assert.match(v.wa_url, /wa\.me\/5567996879248/);
  // reenviar
  const n0 = inbox.length;
  await staff.call('PUT', '/api/admin/bookings/' + id, { action: 'resend_emails' });
  assert.ok(await waitFor(() => inbox.length >= n0 + 2));
});

test('falha do servidor de e-mail: fica na fila, registra o erro e tenta de novo depois', async () => {
  st.reject = true;
  const c = await anon.call('POST', '/api/bookings', booking({ checkin: D(10), checkout: D(11), guest_email: 'joao@exemplo.com' }));
  const id = db.get('SELECT id FROM bookings WHERE code = ?', c.json.code).id;
  const r = await staff.call('PUT', '/api/admin/bookings/' + id, { action: 'confirm_payment' });
  assert.equal(r.json.status, 'confirmada', 'a reserva confirma mesmo com o e-mail fora do ar');
  assert.ok(await waitFor(() => db.get("SELECT COUNT(*) AS n FROM emails WHERE booking_id = ? AND tries > 0", id).n === 2));
  const e = db.get('SELECT * FROM emails WHERE booking_id = ? AND kind = ?', id, 'hospede');
  assert.equal(e.status, 'pendente'); assert.match(e.last_error, /550/);
  st.reject = false;
  db.run("UPDATE emails SET next_try_at = datetime('now','-1 minute') WHERE booking_id = ?", id);
  const before = inbox.length;
  await emails.processQueue();
  assert.equal(inbox.length, before + 2);
  assert.equal(db.get('SELECT status FROM emails WHERE id = ?', e.id).status, 'enviado');
});

test('login do hóspede: código por e-mail, sessão própria e só vê as próprias reservas', async () => {
  const ask = (email) => anon.call('POST', '/api/guest/code', { email });
  const n0 = inbox.length;
  // e-mail sem reserva: mesma resposta, nenhum e-mail
  const none = await ask('ninguem@exemplo.com'); assert.equal(none.status, 200);
  const yes = await ask('maria@exemplo.com'); assert.equal(yes.status, 200); assert.deepEqual(yes.json, none.json);
  assert.ok(await waitFor(() => inbox.length === n0 + 1));
  const m = inbox[inbox.length - 1]; assert.deepEqual(m.to, ['maria@exemplo.com']);
  const code = /\b(\d{6})\b/.exec(flat(m.raw))[1];
  assert.equal(db.get('SELECT COUNT(*) AS n FROM guest_codes WHERE code_hash = ?', code).n, 0, 'o código não fica em texto no banco');
  // sem login: 401
  assert.equal((await fetch(ctx.base + '/api/guest/bookings')).status, 401);
  const post = (p, b, cookie = '') => fetch(ctx.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: ctx.base.replace('127.0.0.1', '127.0.0.1') }, body: JSON.stringify(b) });
  const wrong = code === '000000' ? '111111' : '000000';
  assert.equal((await post('/api/guest/verify', { email: 'maria@exemplo.com', code: wrong })).status, 422);
  assert.equal((await post('/api/guest/verify', { email: 'outro@exemplo.com', code })).status, 422, 'código de um e-mail não vale para outro');
  const ok = await post('/api/guest/verify', { email: 'maria@exemplo.com', code });
  assert.equal(ok.status, 200);
  const sc = ok.headers.get('set-cookie'); assert.match(sc, /casulo_guest=/); assert.match(sc, /HttpOnly/i); assert.match(sc, /SameSite=Strict/i);
  const cookie = sc.split(';')[0];
  assert.equal((await post('/api/guest/verify', { email: 'maria@exemplo.com', code })).status, 422, 'código é de uso único');
  const mine = await (await fetch(ctx.base + '/api/guest/bookings', { headers: { Cookie: cookie } })).json();
  assert.equal(mine.email, 'maria@exemplo.com'); assert.ok(mine.items.length >= 1);
  assert.ok(mine.items.every((b) => b.guest_name === 'Maria da Silva'), 'só as reservas dela');
  assert.ok(mine.items.some((b) => b.status === 'confirmada' && b.wa_url && b.access_token));
  assert.ok(!JSON.stringify(mine).includes('529.982.247-25'), 'CPF mascarado');
  // cookie do painel não vale como login de hóspede e vice-versa
  assert.equal((await fetch(ctx.base + '/api/guest/bookings', { headers: { Cookie: staff.cookie } })).status, 401);
  // sair
  assert.equal((await post('/api/guest/logout', {}, cookie)).status, 200);
  assert.equal((await fetch(ctx.base + '/api/guest/bookings', { headers: { Cookie: cookie } })).status, 401);
});

test('código errado 5 vezes invalida o código (anti força bruta) e há limite de pedidos por e-mail', async () => {
  const n0 = inbox.length;
  await anon.call('POST', '/api/guest/code', { email: 'joao@exemplo.com' });
  assert.ok(await waitFor(() => inbox.length === n0 + 1));
  const code = /\b(\d{6})\b/.exec(flat(inbox[inbox.length - 1].raw))[1];
  const bad = code === '123456' ? '654321' : '123456';
  for (let i = 0; i < 5; i++) assert.equal((await anon.call('POST', '/api/guest/verify', { email: 'joao@exemplo.com', code: bad })).status, 422);
  assert.equal((await anon.call('POST', '/api/guest/verify', { email: 'joao@exemplo.com', code })).status, 422, 'depois de 5 erros o código certo também é recusado');
  for (let i = 0; i < 8; i++) await anon.call('POST', '/api/guest/code', { email: 'joao@exemplo.com' });
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(db.get("SELECT COUNT(*) AS n FROM guest_codes WHERE email = 'joao@exemplo.com'").n <= 5, 'no máximo 5 códigos por hora');
});

test('páginas novas existem e o PDF privado não é servido', async () => {
  for (const p of ['/entrar.html', '/minhas-reservas.html']) assert.equal((await anon.call('GET', p)).status, 200);
  for (const p of ['/backend/private/Casulo_Hotel_Checkin.pdf', '/private/Casulo_Hotel_Checkin.pdf', '/assets/Casulo_Hotel_Checkin.pdf']) assert.equal((await anon.call('GET', p)).status, 404);
});
