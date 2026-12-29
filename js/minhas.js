'use strict';
/* Área do hóspede: lista as reservas do e-mail logado. */
(function () {
  const { esc, api, money, fmtDow, phone } = Site;
  const $ = (s) => document.querySelector(s);
  const tone = { confirmada: 'ok', concluida: 'ok', aguardando_pagamento: 'warn', pago_sem_vaga: 'warn' };
  const STEPS = '<ol class="steps3"><li><b>Acesso à recepção</b><span>Abra a porta da recepção com a senha informada pelo WhatsApp.</span></li><li><b>Retire seu kit de hospedagem</b><span>No lado direito da recepção, retire o kit do número do seu quarto.</span></li><li><b>Retire a chave do seu quarto</b><span>Na recepção, abra o cofre com a senha enviada e retire a chave.</span></li></ol>';
  const row = (k, v) => '<dt>' + k + '</dt><dd>' + v + '</dd>';

  function card(v) {
    const paid = v.status === 'confirmada' || v.status === 'concluida';
    const link = '/reservar.html?c=' + encodeURIComponent(v.code) + '&t=' + encodeURIComponent(v.access_token);
    let h = '<section class="card bk"><h3><span>' + esc(v.code) + ' · ' + esc(v.room_name) + '</span><span class="badge ' + (tone[v.status] || 'off') + '">' + esc(v.status_label) + '</span></h3>' +
      '<div class="sum"><dl>' + row('Entrada', esc(fmtDow(v.checkin)) + ' — a partir das ' + esc(v.hotel.checkin_time)) + row('Saída', esc(fmtDow(v.checkout)) + ' — até às ' + esc(v.hotel.checkout_time)) +
      row('Diárias', esc(v.nights) + ' · ' + esc(v.guests) + ' hóspede(s)') + row('Total', esc(money(v.total_cents)) + ' (Pix)') + row('Hóspede', esc(v.guest_name)) + row('Contato', esc(phone(v.guest_phone)) + ' · ' + esc(v.guest_email)) +
      (v.hotel.address ? row('Endereço', esc(v.hotel.address) + (v.hotel.city_state ? ' — ' + esc(v.hotel.city_state) : '')) : '') + '</dl></div>';
    if (paid) h += '<div class="alert ok">As senhas de acesso e o número do seu quarto são enviados para o seu WhatsApp (' + esc(phone(v.guest_phone)) + '). Não compartilhe suas senhas com terceiros.</div><h4 style="margin:10px 0">Seu check-in em 3 passos</h4>' + STEPS;
    if (v.status === 'aguardando_pagamento') h += '<div class="alert warn">Pagamento pendente. Conclua o Pix antes de o tempo acabar.</div>';
    if (v.status === 'pago_sem_vaga') h += '<div class="alert warn">Recebemos o pagamento, mas o quarto foi ocupado. O hotel entrará em contato.</div>';
    h += '<p class="no-print" style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap"><a class="btn dark" href="' + esc(link) + '">' + (v.status === 'aguardando_pagamento' ? 'Pagar agora' : 'Abrir reserva') + '</a>' +
      (v.wa_url ? '<a class="btn wa" target="_blank" rel="noopener" href="' + esc(v.wa_url) + '">Enviar confirmação ao hotel pelo WhatsApp</a>' : '') + '</p></section>';
    return h;
  }

  api('/api/guest/bookings').then((d) => {
    $('#who').textContent = d.email;
    $('#list').innerHTML = d.items.length ? d.items.map(card).join('') : '<div class="card"><p>Nenhuma reserva encontrada para este e-mail.</p><a class="btn" href="/reservar.html">Reservar agora</a></div>';
  }).catch((e) => {
    if (e.status === 401) { location.replace('/entrar.html'); return; }
    $('#who').textContent = ''; $('#list').innerHTML = '<div class="alert error">' + esc(e.message) + '</div>';
  });
  $('#out').addEventListener('click', async () => { try { await api('/api/guest/logout', { method: 'POST', body: {} }); } catch (e) { /* ignora */ } location.href = '/entrar.html'; });
})();
