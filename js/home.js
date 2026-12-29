'use strict';
(function () {
  const { esc, money, load, phone } = Site;
  const $ = (s) => document.querySelector(s);
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const ci = $('#ci'), co = $('#co');
  ci.min = today(); ci.value = addDays(today(), 1); co.min = addDays(ci.value, 1); co.value = addDays(ci.value, 2);
  ci.addEventListener('change', () => { co.min = addDays(ci.value, 1); if (co.value <= ci.value) co.value = addDays(ci.value, 1); });

  load().then((s) => {
    const st = s.settings, rooms = s.rooms;
    if (rooms.length) { const min = Math.min.apply(null, rooms.map((r) => r.price_cents)); $('#hero-price').textContent = money(min); $('#fact-price').textContent = money(min); }
    $('#rooms').innerHTML = rooms.length ? rooms.map((r) => '<article class="room"><div class="ph' + (r.image_url ? '' : ' none') + '">' + (r.image_url ? '<img src="' + esc(r.image_url) + '" alt="' + esc(r.name) + '" loading="lazy">' : Site.LOGO) + '</div><div class="bd"><h3>' + esc(r.name) + '</h3><div class="meta">Até ' + r.capacity + ' hóspede(s) · sem café da manhã</div><p style="margin:6px 0;color:#5d5a4d">' + esc(r.description) + '</p><div class="price">' + money(r.price_cents) + ' <small>/ diária</small></div><a class="btn olive" style="margin-top:8px" href="/reservar.html?room=' + r.id + '">Reservar</a></div></article>').join('') : '<div class="alert warn">Nenhum quarto disponível para reserva no momento.</div>';
    $('#ab-title').textContent = st.hotel_name;
    $('#ab-text').textContent = st.about_text;
    $('#ab-amen').innerHTML = st.amenities_list && st.amenities_list.length ? '<ul class="list">' + st.amenities_list.map((a) => '<li>' + esc(a) + '</li>').join('') + '</ul>' : '';
    $('#ab-info').innerHTML = '<dt>Check-in</dt><dd>a partir das ' + esc(st.checkin_time) + '</dd><dt>Check-out</dt><dd>até às ' + esc(st.checkout_time) + '</dd><dt>Café da manhã</dt><dd>Não incluso</dd><dt>Pagamento</dt><dd>Pix, direto no site</dd>' +
      (st.address ? '<dt>Endereço</dt><dd>' + esc(st.address) + (st.city_state ? ' — ' + esc(st.city_state) : '') + '</dd>' : '') +
      (st.whatsapp ? '<dt>WhatsApp</dt><dd><a href="https://wa.me/55' + esc(st.whatsapp) + '" target="_blank" rel="noopener">' + esc(phone(st.whatsapp)) + '</a></dd>' : '') +
      '<dt>Cancelamento</dt><dd>' + esc(st.policy_text) + '</dd>';
  }).catch(() => { $('#rooms').innerHTML = '<div class="alert error">Não foi possível carregar os quartos agora.</div>'; });
})();
