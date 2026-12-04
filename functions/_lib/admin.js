// Rotas do painel /admin. Todas exigem sessão, menos o login.
import { ErroHttp, json, agora, lerJson, texto, textoLongo, inteiro, dataValida, soDigitos } from "./util.js";
import { criarCookieSessao, cookieSaida, sessaoValida, mesmaOrigem, verificarSenha } from "./auth.js";
import { lerConfig, SQL_OCUPADAS } from "./dados.js";
import { mascararCpf, formatarCpf } from "./cpf.js";
import { enviarBoasVindas } from "./brevo.js";
import { cancelarCobranca } from "./asaas.js";

export async function rotasAdmin(ctx, partes) {
  const { request, env } = ctx;
  const metodo = request.method;
  const [a, b, c] = partes;

  if (!mesmaOrigem(request)) throw new ErroHttp(403, "Pedido de origem não permitida.");

  if (a === "login" && metodo === "POST") {
    const body = await lerJson(request);
    const ok = await verificarSenha(env, env.DB, request, body.senha);
    if (!ok) throw new ErroHttp(401, "Senha incorreta.");
    return json({ ok: true }, 200, { "set-cookie": await criarCookieSessao(env, request) });
  }
  if (a === "logout" && metodo === "POST") return json({ ok: true }, 200, { "set-cookie": cookieSaida(request) });

  if (!(await sessaoValida(env, request))) throw new ErroHttp(401, "Entre com a senha para continuar.");

  if (a === "sessao") return json({ ok: true });
  if (a === "resumo" && metodo === "GET") return resumo(env.DB);
  if (a === "config") return metodo === "GET" ? json({ ok: true, config: await lerConfig(env.DB) }) : salvarConfig(env.DB, request);

  if (a === "cursos") {
    if (!b && metodo === "GET") return listar(env.DB, "SELECT * FROM cursos ORDER BY ordem, id");
    if (!b && metodo === "POST") return salvarCurso(env.DB, request, null);
    if (b && metodo === "PUT") return salvarCurso(env.DB, request, Number(b));
  }
  if (a === "turmas") {
    if (!b && metodo === "GET") return listarTurmas(env.DB);
    if (!b && metodo === "POST") return salvarTurma(env.DB, request, null);
    if (b && metodo === "PUT") return salvarTurma(env.DB, request, Number(b));
  }
  if (a === "cupons") {
    if (!b && metodo === "GET") return listarCupons(env.DB);
    if (!b && metodo === "POST") return salvarCupom(env.DB, request, null);
    if (b && metodo === "PUT") return salvarCupom(env.DB, request, Number(b));
  }
  if (a === "matriculas") {
    if (!b && metodo === "GET") return listarMatriculas(env.DB, new URL(request.url));
    if (b && c === "cancelar" && metodo === "POST") return cancelarMatricula(ctx, b);
    if (b && c === "reenviar-email" && metodo === "POST") return reenviarEmail(ctx, b);
    if (b && c === "resolver" && metodo === "POST") return resolverSemVaga(ctx, b);
  }
  if (a === "exportar" && metodo === "GET") return exportarCsv(env.DB, new URL(request.url));
  if (a === "lista-espera") {
    if (!b && metodo === "GET") return listarEspera(env.DB, new URL(request.url));
    if (b && c === "contatado" && metodo === "POST") return marcarContatado(env.DB, Number(b));
  }
  throw new ErroHttp(404, "Endereço não encontrado.");
}

async function listar(db, sql, ...binds) {
  const { results } = await db.prepare(sql).bind(...binds).all();
  return json({ ok: true, itens: results });
}

// ---------- Resumo ----------
async function resumo(db) {
  const t0 = agora();
  const { results: turmas } = await db
    .prepare(
      `SELECT t.id, t.cidade, t.data_inicio, t.vagas, t.status, t.preco_centavos, c.nome AS curso,
              (SELECT COUNT(*) FROM matriculas m WHERE m.turma_id = t.id AND m.status = 'confirmada') AS confirmadas,
              (SELECT COUNT(*) FROM matriculas m WHERE m.turma_id = t.id AND m.status = 'pendente' AND m.expira_em > ?1) AS reservadas,
              (SELECT COUNT(*) FROM lista_espera l WHERE l.turma_id = t.id AND l.contatado_em IS NULL) AS espera,
              (SELECT COALESCE(SUM(m.valor_pago_centavos), 0) FROM matriculas m WHERE m.turma_id = t.id AND m.status = 'confirmada') AS faturamento_centavos
         FROM turmas t JOIN cursos c ON c.id = t.curso_id
        WHERE t.status != 'encerrada'
        ORDER BY t.data_inicio`
    )
    .bind(t0)
    .all();
  const { results: cursos } = await db
    .prepare(
      `SELECT c.id, c.nome, COUNT(m.id) AS confirmadas, COALESCE(SUM(m.valor_pago_centavos), 0) AS faturamento_centavos
         FROM cursos c
         LEFT JOIN turmas t ON t.curso_id = c.id
         LEFT JOIN matriculas m ON m.turma_id = t.id AND m.status = 'confirmada'
        GROUP BY c.id ORDER BY c.ordem, c.id`
    )
    .all();
  const alertas = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM matriculas WHERE sem_vaga = 1) AS sem_vaga,
              (SELECT COUNT(*) FROM matriculas WHERE status = 'confirmada' AND email_enviado_em IS NULL AND email_erro IS NOT NULL) AS email_erro`
    )
    .first();
  return json({ ok: true, turmas, cursos, alertas });
}

// ---------- Configuração ----------
async function salvarConfig(db, request) {
  const body = await lerJson(request);
  const valores = {
    desconto_pix_pct: inteiro(body.desconto_pix_pct, { min: 0, max: 50, campo: "Desconto do Pix" }),
    max_parcelas: inteiro(body.max_parcelas, { min: 1, max: 12, campo: "Máximo de parcelas" }),
    reserva_minutos: inteiro(body.reserva_minutos, { min: 1, max: 1440, campo: "Minutos de reserva" }),
    boleto_antecedencia_dias: inteiro(body.boleto_antecedencia_dias, { min: 0, max: 90, campo: "Antecedência do boleto" }),
    boleto_dias_compensacao: inteiro(body.boleto_dias_compensacao, { min: 1, max: 10, campo: "Dias de compensação" }),
    whatsapp_escola: soDigitos(String(body.whatsapp_escola || "")),
  };
  if (valores.whatsapp_escola.length < 12) throw new ErroHttp(400, "WhatsApp da escola: use DDI + DDD + número, ex.: 5585997041061.");
  await db.batch(
    Object.entries(valores).map(([k, v]) =>
      db.prepare("INSERT INTO config (chave, valor) VALUES (?1, ?2) ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor").bind(k, String(v))
    )
  );
  return json({ ok: true, config: await lerConfig(db) });
}

// ---------- Cursos ----------
async function salvarCurso(db, request, id) {
  const body = await lerJson(request);
  const nome = texto(body.nome, 120, { obrigatorio: true, campo: "o nome do curso" });
  const carga = inteiro(body.carga_horaria, { min: 1, max: 1000, campo: "Carga horária" });
  const descricao = textoLongo(body.descricao, 600, "Descrição");
  const ordem = inteiro(body.ordem ?? 0, { min: 0, max: 999, campo: "Ordem" });
  const ativo = body.ativo === false ? 0 : 1;
  if (id) {
    const r = await db
      .prepare("UPDATE cursos SET nome = ?1, carga_horaria = ?2, descricao = ?3, ordem = ?4, ativo = ?5 WHERE id = ?6")
      .bind(nome, carga, descricao, ordem, ativo, id)
      .run();
    if (!r.meta.changes) throw new ErroHttp(404, "Curso não encontrado.");
    return json({ ok: true, id });
  }
  const r = await db
    .prepare("INSERT INTO cursos (nome, carga_horaria, descricao, ordem, ativo, criado_em) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(nome, carga, descricao, ordem, ativo, agora())
    .run();
  return json({ ok: true, id: r.meta.last_row_id }, 201);
}

// ---------- Turmas ----------
async function listarTurmas(db) {
  return listar(
    db,
    `SELECT t.*, c.nome AS curso_nome, ${SQL_OCUPADAS} AS ocupadas,
            (SELECT COUNT(*) FROM matriculas m WHERE m.turma_id = t.id AND m.status = 'confirmada') AS confirmadas
       FROM turmas t JOIN cursos c ON c.id = t.curso_id
      ORDER BY (t.status = 'encerrada'), t.data_inicio DESC`,
    agora()
  );
}

function centavos(v, campo) {
  const n = typeof v === "number" ? v : Number(String(v).replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(n) || n < 0 || n > 1000000) throw new ErroHttp(400, `${campo} inválido.`);
  return Math.round(n * 100);
}

async function salvarTurma(db, request, id) {
  const body = await lerJson(request);
  const curso = inteiro(body.curso_id, { min: 1, campo: "Curso" });
  if (!(await db.prepare("SELECT 1 FROM cursos WHERE id = ?1").bind(curso).first())) throw new ErroHttp(400, "Curso não encontrado.");
  const cidade = texto(body.cidade, 80, { obrigatorio: true, campo: "a cidade" });
  const local = texto(body.local, 200, { campo: "Local" });
  if (!dataValida(body.data_inicio)) throw new ErroHttp(400, "Informe a data de início.");
  const dataFim = body.data_fim ? body.data_fim : null;
  if (dataFim && (!dataValida(dataFim) || dataFim < body.data_inicio)) throw new ErroHttp(400, "A data de fim precisa ser igual ou depois do início.");
  const agenda = texto(body.agenda, 200, { campo: "Agenda" });
  const preco = centavos(body.preco_reais, "Preço");
  const vagas = inteiro(body.vagas ?? 15, { min: 1, max: 500, campo: "Vagas" });
  const status = ["aberta", "lotada", "encerrada"].includes(body.status) ? body.status : "aberta";
  if (id) {
    const r = await db
      .prepare(
        `UPDATE turmas SET curso_id = ?1, cidade = ?2, local = ?3, data_inicio = ?4, data_fim = ?5, agenda = ?6,
                preco_centavos = ?7, vagas = ?8, status = ?9 WHERE id = ?10`
      )
      .bind(curso, cidade, local, body.data_inicio, dataFim, agenda, preco, vagas, status, id)
      .run();
    if (!r.meta.changes) throw new ErroHttp(404, "Turma não encontrada.");
    return json({ ok: true, id });
  }
  const r = await db
    .prepare(
      `INSERT INTO turmas (curso_id, cidade, local, data_inicio, data_fim, agenda, preco_centavos, vagas, status, criado_em)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
    )
    .bind(curso, cidade, local, body.data_inicio, dataFim, agenda, preco, vagas, status, agora())
    .run();
  return json({ ok: true, id: r.meta.last_row_id }, 201);
}

// ---------- Cupons ----------
async function listarCupons(db) {
  return listar(
    db,
    `SELECT cu.*, c.nome AS curso_nome,
            (SELECT COUNT(*) FROM matriculas m WHERE m.cupom_id = cu.id AND m.status = 'confirmada') AS usos_confirmados,
            (SELECT COUNT(*) FROM matriculas m WHERE m.cupom_id = cu.id AND m.status = 'pendente' AND m.expira_em > ?1) AS usos_reservados
       FROM cupons cu LEFT JOIN cursos c ON c.id = cu.curso_id
      ORDER BY cu.ativo DESC, cu.id DESC`,
    agora()
  );
}

async function salvarCupom(db, request, id) {
  const body = await lerJson(request);
  const codigo = texto(body.codigo, 40, { obrigatorio: true, campo: "o código" }).toUpperCase().replace(/\s/g, "");
  if (!/^[A-Z0-9_-]{3,40}$/.test(codigo)) throw new ErroHttp(400, "Código: use de 3 a 40 letras, números, - ou _.");
  const tipo = body.tipo === "fixo" ? "fixo" : "percentual";
  const valor = tipo === "fixo" ? centavos(body.valor, "Valor do desconto") : inteiro(body.valor, { min: 1, max: 100, campo: "Percentual" });
  if (valor <= 0) throw new ErroHttp(400, "O desconto precisa ser maior que zero.");
  const maxUsos = body.max_usos === "" || body.max_usos == null ? null : inteiro(body.max_usos, { min: 1, max: 100000, campo: "Limite de usos" });
  const de = body.valido_de || null;
  const ate = body.valido_ate || null;
  if ((de && !dataValida(de)) || (ate && !dataValida(ate)) || (de && ate && ate < de)) throw new ErroHttp(400, "Confira as datas de validade.");
  const cursoId = body.curso_id ? inteiro(body.curso_id, { min: 1, campo: "Curso" }) : null;
  const turmaId = body.turma_id ? inteiro(body.turma_id, { min: 1, campo: "Turma" }) : null;
  const ativo = body.ativo === false ? 0 : 1;
  try {
    if (id) {
      const r = await db
        .prepare(
          `UPDATE cupons SET codigo = ?1, tipo = ?2, valor = ?3, max_usos = ?4, valido_de = ?5, valido_ate = ?6,
                  curso_id = ?7, turma_id = ?8, ativo = ?9 WHERE id = ?10`
        )
        .bind(codigo, tipo, valor, maxUsos, de, ate, cursoId, turmaId, ativo, id)
        .run();
      if (!r.meta.changes) throw new ErroHttp(404, "Cupom não encontrado.");
      return json({ ok: true, id });
    }
    const r = await db
      .prepare(
        `INSERT INTO cupons (codigo, tipo, valor, max_usos, valido_de, valido_ate, curso_id, turma_id, ativo, criado_em)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
      )
      .bind(codigo, tipo, valor, maxUsos, de, ate, cursoId, turmaId, ativo, agora())
      .run();
    return json({ ok: true, id: r.meta.last_row_id }, 201);
  } catch (e) {
    if (String(e.message).includes("UNIQUE")) throw new ErroHttp(409, "Já existe um cupom com esse código.");
    throw e;
  }
}

// ---------- Matrículas ----------
const STATUS = ["pendente", "confirmada", "cancelada", "expirada"];

function filtrosMatriculas(url) {
  const cond = [];
  const binds = [];
  const turma = url.searchParams.get("turma_id");
  const status = url.searchParams.get("status");
  if (turma) {
    binds.push(Number(turma));
    cond.push(`m.turma_id = ?${binds.length + 1}`);
  }
  if (status === "sem_vaga") cond.push("m.sem_vaga = 1");
  else if (STATUS.includes(status)) {
    binds.push(status);
    cond.push(`m.status = ?${binds.length + 1}`);
  }
  return { where: cond.length ? "WHERE " + cond.join(" AND ") : "", binds };
}

const SQL_MATRICULAS = (where) => `
  SELECT m.id, m.turma_id, m.nome, m.cpf, m.email, m.whatsapp, m.cidade, m.intencao, m.status, m.sem_vaga,
         CASE WHEN m.status = 'pendente' AND m.expira_em <= ?1 THEN 'expirada' ELSE m.status END AS status_atual,
         m.preco_centavos, m.desconto_cupom_centavos, m.valor_centavos, m.valor_pago_centavos, m.forma_pagamento, m.parcelas,
         m.expira_em, m.pago_em, m.confirmada_em, m.email_enviado_em, m.email_erro, m.marketing_optin, m.criado_em,
         cu.codigo AS cupom, c.nome AS curso, t.cidade AS cidade_turma, t.data_inicio
    FROM matriculas m
    JOIN turmas t ON t.id = m.turma_id JOIN cursos c ON c.id = t.curso_id
    LEFT JOIN cupons cu ON cu.id = m.cupom_id
    ${where}
   ORDER BY m.criado_em DESC
   LIMIT 2000`;

async function listarMatriculas(db, url) {
  const { where, binds } = filtrosMatriculas(url);
  const { results } = await db.prepare(SQL_MATRICULAS(where)).bind(agora(), ...binds).all();
  for (const r of results) r.cpf = mascararCpf(r.cpf); // a lista mostra o CPF mascarado; o CSV traz completo
  return json({ ok: true, itens: results });
}

async function cancelarMatricula({ env, waitUntil }, id) {
  const db = env.DB;
  const t0 = agora();
  const r = await db
    .prepare("UPDATE matriculas SET status = 'cancelada', atualizado_em = ?1 WHERE id = ?2 AND status IN ('pendente','confirmada')")
    .bind(t0, id)
    .run();
  if (!r.meta.changes) throw new ErroHttp(409, "Essa matrícula não pode ser cancelada (já está cancelada ou expirada).");
  const { results } = await db
    .prepare("UPDATE pagamentos SET ativo = 0, atualizado_em = ?1 WHERE matricula_id = ?2 AND ativo = 1 AND status = 'PENDING' RETURNING asaas_id, asaas_parcelamento_id")
    .bind(t0, id)
    .all();
  waitUntil(Promise.all(results.map((p) => cancelarCobranca(env, p))));
  return json({ ok: true, aviso: "Se já houve pagamento, faça o estorno no painel do Asaas." });
}

async function reenviarEmail({ env }, id) {
  const db = env.DB;
  const m = await db.prepare("SELECT status FROM matriculas WHERE id = ?1").bind(id).first();
  if (!m) throw new ErroHttp(404, "Matrícula não encontrada.");
  if (m.status !== "confirmada") throw new ErroHttp(409, "Só enviamos boas-vindas para matrículas confirmadas.");
  const config = await lerConfig(db);
  const ok = await enviarBoasVindas(env, db, id, config.whatsapp_escola);
  if (!ok) throw new ErroHttp(502, "O Brevo não aceitou o envio. Veja o erro na matrícula e confira as variáveis do Brevo.");
  return json({ ok: true });
}

// "Pago sem vaga": a pessoa pagou depois que a reserva venceu e a turma já estava cheia.
//   confirmar -> a escola abriu mais uma vaga: confirma (sem passar do limite) e manda o e-mail;
//   estornado -> a escola devolveu o dinheiro no Asaas: encerra a matrícula.
async function resolverSemVaga({ env, request, waitUntil }, id) {
  const db = env.DB;
  const { acao } = await lerJson(request);
  const t0 = agora();
  if (acao === "estornado") {
    const r = await db
      .prepare("UPDATE matriculas SET sem_vaga = 0, status = 'cancelada', atualizado_em = ?1 WHERE id = ?2 AND sem_vaga = 1")
      .bind(t0, id)
      .run();
    if (!r.meta.changes) throw new ErroHttp(409, "Essa matrícula não está marcada como paga sem vaga.");
    return json({ ok: true });
  }
  if (acao !== "confirmar") throw new ErroHttp(400, "Escolha confirmar ou estornado.");
  let r;
  try {
    r = await db
      .prepare(
        `UPDATE matriculas
            SET status = 'confirmada', sem_vaga = 0, confirmada_em = ?1, atualizado_em = ?1
          WHERE id = ?2 AND sem_vaga = 1
            AND (SELECT COUNT(*) FROM matriculas o
                  WHERE o.turma_id = matriculas.turma_id AND o.id != matriculas.id
                    AND (o.status = 'confirmada' OR (o.status = 'pendente' AND o.expira_em > ?1)))
                < (SELECT vagas FROM turmas WHERE id = matriculas.turma_id)`
      )
      .bind(t0, id)
      .run();
  } catch (e) {
    if (!String(e.message).includes("UNIQUE")) throw e;
    throw new ErroHttp(409, "Essa pessoa já tem outra inscrição ativa nessa turma.");
  }
  if (!r.meta.changes) {
    const m = await db.prepare("SELECT sem_vaga FROM matriculas WHERE id = ?1").bind(id).first();
    if (!m) throw new ErroHttp(404, "Matrícula não encontrada.");
    if (!m.sem_vaga) throw new ErroHttp(409, "Essa matrícula não está marcada como paga sem vaga.");
    throw new ErroHttp(409, "A turma continua cheia. Aumente o número de vagas da turma e tente de novo.");
  }
  const config = await lerConfig(db);
  waitUntil(enviarBoasVindas(env, db, id, config.whatsapp_escola));
  return json({ ok: true });
}

// ---------- CSV ----------
function celula(v) {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // evita fórmulas maliciosas no Excel
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function dataHora(seg) {
  if (!seg) return "";
  return new Date((seg - 3 * 3600) * 1000).toISOString().replace("T", " ").slice(0, 16);
}

function brl(centavos) {
  return centavos == null ? "" : (centavos / 100).toFixed(2).replace(".", ",");
}

async function exportarCsv(db, url) {
  const { where, binds } = filtrosMatriculas(url);
  const { results } = await db.prepare(SQL_MATRICULAS(where)).bind(agora(), ...binds).all();
  const cab = ["Curso", "Cidade da turma", "Início", "Nome", "CPF", "E-mail", "WhatsApp", "Cidade", "O que quer ensaiar",
    "Status", "Pago sem vaga", "Forma", "Parcelas", "Preço", "Cupom", "Desconto cupom", "Valor", "Valor pago",
    "Inscrição em", "Confirmada em", "E-mail enviado", "Aceita novidades"];
  const linhas = results.map((r) => [
    r.curso, r.cidade_turma, r.data_inicio, r.nome, formatarCpf(r.cpf), r.email, r.whatsapp, r.cidade, r.intencao,
    r.status_atual, r.sem_vaga ? "sim" : "", r.forma_pagamento, r.parcelas, brl(r.preco_centavos), r.cupom,
    brl(r.desconto_cupom_centavos), brl(r.valor_centavos), brl(r.valor_pago_centavos),
    dataHora(r.criado_em), dataHora(r.confirmada_em), dataHora(r.email_enviado_em), r.marketing_optin ? "sim" : "não",
  ]);
  const csv = "﻿" + [cab, ...linhas].map((l) => l.map(celula).join(";")).join("\r\n");
  const nome = `matriculas-${new Date().toISOString().slice(0, 10)}.csv`;
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${nome}"`,
      "cache-control": "no-store",
    },
  });
}

// ---------- Lista de espera ----------
async function listarEspera(db, url) {
  const turma = url.searchParams.get("turma_id");
  const sql = `SELECT l.*, c.nome AS curso, t.cidade AS cidade_turma, t.data_inicio
                 FROM lista_espera l JOIN turmas t ON t.id = l.turma_id JOIN cursos c ON c.id = t.curso_id
                ${turma ? "WHERE l.turma_id = ?1" : ""} ORDER BY l.contatado_em IS NOT NULL, l.criado_em`;
  return turma ? listar(db, sql, Number(turma)) : listar(db, sql);
}

async function marcarContatado(db, id) {
  await db.prepare("UPDATE lista_espera SET contatado_em = ?1 WHERE id = ?2").bind(agora(), id).run();
  return json({ ok: true });
}
