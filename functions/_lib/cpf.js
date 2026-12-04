// Validação de CPF (dígitos verificadores). Nunca registre o CPF em logs.

export function limparCpf(v) {
  return typeof v === "string" ? v.replace(/\D/g, "") : "";
}

export function cpfValido(v) {
  const c = limparCpf(v);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (base) => {
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (base.length + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(c.slice(0, 9)) === Number(c[9]) && dv(c.slice(0, 10)) === Number(c[10]);
}

/** Para mostrar no admin: ***.456.789-** */
export function mascararCpf(v) {
  const c = limparCpf(v);
  if (c.length !== 11) return "***";
  return `***.${c.slice(3, 6)}.${c.slice(6, 9)}-**`;
}

export function formatarCpf(v) {
  const c = limparCpf(v);
  if (c.length !== 11) return c;
  return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
}
