'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, client, fakeMp, db, root } = require('./helpers');
const path = require('node:path');
const config = require(path.join(root, 'config'));
const bookings = require(path.join(root, 'services/bookingService'));
const { addDays, todayLocal } = require(path.join(root, 'lib/dates'));
const { buildPayload, crc16 } = require(path.join(root, 'lib/pix'));

let ctx, mp, anon, admin, staff;
const D = (n) => addDays(todayLocal(), n);
const guest = (over = {}) => ({ room_type_id: 1, checkin: D(5), checkout: D(7), adults: 2, children: 1, guest_name: 'Maria da Silva', guest_email: 'maria@exemplo.com', guest_phone: '(67) 99999-1234', guest_cpf: '529.982.247-25', consent: true, ...over });

test.before(async () => {
  mp = await fakeMp();
  ctx = await boot();
  anon = client(ctx.base); admin = client(ctx.base); staff = client(ctx.base);
  await anon.session(); await admin.login('dono@teste.com'); await staff.login('recepcao@teste.com');
});
test.after(() => { mp.close(); ctx.server.close(); db.close(); });

test('Pix estático: CRC16 correto e payload no padrão do Banco Central', () => {
  assert.equal(crc16('123456789'), '29B1');
  const p = buildPayload({ key: 'chave@exemplo.com', name: 'Hotel Casulo', city: 'Campo Grande', amountCents: 7990, txid: 'HC7K2M9Q' });
  assert.ok(p.startsWith('000201010211') && p.includes('br.gov.bcb.pix') && p.includes('540579.90') && p.includes('5802BR'));
  assert.equal(p.slice(-4), crc16(p.slice(0, -4)));
});

test('site público: quarto padrão com diária de R$ 79,90, sem café da manhã e sem expor a chave Pix', async () => {
  const s = (await anon.call('GET', '/api/site')).json;
  assert.equal(s.rooms[0].price_cents, 7990); assert.equal(s.breakfast, false);
  assert.ok(!('pix_key' in s.settings));
  assert.equal((await anon.call('GET', '/')).status, 200);
});

test('sem Pix configurado o site recusa reservas (não finge pagamento)', async () => {
  assert.equal(bookings.pixMode(), null);
  const r = await anon.call('POST', '/api/bookings', guest());
  assert.equal(r.status, 503); assert.equal(r.json.error.code, 'PIX_NOT_CONFIGURED');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM bookings').n, 0);
});

test('disponibilidade: valida datas e calcula o total (diárias x R$ 79,90)', async () => {
  const ok = (await anon.call('GET', `/api/availability?checkin=${D(5)}&checkout=${D(8)}&guests=2`)).json;
  assert.equal(ok.nights, 3); assert.equal(ok.items[0].total_cents, 3 * 7990); assert.equal(ok.items[0].available, 1);
  assert.equal((await anon.call('GET', `/api/availability?checkin=${D(-1)}&checkout=${D(1)}`)).status, 422);
  assert.equal((await anon.call('GET', `/api/availability?checkin=${D(3)}&checkout=${D(3)}`)).status, 422);
  assert.equal((await anon.call('GET', `/api/availability?checkin=${D(3)}&checkout=${D(60)}`)).status, 422);
  const av = (q) => anon.call('GET', `/api/availability?checkin=${D(5)}&checkout=${D(8)}&${q}`);
  assert.equal((await av('adults=2&children=1')).json.guests_label, '2 adultos + 1 criança');
  assert.equal((await av('adults=3')).status, 422, 'no máximo 2 adultos');
  assert.equal((await av('adults=2&children=2')).status, 422, 'no máximo 1 criança');
  assert.equal((await av('adults=0')).status, 422);
  assert.equal((await av('guests=2')).json.adults, 2, 'parâmetro antigo continua valendo');
});

test('Pix manual (chave do hotel): reserva segura o quarto, QR válido, hóspede avisa, recepção confirma', async () => {
  const saved = await admin.call('PUT', '/api/admin/settings', { hotel_name: 'Hotel Casulo', checkin_time: '14:00', checkout_time: '12:00', pix_key: 'chave@exemplo.com', pix_name: 'Hotel Casulo Ltda', pix_city: 'Campo Grande' });
  assert.equal(saved.status, 200); assert.equal(bookings.pixMode(), 'manual');
  assert.ok(!('pix_key' in (await anon.call('GET', '/api/site')).json.settings));

  const bad = await anon.call('POST', '/api/bookings', guest({ guest_cpf: '111.111.111-11', consent: false, guest_name: 'Maria' }));
  assert.equal(bad.status, 422); assert.ok(bad.json.error.fields.guest_cpf && bad.json.error.fields.consent && bad.json.error.fields.guest_name);
  assert.equal((await anon.call('POST', '/api/bookings', { ...guest(), website: 'robo' })).status, 400, 'campo-isca');

  const c = await anon.call('POST', '/api/bookings', guest());
  assert.equal(c.status, 201); const { code, token } = c.json;
  assert.match(code, /^HC-[A-Z2-9]{6}$/);
  const v = (await anon.call('GET', `/api/bookings/${code}?t=${token}`)).json;
  assert.equal(v.status, 'aguardando_pagamento'); assert.equal(v.total_cents, 2 * 7990); assert.equal(v.pay_provider, 'manual');
  assert.ok(v.pix_payload.includes('5406159.80'), 'valor total (2 diárias) no Pix');
  assert.equal(v.pix_payload.slice(-4), crc16(v.pix_payload.slice(0, -4)));
  assert.equal(v.guest_cpf, '***.982.247-**', 'CPF mascarado para o hóspede');
  assert.equal((await anon.call('GET', `/api/bookings/${code}?t=errado`)).status, 404);

  // o quarto (quantidade 1) está segurado: mesmas datas, ou datas que se cruzam, não passam
  const dup = await anon.call('POST', '/api/bookings', guest({ guest_email: 'outro@exemplo.com' }));
  assert.equal(dup.status, 409); assert.equal(dup.json.error.code, 'NO_AVAILABILITY');
  assert.equal((await anon.call('POST', '/api/bookings', guest({ checkin: D(6), checkout: D(9) }))).status, 409);
  assert.equal((await anon.call('POST', '/api/bookings', guest({ checkin: D(7), checkout: D(9) }))).status, 201, 'sair no dia em que o outro entra é permitido');

  // hóspede avisa que pagou; ainda NÃO está confirmada
  const claim = await anon.call('POST', `/api/bookings/${code}/paid`, { token });
  assert.equal(claim.json.paid_claimed, true); assert.equal(claim.json.status, 'aguardando_pagamento');

  // painel: recepção vê e confirma
  const list = (await staff.call('GET', '/api/admin/bookings')).json;
  const b = list.items.find((x) => x.code === code); assert.equal(b.paid_claimed, true);
  const conf = await staff.call('PUT', '/api/admin/bookings/' + b.id, { action: 'confirm_payment', admin_notes: 'Pix conferido no extrato' });
  assert.equal(conf.json.status, 'confirmada'); assert.equal(conf.json.pay_status, 'aprovado');
  const after = (await anon.call('GET', `/api/bookings/${code}?t=${token}`)).json;
  assert.equal(after.status, 'confirmada'); assert.equal(after.pix_payload, null, 'depois de pago não mostra mais o Pix');
  assert.equal((await staff.call('PUT', '/api/admin/bookings/' + b.id, { action: 'complete' })).json.status, 'concluida');
  assert.equal((await staff.call('DELETE', '/api/admin/bookings/' + b.id)).status, 403, 'só administrador exclui');
  assert.equal((await anon.call('GET', '/api/admin/bookings')).status, 401);
});

test('consulta da reserva por código + e-mail', async () => {
  const code = db.get('SELECT code FROM bookings ORDER BY id LIMIT 1').code;
  assert.equal((await anon.call('POST', '/api/bookings/lookup', { code, email: 'errado@exemplo.com' })).status, 404);
  const ok = await anon.call('POST', '/api/bookings/lookup', { code: code.toLowerCase(), email: 'MARIA@exemplo.com' });
  assert.equal(ok.status, 200); assert.equal(ok.json.code, code);
});

test('reserva que não é paga expira sozinha e libera o quarto', async () => {
  db.run("UPDATE bookings SET expires_at = datetime('now', '-1 minute') WHERE status = 'aguardando_pagamento'");
  assert.ok(bookings.sweepExpired() >= 1);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM bookings WHERE status = 'aguardando_pagamento'").n, 0);
  assert.equal((await anon.call('POST', '/api/bookings', guest({ checkin: D(20), checkout: D(21) }))).status, 201);
});

test('Pix automático (Mercado Pago): cria o pagamento, confirma pelo webhook consultando a API, valor divergente não confirma', async () => {
  config.pix.mpApi = mp.base; config.pix.mpToken = 'TOKEN_DE_TESTE';
  assert.equal(bookings.pixMode(), 'mercadopago');
  const c = await anon.call('POST', '/api/bookings', guest({ checkin: D(30), checkout: D(32), guest_email: 'joao@exemplo.com', guest_name: 'João Souza' }));
  assert.equal(c.status, 201); const { code, token } = c.json;
  const call = mp.calls.find((x) => x.method === 'POST');
  assert.equal(call.auth, 'Bearer TOKEN_DE_TESTE'); assert.equal(call.body.transaction_amount, 159.8); assert.equal(call.body.payment_method_id, 'pix');
  assert.equal(call.body.external_reference, code); assert.equal(call.body.payer.identification.number, '52998224725');
  assert.ok(/-04:00$/.test(call.body.date_of_expiration), 'expiração com fuso: ' + call.body.date_of_expiration);
  assert.equal(call.body.notification_url, 'https://hotelcasulo.teste.br/api/webhooks/mercadopago');
  let v = (await anon.call('GET', `/api/bookings/${code}?t=${token}`)).json;
  assert.equal(v.status, 'aguardando_pagamento'); assert.equal(v.pay_provider, 'mercadopago'); assert.ok(v.pix_payload.startsWith('00020126FAKEPIX')); assert.equal(v.pix_qr_base64, 'iVBORw0KGgo=');
  assert.equal((await anon.call('POST', `/api/bookings/${code}/paid`, { token })).status, 409, 'no automático não há "já paguei"');

  const id = db.get('SELECT mp_payment_id FROM bookings WHERE code = ?', code).mp_payment_id;
  // webhook falso dizendo "aprovado" sem o pagamento estar aprovado no MP: nada muda
  await anon.call('POST', '/api/webhooks/mercadopago', { type: 'payment', data: { id }, status: 'approved' });
  assert.equal(db.get('SELECT status FROM bookings WHERE code = ?', code).status, 'aguardando_pagamento');
  // valor divergente
  mp.payments[id].status = 'approved'; mp.payments[id].transaction_amount = 1;
  await anon.call('POST', '/api/webhooks/mercadopago', { type: 'payment', data: { id } });
  assert.equal(db.get('SELECT status FROM bookings WHERE code = ?', code).status, 'aguardando_pagamento', 'valor errado não confirma');
  // pagamento correto
  mp.payments[id].transaction_amount = 159.8;
  assert.equal((await anon.call('POST', '/api/webhooks/mercadopago?data.id=' + id + '&type=payment', {})).status, 200);
  v = (await anon.call('GET', `/api/bookings/${code}?t=${token}`)).json;
  assert.equal(v.status, 'confirmada'); assert.equal(v.pay_status, 'aprovado');
  assert.equal((await anon.call('POST', '/api/webhooks/mercadopago', { type: 'merchant_order', data: { id: '1' } })).status, 200, 'outros tipos de aviso são ignorados');
});

test('a página consulta o Mercado Pago (sem webhook, ex.: site em localhost) e Pix pago depois de expirar vai para "pago sem vaga" se o quarto foi vendido', async () => {
  const c = await anon.call('POST', '/api/bookings', guest({ checkin: D(40), checkout: D(41), guest_email: 'ana@exemplo.com', guest_name: 'Ana Lima' }));
  const { code, token } = c.json; const id = db.get('SELECT mp_payment_id FROM bookings WHERE code = ?', code).mp_payment_id;
  mp.payments[id].status = 'approved';
  assert.equal((await anon.call('GET', `/api/bookings/${code}?t=${token}`)).json.status, 'confirmada', 'status consultado direto na API do MP');

  const c2 = await anon.call('POST', '/api/bookings', guest({ checkin: D(50), checkout: D(51), guest_email: 'bia@exemplo.com', guest_name: 'Bia Costa' }));
  const id2 = db.get('SELECT mp_payment_id FROM bookings WHERE code = ?', c2.json.code).mp_payment_id;
  db.run("UPDATE bookings SET expires_at = datetime('now', '-1 minute') WHERE code = ?", c2.json.code); bookings.sweepExpired();
  assert.equal((await anon.call('POST', '/api/bookings', guest({ checkin: D(50), checkout: D(51), guest_email: 'cris@exemplo.com', guest_name: 'Cris Dias' }))).status, 201, 'outra pessoa pegou o quarto');
  mp.payments[id2].status = 'approved';
  await anon.call('POST', '/api/webhooks/mercadopago', { type: 'payment', data: { id: id2 } });
  const late = (await anon.call('GET', `/api/bookings/${c2.json.code}?t=${c2.json.token}`)).json;
  assert.equal(late.status, 'pago_sem_vaga', 'pagou depois de expirar e o quarto já foi vendido: aparece para reembolso');
  const lb = db.get('SELECT id FROM bookings WHERE code = ?', c2.json.code);
  assert.equal((await admin.call('PUT', '/api/admin/bookings/' + lb.id, { action: 'cancel' })).json.status, 'cancelada');
});

test('falha ao criar o Pix no Mercado Pago cancela a reserva (não deixa quarto preso)', async () => {
  mp.fail = true;
  const r = await anon.call('POST', '/api/bookings', guest({ checkin: D(60), checkout: D(61), guest_email: 'f@exemplo.com', guest_name: 'Fulano Teste' }));
  mp.fail = false;
  assert.equal(r.status, 502);
  assert.equal(db.get("SELECT status FROM bookings WHERE guest_email = 'f@exemplo.com'").status, 'cancelada');
  assert.equal((await anon.call('POST', '/api/bookings', guest({ checkin: D(60), checkout: D(61), guest_email: 'g@exemplo.com', guest_name: 'Gente Boa' }))).status, 201);
});

test('páginas públicas, admin, sitemap e arquivos internos protegidos', async () => {
  for (const p of ['/', '/reservar.html', '/contato.html', '/privacidade.html', '/admin/', '/admin/js/views-hotel.js', '/css/site.css', '/js/qr.js', '/assets/img/fachada.jpg', '/robots.txt', '/sitemap.xml']) assert.equal((await fetch(ctx.base + p)).status, 200, p);
  for (const p of ['/package.json', '/backend/server.js', '/.env', '/data/', '/tests/hotel.test.js', '/admin/js/../../package.json', '/historia.html']) assert.equal((await fetch(ctx.base + p)).status, 404, p);
  const h = await (await fetch(ctx.base + '/')).text();
  assert.ok(h.includes('<title>Hotel Casulo') && h.includes('https://hotelcasulo.teste.br/'));
  assert.ok(!(await (await fetch(ctx.base + '/sitemap.xml')).text()).includes('/admin'));
  const csp = (await fetch(ctx.base + '/')).headers.get('content-security-policy');
  assert.ok(csp.includes("script-src 'self'") && !csp.includes('unsafe-eval'));
});

test('painel: recepção não acessa quartos/configurações; administrador gerencia quartos e preço', async () => {
  assert.equal((await staff.call('GET', '/api/admin/rooms')).status, 403);
  assert.equal((await staff.call('GET', '/api/admin/settings')).status, 403);
  const c = await admin.call('POST', '/api/admin/rooms', { name: 'Quarto Casal', description: '', capacity: 2, quantity: 2, price_cents: 9990, active: true });
  assert.equal(c.status, 201);
  assert.equal((await admin.call('POST', '/api/admin/rooms', { name: 'x', capacity: 2, quantity: 1, price_cents: 0 })).status, 422);
  const s = (await anon.call('GET', '/api/site')).json; assert.equal(s.rooms.length, 2);
  assert.equal((await admin.call('DELETE', '/api/admin/rooms/' + c.json.id)).status, 200);
  assert.equal((await admin.call('DELETE', '/api/admin/rooms/1')).status, 409, 'quarto com reservas não é excluído');
  const sum = (await staff.call('GET', '/api/admin/summary')).json; assert.equal(sum.pix_mode, 'mercadopago'); assert.ok(sum.latest.length);
});

test('contato chega ao painel', async () => {
  const r = await anon.call('POST', '/api/contact', { name: 'Maria', email: 'm@exemplo.com', subject: 'Dúvida', message: 'Vocês aceitam animais de estimação?', consent: true });
  assert.equal(r.status, 201);
  assert.equal((await staff.call('GET', '/api/admin/contacts')).json.total, 1);
});

test('reserva respeita o limite de 2 adultos + 1 criança e guarda a composição', async () => {
  const mk = (over) => anon.call('POST', '/api/bookings', guest({ checkin: D(100), checkout: D(101), ...over }));
  assert.equal((await mk({ adults: 3, children: 0 })).status, 422);
  assert.equal((await mk({ adults: 2, children: 2 })).status, 422);
  assert.equal((await mk({ adults: 1, children: -1 })).status, 422);
  const ok = await mk({ adults: 2, children: 1 });
  assert.equal(ok.status, 201);
  const v = (await anon.call('GET', `/api/bookings/${ok.json.code}?t=${ok.json.token}`)).json;
  assert.equal(v.adults, 2); assert.equal(v.children, 1); assert.equal(v.guests, 3); assert.equal(v.guests_label, '2 adultos + 1 criança');
});

test('datas ocupadas: depois de reservar, o quarto some das datas e o calendário informa o período', async () => {
  const ci = D(120), co = D(123);
  const c = await anon.call('POST', '/api/bookings', guest({ checkin: ci, checkout: co, adults: 2, children: 0 }));
  assert.equal(c.status, 201);
  const q = (a, b) => anon.call('GET', `/api/availability?checkin=${a}&checkout=${b}&adults=2`);
  assert.equal((await q(ci, co)).json.items[0].available, 0, 'mesmo período: esgotado');
  assert.equal((await q(D(121), D(122))).json.items[0].available, 0, 'dentro do período: esgotado');
  assert.equal((await q(D(119), D(121))).json.items[0].available, 0, 'sobreposição na entrada');
  assert.equal((await q(D(122), D(125))).json.items[0].available, 0, 'sobreposição na saída');
  assert.equal((await q(co, D(125))).json.items[0].available, 1, 'a saída libera o quarto no mesmo dia');
  assert.equal((await q(D(117), ci)).json.items[0].available, 1, 'terminar no dia da entrada é permitido');
  assert.equal((await anon.call('POST', '/api/bookings', guest({ checkin: D(121), checkout: D(124), adults: 2, children: 0 }))).status, 409, 'não deixa reservar de novo');
  const b = (await anon.call('GET', '/api/availability/blocked')).json.ranges;
  assert.ok(b.some((r) => r.from === ci && r.to === co), 'período aparece como indisponível');
});

test('arquivo de verificação do Google Search Console é servido na raiz, intacto', async () => {
  const r = await fetch(ctx.base + '/google99f031fa8659065d.html');
  assert.equal(r.status, 200);
  assert.equal((await r.text()).trim(), 'google-site-verification: google99f031fa8659065d.html');
});
