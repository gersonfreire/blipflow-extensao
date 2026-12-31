'use strict';
// Roda dentro do VS Code aberto SEM nenhuma pasta (rodar.js). Duas voltas: a janela como o VS Code a abre
// (sem pasta, confiável por padrão) e a mesma janela no modo restrito (BLIPFLOW_RESTRITO=1). Abrir, ver e
// desenhar o fluxo funcionam nas duas; importar o .env e baixar do bot, só na confiável; o que grava no
// Blip pede uma pasta. As chaves são fictícias e o "Blip" é o simulador.
const vscode = require('vscode');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const REPO = process.env.BLIPFLOW_REPO;
const TRABALHO = process.env.BLIPFLOW_TRABALHO;
const RESTRITO = process.env.BLIPFLOW_RESTRITO === '1';
const FLUXO = path.join(TRABALHO, 'examples', 'fluxo-loja.json');
const mesmoArquivo = (a, b) => vscode.Uri.file(a).fsPath.toLowerCase() === vscode.Uri.file(b).fsPath.toLowerCase();
const testes = [];
const test = (nome, fn) => testes.push({ nome, fn });
let ext;

async function esperar(descricao, cond, ms = 20000) {
  const fim = Date.now() + ms;
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() > fim) throw new Error(`tempo esgotado esperando ${descricao}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

test('a janela não tem pasta e a extensão ativa', async () => {
  assert.ok(!vscode.workspace.workspaceFolders || !vscode.workspace.workspaceFolders.length);
  assert.strictEqual(vscode.workspace.isTrusted, !RESTRITO);
  ext = await vscode.extensions.getExtension('gersonfreire.blipflow').activate();
  assert.strictEqual(ext.conexao.pastaAberta(), null);
});

test('abre o fluxo na árvore, desenha e grava um script de volta', async () => {
  const doc = await vscode.workspace.openTextDocument(FLUXO);
  await vscode.window.showTextDocument(doc, { preview: false });
  await esperar('a árvore', () => ext.arvore.uri && mesmoArquivo(ext.arvore.uri.fsPath, FLUXO) && ext.arvore.modelo);
  assert.strictEqual(ext.arvore.modelo.blocos.length, 10);
  const painel = await ext.abrirDesenho(doc.uri);
  assert.strictEqual(painel.modelo.nos.length, 10);
  // A cobertura roda os scripts do fluxo: segue a confiança da janela. O roteiro vem da pasta do fluxo.
  const roteiro = path.join(TRABALHO, 'examples', 'fluxo-loja.roteiro.json');
  fs.writeFileSync(roteiro, JSON.stringify({ recursos: 'recursos', cenarios: [{ nome: 'horários', respostas: ['oi', '1'] }] }));
  await painel.receber({ tipo: 'cobertura' });
  assert.strictEqual(painel.medicao ? painel.medicao.cobertura.cenarios : null, RESTRITO ? null : 1);
  fs.unlinkSync(roteiro);
  painel.painel.dispose();

  const s = ext.arvore.modelo.scripts[0];
  await vscode.commands.executeCommand('blipflow.abrirScript', { tipo: 'acao', bloco: s.bloco, acao: s.acao, naLista: true });
  const ed = await esperar('o editor do script', () => {
    const a = vscode.window.activeTextEditor;
    return a && ext.espelhos.meta(a.document.uri) ? a : null;
  });
  await ed.edit((e) => e.insert(new vscode.Position(ed.document.lineCount, 0), '\n// sem pasta aberta\n'));
  await ed.document.save();
  await esperar('o script no arquivo do fluxo', () => fs.readFileSync(FLUXO, 'utf8').includes('// sem pasta aberta'));
});

test('a conversa, que roda os scripts do fluxo, segue a confiança da janela', async () => {
  await vscode.commands.executeCommand('blipflow.conversar', vscode.Uri.file(FLUXO));
  if (RESTRITO) { assert.strictEqual(ext.conversa(), null); return; }
  assert.ok(ext.conversa());
  ext.conversa().painel.dispose();
});

test('importa o .env para o cofre e baixa um fluxo sem pasta; gravar no bot pede uma pasta', async () => {
  const { criarSimulador } = require(path.join(REPO, 'examples', 'simulador', 'simulador-blip.js'));
  const publicado = JSON.parse(fs.readFileSync(path.join(REPO, 'examples', 'fluxo-loja.json'), 'utf8'));
  const sets = [];
  const sim = criarSimulador({ publicado, recursos: {}, log: (m) => { if (/\] set /.test(m)) sets.push(m); } });
  await new Promise((r) => sim.listen(0, '127.0.0.1', r));
  const c = ext.conexao;
  const segredo = 'segredo-ficticio-sem-pasta';
  const chave = Buffer.from(`lojaexemplodev:${segredo}`).toString('base64');
  const env = path.join(TRABALHO, 'ficticio.env');
  fs.writeFileSync(env, `BLIP_COMMANDS_URL=http://127.0.0.1:${sim.address().port}/commands\nBLIP_AUTH_LOJA_DEV=Key ${chave}\n`);
  const antes = fs.readFileSync(env, 'utf8');
  const confirmacoes = [];
  const naoEsperada = async (o) => { throw new Error(`pergunta não esperada: ${o && (o.title || o.placeHolder)}`); };
  c.usarInteracao({ escolher: naoEsperada, escrever: naoEsperada, confirmar: async (m, d, ...botoes) => { confirmacoes.push(`${m}\n${d}`); return botoes[0]; } });
  try {
    if (RESTRITO) {
      assert.strictEqual(await c.importarChavesDoEnv(vscode.Uri.file(env)), 0);
      assert.strictEqual(confirmacoes.length, 0, 'no modo restrito nem pergunta');
      assert.strictEqual(await c.pull('loja-dev', { tipo: 'rascunho', parte: 'fluxo', arquivo: path.join(TRABALHO, 'nao.json') }), undefined);
      return;
    }
    assert.strictEqual(await c.importarChavesDoEnv(vscode.Uri.file(env)), 1);
    assert.match(confirmacoes[0], /Importar 1 bot\(s\) do ficticio\.env\?/);
    assert.match(confirmacoes[0], /pasta de dados da extensão/);
    const bots = path.join(c.raiz(), 'bots.json');
    assert.ok(!mesmoArquivo(c.raiz(), TRABALHO));
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(bots, 'utf8')), { bots: { 'loja-dev': { id: 'lojaexemplodev', ambiente: 'dev', authEnv: 'BLIP_AUTH_LOJA_DEV' } } });
    assert.strictEqual(fs.readFileSync(env, 'utf8'), antes, 'o .env não muda');
    assert.ok(!fs.existsSync(path.join(TRABALHO, 'bots.json')), 'nada é criado ao lado do .env');
    const [item] = await c.getChildren();
    assert.strictEqual((await c.getTreeItem(item)).contextValue, 'bot.dev.com');

    const baixado = path.join(TRABALHO, 'baixado.json');
    assert.strictEqual(await c.pull('loja-dev', { tipo: 'rascunho', parte: 'fluxo', arquivo: baixado }), baixado);
    await esperar('o fluxo baixado na árvore', () => ext.arvore.uri && mesmoArquivo(ext.arvore.uri.fsPath, baixado));
    await esperar('o indicador do rascunho', () => ext.rascunho.mostrado && ext.rascunho.mostrado.barra === '$(check) loja-dev: rascunho igual');

    assert.strictEqual(await c.push('loja-dev', { fluxo: FLUXO, base: baixado }), undefined);
    assert.strictEqual(await c.recursosPush('loja-dev', { pasta: TRABALHO }), undefined);
    assert.strictEqual(await c.conferirPush('loja-dev'), undefined);
    assert.strictEqual(await c.desfazerPush('loja-dev'), undefined);
    assert.strictEqual(await ext.abrirRoteiroDev('loja-dev'), null);
    assert.strictEqual(sets.length, 0, 'nada foi gravado');
    assert.strictEqual(confirmacoes.length, 1);

    const textos = c.relatorios.join('\n') + confirmacoes.join('\n') + fs.readFileSync(bots, 'utf8');
    assert.ok(!textos.includes(segredo) && !textos.includes(chave), 'a chave só vai para o cofre');
    assert.strictEqual(await c.esquecerChave('loja-dev'), 1);
  } finally {
    await new Promise((r) => { sim.close(r); sim.closeAllConnections(); });
  }
});

test('importar .env sem pasta sobre bots que já existem: confirma antes de mudar', async () => {
  if (RESTRITO) return;
  await require('./importar-env')(ext, TRABALHO);
});

exports.run = async function run() {
  const falhas = [];
  for (const t of testes) {
    try { await t.fn(); console.log(`ok - ${t.nome}`); } catch (e) { falhas.push(t.nome); console.error(`FALHOU - ${t.nome}\n${e && e.stack ? e.stack : e}`); }
  }
  console.log(`sem pasta${RESTRITO ? ', modo restrito' : ''}: ${testes.length - falhas.length} de ${testes.length} teste(s) ok`);
  if (falhas.length) throw new Error(`${falhas.length} teste(s) sem pasta falharam: ${falhas.join('; ')}`);
};
