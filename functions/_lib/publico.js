// Rotas públicas: catálogo, cupom, ficha (reserva), pagamento, situação da matrícula e lista de espera.
import {
  ErroHttp, json, agora, idAleatorio, hojeLocal, somarDiasUteis, fimDoDiaLocal, diasEntre,
  lerJson, texto, textoLongo, emailValido, normalizarWhatsapp, inteiro,
} from "./util.js";
import { cpfValido, limparCpf } from "./cpf.js";
import { descontoCupom, valorPix, maxParcelasPara, motivoCupomInvalido, VALOR_MINIMO_COBRANCA } from "./precos.js";
import { lerConfig, listarTurmasPublicas, buscarTurma, turmaPublica, reservarVaga, usosCupom } from "./dados.js";
import { verificarTurnstile } from "./auth.js";
import { obterOuCriarCliente, criarCobranca, qrCodePix, buscarCobranca, cancelarCobranca } from "./asaas.js";
import { enviarBoasVindas, linkWhatsapp, mensagemWhatsapp } from "./brevo.js";
import { processarPagamento } from "./pagamentos.js";

export const VERSAO_CONSENTIMENTO = "2026-12-v1";

export async function rotasPublicas(ctx, partes) {
  const { request } = ctx;
  const metodo = request.method;
  const [a, b, c] = partes;

  if (a === "config" && !b && metodo === "GET") return configPublica(ctx);
  if (a === "turmas" && !b && metodo === "GET") return catalogo(ctx);
  if (a === "turmas" && b && !c && metodo === "GET") return turma(ctx, b);
  if (a === "cupons" && b === "validar" && metodo === "POST") return validarCupom(ctx);
  if (a === "matriculas" && !b && metodo === "POST") return criarMatricula(ctx);
  if (a === "matriculas" && b && !c && metodo === "GET") return situacao(ctx, b);
  if (a === "matriculas" && b && c === "pagamento" && metodo === "POST") return escolherPagamento(ctx, b);
  if (a === "lista-espera" && !b && metodo === "POST") return listaEspera(ctx);
  throw new ErroHttp(404, "Endereço não encontrado.");
}

async function configPublica({ env }) {
  const c = await lerConfig(env.DB);
  return json({
    ok: true,
    turnstile_site_key: env.TURNSTILE_SITE_KEY || null,
    whatsapp_escola: c.whatsapp_escola,
    desconto_pix_pct: c.desconto_pix_pct,
    max_parcelas: c.max_parcelas,
    reserva_minutos: c.reserva_minutos,
    versao_consentimento: VERSAO_CONSENTIMENTO,
  });
}

async function catalogo({ env }) {
  const turmas = await listarTurmasPublicas(env.DB, hojeLocal());
  return json({ ok: true, turmas }, 200, { "cache-control": "no-store" });
}

async function turma({ env }, id) {
  const t = await buscarTurma(env.DB, Number(id));
  if (!t || !t.curso_ativo || t.status === "encerrada") throw new ErroHttp(404, "Não encontramos essa turma.");
  return json({ ok: true, turma: turmaPublica(t) });
}

async function carregarCupom(db, codigo, turma, hoje) {
  const cod = texto(codigo, 40, { campo: "cupom" });
  if (!cod) return null;
  const cupom = await db.prepare("SELECT * FROM cupons WHERE codigo = ?1").bind(cod).first();
  const motivo = motivoCupomInvalido(cupom, turma, hoje);
  if (motivo) throw new ErroHttp(400, motivo, { campo: "cupom" });
  if (cupom.max_usos != null && (await usosCupom(db, cupom.id)) >= cupom.max_usos) {
    throw new ErroHttp(409, "Os usos desse cupom já acabaram.", { campo: "cupom" });
  }
  return cupom;
}

async function validarCupom({ env, request }) {
  const body = await lerJson(request);
  const t = await buscarTurma(env.DB, inteiro(body.turma_id, { min: 1, campo: "turma" }));
  if (!t) throw new ErroHttp(404, "Não encontramos essa turma.");
  const cupom = await carregarCupom(env.DB, body.codigo, t, hojeLocal());
  if (!cupom) throw new ErroHttp(400, "Digite o código do cupom.", { campo: "cupom" });
  const config = await lerConfig(env.DB);
  const desconto = descontoCupom(t.preco_centavos, cupom);
  const valor = t.preco_centavos - desconto;
  return json({
    ok: true,
    codigo: cupom.codigo,
    desconto_centavos: desconto,
    valor_centavos: valor,
    valor_pix_centavos: valorPix(valor, config.desconto_pix_pct),
  });
}

async function criarMatricula({ env, request, waitUntil }) {
  const db = env.DB;
  const body = await lerJson(request);

  if (!(await verificarTurnstile(env, request, body.turnstile))) {
    throw new ErroHttp(400, "Não conseguimos confirmar que é você mesmo. Recarregue a página e tente de novo.", { campo: "turnstile" });
  }
  if (body.consentimento !== true) {
    throw new ErroHttp(400, "Para seguir, precisamos do seu aceite sobre o uso dos seus dados.", { campo: "consentimento" });
  }

  const nome = texto(body.nome, 120, { obrigatorio: true, campo: "seu nome" });
  if (nome.split(" ").length < 2) throw new ErroHttp(400, "Escreva seu nome completo.", { campo: "nome" });
  const cpf = limparCpf(body.cpf);
  if (!cpfValido(cpf)) throw new ErroHttp(400, "Esse CPF não parece válido. Confira os números.", { campo: "cpf" });
  const email = texto(body.email, 160, { obrigatorio: true, campo: "seu e-mail" }).toLowerCase();
  if (!emailValido(email)) throw new ErroHttp(400, "Confira o e-mail: parece faltar alguma parte.", { campo: "email" });
  const whatsapp = normalizarWhatsapp(body.whatsapp);
  if (!whatsapp) throw new ErroHttp(400, "Digite o WhatsApp com DDD, por exemplo (85) 9 0000-0000.", { campo: "whatsapp" });
  const cidade = texto(body.cidade, 80, { obrigatorio: true, campo: "sua cidade" });
  const intencao = textoLongo(body.intencao, 1000, "Sua resposta");

  const turmaId = inteiro(body.turma_id, { min: 1, campo: "turma" });
  const t = await buscarTurma(db, turmaId);
  if (!t || !t.curso_ativo || t.status === "encerrada") throw new ErroHttp(404, "Essa turma não está mais recebendo inscrições.");
  const pub = turmaPublica(t);
  if (!pub.aceita_inscricao) throw new ErroHttp(409, "As vagas dessa turma acabaram de ser preenchidas.", { lotada: true });

  const hoje = hojeLocal();
  const cupom = await carregarCupom(db, body.cupom, t, hoje);
  const config = await lerConfig(db);

  const desconto = descontoCupom(t.preco_centavos, cupom);
  const valor = t.preco_centavos - desconto;
  if (valor > 0 && valor < VALOR_MINIMO_COBRANCA) {
    throw new ErroHttp(400, "Com esse cupom o valor fica abaixo do mínimo que conseguimos cobrar. Fale com a gente no WhatsApp.", { campo: "cupom" });
  }
  const gratuita = valor === 0;
  const t0 = agora();
  const m = {
    id: idAleatorio(),
    turma_id: turmaId,
    nome, cpf, email, whatsapp, cidade, intencao,
    cupom_id: cupom?.id ?? null,
    preco_centavos: t.preco_centavos,
    desconto_cupom_centavos: desconto,
    valor_centavos: valor,
    forma_pagamento: gratuita ? "GRATUITA" : null,
    status: gratuita ? "confirmada" : "pendente",
    expira_em: t0 + Math.round(config.reserva_minutos * 60),
    consentimento_versao: VERSAO_CONSENTIMENTO,
    marketing_optin: body.marketing === true,
  };

  let reservou;
  try {
    reservou = await reservarVaga(db, m);
  } catch (e) {
    if (!String(e.message).includes("UNIQUE")) throw e;
    // Já existe inscrição ativa com esse CPF nesta turma. Se o e-mail bate, retoma a mesma.
    const ativa = await db
      .prepare("SELECT id, email, status FROM matriculas WHERE turma_id = ?1 AND cpf = ?2 AND status IN ('pendente','confirmada')")
      .bind(turmaId, cpf)
      .first();
    if (ativa && ativa.email === email) return json({ ok: true, id: ativa.id, retomada: true });
    throw new ErroHttp(409, "Já existe uma inscrição com esse CPF nesta turma. Se foi você, fale com a gente no WhatsApp.");
  }

  if (!reservou) {
    if (cupom?.max_usos != null && (await usosCupom(db, cupom.id)) >= cupom.max_usos) {
      throw new ErroHttp(409, "Os usos desse cupom acabaram agora há pouco.", { campo: "cupom" });
    }
    throw new ErroHttp(409, "As vagas dessa turma acabaram de ser preenchidas.", { lotada: true });
  }

  if (gratuita) waitUntil(enviarBoasVindas(env, db, m.id, config.whatsapp_escola));
  return json({ ok: true, id: m.id, expira_em: m.expira_em }, 201);
}

function validarIdMatricula(id) {
  if (!/^[A-Za-z0-9_-]{22}$/.test(id)) throw new ErroHttp(404, "Não encontramos essa inscrição.");
  return id;
}

async function carregarMatricula(db, id) {
  const m = await db
    .prepare(
      `SELECT m.*, t.cidade AS cidade_turma, t.local, t.data_inicio, t.data_fim, t.agenda, t.curso_id,
              c.nome AS curso_nome, c.carga_horaria
         FROM matriculas m JOIN turmas t ON t.id = m.turma_id JOIN cursos c ON c.id = t.curso_id
        WHERE m.id = ?1`
    )
    .bind(validarIdMatricula(id))
    .first();
  if (!m) throw new ErroHttp(404, "Não encontramos essa inscrição.");
  return m;
}

function opcoesPagamento(m, config, hoje) {
  const diasAteInicio = diasEntre(hoje, m.data_inicio);
  const boleto = diasAteInicio >= config.boleto_antecedencia_dias;
  return {
    pix_centavos: valorPix(m.valor_centavos, config.desconto_pix_pct),
    desconto_pix_pct: config.desconto_pix_pct,
    cartao_max_parcelas: maxParcelasPara(m.valor_centavos, config.max_parcelas),
    boleto,
    boleto_dias_compensacao: config.boleto_dias_compensacao,
    boleto_antecedencia_dias: config.boleto_antecedencia_dias,
  };
}

function pagamentoPublico(p) {
  if (!p) return null;
  return {
    forma: p.forma,
    parcelas: p.parcelas,
    valor_centavos: p.valor_centavos,
    vencimento: p.vencimento,
    invoice_url: p.invoice_url,
    boleto_url: p.boleto_url,
    pix_payload: p.pix_payload,
    pix_imagem: p.pix_imagem,
  };
}

async function situacao({ env, waitUntil }, id) {
  const db = env.DB;
  let m = await carregarMatricula(db, id);
  const t0 = agora();
  let pag = await db.prepare("SELECT * FROM pagamentos WHERE matricula_id = ?1 AND ativo = 1 ORDER BY id DESC LIMIT 1").bind(m.id).first();

  // Conferência ativa: se a pessoa está esperando e o webhook ainda não chegou, pergunta ao Asaas (no máximo a cada 20 s).
  if (m.status === "pendente" && pag && pag.status === "PENDING" && t0 - pag.atualizado_em >= 20 && env.ASAAS_API_KEY) {
    await db.prepare("UPDATE pagamentos SET atualizado_em = ?1 WHERE id = ?2").bind(t0, pag.id).run();
    try {
      const fresco = await buscarCobranca(env, pag.asaas_id);
      if (fresco?.status && fresco.status !== "PENDING") {
        await processarPagamento(env, db, fresco, { waitUntil });
        m = await carregarMatricula(db, id);
        pag = await db.prepare("SELECT * FROM pagamentos WHERE matricula_id = ?1 AND ativo = 1 ORDER BY id DESC LIMIT 1").bind(m.id).first();
      }
    } catch {
      /* segue com o que temos; o webhook resolve */
    }
  }

  const config = await lerConfig(db);
  const status = m.status === "pendente" && m.expira_em <= t0 ? "expirada" : m.status;
  const resposta = {
    ok: true,
    id: m.id,
    status,
    sem_vaga: !!m.sem_vaga,
    primeiro_nome: m.nome.split(" ")[0],
    email_mascarado: m.email.replace(/^(.).*(@.*)$/, "$1•••$2"),
    agora: t0,
    expira_em: m.expira_em,
    turma: {
      id: m.turma_id,
      curso: m.curso_nome,
      carga_horaria: m.carga_horaria,
      cidade: m.cidade_turma,
      local: m.local,
      data_inicio: m.data_inicio,
      data_fim: m.data_fim,
      agenda: m.agenda,
    },
    valores: {
      preco_centavos: m.preco_centavos,
      desconto_cupom_centavos: m.desconto_cupom_centavos,
      valor_centavos: m.valor_centavos,
      valor_pago_centavos: m.valor_pago_centavos,
    },
    forma_pagamento: m.forma_pagamento,
    parcelas: m.parcelas,
    opcoes: status === "pendente" ? opcoesPagamento(m, config, hojeLocal()) : null,
    pagamento: status === "pendente" ? pagamentoPublico(pag) : null,
  };
  if (status === "confirmada") {
    resposta.whatsapp_link = linkWhatsapp(config.whatsapp_escola, mensagemWhatsapp(m));
  }
  return json(resposta);
}

async function escolherPagamento({ env, request, waitUntil }, id) {
  const db = env.DB;
  const body = await lerJson(request);
  const m = await carregarMatricula(db, id);
  const t0 = agora();
  if (m.status !== "pendente" || m.expira_em <= t0) {
    throw new ErroHttp(409, m.status === "confirmada" ? "Sua matrícula já está confirmada." : "O tempo de reserva terminou.", { status: m.status });
  }
  const config = await lerConfig(db);
  const hoje = hojeLocal();
  const op = opcoesPagamento(m, config, hoje);

  const forma = body.forma;
  if (!["PIX", "CREDIT_CARD", "BOLETO"].includes(forma)) throw new ErroHttp(400, "Escolha uma forma de pagamento.");
  if (forma === "BOLETO" && !op.boleto) {
    throw new ErroHttp(400, `O boleto só fica disponível para turmas que começam daqui a ${config.boleto_antecedencia_dias} dias ou mais.`);
  }
  const parcelas = forma === "CREDIT_CARD" ? inteiro(body.parcelas ?? 1, { min: 1, max: op.cartao_max_parcelas, campo: "Número de parcelas" }) : 1;
  const valor = forma === "PIX" ? op.pix_centavos : m.valor_centavos;

  // Se já existe uma cobrança igual em aberto, devolve a mesma (evita cobrança dupla em clique duplo).
  const existente = await db
    .prepare("SELECT * FROM pagamentos WHERE matricula_id = ?1 AND ativo = 1 AND status = 'PENDING' AND forma = ?2 AND parcelas = ?3 AND valor_centavos = ?4")
    .bind(m.id, forma, parcelas, valor)
    .first();
  if (existente) return json({ ok: true, pagamento: pagamentoPublico(existente), expira_em: m.expira_em });

  let cliente = m.asaas_customer_id;
  if (!cliente) {
    cliente = await obterOuCriarCliente(env, { nome: m.nome, cpf: m.cpf, email: m.email, whatsapp: m.whatsapp, matriculaId: m.id });
    await db.prepare("UPDATE matriculas SET asaas_customer_id = ?1, atualizado_em = ?2 WHERE id = ?3").bind(cliente, t0, m.id).run();
  }

  const vencimento = forma === "BOLETO" ? somarDiasUteis(hoje, 1) : hoje;
  const [aa, mm, dd] = m.data_inicio.split("-");
  const cobranca = await criarCobranca(env, {
    cliente,
    forma,
    valorCentavos: valor,
    parcelas,
    vencimento,
    descricao: `Matrícula Somos Cênica: ${m.curso_nome} (${m.carga_horaria}h), ${m.cidade_turma}, início ${dd}/${mm}/${aa}`,
    matriculaId: m.id,
  });

  let pixPayload = null;
  let pixImagem = null;
  if (forma === "PIX") {
    const qr = await qrCodePix(env, cobranca.id);
    pixPayload = qr.payload;
    pixImagem = qr.encodedImage;
  }

  const t1 = agora();
  const novoExpira = forma === "BOLETO" ? fimDoDiaLocal(somarDiasUteis(vencimento, config.boleto_dias_compensacao)) : null;
  const [anteriores, , atual] = await db.batch([
    db.prepare("UPDATE pagamentos SET ativo = 0, atualizado_em = ?1 WHERE matricula_id = ?2 AND ativo = 1 RETURNING asaas_id, asaas_parcelamento_id, status").bind(t1, m.id),
    db
      .prepare(
        `INSERT INTO pagamentos (matricula_id, asaas_id, asaas_parcelamento_id, forma, parcelas, valor_centavos, status,
                vencimento, invoice_url, boleto_url, pix_payload, pix_imagem, criado_em, atualizado_em)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'PENDING', ?7, ?8, ?9, ?10, ?11, ?12, ?12)`
      )
      .bind(m.id, cobranca.id, cobranca.installment || null, forma, parcelas, valor, vencimento,
        cobranca.invoiceUrl || null, cobranca.bankSlipUrl || null, pixPayload, pixImagem, t1),
    db
      .prepare(
        `UPDATE matriculas SET forma_pagamento = ?1, parcelas = ?2,
                expira_em = CASE WHEN ?3 IS NOT NULL AND ?3 > expira_em THEN ?3 ELSE expira_em END, atualizado_em = ?4
          WHERE id = ?5 AND status = 'pendente' RETURNING expira_em`
      )
      .bind(forma, parcelas, novoExpira, t1, m.id),
  ]);

  const paraCancelar = anteriores.results.filter((p) => p.status === "PENDING");
  if (!atual.results.length) {
    // A reserva venceu enquanto a cobrança era criada: cancela tudo.
    waitUntil(Promise.all([...paraCancelar, { asaas_id: cobranca.id, asaas_parcelamento_id: cobranca.installment }].map((p) => cancelarCobranca(env, p))));
    throw new ErroHttp(409, "O tempo de reserva terminou.", { status: "expirada" });
  }
  waitUntil(Promise.all(paraCancelar.map((p) => cancelarCobranca(env, p))));

  const novo = await db.prepare("SELECT * FROM pagamentos WHERE asaas_id = ?1").bind(cobranca.id).first();
  return json({ ok: true, pagamento: pagamentoPublico(novo), expira_em: atual.results[0].expira_em });
}

async function listaEspera({ env, request }) {
  const db = env.DB;
  const body = await lerJson(request);
  if (!(await verificarTurnstile(env, request, body.turnstile))) {
    throw new ErroHttp(400, "Não conseguimos confirmar que é você mesmo. Recarregue a página e tente de novo.", { campo: "turnstile" });
  }
  if (body.consentimento !== true) throw new ErroHttp(400, "Para seguir, precisamos do seu aceite sobre o uso dos seus dados.", { campo: "consentimento" });
  const turmaId = inteiro(body.turma_id, { min: 1, campo: "turma" });
  const t = await buscarTurma(db, turmaId);
  if (!t) throw new ErroHttp(404, "Não encontramos essa turma.");
  const nome = texto(body.nome, 120, { obrigatorio: true, campo: "seu nome" });
  const email = texto(body.email, 160, { obrigatorio: true, campo: "seu e-mail" }).toLowerCase();
  if (!emailValido(email)) throw new ErroHttp(400, "Confira o e-mail: parece faltar alguma parte.", { campo: "email" });
  const whatsapp = normalizarWhatsapp(body.whatsapp);
  if (!whatsapp) throw new ErroHttp(400, "Digite o WhatsApp com DDD, por exemplo (85) 9 0000-0000.", { campo: "whatsapp" });
  const t0 = agora();
  await db
    .prepare(
      `INSERT INTO lista_espera (turma_id, nome, email, whatsapp, consentimento_em, criado_em) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
       ON CONFLICT (turma_id, email) DO UPDATE SET nome = excluded.nome, whatsapp = excluded.whatsapp`
    )
    .bind(turmaId, nome, email, whatsapp, t0)
    .run();
  return json({ ok: true }, 201);
}
