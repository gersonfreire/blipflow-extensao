'use strict';
// Comparar com outro bot: a parte sem VS Code, contra o simulador.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');
const { criarSimulador } = require('../../examples/simulador/simulador-blip');

const LOJA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'examples', 'fluxo-loja.json'), 'utf8').replace(/^\uFEFF/, ''));

test('compararDoisBots: usa o equivalencias.json da pasta, mostra o que falta no destino e só lê', async () => {
  const comandos = [];
  const s = criarSimulador({ publicado: LOJA, recursos: { lojaFormatoPedido: 'x', lojaOpcoesMenu: 'y' }, log: (m) => comandos.push(m) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${s.address().port}/commands`;
    const lado = (nome, id, ambiente) => ({ nome, bot: { id, ambiente }, cred: n.montarCredencial({ id, ambiente }, 'chave-ficticia', url), roteador: null });
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-bots-'));
    fs.writeFileSync(path.join(raiz, 'equivalencias.json'), JSON.stringify([{ origem: 'abc', destino: 'abc' }]));
    const r = await n.compararDoisBots({ origem: lado('dev', 'lojadev', 'dev'), destino: lado('prd', 'lojaprd', 'prd'), tipo: 'publicado', raiz, leitura: { tentativas: 1, espera: 1 } });
    assert.strictEqual(r.r.iguais, true, r.texto);
    assert.match(r.texto, /equivalencias\.json/);
    assert.match(r.markdown, /^## /);
    assert.ok(!comandos.some((c) => /\] set /.test(c)));
  } finally { await new Promise((r) => { s.close(r); s.closeAllConnections(); }); }
});

test('compararDoisBots: Recurso que o fluxo usa e o destino não tem aparece no texto', async () => {
  const s = criarSimulador({ publicado: LOJA });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${s.address().port}/commands`;
    const lado = (nome, id) => ({ nome, bot: { id, ambiente: 'dev' }, cred: n.montarCredencial({ id, ambiente: 'dev' }, 'chave-ficticia', url), roteador: null });
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-bots-'));
    const r = await n.compararDoisBots({ origem: lado('a', 'lojaadev'), destino: lado('b', 'lojabdev'), tipo: 'publicado', raiz, leitura: { tentativas: 1, espera: 1 } });
    assert.match(r.texto, /✗ Recurso lojaOpcoesMenu: o fluxo usa e o destino não tem/);
  } finally { await new Promise((r) => { s.close(r); s.closeAllConnections(); }); }
});
