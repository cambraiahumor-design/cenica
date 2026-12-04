// Webhook do Asaas.
// 1. Confere o token (cabeçalho asaas-access-token) em tempo constante.
// 2. Idempotência: cada evento (id) é processado uma vez; repetições respondem 200 sem efeito.
// 3. Não confia no corpo: consulta a cobrança na API do Asaas antes de mudar qualquer coisa.
// Responde sempre 200 quando o evento foi tratado (o Asaas só considera 200 como entregue).
import { ErroHttp, json, agora, iguaisSeguro, lerJson } from "./util.js";
import { buscarCobranca } from "./asaas.js";
import { processarPagamento } from "./pagamentos.js";

export async function webhookAsaas({ env, request, waitUntil }) {
  if (request.method !== "POST") throw new ErroHttp(405, "Método não permitido.");
  if (!env.ASAAS_WEBHOOK_TOKEN || env.ASAAS_WEBHOOK_TOKEN.length < 32) {
    throw new ErroHttp(503, "Webhook não configurado.");
  }
  const token = request.headers.get("asaas-access-token") || "";
  if (!(await iguaisSeguro(token, env.ASAAS_WEBHOOK_TOKEN))) throw new ErroHttp(401, "Não autorizado.");

  const db = env.DB;
  const corpo = await lerJson(request, 64 * 1024);
  const eventoId = typeof corpo.id === "string" ? corpo.id.slice(0, 100) : null;
  const evento = typeof corpo.event === "string" ? corpo.event.slice(0, 80) : "";
  const paymentId = typeof corpo.payment?.id === "string" ? corpo.payment.id : null;
  if (!eventoId || !evento) throw new ErroHttp(400, "Evento sem id.");

  const ja = await db.prepare("SELECT processado_em FROM webhook_eventos WHERE id = ?1").bind(eventoId).first();
  if (ja?.processado_em) return json({ ok: true, duplicado: true });
  if (!ja) {
    await db
      .prepare("INSERT OR IGNORE INTO webhook_eventos (id, evento, asaas_payment_id, recebido_em) VALUES (?1, ?2, ?3, ?4)")
      .bind(eventoId, evento, paymentId, agora())
      .run();
  }

  let resultado = "ignorado: evento sem cobrança";
  if (evento.startsWith("PAYMENT_") && paymentId) {
    let pagamento;
    try {
      pagamento = await buscarCobranca(env, paymentId);
    } catch (e) {
      if (evento === "PAYMENT_DELETED") pagamento = { ...corpo.payment, deleted: true };
      else throw new ErroHttp(503, "Não foi possível conferir a cobrança agora."); // o Asaas tenta de novo
    }
    resultado = await processarPagamento(env, db, pagamento, { evento, waitUntil });
  }

  await db.prepare("UPDATE webhook_eventos SET processado_em = ?1, resultado = ?2 WHERE id = ?3").bind(agora(), resultado, eventoId).run();
  return json({ ok: true, resultado });
}
