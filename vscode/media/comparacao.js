// Script do painel das conversas antes e depois: os cliques vão para a extensão (abrir bloco, Markdown, roteiros).
(function () {
  const vscode = acquireVsCodeApi();
  const enviar = (tipo, extra) => vscode.postMessage({ tipo, ...(extra || {}) });
  for (const id of ['md', 'roteiros', 'inverter', 'atualizar']) document.getElementById(id).addEventListener('click', () => enviar(id));
  const conteudo = document.getElementById('conteudo');
  document.getElementById('soMudou').addEventListener('change', (e) => conteudo.classList.toggle('so-mudou', e.target.checked));
  conteudo.addEventListener('click', (e) => {
    const bloco = e.target.closest('[data-bloco]');
    if (bloco) { e.preventDefault(); enviar('bloco', { id: bloco.dataset.bloco, lado: bloco.dataset.lado }); }
  });
  window.addEventListener('message', (ev) => {
    if (ev.data.tipo !== 'conteudo') return;
    conteudo.innerHTML = ev.data.html;
    document.getElementById('info').textContent = ev.data.info;
  });
  enviar('pronto');
})();
