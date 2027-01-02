'use strict';
// Ponto de entrada único para quem usa o blipflow como biblioteca (a extensão do VS Code, por exemplo).
// Só funções que devolvem objetos simples (que passam por JSON.stringify): nada aqui imprime na tela,
// lê .env ou sai do processo. O CLI continua livre para mudar o texto que imprime; o formato destes
// objetos é o contrato, conferido em test/api.test.js e descrito em docs/referencia/api.md.
//
// Posições: linha e coluna começam em 1; a coluna conta unidades UTF-16 (como os editores);
// fimLinha/fimColuna marcam o fim, exclusivo. Um "caminho" é a lista de chaves e índices até o valor,
// a partir da raiz do arquivo (no envelope { flow, globalActions } do botão "Baixar fluxo", começa por "flow").
const fs = require('fs');
const path = require('path');
const F = require('./flow');
const P = require('./posicao');
const { validarFluxo } = require('./validar');
const DEF = require('./definicoes');
const L = require('./lint-script');
const C = require('./conversa');
const RG = require('./regras');
const D = require('./diff');
const EM = require('./escolhas-merge');
const { aplicarOps: aplicarOpsNoFluxo, carregarOps } = require('./ops');
const { inventario: inventarioDoFluxo, buscar: buscarNoFluxo } = require('./inventario');
const { gerarMenu } = require('./menu');
const { gerarSubbot, lerSpec } = require('./subbot');
const { checarDemanda } = require('./demanda');
const { criarCliente, nomeBucket, PARTES, chaveSimulada, enderecoLocal } = require('./client');
const config = require('./config');
const { diagnosticar, relatorioDoctor } = require('./doctor');
const { enviarRascunho, conferirFluxo, relatorioConferencia } = require('./push');
const { fazerBackup, verificarBackup, relatorioBackup } = require('./backup');
const { conferirAmbiente, ambienteNoNome, ambienteNoId } = require('./ambiente');
const R = require('./recursos');
const UP = require('./ultimo-push');
const S = require('./segredos');
const SF = require('./segredos-fluxo');
const AG = require('./acoes-globais');
const DP = require('./desfazer-push');
const BIB = require('./biblioteca');
const MIG = require('./migrar');
const REL = require('./release');
const COB = require('./cobertura');
const CEN = require('./cenario');
const CC = require('./comparar-conversas');
const VAR = require('./variaveis');
const REN = require('./renomear');
const PAC = require('./pacote');
const CB = require('./comparar-bots');
const PROC = require('./procurar');
const RA = require('./recurso-ausente');
const AR = require('./achar-roteador');
const SR = require('./servicos-do-roteador');
const PC = require('./preparar-conversa');
const INF = require('./informados');
const DEST = require('./destinos');
const TX = require('./textos');
const PT = require('./planilha-textos');

// Cada segredo escrito nos documentos vira "(oculto N)", o mesmo número para o mesmo valor; null fica null.
function ocultarSegredos(...documentos) {
  const mascarar = SF.mascaraDe(...documentos);
  return documentos.map((d) => (d ? mascarar(d) : d));
}

// Muda só quando um campo do contrato muda de sentido ou some; campos novos não mudam o número.
const VERSAO_API = 1;
const { version: versao, gitHead: commit = null } = require('../package.json'); // gitHead: só no pacote do motor

// Entrada de um fluxo: caminho do arquivo, { texto, arquivo? } (o conteúdo de um editor ainda não salvo),
// o "lido" de flow.lerFluxo ou o próprio objeto do fluxo. Só com texto há linha e coluna.
function abrirEntrada(entrada) {
  let texto = null; let arquivo = null; let lido;
  if (typeof entrada === 'string') {
    arquivo = entrada;
    texto = fs.readFileSync(entrada, 'utf8');
  } else if (entrada && typeof entrada === 'object' && typeof entrada.texto === 'string') {
    texto = entrada.texto; arquivo = entrada.arquivo || null;
  } else if (entrada && typeof entrada === 'object' && entrada.fluxo && typeof entrada.fluxo === 'object' && 'envelope' in entrada) {
    lido = entrada;
  } else if (entrada && typeof entrada === 'object') {
    lido = F.abrir(entrada);
  } else throw new Error('informe o caminho do fluxo, { texto } ou o objeto do fluxo');
  if (texto !== null) {
    const semBom = texto.replace(/^\uFEFF/, '');
    lido = F.abrir(JSON.parse(semBom), { crlf: semBom.includes('\r\n') });
  }
  let indice = null;
  return {
    lido, texto, arquivo,
    prefixo: lido.envelope ? ['flow'] : [],
    indice: () => { if (texto === null) return null; if (!indice) indice = P.indexar(texto); return indice; },
  };
}

const SEM_POSICAO = { linha: null, coluna: null, fimLinha: null, fimColuna: null };
const posicao = (e, caminho, trecho) => {
  const ix = e.indice();
  if (!ix) return SEM_POSICAO;
  // trecho: só uma parte do texto do caminho ({ inicio, comprimento }), como um {{nome}} no meio de uma mensagem.
  const ini = trecho ? P.deslocamentoNaString(ix, caminho, trecho.inicio) : null;
  if (ini !== null) {
    const a = P.linhaColuna(ix, ini); const b = P.linhaColuna(ix, P.deslocamentoNaString(ix, caminho, trecho.inicio + trecho.comprimento));
    return { linha: a.linha, coluna: a.coluna, fimLinha: b.linha, fimColuna: b.coluna };
  }
  const { linha, coluna, fimLinha, fimColuna } = P.localizar(ix, caminho);
  return { linha, coluna, fimLinha, fimColuna };
};
const contar = (achados) => ({ erros: achados.filter((a) => a.nivel === 'erro').length, avisos: achados.filter((a) => a.nivel === 'aviso').length });

// Abre um fluxo e devolve { fluxo, globais, envelope (true/false), crlf, blocos }.
function lerFluxo(entrada) {
  const { lido } = abrirEntrada(entrada);
  return { fluxo: lido.fluxo, globais: lido.globais, envelope: !!lido.envelope, crlf: !!lido.crlf, blocos: F.blocos(lido.fluxo).length };
}

// O que se sabe fora do fluxo, para os avisos de nome sem definição (veja definicoes.js). As ações globais
// do envelope valem mais que as do arquivo ao lado.
function contextoAberto(e, opcoes) {
  const contexto = DEF.contextoDoArquivo(e.arquivo, opcoes);
  return e.lido.globais ? { ...contexto, globais: e.lido.globais } : contexto;
}
const contextoDoFluxo = (entrada, opcoes) => contextoAberto(abrirEntrada(entrada), opcoes);

// Achados de validar com posição. Cada um: { origem: 'validar', nivel, regra, msg, bloco, blocoId,
// caminho, linha, coluna, fimLinha, fimColuna }.
// Opções: recursos (pasta com todos os Recursos que o fluxo pode usar) e pasta (onde procurar recursos/ e
// variaveis-externas.json; padrão: a do arquivo). Só servem aos avisos de variável e Recurso sem definição.
function validarAberto(e, opcoes) {
  const achados = validarFluxo(e.lido.fluxo, contextoAberto(e, opcoes)).achados.map((a) => {
    // Nas ações globais, só há posição quando elas vêm no próprio arquivo (envelope).
    const caminho = a.global ? (e.lido.globais ? ['globalActions', ...a.caminho] : []) : [...e.prefixo, ...(a.caminho || [])];
    return { origem: 'validar', nivel: a.nivel, regra: a.regra, msg: a.msg, bloco: a.bloco ?? null, blocoId: a.blocoId ?? null, caminho, ...posicao(e, caminho, a.trecho) };
  });
  return { arquivo: e.arquivo, achados, ...contar(achados) };
}

// Achados do lint de cada script do fluxo, um por item (achatado). Cada um: { origem: 'lint-fluxo',
// nivel, regra, msg, bloco, blocoId, acao, acaoId, tipo, caminho (até settings.source),
// script: { linha, coluna, comprimento } (dentro do código), linha, coluna, fimLinha, fimColuna (no arquivo) }.
function lintFluxoAberto(e) {
  const achados = [];
  const scripts = L.lintFluxo(e.lido.fluxo, { blocos: F.blocos });
  const ix = e.indice();
  for (const s of scripts) {
    const caminho = [...e.prefixo, ...s.caminho];
    const fonte = s.caminho.reduce((o, k) => (o == null ? o : o[k]), e.lido.fluxo);
    for (const a of s.achados) {
      const script = { linha: a.linha, coluna: a.coluna, comprimento: a.comprimento };
      let pos = SEM_POSICAO;
      if (ix) { const p = P.localizarNoScript(ix, caminho, fonte || '', script); pos = { linha: p.linha, coluna: p.coluna, fimLinha: p.fimLinha, fimColuna: p.fimColuna }; }
      achados.push({ origem: 'lint-fluxo', nivel: a.nivel, regra: a.regra, msg: a.msg, bloco: s.bloco ?? null, blocoId: s.blocoId, acao: s.acao ?? null, acaoId: s.acaoId ?? null, tipo: s.tipo, caminho, script, ...pos });
    }
  }
  return { arquivo: e.arquivo, achados, scripts: scripts.length, ...contar(achados) };
}

const validar = (entrada, opcoes) => validarAberto(abrirEntrada(entrada), opcoes);
const lintFluxo = (entrada) => lintFluxoAberto(abrirEntrada(entrada));

// validar + lint-fluxo numa lista só (o texto é lido e indexado uma vez): estrutura primeiro, depois scripts.
function diagnosticos(entrada, opcoes) {
  const e = abrirEntrada(entrada);
  const achados = [...validarAberto(e, opcoes).achados, ...lintFluxoAberto(e).achados];
  return { arquivo: e.arquivo, achados, ...contar(achados) };
}

// Lint de um script solto (o texto de um arquivo .js). Achados com linha, coluna e comprimento.
function lintScript(fonte, { funcao = 'run', v2 = false } = {}) {
  return L.lintScript(String(fonte), { funcao, v2 });
}

// Linha e coluna do valor de um caminho num texto JSON. exato: false quando só parte do caminho existe.
function localizar(texto, caminho = []) {
  return P.localizar(P.indexar(texto), caminho);
}

// Simulação de conversa. Opções como no comando conversa: respostas, variaveis, recursos (pasta ou
// objeto, ou uma lista deles), http (arquivo ou lista), inicio, maxPassos e aoPasso (um evento por bloco; veja
// conversa.js). origemRecursos: { procuradas, raiz, bots }, para a explicação de um Recurso que falta dizer onde
// quem chamou procurou uma pasta, mostrar caminhos a partir de raiz e sugerir um bot (recurso-ausente.js).
// acoesGlobais: arquivo, objeto ou false (desligadas); sem ela, valem as do envelope do fluxo. O que parece senha ou
// token sai como "(oculto)" no resultado e nos eventos (segredos.js); semOcultar: true devolve os valores como são.
async function simularConversa(entrada, opcoes = {}) {
  const { lido, arquivo } = abrirEntrada(entrada);
  const o = { ...opcoes, origemRecursos: { arquivo, ...RA.origemDe(opcoes.recursos), ...opcoes.origemRecursos } };
  if (o.recursos !== undefined) o.recursos = C.carregarRecursos(o.recursos);
  if (o.http !== undefined) o.http = C.carregarHttp(o.http);
  return C.simularConversa(lido, o);
}

// Conversa com memória: iniciarConversa é o simularConversa que também devolve "estado" (JSON) quando para à espera
// de resposta; continuarConversa segue dali, com as respostas novas em opcoes.respostas. O resultado traz só os passos
// novos (o primeiro é a continuação do bloco que esperava). As opções são as do simularConversa, a cada chamada; as
// variáveis e o contato passam a ser os do estado. O estado guarda os valores como são, senhas inclusive.
async function iniciarConversa(entrada, opcoes = {}) {
  return simularConversa(entrada, { ...opcoes, estado: null, guardarEstado: true });
}

async function continuarConversa(entrada, estado, opcoes = {}) {
  if (!estado || typeof estado !== 'object') throw new Error('não há estado para continuar: a conversa já terminou ou não começou');
  return simularConversa(entrada, { ...opcoes, estado, guardarEstado: true });
}

// A mesma simulação como sequência: for await (const ev of passosDaConversa(...)). Um evento
// { tipo: 'passo', ... } por bloco e, por último, { tipo: 'fim', fim, resultado }. A simulação só
// anda quando o próximo evento é pedido; um break no for await encerra a simulação ali.
async function* passosDaConversa(entrada, opcoes = {}) {
  const fila = []; let acordar = null; let terminou = false; let falha = null;
  const avisa = () => { const a = acordar; acordar = null; if (a) a(); };
  const promessa = simularConversa(entrada, {
    ...opcoes,
    aoPasso: (ev) => new Promise((seguir, desistir) => { fila.push({ ev, seguir, desistir }); avisa(); }),
  }).then(() => { terminou = true; avisa(); }, (e) => { falha = e; terminou = true; avisa(); });
  let atual = null;
  try {
    for (;;) {
      if (fila.length) { atual = fila.shift(); yield atual.ev; atual.seguir(); atual = null; continue; }
      if (terminou) break;
      await new Promise((r) => { acordar = r; });
    }
    if (falha) throw falha;
  } finally {
    if (atual) { atual.desistir(new Error('simulação interrompida')); await promessa; }
  }
}

// Roteiro de cenários (arquivo .roteiro.json). fluxo: caminho opcional que vale mais que o do roteiro.
async function rodarRoteiro(arquivo, opcoes = {}) {
  return C.rodarRoteiro(arquivo, opcoes);
}

// Cobertura de um fluxo pelos cenários de um ou mais roteiros (arquivos). O fluxo é a entrada (com { texto },
// o do editor, salvo ou não), e não o que cada roteiro diz. Devolve { cobertura, roteiros: [{ arquivo, resultado }] }; um
// roteiro que não rodou (JSON inválido, Recurso que não existe) vem com { arquivo, erro } e não conta.
// Um roteiro pode ser { arquivo, texto }, com o conteúdo que ainda não está no disco; opcoes: as do rodarRoteiro.
async function cobertura(entrada, roteiros = [], opcoes = {}) {
  const { lido, arquivo: fluxo } = abrirEntrada(entrada);
  const lista = [];
  for (const r of roteiros) {
    const { arquivo, texto = null } = typeof r === 'string' ? { arquivo: r } : r;
    try { lista.push({ arquivo, resultado: await C.rodarRoteiro(arquivo, { ...opcoes, texto, lido, fluxo }) }); } catch (e) { lista.push({ arquivo, erro: e.message }); }
  }
  return { cobertura: COB.medirCobertura(lido, lista.flatMap((r) => (r.resultado ? r.resultado.cenarios : []))), roteiros: lista };
}

// A conversa de cada cenário no fluxo de antes e no de depois (comparar-conversas.js): os mesmos roteiros nos
// dois fluxos, e o que muda em mensagens, caminho, variáveis e fim. nomeAntes e nomeDepois: como aparecem no
// relatório (padrão: o caminho).
async function compararConversas(antes, depois, roteiros = [], { nomeAntes, nomeDepois, maxPassos } = {}) {
  const lado = (entrada, nome, padrao) => { const e = abrirEntrada(entrada); return { lido: e.lido, nome: nome || e.arquivo || padrao, arquivo: e.arquivo }; };
  return CC.compararConversas(lado(antes, nomeAntes, 'antes'), lado(depois, nomeDepois, 'depois'), roteiros, { maxPassos });
}

// Plano para gravar uma conversa simulada como cenário de um roteiro (cenario.js). fluxo: o caminho do
// arquivo ou { texto, arquivo } (o arquivo é o que o roteiro vai citar). Não grava nada.
async function planejarCenario({ fluxo, ...opcoes } = {}) {
  const e = abrirEntrada(fluxo);
  if (!e.arquivo) throw new Error('planejarCenario: informe o arquivo do fluxo');
  return CEN.planejarCenario({ ...opcoes, lido: e.lido, arquivoDoFluxo: e.arquivo });
}

// De onde uma conversa com este fluxo tira os Recursos e as ações globais: o que a pessoa escolheu, a pasta do
// preparar-conversa e o arquivo de ações globais ao lado do fluxo. Opções: recursos, acoesGlobais (arquivo ou
// false), raiz (a pasta do projeto), bots (os cadastros do bots.json) e bot (o nome ou o id, quando o nome do
// arquivo não diz qual é), e http, variaveis, contato, config e segredos, que valem mais que os do respostas-http.json e
// do valores.json da pasta. Devolve tudo isso pronto para simularConversa (opcoesDasFontes separa), com globais, preparada,
// informados, bots e problemas. Diferente da lista do que falta, traz valores: não é para mostrar.
function fontesDaConversa(entrada, { http, ...opcoes } = {}) {
  const { lido, arquivo } = abrirEntrada(entrada);
  return PC.fontesDaConversa({ ...opcoes, http: C.carregarHttp(http), arquivo, lido });
}

// O que falta para a conversa, sem rodar nada nem falar com o Blip. As mesmas opções.
// Devolve { itens, param, vazios, naoFaz, recursos, diferentes, globais, preparada, informados, bots, problemas, fontes }.
function conferirConversa(entrada, opcoes = {}) {
  const { lido, arquivo } = abrirEntrada(entrada);
  const fontes = fontesDaConversa(entrada, opcoes);
  const lista = PC.listarFaltas({ lido: C.comAcoesGlobais(lido, fontes.acoesGlobais), fontes, externas: PC.externasDe(arquivo) });
  return { ...lista, fontes };
}

// Baixa de um bot DEV ou HMG (e do roteador dele) o que o fluxo usa, para conversa-preparada/<id>/. Só lê do Blip.
// fluxo: a entrada de um fluxo já editado (caminho ou { texto, arquivo }); sem ele, baixa o do bot.
async function prepararConversa({ fluxo, ...opcoes } = {}) {
  let f = null;
  if (fluxo) { f = abrirEntrada(fluxo); if (!f.arquivo) throw new Error('prepararConversa: informe o arquivo do fluxo'); }
  return PC.prepararConversa({ ...opcoes, fluxo: f && { lido: f.lido, arquivo: f.arquivo } });
}

// Relê do bot e do roteador o que a pasta preparada tem: o que mudou, surgiu e saiu. Com atualizar, troca só essas partes.
// roteador como no prepararConversa. Só lê do Blip.
const conferirComBot = (opcoes) => PC.conferirComBot(opcoes);

// Uma conversa que terminou num redirecionamento, vista do outro lado. opcoes: as do simularConversa, com as respostas até ali; as
// fontes, raiz e bots como no fontesDaConversa. Refaz a conversa e devolve { destino: { endereco, papel, estado, bot, arquivo… },
// contexto, leva, suposto, volta, opcoes: { respostas, variaveis, contato, estado } }, ou null se ela não termina num redirecionamento.
// voltas: { id do bot: volta } das conversas de antes, para continuar um bot de onde ele parou; volta tem valores sem ocultar. As opcoes
// servem para simularConversa com destino.arquivo; senha e token vão como "(oculto)". Não fala com o Blip.
async function conversaDoDestino(entrada, opcoes, { raiz, bots, voltas } = {}) {
  const { lido, arquivo } = abrirEntrada(entrada);
  const { http, recursos, ...resto } = opcoes || {};
  return DEST.conversaDoDestino(lido, { ...resto, http: C.carregarHttp(http), recursos: C.carregarRecursos(recursos) }, { ...DEST.projetoDe({ arquivo, raiz, bots, acharPreparada: PC.acharPreparada }), voltas });
}

// O que já foi baixado de um bot, na pasta do projeto: { arquivo, faltam: [nomes de Recurso que ninguém tinha] }, ou null. Só nomes.
function preparadaDoBot(id, { raiz, bots } = {}) {
  const p = PC.acharPreparada({ bot: id, raiz, bots }); const nome = p && !p.problema && p.fluxo && p.fluxo.arquivo;
  const arquivo = nome ? path.resolve(p.base, nome) : null;
  return arquivo && fs.existsSync(arquivo) ? { arquivo, faltam: (p.ausentes || []).map((x) => x.nome) } : null;
}

// Quem é o destino de um redirecionamento: o "redirecionamento" do resultado da conversa. O mesmo objeto de lista.destinos.
function destinoDoRedirecionamento(entrada, { endereco, modelo }, { raiz, bots } = {}) {
  return DEST.classificar(endereco, modelo, DEST.projetoDe({ arquivo: abrirEntrada(entrada).arquivo, raiz, bots, acharPreparada: PC.acharPreparada }));
}

// Põe no respostas-http.json e no valores.json de uma pasta preparada o que o fluxo de agora usa e ainda não está lá.
// Não fala com o Blip. Devolve { criados, acrescentados, problemas }.
function completarInformados(entrada, { pasta, acoesGlobais } = {}) {
  const { lido, arquivo } = abrirEntrada(entrada);
  return INF.completarInformados(C.comAcoesGlobais(lido, acoesGlobais), { pasta, externas: PC.externasDe(arquivo) });
}

// O que o fluxo chama e precisa de uma resposta informada (informados.js), cada um com "resposta": a posição, na lista
// http, da que valeria, ou null. Uma requisição de script só tem endereço quando roda: resposta fica null se ele importa.
function chamadas(entrada, { http = [], acoesGlobais } = {}) {
  const { lido } = abrirEntrada(entrada);
  return INF.chamadasDoFluxo(C.comAcoesGlobais(lido, acoesGlobais)).map((c) => {
    const item = C.itemHttp(http, { metodo: c.metodo, titulo: c.titulo, uri: c.uri, modelo: c.uri });
    return { ...c, resposta: item ? http.indexOf(item) : null };
  });
}

// Os achados de um respostas-http.json ou valores.json, com posição: o que está pendente ou vazio e o que parece dado real.
// arquivo: o nome dele. Cada um: { nivel: 'erro' | 'aviso' | 'info', msg, caminho, linha, coluna, fimLinha, fimColuna }.
function conferirInformados(texto, arquivo) {
  const achados = INF.conferirTexto(texto, arquivo); if (!achados.length) return [];
  const ix = P.indexar(texto);
  return achados.map((a) => { const { linha, coluna, fimLinha, fimColuna } = P.localizar(ix, a.caminho); return { ...a, linha, coluna, fimLinha, fimColuna }; });
}

const fluxoDe = (entrada) => abrirEntrada(entrada).lido.fluxo;

// Diferenças por bloco: { adicionados, removidos, alterados (com campos e mudancas), iguais }.
function diff(antes, depois) {
  return D.diffFluxos(fluxoDe(antes), fluxoDe(depois));
}

// O mesmo diff em Markdown, para colar no card.
function diffMd(antes, depois, { titulo, nomeAntes = 'antes', nomeDepois = 'depois' } = {}) {
  const a = fluxoDe(antes); const b = fluxoDe(depois);
  return D.relatorioDiffMd(D.diffFluxos(a, b), { antes: typeof antes === 'string' ? antes : nomeAntes, depois: typeof depois === 'string' ? depois : nomeDepois, blocosAntes: F.blocos(a).length, blocosDepois: F.blocos(b).length, titulo });
}

// O texto de um fluxo (objeto) no formato de outro arquivo: mesmo envelope, CRLF e BOM da entrada,
// indentação de 2 espaços, como o apply, o merge e o setScript gravam. Para gravar o resultado de
// aplicarOps ou merge num arquivo novo.
function serializarFluxo(entrada, fluxo) {
  const e = abrirEntrada(entrada);
  const bom = e.texto !== null && e.texto.charCodeAt(0) === 0xfeff ? '\uFEFF' : '';
  return bom + F.serializar(e.lido, fluxo);
}

// Junta cópias derivadas da mesma base: { fluxo, conflitos, avisos, pendentes, documento } (escolhas-merge.js).
// nomes: um por cópia (padrão: o do arquivo); escolhas: o documento de lerEscolhasDoMerge, reaplicado.
function merge(base, copias, { nomes, escolhas = null } = {}) {
  const abertas = copias.map(abrirEntrada);
  return EM.mesclar(fluxoDe(base), abertas.map((e) => e.lido.fluxo), { nomes: nomes || EM.nomesDasCopias(abertas.map((e) => e.arquivo)), escolhas });
}

// Aplica operações sem mexer na entrada: { fluxo, relatorio, diff }. ops: caminho do arquivo de
// operações, a lista de operações ou { ops, base } (base: pasta dos arquivos citados, como scripts).
function aplicarOps(entrada, ops) {
  const original = fluxoDe(entrada);
  const fluxo = F.clonar(original);
  const o = typeof ops === 'string' ? carregarOps(ops) : Array.isArray(ops) ? { ops } : { ops: (ops && ops.ops) || [], base: ops && ops.base };
  const relatorio = aplicarOpsNoFluxo(fluxo, o);
  return { fluxo, relatorio, diff: D.diffFluxos(original, fluxo) };
}

// Grava o código de uma ação de script (ExecuteScript ou ExecuteScriptV2) no texto de um fluxo, com o
// setScript do apply. A ação é achada pela chave do bloco (blocoId) e pelo $id da ação (acaoId), que não
// mudam quando bloco e ação são renomeados. Muda no texto só o valor de settings.source: o resto do
// arquivo (formatação, ordem das chaves, CRLF, BOM) fica byte a byte igual. Se o texto novo não
// representar exatamente o fluxo que o setScript produziu, cai para a gravação completa (flow.serializar).
// Devolve { texto, mudou, minimo (true: só o valor do código mudou no texto), relatorio, caminho }.
function gravarScript(entrada, { blocoId, acaoId, fonte } = {}) {
  const e = abrirEntrada(entrada);
  if (e.texto === null) throw new Error('gravarScript: informe o caminho do fluxo ou { texto }');
  const original = e.lido.fluxo;
  const b = original[blocoId];
  if (!F.ehBloco(b)) throw new Error(`gravarScript: o bloco ${blocoId} não existe no fluxo`);
  let caminho = null;
  for (const campo of ['$enteringCustomActions', '$leavingCustomActions']) {
    const i = (b[campo] || []).findIndex((a) => a && a.$id === acaoId);
    if (i >= 0 && !caminho) caminho = [...e.prefixo, blocoId, campo, i, 'settings', 'source'];
  }
  if (!caminho) throw new Error(`gravarScript: a ação ${acaoId} não existe em "${b.$title}"`);
  if (!b.id) throw new Error(`gravarScript: o bloco "${b.$title}" não tem o campo id`);
  const codigo = String(fonte).replace(/\r\n/g, '\n');
  const fluxo = F.clonar(original);
  const relatorio = aplicarOpsNoFluxo(fluxo, { ops: [{ op: 'setScript', match: { id: b.id }, actionId: acaoId, source: codigo }] });
  if (!relatorio.some((l) => l.startsWith('~'))) return { texto: e.texto, mudou: false, minimo: true, relatorio, caminho };
  const esperado = e.lido.envelope ? { ...e.lido.envelope, flow: fluxo } : fluxo;
  const x = P.intervalo(e.indice(), caminho);
  if (x && e.texto[x.inicio] === '"') {
    const texto = e.texto.slice(0, x.inicio) + JSON.stringify(codigo) + e.texto.slice(x.fim);
    let confere = false;
    try { confere = F.igual(JSON.parse(texto.replace(/^\uFEFF/, '')), esperado); } catch { confere = false; }
    if (confere) return { texto, mudou: true, minimo: true, relatorio, caminho };
  }
  const bom = e.texto.charCodeAt(0) === 0xfeff ? '\uFEFF' : '';
  return { texto: bom + F.serializar(e.lido, fluxo), mudou: true, minimo: false, relatorio, caminho };
}

const inventario = (entrada) => inventarioDoFluxo(fluxoDe(entrada));
const buscar = (entrada, termo, opcoes = {}) => buscarNoFluxo(fluxoDe(entrada), termo, opcoes);

// Subbot a partir de uma especificação (arquivo ou objeto; com objeto, base é a pasta dos arquivos citados).
// servicos: lista dos serviços do roteador (arquivo, lista de nomes ou false); sem ela, servicos-roteador.json da base.
function subbot(spec, { base = process.cwd(), modelo, servicos } = {}) {
  const s = typeof spec === 'string' ? lerSpec(spec) : { spec, base };
  return gerarSubbot(s.spec, { base: s.base, modelo: modelo ? fluxoDe(modelo) : null, servicos });
}

// Leitura de uma parte do Builder (o "pull"): tipo rascunho ou publicado; parte fluxo, acoes-globais ou
// configuracao. Só lê. Devolve { dados (o JSON como o Blip devolve, para gravar com JSON.stringify(dados,
// null, 2), como o CLI), tipo, parte, bucket, itens (chaves no primeiro nível) e blocos (só no fluxo) }.
async function baixarParte({ client, tipo = 'rascunho', parte = 'fluxo', leitura } = {}) {
  if (!['rascunho', 'publicado'].includes(tipo)) throw new Error(`o tipo deve ser rascunho ou publicado (veio ${JSON.stringify(tipo)})`);
  if (!Object.prototype.hasOwnProperty.call(PARTES, parte)) throw new Error(`a parte deve ser ${Object.keys(PARTES).join(', ')} (veio ${JSON.stringify(parte)})`);
  const bucket = nomeBucket(tipo === 'publicado' ? 'published' : 'working', parte);
  const dados = (await client.comando({ method: 'get', uri: `/buckets/${bucket}` }, leitura)).resource;
  const itens = dados && typeof dados === 'object' ? Object.keys(dados).length : 0;
  const blocos = parte === 'fluxo' && dados && typeof dados === 'object' ? F.blocos(F.abrir(dados).fluxo).length : null;
  return { dados, tipo, parte, bucket, itens, blocos };
}

// Nome que o pull dá ao arquivo: <id>_<parte>_<tipo>_<AAAA-MM-DD>.json (a pasta fica com quem chama).
function nomeDoPull({ bot, parte = 'fluxo', tipo = 'rascunho', data = new Date() }) {
  return `${bot.id}_${parte}_${tipo}_${data.toISOString().slice(0, 10)}.json`;
}

// Chaves de um arquivo .env, para levar ao cofre de senhas do editor. Lê só o arquivo informado (não as
// variáveis do sistema). bots: o objeto "bots" do bots.json. Devolve { url (BLIP_COMMANDS_URL do arquivo
// ou null), bots: { nome: { auth } com o cabeçalho "Key ..." pronto e conferido contra o id do bot, ou
// { erro } } }. O texto de um erro nunca traz a chave.
function credenciaisDoEnv(arquivoEnv, bots = {}) {
  const env = config.lerEnv(arquivoEnv);
  const r = {};
  for (const [nome, bot] of Object.entries(bots || {})) {
    if (!bot || typeof bot !== 'object' || !bot.authEnv) { r[nome] = { erro: 'sem "authEnv" no bots.json' }; continue; }
    try {
      const auth = config.credencial(bot, env);
      const id = config.idDaChave(auth);
      if (bot.id && id !== bot.id) r[nome] = { erro: `a chave do .env é do bot "${id}", mas o cadastro pede "${bot.id}"` };
      else r[nome] = { auth };
    } catch (e) { r[nome] = { erro: e.message }; }
  }
  return { url: env.BLIP_COMMANDS_URL || null, bots: r };
}

// Biblioteca de funções guardada no projeto (a pasta com biblioteca.json e um .js por função). Offline:
// o blipflow não lê nem grava a Biblioteca do contrato, porque a API dela não é documentada.
const biblioteca = (pasta, opcoes) => BIB.conferirBiblioteca(pasta, opcoes);
const lerBiblioteca = (pasta, opcoes) => BIB.lerBiblioteca(pasta, opcoes);
// Lint do código de uma função (o texto de um editor, salvo ou não), com as regras do lint-script.
function lintFuncaoBiblioteca(fonte, { funcao = null, entradas = [], v2 = false } = {}) {
  return BIB.lintDaFuncao({ codigo: String(fonte).replace(/\r\n/g, '\n'), funcao, entradas }, v2);
}
const novaFuncaoBiblioteca = (pasta, opcoes) => BIB.novaFuncao(pasta, opcoes);

module.exports = {
  VERSAO_API, versao, commit,
  // fluxo e conferência
  lerFluxo, validar, lintFluxo, lintScript, diagnosticos, localizar,
  // simulação
  simularConversa, iniciarConversa, continuarConversa, passosDaConversa, rodarRoteiro, conferir: C.conferir,
  // para quem escolhe a data e a hora: o relógio dos scripts (aoCriarContexto) e o tempo de espera de uma entrada
  // as regras da conversa que dá para trocar pelas do código de 2020 do Builder (opção "regras")
  REGRAS: RG.REGRAS, lerRegras: RG.lerRegras,
  relogioDosScripts: C.relogioDosScripts, tempoDeEspera: C.tempoDeEspera,
  relatorioConversa: C.relatorioConversa, relatorioRoteiro: C.relatorioRoteiro, respostasParaMostrar: C.respostasParaMostrar,
  // o que o fluxo precisa para a conversa: de onde vem, o que falta e baixar do bot (só prepararConversa e conferirComBot falam com o Blip)
  fontesDaConversa, conferirConversa, prepararConversa, conferirComBot, relatorioDaConferenciaComBot: PC.relatorioDaConferenciaComBot, textoDaMudancaNoBot: PC.textoDaMudanca, relatorioPreparo: PC.relatorioPreparo, notasDoPreparo: PC.notasDoPreparo,
  textoDoItemQueFalta: PC.textoDoItem, textoDasGlobais: PC.textoDasGlobais, textoDaPreparada: PC.textoDaPreparada, AVISO_GLOBAIS: PC.AVISO_GLOBAIS,
  // o bots.json com o campo "roteador" de um bot, sem mudar o resto
  comRoteador: AR.comRoteador,
  // o nome ou o id dizem que é um roteador? e os serviços dele, com o bot de cada um (só lê do Blip; gravar é na pasta do projeto)
  pareceRoteador: AR.pareceRoteador, lerServicosDoRoteador: SR.lerServicosDoRoteador, gravarServicosDoRoteador: SR.gravarServicosDoRoteador,
  // para onde um redirecionamento leva, e a conversa com o bot de lá (offline)
  conversaDoDestino, destinoDoRedirecionamento, preparadaDoBot, textoDoDestino: DEST.textoDoEstado,
  // o que não se baixa e a pessoa informa: respostas de API, variáveis de fora, contato, config e secret (offline)
  opcoesDasFontes: PC.opcoesDasFontes, textoDosInformados: PC.textoDosInformados, completarInformados, conferirInformados, chamadas,
  escolherRespostaHttp: INF.escolherResposta, guardarRespostaHttp: INF.guardarResposta, avisosDaRespostaHttp: INF.avisosDaResposta, lerCorpoHttp: INF.lerCorpo,
  ARQUIVO_RESPOSTAS_HTTP: INF.HTTP, ARQUIVO_VALORES: INF.VALORES,
  // os textos de um Recurso que falta na conversa (o "recursosAusentes" do resultado)
  porQueFaltamRecursos: RA.porQue, textoDoRecursoAusente: RA.textoDoRecurso, textoDaPastaComRecursos: RA.textoDaOutra,
  // o que os cenários percorrem e o que nenhum percorre
  cobertura, resumoCobertura: COB.resumoCobertura, relatorioCobertura: COB.relatorioCobertura,
  // a conversa de cada cenário antes e depois da mudança
  compararConversas, relatorioComparacao: CC.relatorioComparacao, relatorioComparacaoMd: CC.relatorioComparacaoMd, resumoDaComparacao: CC.resumoDaComparacao,
  resumoDoCenario: CC.resumoDoCenario, situacaoNoRoteiro: CC.situacaoNoRoteiro, trechoDoCaminho: CC.trechoDoCaminho, descreverFim: CC.descreverFim,
  // a conversa simulada como cenário de um roteiro (só gravarCenario grava)
  planejarCenario, gravarCenario: CEN.gravarCenario, relatorioCenario: CEN.relatorioCenario, sugerirNomeDoCenario: CEN.sugerirNome,
  // comparação e operações
  diff, diffMd, merge, aplicarOps, serializarFluxo, gravarScript, inventario, buscar, menu: gerarMenu, subbot, checarDemanda,
  // as escolhas nos conflitos do merge (só gravarEscolhasDoMerge grava)
  lerEscolhasDoMerge: EM.lerEscolhas, gravarEscolhasDoMerge: EM.gravarEscolhas, escolherNoMerge: EM.escolher, relatorioMerge: EM.relatorioMerge,
  // especificação e roteiro de antes da 0.4.1 no formato novo (offline; só gravarMigracao grava)
  migrar: MIG.migrar, gravarMigracao: MIG.gravarMigracao, relatorioMigracao: MIG.relatorioMigracao, diffMigracao: MIG.diffTexto,
  // onde cada variável aparece, e a troca do nome em todos os usos (offline; só gravarRenomeacao grava)
  variaveis: VAR.variaveis, usosDoFluxo: VAR.usosDoFluxo, agruparUsos: VAR.agrupar, relatorioVariaveis: VAR.relatorioVariaveis, roteirosDoFluxo: VAR.roteirosDoFluxo,
  // os textos que o contato lê: listar, conferir um texto novo e trocar só ele (offline; não grava)
  listarTextos: (entrada) => TX.listarTextos(abrirEntrada(entrada)),
  conferirTexto: (entrada, id, novo) => TX.conferirTexto(abrirEntrada(entrada), id, novo),
  trocarTexto: (entrada, troca) => TX.trocarTexto(abrirEntrada(entrada), troca),
  trocarTextos: (entrada, trocas) => TX.trocarTextos(abrirEntrada(entrada), trocas),
  // a planilha para revisão fora do editor: o CSV, e o que voltou preenchido (não grava nem muda o fluxo)
  exportarTextos: (entrada) => PT.exportarTextos(abrirEntrada(entrada)),
  lerPlanilhaDeTextos: (entrada, dados) => PT.lerPlanilhaDeTextos(abrirEntrada(entrada), dados),
  renomearVariavel: REN.planejar, gravarRenomeacao: REN.gravar, relatorioRenomeacao: REN.relatorio, avisosDaRenomeacao: REN.avisosDoPlano, conferirNomesDeVariavel: REN.conferirNomes,
  // versão nova da extensão nos arquivos dela, antes da tag (offline; só gravarRelease grava)
  prepararRelease: REL.prepararRelease, gravarRelease: REL.gravarRelease, relatorioRelease: REL.relatorioRelease, proximasVersoes: REL.proximasVersoes, ehPastaDaExtensao: REL.ehPastaDaExtensao,
  // Biblioteca de funções guardada no projeto (offline)
  biblioteca, lerBiblioteca, lintFuncaoBiblioteca, novaFuncaoBiblioteca, relatorioBiblioteca: BIB.relatorioBiblioteca,
  // conexão com o Blip: tudo recebe o cliente, criado com a chave por parâmetro
  // ocultar segredos (para quem copia um bot): valores soltos e fluxos ou ações globais, sem mudar o original
  OCULTO: S.OCULTO, ocultarValor: S.ocultarValor, ocultarSegredos,
  // as chaves do blipflow-simulador
  chaveSimulada, enderecoLocal,
  criarCliente, diagnosticar, enviarRascunho, conferirFluxo, contextoDoFluxo, fazerBackup, verificarBackup,
  listarRecursos: R.listarNomes, baixarRecursos: R.baixarRecursos, enviarRecursos: R.enviarRecursos,
  enviarAcoesGlobais: AG.enviarAcoesGlobais, lerAcoesGlobais: AG.lerAcoesGlobais, relatorioAcoesGlobais: AG.relatorioAcoesGlobais, baixarParte, nomeDoPull, credenciaisDoEnv, textoSemFluxo: PC.textoSemFluxo,
  // o pacote de entrega de um chamado, para quem publica (offline), e a conferência com o que está no bot (só lê)
  montarPacote: PAC.montarPacote, relatorioPacote: PAC.relatorioPacote, verificarPacote: PAC.verificarPacote,
  conferirPacote: PAC.conferirPacote, relatorioConferirPacote: PAC.relatorioConferirPacote,
  // dois bots entre si: fluxo, ações globais e nomes dos Recursos (só lê)
  compararBots: CB.compararBots, lerEquivalencias: CB.lerEquivalencias, ARQUIVO_EQUIVALENCIAS: CB.ARQUIVO_EQUIVALENCIAS,
  relatorioComparacaoDeBots: CB.relatorioComparacaoDeBots, relatorioComparacaoDeBotsMd: CB.relatorioComparacaoDeBotsMd,
  // um termo em vários bots, com os segredos ocultos (só lê; guarda uma cópia local)
  procurarNosBots: PROC.procurar, relatorioProcura: PROC.relatorioProcura,
  // antes de gravar: o nome e o id do bot dizem DEV ou HMG?
  conferirAmbiente, ambienteNoNome, ambienteNoId,
  // depois do push: o rascunho ainda é o enviado? (uma aba antiga do Builder pode ter gravado por cima)
  lerUltimoPush: UP.lerUltimoPush, conferirUltimoPush: UP.conferirUltimoPush, vigiarUltimoPush: UP.vigiarUltimoPush,
  // a volta do último push: simula por padrão e recusa se o rascunho mudou depois dele
  desfazerPush: DP.desfazerPush, relatorioDesfazer: DP.relatorioDesfazer,
  // a qualquer hora: o rascunho ainda é o do último push ou pull?
  registrarPull: UP.registrarPull, registroDaReferencia: UP.registroDaReferencia, lerReferencia: UP.lerReferencia, conferirReferencia: UP.conferirReferencia,
  // os textos que o CLI imprime para esses resultados
  relatorioDoctor, relatorioBackup, relatorioConferencia, relatorioNomes: DEF.relatorioNomes, relatorioEnvioRecursos: R.relatorioEnvio,
  relatorioDiff: D.relatorioDiff, relatorioUltimoPush: UP.relatorioUltimoPush,
};
