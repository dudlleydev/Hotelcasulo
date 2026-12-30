'use strict';
/**
 * API.  Pública: /api/site, /api/availability, /api/bookings, /api/contact, /api/webhooks/mercadopago.
 *       Painel: /api/admin/* (exige login; 'admin' acessa tudo, 'staff' (recepção) só reservas e mensagens).
 */
const { Router } = require('../lib/router');
const auth = require('../services/authService');
const settings = require('../services/settingsService');
const rooms = require('../services/roomService');
const bookings = require('../services/bookingService');
const emailSvc = require('../services/emailService');
const guest = require('../services/guestService');
const contacts = require('../services/contactService');
const uploads = require('../services/uploadService');
const admin = require('../services/adminService');
const users = require('../repositories/userRepository');
const { E } = require('../lib/errors');
const rateLimit = require('../lib/rateLimit');

const id = (ctx) => { const n = Number(ctx.params.id); if (!Number.isInteger(n) || n < 1) throw E.notFound(); return n; };

function buildRouter() {
  const r = new Router();
  const audit = (ctx, action, entity, entityId) => users.audit(ctx.user && ctx.user.id, action, entity, entityId, null, ctx.ip);
  const A = { auth: 'user' };
  const pub = (ctx) => rateLimit.check('public', ctx.ip);

  /* ---------------- sessão / login (painel) ---------------- */
  r.get('/api/session', { session: 'create' }, (ctx) => ({ csrfToken: ctx.session.csrf, user: ctx.user ? auth.toUser(ctx.user) : null }));
  r.post('/api/auth/login', { rate: 'auth' }, (ctx) => auth.login(ctx, ctx.body));
  r.post('/api/auth/logout', (ctx) => auth.logout(ctx));
  r.post('/api/auth/change-password', { auth: 'user', rate: 'auth' }, (ctx) => auth.changePassword(ctx, ctx.body));

  /* ---------------- público ---------------- */
  r.get('/api/health', () => ({ ok: true }));
  r.get('/api/site', (ctx) => { pub(ctx); return { settings: settings.publicView(), rooms: rooms.listActive().map((x) => ({ id: x.id, name: x.name, description: x.description, capacity: x.capacity, price_cents: x.price_cents, image_url: x.image_url })), pix: bookings.pixMode() !== null, breakfast: false }; });
  r.get('/api/availability/blocked', (ctx) => { pub(ctx); return bookings.blockedRanges(); });
  r.get('/api/availability', (ctx) => { pub(ctx); return bookings.search(ctx.query); });
  r.post('/api/bookings', { csrf: 'origin', rate: 'booking' }, async (ctx) => { const out = await bookings.create(ctx.body); ctx.status = 201; return out; });
  r.post('/api/guest/code', { csrf: 'origin', rate: 'guest' }, (ctx) => guest.requestCode(ctx.body));
  r.post('/api/guest/verify', { csrf: 'origin', rate: 'guest' }, (ctx) => guest.verify(ctx, ctx.body));
  r.get('/api/guest/bookings', { rate: 'lookup' }, (ctx) => guest.mine(ctx));
  r.post('/api/guest/logout', { csrf: 'origin' }, (ctx) => guest.logout(ctx));
  r.post('/api/bookings/lookup', { csrf: 'origin', rate: 'lookup' }, (ctx) => bookings.lookup(ctx.body));
  r.get('/api/bookings/:code', { rate: 'lookup' }, (ctx) => bookings.status(ctx.params.code, ctx.query.t));
  r.post('/api/bookings/:code/paid', { csrf: 'origin', rate: 'lookup' }, (ctx) => bookings.claimPaid(ctx.params.code, ctx.body && ctx.body.token));
  r.post('/api/webhooks/mercadopago', { csrf: false, rate: 'webhook' }, async (ctx) => bookings.handleWebhook(ctx.query, ctx.body));
  r.post('/api/contact', { csrf: 'origin', rate: 'contact' }, (ctx) => { ctx.status = 201; return contacts.createContact(ctx.body); });

  /* ---------------- painel: resumo ---------------- */
  r.get('/api/admin/summary', { ...A }, () => ({ ...bookings.summary(), contacts: contacts.contactCounts() }));

  /* ---------------- reservas ---------------- */
  const B = { auth: 'user', mod: 'reservas' };
  r.get('/api/admin/bookings', B, (ctx) => bookings.list(ctx.query));
  r.get('/api/admin/bookings/:id', B, (ctx) => bookings.get(id(ctx)));
  r.put('/api/admin/bookings/:id', B, (ctx) => { const out = bookings.act(id(ctx), ctx.body, ctx.user.id); audit(ctx, 'booking.' + (ctx.body && ctx.body.action), 'booking', ctx.params.id); return out; });
  r.post('/api/admin/emails/retry', B, (ctx) => { const n = emailSvc.retryFailed(); audit(ctx, 'emails.retry', 'email', null); return { requeued: n }; });
  r.post('/api/admin/whatsapp/retry', B, (ctx) => { const n = require('../services/whatsappService').retryFailed(); audit(ctx, 'whatsapp.retry', 'whatsapp', null); return { requeued: n }; });
  r.del('/api/admin/bookings/:id', { auth: 'admin' }, (ctx) => { bookings.remove(id(ctx)); audit(ctx, 'booking.delete', 'booking', ctx.params.id); return { ok: true }; });

  /* ---------------- quartos ---------------- */
  r.get('/api/admin/rooms', { auth: 'admin' }, () => ({ items: rooms.listAll() }));
  r.post('/api/admin/rooms', { auth: 'admin' }, (ctx) => { const nid = rooms.save(null, ctx.body); audit(ctx, 'room.create', 'room', nid); ctx.status = 201; return { id: nid }; });
  r.put('/api/admin/rooms/:id', { auth: 'admin' }, (ctx) => { rooms.save(id(ctx), ctx.body); audit(ctx, 'room.update', 'room', ctx.params.id); return { id: id(ctx) }; });
  r.del('/api/admin/rooms/:id', { auth: 'admin' }, (ctx) => { rooms.remove(id(ctx)); audit(ctx, 'room.delete', 'room', ctx.params.id); return { ok: true }; });
  r.post('/api/admin/uploads', { auth: 'admin', raw: uploads.MAX, rate: 'upload' }, (ctx) => { ctx.status = 201; return uploads.saveImage(ctx.rawBody); });

  /* ---------------- mensagens de contato ---------------- */
  const M = { auth: 'user', mod: 'mensagens' };
  r.get('/api/admin/contacts', M, (ctx) => contacts.listContacts(ctx.query));
  r.put('/api/admin/contacts/:id', M, (ctx) => { contacts.setContactStatus(id(ctx), ctx.body && ctx.body.status); return { ok: true }; });
  r.del('/api/admin/contacts/:id', { auth: 'admin' }, (ctx) => { contacts.removeContact(id(ctx)); audit(ctx, 'contact.delete', 'contact', ctx.params.id); return { ok: true }; });

  /* ---------------- configurações, equipe, backup ---------------- */
  r.get('/api/admin/settings', { auth: 'admin' }, () => ({ ...settings.getAll(), pix_mode: bookings.pixMode() }));
  r.put('/api/admin/settings', { auth: 'admin' }, (ctx) => { const out = settings.save(ctx.body); audit(ctx, 'settings.update', 'settings', null); return out; });
  r.get('/api/admin/users', { auth: 'admin' }, () => ({ items: admin.listUsers() }));
  r.post('/api/admin/users', { auth: 'admin' }, (ctx) => admin.saveUser(null, ctx.body, ctx.user));
  r.put('/api/admin/users/:id', { auth: 'admin' }, (ctx) => admin.saveUser(id(ctx), ctx.body, ctx.user));
  r.get('/api/admin/audit', { auth: 'admin' }, () => ({ items: users.recentAudit(100) }));
  r.get('/api/admin/backup', { auth: 'admin', rate: 'backup' }, (ctx) => { audit(ctx, 'backup.download', 'system', null); return admin.backup(); });
  return r;
}
module.exports = { buildRouter };
