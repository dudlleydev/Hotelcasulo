'use strict';
/**
 * Pix pelo Mercado Pago (API de Pagamentos). Só é usado se MP_ACCESS_TOKEN estiver definido no .env / hospedagem.
 * Fluxo: o servidor cria o pagamento Pix -> devolve o QR/"copia e cola" ao hóspede -> o Mercado Pago avisa (webhook)
 * e/ou a página consulta o status. A confirmação SEMPRE vem de uma consulta do servidor ao Mercado Pago (nunca do corpo do webhook).
 */
const crypto = require('node:crypto');
const config = require('../config');
const { E } = require('../lib/errors');
const logger = require('../lib/logger');
const { nowLocal } = require('../lib/dates');

const enabled = () => !!config.pix.mpToken;

/** Data com o deslocamento do fuso do site, como o Mercado Pago pede (ex.: 2026-12-27T10:00:00.000-04:00). */
function isoWithOffset(date) {
  const l = nowLocal(date);
  const [y, m, d] = l.date.split('-').map(Number);
  const localMs = Date.UTC(y, m - 1, d, Math.floor(l.minutes / 60), l.minutes % 60, date.getUTCSeconds(), 0);
  const off = Math.round((localMs - (Math.floor(date.getTime() / 1000) * 1000)) / 60000);
  const sign = off < 0 ? '-' : '+', a = Math.abs(off);
  const p2 = (n) => String(n).padStart(2, '0');
  const shifted = new Date(localMs);
  return `${shifted.getUTCFullYear()}-${p2(shifted.getUTCMonth() + 1)}-${p2(shifted.getUTCDate())}T${p2(shifted.getUTCHours())}:${p2(shifted.getUTCMinutes())}:${p2(shifted.getUTCSeconds())}.000${sign}${p2(Math.floor(a / 60))}:${p2(a % 60)}`;
}

async function call(method, path, body, idem) {
  let res;
  try {
    res = await fetch(config.pix.mpApi + path, {
      method,
      headers: { Authorization: 'Bearer ' + config.pix.mpToken, 'Content-Type': 'application/json', ...(idem ? { 'X-Idempotency-Key': idem } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) { logger.error('Mercado Pago: sem resposta (' + e.message + ')'); throw E.provider('Não foi possível falar com o Mercado Pago agora.'); }
  let json = null;
  try { json = await res.json(); } catch (e) { /* corpo vazio */ }
  if (!res.ok) {
    logger.error(`Mercado Pago ${method} ${path} -> HTTP ${res.status} ${json && (json.message || json.error) ? '(' + (json.message || json.error) + ')' : ''}`);
    throw E.provider('O Mercado Pago recusou a criação do Pix.');
  }
  return json;
}

/** @returns {{id:string,status:string,qr_code:string,qr_code_base64:string}} */
async function createPix({ code, totalCents, description, name, email, cpf, expiresAt }) {
  const parts = String(name).trim().split(/\s+/);
  const body = {
    transaction_amount: Number((totalCents / 100).toFixed(2)),
    description: String(description).slice(0, 200),
    payment_method_id: 'pix',
    external_reference: code,
    date_of_expiration: isoWithOffset(expiresAt),
    payer: { email, first_name: parts[0], last_name: parts.slice(1).join(' ') || parts[0], identification: { type: 'CPF', number: cpf } },
  };
  if (config.https) body.notification_url = config.baseUrl + '/api/webhooks/mercadopago';
  const p = await call('POST', '/v1/payments', body, crypto.randomUUID());
  const td = p && p.point_of_interaction && p.point_of_interaction.transaction_data;
  if (!p || !p.id || !td || !td.qr_code) throw E.provider('Resposta inesperada do Mercado Pago.');
  return { id: String(p.id), status: p.status, qr_code: td.qr_code, qr_code_base64: td.qr_code_base64 || '' };
}
async function getPayment(id) {
  if (!/^\d{1,20}$/.test(String(id))) throw E.badRequest('Pagamento inválido.');
  return call('GET', '/v1/payments/' + id);
}
module.exports = { enabled, createPix, getPayment, isoWithOffset };
