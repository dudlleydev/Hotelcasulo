'use strict';
/** Configurações editáveis do hotel (tabela settings). Nada de dado do negócio fica no código: tudo é editado no painel. */
const db = require('../lib/db');
const config = require('../config');
const { E } = require('../lib/errors');
const { Fields, digits, isValidPhone, isValidEmail } = require('../lib/validators');

const DEFAULTS = {
  hotel_name: 'Hotel Casulo',
  tagline: 'Conforto, praticidade e autonomia.',
  about_text: 'Tudo o que você precisa para dormir bem. Reserve online, pague pelo Pix e faça seu check-in sozinho, com as senhas enviadas pelo WhatsApp.',
  amenities: '',           // uma comodidade por linha; vazio = a seção não aparece
  address: '',
  city_state: '',
  whatsapp: '67996879248', // só dígitos com DDD; vazio = o botão de WhatsApp não aparece
  contact_email: 'casulonas@gmail.com',
  notify_email: 'casulonas@gmail.com', // recebe o aviso de cada reserva paga
  instagram: '',
  checkin_time: '14:00',
  checkout_time: '12:00',
  policy_text: 'Para alterar ou cancelar uma reserva, fale com o hotel pelo WhatsApp ou e-mail informados no site.',
  pix_key: '',             // chave Pix do hotel (Pix "copia e cola"); usada quando o Mercado Pago não está configurado
  pix_name: '',            // nome do recebedor (como no banco)
  pix_city: '',
  contact_text: 'Dúvidas sobre a hospedagem? Escreva para a gente.',
};
const KEYS = Object.keys(DEFAULTS);
const HIDDEN_PUBLIC = new Set(['pix_key', 'pix_name', 'pix_city', 'notify_email']);

function getAll() {
  const out = { ...DEFAULTS };
  for (const r of db.all('SELECT key, value FROM settings')) if (r.key in DEFAULTS) out[r.key] = r.value;
  return out;
}
/** Visão pública: sem os dados do Pix (o Pix só aparece dentro de uma reserva). */
function publicView() {
  const all = getAll(); for (const k of HIDDEN_PUBLIC) delete all[k];
  all.amenities_list = String(all.amenities || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 30);
  return all;
}
/** Dados efetivos do Pix estático: painel primeiro, depois .env. */
function pixStatic() {
  const s = getAll();
  const key = s.pix_key || config.pix.key || '';
  return { key, name: s.pix_name || config.pix.merchantName || s.hotel_name, city: s.pix_city || config.pix.merchantCity || (s.city_state || '').split(/[-/,]/)[0].trim() || 'BRASIL' };
}
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
function save(body) {
  const f = new Fields(body);
  f.str('hotel_name', 'Nome do hotel', { max: 50 });
  f.str('tagline', 'Frase de apoio', { max: 140, required: false });
  f.str('about_text', 'Texto de apresentação', { max: 600, required: false, multiline: true });
  f.str('amenities', 'Comodidades', { max: 1200, required: false, multiline: true });
  f.str('address', 'Endereço', { max: 160, required: false });
  f.str('city_state', 'Cidade / UF', { max: 60, required: false });
  f.str('whatsapp', 'WhatsApp', { max: 25, required: false });
  f.str('contact_email', 'E-mail de contato', { max: 120, required: false });
  f.str('notify_email', 'E-mail que recebe os avisos de reserva', { max: 120, required: false });
  f.str('instagram', 'Instagram', { max: 40, required: false, pattern: /^@?[A-Za-z0-9._]+$/, patternMsg: 'Use só o nome do perfil, sem link.' });
  f.str('checkin_time', 'Horário de check-in', { max: 5, pattern: HM, patternMsg: 'Use o formato 14:00.' });
  f.str('checkout_time', 'Horário de check-out', { max: 5, pattern: HM, patternMsg: 'Use o formato 12:00.' });
  f.str('policy_text', 'Regras de cancelamento e alteração', { max: 600, required: false, multiline: true });
  f.str('pix_key', 'Chave Pix', { max: 100, required: false, pattern: /^[A-Za-z0-9@.+\-_]+$/, patternMsg: 'Chave Pix inválida (sem espaços).' });
  f.str('pix_name', 'Nome do recebedor do Pix', { max: 60, required: false });
  f.str('pix_city', 'Cidade do recebedor do Pix', { max: 40, required: false });
  f.str('contact_text', 'Texto da página de contato', { max: 400, required: false, multiline: true });
  const v = f.done();
  if (v.whatsapp && !isValidPhone(v.whatsapp)) throw E.validation({ whatsapp: 'Informe o WhatsApp com DDD (10 ou 11 dígitos).' });
  if (v.contact_email && !isValidEmail(v.contact_email.toLowerCase())) throw E.validation({ contact_email: 'E-mail inválido.' });
  if (v.notify_email && !isValidEmail(v.notify_email.toLowerCase())) throw E.validation({ notify_email: 'E-mail inválido.' });
  const clean = { ...v, whatsapp: v.whatsapp ? digits(v.whatsapp) : '', instagram: (v.instagram || '').replace(/^@/, ''), contact_email: (v.contact_email || '').toLowerCase(), notify_email: (v.notify_email || '').toLowerCase() };
  db.tx(() => {
    for (const k of KEYS) {
      db.run(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, k, clean[k] == null ? '' : String(clean[k]));
    }
  });
  return getAll();
}
module.exports = { getAll, publicView, pixStatic, save, DEFAULTS };
