'use strict';
/**
 * Aviso AUTOMÁTICO por WhatsApp ao hotel a cada reserva (criada e paga), com fila e novas tentativas.
 * Dois provedores (escolha por variável de ambiente):
 *  - cloud:    API oficial do WhatsApp Business (Meta). Texto livre só funciona dentro de 24 h depois de o dono
 *              escrever para o número comercial; fora disso é preciso um MODELO aprovado (WHATSAPP_TEMPLATE).
 *  - callmebot: serviço gratuito de terceiros (não oficial) que entrega mensagens ao seu próprio WhatsApp.
 * Sem provedor configurado, nada é enviado (o painel mostra um aviso e os botões manuais continuam).
 */
const db = require('../lib/db');
const config = require('../config');
const logger = require('../lib/logger');
const settings = require('./settingsService');
const emails = require('./emailService');
const { sqlIn } = require('../lib/dates');

const W = () => config.whatsapp;
const enabled = () => {
  const w = W();
  if (w.provider === 'cloud') return !!(w.token && w.phoneId);
  if (w.provider === 'callmebot') return !!w.callmebotKey;
  return false;
};
const digits = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length <= 11 ? '55' + d : d; };
const MAX_TRIES = 6;

function compose(b, s, kind) {
  const head = kind === 'nova' ? 'NOVA RESERVA (aguardando o Pix)' : kind === 'sem_vaga' ? 'ATENÇÃO: PAGO, MAS O QUARTO JÁ FOI OCUPADO' : 'RESERVA CONFIRMADA E PAGA';
  const guestWa = b.guest_phone ? `\n\nFalar com o hóspede: https://wa.me/${digits(b.guest_phone)}` : '';
  const todo = kind === 'paga' ? '\n\nEnviar ao hóspede as senhas de acesso e o número do quarto.' : '';
  return `${s.hotel_name} — ${head}\n\n${emails.bookingSummary(b, s)}${todo}${guestWa}`;
}

/** Coloca a mensagem na fila (1 por reserva e tipo). */
function queue(bookingId, kind) {
  try {
    const b = db.get('SELECT * FROM bookings WHERE id = ?', bookingId);
    if (!b) return;
    const s = settings.getAll();
    if (!s.whatsapp) return;
    if (db.get('SELECT id FROM wa_messages WHERE booking_id = ? AND kind = ?', b.id, kind)) return;
    db.run('INSERT INTO wa_messages (booking_id, kind, to_phone, body) VALUES (?,?,?,?)', b.id, kind, digits(s.whatsapp), compose(b, s, kind));
    kick();
  } catch (e) { logger.error('Fila de WhatsApp: ' + e.message); }
}

async function deliver(m) {
  const w = W();
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
  try {
    let res;
    if (w.provider === 'cloud') {
      const message = w.template
        ? { type: 'template', template: { name: w.template, language: { code: w.templateLang }, components: [{ type: 'body', parameters: [{ type: 'text', text: m.body.replace(/\s*\n\s*/g, ' | ').slice(0, 900) }] }] } }
        : { type: 'text', text: { body: m.body, preview_url: false } };
      res = await fetch(`${w.apiUrl}/${encodeURIComponent(w.phoneId)}/messages`, {
        method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + w.token },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: m.to_phone, ...message }),
      });
    } else {
      const u = new URL(w.callmebotUrl);
      u.search = new URLSearchParams({ phone: '+' + m.to_phone, text: m.body, apikey: w.callmebotKey }).toString();
      res = await fetch(u, { signal: ctl.signal });
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).replace(/\s+/g, ' ').slice(0, 200)}`);
  } finally { clearTimeout(t); }
}

let busy = false;
async function processQueue() {
  if (busy || !enabled()) return;
  busy = true;
  try {
    const rows = db.all("SELECT * FROM wa_messages WHERE status = 'pendente' AND next_try_at <= datetime('now') ORDER BY id LIMIT 10");
    for (const m of rows) {
      try {
        await deliver(m);
        db.run("UPDATE wa_messages SET status = 'enviado', tries = tries + 1, sent_at = datetime('now'), last_error = NULL WHERE id = ?", m.id);
      } catch (err) {
        const tries = m.tries + 1;
        db.run('UPDATE wa_messages SET tries = ?, last_error = ?, status = ?, next_try_at = ? WHERE id = ?', tries, String(err.message).slice(0, 300), tries >= MAX_TRIES ? 'erro' : 'pendente', sqlIn(Math.min(3600, 60 * 2 ** tries) * 1000), m.id);
        logger.warn(`WhatsApp #${m.id} falhou: ${err.message}`);
      }
    }
  } catch (e) { logger.error('Fila de WhatsApp: ' + e.message); } finally { busy = false; }
}
const kick = () => setImmediate(() => { processQueue().catch(() => {}); });
let timer = null;
const start = () => { if (!timer) { timer = setInterval(() => processQueue().catch(() => {}), 30_000); timer.unref(); } };
const stop = () => { if (timer) { clearInterval(timer); timer = null; } };

const overview = () => {
  const c = (st) => db.get('SELECT COUNT(*) AS n FROM wa_messages WHERE status = ?', st).n;
  return { configured: enabled(), provider: W().provider || null, pending: c('pendente'), failed: c('erro'), sent: c('enviado') };
};
const forBooking = (id) => db.all('SELECT id, kind, status, tries, last_error, sent_at FROM wa_messages WHERE booking_id = ? ORDER BY id DESC', id);
const retryFailed = () => { const r = db.run("UPDATE wa_messages SET status = 'pendente', tries = 0, next_try_at = datetime('now') WHERE status = 'erro'"); kick(); return r.changes; };
module.exports = { enabled, queue, processQueue, start, stop, overview, forBooking, retryFailed };
