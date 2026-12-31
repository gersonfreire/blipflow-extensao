// Script do editor do subbot: cada campo alterado vira uma edição que a extensão aplica no .subbot.json
// (e que dá para desfazer); a pré-visualização usa o visor de zoom.js. O formulário é refeito a cada
// estado novo, guardando o foco, o texto que ainda não foi enviado e a rolagem.
(function () {
  const vscode = acquireVsCodeApi();
  const enviar = (tipo, extra) => vscode.postMessage({ tipo, ...(extra || {}) });
  const $ = (id) => document.getElementById(id);
  const form = $('formulario');
  let primeiro = true;

  const visor = window.BlipflowZoom($('area'), {
    aoClicar: (g) => { if (g) abrirNoFormulario(g.dataset.titulo); window.BlipflowDestacar(visor.svg(), g ? g.dataset.id : null); },
    aoDuploClique: (g) => abrirNoFormulario(g.dataset.titulo),
  });

  const editar = (edicao) => enviar('edicao', { edicao });
  const caminho = (el) => JSON.parse(el.dataset.campo);

  function abertos() {
    return [...form.querySelectorAll('details.bloco-form')].filter((d) => d.open).map((d) => Number(d.dataset.indice));
  }

  function abrirNoFormulario(titulo) {
    const d = [...form.querySelectorAll('details.bloco-form')].find((x) => x.dataset.titulo === titulo);
    if (!d) return;
    d.open = true;
    d.scrollIntoView({ block: 'start', behavior: 'smooth' });
    d.classList.add('destacado');
    setTimeout(() => d.classList.remove('destacado'), 1500);
    enviar('abertos', { abertos: abertos() });
  }

  // Identifica um campo para achar o mesmo depois de refazer o formulário.
  const CHAVES = ['campo', 'renomear', 'opcao', 'origem', 'redirecionar'];
  const chaveDe = (el) => { for (const k of CHAVES) if (el && el.dataset && el.dataset[k] !== undefined) return [k, el.dataset[k]]; return null; };

  function mostrarFormulario(html) {
    const ativo = document.activeElement;
    const chave = chaveDe(ativo);
    const texto = ativo && (ativo.tagName === 'INPUT' || ativo.tagName === 'TEXTAREA') ? { valor: ativo.value, mudou: ativo.value !== ativo.defaultValue, ini: ativo.selectionStart, fim: ativo.selectionEnd } : null;
    const rolagem = form.scrollTop;
    form.innerHTML = html;
    form.scrollTop = rolagem;
    if (!chave) return;
    const novo = [...form.querySelectorAll(`[data-${chave[0]}]`)].find((el) => el.dataset[chave[0]] === chave[1]);
    if (!novo) return;
    novo.focus({ preventScroll: true });
    if (texto && (novo.tagName === 'INPUT' || novo.tagName === 'TEXTAREA')) {
      if (texto.mudou) novo.value = texto.valor; // o que a pessoa digitava e ainda não foi enviado
      try { novo.setSelectionRange(texto.ini, texto.fim); } catch { /* campo sem seleção */ }
    }
  }

  form.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.renomear !== undefined) return editar({ op: 'renomear', indice: Number(el.dataset.renomear), titulo: el.value });
    if (el.dataset.opcao !== undefined) { const o = JSON.parse(el.dataset.opcao); return editar({ op: 'opcao', indice: o.indice, valor: o.valor, para: el.value }); }
    if (el.dataset.origem !== undefined) return editar({ op: 'origem', caminho: JSON.parse(el.dataset.origem), origem: el.value });
    if (el.dataset.redirecionar !== undefined) { if (el.value !== '__bloco') editar({ op: 'redirecionar', indice: Number(el.dataset.redirecionar), valor: el.value }); return; }
    if (el.dataset.campo === undefined) return;
    if (el.dataset.op === 'json') {
      if (el.classList.contains('invalido')) return; // o aviso já está no campo; nada é gravado
      return editar({ op: 'json', caminho: caminho(el), texto: el.value });
    }
    if (el.dataset.op === 'linhas') return editar({ op: 'linhas', caminho: caminho(el), texto: el.value });
    const valor = el.dataset.padrao !== undefined && el.value === el.dataset.padrao ? '' : el.value;
    return editar({ op: 'definir', caminho: caminho(el), valor });
  });
  // JSON inválido fica marcado enquanto se digita.
  form.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.op !== 'json') return;
    let ok = true;
    if (el.value.trim()) { try { JSON.parse(el.value); } catch { ok = false; } }
    el.classList.toggle('invalido', !ok);
    el.title = ok ? '' : 'JSON inválido: nada é gravado até corrigir';
  });
  form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-edicao]');
    if (b) { e.preventDefault(); editar(JSON.parse(b.dataset.edicao)); }
  });
  form.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d.classList || !d.classList.contains('bloco-form')) return;
    enviar('abertos', { abertos: abertos() });
    if (d.open) {
      const g = visor.svg() && [...visor.svg().querySelectorAll('g.bloco')].find((x) => x.dataset.titulo === d.dataset.titulo);
      if (g) window.BlipflowDestacar(visor.svg(), g.dataset.id);
    }
  }, true);

  $('gerar').addEventListener('click', () => enviar('gerar'));
  $('texto').addEventListener('click', () => enviar('texto'));
  $('ajustar').addEventListener('click', () => visor.ajustar());

  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m.tipo === 'falha') { $('info').textContent = m.texto; $('info').classList.add('erro'); return; }
    if (m.tipo !== 'estado') return;
    mostrarFormulario(m.formulario);
    $('info').textContent = m.nota ? `${m.info} · ${m.nota}` : m.info;
    $('info').classList.remove('erro');
    $('resumo').textContent = m.resumo;
    $('problemas').innerHTML = m.problemas;
    $('previa').classList.toggle('desatualizada', !m.ok);
    if (m.svg) { visor.mostrar(m.svg, { manter: !primeiro }); primeiro = false; }
  });
  enviar('pronto');
})();
