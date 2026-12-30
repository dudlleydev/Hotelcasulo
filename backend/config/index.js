'use strict';
/**
 * Configuração central. Lê o arquivo .env (parser próprio, sem dependências) e variáveis
 * de ambiente (as variáveis de ambiente têm prioridade sobre o arquivo).
 * Nenhum segredo fica no código: tudo vem de .env / ambiente. Veja .env.example.
 * Dados do negócio (nome, endereço, horários, WhatsApp...) ficam no BANCO e são editados
 * no painel (Configurações) — o .env só guarda o que é técnico.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

function loadEnvFile() {
  const file = process.env.ENV_FILE ? path.resolve(process.env.ENV_FILE) : path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    else if (val.startsWith('#')) val = '';
    else { const h = val.indexOf(' #'); if (h !== -1) val = val.slice(0, h).trim(); }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

const str = (k, d = '') => { const v = process.env[k]; return v === undefined || v === '' ? d : String(v).trim(); };
const opt = (k) => str(k, '') || null;
const num = (k, d) => { const n = Number(process.env[k]); return Number.isFinite(n) && process.env[k] !== '' && process.env[k] !== undefined ? n : d; };
const bool = (k, d = false) => {
  const v = process.env[k];
  if (v === undefined || v === '') return d;
  return ['1', 'true', 'yes', 'sim', 'on'].includes(String(v).toLowerCase());
};
const crypto = require('node:crypto');
const abs = (p) => (p === ':memory:' || path.isAbsolute(p) ? p : path.resolve(ROOT, p));

function validTimezone(tz) {
  try { new Intl.DateTimeFormat('pt-BR', { timeZone: tz }); return true; } catch (e) { return false; }
}

function build() {
  loadEnvFile();
  const env = str('NODE_ENV', 'development');
  const isProd = env === 'production';
  const port = num('PORT', 3000);
  const baseUrl = str('BASE_URL', `http://localhost:${port}`).replace(/\/+$/, '');
  const timezone = str('TIMEZONE', 'America/Campo_Grande');
  if (!validTimezone(timezone)) throw new Error(`TIMEZONE inválido: "${timezone}". Exemplos: America/Campo_Grande, America/Cuiaba, America/Sao_Paulo.`);

  const cfg = {
    root: ROOT,
    env,
    isProd,
    port,
    host: str('HOST', isProd ? '0.0.0.0' : '127.0.0.1'),
    baseUrl,
    https: baseUrl.startsWith('https://'),
    trustProxy: bool('TRUST_PROXY', false),
    timezone,
    dbPath: abs(str('DATABASE_PATH', 'data/hotelcasulo.db')),
    uploadDir: str('UPLOAD_DIR', '') ? abs(str('UPLOAD_DIR')) : (abs(str('DATABASE_PATH', 'data/hotelcasulo.db')) === ':memory:' ? require('node:path').join(require('node:os').tmpdir(), 'hotelcasulo-uploads-' + process.pid) : path.join(path.dirname(abs(str('DATABASE_PATH', 'data/hotelcasulo.db'))), 'uploads')),
    booking: {
      holdMinutes: Math.max(30, num('BOOKING_HOLD_MINUTES', 30)),   // tempo para pagar o Pix antes de liberar o quarto
      maxNights: Math.min(60, Math.max(1, num('BOOKING_MAX_NIGHTS', 30))),
      maxAheadDays: num('BOOKING_MAX_AHEAD_DAYS', 365),
    },
    pix: {
      // Pix automático pelo Mercado Pago (opcional). O token NUNCA vai no código: só no .env / variáveis da hospedagem.
      mpToken: opt('MP_ACCESS_TOKEN'),
      mpApi: str('MP_API_URL', 'https://api.mercadopago.com').replace(/\/+$/, ''),
      // Pix "copia e cola" estático (sem confirmação automática). A chave também pode ser cadastrada no painel.
      key: opt('PIX_KEY'),
      merchantName: str('PIX_MERCHANT_NAME', ''),
      merchantCity: str('PIX_MERCHANT_CITY', ''),
    },
    // E-mail (SMTP). Para Gmail: senha de app (nunca a senha normal). Tudo só por variável de ambiente, nunca no código.
    smtp: {
      host: str('SMTP_HOST', ''),
      port: num('SMTP_PORT', 465),
      secure: bool('SMTP_SECURE', true),            // true = TLS direto (porta 465); false = STARTTLS (porta 587)
      user: str('SMTP_USER', ''),
      pass: process.env.SMTP_PASS || '',
      from: str('MAIL_FROM', ''),                   // se vazio, usa SMTP_USER
      fromName: str('MAIL_FROM_NAME', 'Casulo Hotel'),
      rejectUnauthorized: bool('SMTP_TLS_STRICT', true),
    },
    // WhatsApp AUTOMÁTICO para o hotel (opcional). Credenciais só por variável de ambiente.
    whatsapp: {
      provider: str('WHATSAPP_PROVIDER', ''),        // 'cloud' (API oficial da Meta) ou 'callmebot'
      token: process.env.WHATSAPP_TOKEN || '',       // cloud: token permanente
      phoneId: str('WHATSAPP_PHONE_ID', ''),         // cloud: ID do número de envio
      template: str('WHATSAPP_TEMPLATE', ''),        // cloud: nome do modelo aprovado (1 variável no corpo); vazio = texto livre
      templateLang: str('WHATSAPP_TEMPLATE_LANG', 'pt_BR'),
      apiUrl: str('WHATSAPP_API_URL', 'https://graph.facebook.com/v21.0'),
      callmebotKey: process.env.CALLMEBOT_APIKEY || '',
      callmebotUrl: str('CALLMEBOT_URL', 'https://api.callmebot.com/whatsapp.php'),
    },
    session: { cookieName: 'casulo_sid', guestCookieName: 'casulo_guest', guestTtlHours: num('GUEST_SESSION_HOURS', 12), ttlDays: num('SESSION_TTL_DAYS', 14), guestTtlDays: 1 },
    security: {
      maxFailedLogins: num('MAX_FAILED_LOGINS', 5),
      lockMinutes: num('LOCK_MINUTES', 15),
      scryptN: num('SCRYPT_N', 16384),
      rateLimitDisabled: bool('RATE_LIMIT_DISABLED', false),
    },
  };
  return cfg;
}

module.exports = build();
