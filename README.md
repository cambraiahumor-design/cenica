# Somos Cênica: site + matrículas

O site estático continua como sempre foi (HTML na raiz). A Fase 1 de matrículas acrescenta:

| Caminho | O que é |
|---|---|
| `/matricula/` | Turmas abertas → ficha → pagamento → confirmação (ou lista de espera) |
| `/admin/` | Painel da escola: cursos, turmas, cupons, matrículas, CSV, lista de espera, ajustes |
| `/api/*` | Cloudflare Pages Functions (`functions/api/[[rota]].js` + `functions/_lib/`) |
| `/api/webhooks/asaas` | Endereço que o Asaas chama quando um pagamento muda |
| `/politica-de-privacidade` | Política de privacidade (LGPD) |
| `migrations/` | Estrutura do banco D1 |
| `seeds/cursos.sql` | Os 4 cursos iniciais |
| `seeds/turmas-exemplo.sql` | Turmas **de teste**. Não rode em produção |
| `tests/` | Testes de unidade, integração e um servidor local com Asaas/Brevo simulados |

Pilha: Cloudflare Pages (site + Functions), D1 (SQLite), Asaas (Pix, cartão, boleto), Brevo (e-mail), Turnstile (anti-robô).

> **Segredos nunca entram no código nem no git.** Chaves do Asaas e do Brevo, senha do admin e o segredo de sessão ficam só nas variáveis de ambiente do Cloudflare (e, no seu computador, no arquivo `.dev.vars`, que está no `.gitignore`).

---

## 1. Como funciona, em poucas linhas

- **Vaga guardada por 30 minutos** (ajustável no admin). A reserva é feita num único comando SQL que só grava se ainda houver vaga, então duas pessoas nunca ficam com a última vaga.
- **Vaga vencida volta sozinha** para o contador: a ocupação conta só matrículas confirmadas e reservas dentro do prazo. A cada acesso à API, as reservas vencidas são encerradas e as cobranças abertas delas são canceladas no Asaas.
- **Pagamento confirmado pelo webhook** do Asaas. O código confere o token, ignora eventos repetidos (tabela `webhook_eventos`) e consulta o Asaas de novo antes de confirmar. O e-mail de boas-vindas sai uma única vez.
- **Pagou depois do prazo?** Se ainda houver vaga, a matrícula é confirmada. Se a turma lotou, ela aparece no admin como **“Pago sem vaga”** para a escola resolver (veja a seção 9).
- **Boleto** só aparece para turmas que começam daqui a 7 dias ou mais. Ele vence no próximo dia útil e segura a vaga até 3 dias úteis depois do vencimento (prazo de compensação).
- **Pix** com 5% de desconto e **cartão** em até 3x sem juros. Esses valores ficam em *Admin → Ajustes*.
- **LGPD:** aceite obrigatório da política (com data e versão gravadas), novidades só com opt-in, CPF mascarado no painel e nunca escrito em log. O CPF completo só aparece no CSV exportado.

---

## 2. Rodar no seu computador

Precisa de Node 20+.

```powershell
node --test tests/unidade.test.mjs
```

```powershell
node tests/integracao.mjs
```

O primeiro comando roda os testes de unidade. O segundo sobe o site com um Asaas e um Brevo simulados e testa o fluxo inteiro: corrida pela última vaga, webhook repetido, reserva vencida, pagamento atrasado e outros casos. São 24 casos e leva cerca de 2 minutos, porque espera de verdade uma reserva de 1 minuto vencer.

Para navegar e clicar à vontade:

```powershell
node tests/servidor-local.mjs --novo
```

- Site em http://127.0.0.1:8788/matricula/ e admin em http://127.0.0.1:8788/admin/. A senha local de teste está no próprio `tests/servidor-local.mjs`.
- Asaas simulado em http://127.0.0.1:8799/_painel. O botão “Simular pagamento aprovado” dispara o webhook.
- `--novo` apaga o banco local e recomeça com os cursos e as turmas de exemplo.

Para rodar com o **sandbox de verdade** do Asaas no seu computador, copie `.dev.vars.example` para `.dev.vars`, preencha e use `npx wrangler pages dev .` (o banco local sai do `wrangler.toml`; rode antes `npx wrangler d1 migrations apply somoscenica-matriculas --local`). Para o webhook chegar até a sua máquina, você precisaria de um túnel, então é mais simples testar o sandbox numa prévia do Cloudflare (seção 5).

---

## 3. Banco de dados (D1)

Uma vez só, com o `wrangler` logado na conta Cloudflare da escola (`npx wrangler login`):

```powershell
npx wrangler d1 create somoscenica-matriculas
```

Copie o `database_id` que aparecer para o `wrangler.toml`, no lugar de `00000000-0000-0000-0000-000000000000`. Esse id não é segredo e pode ir para o git. Depois:

```powershell
npx wrangler d1 migrations apply somoscenica-matriculas --remote
```

```powershell
npx wrangler d1 execute somoscenica-matriculas --remote --file seeds/cursos.sql
```

Crie as turmas reais pelo `/admin`. Use `seeds/turmas-exemplo.sql` só num banco de teste.

Mudanças futuras na estrutura: crie `migrations/0002_....sql` e rode o `migrations apply` de novo.

---

## 4. Variáveis de ambiente

No painel: **Cloudflare → Workers & Pages → somoscenica → Settings → Variables and Secrets**. Cadastre **todas como “Secret”**, uma vez para **Preview** e outra para **Production**: os valores do sandbox vão em Preview e os de produção em Production.

| Nome | Obrigatória | O que é |
|---|---|---|
| `ASAAS_API_URL` | sim | Sandbox: `https://api-sandbox.asaas.com/v3` · Produção: `https://api.asaas.com/v3` |
| `ASAAS_API_KEY` | sim | Chave da API do Asaas (sandbox começa com `$aact_hmlg_`, produção com `$aact_prod_`) |
| `ASAAS_WEBHOOK_TOKEN` | sim | Token que você inventa (32 a 255 caracteres, sem espaços) e cadastra igual no webhook do Asaas |
| `BREVO_API_KEY` | sim | Chave da API do Brevo (`xkeysib-...`) |
| `BREVO_SENDER_EMAIL` | sim | Remetente **verificado** no Brevo (ex.: um endereço `@somoscenica.com.br`) |
| `BREVO_SENDER_NAME` | não | Padrão: `Somos Cênica` |
| `BREVO_TEMPLATE_MATRICULA` | não | Id de um template transacional do Brevo. Vazio = usa o texto padrão do código |
| `ADMIN_PASSWORD` | sim | Senha do `/admin` (mínimo 12 caracteres) |
| `SESSION_SECRET` | sim | Texto aleatório com 32+ caracteres, para assinar a sessão do admin |
| `TURNSTILE_SITE_KEY` | recomendada | Chave pública do widget Turnstile |
| `TURNSTILE_SECRET` | recomendada | Chave secreta do Turnstile. Sem ela, a verificação anti-robô fica desligada |

Para gerar `SESSION_SECRET` e `ASAAS_WEBHOOK_TOKEN`:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

A conexão com o banco (`DB`) vem do `wrangler.toml`. Se o painel mostrar a seção **Bindings**, confira se ali aparece **D1 → `DB` → somoscenica-matriculas** (ou crie esse binding manualmente).

Depois de mudar uma variável, é preciso **refazer o deploy** (Deployments → ⋯ → Retry deployment) para ela valer.

---

## 5. Publicar no Cloudflare Pages

1. **Workers & Pages → Create → Pages → Connect to Git** e escolha o repositório `cambraiahumor-design/cenica`.
2. Production branch: `main`. Framework: *None*. **Build command: vazio. Output directory: `/`**.
3. Cadastre as variáveis (seção 4) e faça o deploy.
4. Cada branch ganha uma prévia, por exemplo `https://matricula.somoscenica.pages.dev`. É nela que se testa o sandbox.

Observações:

- Com o diretório de saída na raiz, **todo arquivo do repositório fica público** (como já acontece hoje na Vercel). Nenhum deles tem segredo, e precisa continuar assim.
- O `_headers` impede que o `/admin` seja indexado ou aberto dentro de outro site. O `robots.txt` esconde admin, API e as páginas de pagamento.

### Mudar o domínio da Vercel para o Cloudflare (depois do teste no sandbox)

1. No Cloudflare: **Add a site → somoscenica.com.br** (plano Free). Ele importa os registros DNS atuais. Confira os de e-mail (MX, SPF, DKIM do Brevo) antes de continuar.
2. No **Registro.br**, troque os servidores DNS pelos dois que o Cloudflare indicar. Pode levar algumas horas.
3. No projeto Pages: **Custom domains → somoscenica.com.br** e `www`.
4. Depois que o site abrir pelo Cloudflare, remova o domínio da Vercel e desative o deploy da Netlify, para ninguém publicar em dois lugares.
5. Atualize a URL do webhook no Asaas para o domínio definitivo (seção 7).

---

## 6. Asaas: sandbox

1. Crie uma conta em https://sandbox.asaas.com.
2. **Integrações → Chaves de API**: gere a chave e cadastre em `ASAAS_API_KEY` (Preview).
3. **Integrações → Webhooks → Adicionar**:
   - URL: `https://<sua-previa>.pages.dev/api/webhooks/asaas`
   - Token de autenticação: o mesmo valor de `ASAAS_WEBHOOK_TOKEN`
   - Versão da API: v3 · Envio: **sequencial** · Fila: ativa
   - Eventos: **PAYMENT_CONFIRMED, PAYMENT_RECEIVED, PAYMENT_REFUNDED, PAYMENT_DELETED** (pode marcar mais, os outros são ignorados)
4. Faça uma matrícula na prévia e pague pelo sandbox:
   - **Pix:** no painel do sandbox, abra a cobrança e use “Confirmar pagamento” (ou simule o recebimento).
   - **Cartão:** na fatura, use um dos cartões de teste listados na documentação do Asaas (seção “Sandbox”).
5. Se o webhook falhar, o Asaas mostra o erro em **Webhooks → Logs** e pausa a fila depois de várias falhas. Corrija e reative a fila por lá.

### Checklist do teste no sandbox (critério de pronto)

- [ ] Matrícula com **Pix**: a página avança sozinha para “Matrícula confirmada”, o e-mail chega e o admin mostra **Confirmada**.
- [ ] Matrícula com **cartão em 3x**: idem, com “Pago em 3x no cartão”.
- [ ] Reserva que **vence** sem pagamento (dica: *Ajustes → reserva* = 1 minuto): a vaga volta para o contador e a cobrança some no Asaas.
- [ ] Turma **lotada** mostra a lista de espera, e o nome aparece em *Admin → Lista de espera*.
- [ ] Cupom percentual e cupom fixo aplicados corretamente.
- [ ] CSV abre no Excel com acentos certos.

---

## 7. Trocar o Asaas do sandbox para produção

1. Na conta **real** do Asaas (com cadastro aprovado), gere a chave de produção (`$aact_prod_...`).
2. No Cloudflare, em **Production**:
   - `ASAAS_API_URL` = `https://api.asaas.com/v3`
   - `ASAAS_API_KEY` = a chave de produção
   - `ASAAS_WEBHOOK_TOKEN` = um token **novo** (não reaproveite o do sandbox)
3. Na conta real do Asaas, crie o webhook com a URL `https://somoscenica.com.br/api/webhooks/asaas`, o token novo e os mesmos eventos da seção 6.
4. Refaça o deploy de produção.
5. Faça uma matrícula real de baixo valor (crie uma turma interna de R$ 5) para conferir o fluxo inteiro, e depois estorne pelo Asaas.

O código se recusa a misturar ambientes: chave de sandbox com URL de produção (ou o contrário) dá erro claro em vez de cobrar no lugar errado.

---

## 8. Brevo e Turnstile

**Brevo:** em *Senders, Domains & Dedicated IPs*, verifique o remetente (de preferência autenticando o domínio, com DKIM e SPF) e crie a chave em *SMTP & API → API Keys*. O texto padrão do e-mail está em `functions/_lib/brevo.js`. Para editar o e-mail pelo próprio Brevo, crie um template transacional e coloque o id em `BREVO_TEMPLATE_MATRICULA`. Parâmetros disponíveis: `{{ params.NOME }}`, `NOME_COMPLETO`, `CURSO`, `CARGA_HORARIA`, `CIDADE`, `LOCAL`, `DATA_INICIO`, `AGENDA`, `VALOR`, `INTENCAO`, `WHATSAPP_LINK`.

Se um e-mail falhar, a matrícula continua confirmada. O erro aparece na matrícula no admin, que tem o botão **Reenviar e-mail**.

**Turnstile:** Cloudflare → Turnstile → Add widget, com os domínios `somoscenica.com.br` e `<projeto>.pages.dev`, modo *Managed*. Coloque as duas chaves nas variáveis.

---

## 9. Rotina da escola no admin

- **Turmas:** cadastre cidade, datas, local, preço e vagas. Status *encerrada* tira a turma da página. *Lotada* fecha as inscrições à mão. Turma cheia fecha sozinha e abre a lista de espera.
- **Cancelar uma matrícula** libera a vaga na hora. **Estornos são feitos no painel do Asaas.** Quando o Asaas avisa o estorno, a matrícula passa para *estornada* sozinha.
- **“Pago sem vaga”:** a pessoa pagou depois que a reserva venceu e a turma já tinha lotado. Há dois caminhos. No primeiro, aumente as vagas da turma em *Turmas* e clique em **Confirmar (abri vaga)**: a matrícula é confirmada e o e-mail sai. No segundo, devolva o dinheiro no Asaas e clique em **Já estornei**.
- **Lista de espera:** cada nome tem um botão para chamar no WhatsApp e marcar como contatado.

---

## 10. Antes de publicar

- [ ] Preencher na `politica-de-privacidade.html` o nome empresarial, o CNPJ e o e-mail de contato (procure `PREENCHER`).
- [ ] Confirmar o desconto do Pix, o número de parcelas e o tempo de reserva em *Admin → Ajustes*.
- [ ] Link para `/matricula/` na home e no `inscricao.html` (combinado para depois do go-live).
