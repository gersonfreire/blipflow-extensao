// Script do painel do roteiro do bot DEV: índice das partes e passos, o passo escolhido com o texto do
// roteiro, os comandos (com o botão de cada tipo) e as saídas esperadas, as marcas de cada passo e de cada
// linha da tabela de resultados, e a tabela montada. Os comandos são achados pela extensão pela posição
// (passo, trecho, índice); o painel nunca manda o texto de um comando.
(function () {
  const vscode = acquireVsCodeApi();
  const enviar = (tipo, extra) => vscode.postMessage({ tipo, ...(extra || {}) });
  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs, ...filhos) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos) if (f) e.append(f);
    return e;
  };

  const ROTULO = { pendente: 'sem resposta', ok: 'ok', falhou: 'falhou', 'nao-feito': 'não feito' };
  const ICONE = { pendente: '○', ok: '✓', falhou: '✗', 'nao-feito': '–' };
  let dados = null;
  let atual = (vscode.getState() || {}).passo || null;

  const passos = () => (dados ? dados.partes.flatMap((p) => p.passos.map((s) => ({ ...s, parte: p }))) : []);
  const marcaDe = (alvo, id) => (dados.estado[alvo === 'passo' ? 'passos' : 'resultados'][id]) || { estado: 'pendente' };

  function contagem(c) {
    $('contagem').textContent = `Resultados: ${c.ok} ok · ${c.falhou} com falha · ${c.naoFeito} não feito · ${c.pendente} sem resposta (de ${c.total})`;
  }

  function indice() {
    const nav = $('indice');
    nav.replaceChildren();
    for (const p of dados.partes) {
      nav.append(el('div', { class: 'parte', text: p.titulo }));
      for (const s of p.passos) {
        const m = marcaDe('passo', s.id);
        nav.append(el('a', {
          href: '#', class: `item-passo ${m.estado}${s.id === atual ? ' atual' : ''}`, title: ROTULO[m.estado],
          onclick: (e) => { e.preventDefault(); mostrar(s.id); },
        }, el('span', { class: 'icone', text: ICONE[m.estado] }), `${/^\d/.test(s.id) && s.id !== p.id ? `${s.id} ` : ''}${s.titulo}`));
      }
    }
  }

  // Botões de estado e observação, para um passo ou uma linha de resultado.
  function marcador(alvo, id) {
    const m = marcaDe(alvo, id);
    const caixa = el('div', { class: 'marcador' });
    const obs = el('textarea', { rows: 2, placeholder: alvo === 'passo' ? 'Observação do passo (opcional)' : 'O que você viu (vai para a tabela)' });
    obs.value = m.obs || '';
    const salvar = (estado) => {
      const marca = { estado, obs: obs.value };
      dados.estado[alvo === 'passo' ? 'passos' : 'resultados'][id] = marca;
      enviar('marcar', { alvo, id, ...marca });
      desenharBotoes(estado);
      if (alvo === 'passo') indice();
    };
    const botoes = el('div', { class: 'estados' });
    const desenharBotoes = (estado) => {
      botoes.replaceChildren(...['ok', 'falhou', 'nao-feito'].map((e) => el('button', {
        class: `sec estado-${e}${estado === e ? ' escolhido' : ''}`, text: `${ICONE[e]} ${ROTULO[e]}`,
        onclick: () => salvar(estado === e ? 'pendente' : e),
      })));
    };
    desenharBotoes(m.estado);
    obs.addEventListener('change', () => salvar(marcaDe(alvo, id).estado));
    caixa.append(botoes, obs);
    return caixa;
  }

  function trechos(passoId, lista, comBotoes) {
    const out = [];
    lista.forEach((t, ti) => {
      if (t.tipo === 'texto') { const d = el('div', { class: 'texto-roteiro' }); d.innerHTML = t.html; out.push(d); return; }
      if (t.tipo === 'esperado') { out.push(el('details', { class: 'esperado', open: true }, el('summary', { text: 'Saída esperada (no simulador)' }), el('pre', { text: t.texto }))); return; }
      const bloco = el('div', { class: 'bloco-comandos' });
      t.comandos.forEach((c, ci) => {
        const botao = !comBotoes ? null
          : c.tipo === 'leitura' ? el('button', { text: 'Rodar', title: 'Manda ao terminal e aperta Enter', onclick: () => enviar('rodar', { passo: passoId, trecho: ti, indice: ci }) })
            : c.tipo === 'editar' ? el('button', { class: 'sec', text: 'Pôr no terminal', title: c.motivo, onclick: () => enviar('rodar', { passo: passoId, trecho: ti, indice: ci }) })
              : c.tipo === 'gravacao' ? el('button', { class: 'grava', text: 'Gravar…', title: c.motivo, onclick: () => enviar('rodar', { passo: passoId, trecho: ti, indice: ci }) })
                : el('span', { class: 'nota', text: 'o painel já fez', title: c.motivo });
        bloco.append(el('div', { class: `linha-comando ${c.tipo}${c.extra ? ' extra' : ''}` }, el('code', { text: c.linha, title: c.motivo || '' }), botao));
      });
      const rodaveis = t.comandos.filter((c) => c.tipo === 'leitura').length;
      const soLeitura = t.comandos.every((c) => c.tipo === 'leitura' || c.tipo === 'preparo');
      if (comBotoes && soLeitura && rodaveis > 1) bloco.append(el('button', { class: 'sec bloco', text: `Rodar as ${rodaveis} linhas`, onclick: () => enviar('rodarBloco', { passo: passoId, trecho: ti }) }));
      out.push(bloco);
    });
    return out;
  }

  function mostrar(id) {
    const lista = passos();
    const i = Math.max(0, lista.findIndex((s) => s.id === id));
    const s = lista[i];
    if (!s) return;
    atual = s.id;
    vscode.setState({ passo: atual });
    indice();
    const main = $('passo');
    main.replaceChildren();
    main.append(el('div', { class: 'parte-titulo nota', text: s.parte.titulo }));
    main.append(el('h2', { text: `${s.id === s.parte.id ? '' : `${s.id} `}${s.titulo}` }));
    if (s.parte.intro.length && s.parte.passos[0].id === s.id) main.append(el('div', { class: 'intro-parte' }, ...trechos(s.id, s.parte.intro, false)));
    main.append(...trechos(s.id, s.trechos, true));
    if (s.resultados.length) {
      main.append(el('h3', { text: 'Linhas da tabela de resultados' }));
      for (const n of s.resultados) {
        const r = dados.resultados.find((x) => x.n === n);
        if (!r) continue;
        const sup = el('div', { class: 'nota' });
        sup.innerHTML = `${r.onde ? `Onde: ${escapar(r.onde)} · ` : ''}O blipflow supõe: ${codigo(r.supoe) || '(nada)'}`;
        main.append(el('div', { class: 'resultado' }, el('div', { class: 'ponto' }, el('strong', { text: `${n}. ` }), spanCodigo(r.ponto)), sup, marcador('resultado', String(n))));
      }
    }
    main.append(el('h3', { text: 'Este passo' }), marcador('passo', s.id));
    main.append(el('div', { class: 'navegar' },
      el('button', { class: 'sec', text: '← Anterior', disabled: i === 0, onclick: () => mostrar(lista[i - 1].id) }),
      el('button', { class: 'sec', text: 'Próximo →', disabled: i === lista.length - 1, onclick: () => mostrar(lista[i + 1].id) })));
    main.scrollTop = 0;
  }

  const escapar = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const codigo = (s) => escapar(s).replace(/`([^`]+)`/g, '<code>$1</code>');
  const spanCodigo = (s) => { const sp = el('span'); sp.innerHTML = codigo(s); return sp; };

  function tabela(md) {
    const main = $('passo');
    main.replaceChildren(
      el('h2', { text: 'Tabela de resultados' }),
      el('p', { class: 'nota', text: 'Pronta para colar no canal ou num card de teste. Ela traz o nome do bot e o que você escreveu nas observações: mande só para a equipe.' }),
      el('div', {}, el('button', { text: 'Copiar', onclick: () => enviar('copiar') }), el('button', { class: 'sec', text: 'Salvar em teste-dev/resultados.md', onclick: () => enviar('salvar') }),
        el('button', { class: 'sec', text: 'Voltar ao passo', onclick: () => mostrar(atual) })),
      el('pre', { class: 'tabela-md', text: md }));
  }

  $('terminal').addEventListener('click', () => enviar('terminal'));
  $('tabela').addEventListener('click', () => enviar('tabela'));
  $('recarregar').addEventListener('click', () => enviar('recarregar'));

  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m.tipo === 'roteiro') {
      dados = m;
      $('bot').textContent = `Bot DEV: ${m.bot}`;
      $('bot').title = `Repositório: ${m.repo}`;
      contagem(m.contagem);
      $('avisos').replaceChildren(...(m.problemas.length ? [el('div', { class: 'erro', text: `O roteiro mudou de forma e o painel pode estar incompleto: ${m.problemas.join('; ')}.` })] : []));
      mostrar(atual && passos().some((s) => s.id === atual) ? atual : passos()[0].id);
    } else if (m.tipo === 'contagem') {
      dados.estado = m.estado;
      contagem(m.contagem);
    } else if (m.tipo === 'tabela') tabela(m.md);
  });
  enviar('pronto');
})();
