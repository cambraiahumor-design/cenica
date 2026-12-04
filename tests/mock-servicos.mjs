// Servidor que imita as partes do Asaas e do Brevo usadas pelas Functions. Só para testes locais.
// Asaas em http://127.0.0.1:PORTA/v3 · Brevo em http://127.0.0.1:PORTA/brevo/v3
import http from "node:http";

// PNG 1x1 transparente, só para preencher o QR code.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

// Opções para uso manual (tests/servidor-local.mjs):
//   baseUrl endereço público do mock, usado nos links de fatura
//   webhook { url, token } para avisar o app quando um pagamento for simulado, como o Asaas faz
export function criarMock({ chave = "chave-teste", baseUrl = "https://sandbox.asaas.com", webhook = null } = {}) {
  const estado = { clientes: [], pagamentos: new Map(), emails: [], chamadas: [] };
  let seq = 0;
  let evento = 0;

  function marcarPago(p, status) {
    status ||= p.billingType === "CREDIT_CARD" ? "CONFIRMED" : "RECEIVED";
    const afetados = p.installment ? [...estado.pagamentos.values()].filter((x) => x.installment === p.installment) : [p];
    for (const x of afetados) x.status = status;
    if (webhook) {
      for (const x of afetados) {
        fetch(webhook.url, {
          method: "POST",
          headers: { "content-type": "application/json", "asaas-access-token": webhook.token },
          body: JSON.stringify({ id: "evt_local_" + ++evento, event: status === "CONFIRMED" ? "PAYMENT_CONFIRMED" : "PAYMENT_RECEIVED", payment: { id: x.id } }),
        }).catch((e) => console.error("webhook local falhou:", e.message));
      }
    }
    return afetados;
  }

  function html(res, corpo) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Asaas simulado</title><body style="font-family:system-ui;max-width:560px;margin:24px auto;padding:0 16px;line-height:1.5"><p style="background:#fff3cd;padding:8px 12px;border-radius:6px">Asaas <b>simulado</b> para testes locais. Nada aqui é cobrança de verdade.</p>${corpo}</body>`);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    let corpo = "";
    for await (const c of req) corpo += c;
    const dados = corpo ? JSON.parse(corpo) : null;
    const responder = (status, obj) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    estado.chamadas.push(`${req.method} ${url.pathname}`);

    // ---- Brevo ----
    if (url.pathname === "/brevo/v3/smtp/email" && req.method === "POST") {
      if (!req.headers["api-key"]) return responder(401, { message: "sem chave" });
      estado.emails.push(dados);
      return responder(201, { messageId: "<m" + estado.emails.length + ">" });
    }

    // ---- Controle do teste ----
    if (url.pathname === "/_estado") {
      return responder(200, { pagamentos: [...estado.pagamentos.values()], emails: estado.emails, clientes: estado.clientes });
    }
    const pagar = url.pathname.match(/^\/_pagar\/(.+)$/);
    if (pagar && req.method === "POST") {
      const p = estado.pagamentos.get(pagar[1]);
      if (!p) return responder(404, {});
      const afetados = marcarPago(p, dados?.status);
      return responder(200, { afetados: afetados.map((x) => x.id) });
    }
    const simular = url.pathname.match(/^\/(?:fatura|b\/pdf)\/(.+)$/);
    if (simular) {
      const p = estado.pagamentos.get(simular[1]) || [...estado.pagamentos.values()].find((x) => x.id.endsWith("_" + simular[1]));
      if (!p) return html(res, "<p>Cobrança não encontrada.</p>");
      if (req.method === "POST") {
        marcarPago(p);
        return html(res, "<h1>Pagamento simulado</h1><p>Pode voltar para a aba da matrícula: ela avança sozinha.</p>");
      }
      const tipo = { PIX: "Pix", CREDIT_CARD: "Cartão de crédito", BOLETO: "Boleto" }[p.billingType];
      return html(res, `<h1>${tipo}: R$ ${p.value.toFixed(2)}</h1><p>${p.description}</p><p>Status: <b>${p.deleted ? "removida" : p.status}</b></p><form method=post><button style="font-size:18px;padding:12px 20px">Simular pagamento aprovado</button></form>`);
    }
    if (url.pathname === "/_painel") {
      const linhas = [...estado.pagamentos.values()].reverse().map((p) => `<li>${p.billingType} R$ ${p.value.toFixed(2)} · ${p.deleted ? "removida" : p.status} · <a href="/fatura/${p.id}">abrir</a></li>`).join("");
      const mails = estado.emails.map((e, i) => `<li><a href="/_email/${i}">${e.to[0].email}: ${e.subject || "template " + e.templateId}</a></li>`).join("");
      return html(res, `<h1>Cobranças</h1><ul>${linhas || "<li>nenhuma</li>"}</ul><h2>E-mails enviados (Brevo simulado)</h2><ul>${mails || "<li>nenhum</li>"}</ul>`);
    }
    if (url.pathname.startsWith("/_email/")) {
      const e = estado.emails[Number(url.pathname.split("/")[2])];
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(e ? e.htmlContent || JSON.stringify(e) : "nenhum");
    }

    // ---- Asaas ----
    if (!url.pathname.startsWith("/v3/")) return responder(404, {});
    if (req.headers["access_token"] !== chave) return responder(401, { errors: [{ code: "invalid_access_token" }] });
    if (!req.headers["user-agent"]) return responder(400, { errors: [{ code: "user_agent_required" }] });
    const caminho = url.pathname.slice(3);

    if (caminho === "/customers" && req.method === "GET") {
      const c = estado.clientes.find((x) => x.cpfCnpj === url.searchParams.get("cpfCnpj"));
      return responder(200, { data: c ? [c] : [] });
    }
    if (caminho === "/customers" && req.method === "POST") {
      if (!dados.name || !dados.cpfCnpj) return responder(400, { errors: [{ code: "invalid_customer" }] });
      const c = { id: "cus_" + ++seq, ...dados };
      estado.clientes.push(c);
      return responder(200, c);
    }
    if (caminho === "/payments" && req.method === "POST") {
      const base = { customer: dados.customer, billingType: dados.billingType, dueDate: dados.dueDate, description: dados.description, externalReference: dados.externalReference, status: "PENDING", deleted: false };
      if (dados.installmentCount) {
        const inst = "ins_" + ++seq;
        const porParcela = Math.round((dados.totalValue / dados.installmentCount) * 100) / 100;
        let primeiro;
        for (let i = 1; i <= dados.installmentCount; i++) {
          const p = { ...base, id: "pay_" + ++seq, installment: inst, installmentNumber: i, value: porParcela, invoiceUrl: baseUrl + "/fatura/" + seq };
          estado.pagamentos.set(p.id, p);
          primeiro ||= p;
        }
        return responder(200, primeiro);
      }
      const p = { ...base, id: "pay_" + ++seq, value: dados.value, invoiceUrl: baseUrl + "/fatura/" + seq, bankSlipUrl: dados.billingType === "BOLETO" ? baseUrl + "/b/pdf/" + seq : null };
      estado.pagamentos.set(p.id, p);
      return responder(200, p);
    }
    let m;
    if ((m = caminho.match(/^\/payments\/([^/]+)\/pixQrCode$/)) && req.method === "GET") {
      if (!estado.pagamentos.has(m[1])) return responder(404, {});
      return responder(200, { encodedImage: PNG, payload: "00020101021226820014br.gov.bcb.pix" + m[1], expirationDate: "2099-12-31 23:59:59" });
    }
    if ((m = caminho.match(/^\/payments\/([^/]+)$/))) {
      const p = estado.pagamentos.get(m[1]);
      if (!p) return responder(404, {});
      if (req.method === "GET") return responder(200, p);
      if (req.method === "DELETE") {
        p.deleted = true;
        return responder(200, { deleted: true, id: p.id });
      }
    }
    if ((m = caminho.match(/^\/installments\/([^/]+)$/)) && req.method === "DELETE") {
      for (const p of estado.pagamentos.values()) if (p.installment === m[1] && p.status === "PENDING") p.deleted = true;
      return responder(200, { deleted: true, id: m[1] });
    }
    return responder(404, { errors: [{ code: "not_found" }] });
  });

  return { server, estado };
}
