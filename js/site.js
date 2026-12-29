'use strict';
/* Base do site: cabeçalho, rodapé e utilitários (global: Site). */
(function () {
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => (v == null ? '' : String(v)).replace(/[&<>"']/g, (c) => ESC[c]);
  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const money = (c) => BRL.format((Number(c) || 0) / 100);
  const DOW = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const fmtDate = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '—');
  const fmtDow = (s) => DOW[new Date(s + 'T12:00:00').getDay()] + ', ' + fmtDate(s);
  const phone = (d) => { d = String(d || ''); return d.length === 11 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7) : d.length === 10 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6) : d; };
  const LOGO = '<svg viewBox="0 0 100 130" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M50 7C73 7 91 52 91 85c0 25-18 39-41 39S9 110 9 85C9 52 27 7 50 7Z"/><path d="M15 64c19-9 41 4 74-8"/><path d="M11 84c22-10 46 6 79-5"/><path d="M17 104c20-8 40 5 66-4"/><path d="M33 22c8 22 4 52-9 82" stroke-width="5"/></svg>';

  async function api(path, opts) {
    opts = opts || {};
    let res;
    try {
      res = await fetch(path, { method: opts.method || 'GET', headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin' });
    } catch (e) { const er = new Error('Sem conexão com o servidor. Verifique sua internet e tente novamente.'); er.fields = {}; throw er; }
    let json = null; try { json = await res.json(); } catch (e) { /* vazio */ }
    if (!res.ok) { const er = new Error((json && json.error && json.error.message) || 'Erro inesperado. Tente novamente.'); er.fields = (json && json.error && json.error.fields) || {}; er.code = json && json.error && json.error.code; er.status = res.status; throw er; }
    return json;
  }
  let siteP = null;
  const load = () => (siteP = siteP || api('/api/site'));

  function chrome(s) {
    const name = esc((s && s.settings.hotel_name) || 'Hotel Casulo');
    const wa = s && s.settings.whatsapp;
    const h = document.getElementById('hdr');
    if (h) {
      const here = location.pathname.replace(/\/+$/, '') || '/';
      h.className = 'topbar';
      h.innerHTML = '<div class="container"><a class="brand" href="/" aria-label="' + name + ' — início">' + LOGO + '<span>' + name + '</span></a>' +
        '<button type="button" class="menu-btn" id="mb" aria-expanded="false" aria-controls="nav" aria-label="Abrir menu">☰</button>' +
        '<nav class="nav" id="nav" aria-label="Principal"><a href="/#quartos">Quartos</a><a href="/#como-funciona">Como reservar</a><a href="/#hotel">O hotel</a><a href="/entrar.html"' + (/^\/(entrar|minhas-reservas)\.html/.test(here) ? ' aria-current="page"' : '') + '>Minhas reservas</a><a href="/contato.html"' + (here === '/contato.html' ? ' aria-current="page"' : '') + '>Contato</a><a class="cta" href="/reservar.html">Reservar</a></nav></div>';
      const mb = document.getElementById('mb'), nav = document.getElementById('nav');
      mb.addEventListener('click', () => { const o = nav.classList.toggle('open'); mb.setAttribute('aria-expanded', o ? 'true' : 'false'); });
      nav.addEventListener('click', (e) => { if (e.target.closest('a')) nav.classList.remove('open'); });
    }
    const f = document.getElementById('ftr');
    if (f) {
      const st = (s && s.settings) || {};
      f.className = 'footer';
      f.innerHTML = '<div class="bar slats"></div><div class="container"><div><a class="brand" href="/">' + LOGO + '<span>' + name + '</span></a><p style="margin-top:14px">' + esc(st.tagline || '') + '</p></div>' +
        '<div><h4>Reservas</h4><ul><li><a href="/reservar.html">Reservar agora</a></li><li><a href="/entrar.html">Minhas reservas (entrar)</a></li><li>Pagamento pelo Pix</li><li>Check-in autônomo</li><li>Café da manhã não incluso</li></ul></div>' +
        '<div><h4>Fale com o hotel</h4><ul>' + (st.address ? '<li>' + esc(st.address) + (st.city_state ? ' — ' + esc(st.city_state) : '') + '</li>' : '') +
        (st.whatsapp ? '<li><a href="https://wa.me/55' + esc(st.whatsapp) + '" target="_blank" rel="noopener">WhatsApp ' + esc(phone(st.whatsapp)) + '</a></li>' : '') +
        (st.contact_email ? '<li><a href="mailto:' + esc(st.contact_email) + '">' + esc(st.contact_email) + '</a></li>' : '') +
        (st.instagram ? '<li><a href="https://instagram.com/' + esc(st.instagram) + '" target="_blank" rel="noopener">@' + esc(st.instagram) + '</a></li>' : '') +
        '<li><a href="/contato.html">Enviar mensagem</a></li><li><a href="/privacidade.html">Política de Privacidade</a></li></ul></div></div>' +
        '<div class="legal">© ' + new Date().getFullYear() + ' ' + name + '. Todos os direitos reservados.</div>';
      if (wa && !document.querySelector('.wa-fab')) {
        const a = document.createElement('a'); a.className = 'wa-fab no-print'; a.target = '_blank'; a.rel = 'noopener'; a.href = 'https://wa.me/55' + wa; a.textContent = 'WhatsApp'; document.body.appendChild(a);
      }
    }
  }
  chrome(null);
  load().then(chrome).catch(() => {});
  window.Site = { esc, money, api, load, fmtDate, fmtDow, phone, LOGO };
})();
