// Script do painel de conversa: manda os cliques para a extensão e troca o conteúdo quando ela responde.
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const enviar = (tipo, extra) => vscode.postMessage({ tipo, ...(extra || {}) });
  const campo = $('resposta');
  let preparo = '';
  const responder = (texto) => { if (texto === undefined || texto === null) return; enviar('enviar', { texto: String(texto), passoAPasso: $('passoAPasso').checked }); campo.value = ''; };
  $('proximo').addEventListener('click', () => enviar('passo'));
  $('pergunta').addEventListener('click', () => enviar('pergunta'));
  $('reiniciar').addEventListener('click', () => enviar('reiniciar'));
  $('desfazer').addEventListener('click', () => enviar('desfazer'));
  $('recursos').addEventListener('click', () => enviar('recursos'));
  $('relatorio').addEventListener('click', () => enviar('relatorio'));
  $('cenario').addEventListener('click', () => enviar('cenario'));
  $('acoes').addEventListener('change', () => enviar('acoes', { mostrar: $('acoes').checked }));
  $('enviar').addEventListener('click', () => responder(campo.value));
  campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); responder(campo.value); } });
  document.addEventListener('click', (e) => {
    const alvo = e.target.closest('[data-resposta], [data-bloco], [data-usar], [data-baixar], [data-escolher], [data-preparar], [data-assim-mesmo], [data-preencher], [data-abrir], [data-abrir-resposta], [data-falhar], [data-conferir-bot], [data-atualizar], [data-preparar-destinos], [data-destino]');
    if (!alvo) return;
    e.preventDefault();
    if (alvo.dataset.resposta !== undefined) responder(alvo.dataset.resposta);
    else if (alvo.dataset.usar !== undefined) enviar('usarPasta', { indice: Number(alvo.dataset.usar) });
    else if (alvo.dataset.baixar !== undefined) enviar('baixarRecursos', { bot: alvo.dataset.baixar });
    else if (alvo.dataset.escolher !== undefined) enviar('recursos');
    else if (alvo.dataset.preparar !== undefined) enviar('preparar', { todos: alvo.dataset.preparar === 'todos' });
    else if (alvo.dataset.assimMesmo !== undefined) enviar('assimMesmo');
    else if (alvo.dataset.prepararDestinos !== undefined) enviar('prepararDestinos');
    else if (alvo.dataset.destino !== undefined) enviar('destino');
    else if (alvo.dataset.conferirBot !== undefined) enviar('conferirBot');
    else if (alvo.dataset.atualizar !== undefined) enviar('atualizarPreparo');
    else if (alvo.dataset.preencher !== undefined) enviar('preencher', { indice: Number(alvo.dataset.preencher) });
    else if (alvo.dataset.abrir !== undefined) enviar('abrir', { arquivo: alvo.dataset.abrir });
    else if (alvo.dataset.falhar !== undefined) enviar('falharHttp', { onde: alvo.dataset.onde, falhar: alvo.dataset.falhar === 'sim' });
    else if (alvo.dataset.abrirResposta !== undefined) {
      const f = document.querySelector(`[data-resposta-http="${alvo.dataset.abrirResposta}"]`);
      f.hidden = !f.hidden;
      if (!f.hidden) f.elements.corpo.focus();
    }
    else enviar('bloco', { id: alvo.dataset.bloco });
  });
  document.addEventListener('change', (e) => { if (e.target.dataset && e.target.dataset.globais !== undefined) enviar('globais', { mostrar: e.target.checked }); });
  document.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.closest('[data-resposta-http]');
    if (f) enviar('responderHttp', { onde: f.dataset.respostaHttp, status: Number(f.elements.status.value), corpo: f.elements.corpo.value });
  });
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m.tipo !== 'estado') return;
    // O quadro da preparação só é redesenhado quando muda, e continua aberto ou fechado como a pessoa deixou.
    if (m.preparo !== preparo) {
      const antes = $('preparo').querySelector('details');
      $('preparo').innerHTML = m.preparo;
      const agora = $('preparo').querySelector('details');
      if (antes && agora && antes.open) agora.open = true;
      preparo = m.preparo;
    }
    $('conversa').innerHTML = m.conversa;
    $('lado').innerHTML = m.lado;
    $('info').textContent = m.info;
    $('proximo').disabled = m.terminou;
    $('pergunta').disabled = m.terminou;
    $('cenario').disabled = !m.podeSalvar;
    $('desfazer').disabled = !m.respostas;
    campo.disabled = !m.aguardando && m.terminou;
    campo.placeholder = m.aguardando ? 'Sua resposta (Enter envia)' : 'Resposta para a próxima pergunta';
    if (m.rolar) window.scrollTo(0, document.body.scrollHeight);
    if (m.aguardando) campo.focus();
  });
  enviar('pronto');
})();
