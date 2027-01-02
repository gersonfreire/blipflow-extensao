'use strict';
// A lista da visão Abertos: vários roteadores, pastas e fluxos, cada um fechado por si, sem tocar nos arquivos.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');

const LOJA = fs.readFileSync(path.join(__dirname, '..', '..', 'examples', 'fluxo-loja.json'), 'utf8');
const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'blipflow-abertos-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const grava = (...p) => { const f = path.join(...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, LOJA); return f; };
const s = (servico, id, padrao = false) => ({ servico, id, titulo: `Bot ${id}`, padrao });
const SERVICOS = [s('sac', 'sac1'), s('troca', 'sac1'), s('inicio', 'loja1', true)];

test('abertos: o roteador junta os serviços do mesmo bot, e o padrão vem primeiro', (t) => {
  const raiz = temp(t); const l = new n.ListaDeAbertos();
  const r = l.abrirRoteador({ nome: 'rot', id: 'rot1', raiz, servicos: SERVICOS });
  assert.deepStrictEqual(r.bots.map((b) => [b.id, b.servicos, b.padrao]), [['loja1', ['inicio'], true], ['sac1', ['sac', 'troca'], false]]);
  assert.ok(l.ehRoteador('rot1') && !l.ehRoteador('sac1'));
});

test('abertos: dois roteadores ao mesmo tempo; fechar um, ou um fluxo dele, deixa o outro', (t) => {
  const raiz = temp(t); const l = new n.ListaDeAbertos();
  const abre = (nome, servicos = SERVICOS, reabrir) => l.abrirRoteador({ nome, id: `${nome}1`, raiz, servicos }, reabrir);
  abre('rotA'); abre('rotB', [s('sac', 'sac1')]);
  assert.strictEqual(l.roteadorDoBot('loja1'), 'rotA');
  assert.strictEqual(l.roteadorDoBot('sac1'), null, 'os dois o atendem: não escolhe');
  const sac = grava(raiz, 'sac.json');
  l.baixado(raiz, 'sac1', sac);
  l.fecharBot('rotA1', raiz, 'sac1');
  assert.ok(l.contem(sac), 'ainda está no rotB');
  l.fecharRoteador('rotB1', raiz);
  assert.ok(!l.contem(sac) && fs.existsSync(sac), 'saiu da lista; o arquivo fica');
  assert.strictEqual(abre('rotA', SERVICOS, false).bots.find((b) => b.id === 'sac1').fechado, true, 'baixar de novo não reabre');
  const r = abre('rotA').bots.find((b) => b.id === 'sac1');
  assert.deepStrictEqual([r.fechado, r.arquivo], [false, sac], 'abrir de novo traz de volta, já baixado');
});

test('abertos: pastas com subpastas, e fechar um arquivo ou uma subpasta', (t) => {
  const d = temp(t); const l = new n.ListaDeAbertos();
  const a = grava(d, 'a.json'); const b = grava(d, 'sub', 'b.json'); const c = grava(d, 'sub', 'c.json');
  fs.writeFileSync(path.join(d, 'outro.json'), '{"x":1}');
  grava(d, 'node_modules', 'x.json'); grava(d, 'recursos', 'y.json'); fs.mkdirSync(path.join(d, 'vazia'));
  const p = l.abrirPasta(d);
  assert.deepStrictEqual(n.conteudoDaPasta(d), { pastas: [path.join(d, 'sub')], fluxos: [a] });
  assert.strictEqual(l.registrar(b), false, 'já está numa pasta da lista');
  l.fecharNaPasta(d, b);
  assert.deepStrictEqual(n.conteudoDaPasta(path.join(d, 'sub'), p.fechados).fluxos, [c]);
  l.fecharNaPasta(d, path.join(d, 'sub'));
  assert.ok(!l.contem(c) && l.contem(a));
  l.abrirPasta(d);
  assert.ok(l.contem(b) && l.contem(c) && l.pastas.length === 1, 'abrir de novo mostra tudo, sem repetir a pasta');
});

test('abertos: fluxo solto, troca pelo baixado de novo e fechar pelo arquivo', (t) => {
  const d = temp(t); const l = new n.ListaDeAbertos(); const [x, y] = ['x.json', 'y.json'].map((f) => grava(d, f));
  assert.strictEqual(l.registrar(x), true);
  assert.strictEqual(l.registrar(x), false);
  l.trocar(x, y);
  assert.deepStrictEqual(l.fluxos, [y]);
  l.abrirRoteador({ nome: 'rot', id: 'rot1', raiz: d, servicos: SERVICOS });
  l.baixado(d, 'loja1', y);
  assert.deepStrictEqual(l.fluxos, [], 'agora é do roteador');
  l.fecharArquivo(y);
  assert.ok(!l.contem(y));
  l.fecharTudo();
  assert.ok(l.vazia && fs.existsSync(x) && fs.existsSync(y));
});

test('abertos: o estado guardado volta, sem o que não existe mais', (t) => {
  const d = temp(t); const l = new n.ListaDeAbertos(); const [x, y] = ['x.json', 'y.json'].map((f) => grava(d, f));
  l.abrirRoteador({ nome: 'rot', id: 'rot1', raiz: d, servicos: SERVICOS }); l.baixado(d, 'loja1', x);
  l.registrar(y); l.abrirPasta(path.join(d, 'nao-existe'));
  assert.deepStrictEqual(new n.ListaDeAbertos(l.estado(), () => true).estado(), l.estado());
  fs.rmSync(x); fs.rmSync(y);
  const v = new n.ListaDeAbertos(l.estado());
  assert.deepStrictEqual([v.fluxos, v.pastas, v.roteadores[0].bots[0].arquivo], [[], [], null]);
  assert.ok(new n.ListaDeAbertos({ roteadores: 'x', pastas: [null], fluxos: [1] }).vazia);
});

test('abertos: de que bot é o arquivo, e quem é roteador no bots.json', () => {
  const bots = { loja: { id: 'loja', ambiente: 'dev', roteador: 'rot' }, 'loja-hmg': { id: 'loja_hmg', ambiente: 'hmg' }, rot: { id: 'rot1', ambiente: 'dev' } };
  assert.strictEqual(n.botDoArquivo('/x/loja_hmg_fluxo_rascunho_2027-01-02.json', bots), 'loja-hmg');
  assert.strictEqual(n.botDoArquivo('/x/outro.json', bots), null);
  assert.deepStrictEqual([...n.roteadoresDoCadastro(bots)], ['rot']);
});

test('aosPoucos: respeita o limite e para quando pedem', async () => {
  let juntos = 0; let maximo = 0; const feitos = [];
  const tarefa = async (i) => { juntos++; maximo = Math.max(maximo, juntos); await new Promise((r) => setTimeout(r, 5)); juntos--; feitos.push(i); };
  await n.aosPoucos([1, 2, 3, 4, 5], 2, tarefa);
  assert.deepStrictEqual([maximo, feitos.length], [2, 5]);
  feitos.length = 0;
  await n.aosPoucos([1, 2, 3, 4, 5], 2, tarefa, () => feitos.length >= 2);
  assert.ok(feitos.length < 5);
});

test('abertos: todo comando da visão existe, e o roteador não oferece comandos de fluxo', () => {
  const { commands, menus } = require('../package.json').contributes; const ids = new Set(commands.map((c) => c.command));
  Object.values(menus).flat().forEach((m) => assert.ok(ids.has(m.command), m.command));
  const casa = (m, valor) => { const r = /viewItem =~ \/(.+?)\/(?: |$)/.exec(m.when); return m.when.startsWith('view == blipflow.bots') && r && new RegExp(r[1]).test(valor); };
  const doRoteador = new Set(menus['view/item/context'].filter((m) => casa(m, 'bot.hmg.com.roteador')).map((m) => m.command));
  ['abrirRoteador', 'doctor', 'recursosPull', 'esquecerChave'].forEach((c) => assert.ok(doRoteador.has(`blipflow.${c}`), c));
  ['pull', 'push', 'prepararConversa', 'desfazerPush', 'conferirPush'].forEach((c) => assert.ok(!doRoteador.has(`blipflow.${c}`), c));
  const doBot = new Set(menus['view/item/context'].filter((m) => casa(m, 'bot.hmg.com')).map((m) => m.command));
  ['pull', 'push', 'prepararConversa', 'doctor'].forEach((c) => assert.ok(doBot.has(`blipflow.${c}`), c));
});

test('abertos: roteadores reconhecidos pelo bots.json, apontados por outro bot ou pelo nome', () => {
  const bots = { principal: { id: 'loja1', ambiente: 'hmg', roteador: 'porta' }, porta: { id: 'porta1', ambiente: 'hmg' }, 'roteador-dev': { id: 'x1', ambiente: 'dev' }, outro: { id: 'lojarouterdev', ambiente: 'dev' }, sac: { id: 'sac1', ambiente: 'hmg' } };
  assert.deepStrictEqual(n.roteadoresReconhecidos(bots).map((x) => x.nome), ['porta', 'roteador-dev', 'outro']);
});

test('abertos: o fluxo baixado pela visão Bots entra no lugar do bot do roteador aberto', () => {
  const l = new n.ListaDeAbertos(); const raiz = path.resolve('projeto');
  l.abrirRoteador({ nome: 'porta', id: 'porta1', raiz, servicos: [{ servico: 'inicio', id: 'loja', titulo: 'Loja', padrao: true }, { servico: 'sac', id: 'loja2', titulo: 'Sac', padrao: false }] });
  const doSac = path.join(raiz, 'fluxos-baixados', 'loja2_fluxo_rascunho_2027-01-01.json');
  assert.ok(l.registrar(doSac));
  assert.deepStrictEqual([l.fluxos, l.roteadores[0].bots.map((b) => b.arquivo)], [[], [null, doSac]]);
  assert.ok(l.registrar(path.join(raiz, 'outro.json')));
  assert.strictEqual(l.fluxos.length, 1);
});

test('testar: diz o que falta, se a conversa começa e como foram os testes do fluxo', async () => {
  const arquivo = path.join(__dirname, '..', '..', 'examples', 'fluxo-loja.json'); const e = { texto: fs.readFileSync(arquivo, 'utf8'), arquivo };
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-teste-'));
  try {
    const t = await n.testarFluxo(e, { raiz, bots: {} });
    assert.match(t.linhas.join('\n'), /sem erro na estrutura/);
    assert.match(t.linhas.join('\n'), /nenhuma conversa salva como teste/);
    const copia = path.join(raiz, 'loja.json'); fs.copyFileSync(arquivo, copia);
    const roteiro = path.join(raiz, 'loja.roteiro.json');
    fs.writeFileSync(roteiro, JSON.stringify({ fluxo: 'loja.json', cenarios: [{ nome: 'não existe', respostas: ['oi'], esperado: { mensagens: ['texto que o bot não diz'] } }] }));
    const r = await n.testarFluxo({ texto: e.texto, arquivo: copia }, { raiz, bots: {}, roteiros: [roteiro] });
    assert.strictEqual(r.ok, false);
    assert.ok(r.linhas.some((x) => x.startsWith('✗ não existe')), r.linhas.join('\n'));
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});
