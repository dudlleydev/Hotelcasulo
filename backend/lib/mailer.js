'use strict';
/**
 * Cliente SMTP mínimo, sem dependências (node:net / node:tls). Suporta TLS direto (465) ou STARTTLS (587),
 * AUTH PLAIN/LOGIN, texto + HTML e anexos. Pensado para poucos e-mails transacionais (confirmação, código de acesso).
 */
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');
const config = require('../config');

const enabled = () => !!(config.smtp.host && config.smtp.user && config.smtp.pass);
const fromAddress = () => config.smtp.from || config.smtp.user;

const clean = (s) => String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').trim();
const b64 = (buf) => Buffer.from(buf).toString('base64').replace(/(.{76})/g, '$1\r\n');
const enc2047 = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const addr = (name, email) => (name ? `${enc2047(clean(name))} <${clean(email)}>` : clean(email));
const bareEmail = (e) => { const m = /<([^>]+)>/.exec(e); return clean(m ? m[1] : e); };
const stuff = (s) => s.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');

/** Monta a mensagem MIME. attachments: [{filename, content:Buffer, contentType}] */
function buildMessage({ to, subject, text, html, attachments = [], replyTo }) {
  const id = crypto.randomBytes(8).toString('hex');
  const mixed = `=_m_${id}`, alt = `=_a_${id}`;
  const h = [
    `From: ${addr(config.smtp.fromName, fromAddress())}`,
    `To: ${clean(to)}`,
    `Subject: ${enc2047(clean(subject))}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${id}@${(fromAddress().split('@')[1] || 'localhost')}>`,
    'MIME-Version: 1.0',
  ];
  if (replyTo) h.push(`Reply-To: ${clean(replyTo)}`);
  const part = (type, body) => `Content-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(Buffer.from(body, 'utf8'))}`;
  const altBody = html
    ? `--${alt}\r\n${part('text/plain', text || '')}\r\n--${alt}\r\n${part('text/html', html)}\r\n--${alt}--`
    : null;
  let body;
  if (!attachments.length) {
    if (html) { h.push(`Content-Type: multipart/alternative; boundary="${alt}"`); body = altBody; }
    else { h.push('Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'); body = b64(Buffer.from(text || '', 'utf8')); }
  } else {
    h.push(`Content-Type: multipart/mixed; boundary="${mixed}"`);
    const first = html ? `Content-Type: multipart/alternative; boundary="${alt}"\r\n\r\n${altBody}` : part('text/plain', text || '');
    body = `--${mixed}\r\n${first}`;
    for (const a of attachments) {
      const fn = clean(a.filename).replace(/"/g, '');
      body += `\r\n--${mixed}\r\nContent-Type: ${a.contentType || 'application/octet-stream'}; name="${fn}"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="${fn}"\r\n\r\n${b64(a.content)}`;
    }
    body += `\r\n--${mixed}--`;
  }
  return h.join('\r\n') + '\r\n\r\n' + body + '\r\n';
}

/** Leitor de respostas SMTP (multilinha "250-..." até "250 ..."). */
function makeReader(getSock) {
  let buf = '', waiter = null, err = null;
  const lines = [];
  const pump = () => {
    if (!waiter) return;
    if (err) { const w = waiter; waiter = null; return w.reject(err); }
    let i;
    const batch = [];
    while (lines.length) {
      const l = lines.shift(); batch.push(l);
      if (/^\d{3} /.test(l) || /^\d{3}$/.test(l)) { const w = waiter; waiter = null; return w.resolve({ code: Number(l.slice(0, 3)), text: batch.join('\n') }); }
    }
    lines.unshift(...batch);
  };
  return {
    feed(d) { buf += d.toString('utf8'); let i; while ((i = buf.indexOf('\r\n')) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 2); } pump(); },
    fail(e) { err = e; pump(); },
    read(ms = 30000) {
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => { waiter = null; reject(new Error('Tempo esgotado esperando o servidor de e-mail.')); }, ms);
        waiter = { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } };
        pump();
      });
    },
  };
}

function connect(opts) {
  return new Promise((resolve, reject) => {
    const o = { host: opts.host, port: opts.port, servername: opts.host, rejectUnauthorized: opts.rejectUnauthorized };
    const sock = opts.secure ? tls.connect(o) : net.connect({ host: opts.host, port: opts.port });
    const t = setTimeout(() => { sock.destroy(); reject(new Error('Não foi possível conectar ao servidor de e-mail (tempo esgotado).')); }, 20000);
    sock.once(opts.secure ? 'secureConnect' : 'connect', () => { clearTimeout(t); resolve(sock); });
    sock.once('error', (e) => { clearTimeout(t); reject(e); });
  });
}

async function sendRaw({ host, port, secure, user, pass, rejectUnauthorized }, from, to, message) {
  let sock = await connect({ host, port, secure, rejectUnauthorized });
  let rd = makeReader();
  const wire = (s) => { s.on('data', (d) => rd.feed(d)); s.on('error', (e) => rd.fail(e)); s.on('close', () => rd.fail(new Error('Conexão encerrada pelo servidor de e-mail.'))); };
  wire(sock);
  const cmd = async (line, ok) => {
    if (line !== null) sock.write(line + '\r\n');
    const r = await rd.read();
    if (!ok.includes(r.code)) throw new Error(`SMTP ${r.code}: ${r.text.replace(/\n/g, ' ').slice(0, 200)}`);
    return r;
  };
  try {
    await cmd(null, [220]);
    let ehlo = await cmd('EHLO casulo.local', [250]);
    if (!secure && /STARTTLS/i.test(ehlo.text)) {
      await cmd('STARTTLS', [220]);
      sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close');
      sock = await new Promise((res, rej) => { const s = tls.connect({ socket: sock, servername: host, rejectUnauthorized }, () => res(s)); s.once('error', rej); });
      rd = makeReader(); wire(sock);
      ehlo = await cmd('EHLO casulo.local', [250]);
    }
    if (user) {
      if (/AUTH[^\n]*PLAIN/i.test(ehlo.text)) {
        await cmd('AUTH PLAIN ' + Buffer.from(`\0${user}\0${pass}`).toString('base64'), [235]);
      } else {
        await cmd('AUTH LOGIN', [334]);
        await cmd(Buffer.from(user).toString('base64'), [334]);
        await cmd(Buffer.from(pass).toString('base64'), [235]);
      }
    }
    await cmd(`MAIL FROM:<${bareEmail(from)}>`, [250]);
    await cmd(`RCPT TO:<${bareEmail(to)}>`, [250, 251]);
    await cmd('DATA', [354]);
    sock.write(stuff(message) + '\r\n.\r\n');
    const r = await rd.read(60000);
    if (r.code !== 250) throw new Error(`SMTP ${r.code}: ${r.text.slice(0, 200)}`);
    try { sock.write('QUIT\r\n'); } catch (e) { /* ignora */ }
  } finally { sock.destroy(); }
}

/** Envia um e-mail. Lança erro se o SMTP não estiver configurado ou o servidor recusar. */
async function send({ to, subject, text, html, attachments, replyTo }) {
  if (!enabled()) throw new Error('E-mail não configurado (SMTP_HOST, SMTP_USER e SMTP_PASS).');
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(clean(to))) throw new Error('Destinatário inválido.');
  const msg = buildMessage({ to, subject, text, html, attachments, replyTo });
  await sendRaw(config.smtp, fromAddress(), to, msg);
}
module.exports = { enabled, send, buildMessage };
