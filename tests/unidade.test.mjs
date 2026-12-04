// Testes de unidade: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { cpfValido, mascararCpf, formatarCpf } from "../functions/_lib/cpf.js";
import { descontoCupom, valorPix, maxParcelasPara, motivoCupomInvalido } from "../functions/_lib/precos.js";
import { somarDiasUteis, hojeLocal, fimDoDiaLocal, diasEntre, normalizarWhatsapp, iguaisSeguro } from "../functions/_lib/util.js";

test("CPF: aceita válidos e recusa inválidos", () => {
  assert.equal(cpfValido("529.982.247-25"), true);
  assert.equal(cpfValido("52998224725"), true);
  assert.equal(cpfValido("529.982.247-24"), false);
  assert.equal(cpfValido("111.111.111-11"), false);
  assert.equal(cpfValido("123"), false);
  assert.equal(cpfValido(""), false);
  assert.equal(mascararCpf("52998224725"), "***.982.247-**");
  assert.equal(formatarCpf("52998224725"), "529.982.247-25");
});

test("Cupom percentual, fixo e limites", () => {
  assert.equal(descontoCupom(15000, { tipo: "percentual", valor: 10 }), 1500);
  assert.equal(descontoCupom(15000, { tipo: "fixo", valor: 5000 }), 5000);
  assert.equal(descontoCupom(15000, { tipo: "fixo", valor: 99999 }), 15000);
  assert.equal(descontoCupom(15000, { tipo: "percentual", valor: 150 }), 15000);
  assert.equal(descontoCupom(15000, null), 0);
});

test("Validade do cupom", () => {
  const turma = { id: 2, curso_id: 1 };
  const base = { ativo: 1, valido_de: "2026-01-01", valido_ate: "2026-12-31", curso_id: null, turma_id: null };
  assert.equal(motivoCupomInvalido(base, turma, "2026-06-01"), null);
  assert.match(motivoCupomInvalido(base, turma, "2027-01-01"), /validade/);
  assert.match(motivoCupomInvalido(base, turma, "2025-12-31"), /ainda não/);
  assert.match(motivoCupomInvalido({ ...base, curso_id: 9 }, turma, "2026-06-01"), /curso/);
  assert.match(motivoCupomInvalido({ ...base, turma_id: 9 }, turma, "2026-06-01"), /turma/);
  assert.match(motivoCupomInvalido({ ...base, ativo: 0 }, turma, "2026-06-01"), /Não encontramos/);
});

test("Pix com desconto e parcelas do cartão", () => {
  assert.equal(valorPix(15000, 5), 14250);
  assert.equal(valorPix(89000, 0), 89000);
  assert.equal(maxParcelasPara(89000, 3), 3);
  assert.equal(maxParcelasPara(1200, 3), 2); // parcelas de pelo menos R$ 5
  assert.equal(maxParcelasPara(400, 3), 1);
});

test("Datas em Fortaleza e dias úteis", () => {
  // 2026-12-04 é sexta-feira
  assert.equal(somarDiasUteis("2026-12-04", 1), "2026-12-07");
  assert.equal(somarDiasUteis("2026-12-04", 3), "2026-12-09");
  // 01:00 UTC do dia 5 ainda é dia 4 em Fortaleza
  assert.equal(hojeLocal(Date.parse("2026-12-05T01:00:00Z") / 1000), "2026-12-04");
  assert.equal(fimDoDiaLocal("2026-12-04"), Date.parse("2026-12-05T02:59:59Z") / 1000);
  assert.equal(diasEntre("2026-12-04", "2026-12-11"), 7);
});

test("WhatsApp normalizado", () => {
  assert.equal(normalizarWhatsapp("(85) 9 9704-1061"), "85997041061");
  assert.equal(normalizarWhatsapp("+55 85 99704-1061"), "85997041061");
  assert.equal(normalizarWhatsapp("9704-1061"), null);
});

test("Comparação segura", async () => {
  assert.equal(await iguaisSeguro("abc", "abc"), true);
  assert.equal(await iguaisSeguro("abc", "abd"), false);
  assert.equal(await iguaisSeguro("abc", undefined), false);
});
