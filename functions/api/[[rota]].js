// Ponto de entrada de todas as rotas /api/* (Cloudflare Pages Functions).
import { ErroHttp, erro } from "../_lib/util.js";
import { rotasPublicas } from "../_lib/publico.js";
import { rotasAdmin } from "../_lib/admin.js";
import { webhookAsaas } from "../_lib/webhook.js";
import { limparExpiradas } from "../_lib/dados.js";
import { cancelarCobranca } from "../_lib/asaas.js";

async function limpeza(env) {
  const cobrancas = await limparExpiradas(env.DB);
  if (cobrancas.length && env.ASAAS_API_KEY) {
    await Promise.all(cobrancas.map((p) => cancelarCobranca(env, p)));
  }
}

export async function onRequest(context) {
  const { request, env } = context;
  const partes = new URL(request.url).pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const ctx = { env, request, waitUntil: (p) => context.waitUntil(Promise.resolve(p).catch(() => {})) };
  try {
    if (!env.DB) throw new ErroHttp(503, "Banco de dados não configurado.");
    // Libera reservas vencidas e cancela as cobranças delas no Asaas, sem atrasar a resposta.
    ctx.waitUntil(limpeza(env));

    if (partes[0] === "webhooks" && partes[1] === "asaas") return await webhookAsaas(ctx);
    if (partes[0] === "admin") return await rotasAdmin(ctx, partes.slice(1));
    return await rotasPublicas(ctx, partes);
  } catch (e) {
    if (e instanceof ErroHttp) return erro(e.status, e.message, e.extra);
    // Só a primeira linha do erro: nunca dados da pessoa.
    console.error("erro interno:", String(e?.message || e).split("\n")[0].slice(0, 200));
    return erro(500, "Algo saiu do roteiro do nosso lado. Tente de novo em instantes.");
  }
}
