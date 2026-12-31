'use strict';
// Procurar em todos os bots: a parte sem VS Code, contra o simulador.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');
const { criarSimulador } = require('../../examples/simulador/simulador-blip');

const LOJA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'examples', 'fluxo-loja.json'), 'utf8').replace(/^\uFEFF/, ''));

test('procurarNosBots: acha o Recurso, informa o bot sem chave e guarda a cópia na pasta do projeto', async () => {
  const comandos = [];
  const s = criarSimulador({ publicado: LOJA, log: (m) => comandos.push(m) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${s.address().port}/commands`;
    const bot = { id: 'lojadev', ambiente: 'dev' };
    const bots = [{ nome: 'loja', bot, cred: n.montarCredencial(bot, 'chave-ficticia', url) }, { nome: 'outra', bot: { id: 'outradev', ambiente: 'dev' }, cred: null }];
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-procurar-'));
    const o = { bots, termo: 'lojaOpcoesMenu', tipo: 'publicado', raiz, leitura: { tentativas: 1, espera: 1 } };
    const r = await n.procurarNosBots(o);
    assert.ok(r.r.total > 0, r.texto);
    assert.match(r.texto, /outra[\s\S]*sem chave no cofre/);
    assert.ok(fs.existsSync(path.join(raiz, 'busca-local', 'lojadev_publicado.json')));
    const antes = comandos.length;
    assert.strictEqual((await n.procurarNosBots({ ...o, offline: true })).r.total, r.r.total);
    assert.strictEqual(comandos.length, antes);
    assert.ok(!comandos.some((c) => /\] set /.test(c)));
  } finally { await new Promise((r) => { s.close(r); s.closeAllConnections(); }); }
});
