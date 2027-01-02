'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');

const CODIGO = 'a'.repeat(32);
function pasta() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'blipflow-sim-')); const raiz = path.join(base, 'blip'); fs.mkdirSync(raiz);
  fs.writeFileSync(path.join(raiz, 'simulador.json'), '{}');
  return { base, raiz, anotar: (pagina) => fs.writeFileSync(path.join(raiz, 'pagina.json'), JSON.stringify({ pagina })) };
}

test('liga pela configuração, pela pasta ao lado ou pelo comando instalado', () => {
  const { base, raiz } = pasta();
  assert.ok(n.ehPastaDoSimulador(raiz)); assert.ok(!n.ehPastaDoSimulador(base));
  assert.deepStrictEqual(n.comoLigar(raiz), { comando: 'blipflow-simulador iniciar .' });
  const sim = path.join(base, 'blipflow-simulador'); const arquivo = path.join(sim, 'bin', 'blipflow-simulador.js');
  fs.mkdirSync(path.dirname(arquivo), { recursive: true }); fs.writeFileSync(arquivo, '');
  assert.deepStrictEqual(n.comoLigar(raiz), { arquivo });
  assert.deepStrictEqual(n.comoLigar(raiz, sim), { arquivo }); assert.deepStrictEqual(n.comoLigar(raiz, arquivo), { arquivo });
  for (const ruim of [path.join(base, 'nada'), 'blipflow-simulador']) assert.throws(() => n.comoLigar(raiz, ruim), /não existe/);
});

test('com várias pastas abertas, acha a do simulador, mesmo que outra venha antes e tenha bots.json', async () => {
  const a = pasta(); const b = pasta(); const projeto = a.base; fs.writeFileSync(path.join(projeto, 'bots.json'), '{}');
  assert.deepStrictEqual(await n.pastasDoSimulador([projeto, a.raiz]), [a.raiz]);
  assert.deepStrictEqual(await n.pastasDoSimulador([projeto]), []);
  assert.deepStrictEqual(await n.pastasDoSimulador([a.raiz, projeto, b.raiz]), [a.raiz, b.raiz], 'duas desligadas: a pessoa escolhe');
  const s = http.createServer((req, res) => { res.statusCode = req.headers['x-codigo'] === CODIGO ? 200 : 403; res.end('{}'); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  b.anotar(`http://127.0.0.1:${s.address().port}/#codigo=${CODIGO}`);
  assert.deepStrictEqual(await n.pastasDoSimulador([a.raiz, b.raiz]), [b.raiz], 'só uma ligada: é ela');
  await new Promise((ok) => s.close(ok));
});

test('a página anotada só vale desta máquina e com o código', () => {
  const { raiz, anotar } = pasta();
  assert.strictEqual(n.paginaAnotada(raiz), null);
  anotar(`http://127.0.0.1:8787/#codigo=${CODIGO}`); assert.strictEqual(n.paginaAnotada(raiz).porta, 8787);
  for (const ruim of [`http://exemplo.test:80/#codigo=${CODIGO}`, `http://127.0.0.1:80@exemplo.test/#codigo=${CODIGO}`, 'http://127.0.0.1:8787/', 'command:x', 3]) { anotar(ruim); assert.strictEqual(n.paginaAnotada(raiz), null, String(ruim)); }
});

test('a página está no ar só se o simulador daquele código responde', async () => {
  const { raiz, anotar } = pasta();
  const s = http.createServer((req, res) => { res.statusCode = req.headers['x-codigo'] === CODIGO ? 200 : 403; res.end('{}'); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); const { port } = s.address();
  const certa = `http://127.0.0.1:${port}/#codigo=${CODIGO}`;
  anotar(certa); assert.strictEqual(await n.paginaNoAr(raiz), certa);
  anotar(`http://127.0.0.1:${port}/#codigo=${'b'.repeat(32)}`); assert.strictEqual(await n.paginaNoAr(raiz), null, 'outro simulador na mesma porta');
  anotar(certa); s.closeAllConnections(); await new Promise((ok) => s.close(ok)); assert.strictEqual(await n.paginaNoAr(raiz), null, 'desligado');
});

test('parar o simulador: pelo pedido com o código; o de versão antiga, pelo processo; desligado, não faz nada', async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'blipflow-parar-'));
  const ligar = async (conhece) => {
    const pedidos = [];
    const s = http.createServer((req, res) => {
      if (req.headers['x-codigo'] !== CODIGO) { res.statusCode = 403; return res.end(); }
      if (req.method === 'POST') { pedidos.push(req.url); res.statusCode = conhece ? 200 : 404; if (conhece) res.on('finish', () => { s.close(); s.closeAllConnections(); }); }
      return res.end('{}');
    });
    await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
    fs.writeFileSync(path.join(raiz, 'pagina.json'), JSON.stringify({ pagina: `http://127.0.0.1:${s.address().port}/#codigo=${CODIGO}`, pid: 4242 }));
    return { s, pedidos };
  };
  const mortos = [];
  const novo = await ligar(true);
  assert.strictEqual(await n.pararSimulador(raiz, { matar: (p) => mortos.push(p) }), true);
  assert.deepStrictEqual([novo.pedidos, mortos], [['/controle/desligar'], []]);
  assert.strictEqual(await n.pararSimulador(raiz, { matar: (p) => mortos.push(p) }), false, 'já estava desligado');
  const antigo = await ligar(false);
  assert.strictEqual(await n.pararSimulador(raiz, { matar: (p) => { mortos.push(p); antigo.s.close(); antigo.s.closeAllConnections(); } }), true);
  assert.deepStrictEqual(mortos, [4242]);
  const teimoso = await ligar(false);
  await assert.rejects(n.pararSimulador(raiz, { prazoMs: 300, matar: () => {} }), /não parou/);
  teimoso.s.close(); teimoso.s.closeAllConnections();
});

test('o bloco pedido pela página: um nome de bot que sai da pasta é recusado', () => {
  assert.deepStrictEqual(n.blocoPedido('{"bot":"loja-dev","id":"x","bloco":"X"}'), { bot: 'loja-dev', id: 'x' });
  for (const ruim of ['', '{', 'null', '{"bot":"../fora","id":"x"}', '{"bot":"loja-dev","id":""}']) assert.strictEqual(n.blocoPedido(ruim), null, ruim);
});
