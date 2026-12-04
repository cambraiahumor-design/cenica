// Utilidades compartilhadas pelas Functions. Sem dependências externas.

export class ErroHttp extends Error {
  constructor(status, mensagem, extra = {}) {
    super(mensagem);
    this.status = status;
    this.extra = extra;
  }
}

export function json(dados, status = 200, headers = {}) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function erro(status, mensagem, extra = {}) {
  return json({ ok: false, erro: mensagem, ...extra }, status);
}

/** Segundos Unix. */
export function agora() {
  return Math.floor(Date.now() / 1000);
}

/** Id aleatório de 128 bits em base64url (22 caracteres). */
export function idAleatorio() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return base64url(b);
}

export function base64url(bytes) {
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---------- Datas no fuso de Fortaleza e Teresina (UTC-3, sem horário de verão) ----------
const FUSO_MS = -3 * 3600 * 1000;

/** 'AAAA-MM-DD' de hoje em Fortaleza (ou do instante dado, em segundos). */
export function hojeLocal(seg = agora()) {
  return new Date(seg * 1000 + FUSO_MS).toISOString().slice(0, 10);
}

export function somarDias(data, dias) {
  const d = new Date(data + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Soma dias úteis (seg a sex). Feriados não são considerados. */
export function somarDiasUteis(data, dias) {
  let d = data;
  let n = 0;
  while (n < dias) {
    d = somarDias(d, 1);
    const dow = new Date(d + "T12:00:00Z").getUTCDay();
    if (dow !== 0 && dow !== 6) n++;
  }
  return d;
}

/** Fim do dia (23:59:59 em Fortaleza) de uma data 'AAAA-MM-DD', em segundos Unix. */
export function fimDoDiaLocal(data) {
  return Math.floor(Date.parse(data + "T23:59:59-03:00") / 1000);
}

export function diasEntre(dataA, dataB) {
  return Math.round((Date.parse(dataB + "T12:00:00Z") - Date.parse(dataA + "T12:00:00Z")) / 86400000);
}

export function dataValida(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T12:00:00Z"));
}

// ---------- Cripto ----------
const enc = new TextEncoder();

export async function sha256hex(texto) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode(texto));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function hmacHex(segredo, texto) {
  const chave = await crypto.subtle.importKey("raw", enc.encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", chave, enc.encode(texto));
  return [...new Uint8Array(sig)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Comparação em tempo constante: compara os hashes, então o tamanho não vaza. */
export async function iguaisSeguro(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const [ha, hb] = await Promise.all([sha256hex(a), sha256hex(b)]);
  let dif = 0;
  for (let i = 0; i < ha.length; i++) dif |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return dif === 0;
}

// ---------- Entrada ----------
export async function lerJson(request, limiteBytes = 16 * 1024) {
  const tipo = request.headers.get("content-type") || "";
  if (!tipo.includes("application/json")) throw new ErroHttp(415, "Envie os dados em JSON.");
  const texto = await request.text();
  if (texto.length > limiteBytes) throw new ErroHttp(413, "Dados grandes demais.");
  try {
    return JSON.parse(texto);
  } catch {
    throw new ErroHttp(400, "Não entendemos os dados enviados.");
  }
}

export function texto(v, max, { obrigatorio = false, campo = "campo" } = {}) {
  const s = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (obrigatorio && !s) throw new ErroHttp(400, `Preencha ${campo}.`, { campo });
  if (s.length > max) throw new ErroHttp(400, `${campo} está longo demais.`, { campo });
  return s;
}

export function textoLongo(v, max, campo) {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > max) throw new ErroHttp(400, `${campo} está longo demais.`, { campo });
  return s;
}

export function soDigitos(v) {
  return typeof v === "string" ? v.replace(/\D/g, "") : "";
}

export function emailValido(e) {
  return typeof e === "string" && e.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
}

/** WhatsApp brasileiro: DDD + 8 ou 9 dígitos (aceita +55 na frente). */
export function normalizarWhatsapp(v) {
  let d = soDigitos(v);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length < 10 || d.length > 11) return null;
  return d;
}

export function inteiro(v, { min = -Infinity, max = Infinity, campo = "valor" } = {}) {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ErroHttp(400, `${campo} inválido.`, { campo });
  return n;
}

export function ipDe(request) {
  return request.headers.get("cf-connecting-ip") || "local";
}
