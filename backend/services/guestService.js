'use strict';
/**
 * Login do hóspede SEM senha: ele informa o e-mail da reserva, recebe um código de 6 dígitos por e-mail e entra.
 * Só vê reservas feitas com aquele e-mail. Sessão própria (cookie separado do painel), guardada como hash no banco.
 *  - resposta de "enviar código" é sempre igual (não revela se o e-mail tem reserva);
 *  - código vale 10 min, no máximo 5 tentativas, guardado só como hash;
 *  - limites por IP e por e-mail.
 */
const crypto = require('node:crypto');
const db = require('../lib/db');
const config = require('../config');
const { E } = require('../lib/errors');
const { Fields } = require('../lib/validators');
const { sha256, randomToken, safeEqual } = require('../lib/security');
const { sqlIn, sqlNow } = require('../lib/dates');
const { parseCookies, serializeCookie } = require('../lib/http');
const mailer = require('../lib/mailer');
const emails = require('./emailService');
const bookings = require('./bookingService');

const CODE_MIN = 10, MAX_ATTEMPTS = 5, PER_EMAIL_HOUR = 5;
const hashCode = (email, code) => sha256(`${email}:${code}:${config.session.cookieName}`);
const cookieName = () => config.session.guestCookieName;

function requestCode(body) {
  const f = new Fields(body);
  const email = f.str('email', 'E-mail', { max: 254, lower: true });
  f.done();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw E.validation({ email: 'Informe um e-mail válido.' });
  if (!mailer.enabled()) throw E.unavailable('MAIL_OFF', 'O envio de código por e-mail não está disponível agora. Use o código da reserva (HC-XXXXXX) e o e-mail.');
  const generic = { ok: true, message: 'Se existir uma reserva com esse e-mail, enviamos um código de acesso. Ele vale por 10 minutos.' };
  const has = db.get('SELECT 1 AS x FROM bookings WHERE guest_email = ? AND status <> ? LIMIT 1', email, 'cancelada');
  if (!has) return generic;
  const recent = db.get("SELECT COUNT(*) AS n FROM guest_codes WHERE email = ? AND created_at > datetime('now','-1 hour')", email).n;
  if (recent >= PER_EMAIL_HOUR) return generic; // silencioso: não revela nada nem permite spam de e-mails
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  db.run('UPDATE guest_codes SET used = 1 WHERE email = ? AND used = 0', email);
  db.run('INSERT INTO guest_codes (email, code_hash, expires_at) VALUES (?,?,?)', email, hashCode(email, code), sqlIn(CODE_MIN * 60_000));
  emails.queueGuestCode(email, code);
  return generic;
}

function verify(ctx, body) {
  const f = new Fields(body);
  const email = f.str('email', 'E-mail', { max: 254, lower: true });
  const code = f.str('code', 'Código', { max: 6 });
  f.done();
  const bad = () => E.validation({ code: 'Código inválido ou expirado. Peça um novo.' });
  if (!/^\d{6}$/.test(code)) throw bad();
  const row = db.get('SELECT * FROM guest_codes WHERE email = ? AND used = 0 AND expires_at > ? ORDER BY id DESC LIMIT 1', email, sqlNow());
  if (!row) throw bad();
  if (row.attempts >= MAX_ATTEMPTS) { db.run('UPDATE guest_codes SET used = 1 WHERE id = ?', row.id); throw bad(); }
  db.run('UPDATE guest_codes SET attempts = attempts + 1 WHERE id = ?', row.id);
  if (!safeEqual(hashCode(email, code), row.code_hash)) throw bad();
  db.run('UPDATE guest_codes SET used = 1 WHERE id = ?', row.id);
  const token = randomToken(32);
  const ttl = config.session.guestTtlHours * 3600_000;
  db.run('INSERT INTO guest_sessions (id, email, expires_at) VALUES (?,?,?)', sha256(token), email, sqlIn(ttl));
  ctx.cookies.push(serializeCookie(cookieName(), token, { maxAge: ttl / 1000, sameSite: 'Strict' }));
  return { ok: true };
}

/** E-mail do hóspede logado (ou erro 401). */
function current(req) {
  const token = parseCookies(req.headers.cookie)[cookieName()];
  if (!token || token.length < 20 || token.length > 100) return null;
  const s = db.get('SELECT * FROM guest_sessions WHERE id = ? AND expires_at > ?', sha256(token), sqlNow());
  return s ? s.email : null;
}
function mine(ctx) {
  const email = current(ctx.req);
  if (!email) throw E.unauthenticated('Entre com seu e-mail para ver suas reservas.');
  bookings.sweepExpired();
  const rows = db.all("SELECT * FROM bookings WHERE guest_email = ? AND status <> 'cancelada' ORDER BY checkin DESC, id DESC LIMIT 50", email);
  return { email, items: rows.map((b) => ({ ...bookings.guestView(b), access_token: b.access_token })) };
}
function logout(ctx) {
  const token = parseCookies(ctx.req.headers.cookie)[cookieName()];
  if (token) db.run('DELETE FROM guest_sessions WHERE id = ?', sha256(token));
  ctx.cookies.push(serializeCookie(cookieName(), '', { maxAge: 0, sameSite: 'Strict' }));
  return { ok: true };
}
const cleanup = () => { db.run("DELETE FROM guest_sessions WHERE expires_at <= datetime('now')"); db.run("DELETE FROM guest_codes WHERE created_at < datetime('now','-2 day')"); };
module.exports = { requestCode, verify, mine, logout, current, cleanup };
