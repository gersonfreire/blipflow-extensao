'use strict';
// O outro bot de um redirecionamento, no painel: o que cada estado oferece, o botão que prepara os destinos e a conversa igual.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');
const { acao, mensagem } = require('../../test/helpers-preparo');
const { bloco } = require('../../test/helpers');

const destino = (o) => ({ endereco: 'retencao', papel: 'servico', estado: 'preparado', bot: { nome: 'loja-retencao', id: 'lojaretencao', ambiente: 'hmg' }, sugestao: null, arquivo: 'x.json', pasta: 'x', ...o });
function fluxo() {
  const f = { a: bloco({ id: 'a', titulo: 'Início', root: true }), r: bloco({ id: 'r', titulo: 'Ir' }) };
  f.a.$contentActions = [mensagem('{{random.integer}}'), { input: { bypass: false, variable: 'plano' } }]; f.a.$defaultOutput.stateId = 'r';
  f.r.$enteringCustomActions = [acao('SetVariable', 'Sortear', { variable: 'sorteio', value: '{{random.integer}}' }), acao('Redirect', 'Ir para retenção', { address: 'retencao', context: { type: 'text/plain', value: 'Quero {{plano}}' } })];
  return f;
}

test('destino: preparado conversa, sem preparo prepara antes, e nos outros casos diz o que falta', () => {
  assert.match(n.htmlDoDestino(destino()), /<button data-destino="conversar">Conversar com o destino<\/button> <span class="nota">loja-retencao, numa conversa nova/);
  assert.match(n.htmlDoDestino(destino({ papel: 'roteador' })), /o roteador loja-retencao/);
  assert.match(n.htmlDoDestino(destino({ estado: 'sem-preparo' })), /<button data-destino="preparar">Preparar e conversar com loja-retencao</);
  const sem = (o) => { const h = n.htmlDoDestino(destino({ bot: null, ...o })); assert.ok(!h.includes('<button'), h); return h; };
  assert.match(sem({ estado: 'sem-lista' }), /diga de que bot é o serviço &quot;retencao&quot; no servicos-roteador\.json/);
  assert.match(sem({ estado: 'sem-bot' }), /ponha o &quot;bot&quot; do serviço/);
  assert.match(sem({ estado: 'nao-existe', sugestao: 'retenção' }), /o mais parecido é &quot;retenção&quot;/);
  assert.match(sem({ estado: 'bot-desconhecido', bot: { nome: 'x<b>', id: null, ambiente: null } }), /x&lt;b&gt;, que não está no bots\.json/);
  assert.strictEqual(sem({ estado: 'dinamico' }), '');
});

test('painel: o fim num redirecionamento mostra o destino, e o quadro oferece preparar os que faltam', async () => {
  const s = new n.SessaoConversa(() => fluxo(), {}, []);
  await s.ateAPergunta(); const antes = await s.responder('cancelar');
  assert.deepStrictEqual(antes.redirecionamento, { endereco: 'retencao', modelo: 'retencao', contexto: 'Quero cancelar' });
  assert.match(n.htmlDaConversa(antes, { destino: destino() }), /class="fim[^>]*>.*data-destino="conversar"/s);
  assert.ok(!n.htmlDaConversa(antes).includes('data-destino'));
  // Outra simulação com estas opções dá a mesma conversa, com o mesmo sorteio.
  assert.strictEqual((await n.api.simularConversa(fluxo(), s.opcoesDeAgora())).variaveis.sorteio, antes.variaveis.sorteio);
  assert.strictEqual((await s.desfazer()).redirecionamento, null);

  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bf-destinos-')));
  fs.writeFileSync(path.join(d, 'servicos-roteador.json'), JSON.stringify([{ nome: 'retencao', bot: 'loja-retencao' }]));
  const arquivo = path.join(d, 'f.json'); fs.writeFileSync(arquivo, JSON.stringify(fluxo()));
  const l = n.api.conferirConversa(arquivo, { raiz: d, bots: { 'loja-retencao': { id: 'lojaretencao', ambiente: 'hmg' } } });
  assert.strictEqual(l.destinos[0].estado, 'sem-preparo');
  assert.ok(!n.htmlDoPreparo(l, { raiz: d }).includes('data-preparar-destinos'), 'antes, o próprio bot');
  const preparada = { pasta: path.join(d, 'conversa-preparada', 'loja'), bot: { nome: 'loja', id: 'loja' }, roteador: null, data: new Date().toISOString(), falhas: [] };
  assert.match(n.htmlDoPreparo({ ...l, preparada }, { raiz: d }), /data-preparar-destinos="1" title="[^"]*loja-retencao">Preparar o destino</);
});
