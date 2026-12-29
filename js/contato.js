'use strict';
(function () {
  const { esc, api, load } = Site; const f = document.getElementById('cf');
  load().then((s) => { if (s.settings.contact_text) document.getElementById('ct-text').textContent = s.settings.contact_text; }).catch(() => {});
  f.phone.addEventListener('input', (e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 11); e.target.value = d.length > 10 ? d.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3') : d.length > 6 ? d.replace(/(\d{2})(\d{4})(\d{0,4})/, '($1) $2-$3') : d.length > 2 ? d.replace(/(\d{2})(\d+)/, '($1) $2') : d; });
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    f.querySelectorAll('.f.bad').forEach((x) => { x.classList.remove('bad'); const e = x.querySelector('.err'); if (e) e.remove(); }); const box = document.getElementById('ce'); box.innerHTML = '';
    const b = f.querySelector('button[type=submit]'); b.disabled = true;
    try {
      await api('/api/contact', { method: 'POST', body: { name: f.name.value, phone: f.phone.value, email: f.email.value, subject: f.subject.value, message: f.message.value, consent: f.consent.checked, website: f.website.value } });
      f.innerHTML = '<div class="alert ok" role="status"><b>Mensagem enviada.</b> Obrigado! Responderemos assim que possível.</div><a class="btn" href="/">Voltar ao início</a>';
    } catch (e) {
      b.disabled = false; const orphan = [];
      Object.keys(e.fields || {}).forEach((k) => { const w = f.querySelector('[data-f="' + k + '"]'); if (w) { w.classList.add('bad'); w.insertAdjacentHTML('beforeend', '<span class="err">' + esc(e.fields[k]) + '</span>'); } else orphan.push(e.fields[k]); });
      box.innerHTML = '<div class="alert error" role="alert">' + esc(e.message) + '</div>';
    }
  });
})();
