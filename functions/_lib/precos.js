// Cálculo de valores. Tudo em centavos e sempre feito no servidor.

export const VALOR_MINIMO_COBRANCA = 500; // o Asaas não cobra menos que R$ 5,00

/** Desconto do cupom sobre o preço. Nunca maior que o próprio preço. */
export function descontoCupom(precoCentavos, cupom) {
  if (!cupom) return 0;
  let d = 0;
  if (cupom.tipo === "percentual") d = Math.round((precoCentavos * Math.min(cupom.valor, 100)) / 100);
  else if (cupom.tipo === "fixo") d = cupom.valor;
  return Math.max(0, Math.min(d, precoCentavos));
}

/** Valor no Pix, com o desconto à vista. */
export function valorPix(valorCentavos, descontoPct) {
  const pct = Math.max(0, Math.min(Number(descontoPct) || 0, 100));
  return valorCentavos - Math.round((valorCentavos * pct) / 100);
}

/** Quantas parcelas o cartão aceita para esse valor (cada parcela de pelo menos R$ 5). */
export function maxParcelasPara(valorCentavos, maxConfig) {
  const porValor = Math.floor(valorCentavos / VALOR_MINIMO_COBRANCA);
  return Math.max(1, Math.min(Number(maxConfig) || 1, porValor, 12));
}

/**
 * Verifica se um cupom pode ser usado agora para essa turma.
 * Não confere o limite de usos: isso é feito de forma atômica na reserva.
 * Devolve null se pode, ou uma mensagem dizendo por que não.
 */
export function motivoCupomInvalido(cupom, turma, hoje) {
  if (!cupom || !cupom.ativo) return "Não encontramos esse cupom.";
  if (cupom.valido_de && hoje < cupom.valido_de) return "Esse cupom ainda não começou a valer.";
  if (cupom.valido_ate && hoje > cupom.valido_ate) return "Esse cupom já passou da validade.";
  if (cupom.curso_id && cupom.curso_id !== turma.curso_id) return "Esse cupom não vale para este curso.";
  if (cupom.turma_id && cupom.turma_id !== turma.id) return "Esse cupom não vale para esta turma.";
  return null;
}

export function reais(centavos) {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
