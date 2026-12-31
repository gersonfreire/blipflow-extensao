'use strict';
// A conversa do painel como cenário de um roteiro, sem VS Code: da sessão ao roteiro que passa, os roteiros
// que servem para um fluxo e os textos. Rode com "npm test" na pasta vscode/.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');

const EX = path.join(__dirname, '..', '..', 'examples');
const LOJA = path.join(EX, 'fluxo-loja.json');
const RECURSOS = path.join(EX, 'recursos');

test('a conversa da SessaoConversa vira um cenário que passa e que o Test Explorer lista', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'blipflow-cenario-'));
  try {
    fs.cpSync(EX, path.join(d, 'examples'), { recursive: true });
    const fluxo = path.join(d, 'examples', 'fluxo-loja.json');
    const entrada = { texto: fs.readFileSync(fluxo, 'utf8'), arquivo: fluxo };
    const conversa = { recursos: path.join(d, 'examples', 'recursos') };
    const s = new n.SessaoConversa(() => entrada, conversa);
    await s.ateAPergunta();
    await s.responder('oi');
    const e = await s.responder('3');
    assert.ok(n.podeVirarCenario(e));
    const roteiro = n.roteiroAoLado(fluxo);
    assert.strictEqual(path.basename(roteiro), 'fluxo-loja.roteiro.json');
    const plano = await n.api.planejarCenario({ fluxo: entrada, conversa: { ...conversa, respostas: e.respostas }, roteiro, nome: 'Atendente' });
    assert.ok(plano.ok, plano.problemas.join('\n'));
    assert.deepStrictEqual(plano.cenario.esperado.caminho, e.passos.map((p) => p.titulo), 'o caminho do painel');
    assert.match(n.resumoDoPlano(plano), /^2 resposta\(s\) e 5 bloco\(s\)$/);
    n.api.gravarCenario(plano);
    assert.deepStrictEqual(n.cenariosDoRoteiro(fs.readFileSync(roteiro, 'utf8')).cenarios.map((c) => c.nome), ['Atendente']);
    assert.ok((await n.api.rodarRoteiro(roteiro)).ok);
    // Aberto no painel, o cenário gravado é a mesma conversa.
    const c = n.configDoCenario(roteiro, 0);
    const s2 = new n.SessaoConversa(() => entrada, { recursos: c.recursos, http: c.http, variaveis: c.variaveis }, c.respostas);
    assert.deepStrictEqual((await s2.ateAPergunta()).passos.map((p) => p.titulo), e.passos.map((p) => p.titulo));
    await s.fechar(); await s2.fechar();
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('podeVirarCenario: não com a conversa vazia, com erro de leitura ou parada por um problema', async () => {
  const s = new n.SessaoConversa(() => ({ texto: fs.readFileSync(LOJA, 'utf8') }), {}, ['oi', '3']);
  assert.strictEqual(n.podeVirarCenario(s.estado()), false);
  const semRecursos = await s.ateAPergunta(); // o script do menu lê um Recurso que falta
  assert.strictEqual(semRecursos.fim.motivo, 'erro-script');
  assert.strictEqual(n.podeVirarCenario(semRecursos), false);
  const boa = await new n.SessaoConversa(() => ({ texto: fs.readFileSync(LOJA, 'utf8') }), { recursos: RECURSOS }, ['oi']).ateAPergunta();
  assert.strictEqual(n.podeVirarCenario(boa), true);
});

test('roteirosPossiveis: só os do mesmo fluxo ou sem fluxo, com lista de cenários; o de origem vem antes', () => {
  const p = (x) => path.join(EX, 'conversas', x);
  const lidos = [
    { arquivo: p('b.roteiro.json'), texto: '{ "fluxo": "../fluxo-loja.json", "cenarios": [{ "nome": "Um" }, {}] }' },
    { arquivo: p('a.roteiro.json'), texto: '\uFEFF{ "cenarios": [] }' },
    { arquivo: p('c.roteiro.json'), texto: '{ "fluxo": "../fluxo-loja.json", "cenarios": [] }' },
    { arquivo: p('outro.roteiro.json'), texto: '{ "fluxo": "../fluxo-com-problemas.json", "cenarios": [] }' },
    { arquivo: p('um-so.roteiro.json'), texto: '{ "fluxo": "../fluxo-loja.json", "respostas": ["1"] }' },
    { arquivo: p('quebrado.roteiro.json'), texto: '{' },
  ];
  assert.deepStrictEqual(n.roteirosPossiveis(lidos, LOJA).map((r) => path.basename(r.arquivo)), ['b.roteiro.json', 'c.roteiro.json', 'a.roteiro.json']);
  const l = n.roteirosPossiveis(lidos, LOJA, p('c.roteiro.json'));
  assert.strictEqual(path.basename(l[0].arquivo), 'c.roteiro.json');
  assert.deepStrictEqual(l[1].nomes, ['Um', 'cenário 2']);
  assert.strictEqual(l[2].semFluxo, true);
});

test('nome do arquivo e o texto do que foi achado, sem o valor', () => {
  assert.strictEqual(n.comFinalDeRoteiro(path.join('x', 'teste.json')), path.join('x', 'teste.roteiro.json'));
  assert.strictEqual(n.comFinalDeRoteiro(path.join('x', 'teste')), path.join('x', 'teste.roteiro.json'));
  assert.strictEqual(n.comFinalDeRoteiro(path.join('x', 'teste.roteiro.json')), path.join('x', 'teste.roteiro.json'));
  assert.strictEqual(path.basename(n.roteiroAoLado(path.join('x', 'plano-v4.fluxo.json'))), 'plano-v4.roteiro.json');
  const plano = { pessoais: [{ tipo: 'CPF', onde: 'resposta 2', troca: '111.444.777-35' }, { tipo: 'e-mail', onde: 'resposta 3', troca: null }] };
  assert.strictEqual(n.dadosAchados(plano), 'CPF (resposta 2) e e-mail (resposta 3)');
});
