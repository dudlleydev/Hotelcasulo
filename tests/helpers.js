'use strict';
/** Infraestrutura dos testes: banco em memória, servidor HTTP real em porta aleatória e um Mercado Pago falso. */
process.env.DATABASE_PATH = ':memory:';
process.env.RATE_LIMIT_DISABLED = '1';
process.env.SCRYPT_N = '1024';
process.env.BASE_URL = 'https://hotelcasulo.teste.br';
process.env.ENV_FILE = '/nonexistent.env';

const http = require('node:http');
const path = require('node:path');
const root = path.join(__dirname, '..', 'backend');
const db = require(path.join(root, 'lib/db'));
const users = require(path.join(root, 'repositories/userRepository'));
const rooms = require(path.join(root, 'services/roomService'));
const { hashPassword } = require(path.join(root, 'lib/security'));
const { createServer } = require(path.join(root, 'app'));

/** Mercado Pago falso: guarda os pagamentos criados e deixa o teste "pagar" um deles. */
async function fakeMp() {
  const st = { payments: {}, seq: 1000, fail: false, calls: [] };
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => {
      st.calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: b ? JSON.parse(b) : null });
      const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.method === 'POST' && req.url === '/v1/payments') {
        if (st.fail) return send(400, { message: 'erro' });
        const body = JSON.parse(b); const id = ++st.seq;
        st.payments[id] = { id, status: 'pending', transaction_amount: body.transaction_amount, external_reference: body.external_reference };
        return send(201, { ...st.payments[id], point_of_interaction: { transaction_data: { qr_code: '00020126FAKEPIX' + id, qr_code_base64: 'iVBORw0KGgo=' } } });
      }
      const m = /^\/v1\/payments\/(\d+)$/.exec(req.url);
      if (req.method === 'GET' && m && st.payments[m[1]]) return send(200, st.payments[m[1]]);
      send(404, { message: 'not found' });
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  st.base = `http://127.0.0.1:${srv.address().port}`;
  st.close = () => srv.close();
  return st;
}

async function addUser(name, email, role) { return users.create({ name, email, passwordHash: await hashPassword('Senha12345'), role }); }

async function boot() {
  db.init();
  rooms.seed();
  await addUser('Dono Teste', 'dono@teste.com', 'admin');
  await addUser('Recepção Teste', 'recepcao@teste.com', 'staff');
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

/** Cliente HTTP com cookie + CSRF. */
function client(base) {
  const c = { cookie: '', csrf: '' };
  c.call = async (method, p, body, opts = {}) => {
    const headers = { Cookie: c.cookie };
    if (c.csrf) headers['X-CSRF-Token'] = c.csrf;
    Object.assign(headers, opts.headers || {});
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie');
    if (sc) c.cookie = sc.split(';')[0];
    const t = await r.text();
    let json = null; try { json = JSON.parse(t); } catch (e) { json = t; }
    return { status: r.status, json, headers: r.headers };
  };
  c.session = async () => { const r = await c.call('GET', '/api/session'); c.csrf = r.json.csrfToken; return r.json; };
  c.login = async (email, password = 'Senha12345') => { await c.session(); const r = await c.call('POST', '/api/auth/login', { email, password }); await c.session(); return r; };
  return c;
}

module.exports = { boot, client, fakeMp, db, root };
