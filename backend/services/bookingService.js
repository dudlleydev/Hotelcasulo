'use strict';
/**
 * Reservas: disponibilidade, criação, pagamento por Pix e gestão no painel.
 * Regras:
 *  - preço em centavos (inteiro); total = diárias x noites; sem café da manhã (não é vendido).
 *  - a reserva "segura" o quarto por BOOKING_HOLD_MINUTES enquanto aguarda o Pix; depois expira sozinha.
 *  - Pix automático (Mercado Pago) confirma sozinho; Pix manual (chave do hotel) é confirmado pela recepção no painel.
 *  - a checagem de vaga e o INSERT acontecem na mesma transação (sem overbooking por cliques simultâneos).
 */
const crypto = require('node:crypto');
const db = require('../lib/db');
const config = require('../config');
const logger = require('../lib/logger');
const { E } = require('../lib/errors');
const { Fields, digits, maskCpf, likeEscape, isValidPhone } = require('../lib/validators');
const { isYmd, todayLocal, addDays, diffDays, sqlDate, sqlNow, iso } = require('../lib/dates');
const { safeEqual } = require('../lib/security');
const { buildPayload } = require('../lib/pix');
const rooms = require('./roomService');
const settings = require('./settingsService');
const mp = require('./mercadoPago');
const emails = require('./emailService');
const wa = require('./whatsappService');

const STATUS = {
  aguardando_pagamento: 'Aguardando pagamento', confirmada: 'Confirmada', concluida: 'Concluída',
  cancelada: 'Cancelada', expirada: 'Expirada', pago_sem_vaga: 'Pago sem vaga (reembolsar)',
};
const PAY = { pendente: 'Pendente', aprovado: 'Aprovado', recusado: 'Recusado', cancelado: 'Cancelado', expirado: 'Expirado' };
const HOLDING_SQL = "(status IN ('confirmada','concluida') OR (status = 'aguardando_pagamento' AND expires_at > ?))";

/* ------------------------------ Pix: modo de operação ------------------------------ */
function pixMode() {
  if (mp.enabled()) return 'mercadopago';
  if (settings.pixStatic().key) return 'manual';
  return null;
}

/* ------------------------------ datas e disponibilidade ------------------------------ */
function checkDates(checkin, checkout) {
  const fields = {};
  const today = todayLocal();
  if (!isYmd(checkin)) fields.checkin = 'Informe a data de entrada.';
  else if (checkin < today) fields.checkin = 'A entrada não pode ser em uma data passada.';
  else if (diffDays(today, checkin) > config.booking.maxAheadDays) fields.checkin = 'Data distante demais para reservar.';
  if (!isYmd(checkout)) fields.checkout = 'Informe a data de saída.';
  else if (!fields.checkin && checkout <= checkin) fields.checkout = 'A saída deve ser depois da entrada.';
  else if (!fields.checkin && diffDays(checkin, checkout) > config.booking.maxNights) fields.checkout = `Máximo de ${config.booking.maxNights} diárias por reserva.`;
  if (Object.keys(fields).length) throw E.validation(fields);
  return diffDays(checkin, checkout);
}

/** Quantos quartos do tipo estão livres em TODAS as noites do período (menor valor entre as noites). */
function freeRooms(room, checkin, checkout, excludeId = 0) {
  const rows = db.all(`SELECT checkin, checkout FROM bookings WHERE room_type_id = ? AND id != ? AND checkin < ? AND checkout > ? AND ${HOLDING_SQL}`,
    room.id, excludeId, checkout, checkin, sqlNow());
  let worst = 0;
  for (let d = checkin; d < checkout; d = addDays(d, 1)) {
    const used = rows.filter((r) => r.checkin <= d && r.checkout > d).length;
    if (used > worst) worst = used;
  }
  return Math.max(0, room.quantity - worst);
}

/** Noites em que NENHUM tipo de quarto tem vaga, agrupadas em períodos [from, to) — to = primeiro dia livre (saída). */
function blockedRanges() {
  sweepExpired();
  const types = rooms.listActive();
  const today = todayLocal();
  const days = config.booking.maxAheadDays;
  if (!types.length) return { ranges: [{ from: today, to: addDays(today, days) }] };
  const rows = db.all(`SELECT room_type_id, checkin, checkout FROM bookings WHERE checkout > ? AND ${HOLDING_SQL}`, today, sqlNow());
  const full = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(today, i);
    full.push(types.every((t) => rows.filter((r) => r.room_type_id === t.id && r.checkin <= d && r.checkout > d).length >= t.quantity));
  }
  const ranges = [];
  for (let i = 0; i < days; i++) {
    if (!full[i]) continue;
    let j = i; while (j < days && full[j]) j++;
    ranges.push({ from: addDays(today, i), to: addDays(today, j) });
    i = j;
  }
  return { ranges };
}

function sweepExpired() {
  const r = db.run("UPDATE bookings SET status = 'expirada', pay_status = CASE WHEN pay_status = 'pendente' THEN 'expirado' ELSE pay_status END, updated_at = datetime('now') WHERE status = 'aguardando_pagamento' AND expires_at <= ?", sqlNow());
  return r.changes;
}

/** Regra do hotel: cada quarto comporta no máximo 2 adultos e 1 criança. */
const MAX_ADULTS = 2, MAX_CHILDREN = 1;
const label = (a, c) => `${a} adulto${a > 1 ? 's' : ''}` + (c ? ` + ${c} criança${c > 1 ? 's' : ''}` : '');
function parseGuests(q) {
  const num = (v) => { const n = Number(v); return Number.isInteger(n) ? n : NaN; };
  const adults = q.adults !== undefined && q.adults !== '' ? num(q.adults) : num(q.guests === undefined || q.guests === '' ? 1 : q.guests); // "guests" antigo = adultos
  const children = q.children !== undefined && q.children !== '' ? num(q.children) : 0;
  if (!(adults >= 1 && adults <= MAX_ADULTS)) return { error: { adults: `Cada quarto comporta de 1 a ${MAX_ADULTS} adultos.` } };
  if (!(children >= 0 && children <= MAX_CHILDREN)) return { error: { children: `Cada quarto comporta até ${MAX_CHILDREN} criança.` } };
  return { adults, children, guests: adults + children };
}

function search(q) {
  const g = parseGuests(q);
  if (g.error) throw E.validation(g.error);
  const { adults, children, guests } = g;
  const nights = checkDates(q.checkin, q.checkout);
  const items = rooms.listActive()  .map((r) => ({
    id: r.id, name: r.name, description: r.description, image_url: r.image_url,
    rate_cents: r.price_cents, nights, total_cents: r.price_cents * nights, available: freeRooms(r, q.checkin, q.checkout),
  }));
  return { checkin: q.checkin, checkout: q.checkout, nights, guests, adults, children, guests_label: label(adults, children), items, breakfast: false, pix: pixMode() !== null };
}

/* ------------------------------ criação ------------------------------ */
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rnd = (n) => Array.from(crypto.randomBytes(n), (x) => ALPHA[x % ALPHA.length]).join('');
function newCode() {
  for (let i = 0; i < 10; i++) { const c = 'HC-' + rnd(6); if (!db.get('SELECT 1 AS x FROM bookings WHERE code = ?', c)) return c; }
  throw E.unavailable('CODE', 'Tente novamente em instantes.');
}

async function create(body) {
  if (body && typeof body.website === 'string' && body.website.trim()) throw E.badRequest('Requisição inválida.'); // campo-isca
  const mode = pixMode();
  if (!mode) throw E.unavailable('PIX_NOT_CONFIGURED', 'O pagamento por Pix ainda não está configurado neste site. Fale com o hotel para reservar.');
  const f = new Fields(body);
  const roomId = f.int('room_type_id', 'Quarto', { min: 1 });
  f.str('checkin', 'Entrada', { max: 10 }); f.str('checkout', 'Saída', { max: 10 });
  const rawG = { adults: body && body.adults, children: body && body.children, guests: body && body.guests };
  f.str('guest_name', 'Nome completo', { min: 5, max: 100, pattern: /^\S+(\s+\S+)+$/, patternMsg: 'Informe nome e sobrenome.' });
  f.email('guest_email', 'E-mail'); f.phone('guest_phone'); f.cpf('guest_cpf');
  f.str('notes', 'Observações', { max: 500, required: false, multiline: true });
  if (!f.bool('consent')) f.fail('consent', 'Para reservar, marque que concorda com a Política de Privacidade.');
  const v = f.done();
  const pg = parseGuests(rawG);
  if (pg.error) throw E.validation(pg.error);
  const { adults, children, guests } = pg;
  const nights = checkDates(v.checkin, v.checkout);

  const out = db.tx(() => {
    sweepExpired();
    const room = rooms.get(roomId);
    if (!room || !room.active || room.quantity < 1) throw E.validation({ room_type_id: 'Este quarto não está disponível.' });
    if (freeRooms(room, v.checkin, v.checkout) < 1) throw E.conflict('Não há quarto disponível nessas datas. Escolha outras datas.', 'NO_AVAILABILITY');
    const code = newCode(), token = crypto.randomBytes(18).toString('base64url');
    const expires = new Date(Date.now() + config.booking.holdMinutes * 60_000);
    const id = db.run(`INSERT INTO bookings (code, access_token, room_type_id, room_name, checkin, checkout, nights, guests, adults, children, rate_cents, total_cents,
        guest_name, guest_email, guest_phone, guest_cpf, notes, expires_at, pay_provider) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      code, token, room.id, room.name, v.checkin, v.checkout, nights, guests, adults, children, room.price_cents, room.price_cents * nights,
      v.guest_name, v.guest_email, v.guest_phone, v.guest_cpf, v.notes || null, sqlDate(expires), mode === 'mercadopago' ? 'mercadopago' : 'manual').lastInsertRowid;
    return { id, code, token, expires, total: room.price_cents * nights };
  });

  // pagamento (fora da transação: faz chamada de rede)
  try {
    const b = db.get('SELECT * FROM bookings WHERE id = ?', out.id);
    if (mode === 'mercadopago') {
      const p = await mp.createPix({ code: b.code, totalCents: b.total_cents, description: `${settings.getAll().hotel_name} - ${b.nights} diária(s) - ${b.code}`,
        name: b.guest_name, email: b.guest_email, cpf: b.guest_cpf, expiresAt: out.expires });
      db.run('UPDATE bookings SET mp_payment_id = ?, pix_payload = ?, pix_qr_base64 = ? WHERE id = ?', p.id, p.qr_code, p.qr_code_base64, b.id);
    } else {
      const ps = settings.pixStatic();
      db.run('UPDATE bookings SET pix_payload = ? WHERE id = ?', buildPayload({ key: ps.key, name: ps.name, city: ps.city, amountCents: b.total_cents, txid: b.code.replace('-', '') }), b.id);
    }
  } catch (e) {
    db.run("UPDATE bookings SET status = 'cancelada', pay_status = 'cancelado', updated_at = datetime('now') WHERE id = ?", out.id);
    throw e;
  }
  wa.queue(out.id, 'nova');
  return { code: out.code, token: out.token };
}

/* ------------------------------ visão pública (do hóspede) ------------------------------ */
function guestView(b) {
  const s = settings.getAll();
  const pending = b.status === 'aguardando_pagamento';
  return {
    code: b.code, status: b.status, status_label: STATUS[b.status], pay_status: b.pay_status, pay_provider: b.pay_provider,
    room_name: b.room_name, checkin: b.checkin, checkout: b.checkout, nights: b.nights, guests: b.guests, adults: b.adults, children: b.children, guests_label: label(b.adults, b.children),
    rate_cents: b.rate_cents, total_cents: b.total_cents, guest_name: b.guest_name, guest_email: b.guest_email, guest_phone: b.guest_phone,
    guest_cpf: maskCpf(b.guest_cpf), notes: b.notes || '', breakfast: false,
    expires_at: pending ? iso(b.expires_at) : null,
    pix_payload: pending ? b.pix_payload : null, pix_qr_base64: pending && b.pix_qr_base64 ? b.pix_qr_base64 : null,
    paid_claimed: !!b.paid_claimed_at, paid_at: iso(b.paid_at),
    wa_url: ['confirmada', 'concluida'].includes(b.status) && s.whatsapp ? emails.waLink(s.whatsapp, emails.whatsappText(b, s, 'Olá! Minha reserva está confirmada e paga.')) : null,
    hotel: { name: s.hotel_name, address: s.address, city_state: s.city_state, whatsapp: s.whatsapp, email: s.contact_email, checkin_time: s.checkin_time, checkout_time: s.checkout_time, policy: s.policy_text },
  };
}
function byCodeToken(code, token) {
  const b = db.get('SELECT * FROM bookings WHERE code = ?', String(code || '').toUpperCase());
  if (!b || typeof token !== 'string' || !safeEqual(token, b.access_token)) throw E.notFound('Reserva não encontrada.');
  return b;
}
/** Status para a página de pagamento: consulta o Mercado Pago se ainda está pendente. */
async function status(code, token) {
  sweepExpired();
  let b = byCodeToken(code, token);
  if (b.status === 'aguardando_pagamento' && b.pay_provider === 'mercadopago' && b.mp_payment_id && mp.enabled()) {
    try { await applyMpPayment(await mp.getPayment(b.mp_payment_id)); } catch (e) { logger.warn('Consulta ao Mercado Pago falhou: ' + e.message); }
    b = db.get('SELECT * FROM bookings WHERE id = ?', b.id);
  }
  return guestView(b);
}
function lookup(body) {
  const f = new Fields(body);
  const code = f.str('code', 'Código da reserva', { max: 12, upper: true }); const email = f.str('email', 'E-mail', { max: 254, lower: true });
  f.done();
  const b = db.get('SELECT * FROM bookings WHERE code = ?', code);
  if (!b || b.guest_email !== email) throw E.notFound('Não encontramos uma reserva com esse código e e-mail.');
  return { code: b.code, token: b.access_token };
}
/** Pix manual: o hóspede avisa que pagou (a recepção confere no extrato e confirma no painel). */
function claimPaid(code, token) {
  const b = byCodeToken(code, token);
  if (b.status !== 'aguardando_pagamento') throw E.conflict('Esta reserva não está aguardando pagamento.', 'NOT_PENDING');
  if (b.pay_provider !== 'manual') throw E.conflict('O pagamento desta reserva é confirmado automaticamente.', 'AUTO');
  db.run("UPDATE bookings SET paid_claimed_at = COALESCE(paid_claimed_at, datetime('now')), updated_at = datetime('now') WHERE id = ?", b.id);
  return guestView(db.get('SELECT * FROM bookings WHERE id = ?', b.id));
}

/* ------------------------------ confirmação de pagamento ------------------------------ */
/** Marca como paga. Se a reserva já expirou, só confirma se o quarto ainda estiver livre; senão vira "pago sem vaga" (reembolsar). */
function markPaid(id, { by = null, source } = {}) {
  const out = markPaidTx(id, { by, source });
  try { emails.queueBookingEmails(id); } catch (e) { logger.error('Fila de e-mails: ' + e.message); }
  const st = db.get('SELECT status FROM bookings WHERE id = ?', id);
  if (st) wa.queue(id, st.status === 'pago_sem_vaga' ? 'sem_vaga' : 'paga');
  return out;
}
function markPaidTx(id, { by = null, source } = {}) {
  return db.tx(() => {
    const b = db.get('SELECT * FROM bookings WHERE id = ?', id);
    if (!b) throw E.notFound('Reserva não encontrada.');
    if (['confirmada', 'concluida'].includes(b.status)) return b;
    if (b.status === 'cancelada') {
      db.run("UPDATE bookings SET pay_status = 'aprovado', paid_at = datetime('now'), status = 'pago_sem_vaga', updated_at = datetime('now') WHERE id = ?", id);
      return db.get('SELECT * FROM bookings WHERE id = ?', id);
    }
    let next = 'confirmada';
    if (b.status !== 'aguardando_pagamento') {
      const room = rooms.get(b.room_type_id);
      if (!room || freeRooms(room, b.checkin, b.checkout, b.id) < 1) next = 'pago_sem_vaga';
    }
    db.run("UPDATE bookings SET status = ?, pay_status = 'aprovado', paid_at = datetime('now'), expires_at = NULL, updated_at = datetime('now') WHERE id = ?", next, id);
    if (by) db.run("INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES (?, 'booking.confirm_payment', 'booking', ?, ?)", by, String(id), source || 'manual');
    return db.get('SELECT * FROM bookings WHERE id = ?', id);
  });
}
/** Aplica um pagamento lido DIRETAMENTE da API do Mercado Pago. */
async function applyMpPayment(p) {
  if (!p || !p.id) return null;
  const b = db.get('SELECT * FROM bookings WHERE mp_payment_id = ?', String(p.id));
  if (!b || b.code !== p.external_reference) return null; // pagamento que não é de nenhuma reserva nossa
  if (p.status === 'approved') {
    if (Math.round(Number(p.transaction_amount) * 100) !== b.total_cents) { logger.error(`Mercado Pago: valor divergente na reserva ${b.code}; não confirmada.`); return null; }
    return markPaid(b.id, { source: 'mercadopago' });
  }
  const map = { rejected: 'recusado', cancelled: 'cancelado', expired: 'expirado' };
  if (map[p.status] && b.pay_status === 'pendente') {
    db.run("UPDATE bookings SET pay_status = ?, updated_at = datetime('now') WHERE id = ?", map[p.status], b.id);
    if (b.status === 'aguardando_pagamento' && p.status !== 'rejected') db.run("UPDATE bookings SET status = 'expirada' WHERE id = ?", b.id);
  }
  return b;
}
/** Webhook do Mercado Pago: só usa o id recebido; o resto vem da consulta autenticada à API. */
async function handleWebhook(query, body) {
  const id = (body && body.data && body.data.id) || query['data.id'] || query.id;
  const type = (body && body.type) || query.type || query.topic;
  if (!id || (type && !String(type).startsWith('payment')) || !mp.enabled()) return { ok: true };
  await applyMpPayment(await mp.getPayment(id));
  return { ok: true };
}

/* ------------------------------ painel ------------------------------ */
const adminView = (b) => ({
  id: b.id, code: b.code, status: b.status, status_label: STATUS[b.status], pay_status: b.pay_status, pay_status_label: PAY[b.pay_status], pay_provider: b.pay_provider,
  room_type_id: b.room_type_id, room_name: b.room_name, checkin: b.checkin, checkout: b.checkout, nights: b.nights, guests: b.guests, adults: b.adults, children: b.children, guests_label: label(b.adults, b.children),
  rate_cents: b.rate_cents, total_cents: b.total_cents, guest_name: b.guest_name, guest_email: b.guest_email, guest_phone: b.guest_phone, guest_cpf: b.guest_cpf,
  notes: b.notes || '', admin_notes: b.admin_notes || '', paid_claimed: !!b.paid_claimed_at, paid_at: iso(b.paid_at), created_at: iso(b.created_at), expires_at: iso(b.expires_at),
});
function list({ status, q, from, to, page = 1, limit = 20 } = {}) {
  sweepExpired();
  limit = Math.min(100, Math.max(1, Number(limit) || 20)); page = Math.max(1, Number(page) || 1);
  const where = ['1=1'], args = [];
  if (STATUS[status]) { where.push('status = ?'); args.push(status); }
  if (isYmd(from)) { where.push('checkout >= ?'); args.push(from); }
  if (isYmd(to)) { where.push('checkin <= ?'); args.push(to); }
  if (q && String(q).trim()) { const like = '%' + likeEscape(String(q).trim().slice(0, 80)) + '%'; where.push("(code LIKE ? ESCAPE '\\' OR guest_name LIKE ? ESCAPE '\\' OR guest_email LIKE ? ESCAPE '\\' OR guest_phone LIKE ? ESCAPE '\\')"); args.push(like, like, like, like); }
  const W = where.join(' AND ');
  const total = db.get(`SELECT COUNT(*) AS n FROM bookings WHERE ${W}`, ...args).n;
  const rows = db.all(`SELECT * FROM bookings WHERE ${W} ORDER BY CASE status WHEN 'pago_sem_vaga' THEN 0 WHEN 'aguardando_pagamento' THEN 1 ELSE 2 END, checkin DESC, id DESC LIMIT ? OFFSET ?`, ...args, limit, (page - 1) * limit);
  return { items: rows.map(adminView), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
}
function get(id) {
  const b = db.get('SELECT * FROM bookings WHERE id = ?', id);
  if (!b) throw E.notFound('Reserva não encontrada.');
  const st = settings.getAll(), paid = ['confirmada', 'concluida', 'pago_sem_vaga'].includes(b.status);
  return {
    ...adminView(b), emails: emails.forBooking(b.id), whatsapp: wa.forBooking(b.id), wa_auto: wa.enabled(), email_ready: emails.overview().configured,
    // atalhos de WhatsApp (abrem a conversa com a mensagem pronta; quem envia é uma pessoa)
    wa_guest: paid && b.guest_phone ? emails.waLink(b.guest_phone, `Olá, ${b.guest_name.split(' ')[0]}! Sua reserva ${b.code} no ${st.hotel_name} está confirmada. Seguem as senhas de acesso e o número do seu quarto:`) : null,
    wa_hotel: paid && st.whatsapp ? emails.waLink(st.whatsapp, emails.whatsappText(b, st, 'RESERVA CONFIRMADA E PAGA')) : null,
  };
}
function act(id, body, userId) {
  const b = db.get('SELECT * FROM bookings WHERE id = ?', id);
  if (!b) throw E.notFound('Reserva não encontrada.');
  const f = new Fields(body);
  const action = f.str('action', 'Ação', { max: 20 });
  f.str('admin_notes', 'Anotações internas', { max: 2000, required: false, multiline: true });
  const v = f.done();
  db.run("UPDATE bookings SET admin_notes = ?, updated_at = datetime('now') WHERE id = ?", v.admin_notes || null, id);
  if (action === 'save') return get(id);
  if (action === 'confirm_payment') {
    if (!['aguardando_pagamento', 'expirada', 'pago_sem_vaga'].includes(b.status)) throw E.conflict('Esta reserva não pode ser confirmada.', 'BAD_STATE');
    if (b.status === 'pago_sem_vaga') {
      db.run("UPDATE bookings SET status = 'confirmada', updated_at = datetime('now') WHERE id = ?", id);
      wa.queue(id, 'paga');
      try { emails.queueBookingEmails(id, { force: true }); } catch (e) { logger.error('Fila de e-mails: ' + e.message); }
      return get(id);
    }
    markPaid(id, { by: userId, source: 'manual' });
    return get(id);
  }
  if (action === 'resend_emails') {
    if (!['confirmada', 'concluida', 'pago_sem_vaga'].includes(b.status)) throw E.conflict('Só reservas pagas têm e-mail de confirmação.', 'BAD_STATE');
    emails.resend(id);
    return get(id);
  }
  if (action === 'cancel') {
    if (!['aguardando_pagamento', 'confirmada', 'expirada', 'pago_sem_vaga'].includes(b.status)) throw E.conflict('Esta reserva não pode ser cancelada.', 'BAD_STATE');
    db.run("UPDATE bookings SET status = 'cancelada', expires_at = NULL, pay_status = CASE WHEN pay_status = 'pendente' THEN 'cancelado' ELSE pay_status END, updated_at = datetime('now') WHERE id = ?", id);
    return get(id);
  }
  if (action === 'complete') {
    if (b.status !== 'confirmada') throw E.conflict('Só reservas confirmadas podem ser concluídas.', 'BAD_STATE');
    db.run("UPDATE bookings SET status = 'concluida', updated_at = datetime('now') WHERE id = ?", id);
    return get(id);
  }
  throw E.validation({ action: 'Ação inválida.' });
}
function remove(id) { if (!db.run('DELETE FROM bookings WHERE id = ?', id).changes) throw E.notFound('Reserva não encontrada.'); }

function summary() {
  sweepExpired();
  const today = todayLocal(), n = (sql, ...a) => db.get(sql, ...a).n;
  return {
    today,
    arrivals: n("SELECT COUNT(*) AS n FROM bookings WHERE checkin = ? AND status = 'confirmada'", today),
    departures: n("SELECT COUNT(*) AS n FROM bookings WHERE checkout = ? AND status IN ('confirmada','concluida')", today),
    in_house: n("SELECT COUNT(*) AS n FROM bookings WHERE checkin <= ? AND checkout > ? AND status = 'confirmada'", today, today),
    awaiting: n("SELECT COUNT(*) AS n FROM bookings WHERE status = 'aguardando_pagamento'"),
    claimed: n("SELECT COUNT(*) AS n FROM bookings WHERE status = 'aguardando_pagamento' AND paid_claimed_at IS NOT NULL"),
    no_room: n("SELECT COUNT(*) AS n FROM bookings WHERE status = 'pago_sem_vaga'"),
    upcoming: n("SELECT COUNT(*) AS n FROM bookings WHERE checkin >= ? AND status = 'confirmada'", today),
    pix_mode: pixMode(),
    email: emails.overview(), whatsapp: wa.overview(),
    latest: db.all("SELECT * FROM bookings WHERE status IN ('confirmada','aguardando_pagamento','pago_sem_vaga') ORDER BY id DESC LIMIT 6").map(adminView),
  };
}
let timer = null;
const startSweeper = () => { if (!timer) { timer = setInterval(() => { try { sweepExpired(); } catch (e) { /* ignora */ } }, 60_000); timer.unref(); } };
const stopSweeper = () => { if (timer) { clearInterval(timer); timer = null; } };
module.exports = { blockedRanges, guestView, STATUS, pixMode, search, create, status, lookup, claimPaid, markPaid, handleWebhook, applyMpPayment, list, get, act, remove, summary, sweepExpired, startSweeper, stopSweeper, freeRooms, checkDates };
