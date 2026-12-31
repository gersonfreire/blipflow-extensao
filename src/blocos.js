'use strict';
// Construtores de blocos e ações no formato observado em fluxos reais do Builder.
// ATENÇÃO: blocos montados do zero NÃO foram abertos no Builder. Prefira `cloneBlock` a partir de
// um bloco parecido; use estes construtores em [DEV] e abra o resultado no Builder antes de seguir.
const F = require('./flow');

const acao = (tipo, titulo, settings) => ({ $id: F.novoId(), $typeOfContent: '', type: tipo, $title: titulo, $invalid: false, settings, conditions: [] });

const acoes = {
  setVariable: (variavel, valor, titulo) => acao('SetVariable', titulo || `Definir "${variavel}"`, { variable: variavel, value: valor }),
  trackEvent: (categoria, acaoNome, extras = {}, titulo) => acao('TrackEvent', titulo || `Registro "${categoria}"`, { extras, category: categoria, action: acaoNome }),
  redirect: (endereco = '{{objRoteador@destination}}', contexto = '{{objRoteador}}', titulo = 'Redirecionar dinâmico') => acao('Redirect', titulo, { context: { type: 'text/plain', value: contexto }, address: endereco }),
  // Redirect para um serviço do roteador pelo nome; sem contexto, a ação não manda mensagem de contexto.
  redirectServico: (endereco, contexto, titulo = `Ir para ${endereco}`) => acao('Redirect', titulo, contexto === undefined ? { address: endereco } : { context: { type: 'text/plain', value: contexto }, address: endereco }),
  // "Definir contato": grava campos nos extras do contato (as regras de atendimento do Desk leem o contato).
  // Formato a confirmar no Builder de um bot [DEV]; com --modelo, o envelope vem do modelo.
  definirContato: (extras, titulo = 'Definir contato') => acao('MergeContact', titulo, { extras }),
  http: ({ metodo = 'GET', uri, headers = {}, body, statusVar, bodyVar }, titulo) => {
    const s = { headers, method: metodo, uri, responseStatusVariable: statusVar, responseBodyVariable: bodyVar };
    if (body !== undefined) s.body = body;
    return acao('ProcessHttp', titulo || `[${metodo}] ${bodyVar || uri}`, s);
  },
  script: ({ fonte, entradas = [], saida, funcao = 'run' }, titulo = 'Executar script') => acao('ExecuteScript', titulo, { function: funcao, source: fonte, inputVariables: entradas, outputVariable: saida, LocalTimeZoneEnabled: false }),
};

// Ações de conteúdo (o que o bot envia e o que espera do usuário).
const conteudo = {
  texto: (texto) => {
    const id = F.novoId();
    return { action: { $id: F.novoId(), $typeOfContent: 'text', type: 'SendMessage', settings: { id, type: 'text/plain', content: texto, metadata: {} }, $cardContent: { document: { id, type: 'text/plain', content: texto }, editable: true, deletable: true, position: 'left' } }, $invalid: false };
  },
  entrada: ({ variavel, expiracao = '0:10' } = {}) => ({
    input: { bypass: false, $cardContent: { document: { id: F.novoId(), type: 'text/plain', content: variavel || 'entrada' }, editable: false, deletable: true, position: 'right', editing: false }, $invalid: false, variable: variavel, expiration: expiracao },
    $invalid: false,
  }),
  semEntrada: () => ({ input: { bypass: true, $cardContent: { document: { id: F.novoId(), type: 'text/plain', textContent: 'Entrada do usuário', content: 'Entrada do usuário' }, editable: false, deletable: true, position: 'right', editing: false }, $invalid: false }, $invalid: false }),
};

// Contador de $connId compartilhado entre chamadas: o validador exige $connId único no fluxo inteiro,
// e um contador por bloco repetia "con_new_1" em todo bloco com saída.
let ultimoConn = 0;

// Monta um bloco completo. `saidas`: [{ para: <id do bloco>, condicoes: [{variable, comparison, values, source?}] }].
function novoBloco({ titulo, mensagens = [], entrada, aoEntrar = [], aoSair = [], saidas = [], padrao = 'fallback', posicao = { left: '0px', top: '0px' }, id = F.novoId() }) {
  return {
    $contentActions: [...mensagens.map(conteudo.texto), entrada ? conteudo.entrada(entrada) : conteudo.semEntrada()],
    $conditionOutputs: saidas.map((s) => ({ stateId: s.para, typeOfStateId: 'state', $connId: `con_new_${++ultimoConn}`, $id: F.novoId(), conditions: (s.condicoes || []).map((c) => ({ source: 'context', ...c })), $invalid: false })),
    $enteringCustomActions: aoEntrar,
    $leavingCustomActions: aoSair,
    $inputSuggestions: [],
    $defaultOutput: { stateId: padrao, $invalid: false },
    $tags: [],
    id, $title: titulo, $position: posicao, $invalid: false,
    $invalidContentActions: false, $invalidOutputs: false, $invalidCustomActions: false,
  };
}

module.exports = { acoes, conteudo, novoBloco };
