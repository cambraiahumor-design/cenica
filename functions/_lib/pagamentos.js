// Confirmação de pagamento: usada pelo webhook do Asaas e pela conferência ativa da página de pagamento.
// Idempotente: pode rodar várias vezes para o mesmo pagamento sem duplicar nada.
import { agora } from "./util.js";
import { cancelarCobranca } from "./asaas.js";
import { enviarBoasVindas } from "./brevo.js";
import { lerConfig } from "./dados.js";

export const STATUS_PAGO = new Set(["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"]);
export const STATUS_ESTORNADO = new Set(["REFUNDED"]);

const FORMAS = { PIX: "PIX", CREDIT_CARD: "CREDIT_CARD", BOLETO: "BOLETO" };

/**
 * @param payment objeto de pagamento do Asaas (consultado na API, não o do corpo do webhook)
 * @param evento nome do evento (opcional)
 * @returns texto curto com o que aconteceu (guardado em webhook_eventos.resultado)
 */
export async function processarPagamento(env, db, payment, { evento = "", waitUntil = (p) => p } = {}) {
  if (!payment?.id) return "ignorado: sem id";
  const t0 = agora();

  let pag = await db.prepare("SELECT * FROM pagamentos WHERE asaas_id = ?1").bind(payment.id).first();
  if (!pag && payment.installment) {
    pag = await db
      .prepare("SELECT * FROM pagamentos WHERE asaas_parcelamento_id = ?1 ORDER BY id LIMIT 1")
      .bind(payment.installment)
      .first();
  }
  const matriculaId = pag?.matricula_id || payment.externalReference;
  if (!matriculaId) return "ignorado: cobrança sem matrícula";
  const m = await db.prepare("SELECT id, status, turma_id FROM matriculas WHERE id = ?1").bind(matriculaId).first();
  if (!m) return "ignorado: matrícula não encontrada";

  // Atualiza o status da cobrança (só a linha dessa cobrança, se existir).
  await db.prepare("UPDATE pagamentos SET status = ?1, atualizado_em = ?2 WHERE asaas_id = ?3").bind(payment.status || "?", t0, payment.id).run();

  // Dinheiro recebido tem prioridade: uma cobrança paga nunca é tratada como "removida".
  if ((evento === "PAYMENT_DELETED" || payment.deleted) && !STATUS_PAGO.has(payment.status)) {
    await db.prepare("UPDATE pagamentos SET ativo = 0, atualizado_em = ?1 WHERE asaas_id = ?2").bind(t0, payment.id).run();
    return "cobrança removida";
  }

  if (STATUS_ESTORNADO.has(payment.status) || evento === "PAYMENT_REFUNDED") {
    const r = await db
      .prepare("UPDATE matriculas SET status = 'cancelada', atualizado_em = ?1 WHERE id = ?2 AND status = 'confirmada'")
      .bind(t0, m.id)
      .run();
    return r.meta.changes ? "estornado: matrícula cancelada" : "estornado";
  }

  if (!STATUS_PAGO.has(payment.status)) return `status ${payment.status}`;

  const valorPago = pag?.valor_centavos ?? Math.round(Number(payment.value || 0) * 100);
  const forma = FORMAS[payment.billingType] || pag?.forma || payment.billingType || null;
  const parcelas = pag?.parcelas ?? 1;

  // Confirma de forma atômica:
  //  - reserva ainda valendo  -> confirma;
  //  - reserva vencida        -> só confirma se ainda houver vaga (sem nunca passar do limite).
  let confirmou = false;
  try {
    const r = await db
      .prepare(
        `UPDATE matriculas
            SET status = 'confirmada', confirmada_em = ?1, pago_em = COALESCE(pago_em, ?1), sem_vaga = 0,
                valor_pago_centavos = ?2, forma_pagamento = ?3, parcelas = ?4, atualizado_em = ?1
          WHERE id = ?5
            AND (
              (status = 'pendente' AND expira_em > ?1)
              OR (status IN ('pendente','expirada') AND
                  (SELECT COUNT(*) FROM matriculas o
                    WHERE o.turma_id = matriculas.turma_id AND o.id != matriculas.id
                      AND (o.status = 'confirmada' OR (o.status = 'pendente' AND o.expira_em > ?1)))
                  < (SELECT vagas FROM turmas WHERE id = matriculas.turma_id))
            )`
      )
      .bind(t0, valorPago, forma, parcelas, m.id)
      .run();
    confirmou = r.meta.changes === 1;
  } catch (e) {
    // A mesma pessoa já tem outra inscrição ativa nessa turma: não dá para confirmar esta.
    if (!String(e.message).includes("UNIQUE")) throw e;
  }

  if (confirmou) {
    // Cancela outras cobranças abertas dessa matrícula (ex.: gerou Pix e acabou pagando no cartão).
    const { results: outras } = await db
      .prepare(
        `UPDATE pagamentos SET ativo = 0, atualizado_em = ?1
          WHERE matricula_id = ?2 AND ativo = 1 AND status = 'PENDING' AND asaas_id != ?3
            AND (asaas_parcelamento_id IS NULL OR asaas_parcelamento_id != ?4)
          RETURNING asaas_id, asaas_parcelamento_id`
      )
      .bind(t0, m.id, payment.id, payment.installment || "")
      .all();
    const config = await lerConfig(db);
    waitUntil(
      Promise.all([
        enviarBoasVindas(env, db, m.id, config.whatsapp_escola),
        ...outras.map((p) => cancelarCobranca(env, p)),
      ])
    );
    return "matrícula confirmada";
  }

  const atual = await db.prepare("SELECT status FROM matriculas WHERE id = ?1").bind(m.id).first();
  if (atual.status === "confirmada") return "já estava confirmada";

  // Pagou, mas a vaga não existe mais (reserva vencida e turma cheia, ou matrícula cancelada).
  await db
    .prepare(
      `UPDATE matriculas SET sem_vaga = 1, pago_em = COALESCE(pago_em, ?1), valor_pago_centavos = ?2,
              forma_pagamento = ?3, parcelas = ?4, atualizado_em = ?1 WHERE id = ?5`
    )
    .bind(t0, valorPago, forma, parcelas, m.id)
    .run();
  console.error(`pagamento sem vaga: matricula ${m.id}`);
  return "pago sem vaga";
}
