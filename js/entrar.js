'use strict';
/* Login do hóspede sem senha: e-mail -> código de 6 dígitos -> Minhas reservas. */
(function () {
  const { esc, api } = Site;
  const $ = (s) => document.querySelector(s);
  const f1 = $('#f1'), f2 = $('#f2');
  let email = '';
  const err = (box, m) => { box.innerHTML = '<div class="alert error" role="alert">' + esc(m) + '</div>'; };
  api('/api/guest/bookings').then(() => { location.replace('/minhas-reservas.html'); }).catch(() => {});

  f1.addEventListener('submit', async (ev) => {
    ev.preventDefault(); $('#e1').innerHTML = '';
    const b = f1.querySelector('button[type=submit]'); b.disabled = true;
    email = f1.email.value.trim().toLowerCase();
    try {
      await api('/api/guest/code', { method: 'POST', body: { email } });
      f1.hidden = true; f2.hidden = false;
      $('#sent').textContent = 'Se existir uma reserva com ' + email + ', o código chegou por e-mail (olhe também o spam). Vale por 10 minutos.';
      f2.code.focus();
    } catch (e) {
      err($('#e1'), (e.fields && e.fields.email) || e.message);
      if (e.code === 'MAIL_OFF') $('#alt').hidden = false;
    } finally { b.disabled = false; }
  });
  f2.addEventListener('submit', async (ev) => {
    ev.preventDefault(); $('#e2').innerHTML = '';
    const b = f2.querySelector('button[type=submit]'); b.disabled = true;
    try {
      await api('/api/guest/verify', { method: 'POST', body: { email, code: f2.code.value.replace(/\D/g, '') } });
      location.href = '/minhas-reservas.html';
    } catch (e) { b.disabled = false; err($('#e2'), (e.fields && e.fields.code) || e.message); }
  });
  f2.code.addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });
  $('#back').addEventListener('click', () => { f2.hidden = true; f1.hidden = false; f2.code.value = ''; });
})();
