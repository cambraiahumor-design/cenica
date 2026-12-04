// E-mail de boas-vindas pelo Brevo (API transacional).
// Se BREVO_TEMPLATE_MATRICULA estiver definido, usa o template (editável no painel do Brevo).
// Senão, manda o texto abaixo.
import { agora } from "./util.js";
import { reais } from "./precos.js";

function dataBr(d) {
  if (!d) return "";
  const [a, m, dia] = d.split("-");
  return `${dia}/${m}/${a}`;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

export function linkWhatsapp(numeroEscola, mensagem) {
  return `https://wa.me/${String(numeroEscola).replace(/\D/g, "")}?text=${encodeURIComponent(mensagem)}`;
}

export function mensagemWhatsapp(m) {
  const primeiro = (m.nome || "").split(" ")[0];
  return `Olá, Somos Cênica! Sou ${primeiro}. Acabei de confirmar minha matrícula em ${m.curso_nome} (${m.cidade_turma}, começa em ${dataBr(m.data_inicio)}). Quero chegar bem: tem algo que eu deva saber antes do primeiro encontro?`;
}

export function parametrosEmail(m, whatsappEscola) {
  return {
    NOME: (m.nome || "").split(" ")[0],
    NOME_COMPLETO: m.nome,
    CURSO: m.curso_nome,
    CARGA_HORARIA: `${m.carga_horaria}h`,
    CIDADE: m.cidade_turma,
    LOCAL: m.local || "a confirmar",
    DATA_INICIO: dataBr(m.data_inicio),
    AGENDA: m.agenda || "",
    VALOR: reais(m.valor_pago_centavos ?? m.valor_centavos),
    INTENCAO: m.intencao || "",
    WHATSAPP_LINK: linkWhatsapp(whatsappEscola, mensagemWhatsapp(m)),
  };
}

function htmlPadrao(p) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sua vaga está garantida</title></head><body style="margin:0;background:#f5f0e8;font-family:Arial,Helvetica,sans-serif;color:#2a1d2e">
<div style="max-width:560px;margin:0 auto;padding:32px 24px">
  <p style="font-family:Georgia,serif;font-size:14px;letter-spacing:2px;text-transform:uppercase;color:#c4522a;margin:0 0 18px">Somos Cênica</p>
  <h1 style="font-family:Georgia,serif;font-weight:normal;font-size:30px;line-height:1.15;margin:0 0 18px">${esc(p.NOME)}, sua vaga está garantida.</h1>
  <p style="font-size:16px;line-height:1.6;margin:0 0 16px">Que bom ter você com a gente. A partir de agora existe um lugar seguro esperando por você para ensaiar a vida.</p>
  <table style="width:100%;border-collapse:collapse;background:#fffaf2;border:1px solid #d9cdbb;border-radius:4px;margin:8px 0 22px">
    <tr><td style="padding:16px 18px;font-size:15px;line-height:1.7">
      <strong style="font-family:Georgia,serif;font-size:20px">${esc(p.CURSO)}</strong> · ${esc(p.CARGA_HORARIA)}<br>
      ${esc(p.CIDADE)} · ${esc(p.LOCAL)}<br>
      Começa em <strong>${esc(p.DATA_INICIO)}</strong>${p.AGENDA ? ` · ${esc(p.AGENDA)}` : ""}<br>
      Valor: ${esc(p.VALOR)}
    </td></tr>
  </table>
  ${p.INTENCAO ? `<p style="font-size:15px;line-height:1.6;margin:0 0 16px;font-style:italic;border-left:2px solid #c4522a;padding-left:14px">Você nos contou que quer ensaiar: “${esc(p.INTENCAO.replace(/[.!…s]+$/, ""))}”. Vamos cuidar disso juntos.</p>` : ""}
  <p style="font-size:16px;line-height:1.6;margin:0 0 22px">Venha com roupa confortável, que permita se movimentar. O resto a gente constrói em cena.</p>
  <p style="margin:0 0 28px"><a href="${esc(p.WHATSAPP_LINK)}" style="display:inline-block;background:#c4522a;color:#fffaf2;text-decoration:none;font-weight:bold;padding:14px 22px;border-radius:999px">Falar com a escola no WhatsApp</a></p>
  <p style="font-size:13px;line-height:1.6;color:#6b5a66;margin:0">Somos Cênica · Fortaleza (CE) e Teresina (PI)<br>Você recebeu este e-mail porque fez sua matrícula em somoscenica.com.br.</p>
</div></body></html>`;
}

/** Envia o e-mail de boas-vindas e registra o resultado na matrícula. Não lança erro. */
export async function enviarBoasVindas(env, db, matriculaId, whatsappEscola) {
  const m = await db
    .prepare(
      `SELECT m.id, m.nome, m.email, m.intencao, m.valor_centavos, m.valor_pago_centavos,
              t.cidade AS cidade_turma, t.local, t.data_inicio, t.agenda, c.nome AS curso_nome, c.carga_horaria
         FROM matriculas m JOIN turmas t ON t.id = m.turma_id JOIN cursos c ON c.id = t.curso_id
        WHERE m.id = ?1`
    )
    .bind(matriculaId)
    .first();
  if (!m) return false;
  try {
    if (!env.BREVO_API_KEY || !env.BREVO_SENDER_EMAIL) throw new Error("BREVO_API_KEY ou BREVO_SENDER_EMAIL ausente");
    const p = parametrosEmail(m, whatsappEscola);
    const corpo = {
      sender: { email: env.BREVO_SENDER_EMAIL, name: env.BREVO_SENDER_NAME || "Somos Cênica" },
      to: [{ email: m.email, name: m.nome }],
      tags: ["matricula"],
    };
    const template = Number(env.BREVO_TEMPLATE_MATRICULA);
    if (template > 0) {
      corpo.templateId = template;
      corpo.params = p;
    } else {
      corpo.subject = `${p.NOME}, sua vaga no ${p.CURSO} está garantida`;
      corpo.htmlContent = htmlPadrao(p);
    }
    const res = await fetch((env.BREVO_API_URL || "https://api.brevo.com/v3") + "/smtp/email", {
      method: "POST",
      headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(corpo),
    });
    if (!res.ok) throw new Error(`Brevo respondeu ${res.status}`);
    await db.prepare("UPDATE matriculas SET email_enviado_em = ?1, email_erro = NULL, atualizado_em = ?1 WHERE id = ?2").bind(agora(), matriculaId).run();
    return true;
  } catch (e) {
    console.error(`email boas-vindas falhou (matricula ${matriculaId}): ${e.message}`);
    await db.prepare("UPDATE matriculas SET email_erro = ?1, atualizado_em = ?2 WHERE id = ?3").bind(String(e.message).slice(0, 200), agora(), matriculaId).run();
    return false;
  }
}
