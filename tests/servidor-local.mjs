// Sobe o site com as matrículas em http://127.0.0.1:8788, com Asaas e Brevo SIMULADOS.
// Serve para testar o fluxo inteiro no navegador sem nenhuma chave.
//   node tests/servidor-local.mjs          (mantém o banco local entre execuções)
//   node tests/servidor-local.mjs --novo   (apaga e recria o banco local com turmas de exemplo)
// Painel do Asaas simulado: http://127.0.0.1:8799/_painel
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { criarMock } from "./mock-servicos.mjs";

const RAIZ = path.resolve(import.meta.dirname, "..");
const PERSIST = path.join(RAIZ, ".wrangler", "local");
const PORTA = 8788;
const PORTA_MOCK = 8799;
const isWin = process.platform === "win32";
const SENHA_LOCAL = "admin-local-1234";
const TOKEN = "token-local-do-webhook-simulado-0123456789";

function wrangler(args) {
  execFileSync(isWin ? "npx.cmd" : "npx", ["--yes", "wrangler@4", ...args], { cwd: RAIZ, stdio: "inherit", shell: isWin, env: { ...process.env, CI: "1" } });
}

const novo = process.argv.includes("--novo") || !fs.existsSync(PERSIST);
if (novo) {
  fs.rmSync(PERSIST, { recursive: true, force: true });
  const d1 = ["d1", "execute", "somoscenica-matriculas", "--local", "--persist-to", PERSIST, "--file"];
  wrangler(["d1", "migrations", "apply", "somoscenica-matriculas", "--local", "--persist-to", PERSIST]);
  wrangler([...d1, "seeds/cursos.sql"]);
  wrangler([...d1, "seeds/turmas-exemplo.sql"]);
}

const { server } = criarMock({
  chave: "chave-local",
  baseUrl: `http://127.0.0.1:${PORTA_MOCK}`,
  webhook: { url: `http://127.0.0.1:${PORTA}/api/webhooks/asaas`, token: TOKEN },
});
server.listen(PORTA_MOCK, "127.0.0.1");

const bindings = {
  ASAAS_API_URL: `http://127.0.0.1:${PORTA_MOCK}/v3`,
  ASAAS_API_KEY: "chave-local",
  ASAAS_WEBHOOK_TOKEN: TOKEN,
  BREVO_API_URL: `http://127.0.0.1:${PORTA_MOCK}/brevo/v3`,
  BREVO_API_KEY: "brevo-local",
  BREVO_SENDER_EMAIL: "teste@somoscenica.com.br",
  ADMIN_PASSWORD: SENHA_LOCAL,
  SESSION_SECRET: "segredo-de-sessao-local-com-mais-de-32-caracteres",
};
const dev = spawn(isWin ? "npx.cmd" : "npx",
  ["--yes", "wrangler@4", "pages", "dev", ".", "--port", String(PORTA), "--ip", "127.0.0.1", "--persist-to", PERSIST,
    ...Object.entries(bindings).flatMap(([k, v]) => ["--binding", `${k}=${v}`])],
  { cwd: RAIZ, stdio: "inherit", shell: isWin, env: { ...process.env, CI: "1" } });

console.log(`
  Matrículas:            http://127.0.0.1:${PORTA}/matricula/
  Admin:                 http://127.0.0.1:${PORTA}/admin/   (senha local: ${SENHA_LOCAL})
  Asaas simulado:        http://127.0.0.1:${PORTA_MOCK}/_painel
`);
const sair = () => {
  server.close();
  dev.kill();
  process.exit(0);
};
process.on("SIGINT", sair);
process.on("SIGTERM", sair);
