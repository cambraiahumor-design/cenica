/* Somos Cênica · Matrículas. Um script para todas as páginas do fluxo (data-pagina no <body>). */
(function () {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const pagina = document.body.dataset.pagina;
  const params = new URLSearchParams(location.search);
  const CHAVE_LOCAL = "sc_matricula";
  let CONFIG = null;

  // ---------- Utilidades ----------
  const reais = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const dataBr = (d) => (d ? d.split("-").reverse().join("/") : "");
  function dataLonga(d) {
    if (!d) return "";
    const dt = new Date(d + "T12:00:00");
    return dt.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  }
  function periodo(t) {
    if (!t.data_fim || t.data_fim === t.data_inicio) return dataLonga(t.data_inicio);
    return `de ${dataBr(t.data_inicio).slice(0, 5)} a ${dataBr(t.data_fim)}`;
  }
  function el(tag, attrs = {}, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const f of filhos.flat()) if (f != null) e.append(f.nodeType ? f : document.createTextNode(f));
    return e;
  }

  async function api(caminho, opcoes = {}) {
    let res;
    try {
      res = await fetch("/api" + caminho, {
        method: opcoes.metodo || "GET",
        headers: opcoes.corpo ? { "content-type": "application/json" } : {},
        body: opcoes.corpo ? JSON.stringify(opcoes.corpo) : undefined,
      });
    } catch {
      const e = new Error("Sem conexão. Confira sua internet e tente de novo.");
      e.offline = true;
      throw e;
    }
    const dados = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(dados.erro || "Algo saiu do roteiro. Tente de novo em instantes.");
      Object.assign(e, dados, { status: res.status });
      throw e;
    }
    return dados;
  }

  async function config() {
    if (!CONFIG) CONFIG = await api("/config");
    return CONFIG;
  }

  function whatsappLink(texto) {
    const n = (CONFIG && CONFIG.whatsapp_escola) || "5585997041061";
    return `https://wa.me/${n}?text=${encodeURIComponent(texto)}`;
  }

  function mostrarErroCampo(form, campo, msg) {
    const input = campo && form.querySelector(`[name="${campo}"]`);
    if (input) {
      input.setAttribute("aria-invalid", "true");
      let e = input.closest(".campo, .check")?.querySelector(".erro");
      if (!e) {
        e = el("p", { class: "erro", role: "alert" });
        input.closest(".campo, .check")?.append(e);
      }
      e.textContent = msg;
      input.focus();
      return true;
    }
    return false;
  }
  function limparErros(form) {
    form.querySelectorAll("[aria-invalid]").forEach((i) => i.removeAttribute("aria-invalid"));
    form.querySelectorAll(".erro").forEach((e) => e.remove());
  }

  function ocupado(botao, sim, texto) {
    if (sim) {
      botao.dataset.texto = botao.innerHTML;
      botao.disabled = true;
      botao.textContent = texto || "Um instante...";
    } else if (botao.dataset.texto) {
      botao.disabled = false;
      botao.innerHTML = botao.dataset.texto;
    }
  }

  // Máscaras simples (o servidor valida de verdade)
  function mascaraCpf(input) {
    input.addEventListener("input", () => {
      const d = input.value.replace(/\D/g, "").slice(0, 11);
      input.value = d.replace(/^(\d{3})(\d)/, "$1.$2").replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3").replace(/\.(\d{3})(\d)/, ".$1-$2");
    });
  }
  function mascaraFone(input) {
    input.addEventListener("input", () => {
      const d = input.value.replace(/\D/g, "").slice(0, 11);
      if (d.length <= 2) input.value = d.length ? `(${d}` : "";
      else if (d.length <= 6) input.value = `(${d.slice(0, 2)}) ${d.slice(2)}`;
      else if (d.length <= 10) input.value = `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
      else input.value = `(${d.slice(0, 2)}) ${d.slice(2, 3)} ${d.slice(3, 7)}-${d.slice(7)}`;
    });
  }
  function cpfValido(v) {
    const c = v.replace(/\D/g, "");
    if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
    const dv = (b) => {
      let s = 0;
      for (let i = 0; i < b.length; i++) s += +b[i] * (b.length + 1 - i);
      const r = (s * 10) % 11;
      return r === 10 ? 0 : r;
    };
    return dv(c.slice(0, 9)) === +c[9] && dv(c.slice(0, 10)) === +c[10];
  }

  // Turnstile (proteção contra robôs), só se configurado
  let turnstileToken = null;
  async function prepararTurnstile(caixa) {
    const cfg = await config();
    if (!cfg.turnstile_site_key || !caixa) return;
    caixa.hidden = false;
    await new Promise((ok, falha) => {
      const s = el("script", { src: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", async: true });
      s.onload = ok;
      s.onerror = falha;
      document.head.append(s);
    }).catch(() => {});
    if (window.turnstile) {
      window.turnstile.render(caixa, {
        sitekey: cfg.turnstile_site_key,
        language: "pt-br",
        size: "flexible",
        callback: (t) => (turnstileToken = t),
        "expired-callback": () => (turnstileToken = null),
      });
    }
  }
  function reiniciarTurnstile() {
    turnstileToken = null;
    if (window.turnstile) window.turnstile.reset();
  }

  function resumoTurma(t, extra) {
    return el("div", { class: "resumo" },
      el("span", { class: "eyebrow", text: `${t.carga_horaria} horas · ${t.cidade}` }),
      el("h2", { text: t.curso }),
      el("p", { class: "muted", text: [periodo(t), t.agenda].filter(Boolean).join(" · ") }),
      t.local ? el("p", { class: "muted", text: t.local }) : null,
      extra || null
    );
  }

  function avisoOffline() {
    let a = $(".offline");
    const atualizar = () => {
      if (navigator.onLine) a && a.remove(), (a = null);
      else if (!a) {
        a = el("div", { class: "offline", role: "status", text: "Você está sem internet. Assim que a conexão voltar, seguimos daqui." });
        document.body.append(a);
      }
    };
    addEventListener("online", atualizar);
    addEventListener("offline", atualizar);
    atualizar();
  }

  // ---------- Catálogo ----------
  async function paginaCatalogo() {
    const grade = $("#grade");
    const filtros = $("#filtros");
    retomarReserva();
    let turmas;
    try {
      [, { turmas }] = await Promise.all([config(), api("/turmas")]);
    } catch (e) {
      grade.replaceChildren(el("div", { class: "aviso", role: "alert" }, el("p", { text: e.message }), el("button", { class: "btn btn-ghost", type: "button", onclick: () => location.reload(), text: "Tentar de novo" })));
      return;
    }
    if (!turmas.length) {
      grade.replaceChildren(el("div", { class: "aviso" },
        el("h3", { text: "As próximas turmas estão sendo preparadas." }),
        el("p", { class: "muted", text: "Fale com a gente no WhatsApp e avisamos assim que as datas abrirem." }),
        el("a", { class: "btn btn-wa", href: whatsappLink("Olá, Somos Cênica! Quero saber das próximas turmas."), target: "_blank", rel: "noopener", text: "Quero ser avisado no WhatsApp" })));
      return;
    }
    const cidades = [...new Set(turmas.map((t) => t.cidade))];
    let filtro = params.get("cidade") || "";
    function desenhar() {
      grade.replaceChildren(...turmas.filter((t) => !filtro || t.cidade === filtro).map(cardTurma));
      filtros.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cidade === filtro)));
    }
    if (cidades.length > 1) {
      filtros.hidden = false;
      filtros.replaceChildren(...["", ...cidades].map((c) =>
        el("button", { type: "button", "data-cidade": c, onclick: () => { filtro = c; desenhar(); }, text: c || "Todas as cidades" })));
    }
    desenhar();
  }

  function cardTurma(t) {
    const nivel = t.carga_horaria >= 32 ? 4 : t.carga_horaria >= 12 ? 3 : t.carga_horaria >= 8 ? 2 : 1;
    const meter = el("span", { class: "meter", "aria-hidden": "true" }, [1, 2, 3, 4].map((i) => el("i", { class: i <= nivel ? "on" : "" })));
    const ocupadas = t.vagas - t.restantes;
    const poucas = !t.lotada && t.restantes <= 5;
    const vagas = el("div", { class: "vagas" + (poucas ? " poucas" : "") },
      el("span", {}, t.lotada ? el("strong", { text: "Turma completa" }) : [el("strong", { text: `Restam ${t.restantes}` }), ` de ${t.vagas} vagas`]),
      el("div", { class: "barra", role: "img", "aria-label": `${ocupadas} de ${t.vagas} vagas ocupadas` }, el("i", { style: `width:${Math.round((ocupadas / t.vagas) * 100)}%` })));
    const botao = t.aceita_inscricao
      ? el("a", { class: "btn btn-primary btn-bloco", href: `/matricula/ficha?turma=${t.id}` }, "Quero minha vaga ", el("span", { "aria-hidden": "true", text: "→" }))
      : el("a", { class: "btn btn-ghost btn-bloco", href: `/matricula/espera?turma=${t.id}`, text: "Entrar na lista de espera" });
    return el("article", { class: "turma" + (t.lotada ? " lotada" : "") },
      el("span", { class: "horas" }, meter, `${t.carga_horaria} horas · ${t.cidade}`),
      el("h3", { text: t.curso }),
      el("div", { class: "quando" }, el("b", { text: periodo(t) }), t.agenda ? el("span", { text: t.agenda }) : null, t.local ? el("span", { text: t.local }) : null),
      el("p", { class: "preco" }, el("small", { text: "R$" }), (t.preco_centavos / 100).toLocaleString("pt-BR", { minimumFractionDigits: t.preco_centavos % 100 ? 2 : 0 })),
      vagas,
      botao);
  }

  async function retomarReserva() {
    const id = localStorage.getItem(CHAVE_LOCAL);
    if (!id) return;
    try {
      const m = await api(`/matriculas/${id}`);
      if (m.status !== "pendente") return localStorage.removeItem(CHAVE_LOCAL);
      const caixa = $("#retomar");
      caixa.replaceChildren(el("div", { class: "aviso destaque" },
        el("p", {}, el("strong", { text: `${m.primeiro_nome}, sua vaga em ${m.turma.curso} ainda está guardada.` })),
        el("a", { class: "btn btn-primary", href: `/matricula/pagamento?m=${id}`, text: "Continuar de onde parei" })));
      caixa.hidden = false;
    } catch {
      /* ignora */
    }
  }

  // ---------- Ficha ----------
  async function paginaFicha() {
    const turmaId = Number(params.get("turma"));
    const form = $("#ficha");
    const topo = $("#turma");
    let t;
    try {
      [, { turma: t }] = await Promise.all([config(), api(`/turmas/${turmaId}`)]);
    } catch (e) {
      topo.replaceChildren(el("div", { class: "aviso", role: "alert" }, el("p", { text: e.message }), el("a", { class: "btn btn-ghost", href: "/matricula/", text: "Ver turmas abertas" })));
      return;
    }
    if (!t.aceita_inscricao) {
      location.replace(`/matricula/espera?turma=${t.id}`);
      return;
    }
    let valorAtual = t.preco_centavos;
    const linhaValor = el("p", { class: "linha total" }, el("span", { text: "Investimento" }), el("span", { id: "valor", text: reais(valorAtual) }));
    const linhaPix = el("p", { class: "fine", id: "valor-pix" });
    const atualizarPix = () => {
      linhaPix.textContent = CONFIG.desconto_pix_pct > 0
        ? `No Pix à vista sai por ${reais(valorAtual - Math.round((valorAtual * CONFIG.desconto_pix_pct) / 100))} (${CONFIG.desconto_pix_pct}% de desconto). No cartão, em até ${CONFIG.max_parcelas}x sem juros.`
        : `No cartão, em até ${CONFIG.max_parcelas}x sem juros.`;
    };
    atualizarPix();
    topo.replaceChildren(resumoTurma(t, el("div", {}, linhaValor, linhaPix)));
    $("#minutos").textContent = CONFIG.reserva_minutos;
    form.hidden = false;
    mascaraCpf(form.cpf);
    mascaraFone(form.whatsapp);
    prepararTurnstile($("#turnstile"));

    // Cupom
    const msgCupom = $("#cupom-msg");
    $("#aplicar-cupom").addEventListener("click", async (ev) => {
      const codigo = form.cupom.value.trim();
      limparErros(form);
      msgCupom.textContent = "";
      if (!codigo) return mostrarErroCampo(form, "cupom", "Digite o código do cupom.");
      ocupado(ev.currentTarget, true, "...");
      try {
        const r = await api("/cupons/validar", { metodo: "POST", corpo: { turma_id: t.id, codigo } });
        valorAtual = r.valor_centavos;
        $("#valor").textContent = reais(valorAtual);
        atualizarPix();
        msgCupom.textContent = `Cupom ${r.codigo} aplicado: ${reais(r.desconto_centavos)} de desconto.`;
      } catch (e) {
        valorAtual = t.preco_centavos;
        $("#valor").textContent = reais(valorAtual);
        atualizarPix();
        mostrarErroCampo(form, "cupom", e.message);
      } finally {
        ocupado(ev.currentTarget, false);
      }
    });

    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      limparErros(form);
      const erroGeral = $("#erro-geral");
      erroGeral.hidden = true;
      const nome = form.nome.value.trim();
      if (nome.split(/\s+/).length < 2) return mostrarErroCampo(form, "nome", "Escreva seu nome completo.");
      if (!cpfValido(form.cpf.value)) return mostrarErroCampo(form, "cpf", "Esse CPF não parece válido. Confira os números.");
      if (!form.whatsapp.checkValidity() || form.whatsapp.value.replace(/\D/g, "").length < 10) return mostrarErroCampo(form, "whatsapp", "Digite o WhatsApp com DDD, por exemplo (85) 9 0000-0000.");
      if (!form.email.checkValidity() || !form.email.value) return mostrarErroCampo(form, "email", "Confira o e-mail: parece faltar alguma parte.");
      if (!form.cidade.value.trim()) return mostrarErroCampo(form, "cidade", "Conte em que cidade você mora.");
      if (!form.consentimento.checked) return mostrarErroCampo(form, "consentimento", "Para seguir, precisamos do seu aceite.");
      if (CONFIG.turnstile_site_key && !turnstileToken) {
        erroGeral.textContent = "Aguarde a verificação de segurança logo acima do botão terminar.";
        erroGeral.hidden = false;
        return;
      }
      const botao = form.querySelector("[type=submit]");
      ocupado(botao, true, "Guardando sua vaga...");
      try {
        const r = await api("/matriculas", {
          metodo: "POST",
          corpo: {
            turma_id: t.id,
            nome,
            cpf: form.cpf.value,
            whatsapp: form.whatsapp.value,
            email: form.email.value.trim(),
            cidade: form.cidade.value.trim(),
            intencao: form.intencao.value.trim(),
            cupom: form.cupom.value.trim(),
            consentimento: form.consentimento.checked,
            marketing: form.marketing.checked,
            turnstile: turnstileToken,
          },
        });
        localStorage.setItem(CHAVE_LOCAL, r.id);
        location.href = `/matricula/pagamento?m=${r.id}`;
      } catch (e) {
        ocupado(botao, false);
        reiniciarTurnstile();
        if (e.lotada) {
          erroGeral.replaceChildren(document.createTextNode(e.message + " "), el("a", { href: `/matricula/espera?turma=${t.id}`, text: "Entrar na lista de espera" }));
          erroGeral.hidden = false;
        } else if (!mostrarErroCampo(form, e.campo, e.message)) {
          erroGeral.textContent = e.message;
          erroGeral.hidden = false;
        }
      }
    });
  }

  // ---------- Pagamento ----------
  async function paginaPagamento() {
    const id = params.get("m");
    const area = $("#area");
    let m;
    let relogio = null;
    let consulta = null;
    let inicioEspera = 0;
    let diferencaRelogio = 0;
    await config().catch(() => {});

    async function carregar() {
      m = await api(`/matriculas/${id}`);
      diferencaRelogio = m.agora - Math.floor(Date.now() / 1000);
      return m;
    }

    try {
      await carregar();
    } catch (e) {
      area.replaceChildren(el("div", { class: "aviso", role: "alert" }, el("p", { text: e.message }), el("a", { class: "btn btn-ghost", href: "/matricula/", text: "Ver turmas" })));
      return;
    }
    if (m.status === "confirmada") return location.replace(`/matricula/sucesso?m=${id}`);
    if (m.status !== "pendente") return mostrarExpirada();

    $("#ola").textContent = `${m.primeiro_nome}, sua vaga está guardada`;
    iniciarRelogio();
    desenhar();

    function iniciarRelogio() {
      const caixa = $("#relogio");
      const tempo = $("#tempo");
      const boleto = m.forma_pagamento === "BOLETO";
      caixa.hidden = false;
      clearInterval(relogio);
      const tique = () => {
        const resta = m.expira_em - (Math.floor(Date.now() / 1000) + diferencaRelogio);
        if (resta <= 0) {
          clearInterval(relogio);
          verificar(true);
          return;
        }
        if (boleto || resta > 86400) {
          tempo.textContent = `até ${new Date(m.expira_em * 1000).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}`;
        } else {
          const mm = Math.floor(resta / 60);
          const ss = String(resta % 60).padStart(2, "0");
          tempo.textContent = resta >= 3600 ? `${Math.floor(mm / 60)}h${String(mm % 60).padStart(2, "0")}` : `${mm}:${ss}`;
        }
        caixa.classList.toggle("acabando", !boleto && resta < 300);
      };
      tique();
      relogio = setInterval(tique, 1000);
    }

    function desenhar() {
      const v = m.valores;
      const op = m.opcoes;
      const resumo = resumoTurma(m.turma, el("div", {},
        v.desconto_cupom_centavos ? el("p", { class: "linha" }, el("span", { text: "Cupom" }), el("span", { text: "− " + reais(v.desconto_cupom_centavos) })) : null,
        el("p", { class: "linha total" }, el("span", { text: "Investimento" }), el("span", { text: reais(v.valor_centavos) }))));

      const parcelasSel = el("select", { name: "parcelas", "aria-label": "Número de parcelas" },
        Array.from({ length: op.cartao_max_parcelas }, (_, i) => {
          const n = i + 1;
          return el("option", { value: n, text: n === 1 ? `1x de ${reais(v.valor_centavos)}` : `${n}x de ${reais(Math.round(v.valor_centavos / n))}` });
        }));
      parcelasSel.value = String(op.cartao_max_parcelas);
      const opcao = (valor, titulo, detalhe, extra, marcado) =>
        el("label", { class: "forma" },
          el("input", { type: "radio", name: "forma", value: valor, checked: marcado }),
          el("span", {}, titulo, detalhe, extra || null));

      const formas = el("fieldset", { class: "formas" },
        el("legend", { text: "Como você prefere pagar?" }),
        opcao("PIX",
          el("strong", {}, "Pix à vista", op.desconto_pix_pct > 0 ? el("span", { class: "selo", text: `${op.desconto_pix_pct}% de desconto` }) : null),
          el("span", { class: "valor", text: reais(op.pix_centavos) }),
          el("span", { class: "fine", text: " O código aparece aqui mesmo. Confirmação na hora." }), true),
        opcao("CREDIT_CARD",
          el("strong", { text: "Cartão de crédito" }),
          el("span", { class: "fine", text: op.cartao_max_parcelas > 1 ? `Em até ${op.cartao_max_parcelas}x sem juros. Você digita o cartão no ambiente seguro do Asaas, nosso parceiro de pagamentos.` : "Você digita o cartão no ambiente seguro do Asaas, nosso parceiro de pagamentos." }),
          parcelasSel),
        op.boleto
          ? opcao("BOLETO",
            el("strong", { text: "Boleto" }),
            el("span", { class: "valor", text: reais(v.valor_centavos) }),
            el("span", { class: "fine", text: ` Vence no próximo dia útil. Sua vaga fica guardada enquanto o banco confirma (até ${op.boleto_dias_compensacao} dias úteis).` }))
          : null);

      const erro = el("p", { class: "erro-geral", role: "alert", hidden: true });
      const botao = el("button", { class: "btn btn-primary btn-bloco", type: "submit", text: "Gerar Pix" });
      const atualizarBotao = () => {
        const f = formas.querySelector("input[name=forma]:checked").value;
        botao.textContent = f === "PIX" ? "Gerar Pix" : f === "BOLETO" ? "Gerar boleto" : "Continuar para o cartão";
      };
      formas.addEventListener("change", atualizarBotao);
      const form = el("form", { class: "form", novalidate: true }, formas, erro, botao,
        !op.boleto ? el("p", { class: "fine", text: `Boleto disponível só para turmas que começam daqui a ${op.boleto_antecedencia_dias} dias ou mais.` }) : null);
      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        erro.hidden = true;
        const forma = formas.querySelector("input[name=forma]:checked").value;
        ocupado(botao, true, forma === "PIX" ? "Gerando seu Pix..." : "Preparando...");
        try {
          const r = await api(`/matriculas/${id}/pagamento`, { metodo: "POST", corpo: { forma, parcelas: Number(parcelasSel.value) } });
          m.pagamento = r.pagamento;
          m.expira_em = r.expira_em;
          m.forma_pagamento = forma;
          iniciarRelogio();
          mostrarCobranca();
        } catch (e) {
          ocupado(botao, false);
          if (e.status === 409) return verificar(true);
          erro.textContent = e.message;
          erro.hidden = false;
        }
      });

      area.replaceChildren(resumo, m.pagamento ? el("div", { id: "cobranca" }) : form);
      if (m.pagamento) mostrarCobranca();
      else area.dataset.form = "1";
      window.__formPagamento = form;
    }

    function trocarForma() {
      m.pagamento = null;
      parar();
      desenhar();
    }

    function mostrarCobranca() {
      const p = m.pagamento;
      let bloco;
      if (p.forma === "PIX") {
        const copiar = el("button", { class: "btn btn-primary btn-bloco", type: "button", text: "Copiar código Pix" });
        copiar.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(p.pix_payload);
          } catch {
            const r = document.createRange();
            r.selectNodeContents($("#pix-codigo"));
            getSelection().removeAllRanges();
            getSelection().addRange(r);
            document.execCommand("copy");
          }
          copiar.textContent = "Código copiado";
          setTimeout(() => (copiar.textContent = "Copiar código Pix"), 2500);
        });
        bloco = el("div", { class: "form pix" },
          el("h2", { text: `Pix de ${reais(p.valor_centavos)}` }),
          el("ol", { class: "passos" },
            el("li", { text: "Abra o app do seu banco e escolha pagar com Pix." }),
            el("li", { text: "Use “copia e cola” com o código abaixo, ou leia o QR code." }),
            el("li", { text: "Pronto. Esta página avança sozinha quando o pagamento cair." })),
          copiar,
          el("code", { id: "pix-codigo", text: p.pix_payload }),
          p.pix_imagem ? el("img", { src: `data:image/png;base64,${p.pix_imagem}`, alt: "QR code do Pix", width: 240, height: 240 }) : null,
          el("p", { class: "esperando", role: "status", text: "Esperando o pagamento" }));
      } else if (p.forma === "CREDIT_CARD") {
        bloco = el("div", { class: "form pix" },
          el("h2", { text: p.parcelas > 1 ? `${p.parcelas}x de ${reais(Math.round(p.valor_centavos / p.parcelas))}` : `Cartão: ${reais(p.valor_centavos)}` }),
          el("p", { class: "muted", text: "O pagamento com cartão acontece no ambiente seguro do Asaas. Ele abre numa nova aba; depois de pagar, volte para esta." }),
          el("a", { class: "btn btn-primary btn-bloco", href: p.invoice_url, target: "_blank", rel: "noopener", text: "Pagar com cartão" }),
          el("p", { class: "esperando", role: "status", text: "Esperando a confirmação do cartão" }));
      } else {
        bloco = el("div", { class: "form pix" },
          el("h2", { text: `Boleto de ${reais(p.valor_centavos)}` }),
          el("p", { class: "muted", text: `Vence em ${dataBr(p.vencimento)}. Quando o banco confirmar, você recebe a confirmação por e-mail. Sua vaga fica guardada até lá.` }),
          el("a", { class: "btn btn-primary btn-bloco", href: p.boleto_url || p.invoice_url, target: "_blank", rel: "noopener", text: "Abrir boleto" }),
          el("p", { class: "esperando", role: "status", text: "Esperando a compensação do boleto" }));
      }
      bloco.append(el("button", { class: "link", type: "button", onclick: trocarForma, text: "Prefiro outra forma de pagamento" }));
      area.replaceChildren(area.firstChild, bloco);
      inicioEspera = Date.now();
      agendar();
    }

    function parar() {
      clearTimeout(consulta);
      consulta = null;
    }
    function agendar() {
      parar();
      const esperando = Date.now() - inicioEspera;
      const intervalo = m.pagamento && m.pagamento.forma === "BOLETO" ? 60000 : esperando < 120000 ? 4000 : 10000;
      consulta = setTimeout(() => verificar(false), intervalo);
    }
    async function verificar(forcar) {
      if (!forcar && document.visibilityState === "hidden") return agendar();
      try {
        await carregar();
      } catch {
        return agendar();
      }
      if (m.status === "confirmada") {
        parar();
        clearInterval(relogio);
        return location.replace(`/matricula/sucesso?m=${id}`);
      }
      if (m.status !== "pendente") return mostrarExpirada();
      if (m.pagamento) agendar();
    }
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && m && m.status === "pendente" && m.pagamento) verificar(true);
    });

    function mostrarExpirada() {
      parar();
      clearInterval(relogio);
      localStorage.removeItem(CHAVE_LOCAL);
      $("#relogio").hidden = true;
      $("#ola").textContent = m.status === "cancelada" ? "Essa inscrição foi cancelada" : "O tempo de reserva terminou";
      const turmaId = m.turma.id;
      area.replaceChildren(el("div", { class: "aviso destaque" },
        el("p", { text: m.status === "cancelada" ? "Se tiver alguma dúvida, fale com a gente no WhatsApp." : "A vaga voltou para a turma. Se ainda houver lugar, você pode fazer a inscrição de novo agora." }),
        el("p", { class: "fine", text: "Se você já pagou, fique tranquilo: o pagamento não se perde. Fale com a gente no WhatsApp e resolvemos." }),
        el("div", { class: "stack" },
          m.status !== "cancelada" ? el("a", { class: "btn btn-primary", href: `/matricula/ficha?turma=${turmaId}`, text: "Fazer a inscrição de novo" }) : null,
          el("a", { class: "btn btn-ghost", href: whatsappLink(`Olá, Somos Cênica! Sou ${m.primeiro_nome} e tive um problema com minha inscrição em ${m.turma.curso}.`), target: "_blank", rel: "noopener", text: "Falar no WhatsApp" }))));
    }
  }

  // ---------- Sucesso ----------
  async function paginaSucesso() {
    const id = params.get("m");
    const titulo = $("#titulo");
    const lede = $("#lede");
    const acoes = $("#acoes");
    const detalhes = $("#detalhes");
    await config().catch(() => {});
    let m;
    try {
      m = await api(`/matriculas/${id}`);
    } catch (e) {
      lede.textContent = e.message;
      return;
    }
    if (m.status === "pendente" && !m.sem_vaga) {
      titulo.textContent = "Quase lá";
      lede.textContent = "Estamos esperando a confirmação do pagamento. Esta página atualiza sozinha.";
      setTimeout(() => location.reload(), 6000);
      return;
    }
    if (m.sem_vaga) {
      titulo.textContent = "Recebemos seu pagamento";
      lede.textContent = "Ele chegou depois que o tempo de reserva terminou e a turma já estava completa. Fale com a gente no WhatsApp: vamos resolver com cuidado, com estorno ou prioridade na próxima turma.";
      acoes.replaceChildren(el("a", { class: "btn btn-wa", href: whatsappLink(`Olá, Somos Cênica! Sou ${m.primeiro_nome}. Paguei minha inscrição em ${m.turma.curso}, mas a turma já estava completa.`), target: "_blank", rel: "noopener", text: "Falar no WhatsApp" }));
      return;
    }
    if (m.status !== "confirmada") return location.replace(`/matricula/pagamento?m=${id}`);
    localStorage.removeItem(CHAVE_LOCAL);
    $("#selo").hidden = false;
    titulo.replaceChildren(`${m.primeiro_nome}, sua vaga está `, el("em", { text: "garantida" }), ".");
    lede.textContent = `Enviamos os detalhes para ${m.email_mascarado}. Se não aparecer, espie a caixa de promoções ou spam.`;
    acoes.replaceChildren(
      el("a", { class: "btn btn-wa", href: m.whatsapp_link, target: "_blank", rel: "noopener", text: "Avisar a escola no WhatsApp" }),
      el("a", { class: "btn btn-ghost", href: "/", text: "Voltar para o site" }));
    detalhes.replaceChildren(resumoTurma(m.turma, el("p", { class: "linha total" }, el("span", { text: m.parcelas > 1 ? `Pago em ${m.parcelas}x no cartão` : "Pago" }), el("span", { text: reais(m.valores.valor_pago_centavos ?? m.valores.valor_centavos) }))),
      el("div", { class: "aviso" },
        el("h3", { text: "Antes do primeiro encontro" }),
        el("p", { class: "muted", text: "Venha com roupa confortável, que deixe você se mover. Não precisa saber nada de teatro: aqui ninguém está sendo avaliado." })));
    detalhes.hidden = false;
  }

  // ---------- Lista de espera ----------
  async function paginaEspera() {
    const turmaId = Number(params.get("turma"));
    const form = $("#espera");
    const topo = $("#turma");
    let t;
    try {
      [, { turma: t }] = await Promise.all([config(), api(`/turmas/${turmaId}`)]);
    } catch (e) {
      topo.replaceChildren(el("div", { class: "aviso", role: "alert" }, el("p", { text: e.message }), el("a", { class: "btn btn-ghost", href: "/matricula/", text: "Ver turmas" })));
      return;
    }
    if (t.aceita_inscricao) {
      topo.replaceChildren(resumoTurma(t), el("div", { class: "aviso ok" }, el("p", { text: "Boa notícia: abriu vaga nessa turma." }), el("a", { class: "btn btn-primary", href: `/matricula/ficha?turma=${t.id}`, text: "Quero minha vaga" })));
      return;
    }
    topo.replaceChildren(resumoTurma(t));
    form.hidden = false;
    mascaraFone(form.whatsapp);
    prepararTurnstile($("#turnstile"));
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      limparErros(form);
      const erroGeral = $("#erro-geral");
      erroGeral.hidden = true;
      if (!form.nome.value.trim()) return mostrarErroCampo(form, "nome", "Conte como você se chama.");
      if (form.whatsapp.value.replace(/\D/g, "").length < 10) return mostrarErroCampo(form, "whatsapp", "Digite o WhatsApp com DDD.");
      if (!form.email.checkValidity() || !form.email.value) return mostrarErroCampo(form, "email", "Confira o e-mail.");
      if (!form.consentimento.checked) return mostrarErroCampo(form, "consentimento", "Para seguir, precisamos do seu aceite.");
      const botao = form.querySelector("[type=submit]");
      ocupado(botao, true, "Enviando...");
      try {
        await api("/lista-espera", { metodo: "POST", corpo: { turma_id: t.id, nome: form.nome.value.trim(), email: form.email.value.trim(), whatsapp: form.whatsapp.value, consentimento: true, turnstile: turnstileToken } });
        form.replaceChildren(el("div", { class: "aviso ok", role: "status" },
          el("h3", { text: "Pronto, seu nome está na lista." }),
          el("p", { class: "muted", text: "Se uma vaga abrir ou uma nova turma for marcada, a gente chama você no WhatsApp." }),
          el("a", { class: "btn btn-ghost", href: "/matricula/", text: "Ver outras turmas" })));
      } catch (e) {
        ocupado(botao, false);
        reiniciarTurnstile();
        if (!mostrarErroCampo(form, e.campo, e.message)) {
          erroGeral.textContent = e.message;
          erroGeral.hidden = false;
        }
      }
    });
  }

  // ---------- Início ----------
  avisoOffline();
  if ("serviceWorker" in navigator) {
    addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
  }
  ({ catalogo: paginaCatalogo, ficha: paginaFicha, pagamento: paginaPagamento, sucesso: paginaSucesso, espera: paginaEspera }[pagina] || (() => {}))();
})();
