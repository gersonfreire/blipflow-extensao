'use strict';
// Enviar e desfazer as ações globais pela extensão: a parte sem VS Code, contra o simulador.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');
const { criarSimulador } = require('../../examples/simulador/simulador-blip');

const EX = path.join(__dirname, '..', '..', 'examples');
const LOJA = JSON.parse(fs.readFileSync(path.join(EX, 'fluxo-loja.json'), 'utf8').replace(/^\uFEFF/, ''));
const DEV = { id: 'lojaexemplodev', ambiente: 'dev' };
const PRD = { id: 'lojaexemploprd', ambiente: 'prd' };
const LEITURA = { tentativas: 1, espera: 1 };
const RASCUNHO = '/buckets/blip_portal:builder_working_global_actions';

const acao = (id, titulo, valor) => ({ $id: id, type: 'SetVariable', $title: titulo, conditions: [], settings: { variable: id, value: valor } });
const globais = (...acoes) => ({ $enteringCustomActions: acoes, $leavingCustomActions: [] });
const ANTES = globais(acao('canal', 'Guardar canal', 'whatsapp'));
const DEPOIS = globais(acao('canal', 'Guardar canal', 'whatsapp'), acao('origem', 'Registrar origem', 'campanha'));

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bf-globais-'));
function arquivo(pasta, nome, dados) { const f = path.join(pasta, nome); fs.writeFileSync(f, JSON.stringify(dados, null, 2)); return f; }

async function cenario({ novo = DEPOIS, base = ANTES } = {}) {
  const comandos = [];
  const s = criarSimulador({ publicado: LOJA, acoesGlobais: ANTES, log: (m) => comandos.push(m) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}/commands`;
  const raiz = tmp();
  const o = { bot: DEV, nome: 'loja-dev', cred: n.montarCredencial(DEV, 'chave-ficticia', url), arquivo: arquivo(raiz, 'novas.json', novo), base: arquivo(raiz, 'base.json', base), leitura: LEITURA };
  return {
    s, raiz, o, comandos, pasta: path.join(raiz, 'backups'),
    sets: () => comandos.filter((c) => /\] set /.test(c)),
    fechar: () => new Promise((r) => { s.close(r); s.closeAllConnections(); }),
  };
}

test('ehAcoesGlobais: pelo conteúdo ou pelo nome do pull; fluxo e "Baixar fluxo" seguem como fluxo', () => {
  const d = tmp();
  assert.strictEqual(n.ehAcoesGlobais(arquivo(d, 'g.json', ANTES)), true);
  assert.strictEqual(n.ehAcoesGlobais(arquivo(d, 'f.json', LOJA)), false);
  assert.strictEqual(n.ehAcoesGlobais(arquivo(d, 'e.json', { flow: LOJA, globalActions: ANTES })), false);
  assert.strictEqual(n.ehAcoesGlobais(arquivo(d, 'lojaexemplodev_acoes-globais_rascunho_2026-12-28.json', {})), true);
  assert.strictEqual(n.ehAcoesGlobais(path.join(d, 'nao-existe.json')), false);
});

test('basesDoPull: a base das ações globais é o pull delas, não o do fluxo', () => {
  const d = tmp();
  const f = arquivo(d, 'lojaexemplodev_fluxo_rascunho_2026-12-28.json', LOJA);
  const g = arquivo(d, 'lojaexemplodev_acoes-globais_rascunho_2026-12-28.json', ANTES);
  assert.deepStrictEqual(n.basesDoPull(d, DEV, 'acoes-globais'), [g]);
  assert.deepStrictEqual(n.basesDoPull(d, DEV), [f]);
});

test('ações globais: a simulação só lê; gravar guarda backup e registro; conferir e desfazer', async () => {
  const c = await cenario();
  try {
    const sim = await n.simularPushGlobais(c.o);
    assert.match(sim.texto, /\+ entrada: Registrar origem/);
    assert.match(sim.texto, /Simulação: nada foi gravado/);
    assert.match(n.resumoDoPushGlobais('loja-dev', DEV, sim.r.plano, 10), /1 nova\(s\), 0 removida\(s\), 0 alterada\(s\)[\s\S]*nada é publicado/);
    assert.deepStrictEqual(c.sets(), []);

    const g = await n.gravarPushGlobais({ ...c.o, backupDir: c.pasta });
    assert.strictEqual(g.r.gravado, true, g.texto);
    assert.ok(fs.existsSync(g.r.backup));
    assert.deepStrictEqual(c.s.dados.get(RASCUNHO), DEPOIS);
    assert.match(g.texto, /Nada foi publicado/);

    const conf = await n.conferirPushDoBot({ bot: DEV, nome: 'loja-dev', cred: c.o.cred, pasta: c.pasta, parte: 'acoes-globais', leitura: LEITURA });
    assert.strictEqual(conf.c.estado, 'confere', conf.texto);
    assert.deepStrictEqual(n.partesComPush(c.pasta, DEV), ['acoes-globais']);

    const dados = { bot: DEV, nome: 'loja-dev', cred: c.o.cred, pasta: c.pasta, parte: 'acoes-globais', leitura: LEITURA };
    const volta = await n.simularDesfazer(dados);
    assert.strictEqual(volta.r.estado, 'pronto', volta.texto);
    assert.match(n.resumoDoDesfazer('loja-dev', DEV, volta.r), /ações globais[\s\S]*0 volta\(m\), 1 sai\(em\), 0 alterada\(s\)/);
    assert.strictEqual(c.sets().length, 1);
    assert.strictEqual((await n.gravarDesfazer(dados)).r.gravado, true);
    assert.deepStrictEqual(c.s.dados.get(RASCUNHO), ANTES);
  } finally { await c.fechar(); }
});

test('ações globais: rascunho mudado depois do pull e não publicado exigem cada um a sua permissão', async () => {
  const c = await cenario();
  try {
    c.s.dados.set(RASCUNHO, globais(acao('canal', 'Guardar canal', 'telefone')));
    const sim = await n.simularPushGlobais(c.o);
    assert.ok(sim.r.plano.semConferencia && sim.r.plano.rascunhoNaoPublicado, sim.texto);
    await assert.rejects(n.gravarPushGlobais({ ...c.o, backupDir: c.pasta, aceitarRascunho: true }), /mudaram no bot depois do pull/);
    await assert.rejects(n.gravarPushGlobais({ ...c.o, backupDir: c.pasta, sobrescrever: true }), /NÃO publicadas/);
    assert.deepStrictEqual(c.sets(), []);
    assert.strictEqual((await n.gravarPushGlobais({ ...c.o, backupDir: c.pasta, sobrescrever: true, aceitarRascunho: true })).r.gravado, true);
  } finally { await c.fechar(); }
});

test('ações globais: segredo novo é recusado e o valor não aparece', async () => {
  const segredo = 'Key ZmljdGljaW86c2VncmVkby1kZS10ZXN0ZS0xMjM0NTY3ODk=';
  const chamada = { $id: 'api', type: 'ProcessHttp', $title: 'Consultar', conditions: [], settings: { method: 'GET', uri: 'https://api.example.com', headers: { Authorization: segredo } } };
  const c = await cenario({ novo: globais(...ANTES.$enteringCustomActions, chamada) });
  try {
    const sim = await n.simularPushGlobais(c.o);
    assert.strictEqual(sim.r.plano.segredosNovos.length, 1, sim.texto);
    assert.ok(!sim.texto.includes(segredo.slice(4)), 'o segredo saiu no relatório');
    await assert.rejects(n.gravarPushGlobais({ ...c.o, backupDir: c.pasta }), (e) => /segredo\(s\) novo\(s\)/.test(e.message) && !e.message.includes(segredo.slice(4)));
    assert.deepStrictEqual(c.sets(), []);
  } finally { await c.fechar(); }
});

test('ações globais: PRD e arquivo de fluxo são recusados antes de falar com o bot', async () => {
  const c = await cenario();
  try {
    await assert.rejects(n.simularPushGlobais({ ...c.o, bot: PRD }), /PRD é somente leitura/);
    await assert.rejects(n.gravarPushGlobais({ ...c.o, bot: PRD, backupDir: c.pasta }), /PRD é somente leitura/);
    await assert.rejects(n.simularPushGlobais({ ...c.o, arquivo: path.join(EX, 'fluxo-loja.json') }), /parece um fluxo/);
    assert.deepStrictEqual(c.comandos, []);
  } finally { await c.fechar(); }
});

test('avisoDoDesfazer: fala das ações globais quando é delas', () => {
  assert.match(n.avisoDoDesfazer('loja-dev', { estado: 'sem-registro', parte: 'acoes-globais' }), /das ações globais/);
  assert.match(n.avisoDoDesfazer('loja-dev', { estado: 'sem-registro', parte: 'fluxo' }), /do fluxo/);
});
