'use strict';
// O indicador do rascunho sem VS Code: qual bot acompanhar, quando ler e o que mostrar em cada situação,
// contra o simulador da API, nunca contra um bot real. O relógio é controlado pelo teste.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');
const { criarSimulador } = require('../../examples/simulador/simulador-blip');

const LOJA = path.join(__dirname, '..', '..', 'examples', 'fluxo-loja.json');
const loja = () => JSON.parse(fs.readFileSync(LOJA, 'utf8').replace(/^\uFEFF/, ''));
const DEV = { id: 'lojaexemplodev', ambiente: 'dev' };
const PRD = { id: 'lojaexemploprd', ambiente: 'prd' };
const URI = '/buckets/blip_portal:builder_working_flow';
const LEITURA = { tentativas: 1, espera: 1 };
const MIN = 60000;
const T0 = Date.parse('2026-12-23T12:00:00Z');

async function cenario({ minutos = 5 } = {}) {
  const gets = [];
  const s = criarSimulador({ publicado: loja(), log: (m) => { if (/\] (get|set) /.test(m)) gets.push(m); } });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}/commands`;
  const relogio = { t: T0 };
  const pasta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bf-rascunho-')), 'backups');
  const r = new n.RascunhosAcompanhados(() => n.intervaloDoRascunho(minutos), () => relogio.t);
  const a = { nome: 'loja-dev', bot: DEV, cred: n.montarCredencial(DEV, 'segredo-dev', url), pasta };
  let aberto = true;
  const fechar = () => (aberto ? new Promise((ok) => { aberto = false; s.close(ok); s.closeAllConnections(); }) : Promise.resolve());
  return { sim: s, gets, relogio, r, a, pasta, fechar, texto: () => n.textoDoRascunho(a.nome, r.estado(a), relogio.t), pull: (dados = loja()) => n.api.registrarPull({ pasta, bot: DEV, dados, agora: new Date(relogio.t) }) };
}

test('indicador: sem chave, sem pull nem push e registro estragado não falam com o Blip', async () => {
  const c = await cenario();
  try {
    const semChave = { ...c.a, cred: null };
    assert.strictEqual(c.r.estado(semChave).situacao, 'sem-chave');
    assert.match(n.textoDoRascunho('loja-dev', c.r.estado(semChave)).barra, /\$\(key\) loja-dev: sem chave/);
    assert.strictEqual(c.r.estado(c.a).situacao, 'sem-referencia');
    assert.match(c.texto().frase, /Ainda não há pull do rascunho nem push de loja-dev nesta pasta/);
    c.pull();
    assert.strictEqual(c.r.devida(semChave, true), false);
    await c.r.ler(semChave);
    fs.writeFileSync(path.join(c.pasta, 'lojaexemplodev_fluxo_ultimo-pull.json'), '{');
    assert.strictEqual(c.r.estado(c.a).situacao, 'sem-referencia');
    assert.match(c.texto().frase, /não pôde ser lido.*Faça um pull do rascunho/);
    assert.strictEqual(c.r.devida(c.a, true), false);
    assert.match(n.textoDoRascunho(null, null).barra, /escolher o bot/);
    assert.strictEqual(c.gets.length, 0);
  } finally { await c.fechar(); }
});

test('indicador: igual logo depois do pull, sem ler; depois lê a cada intervalo e ao voltar para a janela', async () => {
  const c = await cenario();
  try {
    c.pull();
    assert.deepStrictEqual([c.r.estado(c.a).situacao, c.r.estado(c.a).proxima], ['igual', T0 + 5 * MIN]);
    assert.match(c.texto().barra, /^\$\(check\) loja-dev: rascunho igual$/);
    c.relogio.t = T0 + 30000;
    assert.strictEqual(c.r.devida(c.a, true), false, 'voltar para a janela em menos de um minuto não lê');
    c.relogio.t = T0 + 2 * MIN;
    assert.deepStrictEqual([c.r.devida(c.a), c.r.devida(c.a, true)], [false, true]);
    c.relogio.t = T0 + 5 * MIN;
    assert.strictEqual(c.r.estado(c.a).situacao, 'por-conferir');
    assert.ok(c.r.devida(c.a));
    const p = c.r.ler(c.a, { leitura: LEITURA });
    assert.strictEqual(c.r.estado(c.a).situacao, 'lendo');
    await Promise.all([p, c.r.ler(c.a, { leitura: LEITURA })]);
    assert.deepStrictEqual(c.gets, [`[simulador] get ${URI}`], 'dois pedidos juntos, uma leitura só');
    assert.deepStrictEqual([c.r.estado(c.a).situacao, c.r.estado(c.a).em, c.r.devida(c.a)], ['igual', T0 + 5 * MIN, false]);

    // Uma hora com a janela em uso: 12 leituras, um get cada.
    c.gets.length = 0;
    for (let i = 0; i < 60; i++) { c.relogio.t += MIN; if (c.r.devida(c.a)) await c.r.ler(c.a, { leitura: LEITURA }); }
    assert.strictEqual(c.gets.length, 12);
  } finally { await c.fechar(); }
});

test('indicador: o Builder salvar sem mudar nada continua igual; mudança de verdade é avisada até o próximo pull', async () => {
  const c = await cenario();
  try {
    c.pull();
    const ler = async () => { c.relogio.t += 5 * MIN; await c.r.ler(c.a, { leitura: LEITURA }); return c.r.estado(c.a); };
    c.sim.dados.set(URI, Object.fromEntries(Object.entries(loja()).reverse().map(([id, b]) => [id, { ...b, $$hashKey: 'object:7', $invalid: false }])));
    assert.strictEqual((await ler()).situacao, 'igual');

    const [x, y] = Object.keys(loja());
    const arrastado = loja();
    arrastado[x].$position = { left: '1px', top: '2px' };
    c.sim.dados.set(URI, arrastado);
    assert.strictEqual((await ler()).situacao, 'mudou');
    assert.deepStrictEqual([c.texto().barra, c.texto().alerta], ['$(warning) loja-dev: 1 bloco mudou de lugar', true]);

    const editado = loja();
    editado[x].$title = 'Outro título'; editado[y].$title = 'Mais um';
    c.sim.dados.set(URI, editado);
    const e = await ler();
    assert.strictEqual(c.texto().barra, '$(warning) loja-dev: rascunho mudou (2 blocos)');
    assert.match(c.texto().frase, /mudou no Builder depois do último pull \(.*\): 2 blocos\. Última leitura: /);
    assert.deepStrictEqual(n.acoesDoRascunho(c.a, e, 2).map((o) => o.acao), ['diferencas', 'conferir', 'pull', 'trocar', 'intervalo']);
    assert.match(path.basename(n.gravarRascunhoRelido(e.c)), /_rascunho-depois-do-pull_/);

    // Uma falha não esconde a mudança já vista.
    c.sim.dados.delete(URI);
    assert.strictEqual((await ler()).situacao, 'mudou');
    assert.match(c.texto().frase, /A tentativa mais recente falhou: Blip recusou get/);

    c.relogio.t += 1000;
    c.pull(editado);
    assert.strictEqual(c.r.estado(c.a).situacao, 'igual', 'o pull novo é a referência');
    assert.strictEqual(c.r.estado(c.a).erro, undefined);
    assert.strictEqual(c.gets.filter((g) => / set /.test(g)).length, 0);
  } finally { await c.fechar(); }
});

test('indicador: push desfeito por uma aba antiga oferece reenviar; a leitura da vigia vale para o indicador', async () => {
  const c = await cenario();
  try {
    const enviado = loja();
    const [x] = Object.keys(enviado);
    enviado[x].$title = 'Título novo';
    fs.mkdirSync(c.pasta, { recursive: true });
    fs.writeFileSync(path.join(c.pasta, 'antes.json'), JSON.stringify(loja()));
    fs.writeFileSync(path.join(c.pasta, 'lojaexemplodev_fluxo_enviado.json'), JSON.stringify(enviado));
    fs.writeFileSync(path.join(c.pasta, 'lojaexemplodev_fluxo_ultimo-push.json'), JSON.stringify({ bot: DEV.id, parte: 'fluxo', data: new Date(T0).toISOString(), hash: '', enviado: 'lojaexemplodev_fluxo_enviado.json', backup: 'antes.json' }));
    c.sim.dados.set(URI, enviado);
    c.relogio.t += MIN;
    const daVigia = await n.conferirPushDoBot({ bot: DEV, nome: 'loja-dev', cred: c.a.cred, pasta: c.pasta, leitura: LEITURA });
    c.r.aproveitar(c.a, daVigia.c);
    assert.deepStrictEqual([c.r.estado(c.a).situacao, c.r.estado(c.a).em], ['igual', T0 + MIN]);
    assert.strictEqual(c.gets.length, 1, 'a leitura foi só a da vigia');

    c.sim.dados.set(URI, loja());
    c.relogio.t += 30 * MIN;
    await c.r.ler(c.a, { leitura: LEITURA });
    const e = c.r.estado(c.a);
    assert.strictEqual(e.situacao, 'desfeito');
    assert.strictEqual(c.texto().barra, '$(warning) loja-dev: push desfeito');
    assert.match(c.texto().frase, /^1 mudança do último push \(.*\) em loja-dev voltou ao que era antes dele: uma aba antiga do Builder/);
    assert.deepStrictEqual(n.acoesDoRascunho(c.a, e, 1).map((o) => o.acao), ['diferencas', 'reenviar', 'conferir', 'pull', 'intervalo']);
    assert.ok(!n.acoesDoRascunho({ ...c.a, bot: PRD }, e, 1).some((o) => o.acao === 'reenviar'), 'PRD não oferece gravação');
  } finally { await c.fechar(); }
});

test('indicador: o que o "Conferir o último push" leu vai para a barra, menos depois de um pull mais novo', async () => {
  const c = await cenario();
  try {
    const enviado = loja();
    enviado[Object.keys(enviado)[0]].$title = 'Título novo';
    fs.mkdirSync(c.pasta, { recursive: true });
    fs.writeFileSync(path.join(c.pasta, 'antes.json'), JSON.stringify(loja()));
    fs.writeFileSync(path.join(c.pasta, 'enviado.json'), JSON.stringify(enviado));
    fs.writeFileSync(path.join(c.pasta, 'lojaexemplodev_fluxo_ultimo-push.json'), JSON.stringify({ bot: DEV.id, parte: 'fluxo', data: new Date(T0).toISOString(), hash: '', enviado: 'enviado.json', backup: 'antes.json' }));
    const conferirPush = async () => (await n.conferirPushDoBot({ bot: DEV, nome: 'loja-dev', cred: c.a.cred, pasta: c.pasta, leitura: LEITURA })).c;
    // Um minuto depois do push, uma aba antiga já salvou por cima; a barra ainda não leu.
    c.relogio.t += MIN;
    c.sim.dados.set(URI, loja());
    assert.strictEqual(c.r.estado(c.a).situacao, 'igual');
    c.r.aproveitar(c.a, await conferirPush());
    assert.deepStrictEqual([c.r.estado(c.a).situacao, c.r.estado(c.a).em, c.texto().barra], ['desfeito', T0 + MIN, '$(warning) loja-dev: push desfeito']);
    // Com um pull mais novo, a barra compara com ele: conferir com o push de antes não apaga o que ela sabe.
    c.relogio.t += MIN;
    c.pull();
    c.sim.dados.set(URI, enviado);
    c.relogio.t += MIN;
    await c.r.ler(c.a, { leitura: LEITURA });
    assert.strictEqual(c.r.estado(c.a).situacao, 'mudou');
    const doPush = await conferirPush();
    assert.strictEqual(doPush.estado, 'confere');
    c.r.aproveitar(c.a, doPush);
    assert.strictEqual(c.r.estado(c.a).situacao, 'mudou');
  } finally { await c.fechar(); }
});

test('indicador: sem rede, mostra que não deu para ler, espera cada vez mais e volta sozinho', async () => {
  const c = await cenario();
  try {
    c.pull();
    await c.fechar();
    const esperas = [];
    for (let i = 0; i < 6; i++) {
      c.relogio.t = c.r.estado(c.a).proxima;
      await c.r.ler(c.a, { leitura: LEITURA });
      esperas.push((c.r.estado(c.a).proxima - c.relogio.t) / MIN);
    }
    assert.deepStrictEqual(esperas, [10, 20, 40, 60, 60, 60]);
    c.relogio.t += 2 * MIN;
    assert.strictEqual(c.r.devida(c.a, true), false, 'com falha, voltar para a janela não insiste');
    assert.strictEqual(c.r.estado(c.a).situacao, 'sem-leitura');
    assert.deepStrictEqual([c.texto().barra, c.texto().alerta], ['$(debug-disconnect) loja-dev: não deu para ler o rascunho', false]);
    assert.match(c.texto().frase, /sem conexão com o Blip \(ECONNREFUSED\)\. Na última leitura \(.*\), ele era igual ao do último pull/);
    assert.ok(!c.texto().frase.includes('segredo'));
    assert.strictEqual(n.explicarFalha(new Error('HTTP 401 em get /x')), 'o Blip recusou a chave (HTTP 401)');
    assert.strictEqual(n.explicarFalha(new Error('HTTP 503 em get /x')), 'o Blip está com erro (HTTP 503)');
  } finally { await c.fechar(); }
});

test('indicador: intervalo (0 desliga, 1 a 240 min) e o bot acompanhado', () => {
  assert.deepStrictEqual([5, 0, -1, 0.2, 30, 999, undefined, 'x'].map((m) => n.intervaloDoRascunho(m) / MIN), [5, 0, 0, 1, 30, 240, 5, 5]);
  const datas = { a: '2026-12-23T10:00:00Z', b: '2026-12-23T11:00:00Z', c: null };
  const dataDe = (x) => datas[x];
  assert.strictEqual(n.botDoIndicador(['a', 'b', 'c'], dataDe), 'b', 'o do último pull ou push');
  assert.strictEqual(n.botDoIndicador(['a', 'b', 'c'], dataDe, { nome: 'c', data: '2026-12-23T11:30:00Z' }), 'c', 'a escolha vale');
  assert.strictEqual(n.botDoIndicador(['a', 'b', 'c'], dataDe, { nome: 'c', data: '2026-12-23T10:30:00Z' }), 'b', 'até o próximo pull ou push');
  assert.strictEqual(n.botDoIndicador(['c'], dataDe), 'c');
  assert.strictEqual(n.botDoIndicador(['c', 'd'], () => null), null);
  assert.strictEqual(n.botDoIndicador(['a'], dataDe, { nome: 'apagado', data: '2026-12-24T00:00:00Z' }), 'a');
});
