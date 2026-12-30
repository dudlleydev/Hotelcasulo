'use strict';
/* Fluxo de reserva: 1 datas e quarto -> 2 dados -> 3 pagamento Pix -> 4 confirmação. */
(function () {
  const { esc, money, api, fmtDow, fmtDate, phone } = Site;
  const $ = (s, r) => (r || document).querySelector(s);
  const main = $('#main'), aside = $('#aside');
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const today = () => ymd(new Date());
  const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
  const S = { step: 1, q: null, results: null, room: null, view: null, ref: null, timers: [] };
  const clearTimers = () => { S.timers.forEach((t) => { clearInterval(t); clearTimeout(t); }); S.timers = []; };

  function stepper(n) {
    const names = ['Datas', 'Seus dados', 'Pagamento', 'Confirmação'];
    $('#stepper').innerHTML = names.map((t, i) => '<li class="' + (i + 1 === n ? 'on' : i + 1 < n ? 'done' : '') + '"' + (i + 1 === n ? ' aria-current="step"' : '') + '>' + (i + 1) + '<span> · ' + t + '</span></li>').join('');
    S.step = n;
  }
  function summary(b) {
    if (!b) { aside.innerHTML = '<div class="card sum"><h3>Resumo</h3><dl><dt>Diária</dt><dd>R$ 79,90 por quarto*</dd><dt>Café da manhã</dt><dd>Não incluso</dd><dt>Pagamento</dt><dd>Pix, direto no site</dd></dl><p class="hint" style="margin-top:12px">*Valor inicial; o total aparece depois que você escolhe as datas.</p></div>'; Site.load().then((s) => { if (S.step === 1 && !S.room && s.rooms.length) { const m = Math.min.apply(null, s.rooms.map((r) => r.price_cents)); aside.querySelector('dd').textContent = money(m) + ' por quarto*'; } }).catch(() => {}); return; }
    aside.innerHTML = '<div class="card sum"><h3>Resumo da reserva</h3><dl><dt>Quarto</dt><dd>' + esc(b.room_name) + '</dd><dt>Entrada</dt><dd>' + esc(fmtDow(b.checkin)) + '</dd><dt>Saída</dt><dd>' + esc(fmtDow(b.checkout)) + '</dd><dt>Hóspedes</dt><dd>' + esc(b.guests_label) + '</dd><dt>Café da manhã</dt><dd>Não incluso</dd></dl><div class="total"><span>' + b.nights + ' diária(s) × ' + money(b.rate_cents) + '</span><b>' + money(b.total_cents) + '</b></div></div>';
  }
  const alertBox = (t, msg) => '<div class="alert ' + t + '" role="' + (t === 'error' ? 'alert' : 'status') + '">' + msg + '</div>';

  /* ---------------- 1: datas e quartos ---------------- */
  function step1(auto) {
    clearTimers(); stepper(1); summary(null);
    const q = S.q || { checkin: addDays(today(), 1), checkout: addDays(today(), 2), adults: 2, children: 0 };
    main.innerHTML = '<form id="f1" class="card" novalidate><div class="row2"><div class="f"><label class="l" for="a-ci">Entrada</label><input type="date" id="a-ci" min="' + today() + '" value="' + esc(q.checkin) + '" required></div>' +
      '<div class="f"><label class="l" for="a-co">Saída</label><input type="date" id="a-co" min="' + addDays(q.checkin, 1) + '" value="' + esc(q.checkout) + '" required></div></div>' +
      '<div class="row2"><div class="f"><label class="l" for="a-a">Adultos</label><select id="a-a">' + [1, 2].map((n) => '<option' + (n === Number(q.adults || q.guests || 2) ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></div>' +
      '<div class="f"><label class="l" for="a-c">Crianças</label><select id="a-c">' + [0, 1].map((n) => '<option' + (n === Number(q.children || 0) ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></div></div><p class="hint" style="margin-top:-6px">Cada quarto comporta até 2 adultos e 1 criança.</p>' +
      '<div id="e1"></div><button class="btn" type="submit">Ver quartos disponíveis</button></form><div id="res" style="margin-top:20px"></div>';
    const ci = $('#a-ci'), co = $('#a-co');
    const btn = $('#f1 button[type=submit]');
    let blocked = [];
    const fmt = (d) => d.split('-').reverse().slice(0, 2).join('/');
    const lastNight = (to) => addDays(to, -1);
    const clash = () => blocked.find((x) => ci.value < x.to && co.value > x.from);
    const check = () => {
      const c = clash(), box = $('#e1');
      if (c && ci.value && co.value) { box.innerHTML = alertBox('warn', 'Indisponível: o quarto está ocupado de ' + fmt(c.from) + ' a ' + fmt(c.to) + ' (saída em ' + fmt(c.to) + '). Escolha outras datas.'); btn.disabled = true; }
      else { if (box.querySelector('.alert')) box.innerHTML = ''; btn.disabled = false; }
    };
    api('/api/availability/blocked').then((d) => {
      blocked = d.ranges || [];
      if (blocked.length) $('#res').insertAdjacentHTML('beforebegin', '<div class="card" id="occ" style="margin-top:16px"><h3 style="margin:0 0 6px;font-size:15px">Datas indisponíveis</h3><p style="margin:0;font-size:14px;color:#5d5a4d">' + blocked.slice(0, 12).map((x) => '<span class="badge off" style="margin:2px 4px 2px 0">' + fmt(x.from) + ' a ' + fmt(lastNight(x.to)) + '</span>').join('') + (blocked.length > 12 ? ' …' : '') + '</p></div>');
      check();
    }).catch(() => {});
    ci.addEventListener('change', check); co.addEventListener('change', check);
    ci.addEventListener('change', () => { co.min = addDays(ci.value, 1); if (co.value <= ci.value) co.value = addDays(ci.value, 1); });
    $('#f1').addEventListener('submit', (ev) => { ev.preventDefault(); search({ checkin: ci.value, checkout: co.value, adults: $('#a-a').value, children: $('#a-c').value }); });
    if (auto) search(q);
  }
  async function search(q) {
    S.q = q; $('#e1').innerHTML = ''; const res = $('#res'); res.innerHTML = '<div class="loading">Buscando…</div>';
    try {
      const r = await api('/api/availability?checkin=' + encodeURIComponent(q.checkin) + '&checkout=' + encodeURIComponent(q.checkout) + '&adults=' + encodeURIComponent(q.adults || q.guests || 2) + '&children=' + encodeURIComponent(q.children || 0));
      S.results = r;
      if (!r.pix) { res.innerHTML = alertBox('warn', 'O pagamento por Pix ainda está sendo configurado neste site. Entre em contato com o hotel para reservar.'); return; }
      const hd = '<p><b>' + esc(fmtDow(r.checkin)) + '</b> → <b>' + esc(fmtDow(r.checkout)) + '</b> · ' + r.nights + ' diária(s) · ' + esc(r.guests_label) + '</p>';
      if (!r.items.length) { res.innerHTML = hd + alertBox('warn', 'Nenhum quarto cadastrado no momento. Fale com o hotel.'); return; }
      const want = Number(new URLSearchParams(location.search).get('room')) || 0;
      res.innerHTML = hd + r.items.map((it) => '<article class="room" style="flex-direction:row;margin-bottom:14px;flex-wrap:wrap"><div class="ph' + (it.image_url ? '' : ' none') + '" style="flex:0 0 220px;aspect-ratio:auto;min-height:150px">' + (it.image_url ? '<img src="' + esc(it.image_url) + '" alt="' + esc(it.name) + '">' : Site.LOGO) + '</div>' +
        '<div class="bd" style="min-width:230px"><h3>' + esc(it.name) + '</h3><div class="meta">Até ' + it.capacity + ' hóspede(s) · sem café da manhã</div><p style="margin:4px 0;color:#5d5a4d">' + esc(it.description) + '</p>' +
        '<div><span class="tag ' + (it.available ? 'ok' : 'no') + '">' + (it.available ? (it.available === 1 ? 'Última unidade' : it.available + ' disponíveis') : 'Esgotado nessas datas') + '</span></div>' +
        '<div class="price">' + money(it.total_cents) + ' <small>total · ' + money(it.rate_cents) + ' × ' + it.nights + '</small></div>' +
        (it.available ? '<button class="btn' + (want === it.id ? '' : ' olive') + '" data-room="' + it.id + '" style="align-self:flex-start;margin-top:6px">Reservar este quarto</button>' : '') + '</div></article>').join('');
      res.onclick = (ev) => { const b = ev.target.closest('[data-room]'); if (b) { S.room = r.items.find((x) => x.id === Number(b.dataset.room)); step2(); } };
    } catch (e) { res.innerHTML = ''; $('#e1').innerHTML = alertBox('error', esc(e.message) + Object.values(e.fields || {}).map((m) => '<br>' + esc(m)).join('')); }
  }

  /* ---------------- 2: dados do hóspede ---------------- */
  const fld = (name, label, attrs, hint) => '<div class="f" data-f="' + name + '"><label class="l" for="g-' + name + '">' + label + '</label><input id="g-' + name + '" name="' + name + '" ' + attrs + '>' + (hint ? '<span class="hint">' + hint + '</span>' : '') + '</div>';
  function step2() {
    clearTimers(); stepper(2); window.scrollTo(0, 0);
    const r = S.results, it = S.room;
    summary({ room_name: it.name, checkin: r.checkin, checkout: r.checkout, guests_label: r.guests_label, nights: r.nights, rate_cents: it.rate_cents, total_cents: it.total_cents });
    main.innerHTML = '<form id="f2" class="card" novalidate><h2 style="font-size:20px">Seus dados</h2><p class="hint" style="margin-bottom:14px">Usados para o registro da hospedagem e para identificar o Pix.</p>' +
      fld('guest_name', 'Nome completo', 'autocomplete="name" required maxlength="100"') +
      '<div class="row2">' + fld('guest_cpf', 'CPF', 'inputmode="numeric" autocomplete="off" placeholder="000.000.000-00" required maxlength="14"') + fld('guest_phone', 'Telefone / WhatsApp', 'type="tel" inputmode="tel" autocomplete="tel" placeholder="(67) 99999-9999" required maxlength="16"') + '</div>' +
      fld('guest_email', 'E-mail', 'type="email" autocomplete="email" required maxlength="254"', 'Use o mesmo e-mail para consultar a reserva depois.') +
      '<div class="f" data-f="notes"><label class="l" for="g-notes">Observações <span style="text-transform:none;letter-spacing:0;font-weight:500">(opcional)</span></label><textarea id="g-notes" name="notes" maxlength="500" placeholder="Horário previsto de chegada, pedidos especiais…"></textarea></div>' +
      '<input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
      '<div class="f" data-f="consent"><label class="check"><input type="checkbox" name="consent"> <span>Li e concordo com a <a href="/privacidade.html" target="_blank" rel="noopener">Política de Privacidade</a> e entendo que a diária <b>não inclui café da manhã</b>.</span></label></div>' +
      '<div id="e2"></div><div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn line" type="button" id="back">Voltar</button><button class="btn" type="submit">Continuar para o pagamento</button></div></form>';
    const f = $('#f2');
    $('[name=guest_cpf]', f).addEventListener('input', (e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 11); e.target.value = d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'); });
    $('[name=guest_phone]', f).addEventListener('input', (e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 11); e.target.value = d.length > 10 ? d.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3') : d.length > 6 ? d.replace(/(\d{2})(\d{4})(\d{0,4})/, '($1) $2-$3') : d.length > 2 ? d.replace(/(\d{2})(\d+)/, '($1) $2') : d; });
    $('#back').onclick = () => step1(true);
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      f.querySelectorAll('.f.bad').forEach((x) => { x.classList.remove('bad'); const e = x.querySelector('.err'); if (e) e.remove(); }); $('#e2').innerHTML = '';
      const btn = $('button[type=submit]', f); btn.disabled = true; btn.textContent = 'Gerando o Pix…';
      const g = (n) => (f.elements[n].type === 'checkbox' ? f.elements[n].checked : f.elements[n].value);
      try {
        const out = await api('/api/bookings', { method: 'POST', body: { room_type_id: it.id, checkin: r.checkin, checkout: r.checkout, adults: Number(r.adults), children: Number(r.children), guest_name: g('guest_name'), guest_cpf: g('guest_cpf'), guest_phone: g('guest_phone'), guest_email: g('guest_email'), notes: g('notes'), consent: g('consent'), website: g('website') } });
        S.ref = out; history.replaceState(null, '', '/reservar.html?c=' + encodeURIComponent(out.code) + '&t=' + encodeURIComponent(out.token));
        await showBooking();
      } catch (e) {
        btn.disabled = false; btn.textContent = 'Continuar para o pagamento';
        const fields = e.fields || {}, orphan = [];
        Object.keys(fields).forEach((k) => { const w = f.querySelector('[data-f="' + k + '"]'); if (w) { w.classList.add('bad'); w.insertAdjacentHTML('beforeend', '<span class="err">' + esc(fields[k]) + '</span>'); } else orphan.push(fields[k]); });
        $('#e2').innerHTML = alertBox('error', esc(e.message) + (orphan.length ? '<br>' + orphan.map(esc).join('<br>') : ''));
        const first = f.querySelector('.f.bad input,.f.bad textarea'); if (first) first.focus();
        if (e.code === 'NO_AVAILABILITY') { $('#e2').insertAdjacentHTML('beforeend', '<p><button type="button" class="btn dark sm" id="again">Escolher outras datas</button></p>'); $('#again').onclick = () => step1(false); }
      }
    });
  }

  /* ---------------- 3 e 4: pagamento / confirmação ---------------- */
  async function showBooking() {
    clearTimers();
    let v;
    try { v = await api('/api/bookings/' + encodeURIComponent(S.ref.code) + '?t=' + encodeURIComponent(S.ref.token)); }
    catch (e) { stepper(1); summary(null); main.innerHTML = alertBox('error', esc(e.message) + ' Verifique o link da reserva ou consulte pelo código e e-mail abaixo.'); return; }
    S.view = v; summary(v);
    if (v.status === 'aguardando_pagamento') return payView(v);
    return doneView(v);
  }
  function payView(v) {
    stepper(3); window.scrollTo(0, 0);
    const img = v.pix_qr_base64 ? '<img alt="QR Code do Pix" src="data:image/png;base64,' + esc(v.pix_qr_base64) + '" width="240" height="240">' : QR.svg(v.pix_payload, { size: 240 });
    const auto = v.pay_provider === 'mercadopago';
    main.innerHTML = '<div class="card pay"><h2 style="font-size:20px">Pague a reserva pelo Pix</h2><p>Valor: <b style="font-size:22px">' + money(v.total_cents) + '</b> · Reserva <b>' + esc(v.code) + '</b></p>' +
      '<div class="alert info" style="text-align:left">Abra o app do seu banco, escolha <b>Pix</b> e leia o QR Code ou use o “copia e cola”. O quarto fica reservado por:</div><div class="timer" id="tm" aria-live="off">--:--</div>' +
      '<div class="qr">' + img + '</div><div class="copy"><input id="px" readonly value="' + esc(v.pix_payload) + '" aria-label="Pix copia e cola"><button class="btn dark" id="cp" type="button">Copiar</button></div>' +
      (auto ? '<p id="st"><span class="pulse"></span>Aguardando o pagamento… a confirmação aparece sozinha.</p>' :
        '<div class="alert warn" style="text-align:left">Depois de pagar, toque em <b>“Já paguei”</b>. A equipe confere o Pix e confirma a reserva' + (v.hotel.whatsapp ? ' (você também pode avisar pelo WhatsApp)' : '') + '.</div>' +
        '<p id="st">' + (v.paid_claimed ? '<span class="pulse"></span>Recebemos o seu aviso. Aguardando a confirmação do hotel…' : '') + '</p><button class="btn" id="paid" type="button"' + (v.paid_claimed ? ' disabled' : '') + '>Já paguei</button> ') +
      '<p class="hint" style="margin-top:14px">Guarde este endereço da página: é o seu link para acompanhar a reserva.</p></div>';
    $('#cp').onclick = async () => { const i = $('#px'); try { await navigator.clipboard.writeText(i.value); } catch (e) { i.select(); document.execCommand('copy'); } $('#cp').textContent = 'Copiado!'; setTimeout(() => { const b = $('#cp'); if (b) b.textContent = 'Copiar'; }, 2000); };
    const pb = $('#paid');
    if (pb) pb.onclick = async () => { pb.disabled = true; try { await api('/api/bookings/' + encodeURIComponent(v.code) + '/paid', { method: 'POST', body: { token: S.ref.token } }); $('#st').innerHTML = '<span class="pulse"></span>Recebemos o seu aviso. Aguardando a confirmação do hotel…'; } catch (e) { pb.disabled = false; $('#st').innerHTML = '<span class="err">' + esc(e.message) + '</span>'; } };
    const end = new Date(v.expires_at).getTime();
    const tick = () => { const s = Math.max(0, Math.round((end - Date.now()) / 1000)); const t = $('#tm'); if (!t) return; t.textContent = pad(Math.floor(s / 60)) + ':' + pad(s % 60); t.classList.toggle('low', s < 300); if (s === 0) showBooking(); };
    tick(); S.timers.push(setInterval(tick, 1000));
    S.timers.push(setInterval(async () => { try { const n = await api('/api/bookings/' + encodeURIComponent(v.code) + '?t=' + encodeURIComponent(S.ref.token)); if (n.status !== 'aguardando_pagamento') showBooking(); } catch (e) { /* tenta de novo */ } }, auto ? 5000 : 15000));
  }
  function doneView(v) {
    clearTimers(); window.scrollTo(0, 0);
    const ok = v.status === 'confirmada' || v.status === 'concluida';
    stepper(ok ? 4 : 3);
    const h = v.hotel, row = (k, t) => '<dt>' + k + '</dt><dd>' + t + '</dd>';
    const det = '<div class="card sum" style="text-align:left;margin-top:16px"><dl>' + row('Hóspede', esc(v.guest_name)) + row('Contato', esc(phone(v.guest_phone)) + ' · ' + esc(v.guest_email)) + row('CPF', esc(v.guest_cpf)) + row('Entrada', esc(fmtDow(v.checkin)) + ' — check-in a partir das ' + esc(h.checkin_time)) + row('Saída', esc(fmtDow(v.checkout)) + ' — check-out até às ' + esc(h.checkout_time)) +
      (h.address ? row('Endereço', esc(h.address) + (h.city_state ? ' — ' + esc(h.city_state) : '')) : '') + row('Café da manhã', 'Não incluso') + row('Regras de cancelamento', esc(h.policy)) + '</dl></div>';
    const wa = h.whatsapp ? '<a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/55' + esc(h.whatsapp) + '?text=' + encodeURIComponent('Olá! Minha reserva é ' + v.code + ' (' + v.guest_name + ').') + '">Falar com o hotel</a>' : '';
    const steps = '<div class="card" style="text-align:left;margin-top:16px"><h3 style="margin-bottom:10px">Seu check-in em 3 passos</h3><ol class="steps3"><li><b>Acesso à recepção</b><span>Abra a porta da recepção com a senha informada pelo WhatsApp.</span></li><li><b>Retire seu kit de hospedagem</b><span>No lado direito da recepção, retire o kit correspondente ao número do seu quarto.</span></li><li><b>Retire a chave do seu quarto</b><span>Na recepção, abra o cofre com a senha enviada e retire a chave.</span></li></ol></div>';
    const waSend = v.wa_url ? '<a class="btn wa" target="_blank" rel="noopener" href="' + esc(v.wa_url) + '">Enviar minha confirmação ao hotel pelo WhatsApp</a>' : '';
    if (ok) main.innerHTML = '<div class="card done"><span class="seal"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg></span><h2 style="font-size:24px">Reserva confirmada!</h2><p>Pagamento recebido. Seu código:</p><div class="code">' + esc(v.code) + '</div>' +
      '<div class="alert ok" style="text-align:left;margin-top:14px">As <b>senhas de acesso</b> e o <b>número do seu quarto</b> serão enviados para o seu WhatsApp (' + esc(phone(v.guest_phone)) + '). Enviamos também um e-mail para <b>' + esc(v.guest_email) + '</b> com o PDF do passo a passo. Por segurança, não compartilhe suas senhas com terceiros.</div>' + steps + det +
      '<p class="no-print" style="margin-top:16px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">' + waSend + '<button class="btn dark" id="prt" type="button">Imprimir / salvar PDF</button>' + wa + '</p><p class="hint">Para ver esta reserva depois, use <a href="/entrar.html">Minhas reservas</a> (entrada com o seu e-mail).</p></div>';
    else if (v.status === 'expirada') main.innerHTML = '<div class="card done"><h2 style="font-size:22px">O tempo para pagar acabou</h2><p>A reserva <b>' + esc(v.code) + '</b> expirou e o quarto foi liberado. Se você já pagou, fale com o hotel informando o código.</p><p class="no-print"><a class="btn" href="/reservar.html">Fazer nova reserva</a> ' + wa + '</p></div>';
    else if (v.status === 'pago_sem_vaga') main.innerHTML = '<div class="card done"><h2 style="font-size:22px">Recebemos o seu pagamento, mas o quarto foi ocupado</h2><p>O Pix chegou depois de a reserva <b>' + esc(v.code) + '</b> expirar. O hotel vai entrar em contato para reembolsar ou remarcar.</p><p class="no-print">' + wa + '</p></div>';
    else main.innerHTML = '<div class="card done"><h2 style="font-size:22px">Reserva cancelada</h2><p>A reserva <b>' + esc(v.code) + '</b> foi cancelada.</p><p class="no-print"><a class="btn" href="/reservar.html">Fazer nova reserva</a> ' + wa + '</p></div>';
    const pr = $('#prt'); if (pr) pr.onclick = () => window.print();
  }

  /* ---------------- consulta por código + e-mail ---------------- */
  $('#lk').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const f = ev.target; $('#lk-err').innerHTML = '';
    try { const out = await api('/api/bookings/lookup', { method: 'POST', body: { code: f.code.value, email: f.email.value } }); S.ref = out; history.replaceState(null, '', '/reservar.html?c=' + encodeURIComponent(out.code) + '&t=' + encodeURIComponent(out.token)); await showBooking(); window.scrollTo(0, 0); }
    catch (e) { $('#lk-err').innerHTML = alertBox('error', esc(e.message)); }
  });
  if (location.hash === '#consultar') $('#consultar').open = true;

  /* ---------------- início ---------------- */
  const P = new URLSearchParams(location.search);
  if (P.get('c') && P.get('t')) { S.ref = { code: P.get('c'), token: P.get('t') }; showBooking(); }
  else if (P.get('checkin') && P.get('checkout')) { S.q = { checkin: P.get('checkin'), checkout: P.get('checkout'), adults: P.get('adults') || P.get('guests') || 2, children: P.get('children') || 0 }; step1(true); }
  else step1(false);
})();
