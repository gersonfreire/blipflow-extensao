// Script do painel de conflitos do merge: os cliques vão para a extensão, que refaz o merge e devolve o HTML.
(function () {
  const vscode = acquireVsCodeApi();
  const enviar = (tipo, extra) => vscode.postMessage({ tipo, ...(extra || {}) });
  const conteudo = document.getElementById('conteudo');
  ['abrir', 'atualizar', 'escolhas'].forEach((id) => document.getElementById(id).addEventListener('click', () => enviar(id)));
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    const n = b && Number(b.dataset.n);
    if (b && b.classList.contains('usar')) { enviar('usar', { n, opcao: Number(b.dataset.opcao) }); return; }
    if (b && b.classList.contains('lado')) { enviar('lado', { n, opcao: Number(b.dataset.opcao), com: Number(b.dataset.com || 0) }); return; }
    if (b && b.classList.contains('todos')) { enviar('todos', { nome: b.dataset.nome }); return; }
    if (b && b.classList.contains('escrito')) { const t = conteudo.querySelector(`textarea[data-n="${n}"]`); delete t.dataset.mexido; enviar('escrito', { n, valor: t.value }); return; }
    const bloco = e.target.closest('[data-bloco]');
    if (bloco) { e.preventDefault(); enviar('bloco', { id: bloco.dataset.bloco }); }
  });
  document.addEventListener('input', (e) => { if (e.target.matches('textarea[data-n]')) e.target.dataset.mexido = '1'; });
  window.addEventListener('message', (ev) => {
    if (ev.data.tipo !== 'conteudo') return;
    // O texto que a pessoa está escrevendo num conflito não some quando ela escolhe em outro.
    const escritos = [...conteudo.querySelectorAll('textarea[data-mexido]')].map((t) => [t.dataset.n, t.value]);
    conteudo.innerHTML = ev.data.html;
    for (const [n, valor] of escritos) {
      const t = conteudo.querySelector(`textarea[data-n="${n}"]`);
      if (t) { t.value = valor; t.dataset.mexido = '1'; t.closest('details').open = true; }
    }
    const todos = document.getElementById('todos');
    todos.replaceChildren(...ev.data.todos.map((nome) => {
      const b = document.createElement('button');
      b.className = 'todos sec'; b.dataset.nome = nome; b.textContent = `Usar ${nome} nos que faltam`;
      return b;
    }));
  });
  enviar('pronto');
})();
