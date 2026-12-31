'use strict';
const test = require('node:test');
const assert = require('node:assert');
const n = require('../out/nucleo');

const bot = { id: 'lojasimdev', ambiente: 'dev' };
const de = (id, segredo) => `Key ${Buffer.from(`${id}:${segredo}`).toString('base64')}`;
const url = 'http://127.0.0.1:8787/commands';
const credencial = { auth: de(bot.id, 'sim-abc'), url };

test('cria o bot no simulador e devolve o cadastro e a credencial para o cofre', async () => {
  const novo = { nome: 'sac', id: 'sacsimdev', ambiente: 'dev', authEnv: 'BLIP_AUTH_SAC', chave: de('sacsimdev', 'sim-xyz') };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ status: 'success', resource: novo }) });
  const r = await n.criarBotNoSimulador({ bot, credencial, nome: 'sac', ambiente: 'dev', fetchImpl });
  assert.deepStrictEqual(r.credencial, { auth: novo.chave, url });
  assert.deepStrictEqual(r.novo, { nome: 'sac', id: 'sacsimdev', ambiente: 'dev', authEnv: 'BLIP_AUTH_SAC', cadastrado: false });
  const bots = JSON.parse(n.botsJsonDoEnv(null, [r.novo])).bots;
  assert.deepStrictEqual(bots.sac, { id: 'sacsimdev', ambiente: 'dev', authEnv: 'BLIP_AUTH_SAC' });
});

test('uma resposta com chave que não é simulada é recusada', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ status: 'success', resource: { nome: 'sac', id: 'sacsimdev', ambiente: 'dev', chave: de('sacsimdev', 'real') } }) });
  await assert.rejects(n.criarBotNoSimulador({ bot, credencial, nome: 'sac', ambiente: 'dev', fetchImpl }), /simulada/);
});

test('o nome do bot segue a regra do simulador e não repete um do bots.json', () => {
  assert.strictEqual(n.conferirNomeDeBotNovo('sac-2', {}), null);
  for (const ruim of ['', 'Sac', 'meu bot', '-a']) assert.match(n.conferirNomeDeBotNovo(ruim, {}), /minúsculas/);
  assert.match(n.conferirNomeDeBotNovo('loja-dev', { 'loja-dev': bot }), /já existe/);
});
