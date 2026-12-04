// Cliente mínimo da API v3 do Asaas.
// Sandbox: https://api-sandbox.asaas.com/v3 · Produção: https://api.asaas.com/v3
// Nunca registre em log o corpo das requisições (tem CPF).
import { ErroHttp } from "./util.js";

const URL_SANDBOX = "https://api-sandbox.asaas.com/v3";
const USER_AGENT = "SomosCenica-Matriculas/1.0";

export function asaasConfig(env) {
  const base = (env.ASAAS_API_URL || URL_SANDBOX).replace(/\/+$/, "");
  const chave = env.ASAAS_API_KEY || "";
  const producao = base === "https://api.asaas.com/v3";
  return { base, chave, producao };
}

/** Evita misturar chave de sandbox com URL de produção (e vice-versa). */
export function conferirAmbiente(env) {
  const { base, chave, producao } = asaasConfig(env);
  if (!chave) throw new ErroHttp(503, "Pagamento indisponível no momento (configuração pendente).");
  if (producao && chave.startsWith("$aact_hmlg_")) throw new ErroHttp(503, "Pagamento indisponível: chave de sandbox com URL de produção.");
  if (!producao && base.includes("asaas.com") && chave.startsWith("$aact_prod_")) {
    throw new ErroHttp(503, "Pagamento indisponível: chave de produção com URL de sandbox.");
  }
}

async function chamar(env, metodo, caminho, corpo) {
  conferirAmbiente(env);
  const { base, chave } = asaasConfig(env);
  const res = await fetch(base + caminho, {
    method: metodo,
    headers: {
      access_token: chave,
      "user-agent": USER_AGENT,
      accept: "application/json",
      ...(corpo ? { "content-type": "application/json" } : {}),
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const txt = await res.text();
  let dados = null;
  try {
    dados = txt ? JSON.parse(txt) : null;
  } catch {
    dados = null;
  }
  if (!res.ok) {
    // Só códigos de erro no log, nunca o corpo enviado.
    const codigos = (dados?.errors || []).map((e) => e.code).join(",");
    console.error(`asaas ${metodo} ${caminho.split("?")[0].replace(/[a-z]+_[A-Za-z0-9]+/g, ":id")} -> ${res.status} ${codigos}`);
    const descricao = dados?.errors?.[0]?.description;
    throw new ErroHttp(502, "Não conseguimos falar com o sistema de pagamento agora. Tente de novo em instantes.", {
      asaas_status: res.status,
      asaas_erro: descricao || null,
    });
  }
  return dados;
}

/** Procura o cliente pelo CPF; cria se não existir. Notificações do Asaas ficam desligadas (a escola manda as suas). */
export async function obterOuCriarCliente(env, { nome, cpf, email, whatsapp, matriculaId }) {
  const busca = await chamar(env, "GET", `/customers?cpfCnpj=${encodeURIComponent(cpf)}&limit=1`);
  const existente = busca?.data?.[0];
  if (existente?.id) return existente.id;
  const novo = await chamar(env, "POST", "/customers", {
    name: nome,
    cpfCnpj: cpf,
    email,
    mobilePhone: whatsapp,
    externalReference: matriculaId,
    notificationDisabled: true,
  });
  return novo.id;
}

/**
 * Cria a cobrança. forma: PIX | BOLETO | CREDIT_CARD.
 * No cartão com mais de 1 parcela usa installmentCount + totalValue.
 */
export async function criarCobranca(env, { cliente, forma, valorCentavos, parcelas = 1, vencimento, descricao, matriculaId }) {
  const corpo = {
    customer: cliente,
    billingType: forma,
    dueDate: vencimento,
    description: descricao.slice(0, 500),
    externalReference: matriculaId,
  };
  const valor = valorCentavos / 100;
  if (forma === "CREDIT_CARD" && parcelas > 1) {
    corpo.installmentCount = parcelas;
    corpo.totalValue = valor;
  } else {
    corpo.value = valor;
  }
  return chamar(env, "POST", "/payments", corpo);
}

export async function qrCodePix(env, paymentId) {
  return chamar(env, "GET", `/payments/${encodeURIComponent(paymentId)}/pixQrCode`);
}

export async function buscarCobranca(env, paymentId) {
  return chamar(env, "GET", `/payments/${encodeURIComponent(paymentId)}`);
}

/** Cancela uma cobrança ainda não paga (não é estorno). Erros são engolidos: é limpeza. */
export async function cancelarCobranca(env, { asaas_id, asaas_parcelamento_id }) {
  try {
    if (asaas_parcelamento_id) await chamar(env, "DELETE", `/installments/${encodeURIComponent(asaas_parcelamento_id)}`);
    else await chamar(env, "DELETE", `/payments/${encodeURIComponent(asaas_id)}`);
    return true;
  } catch {
    return false;
  }
}
