/* Painel /admin da Somos Cênica. Sem framework. Toda regra de negócio fica no servidor. */
(function () {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const reais = (c) => ((c || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const dataBr = (d) => (d ? d.split("-").reverse().join("/") : "");
  const dataHora = (s) => (s ? new Date(s * 1000).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
  const FORMAS = { PIX: "Pix", CREDIT_CARD: "Cartão", BOLETO: "Boleto", GRATUITA: "Gratuita" };

  function el(tag, attrs = {}, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const f of filhos.flat()) if (f != null && f !== false) e.append(f.nodeType ? f : document.createTextNode(f));
    return e;
  }

  async function api(caminho, { metodo = "GET", corpo } = {}) {
    const res = await fetch("/api/admin" + caminho, {
      method: metodo,
      headers: corpo ? { "content-type": "application/json" } : {},
      body: corpo ? JSON.stringify(corpo) : undefined,
      credentials: "same-origin",
    });
    const dados = await res.json().catch(() => ({}));
    if (res.status === 401 && caminho !== "/login") {
      mostrarLogin();
      throw new Error(dados.erro || "Sessão expirada.");
    }
    if (!res.ok) throw new Error(dados.erro || "Algo deu errado.");
    return dados;
  }

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => (t.hidden = true), 3500);
  }

  // ---------- Login ----------
  function mostrarLogin() {
    $("#painel").hidden = true;
    $("#sair").hidden = true;
    $("#login").hidden = false;
    $("#senha").focus();
  }
  $("#form-login").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const erro = $("#erro-login");
    erro.hidden = true;
    try {
      await api("/login", { metodo: "POST", corpo: { senha: $("#senha").value } });
      $("#senha").value = "";
      iniciarPainel();
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
    }
  });
  $("#sair").addEventListener("click", async () => {
    await api("/logout", { metodo: "POST" }).catch(() => {});
    mostrarLogin();
  });

  // ---------- Abas ----------
  const ABAS = { resumo, matriculas, turmas, cursos, cupons, espera, ajustes };
  let abaAtual = "resumo";
  $("#abas").addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-aba]");
    if (b) abrir(b.dataset.aba);
  });
  function abrir(aba, filtro) {
    abaAtual = aba;
    history.replaceState(null, "", "#" + aba);
    document.querySelectorAll("#abas button").forEach((b) => {
      if (b.dataset.aba === aba) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    const c = $("#conteudo");
    c.replaceChildren(el("div", { class: "esqueleto", style: "height:200px" }));
    ABAS[aba](c, filtro).catch((e) => c.replaceChildren(el("div", { class: "aviso", role: "alert", text: e.message })));
  }
  async function iniciarPainel() {
    $("#login").hidden = true;
    $("#painel").hidden = false;
    $("#sair").hidden = false;
    const h = location.hash.slice(1);
    abrir(ABAS[h] ? h : "resumo");
  }

  // ---------- Diálogo genérico de formulário ----------
  function dialogo(titulo, campos, valores, salvar) {
    const d = $("#dialogo");
    $("#dialogo-titulo").textContent = titulo;
    const erro = $("#dialogo-erro");
    erro.hidden = true;
    const caixa = $("#dialogo-campos");
    caixa.replaceChildren(...campos.map((c) => {
      const id = "f-" + c.nome;
      const v = valores[c.nome] ?? c.padrao ?? "";
      let input;
      if (c.tipo === "select") {
        input = el("select", { id, name: c.nome }, c.opcoes.map(([val, txt]) => el("option", { value: val, text: txt })));
        input.value = String(v);
      } else if (c.tipo === "textarea") {
        input = el("textarea", { id, name: c.nome });
        input.value = v;
      } else if (c.tipo === "checkbox") {
        input = el("input", { id, name: c.nome, type: "checkbox" });
        input.checked = v !== false && v !== 0;
        return el("label", { class: "check" }, input, el("span", { text: c.rotulo }));
      } else {
        input = el("input", { id, name: c.nome, type: c.tipo || "text", inputmode: c.inputmode, step: c.step, min: c.min, placeholder: c.placeholder });
        input.value = v;
      }
      return el("div", { class: "campo" }, el("label", { for: id, text: c.rotulo }), input, c.dica ? el("span", { class: "dica", text: c.dica }) : null);
    }));
    const form = $("#form-dialogo");
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      erro.hidden = true;
      const dados = {};
      for (const c of campos) {
        const i = form.elements[c.nome];
        dados[c.nome] = c.tipo === "checkbox" ? i.checked : i.value.trim();
      }
      const botao = $("#dialogo-salvar");
      botao.disabled = true;
      try {
        await salvar(dados);
        d.close();
        toast("Salvo.");
        abrir(abaAtual);
      } catch (e) {
        erro.textContent = e.message;
        erro.hidden = false;
      } finally {
        botao.disabled = false;
      }
    };
    $("#dialogo-cancelar").onclick = () => d.close();
    d.showModal();
  }

  function tabela(cabecalhos, linhas, responsiva = true) {
    return el("div", { class: "tabela-wrap" },
      el("table", { class: responsiva ? "responsiva" : "" },
        el("thead", {}, el("tr", {}, cabecalhos.map((h) => el("th", { text: h })))),
        el("tbody", {}, linhas.length ? linhas : el("tr", {}, el("td", { colspan: cabecalhos.length, class: "mini", text: "Nada por aqui ainda." })))));
  }
  const td = (rotulo, conteudo, cls) => el("td", { "data-rotulo": rotulo, class: cls }, conteudo);

  function ocupacao(conf, res, vagas) {
    const pc = (n) => `${Math.min(100, Math.round((n / vagas) * 100))}%`;
    return el("div", { class: "ocupacao" },
      el("span", { text: `${conf} confirmadas${res ? ` + ${res} reservadas` : ""} de ${vagas}` }),
      el("div", { class: "barra" }, el("i", { style: `width:${pc(conf)}` }), el("i", { class: "res", style: `width:${pc(res)}` })));
  }

  // ---------- Resumo ----------
  async function resumo(c) {
    const r = await api("/resumo");
    const totalFat = r.cursos.reduce((s, x) => s + x.faturamento_centavos, 0);
    const totalConf = r.cursos.reduce((s, x) => s + x.confirmadas, 0);
    const cards = el("div", { class: "cards-num" },
      el("div", { class: "num" }, el("b", { text: reais(totalFat) }), el("span", { text: "faturamento confirmado" })),
      el("div", { class: "num" }, el("b", { text: totalConf }), el("span", { text: "matrículas confirmadas" })),
      r.alertas.sem_vaga ? el("button", { class: "num alerta", type: "button", onclick: () => abrir("matriculas", { status: "sem_vaga" }) }, el("b", { text: r.alertas.sem_vaga }), el("span", { text: "pagas sem vaga: resolver" })) : null,
      r.alertas.email_erro ? el("button", { class: "num alerta", type: "button", onclick: () => abrir("matriculas", { status: "confirmada" }) }, el("b", { text: r.alertas.email_erro }), el("span", { text: "e-mails de boas-vindas falharam" })) : null);
    const turmas = r.turmas.map((t) => el("tr", {},
      td("Turma", [el("strong", { text: t.curso }), el("div", { class: "mini", text: `${t.cidade} · ${dataBr(t.data_inicio)}` })]),
      td("Ocupação", ocupacao(t.confirmadas, t.reservadas, t.vagas)),
      td("Espera", t.espera ? el("button", { class: "link", type: "button", onclick: () => abrir("espera", { turma_id: t.id }), text: `${t.espera} na fila` }) : "—"),
      td("Faturamento", reais(t.faturamento_centavos), "num-col"),
      td("", el("button", { class: "btn btn-ghost", type: "button", onclick: () => abrir("matriculas", { turma_id: t.id }), text: "Ver matrículas" }))));
    const cursos = r.cursos.map((x) => el("tr", {}, td("Curso", x.nome), td("Confirmadas", String(x.confirmadas), "num-col"), td("Faturamento", reais(x.faturamento_centavos), "num-col")));
    c.replaceChildren(cards,
      el("h2", { class: "secao-titulo", text: "Turmas em andamento" }), tabela(["Turma", "Ocupação", "Espera", "Faturamento", ""], turmas),
      el("h2", { class: "secao-titulo", text: "Faturamento confirmado por curso" }), tabela(["Curso", "Confirmadas", "Faturamento"], cursos));
  }

  // ---------- Matrículas ----------
  let cacheTurmas = null;
  async function listaTurmas() {
    if (!cacheTurmas) cacheTurmas = (await api("/turmas")).itens;
    return cacheTurmas;
  }
  const nomeTurma = (t) => `${t.curso_nome} · ${t.cidade} · ${dataBr(t.data_inicio)}`;

  async function matriculas(c, filtro = {}) {
    const turmasLista = await listaTurmas();
    const selTurma = el("select", { id: "fil-turma" }, el("option", { value: "", text: "Todas as turmas" }), turmasLista.map((t) => el("option", { value: t.id, text: nomeTurma(t) })));
    const selStatus = el("select", { id: "fil-status" }, [["", "Todos os status"], ["confirmada", "Confirmadas"], ["pendente", "Pendentes"], ["expirada", "Expiradas"], ["cancelada", "Canceladas"], ["sem_vaga", "Pagas sem vaga"]].map(([v, t]) => el("option", { value: v, text: t })));
    selTurma.value = filtro.turma_id || "";
    selStatus.value = filtro.status || "";
    const csv = el("a", { class: "btn btn-ghost", text: "Exportar CSV" });
    const lista = el("div");
    async function carregar() {
      const q = new URLSearchParams();
      if (selTurma.value) q.set("turma_id", selTurma.value);
      if (selStatus.value) q.set("status", selStatus.value);
      csv.href = "/api/admin/exportar?" + q;
      const { itens } = await api("/matriculas?" + q);
      lista.replaceChildren(tabela(["Pessoa", "Turma", "Situação", "Pagamento", "Ações"], itens.map(linhaMatricula)));
    }
    selTurma.onchange = selStatus.onchange = () => carregar().catch((e) => toast(e.message));
    c.replaceChildren(
      el("div", { class: "barra-acoes" },
        el("div", { class: "campo" }, el("label", { for: "fil-turma", text: "Turma" }), selTurma),
        el("div", { class: "campo" }, el("label", { for: "fil-status", text: "Status" }), selStatus),
        csv),
      lista);
    await carregar();
  }

  function linhaMatricula(m) {
    const status = m.status_atual;
    const acoes = el("div", { class: "acoes" });
    if (status === "confirmada") {
      acoes.append(el("button", { class: "btn btn-ghost", type: "button", onclick: () => acao(`/matriculas/${m.id}/reenviar-email`, "E-mail reenviado."), text: "Reenviar e-mail" }));
    }
    if (status === "confirmada" || status === "pendente") {
      acoes.append(el("button", { class: "btn btn-ghost", type: "button", text: "Cancelar", onclick: () => {
        if (confirm(`Cancelar a matrícula de ${m.nome}? A vaga volta para a turma.${status === "confirmada" ? "\n\nO estorno do pagamento é feito à parte, no painel do Asaas." : ""}`)) acao(`/matriculas/${m.id}/cancelar`, "Matrícula cancelada.");
      } }));
    }
    if (m.sem_vaga) {
      acoes.append(
        el("button", { class: "btn btn-ghost", type: "button", text: "Confirmar (abri vaga)", onclick: () => {
          if (confirm(`Confirmar a matrícula de ${m.nome}? A turma precisa ter uma vaga livre (aumente as vagas em Turmas, se preciso). O e-mail de boas-vindas sai na hora.`)) acao(`/matriculas/${m.id}/resolver`, "Matrícula confirmada.", { acao: "confirmar" });
        } }),
        el("button", { class: "btn btn-ghost", type: "button", text: "Já estornei", onclick: () => {
          if (confirm(`Você já devolveu o pagamento de ${m.nome} no painel do Asaas? A matrícula será encerrada.`)) acao(`/matriculas/${m.id}/resolver`, "Matrícula encerrada.", { acao: "estornado" });
        } }));
    }
    const wa = `https://wa.me/55${m.whatsapp}`;
    return el("tr", {},
      td("Pessoa", [el("strong", { text: m.nome }),
        el("div", { class: "mini" }, el("a", { href: wa, target: "_blank", rel: "noopener", text: m.whatsapp.replace(/^(\d{2})(\d+)(\d{4})$/, "($1) $2-$3") }), " · ", el("a", { href: `mailto:${m.email}`, text: m.email })),
        el("div", { class: "mini", text: `CPF ${m.cpf} · mora em ${m.cidade}` }),
        m.intencao ? el("details", { class: "mini" }, el("summary", { text: "Quer ensaiar..." }), el("p", { text: m.intencao })) : null]),
      td("Turma", [el("span", { text: m.curso }), el("div", { class: "mini", text: `${m.cidade_turma} · ${dataBr(m.data_inicio)}` })]),
      td("Situação", [el("span", { class: "badge " + status, text: status }), m.sem_vaga ? el("span", { class: "badge alerta", text: "pago sem vaga" }) : null,
        el("div", { class: "mini", text: `inscrição ${dataHora(m.criado_em)}` }),
        m.email_erro && !m.email_enviado_em ? el("div", { class: "mini", style: "color:var(--accent)", text: `e-mail falhou: ${m.email_erro}` }) : null]),
      td("Pagamento", [el("span", { text: reais(m.valor_pago_centavos ?? m.valor_centavos) }),
        el("div", { class: "mini", text: [FORMAS[m.forma_pagamento] || "a escolher", m.parcelas > 1 ? `${m.parcelas}x` : null, m.cupom ? `cupom ${m.cupom}` : null].filter(Boolean).join(" · ") })]),
      td("Ações", acoes));
  }

  async function acao(caminho, ok, corpo = {}) {
    try {
      const r = await api(caminho, { metodo: "POST", corpo });
      toast(r.aviso ? `${ok} ${r.aviso}` : ok);
      cacheTurmas = null;
      abrir(abaAtual, { turma_id: $("#fil-turma")?.value, status: $("#fil-status")?.value });
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------- Turmas ----------
  async function turmas(c) {
    cacheTurmas = null;
    const [{ itens }, { itens: cursosLista }] = await Promise.all([api("/turmas"), api("/cursos")]);
    cacheTurmas = itens;
    const campos = [
      { nome: "curso_id", rotulo: "Curso", tipo: "select", opcoes: cursosLista.map((x) => [x.id, `${x.nome} (${x.carga_horaria}h)`]) },
      { nome: "cidade", rotulo: "Cidade", placeholder: "Fortaleza" },
      { nome: "local", rotulo: "Local", placeholder: "Nome do espaço e endereço" },
      { nome: "data_inicio", rotulo: "Data de início", tipo: "date" },
      { nome: "data_fim", rotulo: "Data de término (se tiver mais de um encontro)", tipo: "date" },
      { nome: "agenda", rotulo: "Dias e horários", placeholder: "Ex.: 8 sábados, das 14h às 18h" },
      { nome: "preco_reais", rotulo: "Preço (R$)", inputmode: "decimal", placeholder: "150,00" },
      { nome: "vagas", rotulo: "Limite de vagas", tipo: "number", min: 1, padrao: 15 },
      { nome: "status", rotulo: "Status", tipo: "select", opcoes: [["aberta", "Aberta"], ["lotada", "Lotada (fechar inscrições)"], ["encerrada", "Encerrada (some do site)"]] },
    ];
    const salvar = (id) => (d) => api(id ? `/turmas/${id}` : "/turmas", { metodo: id ? "PUT" : "POST", corpo: { ...d, data_fim: d.data_fim || null } });
    const linhas = itens.map((t) => el("tr", {},
      td("Turma", [el("strong", { text: t.curso_nome }), el("div", { class: "mini", text: `${t.cidade}${t.local ? " · " + t.local : ""}` })]),
      td("Quando", [dataBr(t.data_inicio), t.data_fim && t.data_fim !== t.data_inicio ? ` a ${dataBr(t.data_fim)}` : "", el("div", { class: "mini", text: t.agenda })]),
      td("Preço", reais(t.preco_centavos), "num-col"),
      td("Vagas", `${t.ocupadas}/${t.vagas}`, "num-col"),
      td("Status", el("span", { class: "badge " + (t.status === "aberta" ? "confirmada" : "cancelada"), text: t.status })),
      td("", el("button", { class: "btn btn-ghost", type: "button", text: "Editar", onclick: () => dialogo("Editar turma", campos, { ...t, preco_reais: (t.preco_centavos / 100).toFixed(2).replace(".", ",") }, salvar(t.id)) }))));
    c.replaceChildren(
      el("div", { class: "barra-acoes" }, el("button", { class: "btn btn-primary", type: "button", text: "Nova turma", onclick: () => dialogo("Nova turma", campos, {}, salvar(null)) })),
      tabela(["Turma", "Quando", "Preço", "Vagas", "Status", ""], linhas));
  }

  // ---------- Cursos ----------
  async function cursos(c) {
    const { itens } = await api("/cursos");
    const campos = [
      { nome: "nome", rotulo: "Nome do curso" },
      { nome: "carga_horaria", rotulo: "Carga horária (horas)", tipo: "number", min: 1 },
      { nome: "descricao", rotulo: "Descrição curta", tipo: "textarea" },
      { nome: "ordem", rotulo: "Ordem no catálogo", tipo: "number", min: 0, padrao: 0 },
      { nome: "ativo", rotulo: "Ativo (aparece no site)", tipo: "checkbox", padrao: true },
    ];
    const salvar = (id) => (d) => api(id ? `/cursos/${id}` : "/cursos", { metodo: id ? "PUT" : "POST", corpo: d });
    const linhas = itens.map((x) => el("tr", {},
      td("Curso", [el("strong", { text: x.nome }), el("div", { class: "mini", text: x.descricao })]),
      td("Carga", `${x.carga_horaria}h`, "num-col"),
      td("Ativo", x.ativo ? "sim" : "não"),
      td("", el("button", { class: "btn btn-ghost", type: "button", text: "Editar", onclick: () => dialogo("Editar curso", campos, x, salvar(x.id)) }))));
    c.replaceChildren(
      el("div", { class: "barra-acoes" }, el("button", { class: "btn btn-primary", type: "button", text: "Novo curso", onclick: () => dialogo("Novo curso", campos, {}, salvar(null)) })),
      tabela(["Curso", "Carga", "Ativo", ""], linhas));
  }

  // ---------- Cupons ----------
  async function cupons(c) {
    const [{ itens }, { itens: cursosLista }, turmasLista] = await Promise.all([api("/cupons"), api("/cursos"), listaTurmas()]);
    const campos = [
      { nome: "codigo", rotulo: "Código", placeholder: "ENSAIO10", dica: "Letras e números. A pessoa digita sem diferença de maiúsculas." },
      { nome: "tipo", rotulo: "Tipo de desconto", tipo: "select", opcoes: [["percentual", "Percentual (%)"], ["fixo", "Valor fixo (R$)"]] },
      { nome: "valor", rotulo: "Desconto", inputmode: "decimal", placeholder: "10 (para 10%) ou 50,00 (para R$ 50)" },
      { nome: "max_usos", rotulo: "Limite de usos (vazio = sem limite)", tipo: "number", min: 1 },
      { nome: "valido_de", rotulo: "Vale a partir de", tipo: "date" },
      { nome: "valido_ate", rotulo: "Vale até", tipo: "date" },
      { nome: "curso_id", rotulo: "Só para o curso", tipo: "select", opcoes: [["", "Qualquer curso"], ...cursosLista.map((x) => [x.id, x.nome])] },
      { nome: "turma_id", rotulo: "Só para a turma", tipo: "select", opcoes: [["", "Qualquer turma"], ...turmasLista.map((t) => [t.id, nomeTurma(t)])] },
      { nome: "ativo", rotulo: "Ativo", tipo: "checkbox", padrao: true },
    ];
    const salvar = (id) => (d) => api(id ? `/cupons/${id}` : "/cupons", { metodo: id ? "PUT" : "POST", corpo: { ...d, max_usos: d.max_usos || null, curso_id: d.curso_id || null, turma_id: d.turma_id || null } });
    const desc = (x) => (x.tipo === "percentual" ? `${x.valor}%` : reais(x.valor));
    const linhas = itens.map((x) => el("tr", {},
      td("Código", el("strong", { text: x.codigo })),
      td("Desconto", desc(x)),
      td("Usos", `${x.usos_confirmados}${x.usos_reservados ? ` (+${x.usos_reservados} reservados)` : ""}${x.max_usos ? ` de ${x.max_usos}` : ""}`),
      td("Validade", [x.valido_de ? `de ${dataBr(x.valido_de)} ` : "", x.valido_ate ? `até ${dataBr(x.valido_ate)}` : (x.valido_de ? "" : "sem prazo")]),
      td("Vale para", x.curso_nome || (x.turma_id ? `turma #${x.turma_id}` : "tudo")),
      td("Ativo", x.ativo ? "sim" : "não"),
      td("", el("button", { class: "btn btn-ghost", type: "button", text: "Editar", onclick: () => dialogo("Editar cupom", campos, { ...x, valor: x.tipo === "fixo" ? (x.valor / 100).toFixed(2).replace(".", ",") : x.valor, curso_id: x.curso_id || "", turma_id: x.turma_id || "", max_usos: x.max_usos || "" }, salvar(x.id)) }))));
    c.replaceChildren(
      el("div", { class: "barra-acoes" }, el("button", { class: "btn btn-primary", type: "button", text: "Novo cupom", onclick: () => dialogo("Novo cupom", campos, {}, salvar(null)) })),
      tabela(["Código", "Desconto", "Usos", "Validade", "Vale para", "Ativo", ""], linhas));
  }

  // ---------- Lista de espera ----------
  async function espera(c, filtro = {}) {
    const turmasLista = await listaTurmas();
    const sel = el("select", { id: "fil-turma" }, el("option", { value: "", text: "Todas as turmas" }), turmasLista.map((t) => el("option", { value: t.id, text: nomeTurma(t) })));
    sel.value = filtro.turma_id || "";
    const lista = el("div");
    async function carregar() {
      const { itens } = await api("/lista-espera" + (sel.value ? `?turma_id=${sel.value}` : ""));
      lista.replaceChildren(tabela(["Pessoa", "Turma", "Desde", ""], itens.map((p) => {
        const msg = `Olá, ${p.nome.split(" ")[0]}! Aqui é da Somos Cênica. Abriu uma vaga em ${p.curso} (${p.cidade_turma}, início ${dataBr(p.data_inicio)}). Ainda tem interesse?`;
        return el("tr", {},
          td("Pessoa", [el("strong", { text: p.nome }), el("div", { class: "mini", text: `${p.whatsapp} · ${p.email}` })]),
          td("Turma", `${p.curso} · ${p.cidade_turma}`),
          td("Desde", dataHora(p.criado_em)),
          td("", el("div", { class: "acoes" },
            el("a", { class: "btn btn-wa", href: `https://wa.me/55${p.whatsapp}?text=${encodeURIComponent(msg)}`, target: "_blank", rel: "noopener", text: "Chamar no WhatsApp" }),
            p.contatado_em ? el("span", { class: "mini", text: `contatado ${dataHora(p.contatado_em)}` })
              : el("button", { class: "btn btn-ghost", type: "button", text: "Marcar contatado", onclick: () => acao(`/lista-espera/${p.id}/contatado`, "Marcado.") }))));
      })));
    }
    sel.onchange = () => carregar().catch((e) => toast(e.message));
    c.replaceChildren(el("div", { class: "barra-acoes" }, el("div", { class: "campo" }, el("label", { for: "fil-turma", text: "Turma" }), sel)), lista);
    await carregar();
  }

  // ---------- Ajustes ----------
  async function ajustes(c) {
    const { config } = await api("/config");
    const campos = [
      ["desconto_pix_pct", "Desconto no Pix à vista (%)", "number"],
      ["max_parcelas", "Máximo de parcelas no cartão (sem juros)", "number"],
      ["reserva_minutos", "Minutos de reserva da vaga enquanto a pessoa paga", "number"],
      ["boleto_antecedencia_dias", "Boleto só para turmas que começam daqui a (dias)", "number"],
      ["boleto_dias_compensacao", "Dias úteis de espera pela compensação do boleto", "number"],
      ["whatsapp_escola", "WhatsApp da escola (DDI + DDD + número)", "text"],
    ];
    const form = el("form", { class: "form estreito", novalidate: true },
      el("h2", { class: "secao-titulo", text: "Regras de pagamento e reserva" }),
      campos.map(([n, r, t]) => el("div", { class: "campo" }, el("label", { for: "a-" + n, text: r }), el("input", { id: "a-" + n, name: n, type: t, value: config[n], inputmode: t === "number" ? "numeric" : null }))),
      el("button", { class: "btn btn-primary", type: "submit", text: "Salvar ajustes" }));
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const corpo = {};
      for (const [n] of campos) corpo[n] = form.elements[n].value;
      try {
        await api("/config", { metodo: "PUT", corpo });
        toast("Ajustes salvos.");
      } catch (e) {
        toast(e.message);
      }
    });
    c.replaceChildren(form);
  }

  // ---------- Início ----------
  api("/sessao").then(iniciarPainel).catch(() => mostrarLogin());
})();
