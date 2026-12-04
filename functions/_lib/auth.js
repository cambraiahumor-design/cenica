// Sessão do admin (cookie assinado com HMAC) e verificação do Turnstile.
import { agora, hmacHex, iguaisSeguro, sha256hex, ipDe, ErroHttp } from "./util.js";

const COOKIE = "sc_admin";
const DURACAO = 12 * 3600; // 12 horas
const MAX_FALHAS = 5;
const JANELA_FALHAS = 15 * 60;

function segredoSessao(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    throw new ErroHttp(503, "Admin indisponível: SESSION_SECRET não configurado (mínimo 32 caracteres).");
  }
  return env.SESSION_SECRET;
}

function lerCookie(request, nome) {
  const c = request.headers.get("cookie") || "";
  for (const parte of c.split(";")) {
    const [k, ...v] = parte.trim().split("=");
    if (k === nome) return v.join("=");
  }
  return null;
}

function seguro(request) {
  return new URL(request.url).protocol === "https:" ? "; Secure" : "";
}

export async function criarCookieSessao(env, request) {
  const exp = agora() + DURACAO;
  const sig = await hmacHex(segredoSessao(env), `admin.${exp}`);
  return `${COOKIE}=${exp}.${sig}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DURACAO}${seguro(request)}`;
}

export function cookieSaida(request) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${seguro(request)}`;
}

export async function sessaoValida(env, request) {
  const v = lerCookie(request, COOKIE);
  if (!v) return false;
  const [exp, sig] = v.split(".");
  if (!exp || !sig || Number(exp) < agora()) return false;
  const esperado = await hmacHex(segredoSessao(env), `admin.${exp}`);
  return iguaisSeguro(sig, esperado);
}

/** Pedidos que mudam dados precisam vir do próprio site (defesa extra contra CSRF, além do SameSite=Strict). */
export function mesmaOrigem(request) {
  if (request.method === "GET" || request.method === "HEAD") return true;
  const origem = request.headers.get("origin");
  if (!origem) return false;
  return origem === new URL(request.url).origin;
}

export async function verificarSenha(env, db, request, senha) {
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12) {
    throw new ErroHttp(503, "Admin indisponível: ADMIN_PASSWORD não configurada (mínimo 12 caracteres).");
  }
  const ipHash = (await sha256hex(`${ipDe(request)}|${segredoSessao(env)}`)).slice(0, 32);
  const t0 = agora();
  await db.prepare("DELETE FROM admin_tentativas WHERE em < ?1").bind(t0 - JANELA_FALHAS).run();
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM admin_tentativas WHERE ip_hash = ?1").bind(ipHash).first();
  if (n >= MAX_FALHAS) throw new ErroHttp(429, "Muitas tentativas. Espere 15 minutos e tente de novo.");
  const ok = await iguaisSeguro(String(senha || ""), env.ADMIN_PASSWORD);
  if (!ok) {
    await db.prepare("INSERT INTO admin_tentativas (ip_hash, em) VALUES (?1, ?2)").bind(ipHash, t0).run();
    return false;
  }
  await db.prepare("DELETE FROM admin_tentativas WHERE ip_hash = ?1").bind(ipHash).run();
  return true;
}

/** Cloudflare Turnstile. Sem TURNSTILE_SECRET configurado, a verificação é pulada (útil em desenvolvimento). */
export async function verificarTurnstile(env, request, token) {
  if (!env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  form.append("remoteip", ipDe(request));
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const dados = await res.json().catch(() => ({}));
  return dados.success === true;
}
