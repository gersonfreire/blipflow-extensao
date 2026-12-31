'use strict';
const test = require('node:test');
const assert = require('node:assert');
const n = require('../out/nucleo');

const bot = { id: 'lojasimdev', ambiente: 'dev' };
const chave = `Key ${Buffer.from(`${bot.id}:sim-abc`).toString('base64')}`;

test('chave simulada é recusada para um endereço de fora da máquina', () => {
  assert.throws(() => n.montarCredencial(bot, chave, 'https://contrato.http.msging.net/commands'), /simulada/);
  assert.strictEqual(n.montarCredencial(bot, chave, 'http://127.0.0.1:8787/commands').auth, chave);
});
