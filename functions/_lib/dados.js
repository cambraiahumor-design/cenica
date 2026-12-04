// Acesso ao banco (D1): configuração, ocupação das turmas, reserva atômica e limpeza de reservas vencidas.
import { agora } from "./util.js";

export const CONFIG_PADRAO = {
  desconto_pix_pct: 5,
  max_parcelas: 3,
  reserva_minutos: 30,
  boleto_antecedencia_dias: 7,
  boleto_dias_compensacao: 3,
  whatsapp_escola: "5585997041061",
};

export async function lerConfig(db) {
  const { results } = await db.prepare("SELECT chave, valor FROM config").all();
  const c = { ...CONFIG_PADRAO };
  for (const r of results) {
    c[r.chave] = r.chave === "whatsapp_escola" ? r.valor : Number(r.valor);
  }
  return c;
}

// Uma vaga está ocupada se a matrícula está confirmada, ou pendente com a reserva ainda valendo.
// ?1 = agora (segundos). Por isso a vaga expirada volta ao contador no mesmo instante, sem depender de rotina.
export const SQL_OCUPADAS = `(SELECT COUNT(*) FROM matriculas m
  WHERE m.turma_id = t.id AND (m.status = 'confirmada' OR (m.status = 'pendente' AND m.expira_em > ?1)))`;

const SQL_USOS_CUPOM = `(SELECT COUNT(*) FROM matriculas m2
  WHERE m2.cupom_id = c.id AND (m2.status = 'confirmada' OR (m2.status = 'pendente' AND m2.expira_em > ?1)))`;

export async function listarTurmasPublicas(db, hoje) {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.curso_id, t.cidade, t.local, t.data_inicio, t.data_fim, t.agenda, t.preco_centavos, t.vagas, t.status,
              c.nome AS curso_nome, c.carga_horaria, c.descricao AS curso_descricao, c.ordem,
              ${SQL_OCUPADAS} AS ocupadas
         FROM turmas t JOIN cursos c ON c.id = t.curso_id
        WHERE t.status IN ('aberta','lotada') AND c.ativo = 1 AND t.data_inicio >= ?2
        ORDER BY c.ordem, t.data_inicio, t.cidade`
    )
    .bind(agora(), hoje)
    .all();
  return results.map(turmaPublica);
}

export async function buscarTurma(db, id) {
  const t = await db
    .prepare(
      `SELECT t.*, c.nome AS curso_nome, c.carga_horaria, c.descricao AS curso_descricao, c.ativo AS curso_ativo,
              ${SQL_OCUPADAS} AS ocupadas
         FROM turmas t JOIN cursos c ON c.id = t.curso_id WHERE t.id = ?2`
    )
    .bind(agora(), id)
    .first();
  return t || null;
}

export function turmaPublica(t) {
  const restantes = Math.max(0, t.vagas - t.ocupadas);
  return {
    id: t.id,
    curso_id: t.curso_id,
    curso: t.curso_nome,
    carga_horaria: t.carga_horaria,
    descricao: t.curso_descricao,
    cidade: t.cidade,
    local: t.local,
    data_inicio: t.data_inicio,
    data_fim: t.data_fim,
    agenda: t.agenda,
    preco_centavos: t.preco_centavos,
    vagas: t.vagas,
    restantes,
    lotada: t.status === "lotada" || restantes === 0,
    aceita_inscricao: t.status === "aberta" && restantes > 0,
  };
}

/**
 * Reserva atômica. Um único INSERT ... SELECT só grava se:
 *  - a turma está aberta e ainda tem vaga (contando reservas válidas e confirmadas);
 *  - o cupom (se houver) ainda não atingiu o limite de usos.
 * O D1 executa um comando por vez, então duas pessoas nunca ficam com a mesma última vaga.
 * Antes, no mesmo lote (transação), marca como expiradas as reservas vencidas desta turma,
 * para liberar o índice "uma inscrição ativa por CPF".
 * Devolve true se reservou.
 */
export async function reservarVaga(db, m) {
  const t0 = agora();
  const expirar = db
    .prepare("UPDATE matriculas SET status = 'expirada', atualizado_em = ?1 WHERE turma_id = ?2 AND status = 'pendente' AND expira_em <= ?1")
    .bind(t0, m.turma_id);
  const inserir = db
    .prepare(
      `INSERT INTO matriculas (id, turma_id, nome, cpf, email, whatsapp, cidade, intencao, cupom_id,
              preco_centavos, desconto_cupom_centavos, valor_centavos, forma_pagamento, status, expira_em,
              consentimento_em, consentimento_versao, marketing_optin, confirmada_em, criado_em, atualizado_em)
       SELECT ?2, t.id, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?1, ?16, ?17, ?18, ?1, ?1
         FROM turmas t
        WHERE t.id = ?19 AND t.status = 'aberta'
          AND ${SQL_OCUPADAS} < t.vagas
          AND (?9 IS NULL OR EXISTS (SELECT 1 FROM cupons c WHERE c.id = ?9 AND c.ativo = 1
                AND (c.max_usos IS NULL OR ${SQL_USOS_CUPOM} < c.max_usos)))`
    )
    .bind(
      t0, m.id, m.nome, m.cpf, m.email, m.whatsapp, m.cidade, m.intencao, m.cupom_id ?? null,
      m.preco_centavos, m.desconto_cupom_centavos, m.valor_centavos, m.forma_pagamento ?? null,
      m.status, m.expira_em, m.consentimento_versao, m.marketing_optin ? 1 : 0,
      m.status === "confirmada" ? t0 : null, m.turma_id
    );
  const [, res] = await db.batch([expirar, inserir]);
  return res.meta.changes === 1;
}

export async function usosCupom(db, cupomId) {
  const r = await db.prepare(`SELECT ${SQL_USOS_CUPOM} AS usos FROM cupons c WHERE c.id = ?2`).bind(agora(), cupomId).first();
  return r ? r.usos : 0;
}

/**
 * Marca como expiradas todas as reservas vencidas e devolve as cobranças ativas delas,
 * para que sejam canceladas no Asaas. Barato: usa índice (status, expira_em).
 */
export async function limparExpiradas(db) {
  const t0 = agora();
  const { results } = await db
    .prepare("UPDATE matriculas SET status = 'expirada', atualizado_em = ?1 WHERE status = 'pendente' AND expira_em <= ?1 RETURNING id")
    .bind(t0)
    .all();
  if (!results.length) return [];
  const ids = results.map((r) => r.id);
  const marcadores = ids.map((_, i) => `?${i + 2}`).join(",");
  const { results: pags } = await db
    .prepare(
      `UPDATE pagamentos SET ativo = 0, atualizado_em = ?1
        WHERE ativo = 1 AND status = 'PENDING' AND matricula_id IN (${marcadores})
        RETURNING asaas_id, asaas_parcelamento_id`
    )
    .bind(t0, ...ids)
    .all();
  return pags;
}
