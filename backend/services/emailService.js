'use strict';
/**
 * E-mails transacionais com FILA: cada envio é gravado no banco e um trabalhador tenta enviar (até 5 vezes, com espera crescente).
 * Assim, uma falha do Gmail/SMTP nunca derruba a confirmação da reserva. O PDF de check-in vai anexado ao hóspede.
 */
const fs = require('node:fs');
const path = require('node:path');
const db = require('../lib/db');
const config = require('../config');
const mailer = require('../lib/mailer');
const logger = require('../lib/logger');
const settings = require('./settingsService');
const { sqlIn } = require('../lib/dates');

const PDF = path.join(__dirname, '..', 'private', 'Casulo_Hotel_Checkin.pdf');
const MAX_TRIES = 5;
const esc = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dmy = (ymd) => String(ymd).split('-').reverse().join('/');
const fmtPhone = (d) => { d = String(d || '').replace(/\D/g, ''); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : d; };
const waNumber = (digits) => { const d = String(digits || '').replace(/\D/g, ''); return d.length <= 11 ? '55' + d : d; };

/** Texto padrão com os dados da reserva (e-mail ao hotel, e mensagem de WhatsApp). */
function bookingSummary(b, s) {
  return [
    `Reserva ${b.code}`,
    `Hóspede: ${b.guest_name}`,
    `Telefone: ${fmtPhone(b.guest_phone)}`,
    `E-mail: ${b.guest_email}`,
    `Quarto: ${b.room_name}`,
    `Check-in: ${dmy(b.checkin)} (a partir das ${s.checkin_time})`,
    `Check-out: ${dmy(b.checkout)} (até às ${s.checkout_time})`,
    `Diárias: ${b.nights} · Hóspedes: ${b.adults} adulto(s)${b.children ? ' + ' + b.children + ' criança' : ''}`,
    `Total: ${brl(b.total_cents)} (Pix)`,
  ].join('\n');
}
/** Mensagem pronta para o WhatsApp do hotel. */
function whatsappText(b, s, status) {
  return `${status}\n\n${bookingSummary(b, s)}`;
}
const waLink = (digits, text) => `https://wa.me/${waNumber(digits)}?text=${encodeURIComponent(text)}`;

function guestMail(b, s) {
  const base = config.baseUrl;
  const link = `${base}/reservar.html?c=${encodeURIComponent(b.code)}&t=${encodeURIComponent(b.access_token)}`;
  const text = `Olá, ${b.guest_name.split(' ')[0]}!

Sua reserva no ${s.hotel_name} está CONFIRMADA. Seja bem-vindo!

${bookingSummary(b, s)}

COMO FUNCIONA O SEU CHECK-IN (autônomo):
1. Acesso à recepção: abra a porta com a senha enviada pelo WhatsApp.
2. Retire seu kit de hospedagem: no lado direito da recepção, pegue o kit do número do seu quarto.
3. Retire a chave do quarto: abra o cofre com a senha enviada e pegue a chave.

As senhas de acesso e o número do seu quarto chegam pelo WhatsApp${b.guest_phone ? ' (' + fmtPhone(b.guest_phone) + ')' : ''}. Por segurança, não compartilhe suas senhas com terceiros.
Em anexo, o PDF com o passo a passo do check-in.

Ver minha reserva: ${link}
Você também pode entrar em ${base}/entrar.html com este e-mail.
${s.whatsapp ? `\nDúvidas? WhatsApp: ${waLink(s.whatsapp, 'Olá! Tenho uma dúvida sobre a reserva ' + b.code)}` : ''}

${s.hotel_name} — Tudo o que você precisa para dormir bem.`;
  const row = (k, v) => `<tr><td style="padding:4px 12px 4px 0;color:#6b6b60">${k}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#232320">
<div style="background:#24503f;color:#fff;padding:22px 24px;border-radius:12px 12px 0 0"><div style="font-size:12px;letter-spacing:.14em">${esc(s.hotel_name.toUpperCase())}</div><div style="font-size:22px;margin-top:6px">Reserva confirmada!</div></div>
<div style="border:1px solid #e3dccb;border-top:0;padding:22px 24px;border-radius:0 0 12px 12px">
<p>Olá, ${esc(b.guest_name.split(' ')[0])}! Seja bem-vindo ao ${esc(s.hotel_name)}.</p>
<table style="font-size:14px">${row('Código', b.code)}${row('Quarto', b.room_name)}${row('Check-in', dmy(b.checkin) + ' a partir das ' + s.checkin_time)}${row('Check-out', dmy(b.checkout) + ' até às ' + s.checkout_time)}${row('Diárias', b.nights)}${row('Total pago', brl(b.total_cents))}</table>
<h3 style="margin:20px 0 8px">Seu check-in em 3 passos</h3>
<ol style="padding-left:20px;line-height:1.6"><li><b>Acesso à recepção</b> — abra a porta com a senha enviada pelo WhatsApp.</li><li><b>Retire seu kit de hospedagem</b> — no lado direito da recepção, o kit do número do seu quarto.</li><li><b>Retire a chave do quarto</b> — abra o cofre com a senha enviada e pegue a chave.</li></ol>
<p style="background:#f4ede0;padding:12px;border-radius:8px;font-size:14px">As senhas e o número do quarto chegam pelo <b>WhatsApp</b>. Por segurança, não compartilhe suas senhas com terceiros. O PDF com o passo a passo está em anexo.</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#24503f;color:#fff;padding:11px 18px;border-radius:8px;text-decoration:none">Ver minha reserva</a></p>
</div></div>`;
  return { subject: `Reserva confirmada ${b.code} — ${s.hotel_name}`, text, html };
}

function hotelMail(b, s, noRoom) {
  const head = noRoom ? 'ATENÇÃO: PAGAMENTO RECEBIDO, MAS O QUARTO JÁ FOI OCUPADO — reembolsar ou realocar.' : 'RESERVA CONFIRMADA E PAGA';
  const msg = whatsappText(b, s, head);
  const wa = s.whatsapp ? waLink(s.whatsapp, msg) : '';
  const guestWa = b.guest_phone ? waLink(b.guest_phone, `Olá, ${b.guest_name.split(' ')[0]}! Sua reserva ${b.code} no ${s.hotel_name} está confirmada. Seguem as senhas de acesso e o número do seu quarto:`) : '';
  const text = `${head}\n\n${bookingSummary(b, s)}\n\nAção: enviar ao hóspede, pelo WhatsApp, as senhas de acesso e o número do quarto.\n${guestWa ? 'Abrir conversa com o hóspede: ' + guestWa + '\n' : ''}${wa ? 'Enviar estes dados ao WhatsApp do hotel: ' + wa + '\n' : ''}`;
  return { subject: `${noRoom ? '[ATENÇÃO] Pago sem vaga' : 'Nova reserva paga'} ${b.code} — ${b.guest_name}`, text, html: null };
}

function enqueue({ bookingId = null, kind, to, subject, text, html = null, attachPdf = false }) {
  return db.run('INSERT INTO emails (booking_id, kind, to_email, subject, body_text, body_html, attach_pdf) VALUES (?,?,?,?,?,?,?)',
    bookingId, kind, to, subject, text, html, attachPdf ? 1 : 0).lastInsertRowid;
}

/** Chamado quando o pagamento é aprovado: e-mail ao hóspede (com PDF) + aviso ao hotel. Seguro para chamar mais de uma vez. */
function queueBookingEmails(bookingId, { force = false } = {}) {
  const b = db.get('SELECT * FROM bookings WHERE id = ?', bookingId);
  if (!b || !['confirmada', 'pago_sem_vaga'].includes(b.status)) return 0;
  if (!force && db.get('SELECT id FROM emails WHERE booking_id = ? AND kind IN (?, ?) LIMIT 1', b.id, 'hospede', 'hotel')) return 0;
  const s = settings.getAll();
  let n = 0;
  if (b.status === 'confirmada') { const m = guestMail(b, s); enqueue({ bookingId: b.id, kind: 'hospede', to: b.guest_email, ...m, attachPdf: true }); n++; }
  const dest = s.notify_email || s.contact_email;
  if (dest) { const m = hotelMail(b, s, b.status === 'pago_sem_vaga'); enqueue({ bookingId: b.id, kind: 'hotel', to: dest, ...m }); n++; }
  kick();
  return n;
}
function queueGuestCode(email, code) {
  const s = settings.getAll();
  const text = `Seu código de acesso ao ${s.hotel_name} é: ${code}\n\nEle vale por 10 minutos. Se não foi você, ignore este e-mail.`;
  const html = `<div style="font-family:Arial,sans-serif"><p>Seu código de acesso ao ${esc(s.hotel_name)}:</p><p style="font-size:30px;letter-spacing:6px;font-weight:bold">${esc(code)}</p><p>Vale por 10 minutos. Se não foi você, ignore este e-mail.</p></div>`;
  const id = enqueue({ kind: 'codigo', to: email, subject: `Seu código de acesso: ${code}`, text, html });
  kick();
  return id;
}

let busy = false;
async function processQueue() {
  if (busy) return;
  busy = true;
  try {
    const rows = db.all("SELECT * FROM emails WHERE status = 'pendente' AND next_try_at <= datetime('now') ORDER BY id LIMIT 10");
    if (!rows.length) return;
    if (!mailer.enabled()) return; // continua pendente até o SMTP ser configurado
    for (const e of rows) {
      try {
        const attachments = [];
        if (e.attach_pdf) {
          if (!fs.existsSync(PDF)) throw new Error('PDF de check-in não encontrado no servidor.');
          attachments.push({ filename: 'Casulo_Hotel_Checkin.pdf', content: fs.readFileSync(PDF), contentType: 'application/pdf' });
        }
        await mailer.send({ to: e.to_email, subject: e.subject, text: e.body_text, html: e.body_html || undefined, attachments, replyTo: settings.getAll().contact_email || undefined });
        db.run("UPDATE emails SET status = 'enviado', sent_at = datetime('now'), tries = tries + 1, last_error = NULL WHERE id = ?", e.id);
      } catch (err) {
        const tries = e.tries + 1;
        const dead = tries >= MAX_TRIES || e.kind === 'codigo' && tries >= 2;
        db.run('UPDATE emails SET tries = ?, last_error = ?, status = ?, next_try_at = ? WHERE id = ?', tries, String(err.message).slice(0, 300), dead ? 'erro' : 'pendente', sqlIn(Math.min(3600, 60 * 2 ** tries) * 1000), e.id);
        logger.warn(`E-mail #${e.id} (${e.kind}) falhou: ${err.message}`);
      }
    }
  } catch (err) { logger.error('Fila de e-mails: ' + err.message); } finally { busy = false; }
}
const kick = () => { setImmediate(() => { processQueue().catch(() => {}); }); };

let timer = null;
const start = () => { if (!timer) { timer = setInterval(() => processQueue().catch(() => {}), 30_000); timer.unref(); } };
const stop = () => { if (timer) { clearInterval(timer); timer = null; } };

/** Estado para o painel. */
function overview() {
  const c = (st) => db.get('SELECT COUNT(*) AS n FROM emails WHERE status = ?', st).n;
  return { configured: mailer.enabled(), pending: c('pendente'), failed: c('erro'), sent: c('enviado') };
}
function forBooking(bookingId) {
  return db.all('SELECT id, kind, to_email, status, tries, last_error, sent_at, created_at FROM emails WHERE booking_id = ? ORDER BY id DESC', bookingId);
}
/** Reenvia (ou cria de novo) os e-mails de uma reserva paga. */
function resend(bookingId) { const n = queueBookingEmails(bookingId, { force: true }); return n; }
/** Recoloca na fila os que deram erro. */
function retryFailed() { const r = db.run("UPDATE emails SET status = 'pendente', tries = 0, next_try_at = datetime('now') WHERE status = 'erro' AND kind <> 'codigo'"); kick(); return r.changes; }

module.exports = { queueBookingEmails, queueGuestCode, processQueue, start, stop, overview, forBooking, resend, retryFailed, waLink, whatsappText, bookingSummary, PDF };
