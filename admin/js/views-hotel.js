'use strict';
/* Telas do Hotel Casulo: Início, Reservas, Quartos e Mensagens. */
(function () {
  const { esc, $ } = UI;
  window.AdminViews = window.AdminViews || {};
  const then = (m, fn) => { const o = m.close; m.close = (r) => { o(r); if (r && fn) fn(r); }; return m; };
  const when = (iso) => UI.date(iso, true);
  const day = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '—');
  const phone = (d) => { d = String(d || ''); return d.length === 11 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7) : d.length === 10 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6) : d; };
  const wa = (d) => 'https://wa.me/55' + String(d).replace(/\D/g, '');
  const cpf = (d) => String(d || '').replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  const textarea = (name, value, attrs) => '<textarea id="f-' + name + '" name="' + name + '" ' + (attrs || '') + '>' + esc(value || '') + '</textarea>';
  const CSTATUS = { nova: ['Nova', 'danger'], lida: ['Lida', 'warn'], respondida: ['Respondida', 'ok'] };
  const BST = { aguardando_pagamento: ['Aguardando pagamento', 'warn'], confirmada: ['Confirmada', 'ok'], concluida: ['Concluída', 'muted'], cancelada: ['Cancelada', 'muted'], expirada: ['Expirada', 'muted'], pago_sem_vaga: ['Pago sem vaga', 'danger'] };
  const badge = (map, k) => (map[k] ? '<span class="badge ' + map[k][1] + '">' + esc(map[k][0]) + '</span>' : esc(k));

  /* ------------------------------ início ------------------------------ */
  AdminViews.inicio = {
    async render(root) {
      const s = await Api.get('/api/admin/summary');
      const pm = s.pix_mode === 'mercadopago' ? '<div class="alert info">Pix <b>automático</b> (Mercado Pago) ativo: as reservas são confirmadas sozinhas quando o Pix é pago.</div>'
        : s.pix_mode === 'manual' ? '<div class="alert warn">Pix <b>manual</b>: o hóspede paga na sua chave Pix e <b>você confirma</b> cada reserva em “Reservas” depois de conferir o extrato.</div>'
        : '<div class="alert error"><b>Pix não configurado: o site não aceita reservas.</b> ' + (K.isAdmin() ? '<a href="#/config">Cadastre a chave Pix em Configurações</a> ou defina MP_ACCESS_TOKEN na hospedagem.' : 'Avise o administrador.') + '</div>';
      const em = !s.email.configured ? '<div class="alert warn"><b>E-mail não configurado.</b> Sem ele o hóspede não recebe a confirmação com o PDF e o login por código fica desligado. Defina SMTP_HOST, SMTP_USER e SMTP_PASS na hospedagem (veja o README).' + (s.email.pending ? ' ' + s.email.pending + ' e-mail(s) aguardando.' : '') + '</div>'
        : s.email.failed ? '<div class="alert error"><b>' + s.email.failed + ' e-mail(s) não puderam ser enviados.</b> <a href="#" id="rt-mail">Tentar de novo</a></div>' : '';
      const wm = s.whatsapp && s.whatsapp.failed ? '<div class="alert error"><b>' + s.whatsapp.failed + ' aviso(s) de WhatsApp não foram enviados.</b> <a href="#" id="rt-wa">Tentar de novo</a></div>' : '';
      const noRoom = s.no_room ? '<div class="alert error"><b>' + s.no_room + ' reserva(s) paga(s) sem quarto disponível.</b> <a href="#/reservas?status=pago_sem_vaga">Resolver (reembolsar ou remarcar)</a></div>' : '';
      const card = (l, v, sub, href) => '<a class="stat" href="' + href + '" style="text-decoration:none;color:inherit"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="s">' + sub + '</div></a>';
      root.innerHTML = UI.head('Bem-vindo' + (Api.user ? ', ' + esc(String(Api.user.name).split(' ')[0]) : ''), '<a class="btn btn-outline" href="/" target="_blank" rel="noopener">Ver o site</a>') + pm + em + wm + noRoom +
        '<div class="stats">' + card('Chegadas hoje', s.arrivals, 'reservas confirmadas', '#/reservas?status=confirmada') + card('Saídas hoje', s.departures, 'check-out', '#/reservas') + card('Hospedados agora', s.in_house, s.upcoming + ' chegada(s) futura(s)', '#/reservas?status=confirmada') +
        card('Aguardando pagamento', s.awaiting, s.claimed ? '<b>' + s.claimed + ' avisou que pagou</b>' : 'Pix pendente', '#/reservas?status=aguardando_pagamento') + card('Mensagens novas', s.contacts.nova, s.contacts.total + ' no total', '#/mensagens') + '</div>' +
        '<div class="card"><h2>Reservas recentes</h2>' + (s.latest.length ? UI.table(['Código', 'Hóspede', 'Quarto', 'Entrada', 'Saída', 'Total', 'Situação'], s.latest.map((b) => '<tr><td><a href="#/reservas?open=' + b.id + '">' + esc(b.code) + '</a></td><td>' + esc(b.guest_name) + '</td><td>' + esc(b.room_name) + '</td><td>' + day(b.checkin) + '</td><td>' + day(b.checkout) + '</td><td>' + UI.money(b.total_cents) + '</td><td>' + badge(BST, b.status) + '</td></tr>').join('')) : UI.empty('Nenhuma reserva ainda.')) + '</div>';
      const rw = root.querySelector('#rt-wa'); if (rw) rw.addEventListener('click', async (e) => { e.preventDefault(); try { await Api.post('/api/admin/whatsapp/retry', {}); K.toastOk('Avisos recolocados na fila.'); AdminViews.inicio.render(root); } catch (er) { K.toastOk(er.message); } });
      const rt = root.querySelector('#rt-mail'); if (rt) rt.addEventListener('click', async (e) => { e.preventDefault(); try { await Api.post('/api/admin/emails/retry', {}); K.toastOk('E-mails recolocados na fila.'); AdminViews.inicio.render(root); } catch (er) { K.toastOk(er.message); } });
    },
  };

  /* ------------------------------ reservas ------------------------------ */
  function bookingModal(id) {
    const m = UI.modal({ title: 'Reserva', wide: true, body: UI.loading() });
    Api.get('/api/admin/bookings/' + id).then((b) => {
      const row = (k, v) => '<p style="margin:4px 0"><b>' + k + ':</b> ' + v + '</p>';
      m.body.innerHTML = '<form novalidate id="bf"><div class="kv">' + row('Código', esc(b.code)) + row('Situação', badge(BST, b.status) + ' · pagamento: ' + esc(b.pay_status_label) + ' (' + (b.pay_provider === 'mercadopago' ? 'Mercado Pago, automático' : 'Pix manual') + ')') +
        (b.paid_claimed && b.status === 'aguardando_pagamento' ? '<div class="alert warn"><b>O hóspede avisou que pagou.</b> Confira o Pix de <b>' + UI.money(b.total_cents) + '</b> no extrato antes de confirmar.</div>' : '') +
        (b.status === 'pago_sem_vaga' ? '<div class="alert error"><b>Pix recebido depois de o quarto ser liberado.</b> Reembolse o hóspede (no seu banco/Mercado Pago) ou remarque, e depois cancele ou confirme esta reserva.</div>' : '') +
        row('Hóspede', esc(b.guest_name) + ' · CPF ' + esc(cpf(b.guest_cpf))) + row('Contato', '<a href="' + wa(b.guest_phone) + '" target="_blank" rel="noopener">' + esc(phone(b.guest_phone)) + ' (WhatsApp)</a> · <a href="mailto:' + esc(b.guest_email) + '">' + esc(b.guest_email) + '</a>') +
        row('Quarto', esc(b.room_name) + ' · ' + esc(b.guests_label)) + row('Período', day(b.checkin) + ' → ' + day(b.checkout) + ' (' + b.nights + ' diária(s) × ' + UI.money(b.rate_cents) + ')') + row('Total', '<b>' + UI.money(b.total_cents) + '</b>') +
        (b.notes ? row('Observações do hóspede', esc(b.notes)) : '') + row('Criada em', esc(when(b.created_at))) + (b.paid_at ? row('Pago em', esc(when(b.paid_at))) : '') + (b.status === 'aguardando_pagamento' && b.expires_at ? row('Segura o quarto até', esc(when(b.expires_at))) : '') + '</div>' +
        (['confirmada', 'concluida', 'pago_sem_vaga'].includes(b.status) ? '<div class="card" style="margin:12px 0"><h3 style="margin:0 0 8px;font-size:15px">Aviso por WhatsApp e e-mail</h3>' +
          '<p style="margin:0 0 8px;font-size:13px">Envie ao hóspede as <b>senhas de acesso e o número do quarto</b> pelo WhatsApp (a conversa abre com a mensagem pronta):</p><p style="margin:0 0 10px;display:flex;gap:8px;flex-wrap:wrap">' +
          (b.wa_guest ? '<a class="btn btn-outline" target="_blank" rel="noopener" href="' + esc(b.wa_guest) + '">WhatsApp do hóspede</a>' : '') + (b.wa_hotel ? '<a class="btn btn-outline" target="_blank" rel="noopener" href="' + esc(b.wa_hotel) + '">Enviar dados ao WhatsApp do hotel</a>' : '') + '</p>' +
          (b.wa_auto ? '' : '<div class="alert warn" style="margin:0 0 8px">WhatsApp <b>automático</b> não configurado: use os botões acima.</div>') +
          (b.whatsapp && b.whatsapp.length ? '<ul style="margin:0 0 8px;padding-left:18px;font-size:13px">' + b.whatsapp.map((w) => '<li>Aviso automático ao hotel (' + (w.kind === 'nova' ? 'nova reserva' : w.kind === 'paga' ? 'paga' : 'pago sem vaga') + '): <b>' + (w.status === 'enviado' ? 'enviado' : w.status === 'erro' ? 'erro' : 'na fila') + '</b>' + (w.last_error && w.status !== 'enviado' ? ' <span style="color:#7c1a14">(' + esc(w.last_error) + ')</span>' : '') + '</li>').join('') + '</ul>' : '') +
          (b.email_ready ? '' : '<div class="alert warn" style="margin:0 0 8px">E-mail ainda <b>não configurado</b> no servidor (SMTP): nada é enviado por e-mail.</div>') +
          (b.emails.length ? '<ul style="margin:0;padding-left:18px;font-size:13px">' + b.emails.map((e) => '<li>' + (e.kind === 'hospede' ? 'Confirmação + PDF ao hóspede' : e.kind === 'hotel' ? 'Aviso ao hotel' : esc(e.kind)) + ' → ' + esc(e.to_email) + ': <b>' + (e.status === 'enviado' ? 'enviado' : e.status === 'erro' ? 'erro' : 'na fila') + '</b>' + (e.last_error && e.status !== 'enviado' ? ' <span style="color:#7c1a14">(' + esc(e.last_error) + ')</span>' : '') + '</li>').join('') + '</ul>' : '<p style="margin:0;font-size:13px">Nenhum e-mail registrado.</p>') + '</div>' : '') +
        UI.field('admin_notes', 'Anotações internas (só a equipe vê)', textarea('admin_notes', b.admin_notes, 'maxlength="2000"')) + '</form>';
      const form = $('#bf', m.body);
      const go = (action, ok, confirmMsg) => async (btn) => {
        if (confirmMsg && !(await UI.confirm({ title: 'Confirmar', message: confirmMsg, danger: action === 'cancel', okText: 'Sim' }))) return;
        UI.clearErrors(form);
        await UI.busy(btn, async () => { try { await Api.put('/api/admin/bookings/' + id, { action, admin_notes: form.elements.admin_notes.value }); K.toastOk(ok); m.close(true); } catch (e) { UI.showErrors(form, e); } });
      };
      if (['aguardando_pagamento', 'expirada', 'pago_sem_vaga'].includes(b.status)) m.addButton(b.status === 'pago_sem_vaga' ? 'Manter confirmada' : 'Confirmar pagamento recebido', '', go('confirm_payment', 'Reserva confirmada.', b.status === 'pago_sem_vaga' ? null : 'Confirmar que o Pix de ' + UI.money(b.total_cents) + ' foi recebido?'));
      if (b.status === 'confirmada') m.addButton('Marcar como concluída (check-out feito)', '', go('complete', 'Reserva concluída.'));
      if (['confirmada', 'concluida', 'pago_sem_vaga'].includes(b.status)) m.addButton('Reenviar e-mails', 'btn-outline', go('resend_emails', 'E-mails recolocados na fila.', 'Reenviar a confirmação (com PDF) ao hóspede e o aviso ao hotel?'));
      m.addButton('Salvar anotações', 'btn-outline', go('save', 'Anotações salvas.'));
      if (['aguardando_pagamento', 'confirmada', 'expirada', 'pago_sem_vaga'].includes(b.status)) m.addButton('Cancelar reserva', 'btn-danger', go('cancel', 'Reserva cancelada.', 'Cancelar esta reserva? O quarto volta a ficar livre nessas datas.' + (b.pay_status === 'aprovado' ? ' O pagamento já foi recebido: lembre-se de reembolsar o hóspede.' : '')));
      if (K.isAdmin()) m.addButton('Excluir', 'btn-danger', async () => { if (await UI.confirm({ title: 'Excluir reserva', message: 'Excluir definitivamente? Não pode ser desfeito. Prefira cancelar.', danger: true, okText: 'Excluir' })) { await Api.del('/api/admin/bookings/' + id); m.close(true); } });
      m.addButton('Fechar', 'btn-outline', () => m.close());
    }).catch((e) => { m.body.innerHTML = UI.errorBox(e); });
    return m;
  }
  AdminViews.reservas = {
    async render(root, ctx) {
      const f = { status: (ctx.query && ctx.query.status) || '', q: '', from: '', to: '', page: 1 };
      root.innerHTML = UI.head('Reservas') + '<div class="card"><div class="row" style="align-items:end">' +
        UI.field('status', 'Situação', UI.select('status', [['', 'Todas']].concat(Object.keys(BST).map((k) => [k, BST[k][0]])), f.status)) +
        UI.field('q', 'Buscar', UI.input('q', '', 'placeholder="código, nome, e-mail ou telefone"', 'search')) +
        UI.field('from', 'Período de', UI.input('from', '', '', 'date')) + UI.field('to', 'até', UI.input('to', '', '', 'date')) + '</div><div id="list"></div><div class="pager" id="pg"></div></div>';
      const list = $('#list', root);
      async function load() {
        const r = await Api.get('/api/admin/bookings' + Api.qs(f));
        list.innerHTML = r.items.length ? UI.table(['Código', 'Hóspede', 'Quarto', 'Entrada', 'Saída', 'Total', 'Situação', ''], r.items.map((b) => '<tr><td>' + esc(b.code) + '</td><td>' + esc(b.guest_name) + (b.paid_claimed && b.status === 'aguardando_pagamento' ? ' <span class="badge danger">avisou que pagou</span>' : '') + '</td><td>' + esc(b.room_name) + '</td><td>' + day(b.checkin) + '</td><td>' + day(b.checkout) + '</td><td>' + UI.money(b.total_cents) + '</td><td>' + badge(BST, b.status) + '</td><td><button type="button" class="btn btn-sm btn-outline" data-o="' + b.id + '">Abrir</button></td></tr>').join('')) : UI.empty('Nenhuma reserva encontrada.');
        UI.pager($('#pg', root), r, (p) => { f.page = p; load(); });
      }
      ['status', 'from', 'to'].forEach((n) => { $('[name=' + n + ']', root).onchange = (ev) => { f[n] = ev.target.value; f.page = 1; load(); }; });
      $('[name=q]', root).oninput = UI.debounce((ev) => { f.q = ev.target.value; f.page = 1; load(); }, 300);
      root.onclick = (ev) => { const b = ev.target.closest('[data-o]'); if (b) then(bookingModal(b.dataset.o), load); };
      await load();
      if (ctx.query && ctx.query.open) then(bookingModal(ctx.query.open), load);
    },
  };

  /* ------------------------------ quartos ------------------------------ */
  function roomForm(x) {
    x = x || {};
    return K.formModal({
      title: x.id ? 'Editar quarto' : 'Novo quarto',
      html: UI.field('name', 'Nome do quarto', UI.input('name', x.name, 'maxlength="60"')) +
        UI.field('description', 'Descrição', textarea('description', x.description, 'maxlength="400"')) +
        '<div class="row">' + UI.field('price', 'Diária (R$)', K.moneyInput('price', x.price_cents, 'inputmode="decimal"'), { hint: 'Preço por quarto, por noite.' }) +
        UI.field('quantity', 'Quantidade de quartos', UI.input('quantity', x.quantity == null ? 1 : x.quantity, 'min="0" max="500"', 'number'), { hint: 'Quantos quartos desse tipo o hotel tem.' }) + '</div>' +
        '<div class="f" data-field="image_url"><label for="f-photo">Foto do quarto</label><input type="file" id="f-photo" accept="image/jpeg,image/png,image/webp,image/gif"><input type="hidden" name="image_url" value="' + esc(x.image_url || '') + '"><div id="photo-prev" style="margin-top:8px">' + (x.image_url ? '<img src="' + esc(x.image_url) + '" alt="" style="max-width:220px;border-radius:8px">' : '') + '</div></div>' +
        UI.field('position', 'Ordem na lista', UI.input('position', x.position || 0, 'min="0" max="999"', 'number')) + UI.check('active', 'Ativo (aparece no site e aceita reservas)', x.id ? x.active : true),
      afterRender: (form) => {
        const file = form.querySelector('#f-photo'), hid = form.querySelector('[name=image_url]'), prev = form.querySelector('#photo-prev');
        file.addEventListener('change', async () => {
          const f = file.files[0]; if (!f) return;
          if (f.size > 5 * 1024 * 1024) { UI.toastErr(new Error('A foto passa de 5 MB.')); file.value = ''; return; }
          try { const r = await Api.upload('/api/admin/uploads', f); hid.value = r.url; prev.innerHTML = '<img src="' + esc(r.url) + '" alt="" style="max-width:220px;border-radius:8px"> <button type="button" class="btn btn-sm btn-outline" id="rm-photo">Remover foto</button>'; K.toastOk('Foto enviada.'); } catch (e) { UI.toastErr(e); file.value = ''; }
        });
        prev.addEventListener('click', (ev) => { if (ev.target.id === 'rm-photo') { hid.value = ''; prev.innerHTML = ''; file.value = ''; } });
      },
      aliases: { price_cents: 'price' },
      onSubmit: async (d) => { const body = { ...d, capacity: 3, quantity: Number(d.quantity), position: Number(d.position || 0) }; const r = x.id ? await Api.put('/api/admin/rooms/' + x.id, body) : await Api.post('/api/admin/rooms', body); K.toastOk('Quarto salvo.'); return r; },
    });
  }
  AdminViews.quartos = {
    async render(root) {
      let items = [];
      async function load() {
        items = (await Api.get('/api/admin/rooms')).items;
        $('#list', root).innerHTML = items.length ? UI.table(['Quarto', 'Diária', 'Hóspedes', 'Qtd.', 'Situação', ''], items.map((r) => '<tr><td>' + esc(r.name) + '</td><td>' + UI.money(r.price_cents) + '</td><td>2 adultos + 1 criança</td><td>' + r.quantity + '</td><td>' + UI.flag(r.active, 'Ativo', 'Inativo') + '</td><td><button type="button" class="btn btn-sm btn-outline" data-e="' + r.id + '">Editar</button> <button type="button" class="btn btn-sm btn-danger" data-d="' + r.id + '">Excluir</button></td></tr>').join('')) : UI.empty('Nenhum quarto cadastrado.');
      }
      root.innerHTML = UI.head('Quartos', '<button type="button" class="btn" id="new">Novo quarto</button>') + '<div class="alert info">Cada tipo de quarto tem preço, capacidade e <b>quantidade</b>. O site só vende enquanto houver quarto livre nas datas escolhidas.</div><div class="card" id="list"></div>';
      $('#new', root).onclick = () => then(roomForm(), load);
      root.onclick = async (ev) => {
        const e = ev.target.closest('[data-e]'), d = ev.target.closest('[data-d]');
        if (e) then(roomForm(items.find((x) => x.id === +e.dataset.e)), load);
        if (d && await UI.confirm({ title: 'Excluir quarto', message: 'Excluir este quarto? Se já tiver reservas, desative-o em vez de excluir.', danger: true, okText: 'Excluir' })) { try { await Api.del('/api/admin/rooms/' + d.dataset.d); K.toastOk('Quarto excluído.'); load(); } catch (er) { UI.toastErr(er); } }
      };
      await load();
    },
  };

  /* ------------------------------ mensagens ------------------------------ */
  AdminViews.mensagens = {
    async render(root) {
      const f = { status: '', page: 1 };
      root.innerHTML = UI.head('Mensagens de contato') + '<div class="card"><div class="row">' + UI.field('status', 'Situação', UI.select('status', [['', 'Todas'], ['nova', 'Novas'], ['lida', 'Lidas'], ['respondida', 'Respondidas']], '')) + '</div><div id="list"></div><div class="pager" id="pg"></div></div>';
      const list = $('#list', root);
      let items = [];
      async function load() {
        const r = await Api.get('/api/admin/contacts' + Api.qs(f)); items = r.items;
        list.innerHTML = r.items.length ? UI.table(['Quando', 'Nome', 'Contato', 'Assunto', 'Situação', ''], r.items.map((c) => '<tr' + (c.status === 'nova' ? ' style="font-weight:600"' : '') + '><td>' + esc(when(c.created_at)) + '</td><td>' + esc(c.name) + '</td><td>' + (c.email ? esc(c.email) : '') + (c.phone ? (c.email ? '<br>' : '') + esc(phone(c.phone)) : '') + '</td><td>' + esc(c.subject) + '</td><td>' + badge(CSTATUS, c.status) + '</td><td class="num"><button class="btn btn-sm" data-o="' + c.id + '">Ler</button></td></tr>').join('')) : UI.empty('Nenhuma mensagem.');
        UI.pager($('#pg', root), r, (p) => { f.page = p; load(); });
      }
      $('[name=status]', root).onchange = (ev) => { f.status = ev.target.value; f.page = 1; load(); };
      root.onclick = async (ev) => {
        const b = ev.target.closest('[data-o]'); if (!b) return;
        const c = items.find((x) => x.id === +b.dataset.o);
        const m = UI.modal({ title: c.subject, wide: true, body: '<p><b>' + esc(c.name) + '</b> · ' + esc(when(c.created_at)) + '</p><p>' + (c.email ? '<a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a> ' : '') + (c.phone ? '<a href="' + wa(c.phone) + '" target="_blank" rel="noopener">' + esc(phone(c.phone)) + ' (WhatsApp)</a>' : '') + '</p><div class="card" style="white-space:pre-wrap;margin:0">' + esc(c.message) + '</div>' });
        const set = async (st) => { await Api.put('/api/admin/contacts/' + c.id, { status: st }); K.toastOk('Atualizado.'); m.close(true); };
        m.addButton('Marcar como respondida', '', () => set('respondida'));
        if (c.status === 'nova') m.addButton('Marcar como lida', 'btn-outline', () => set('lida'));
        if (K.isAdmin()) m.addButton('Excluir', 'btn-danger', async () => { if (await UI.confirm({ title: 'Excluir mensagem', message: 'Excluir definitivamente?', danger: true, okText: 'Excluir' })) { await Api.del('/api/admin/contacts/' + c.id); m.close(true); } });
        m.addButton('Fechar', 'btn-outline', () => m.close());
        then(m, load);
        if (c.status === 'nova') { try { await Api.put('/api/admin/contacts/' + c.id, { status: 'lida' }); } catch (e) { /* ignora */ } }
      };
      await load();
    },
  };

})();
