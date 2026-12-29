'use strict';
/** Pix "copia e cola" estático (BR Code, padrão EMV do Banco Central). Sem dependências. */
const tlv = (id, v) => id + String(v.length).padStart(2, '0') + v;

function crc16(str) {
  let crc = 0xffff;
  for (const b of Buffer.from(str, 'utf8')) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
/** Texto simples (sem acento) e em maiúsculas, como os bancos esperam. */
const ascii = (s, max) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 .\-]/g, '').trim().toUpperCase().slice(0, max);

/** @param {{key:string,name:string,city:string,amountCents:number,txid:string}} o */
function buildPayload({ key, name, city, amountCents, txid }) {
  if (!key) throw new Error('Chave Pix ausente.');
  const tx = String(txid || '***').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const acct = tlv('00', 'br.gov.bcb.pix') + tlv('01', String(key).trim());
  let p = tlv('00', '01') + tlv('01', '11') + tlv('26', acct) + tlv('52', '0000') + tlv('53', '986');
  if (amountCents > 0) p += tlv('54', (Math.floor(amountCents / 100)) + '.' + String(amountCents % 100).padStart(2, '0'));
  p += tlv('58', 'BR') + tlv('59', ascii(name, 25) || 'HOTEL') + tlv('60', ascii(city, 15) || 'BRASIL') + tlv('62', tlv('05', tx));
  p += '6304';
  return p + crc16(p);
}
module.exports = { buildPayload, crc16 };
