// Teste de ponta a ponta, local, sem chaves reais:
//   banco D1 local novo + `wrangler pages dev` + Asaas e Brevo simulados.
// Rode com:  node tests/integracao.mjs
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { criarMock } from "./mock-servicos.mjs";

const RAIZ = path.resolve(import.meta.dirname, "..");
const PERSIST = path.join(RAIZ, ".wrangler", "teste");
const PORTA_MOCK = 8799;
const PORTA = 8788;
const BASE = `http://127.0.0.1:${PORTA}`;
const CHAVE = "chave-teste";
const TOKEN = "token-de-teste-do-webhook-com-mais-de-32-caracteres";
const SENHA = "senha-de-teste-admin";

const isWin = process.platform === "win32";
function wrangler(args) {
  return execFileSync(isWin ? "npx.cmd" : "npx", ["--yes", "wrangler@4", ...args], {
    cwd: RAIZ, stdio: "pipe", shell: isWin, env: { ...process.env, CI: "1" },
  }).toString();
}


// Encerra servidores de teste que tenham sobrado de uma execução anterior (Windows deixa processos órfãos).
function matarServidoresDeTeste() {
  if (isWin) {
    try {
      execFileSync("powershell.exe", ["-NoProfile", "-Command",
        `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.Name -ne 'powershell.exe' -and $_.CommandLine -match 'pages dev' -and $_.CommandLine -match '--port ${PORTA}' } | ForEach-Object { taskkill /T /F /PID $_.ProcessId 2>$null | Out-Null }`],
        { stdio: "ignore" });
    } catch {}
  }
}

// ---------- CPFs válidos para teste ----------
function gerarCpf(n) {
  const base = String(100000000 + n * 7919).slice(0, 9).split("").map(Number);
  const dv = (arr) => {
    let s = 0;
    arr.forEach((x, i) => (s += x * (arr.length + 1 - i)));
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = dv(base);
  const d2 = dv([...base, d1]);
  return [...base, d1, d2].join("");
}

// ---------- HTTP ----------
let cookieAdmin = "";
async function api(metodo, caminho, corpo, { admin = false, origem = BASE, headers = {} } = {}) {
  const res = await fetch(BASE + caminho, {
    method: metodo,
    headers: {
      ...(corpo ? { "content-type": "application/json" } : {}),
      ...(metodo !== "GET" && origem ? { origin: origem } : {}),
      ...(admin && cookieAdmin ? { cookie: cookieAdmin } : {}),
      ...headers,
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const tipo = res.headers.get("content-type") || "";
  const dados = tipo.includes("json") ? await res.json() : await res.text();
  return { status: res.status, dados, res };
}

const estadoMock = () => fetch(`http://127.0.0.1:${PORTA_MOCK}/_estado`).then((r) => r.json());
const pagarMock = (id, status) =>
  fetch(`http://127.0.0.1:${PORTA_MOCK}/_pagar/${id}`, { method: "POST", body: JSON.stringify(status ? { status } : {}) }).then((r) => r.json());

let eventoSeq = 0;
async function webhook(paymentId, evento = "PAYMENT_RECEIVED", { token = TOKEN, id } = {}) {
  const corpo = { id: id || `evt_${++eventoSeq}`, event: evento, dateCreated: "2026-12-04 10:00:00", payment: { id: paymentId, status: "RECEIVED" } };
  return api("POST", "/api/webhooks/asaas", corpo, { origem: null, headers: { "asaas-access-token": token } });
}

function ficha(turmaId, n, extra = {}) {
  return {
    turma_id: turmaId,
    nome: `Pessoa Teste ${n}`,
    cpf: gerarCpf(n),
    email: `pessoa${n}@exemplo.com`,
    whatsapp: "(85) 9 9999-00" + String(n).padStart(2, "0").slice(-2),
    cidade: "Fortaleza",
    intencao: "Falar em público sem tremer",
    consentimento: true,
    ...extra,
  };
}

const resultados = [];
async function caso(nome, fn) {
  try {
    await fn();
    resultados.push(["ok", nome]);
    console.log("  ✔", nome);
  } catch (e) {
    resultados.push(["falhou", nome]);
    console.log("  ✖", nome, "\n    ", e.message.split("\n").slice(0, 6).join("\n     "));
  }
}

// ---------- Preparação ----------
matarServidoresDeTeste();
fs.rmSync(PERSIST, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
fs.mkdirSync(PERSIST, { recursive: true });
console.log("Preparando banco local...");
wrangler(["d1", "migrations", "apply", "somoscenica-matriculas", "--local", "--persist-to", PERSIST]);
wrangler(["d1", "execute", "somoscenica-matriculas", "--local", "--persist-to", PERSIST, "--file", "seeds/cursos.sql"]);
wrangler(["d1", "execute", "somoscenica-matriculas", "--local", "--persist-to", PERSIST, "--file", "seeds/turmas-exemplo.sql"]);

const { server, estado } = criarMock({ chave: CHAVE });
await new Promise((r) => server.listen(PORTA_MOCK, "127.0.0.1", r));

const bindings = {
  ASAAS_API_URL: `http://127.0.0.1:${PORTA_MOCK}/v3`,
  ASAAS_API_KEY: CHAVE,
  ASAAS_WEBHOOK_TOKEN: TOKEN,
  BREVO_API_URL: `http://127.0.0.1:${PORTA_MOCK}/brevo/v3`,
  BREVO_API_KEY: "brevo-teste",
  BREVO_SENDER_EMAIL: "teste@somoscenica.com.br",
  ADMIN_PASSWORD: SENHA,
  SESSION_SECRET: "segredo-de-sessao-de-teste-com-32-caracteres-ou-mais",
};
console.log("Subindo wrangler pages dev...");
const dev = spawn(isWin ? "npx.cmd" : "npx",
  ["--yes", "wrangler@4", "pages", "dev", ".", "--port", String(PORTA), "--ip", "127.0.0.1", "--persist-to", PERSIST,
    ...Object.entries(bindings).flatMap(([k, v]) => ["--binding", `${k}=${v}`])],
  { cwd: RAIZ, shell: isWin, env: { ...process.env, CI: "1" } });
let logs = "";
dev.stdout.on("data", (d) => (logs += d));
dev.stderr.on("data", (d) => (logs += d));

for (let i = 0; i < 120; i++) {
  try {
    const r = await fetch(BASE + "/api/config");
    if (r.ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 1000));
}

const encerrar = () => {
  server.close();
  if (isWin) matarServidoresDeTeste();
  else dev.kill();
};

try {
  console.log("Casos:");
  let turmas;

  await caso("catálogo lista as turmas abertas com contador", async () => {
    const r = await api("GET", "/api/turmas");
    assert.equal(r.status, 200);
    turmas = r.dados.turmas;
    assert.equal(turmas.length, 4);
    assert.ok(turmas.every((t) => t.restantes === 15 && t.vagas === 15));
  });

  await caso("admin: senha errada é recusada e a certa abre a sessão", async () => {
    let r = await api("POST", "/api/admin/login", { senha: "errada" });
    assert.equal(r.status, 401);
    r = await api("GET", "/api/admin/resumo", null, { admin: true });
    assert.equal(r.status, 401);
    r = await api("POST", "/api/admin/login", { senha: SENHA });
    assert.equal(r.status, 200);
    cookieAdmin = r.res.headers.get("set-cookie").split(";")[0];
    assert.ok(/HttpOnly/i.test(r.res.headers.get("set-cookie")));
    r = await api("GET", "/api/admin/resumo", null, { admin: true });
    assert.equal(r.status, 200);
  });

  await caso("admin: pedido de outra origem é recusado", async () => {
    const r = await api("POST", "/api/admin/cursos", { nome: "X", carga_horaria: 1 }, { admin: true, origem: "https://malicioso.example" });
    assert.equal(r.status, 403);
  });

  let turmaUma;
  await caso("admin cria turma com 1 vaga e cupom com 1 uso", async () => {
    let r = await api("POST", "/api/admin/turmas", {
      curso_id: 1, cidade: "Teresina", local: "Sala 1", data_inicio: "2027-03-01", agenda: "Sábado", preco_reais: "150,00", vagas: 1,
    }, { admin: true });
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    turmaUma = r.dados.id;
    r = await api("POST", "/api/admin/cupons", { codigo: "ensaio10", tipo: "percentual", valor: 10, max_usos: 1 }, { admin: true });
    assert.equal(r.status, 201, JSON.stringify(r.dados));
  });

  await caso("ficha: CPF inválido e falta de consentimento são recusados", async () => {
    let r = await api("POST", "/api/matriculas", ficha(1, 1, { cpf: "111.111.111-11" }));
    assert.equal(r.status, 400);
    assert.equal(r.dados.campo, "cpf");
    r = await api("POST", "/api/matriculas", ficha(1, 1, { consentimento: false }));
    assert.equal(r.status, 400);
    assert.equal(r.dados.campo, "consentimento");
  });

  let corrida;
  await caso("corrida pela última vaga: 20 pedidos ao mesmo tempo, só 1 consegue", async () => {
    const pedidos = await Promise.all(Array.from({ length: 20 }, (_, i) => api("POST", "/api/matriculas", ficha(turmaUma, 100 + i))));
    const ok = pedidos.filter((p) => p.status === 201);
    const lotada = pedidos.filter((p) => p.status === 409 && p.dados.lotada);
    assert.equal(ok.length, 1, "reservas: " + pedidos.map((p) => p.status).join(","));
    assert.equal(lotada.length, 19);
    corrida = ok[0].dados.id;
    const t = (await api("GET", "/api/turmas")).dados.turmas.find((x) => x.id === turmaUma);
    assert.equal(t.restantes, 0);
    assert.equal(t.lotada, true);
  });

  await caso("turma lotada aceita lista de espera", async () => {
    const r = await api("POST", "/api/lista-espera", { turma_id: turmaUma, nome: "Quem Espera", email: "espera@exemplo.com", whatsapp: "85999990000", consentimento: true });
    assert.equal(r.status, 201);
    const l = await api("GET", `/api/admin/lista-espera?turma_id=${turmaUma}`, null, { admin: true });
    assert.equal(l.dados.itens.length, 1);
  });

  let mPix, pagPix;
  await caso("Pix: cupom + desconto à vista, QR code gerado", async () => {
    let r = await api("POST", "/api/cupons/validar", { turma_id: 1, codigo: "ENSAIO10" });
    assert.equal(r.status, 200);
    assert.equal(r.dados.valor_centavos, 13500);
    r = await api("POST", "/api/matriculas", ficha(1, 1, { cupom: "ensaio10", intencao: "=HYPERLINK(\"x\")" }));
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    mPix = r.dados.id;
    r = await api("POST", `/api/matriculas/${mPix}/pagamento`, { forma: "PIX" });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.pagamento.valor_centavos, 12825); // 150 - 10% = 135; -5% Pix = 128,25
    assert.ok(r.dados.pagamento.pix_payload);
    const est = await estadoMock();
    pagPix = est.pagamentos.find((p) => p.externalReference === mPix && !p.deleted);
    assert.equal(pagPix.value, 128.25);
    assert.equal(est.clientes[0].notificationDisabled, true);
  });

  await caso("cupom com 1 uso não pode ser usado de novo", async () => {
    const r = await api("POST", "/api/matriculas", ficha(1, 2, { cupom: "ensaio10" }));
    assert.equal(r.status, 409);
    assert.equal(r.dados.campo, "cupom");
  });

  await caso("clique duplo no Pix não gera duas cobranças", async () => {
    await api("POST", `/api/matriculas/${mPix}/pagamento`, { forma: "PIX" });
    const est = await estadoMock();
    assert.equal(est.pagamentos.filter((p) => p.externalReference === mPix).length, 1);
  });

  await caso("webhook com token errado é recusado", async () => {
    const r = await webhook(pagPix.id, "PAYMENT_RECEIVED", { token: "x".repeat(40) });
    assert.equal(r.status, 401);
  });

  await caso("webhook confirma o Pix; repetição não duplica nada", async () => {
    await pagarMock(pagPix.id);
    let r = await webhook(pagPix.id, "PAYMENT_RECEIVED", { id: "evt_pix_1" });
    assert.equal(r.status, 200);
    assert.equal(r.dados.resultado, "matrícula confirmada");
    r = await webhook(pagPix.id, "PAYMENT_RECEIVED", { id: "evt_pix_1" });
    assert.equal(r.dados.duplicado, true);
    r = await webhook(pagPix.id, "PAYMENT_CONFIRMED", { id: "evt_pix_2" });
    assert.equal(r.dados.resultado, "já estava confirmada");
    await new Promise((s) => setTimeout(s, 800));
    const est = await estadoMock();
    assert.equal(est.emails.length, 1, "e-mails enviados: " + est.emails.length);
    assert.equal(est.emails[0].to[0].email, "pessoa1@exemplo.com");
    r = await api("GET", `/api/matriculas/${mPix}`);
    assert.equal(r.dados.status, "confirmada");
    assert.match(r.dados.whatsapp_link, /^https:\/\/wa\.me\/5585997041061\?text=/);
    assert.equal(r.dados.valores.valor_pago_centavos, 12825);
  });

  let mCartao;
  await caso("cartão em 3x: trocar de Pix para cartão cancela o Pix; webhook das parcelas confirma uma vez", async () => {
    let r = await api("POST", "/api/matriculas", ficha(2, 3));
    mCartao = r.dados.id;
    r = await api("POST", `/api/matriculas/${mCartao}/pagamento`, { forma: "PIX" });
    const pixAntigo = (await estadoMock()).pagamentos.find((p) => p.externalReference === mCartao);
    r = await api("POST", `/api/matriculas/${mCartao}/pagamento`, { forma: "CREDIT_CARD", parcelas: 3 });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.pagamento.parcelas, 3);
    assert.equal(r.dados.pagamento.valor_centavos, 27900);
    assert.ok(r.dados.pagamento.invoice_url);
    await new Promise((s) => setTimeout(s, 500));
    let est = await estadoMock();
    assert.equal(est.pagamentos.find((p) => p.id === pixAntigo.id).deleted, true, "o Pix antigo deveria ser cancelado");
    const parcelas = est.pagamentos.filter((p) => p.externalReference === mCartao && p.installment);
    assert.equal(parcelas.length, 3);
    await pagarMock(parcelas[0].id);
    for (const p of parcelas) {
      r = await webhook(p.id, "PAYMENT_CONFIRMED");
      assert.equal(r.status, 200);
    }
    r = await api("GET", `/api/matriculas/${mCartao}`);
    assert.equal(r.dados.status, "confirmada");
    assert.equal(r.dados.parcelas, 3);
    await new Promise((s) => setTimeout(s, 800));
    est = await estadoMock();
    assert.equal(est.emails.filter((e) => e.to[0].email === "pessoa3@exemplo.com").length, 1);
  });

  await caso("cartão acima do máximo de parcelas é recusado", async () => {
    const r1 = await api("POST", "/api/matriculas", ficha(2, 4));
    const r = await api("POST", `/api/matriculas/${r1.dados.id}/pagamento`, { forma: "CREDIT_CARD", parcelas: 7 });
    assert.equal(r.status, 400);
  });

  await caso("boleto: indisponível perto do início, disponível com antecedência e segura a vaga por mais tempo", async () => {
    let r = await api("POST", "/api/matriculas", ficha(4, 5));
    let s = await api("GET", `/api/matriculas/${r.dados.id}`);
    assert.equal(s.dados.opcoes.boleto, false);
    r = await api("POST", `/api/matriculas/${r.dados.id}/pagamento`, { forma: "BOLETO" });
    assert.equal(r.status, 400);
    r = await api("POST", "/api/matriculas", ficha(1, 6));
    const id = r.dados.id;
    const antes = r.dados.expira_em;
    r = await api("POST", `/api/matriculas/${id}/pagamento`, { forma: "BOLETO" });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.ok(r.dados.pagamento.boleto_url);
    assert.ok(r.dados.expira_em > antes + 2 * 86400, "a reserva do boleto deveria durar dias");
  });

  // ---- Expiração real: reserva de 1 minuto ----
  let mA, mB, mC, turmaC;
  await caso("preparação: reserva de 1 minuto e três inscrições com Pix", async () => {
    let r = await api("PUT", "/api/admin/config", { desconto_pix_pct: 5, max_parcelas: 3, reserva_minutos: 1, boleto_antecedencia_dias: 7, boleto_dias_compensacao: 3, whatsapp_escola: "5585997041061" }, { admin: true });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    r = await api("POST", "/api/admin/turmas", { curso_id: 1, cidade: "Fortaleza", data_inicio: "2027-04-01", preco_reais: "150", vagas: 1 }, { admin: true });
    turmaC = r.dados.id;
    mA = (await api("POST", "/api/matriculas", ficha(3, 7))).dados.id;
    mB = (await api("POST", "/api/matriculas", ficha(3, 8))).dados.id;
    mC = (await api("POST", "/api/matriculas", ficha(turmaC, 300))).dados.id;
    for (const id of [mA, mB, mC]) {
      r = await api("POST", `/api/matriculas/${id}/pagamento`, { forma: "PIX" });
      assert.equal(r.status, 200, JSON.stringify(r.dados));
    }
    const t = (await api("GET", "/api/turmas")).dados.turmas.find((x) => x.id === 3);
    assert.equal(t.restantes, 13);
  });

  console.log("    (esperando a reserva de 1 minuto vencer...)");
  await new Promise((s) => setTimeout(s, 62000));

  await caso("reserva vencida devolve a vaga ao contador e cancela a cobrança", async () => {
    const t = (await api("GET", "/api/turmas")).dados.turmas.find((x) => x.id === 3);
    assert.equal(t.restantes, 15, "as vagas deveriam voltar na hora");
    let r = await api("GET", `/api/matriculas/${mA}`);
    assert.equal(r.dados.status, "expirada");
    r = await api("POST", `/api/matriculas/${mA}/pagamento`, { forma: "PIX" });
    assert.equal(r.status, 409);
    await new Promise((s) => setTimeout(s, 1500));
    const est = await estadoMock();
    assert.equal(est.pagamentos.find((p) => p.externalReference === mA).deleted, true, "cobrança deveria ser cancelada no Asaas");
  });

  await caso("Pix pago depois de vencer: confirma se ainda há vaga", async () => {
    const p = (await estadoMock()).pagamentos.find((x) => x.externalReference === mB);
    await pagarMock(p.id);
    const r = await webhook(p.id);
    assert.equal(r.dados.resultado, "matrícula confirmada");
  });

  await caso("Pix pago depois de vencer com a turma cheia: vira 'pago sem vaga', sem overbooking", async () => {
    let r = await api("POST", "/api/matriculas", ficha(turmaC, 301));
    assert.equal(r.status, 201, "a vaga liberada deveria poder ser reservada por outra pessoa");
    const p = (await estadoMock()).pagamentos.find((x) => x.externalReference === mC);
    await pagarMock(p.id);
    r = await webhook(p.id);
    assert.equal(r.dados.resultado, "pago sem vaga");
    const t = (await api("GET", "/api/turmas")).dados.turmas.find((x) => x.id === turmaC);
    assert.equal(t.restantes, 0);
    const lista = await api("GET", "/api/admin/matriculas?status=sem_vaga", null, { admin: true });
    assert.equal(lista.dados.itens.length, 1);
  });

  await caso("admin resolve 'pago sem vaga': só confirma depois de abrir vaga, e manda o e-mail", async () => {
    const emailsAntes = (await estadoMock()).emails.length;
    let r = await api("POST", `/api/admin/matriculas/${mC}/resolver`, { acao: "confirmar" }, { admin: true });
    assert.equal(r.status, 409, "turma cheia: não pode confirmar");
    r = await api("PUT", `/api/admin/turmas/${turmaC}`, { curso_id: 1, cidade: "Fortaleza", data_inicio: "2027-04-01", preco_reais: "150", vagas: 2 }, { admin: true });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    r = await api("POST", `/api/admin/matriculas/${mC}/resolver`, { acao: "confirmar" }, { admin: true });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal((await api("GET", `/api/matriculas/${mC}`)).dados.status, "confirmada");
    r = await api("POST", `/api/admin/matriculas/${mC}/resolver`, { acao: "confirmar" }, { admin: true });
    assert.equal(r.status, 409, "repetir não pode confirmar de novo");
    r = await api("GET", "/api/admin/matriculas?status=sem_vaga", null, { admin: true });
    assert.equal(r.dados.itens.length, 0);
    await new Promise((s) => setTimeout(s, 1500));
    assert.equal((await estadoMock()).emails.length, emailsAntes + 1, "deveria sair um e-mail de boas-vindas");
    await api("PUT", "/api/admin/config", { desconto_pix_pct: 5, max_parcelas: 3, reserva_minutos: 30, boleto_antecedencia_dias: 7, boleto_dias_compensacao: 3, whatsapp_escola: "5585997041061" }, { admin: true });
  });

  await caso("mesmo CPF não reserva duas vezes a mesma turma (retoma se o e-mail bate)", async () => {
    const r1 = await api("POST", "/api/matriculas", ficha(2, 9));
    const r2 = await api("POST", "/api/matriculas", ficha(2, 9));
    assert.equal(r2.dados.id, r1.dados.id);
    assert.equal(r2.dados.retomada, true);
    const r3 = await api("POST", "/api/matriculas", ficha(2, 9, { email: "outra@exemplo.com" }));
    assert.equal(r3.status, 409);
  });

  await caso("admin: resumo, lista com CPF mascarado e CSV completo e seguro", async () => {
    let r = await api("GET", "/api/admin/resumo", null, { admin: true });
    const curso1 = r.dados.cursos.find((c) => c.id === 1);
    assert.equal(curso1.faturamento_centavos, 12825 + 14250, "inclui o 'pago sem vaga' confirmado pelo admin");
    const curso2 = r.dados.cursos.find((c) => c.id === 2);
    assert.equal(curso2.faturamento_centavos, 27900);
    r = await api("GET", "/api/admin/matriculas?turma_id=1&status=confirmada", null, { admin: true });
    assert.equal(r.dados.itens.length, 1);
    assert.match(r.dados.itens[0].cpf, /^\*\*\*\./);
    r = await api("GET", "/api/admin/exportar?turma_id=1", null, { admin: true });
    assert.equal(r.status, 200);
    assert.match(r.dados, /Pessoa Teste 1/);
    assert.ok(r.dados.includes("'=HYPERLINK"), "fórmula deveria vir neutralizada");
    const cpf1 = gerarCpf(1);
    assert.ok(r.dados.includes(`${cpf1.slice(0, 3)}.${cpf1.slice(3, 6)}`), "CSV traz o CPF completo");
  });

  await caso("admin: cancelar matrícula libera a vaga", async () => {
    let t = (await api("GET", "/api/turmas")).dados.turmas.find((x) => x.id === 2);
    const antes = t.restantes;
    const r = await api("POST", `/api/admin/matriculas/${mCartao}/cancelar`, {}, { admin: true });
    assert.equal(r.status, 200);
    t = (await api("GET", "/api/turmas")).dados.turmas.find((x) => x.id === 2);
    assert.equal(t.restantes, antes + 1);
  });

  await caso("nenhum CPF aparece nos logs do servidor", async () => {
    const cpfs = [1, 3, 5, 6, 7, 8, 9, 100, 119, 300, 301].map(gerarCpf);
    for (const c of cpfs) assert.ok(!logs.includes(c), "CPF encontrado no log");
  });
} finally {
  encerrar();
}

const falhas = resultados.filter((r) => r[0] !== "ok");
console.log(`\n${resultados.length - falhas.length} de ${resultados.length} casos passaram.`);
if (falhas.length) {
  console.log("\n--- últimas linhas do log do servidor ---\n" + logs.split("\n").slice(-40).join("\n"));
  process.exit(1);
}
process.exit(0);
