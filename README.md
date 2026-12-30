# Hotel Casulo — reservas online com Pix

Site de reservas do hotel (estética da fachada: verde-oliva, madeira ripada, grafite e luz âmbar) + painel administrativo em `/admin/`.
Diária inicial **R$ 79,90**, **sem café da manhã** (o site avisa isso em todas as etapas). Zero dependências: precisa só do **Node 22.13+** (recomendado 24).

## Rodar no VS Code
```bash
copy .env.example .env      # (Windows)  |  cp .env.example .env  (Mac/Linux)
npm run admin:create        # cria o administrador (pergunta nome, e-mail e senha)
npm start                   # http://localhost:3000   —   painel: http://localhost:3000/admin/
npm test                    # 13 testes
```

## Como o Pix funciona (escolha UMA das opções)
1. **Pix automático — Mercado Pago (recomendado).** Defina `MP_ACCESS_TOKEN` (token de **produção** da sua conta) no `.env`/variáveis da hospedagem.
   O site gera o QR/“copia e cola”, e a reserva é **confirmada sozinha** quando o Pix é pago (webhook + consulta da página ao Mercado Pago).
   O servidor sempre confirma consultando a API do Mercado Pago (o aviso do webhook sozinho não confirma nada) e confere o valor.
2. **Pix manual — chave do hotel.** Sem token: cadastre a chave em **Painel → Configurações e Pix**. O hóspede paga o valor exato pelo QR (BR Code padrão do Banco Central),
   toca em “Já paguei” e a **recepção confere o extrato e confirma** em Painel → Reservas.

Sem nenhuma das duas, o site **não aceita reservas** (nunca finge um pagamento).

## E-mail, PDF de check-in e login do hóspede

Quando o pagamento é confirmado (automático ou pela equipe), o site coloca numa **fila** dois e-mails: a confirmação ao hóspede **com o PDF `Casulo_Hotel_Checkin.pdf` anexado** (arquivo em `backend/private/`, nunca servido ao público; para trocar o PDF, substitua esse arquivo) e um aviso ao hotel (`casulonas@gmail.com`, editável em Configurações) com os dados da reserva. Se o e-mail falhar, a reserva continua confirmada e o envio é tentado de novo (até 5 vezes); no painel, em cada reserva, aparece o status e o botão **Reenviar e-mails**.

O hóspede entra em **Minhas reservas** (`/entrar.html`) só com o e-mail: recebe um código de 6 dígitos (válido 10 min) e vê os dados e o passo a passo do check-in. Se o e-mail não estiver configurado, essa tela avisa e o hóspede usa o código da reserva + e-mail em “Consultar reserva”.

**Configurar o envio (Gmail):** a conta `casulonas@gmail.com` precisa de verificação em duas etapas e de uma **senha de app** (Conta Google → Segurança → Senhas de app). Na hospedagem, em variáveis de ambiente (NUNCA no código nem em chat):

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=casulonas@gmail.com
SMTP_PASS=<senha de app de 16 letras>
```

Sem isso o site funciona, mas não envia e-mails (o painel mostra um aviso).

**WhatsApp (67) 99687-9248:** a cada reserva (criada e paga) o site pode avisar o hotel **automaticamente**, se você configurar um provedor (variáveis `WHATSAPP_*`, veja `VARIAVEIS-HOSTINGER.txt`): API oficial da Meta (`cloud`; fora da janela de 24 h exige um modelo de mensagem aprovado) ou CallMeBot (`callmebot`, gratuito e não oficial). Sem provedor, valem os recursos manuais: (1) o e-mail de aviso ao hotel traz os dados da reserva e links prontos do WhatsApp; (2) no painel, em cada reserva paga, os botões **WhatsApp do hóspede** (para enviar senhas e número do quarto) e **Enviar dados ao WhatsApp do hotel** abrem a conversa com a mensagem pronta; (3) a página de confirmação do hóspede tem o botão “Enviar minha confirmação ao hotel pelo WhatsApp”.

## Regras de reserva
- O quarto fica **segurado por 30 min** (`BOOKING_HOLD_MINUTES`) esperando o Pix; depois a reserva expira e o quarto volta a ficar livre.
- A checagem de vaga e a gravação são atômicas: dois hóspedes não pegam o mesmo quarto.
- Saída no dia em que outro hóspede entra é permitida. Máximo 30 diárias por reserva.
- Pix pago **depois** de a reserva expirar: se o quarto ainda estiver livre, confirma; se já foi vendido, a reserva vira **“Pago sem vaga”** (aparece em vermelho no painel para você reembolsar ou remarcar).
- Preço, quantidade de quartos, capacidade e foto: **Painel → Quartos e diárias**. O quarto inicial vem com **1 unidade** — ajuste para a quantidade real.
- Horários de check-in/out (14:00 / 12:00), endereço, WhatsApp, comodidades e regras de cancelamento são editados em Configurações (nada disso está fixo no código).

## Publicar na Hostinger (Node.js Web App)
- `BASE_URL=https://seudominio.com.br` (com https), `NODE_ENV=production`, **não defina PORT**.
- `DATABASE_PATH` com caminho **absoluto fora da pasta do app** (ex.: `/home/SEU_USUARIO/dados-hotelcasulo/hotelcasulo.db`); fotos ficam em `uploads` ao lado do banco.
- Primeiro acesso sem terminal: `FIRST_ADMIN_NAME`, `FIRST_ADMIN_EMAIL`, `FIRST_ADMIN_PASSWORD` → entre no painel → **apague as três variáveis**.
- Mercado Pago: com HTTPS o site já informa a `notification_url` (`/api/webhooks/mercadopago`) em cada cobrança; nada a configurar no painel do MP.

## Privacidade e segurança
CPF, e-mail e telefone são pedidos para o registro de hóspedes e para o Pix; o link de acompanhamento exige um código secreto; senhas com scrypt; sessão HttpOnly + CSRF; CSP;
SQL parametrizado; limite de requisições por IP. O site não envia e-mails (não há SMTP): a confirmação aparece na tela e o hóspede consulta por código + e-mail.
