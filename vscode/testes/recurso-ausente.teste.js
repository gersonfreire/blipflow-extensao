'use strict';
// O cartão do painel de conversa quando falta um Recurso: a causa, os que faltam e os botões que resolvem.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');

const EXEMPLOS = path.join(__dirname, '..', '..', 'examples');
const BOTS = { 'loja-hmg': { id: 'lojahmg', ambiente: 'hmg', roteador: 'roteador-hmg' }, 'roteador-hmg': { id: 'roteadorhmg', ambiente: 'hmg' } };

function projeto() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bf-ausente-')));
  fs.mkdirSync(path.join(d, 'fluxos-baixados'));
  const fluxo = path.join(d, 'fluxos-baixados', 'lojahmg_fluxo_rascunho_2026-12-24.json');
  fs.copyFileSync(path.join(EXEMPLOS, 'fluxo-loja.json'), fluxo);
  return { d, fluxo };
}
function baixar(d, pasta, manifesto, nomes) {
  const p = path.join(d, 'recursos-baixados', pasta);
  fs.mkdirSync(p, { recursive: true });
  for (const x of nomes) fs.copyFileSync(path.join(EXEMPLOS, 'recursos', `${x}.json`), path.join(p, `${x}.json`));
  fs.writeFileSync(path.join(p, '_manifesto.json'), JSON.stringify({ ...manifesto, recursos: [] }));
  return p;
}
// Como o painel monta a sessão.
const sessao = (d, fluxo, recursos) => new n.SessaoConversa(() => ({ texto: fs.readFileSync(fluxo, 'utf8'), arquivo: fluxo }),
  { recursos, origemRecursos: { procuradas: recursos === undefined ? n.lugaresDeRecursos(fluxo) : [], raiz: d, bots: BOTS } }, ['oi', '2']);

test('painel: sem pasta de Recursos, o cartão diz onde procurou e oferece a baixada, o bot e o roteador', async () => {
  const { d, fluxo } = projeto();
  const pasta = baixar(d, 'lojahmg_2026-12-24', { bot: 'loja-hmg', id: 'lojahmg', data: '2026-12-24T10:00:00Z' }, ['lojaOpcoesMenu', 'lojaFormatoPedido']);
  assert.strictEqual(n.pastaDeRecursos(fluxo), null);
  const s = await sessao(d, fluxo).ateAPergunta();
  assert.strictEqual(s.fim.motivo, 'erro-script');
  const html = n.htmlDaConversa(s, { raiz: d });
  assert.ok(!html.includes('--recursos'), 'a dica da linha de comando não serve no painel');
  assert.match(html, /Faltam 2 Recursos\.<\/b> A conversa rodou sem nenhuma pasta de Recursos: não existe fluxos-baixados[\\/]recursos nem recursos\./);
  assert.match(html, /<code>lojaOpcoesMenu<\/code>: parou a conversa; usado no bloco &quot;\[INPUT\] Menu principal&quot;/);
  assert.match(html, /<button data-usar="0">Usar recursos-baixados[\\/]lojahmg_2026-12-24<\/button> <span class="nota">loja-hmg, baixada em 24\/12\/2026: tem os 2 que faltam/);
  assert.match(html, /data-baixar="loja-hmg">Baixar de loja-hmg \(HMG\)</);
  assert.match(html, /data-baixar="roteador-hmg">Baixar do roteador roteador-hmg \(HMG\)</);
  assert.match(html, /data-baixar="">Baixar de outro bot…</);
  assert.match(html, /data-escolher="1"/);

  // "Usar": a conversa anda, com as mesmas respostas, e o cartão some.
  const depois = await sessao(d, fluxo, n.somarRecursos(undefined, s.recursosAusentes.outras[0].pasta, s.recursosAusentes)).ateAPergunta();
  assert.strictEqual(s.recursosAusentes.outras[0].pasta, pasta);
  assert.strictEqual(depois.recursosAusentes, null);
  assert.strictEqual(depois.passos.at(-1).titulo, '[INPUT] Número do pedido');
  assert.ok(!n.htmlDaConversa(depois).includes('class="ausentes'));
});

test('painel: num subbot, a pasta do roteador completa a do bot', async () => {
  const { d, fluxo } = projeto();
  const doBot = baixar(d, 'lojahmg_1', { bot: 'loja-hmg', id: 'lojahmg' }, ['lojaFormatoPedido']);
  const doRoteador = baixar(d, 'roteadorhmg_1', { bot: 'roteador-hmg', id: 'roteadorhmg' }, ['lojaOpcoesMenu']);
  const s = await sessao(d, fluxo, doBot).ateAPergunta();
  assert.match(n.htmlDaConversa(s, { raiz: d }), /Falta 1 Recurso\.<\/b> Procurei em recursos-baixados[\\/]lojahmg_1: tem 1 dos 2 Recursos/);
  const juntas = n.somarRecursos(doBot, doRoteador, s.recursosAusentes);
  assert.deepStrictEqual(juntas, [doBot, doRoteador]);
  assert.strictEqual((await sessao(d, fluxo, juntas).ateAPergunta()).recursosAusentes, null);
  // O que acabou de vir do próprio bot decide; a mesma pasta não entra duas vezes.
  assert.deepStrictEqual(n.somarRecursos([doBot, doRoteador], 'nova', s.recursosAusentes, { naFrente: true }), ['nova', doBot, doRoteador]);
  assert.deepStrictEqual(n.somarRecursos([doBot, doRoteador], doRoteador, s.recursosAusentes), [doBot, doRoteador]);
  // A pasta de antes não tinha nada do fluxo: sai.
  assert.strictEqual(n.somarRecursos('outra', doBot, { ...s.recursosAusentes, tinha: { total: 3, doFluxo: 0 } }), doBot);
});

test('painel: nome com outra grafia pede para corrigir, sem botão de baixar', async () => {
  const { d, fluxo } = projeto();
  const p = baixar(d, 'lojahmg_1', { id: 'lojahmg' }, ['lojaFormatoPedido']);
  fs.writeFileSync(path.join(p, 'LojaOpcoesMenu.json'), '{}');
  const html = n.htmlDaConversa(await sessao(d, fluxo, p).ateAPergunta(), { raiz: d });
  assert.match(html, /a pasta tem &quot;LojaOpcoesMenu&quot;: muda só a grafia/);
  assert.match(html, /Corrija o nome no fluxo ou o arquivo na pasta/);
  assert.ok(!html.includes('data-baixar'));
});

test('configDoCenario: "recursos" com uma lista de pastas chega com os caminhos completos', () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bf-ausente-')));
  const arq = path.join(d, 'a.roteiro.json');
  fs.writeFileSync(arq, JSON.stringify({ recursos: ['bot', 'roteador', { extra: '1' }], cenarios: [{ respostas: [] }] }));
  assert.deepStrictEqual(n.configDoCenario(arq, 0).recursos, [path.join(d, 'bot'), path.join(d, 'roteador'), { extra: '1' }]);
});
