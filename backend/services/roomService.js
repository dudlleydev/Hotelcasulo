'use strict';
/** Tipos de quarto (nome, preço da diária, quantidade, foto). O preço é guardado em centavos (inteiro). */
const db = require('../lib/db');
const { E } = require('../lib/errors');
const { Fields } = require('../lib/validators');

/** Diária inicial combinada com o dono do hotel: R$ 79,90. Pode ser alterada no painel (Quartos). */
const DEFAULT_RATE_CENTS = 7990;

function seed() {
  if (db.get('SELECT 1 AS x FROM room_types LIMIT 1')) return;
  db.run('INSERT INTO room_types (name, description, capacity, quantity, price_cents, position) VALUES (?, ?, ?, ?, ?, 0)',
    'Quarto Standard', 'Quarto confortável para descansar. Diária sem café da manhã.', 2, 1, DEFAULT_RATE_CENTS);
}
const view = (r) => ({ id: r.id, name: r.name, description: r.description, capacity: r.capacity, quantity: r.quantity, price_cents: r.price_cents, image_url: r.image_url, position: r.position, active: !!r.active });
const listAll = () => db.all('SELECT * FROM room_types ORDER BY position, id').map(view);
const listActive = () => db.all('SELECT * FROM room_types WHERE active = 1 AND quantity > 0 ORDER BY position, id').map(view);
const get = (id) => { const r = db.get('SELECT * FROM room_types WHERE id = ?', id); return r ? view(r) : null; };

function save(id, body) {
  const f = new Fields(body);
  f.str('name', 'Nome do quarto', { min: 2, max: 60 });
  f.str('description', 'Descrição', { max: 400, required: false, multiline: true });
  f.int('capacity', 'Hóspedes por quarto', { min: 1, max: 20 });
  f.int('quantity', 'Quantidade de quartos', { min: 0, max: 500 });
  f.int('price_cents', 'Diária', { min: 100, max: 10_000_000 });
  f.str('image_url', 'Foto', { max: 200, required: false, pattern: /^\/uploads\/[a-f0-9]{32}\.(jpg|png|webp|gif)$/, patternMsg: 'Use uma foto enviada pelo painel.' });
  f.int('position', 'Ordem', { min: 0, max: 999, required: false });
  const active = f.bool('active', { def: true });
  const v = f.done();
  const args = [v.name, v.description || '', v.capacity, v.quantity, v.price_cents, v.image_url || '', v.position || 0, active ? 1 : 0];
  if (!id) return db.run('INSERT INTO room_types (name, description, capacity, quantity, price_cents, image_url, position, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ...args).lastInsertRowid;
  if (!db.run("UPDATE room_types SET name = ?, description = ?, capacity = ?, quantity = ?, price_cents = ?, image_url = ?, position = ?, active = ?, updated_at = datetime('now') WHERE id = ?", ...args, id).changes) throw E.notFound('Quarto não encontrado.');
  return id;
}
function remove(id) {
  if (db.get('SELECT 1 AS x FROM bookings WHERE room_type_id = ? LIMIT 1', id)) throw E.conflict('Este quarto já tem reservas. Desative-o em vez de excluir.', 'IN_USE');
  if (!db.run('DELETE FROM room_types WHERE id = ?', id).changes) throw E.notFound('Quarto não encontrado.');
}
module.exports = { DEFAULT_RATE_CENTS, seed, listAll, listActive, get, save, remove };
