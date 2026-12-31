'use strict';
// Um subbot e um roteador fictícios num servidor só, como no Blip, e uma pasta de projeto para os testes do preparar-conversa.
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const { executar } = require('../src/cli');
const api = require('../src/api');
const { idDaChave } = require('../src/config');
const { criarSimulador } = require('../examples/simulador/simulador-blip');
const { bloco, script } = require('./helpers');

const LEITURA = { tentativas: 1, espera: 1 };
const TOKEN = 'tk-ficticio-9f8e7d6c5b4a'; const SENHA = 'S3nha-ficticia!'; const CHAVE_GLOBAL = 'gk-1a2b3c4d5e6f';
const SEGREDOS = [TOKEN, SENHA, CHAVE_GLOBAL, encodeURIComponent(SENHA)];

const acao = (type, $title, settings) => ({ $id: `id-${$title}`, type, $title, conditions: [], settings });
const mensagem = (content) => ({ action: { type: 'SendMessage', settings: { type: 'text/plain', content } } });
const globaisCom = (...acoes) => ({ id: 'global-actions', $title: 'Ações globais', $enteringCustomActions: acoes, $leavingCustomActions: [] });

// Um subbot que usa Recursos do bot e do roteador, uma variável que só as ações globais gravam e um token.
function fluxoDoSubbot() {
  const f = {
    a: bloco({ id: 'a', titulo: 'Início', root: true }),
    menu: bloco({ id: 'menu', titulo: 'Menu', entrada: true }),
    fim: bloco({ id: 'fim', titulo: 'Resultado', entrada: true }),
  };
  f.a.$defaultOutput.stateId = 'menu'; f.menu.$defaultOutput.stateId = 'fim'; f.fim.$defaultOutput.stateId = 'fim';
  f.a.$contentActions = [{ input: { bypass: false, variable: 'primeira' } }];
  f.menu.$contentActions = [
    { action: { type: 'SendMessage', settings: { type: 'text/plain', content: '{{resource.saudacao}} Canal {{context.canal}}' } } },
    { input: { bypass: false, variable: 'opcao' } },
  ];
  f.menu.$leavingCustomActions = [
    script('Ler opção', 'function run(opcao) { var o = {{resource.opcoesMenu}}; return o[opcao] || "nada"; }', { inputVariables: ['opcao'], outputVariable: 'escolha' }),
    acao('SetVariable', 'Guardar token', { variable: 'credencialApi', value: '{{resource.tokenApi}}' }),
    script('Montar cabeçalho', 'function run(t) { return "Bearer " + t; }', { inputVariables: ['resource.tokenApi'], outputVariable: 'cabecalho' }),
    acao('ProcessHttp', 'Consultar pedido', { method: 'GET', uri: '{{resource.urlApi}}/pedidos?token={{resource.tokenApi}}', headers: {}, responseStatusVariable: 'status', responseBodyVariable: 'corpo' }),
  ];
  f.fim.$contentActions = [{ action: { type: 'SendMessage', settings: { type: 'text/plain', content: 'Escolha: {{escolha}}' } } }, { input: { bypass: false, variable: 'x' } }];
  return f;
}
const GLOBAIS = globaisCom(
  acao('SetVariable', 'Guardar canal', { variable: 'canal', value: 'whatsapp' }),
  acao('SetVariable', 'Guardar chave', { variable: 'chaveApi', value: CHAVE_GLOBAL }),
);
const DO_BOT = { saudacao: 'Olá do bot.', tokenApi: TOKEN, naoUsado: 'fora', configApi: { tipo: 'application/json', valor: { senha: SENHA } } };
const DO_ROTEADOR = { opcoesMenu: { tipo: 'application/json', valor: { 1: 'segunda via' } }, urlApi: 'https://api.exemplo.com', outroNaoUsado: 'fora' };

const requisicao = (titulo, uri, corpo, extra = {}) => acao('ProcessHttp', titulo, { method: 'GET', uri, headers: {}, responseStatusVariable: 'status', responseBodyVariable: corpo, ...extra });

// Um fluxo que consulta um pedido e o cliente dele (duas requisições de mesmo título), com dados do contato, da
// configuração, de um segredo e do roteador, e um caminho de sucesso e outro de falha.
function fluxoDoPedido() {
  const f = {
    a: bloco({ id: 'a', titulo: 'Início', root: true }), consulta: bloco({ id: 'consulta', titulo: 'Consultar', entrada: true }),
    ok: bloco({ id: 'ok', titulo: 'Pedido achado', entrada: true }), erro: bloco({ id: 'erro', titulo: 'Fora do ar', entrada: true }), volta: bloco({ id: 'volta', titulo: 'Voltar' }),
  };
  f.a.$contentActions = [{ input: { bypass: false, variable: 'primeira' } }]; f.a.$defaultOutput.stateId = 'consulta';
  f.consulta.$contentActions = [mensagem('Olá, {{contact.name}} ({{contact.extras.plano}}). Qual pedido?'), { input: { bypass: false, variable: 'numero' } }];
  f.consulta.$leavingCustomActions = [
    requisicao('Consultar', '{{config.urlApi}}/pedidos/{{numero}}?token={{secret.chaveApi}}', 'pedido'),
    requisicao('Consultar', '{{config.urlApi}}/clientes/{{clienteVip}}', 'cliente', { responseStatusVariable: 'statusCliente' }),
  ];
  f.consulta.$conditionOutputs = [{ stateId: 'ok', conditions: [{ source: 'context', comparison: 'equals', values: ['200'], variable: 'status' }] }];
  f.consulta.$defaultOutput.stateId = 'erro';
  f.ok.$contentActions = [mensagem('{{pedido@situacao}} · {{pedido@itens@0@nome}} · {{cliente@nome}} · {{endereco@cidade}}'), { input: { bypass: false, variable: 'x' } }];
  f.ok.$enteringCustomActions = [script('Resumir', 'function run(c) { return JSON.parse(c).nome.length; }', { inputVariables: ['cliente'], outputVariable: 'tamanho' })];
  f.ok.$defaultOutput.stateId = 'volta'; f.erro.$defaultOutput.stateId = 'volta';
  f.erro.$contentActions = [mensagem('Tente mais tarde.'), { input: { bypass: false, variable: 'x' } }];
  f.volta.$contentActions = []; f.volta.$enteringCustomActions = [acao('Redirect', 'Voltar ao roteador', { address: '{{objRoteador@destination}}', context: { type: 'text/plain', value: 'oi' } })];
  return f;
}

// Vários bots num endereço só, como no Blip: a chave diz qual é.
async function plataforma(bots) {
  const chamadas = [];
  const sims = Object.fromEntries(Object.entries(bots).map(([id, o]) => [id, criarSimulador({ ...o, log: (l) => { if (/\[simulador\] /.test(l)) chamadas.push(`${id} ${l.replace('[simulador] ', '')}`); } })]));
  const s = http.createServer((req, res) => {
    const sim = sims[idDaChave(req.headers.authorization || '')];
    if (!sim) { res.writeHead(401); res.end(); return; }
    sim.emit('request', req, res);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${s.address().port}/commands`, chamadas, sims, fechar: () => new Promise((r) => { s.close(r); s.closeAllConnections(); }) };
}

const CADASTRO = { 'loja-hmg': { id: 'lojahmg', ambiente: 'hmg', authEnv: 'BLIP_AUTH_LOJA', roteador: 'roteador-hmg' }, 'roteador-hmg': { id: 'roteadorhmg', ambiente: 'hmg', authEnv: 'BLIP_AUTH_ROT' } };
const chave = (id) => `Key ${Buffer.from(`${id}:ficticia`).toString('base64')}`;
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bf-preparo-')));

// Uma pasta de projeto e as opções do preparo. bots: o que cada um tem na "plataforma".
async function projeto(t, { subbot = {}, roteador = {}, cadastro = CADASTRO } = {}) {
  const p = await plataforma({ lojahmg: { rascunho: fluxoDoSubbot(), acoesGlobais: GLOBAIS, configuracao: { a: 1 }, recursos: DO_BOT, ...subbot }, roteadorhmg: { recursos: DO_ROTEADOR, ...roteador } });
  t.after(p.fechar);
  const d = tmp();
  fs.writeFileSync(path.join(d, 'bots.json'), JSON.stringify({ bots: cadastro }));
  fs.writeFileSync(path.join(d, '.env'), `BLIP_COMMANDS_URL=${p.url}\nBLIP_AUTH_LOJA=${chave('lojahmg')}\nBLIP_AUTH_ROT=${chave('roteadorhmg')}\n`);
  const cliente = (nome) => api.criarCliente({ bot: cadastro[nome], auth: chave(cadastro[nome].id), url: p.url });
  const opcoes = {
    client: cliente('loja-hmg'), bot: cadastro['loja-hmg'], nome: 'loja-hmg', raiz: d, bots: cadastro, leitura: LEITURA,
    roteador: cadastro['roteador-hmg'] ? { nome: 'roteador-hmg', bot: cadastro['roteador-hmg'], client: cliente('roteador-hmg') } : null,
  };
  return { d, ...p, opcoes, pasta: path.join(d, 'conversa-preparada', 'lojahmg'), preparar: (o = {}) => api.prepararConversa({ ...opcoes, ...o }) };
}

const arquivosDe = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? arquivosDe(path.join(d, x.name)) : [path.join(d, x.name)]));
const retrato = (d) => Object.fromEntries(arquivosDe(d).sort().map((f) => [path.relative(d, f), fs.readFileSync(f, 'utf8')]));
const semSegredo = (texto, onde) => SEGREDOS.forEach((s) => assert.ok(!texto.includes(s), `segredo em ${onde}`));

// Roda o comando numa pasta e devolve o código e o que saiu.
async function comando(d, ...argv) {
  const log = console.log; const err = console.error; const cwd = process.cwd(); const linhas = [];
  console.log = (...a) => linhas.push(a.join(' ')); console.error = (...a) => linhas.push(a.join(' '));
  process.chdir(d);
  try { const codigo = await executar(argv).catch((e) => { linhas.push(`exceção: ${e.message}`); return 2; }); return { codigo, saida: linhas.join('\n') }; } finally { process.chdir(cwd); console.log = log; console.error = err; }
}

module.exports = { requisicao, fluxoDoPedido, LEITURA, TOKEN, SENHA, CHAVE_GLOBAL, SEGREDOS, acao, globaisCom, fluxoDoSubbot, GLOBAIS, DO_BOT, DO_ROTEADOR, CADASTRO, chave, tmp, plataforma, projeto, arquivosDe, retrato, semSegredo, comando, mensagem };
