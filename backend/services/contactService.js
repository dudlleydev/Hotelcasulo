'use strict';
/** Mensagens da página de contato (caem no painel). Nenhum IP é guardado. */
const db = require('../lib/db');
const { E } = require('../lib/errors');
const { Fields, digits, isValidPhone, isValidEmail } = require('../lib/validators');
const iso = (s) => (s ? String(s).replace(' ', 'T') + 'Z' : null);

function createContact(body) {
  if (body && typeof body.website === 'string' && body.website.trim()) return { ok: true, ignored: true };
  const f = new Fields(body);
  f.str('name', 'Nome', { min: 2, max: 100 });
  f.str('email', 'E-mail', { max: 120, required: false });
  f.str('phone', 'Telefone / WhatsApp', { max: 25, required: false });
  f.str('subject', 'Assunto', { min: 3, max: 120 });
  f.str('message', 'Mensagem', { min: 10, max: 3000, multiline: true });
  if (!f.bool('consent')) f.fail('consent', 'Para enviar, marque que concorda com a Política de Privacidade.');
  const v = f.done();
  const fields = {};
  if (!v.email && !v.phone) fields.email = 'Informe um e-mail ou telefone para podermos responder.';
  if (v.email && !isValidEmail(v.email.toLowerCase())) fields.email = 'E-mail inválido.';
  if (v.phone && !isValidPhone(v.phone)) fields.phone = 'Informe o telefone com DDD.';
  if (Object.keys(fields).length) throw E.validation(fields);
  db.run('INSERT INTO contacts (name, email, phone, subject, message) VALUES (?, ?, ?, ?, ?)', v.name, v.email ? v.email.toLowerCase() : null, v.phone ? digits(v.phone) : null, v.subject, v.message);
  return { ok: true };
}
const cview = (c) => ({ id: c.id, name: c.name, email: c.email || '', phone: c.phone || '', subject: c.subject, message: c.message, status: c.status, created_at: iso(c.created_at) });
function listContacts({ status, page = 1, limit = 20 } = {}) {
  limit = Math.min(100, Math.max(1, Number(limit) || 20)); page = Math.max(1, Number(page) || 1);
  const ok = ['nova', 'lida', 'respondida'].includes(status);
  const total = db.get(`SELECT COUNT(*) AS n FROM contacts${ok ? ' WHERE status = ?' : ''}`, ...(ok ? [status] : [])).n;
  const rows = db.all(`SELECT * FROM contacts${ok ? ' WHERE status = ?' : ''} ORDER BY CASE status WHEN 'nova' THEN 0 ELSE 1 END, created_at DESC, id DESC LIMIT ? OFFSET ?`, ...(ok ? [status] : []), limit, (page - 1) * limit);
  return { items: rows.map(cview), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
}
function setContactStatus(id, status) {
  if (!['nova', 'lida', 'respondida'].includes(status)) throw E.validation({ status: 'Situação inválida.' });
  if (!db.run('UPDATE contacts SET status = ? WHERE id = ?', status, id).changes) throw E.notFound('Mensagem não encontrada.');
}
function removeContact(id) { if (!db.run('DELETE FROM contacts WHERE id = ?', id).changes) throw E.notFound('Mensagem não encontrada.'); }
const contactCounts = () => ({ nova: db.get("SELECT COUNT(*) AS n FROM contacts WHERE status = 'nova'").n, total: db.get('SELECT COUNT(*) AS n FROM contacts').n });

module.exports = { createContact, listContacts, setContactStatus, removeContact, contactCounts };
