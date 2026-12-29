'use strict';
/* Configurações, Usuários, Backup e atividade. */
(function () {
  const { esc, $ } = UI;
  window.AdminViews = window.AdminViews || {};
  const then = (m, fn) => { const o = m.close; m.close = (r) => { o(r); if (r && fn) fn(r); }; return m; };
  const fmtPhone = (d) => { d = String(d || ''); return d.length === 11 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7) : d.length === 10 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6) : d; };

  AdminViews.config = {
    async render(root) {
      const s = await Api.get('/api/admin/settings');
      const mode = s.pix_mode === 'mercadopago' ? '<div class="alert info">Pix <b>automático</b> (Mercado Pago) ativo. A chave Pix abaixo não é usada enquanto o Mercado Pago estiver configurado.</div>'
        : s.pix_mode === 'manual' ? '<div class="alert warn">Pix <b>manual</b> ativo: você confirma cada pagamento no painel.</div>' : '<div class="alert error"><b>Pix não configurado.</b> Preencha a chave Pix abaixo (ou defina MP_ACCESS_TOKEN na hospedagem) para o site aceitar reservas.</div>';
      const T = (n, l, v, a, h) => UI.field(n, l, UI.input(n, v, a || ''), h ? { hint: h } : undefined);
      root.innerHTML = UI.head('Configurações do hotel') + '<div class="card"><form id="cf" novalidate>' + mode +
        '<h2>Pagamento por Pix</h2><div class="row">' + T('pix_key', 'Chave Pix do hotel', s.pix_key, 'maxlength="100" autocomplete="off"', 'CPF/CNPJ (só números), e-mail, telefone (+55…) ou chave aleatória.') + T('pix_name', 'Nome do recebedor', s.pix_name, 'maxlength="60"', 'Como aparece no banco (ex.: razão social).') + T('pix_city', 'Cidade do recebedor', s.pix_city, 'maxlength="40"') + '</div>' +
        '<h2 style="margin-top:20px">Dados do hotel</h2><div class="row">' + T('hotel_name', 'Nome do hotel', s.hotel_name, 'maxlength="50"') + T('tagline', 'Frase de apoio', s.tagline, 'maxlength="140"') + '</div>' +
        UI.field('about_text', 'Texto de apresentação', '<textarea id="f-about_text" name="about_text" maxlength="600">' + esc(s.about_text) + '</textarea>') +
        UI.field('amenities', 'Comodidades (uma por linha)', '<textarea id="f-amenities" name="amenities" maxlength="1200" placeholder="Ex.: Wi-Fi&#10;Ar-condicionado">' + esc(s.amenities) + '</textarea>', { hint: 'Só escreva o que o hotel realmente oferece. Vazio = a lista não aparece no site.' }) +
        '<div class="row">' + T('address', 'Endereço', s.address, 'maxlength="160"') + T('city_state', 'Cidade / UF', s.city_state, 'maxlength="60" placeholder="Campo Grande - MS"') + '</div>' +
        '<div class="row">' + UI.field('whatsapp', 'WhatsApp do hotel (com DDD)', UI.input('whatsapp', fmtPhone(s.whatsapp), 'inputmode="tel" placeholder="(67) 99999-9999"'), { hint: 'Vazio = o botão de WhatsApp não aparece.' }) + T('contact_email', 'E-mail de contato', s.contact_email, 'maxlength="120"') + T('notify_email', 'E-mail que recebe os avisos de reserva paga', s.notify_email, 'maxlength="120"') + T('instagram', 'Instagram (só o perfil)', s.instagram, 'maxlength="40"') + '</div>' +
        '<div class="row">' + T('checkin_time', 'Check-in a partir de', s.checkin_time, 'maxlength="5" placeholder="14:00"') + T('checkout_time', 'Check-out até', s.checkout_time, 'maxlength="5" placeholder="12:00"') + '</div>' +
        UI.field('policy_text', 'Regras de cancelamento e alteração', '<textarea id="f-policy_text" name="policy_text" maxlength="600">' + esc(s.policy_text) + '</textarea>', { hint: 'Aparece para o hóspede na confirmação da reserva.' }) +
        UI.field('contact_text', 'Texto da página de contato', '<textarea id="f-contact_text" name="contact_text" maxlength="400">' + esc(s.contact_text) + '</textarea>') +
        '<button class="btn" type="submit">Salvar configurações</button></form></div>';
      const form = $('#cf', root);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault(); UI.clearErrors(form);
        await UI.busy($('button', form), async () => { try { await Api.put('/api/admin/settings', K.read(form)); K.toastOk('Configurações salvas.'); } catch (e) { UI.showErrors(form, e); } });
      });
    },
  };

  function userForm(u) {
    u = u || {};
    return K.formModal({
      title: u.id ? 'Editar usuário' : 'Novo usuário',
      html: UI.field('name', 'Nome', UI.input('name', u.name, 'maxlength="100"')) + UI.field('email', 'E-mail (login)', UI.input('email', u.email, 'inputmode="email" autocomplete="off"')) +
        UI.field('role', 'Perfil', UI.select('role', [['staff', 'Recepção — cuida de reservas e mensagens'], ['admin', 'Administrador — acesso total']], u.role || 'staff')) +
        UI.field('password', u.id ? 'Nova senha (deixe vazio para manter)' : 'Senha', UI.input('password', '', 'autocomplete="new-password"', 'password'), { hint: 'Mínimo 8 caracteres, com letra e número.' }) + UI.check('active', 'Ativo', u.id ? u.active : true),
      onSubmit: async (d) => { if (!d.password) delete d.password; const r = u.id ? await Api.put('/api/admin/users/' + u.id, d) : await Api.post('/api/admin/users', d); K.toastOk('Usuário salvo.'); return r; },
    });
  }
  AdminViews.usuarios = {
    async render(root) {
      async function load() {
        const r = await Api.get('/api/admin/users');
        root.innerHTML = UI.head('Usuários do painel', '<button class="btn" id="nu">+ Novo usuário</button>') + '<div class="card">' + UI.table(['Nome', 'E-mail', 'Perfil', 'Situação', ''], r.items.map((u) => '<tr><td><b>' + esc(u.name) + '</b></td><td>' + esc(u.email) + '</td><td>' + (u.role === 'admin' ? 'Administrador' : 'Editor') + '</td><td><span class="badge ' + (u.active ? 'ok' : 'muted') + '">' + (u.active ? 'Ativo' : 'Inativo') + '</span>' + (u.locked ? ' <span class="badge danger">Bloqueado</span>' : '') + '</td><td class="num"><button class="btn btn-sm btn-outline" data-e="' + u.id + '">Editar</button></td></tr>').join('')) + '</div>';
        $('#nu', root).onclick = () => then(userForm(), load);
        root.onclick = (ev) => { const b = ev.target.closest('[data-e]'); if (b) then(userForm(r.items.find((x) => x.id === +b.dataset.e)), load); };
      }
      await load();
    },
  };

  AdminViews.sistema = {
    async render(root) {
      const a = await Api.get('/api/admin/audit');
      root.innerHTML = UI.head('Backup e atividade') +
        '<div class="card"><h2>Backup</h2><p class="sub" style="margin-top:0">Baixa uma cópia do banco de dados (reservas, mensagens, usuários e configurações). Guarde em local seguro: contém dados pessoais.</p><button class="btn" id="bk">Baixar backup do banco</button></div>' +
        '<div class="card"><h2>Atividade recente</h2>' + (a.items.length ? UI.table(['Quando', 'Quem', 'Ação'], a.items.map((i) => '<tr><td>' + esc(UI.date(i.created_at.replace(' ', 'T') + 'Z', true)) + '</td><td>' + esc(i.user_name || '—') + '</td><td>' + esc(i.action) + (i.entity ? ' <span class="muted">' + esc(i.entity) + (i.entity_id ? ' #' + esc(i.entity_id) : '') + '</span>' : '') + '</td></tr>').join('')) : UI.empty('Sem atividade.')) + '</div>';
      $('#bk', root).onclick = async (ev) => {
        await UI.busy(ev.currentTarget, async () => {
          try { const r = await fetch('/api/admin/backup', { credentials: 'same-origin' }); if (!r.ok) throw new Error('Não foi possível gerar o backup.'); K.dl('hotelcasulo-backup.db', await r.blob()); } catch (e) { UI.toastErr(e); }
        });
      };
    },
  };
})();
