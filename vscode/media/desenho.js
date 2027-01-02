// Script do painel do desenho do fluxo: zoom e arrastar (zoom.js), seleção de bloco com as ligações
// destacadas, busca por título ou texto, e os pedidos para a extensão (ir para o JSON, conversar daqui).
(function () {
  const vscode = acquireVsCodeApi();
  const enviar = (tipo, extra) => vscode.postMessage({ tipo, ...(extra || {}) });
  const $ = (id) => document.getElementById(id);
  let selecionado = null;
  let confiavel = true;
  let achados = [];
  let atual = -1;

  const visor = window.BlipflowZoom($('area'), {
    aoClicar: (g) => selecionar(g ? g.dataset.id : null),
    aoDuploClique: (g) => { selecionar(g.dataset.id); enviar('bloco', { id: g.dataset.id }); },
  });

  function selecionar(id) {
    selecionado = id || null;
    window.BlipflowDestacar(visor.svg(), selecionado);
    $('json').disabled = !selecionado;
    $('conversar').disabled = !selecionado || !confiavel;
    enviar('selecionar', { id: selecionado });
  }

  const normal = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function buscar() {
    const svg = visor.svg();
    const q = normal($('busca').value.trim());
    achados = [];
    atual = -1;
    if (!svg) return;
    svg.querySelectorAll('g.bloco').forEach((g) => {
      const titulo = g.querySelector('title');
      const casa = !!q && normal(titulo ? titulo.textContent : g.dataset.titulo).includes(q);
      g.classList.toggle('achado', casa);
      if (casa) achados.push(g.dataset.id);
    });
    svg.classList.toggle('com-busca', !!q);
  }

  $('ajustar').addEventListener('click', () => visor.ajustar());
  $('cem').addEventListener('click', () => visor.cem());
  $('cobertura').addEventListener('click', () => enviar('cobertura'));
  $('json').addEventListener('click', () => { if (selecionado) enviar('bloco', { id: selecionado }); });
  $('conversar').addEventListener('click', () => { if (selecionado) enviar('conversar', { id: selecionado }); });
  $('busca').addEventListener('input', buscar);
  $('busca').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !achados.length) return;
    atual = (atual + (e.shiftKey ? achados.length - 1 : 1)) % achados.length;
    visor.centrar(achados[atual]);
    selecionar(achados[atual]);
  });
  document.addEventListener('keydown', (e) => {
    const g = e.target.closest && e.target.closest('g.bloco');
    if (g && e.key === 'Enter') { selecionar(g.dataset.id); enviar('bloco', { id: g.dataset.id }); }
    if (e.key === 'Escape' && e.target === document.body) selecionar(null);
  });

  let primeiro = true;
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m.guardar) vscode.setState(m.guardar); // a aba volta com a IDE
    if (m.tipo === 'erro') { $('info').textContent = m.texto; $('info').classList.add('erro'); return; }
    if (m.tipo !== 'conteudo') return;
    confiavel = m.confiavel !== false;
    $('info').textContent = m.info;
    $('info').title = m.dica || '';
    $('cobertura').disabled = !confiavel;
    $('cobertura').classList.toggle('sec', !m.cobertura);
    $('cobertura').setAttribute('aria-pressed', String(!!m.cobertura));
    $('info').classList.remove('erro');
    visor.mostrar(m.svg, { manter: !primeiro && !m.foco });
    primeiro = false;
    selecionado = m.selecionado || null;
    if (m.foco) visor.centrar(m.foco);
    selecionar(selecionado);
    buscar();
  });
  enviar('pronto');
})();
