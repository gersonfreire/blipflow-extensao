// Tabela dos textos do bot: busca, filtro e edição, e a conferência da planilha revisada. Quem lê, confere e troca é a extensão. Os textos entram só por
// textContent e value, nunca como HTML.
(function () {
  const vscode = acquireVsCodeApi();
  const enviar = (tipo, extra) => vscode.postMessage({ tipo, ...(extra || {}) });
  const $ = (id) => document.getElementById(id);
  const novo = (tag, o = {}, ...filhos) => { const e = Object.assign(document.createElement(tag), o); e.append(...filhos); return e; };
  let itens = [];
  const rascunhos = new Map(); // id -> { de, para, avisos }: o que a pessoa escreveu e não aplicou
  const linhas = new Map(); // id -> { tr, area, avisos, botoes, tamanho, item }

  // Solta todas, mede todas e só então escreve: uma a uma, a página refaria o desenho a cada linha.
  const alturas = (areas) => {
    for (const a of areas) a.style.height = 'auto';
    const medidas = areas.map((a) => a.scrollHeight);
    areas.forEach((a, i) => { a.style.height = `${medidas[i] + 2}px`; });
  };
  const altura = (area) => alturas([area]);
  const contar = (t) => [...t.replace(/\{\{\s*[^{}]+?\s*\}\}/g, '')].length;

  function desenharEstado(id) {
    const l = linhas.get(id); if (!l) return;
    const r = rascunhos.get(id); const { item } = l;
    const n = r ? contar(r.para) : item.tamanho;
    l.tamanho.textContent = !item.editavel ? '' : item.limite ? `${n} de ${item.limite}` : String(n);
    l.tamanho.classList.toggle('passou', !!item.limite && n > item.limite);
    const avisos = r ? r.avisos : item.avisos;
    const mudou = !!r && r.de !== item.texto;
    l.avisos.replaceChildren(...[...(mudou ? [{ texto: 'este texto mudou no fluxo enquanto você escrevia; descarte para ver o atual' }] : []), ...avisos].map((a) => {
      const li = novo('li', { textContent: a.texto });
      if (a.caminho) li.append(' ', novo('a', { href: '#', className: 'uso', textContent: a.tipo === 'script' ? 'ver o script' : 'ver a condição', title: 'Mostra no fluxo' }));
      if (a.caminho) li.lastChild.dataset.indice = avisos.indexOf(a);
      return li;
    }));
    l.botoes.hidden = !r;
    l.aplicar.textContent = r && r.avisos.length ? 'Aplicar mesmo assim' : 'Aplicar';
    l.aplicar.disabled = mudou;
    l.tr.classList.toggle('editando', !!r);
  }

  function linha(item) {
    const tr = novo('tr'); tr.dataset.id = item.id;
    const bloco = novo('td', { className: 'do-bloco' }, novo('a', { href: '#', className: 'bloco', textContent: item.bloco, title: 'Mostra o bloco no JSON e na árvore' }),
      ...(item.semCaminho ? [novo('div', { className: 'nota', textContent: 'sem caminho até ele' })] : []), novo('div', { className: 'nota' }, novo('a', { href: '#', className: 'desenho', textContent: 'no desenho' })));
    const tipo = novo('td', {}, novo('a', { href: '#', className: 'texto', textContent: item.tipo, title: 'Mostra este texto no JSON' }));
    const avisos = novo('ul', { className: 'avisos-texto' }); const tamanho = novo('td', { className: 'tamanho' });
    const aplicar = novo('button', { className: 'aplicar', title: 'Troca no editor do fluxo, sem salvar (Ctrl+Enter)' });
    const botoes = novo('div', { className: 'botoes', hidden: true }, aplicar, novo('button', { className: 'sec descartar', textContent: 'Descartar', title: 'Volta ao texto do fluxo (Esc)' }));
    const r = rascunhos.get(item.id);
    let area = null;
    if (item.editavel) {
      area = novo('textarea', { rows: 1, value: r ? r.para : item.texto, spellcheck: true }); area.lang = 'pt-BR';
      area.setAttribute('aria-label', `${item.tipo} de ${item.bloco}`);
    }
    const texto = novo('td', {}, area || novo('div', {}, novo('code', { textContent: item.texto }), novo('div', { className: 'nota', textContent: item.motivo })), avisos, botoes);
    tr.append(bloco, tipo, texto, tamanho);
    linhas.set(item.id, { tr, area, avisos, botoes, aplicar, tamanho, item });
    return tr;
  }

  function filtrar() {
    const q = $('busca').value.trim().toLowerCase(); const b = $('bloco').value; const so = $('soAvisos').checked; let n = 0;
    for (const [id, l] of linhas) {
      const r = rascunhos.get(id);
      const casa = (!b || l.item.blocoId === b) && (!q || `${l.item.bloco}\n${r ? r.para : l.item.texto}\n${l.item.tipo}`.toLowerCase().includes(q)) && (!so || (r ? r.avisos : l.item.avisos).length > 0);
      // Uma linha em edição não some no meio.
      l.tr.hidden = !casa && !r; if (!l.tr.hidden) n++;
    }
    $('vazio').hidden = n > 0;
    alturas([...linhas.values()].filter((l) => l.area && !l.tr.hidden && !l.area.style.height).map((l) => l.area));
  }

  function mostrar() {
    const foco = document.activeElement && document.activeElement.tagName === 'TEXTAREA' ? document.activeElement : null;
    const volta = foco && { id: foco.closest('tr').dataset.id, ini: foco.selectionStart, fim: foco.selectionEnd }; const rolagem = window.scrollY;
    linhas.clear();
    for (const id of [...rascunhos.keys()]) if (!itens.some((x) => x.id === id)) rascunhos.delete(id);
    $('linhas').replaceChildren(...itens.map(linha));
    const atual = $('bloco').value; const blocos = new Map(itens.map((x) => [x.blocoId, x.bloco]));
    $('bloco').replaceChildren(novo('option', { value: '', textContent: 'Todos os blocos' }), ...[...blocos].map(([value, textContent]) => novo('option', { value, textContent })));
    if (blocos.has(atual)) $('bloco').value = atual;
    for (const id of linhas.keys()) desenharEstado(id);
    filtrar();
    const l = volta && linhas.get(volta.id);
    if (l && l.area) { l.area.focus({ preventScroll: true }); l.area.setSelectionRange(volta.ini, volta.fim); }
    window.scrollTo(0, rolagem);
  }

  // ---- a planilha revisada ----

  let mudancas = [];
  const escolhas = new Map(); // id e texto de agora -> marcada ou não, quando a pessoa mexeu
  const chave = (m) => `${m.id}\n${m.de}`;
  // Sem risco, a linha já vem marcada; com conflito ou aviso, quem decide é a pessoa.
  const marcada = (m) => escolhas.get(chave(m)) ?? (!m.conflito && !m.avisos.length);

  // Um texto com o trecho que difere do outro em destaque, de palavra em palavra.
  function comDestaque(texto, outro) {
    const a = texto.split(/(\s+)/); const b = outro.split(/(\s+)/); let i = 0; let f = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    while (f < a.length - i && f < b.length - i && a[a.length - 1 - f] === b[b.length - 1 - f]) f++;
    const meio = a.slice(i, a.length - f).join('');
    return novo('div', { className: 'texto-puro' }, a.slice(0, i).join(''), ...(meio ? [novo('mark', { textContent: meio })] : []), a.slice(a.length - f).join(''));
  }

  function contarMarcadas() {
    const n = mudancas.filter(marcada).length;
    $('aplicarPlanilha').textContent = n === 1 ? 'Aplicar 1 texto' : `Aplicar ${n} textos`;
    $('aplicarPlanilha').disabled = n === 0;
  }

  function linhaDaMudanca(m, i) {
    const caixa = novo('input', { type: 'checkbox', checked: marcada(m) }); caixa.dataset.mudanca = i;
    caixa.setAttribute('aria-label', `Aplicar o texto novo de ${m.bloco}, linha ${m.linha}`);
    const aviso = (a, k) => {
      const li = novo('li', { textContent: a.texto });
      if (a.caminho) { const uso = novo('a', { href: '#', className: 'uso', textContent: a.tipo === 'script' ? 'ver o script' : 'ver a condição', title: 'Mostra no fluxo' }); uso.dataset.indice = k; li.append(' ', uso); }
      return li;
    };
    const tr = novo('tr', {}, novo('td', {}, caixa),
      novo('td', {}, novo('a', { href: '#', className: 'bloco', textContent: m.bloco, title: 'Mostra o bloco no JSON e na árvore' }), novo('div', { className: 'nota', textContent: `${m.tipo} · linha ${m.linha}` })),
      novo('td', {}, comDestaque(m.de, m.para), ...(m.conflito ? [novo('div', { className: 'conflito' }, 'Conflito: este texto mudou no fluxo depois da exportação. Quem revisou viu:', novo('div', { className: 'texto-puro', textContent: m.naPlanilha }))] : [])),
      novo('td', {}, comDestaque(m.para, m.de), novo('ul', { className: 'avisos-texto' }, ...m.avisos.map(aviso))));
    tr.dataset.id = m.id; tr.dataset.mudanca = i;
    return tr;
  }

  function mostrarPlanilha({ nome, lida, resumo }) {
    const abria = $('planilha').hidden;
    $('planilha').hidden = !lida; $('tabela').hidden = !!lida; $('filtros').hidden = !!lida;
    mudancas = lida ? lida.mudancas : [];
    if (!lida) { escolhas.clear(); filtrar(); return; }
    $('tituloDaPlanilha').textContent = `Planilha: ${nome}`; $('resumoDaPlanilha').textContent = resumo;
    $('problemas').replaceChildren(...[...lida.avisos, ...lida.problemas.map((p) => p.texto)].map((textContent) => novo('li', { textContent })));
    $('mudancas').replaceChildren(...mudancas.map(linhaDaMudanca));
    $('tabelaDaPlanilha').hidden = $('aplicarPlanilha').hidden = !mudancas.length;
    contarMarcadas();
    if (abria) window.scrollTo(0, 0);
  }

  const relogios = new Map();
  function aplicar(id) {
    const r = rascunhos.get(id); const l = linhas.get(id);
    // aceitar: só quando os avisos do texto de agora já estão na tela.
    if (r && l && !l.aplicar.disabled) enviar('aplicar', { id, de: r.de, para: r.para, aceitar: r.avisos.length > 0 && r.conferido === r.para });
  }
  function descartar(id) { const l = linhas.get(id); rascunhos.delete(id); if (l && l.area) { l.area.value = l.item.texto; altura(l.area); } desenharEstado(id); }

  document.addEventListener('input', (e) => {
    if (e.target.id === 'busca' || e.target.id === 'bloco' || e.target.id === 'soAvisos') { filtrar(); return; }
    if (e.target.type === 'checkbox') { escolhas.set(chave(mudancas[e.target.dataset.mudanca]), e.target.checked); contarMarcadas(); return; }
    if (e.target.tagName !== 'TEXTAREA') return;
    const id = e.target.closest('tr').dataset.id; const { item } = linhas.get(id); const para = e.target.value;
    altura(e.target);
    const antes = rascunhos.get(id);
    if (para === item.texto) rascunhos.delete(id); else rascunhos.set(id, { de: antes ? antes.de : item.texto, para, avisos: antes ? antes.avisos : [], conferido: null });
    desenharEstado(id);
    clearTimeout(relogios.get(id));
    if (rascunhos.has(id)) relogios.set(id, setTimeout(() => enviar('conferir', { id, para }), 200));
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName !== 'TEXTAREA') return;
    const { id } = e.target.closest('tr').dataset;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); aplicar(id); }
    if (e.key === 'Escape') descartar(id);
  });
  document.addEventListener('click', (e) => {
    if (['desfazer', 'exportar', 'importar', 'fecharPlanilha'].includes(e.target.id)) { enviar(e.target.id); return; }
    if (e.target.id === 'aplicarPlanilha') { enviar('aplicarPlanilha', { trocas: mudancas.filter(marcada).map(({ id, de, para }) => ({ id, de, para })) }); return; }
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const { id } = tr.dataset; const c = e.target.classList;
    if (e.target.tagName === 'A') e.preventDefault();
    if (c.contains('aplicar')) aplicar(id);
    else if (c.contains('descartar')) descartar(id);
    else if (c.contains('uso')) enviar('uso', { id, para: tr.dataset.mudanca ? mudancas[tr.dataset.mudanca].para : rascunhos.get(id).para, indice: Number(e.target.dataset.indice) });
    else for (const t of ['bloco', 'texto', 'desenho']) if (c.contains(t)) enviar(t, { id });
  });
  // A largura muda com a janela e com a barra de rolagem: as alturas acompanham, e o cabeçalho fica logo abaixo da barra.
  let largura = 0;
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--altura-da-barra', `${document.querySelector('.barra').offsetHeight}px`);
    const agora = $('linhas').offsetWidth;
    if (agora === largura) return;
    largura = agora;
    // Escondida pela planilha, a tabela não tem medida; quando volta, as alturas são refeitas.
    if (!agora) return;
    const comArea = [...linhas.values()].filter((l) => l.area);
    for (const l of comArea) l.area.style.height = '';
    alturas(comArea.filter((l) => !l.tr.hidden).map((l) => l.area));
  }).observe($('linhas').parentElement);

  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m.guardar) vscode.setState(m.guardar); // a aba volta com a IDE
    if (m.tipo === 'erro') { $('info').textContent = m.texto; $('info').classList.add('erro'); return; }
    if (m.tipo === 'avisos') {
      const r = rascunhos.get(m.id);
      if (r && r.para === m.para) { r.avisos = m.avisos; r.conferido = m.para; desenharEstado(m.id); }
      return;
    }
    if (m.tipo === 'aplicado') { rascunhos.delete(m.id); return; }
    if (m.tipo === 'planilha') { mostrarPlanilha(m); return; }
    if (m.tipo !== 'conteudo') return;
    itens = m.itens;
    $('info').textContent = m.info; $('info').classList.remove('erro');
    $('desfazer').disabled = !m.desfazer;
    mostrar();
  });
  enviar('pronto');
})();
