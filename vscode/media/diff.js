// Script do painel de diff: os cliques vão para a extensão (abrir bloco, lado a lado, diff --md).
(function () {
  const vscode = acquireVsCodeApi();
  const enviar = (tipo, extra) => vscode.postMessage({ tipo, ...(extra || {}) });
  document.getElementById('md').addEventListener('click', () => enviar('md'));
  document.getElementById('conversas').addEventListener('click', () => enviar('conversas'));
  document.getElementById('inverter').addEventListener('click', () => enviar('inverter'));
  document.getElementById('atualizar').addEventListener('click', () => enviar('atualizar'));
  document.addEventListener('click', (e) => {
    const lado = e.target.closest('button.lado');
    if (lado) { enviar('lado', { alterado: Number(lado.dataset.alterado), linha: Number(lado.dataset.linha) }); return; }
    const bloco = e.target.closest('[data-bloco]');
    if (bloco) { e.preventDefault(); enviar('bloco', { id: bloco.dataset.bloco, lado: bloco.dataset.lado }); }
  });
  window.addEventListener('message', (ev) => { if (ev.data.tipo === 'conteudo') document.getElementById('conteudo').innerHTML = ev.data.html; });
  enviar('pronto');
})();
