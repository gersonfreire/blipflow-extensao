'use strict';
// O painel de conflitos do merge sem VS Code: a sessão (escolher, gravar, reabrir) e o HTML.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');

const EX = path.join(__dirname, '..', '..', 'examples');
const LOJA = path.join(EX, 'fluxo-loja.json');
const ler = (a) => ({ texto: fs.readFileSync(a, 'utf8'), arquivo: a });

function sessao(pessoas = ['ana', 'carla']) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'blipflow-conflitos-'));
  const copias = pessoas.map((p) => { const a = path.join(d, `${p}.json`); fs.writeFileSync(a, JSON.stringify(n.api.aplicarOps(LOJA, path.join(EX, 'ops', 'equipe', `${p}.ops.json`)).fluxo, null, 2)); return a; });
  const base = path.join(d, 'base.json'); fs.copyFileSync(LOJA, base);
  const saida = path.join(d, 'junto.json');
  return new n.SessaoMerge({ base, copias, saida, escolhas: n.arquivoDasEscolhas(saida) }, ler);
}
const horario = (s) => /das \d+h às \d+h/.exec(fs.readFileSync(s.arquivos.saida, 'utf8'))[0];

test('conflitos: escolher grava o fluxo juntado e as escolhas, e reabrir pelo arquivo mostra o mesmo', () => {
  const s = sessao(['ana', 'bruno', 'carla']);
  assert.strictEqual(path.basename(s.arquivos.escolhas), 'junto.escolhas.json');
  s.gravar();
  assert.strictEqual(horario(s), 'das 8h às 20h');
  assert.deepStrictEqual([s.resultado.pendentes, s.nomes()], [1, ['ana', 'carla', 'bruno']]);
  s.escolher(1, 'carla'); s.gravar();
  assert.strictEqual(horario(s), 'das 10h às 19h');
  const outra = new n.SessaoMerge(n.arquivosDasEscolhas(s.arquivos.escolhas), ler);
  assert.deepStrictEqual(outra.arquivos, s.arquivos);
  assert.deepStrictEqual([outra.resultado.pendentes, outra.resultado.conflitos[0].escolha, outra.saidaMudou()], [0, 'carla', false]);
  outra.escolher(1, { valor: 'das 8h às 19h' }); outra.gravar();
  assert.strictEqual(horario(outra), 'das 8h às 19h');
});

test('conflitos: percebe o fluxo juntado editado por fora e a cópia que mudou com o painel aberto', () => {
  const s = sessao(); s.gravar();
  assert.strictEqual(s.saidaMudou(), false);
  fs.appendFileSync(s.arquivos.saida, '\n');
  assert.strictEqual(s.saidaMudou(), true);
  const [ana] = s.arquivos.copias;
  fs.writeFileSync(ana, fs.readFileSync(ana, 'utf8').replaceAll('das 8h às 20h', 'das 7h às 20h'));
  assert.throws(() => s.escolher(1, 'ana'), /mudou desde que o painel foi aberto/);
  assert.strictEqual(s.escolher(1, 'ana').pendentes, 0, 'depois de ver os valores novos, dá para escolher');
});

test('conflitos: o HTML mostra cada lado, o que está no resultado e só deixa escrever à mão em texto', () => {
  const s = sessao();
  let h = n.htmlDosConflitos(s.resultado, 'junto.json');
  assert.match(h, /0 de 1 conflito\(s\) com escolha/);
  assert.match(h, /<section class="conflito pendente" data-n="1">/);
  for (const t of ['das 9h às 18h', 'das 8h às 20h', 'das 10h às 19h']) assert.ok(h.includes(t), t);
  assert.match(h, /<h4>ana <span class="nota">está no resultado<\/span><\/h4>/);
  assert.match(h, /data-n="1" data-opcao="2" data-com="1">Lado a lado: ana ↔ carla/);
  assert.match(h, /<textarea/);
  h = n.htmlDosConflitos(s.escolher(1, 'carla'), 'junto.json');
  assert.match(h, /<section class="conflito escolhido"/);
  assert.match(h, /<h4>carla <span class="nota">✓ escolhido<\/span><\/h4>/);

  // Nome de bloco e valor vêm do arquivo: nada deles vira HTML. Bloco removido de um lado não tem texto à mão.
  const f = n.api.lerFluxo(LOJA).fluxo; const id = Object.keys(f)[3];
  const [a, b] = [JSON.parse(JSON.stringify(f)), JSON.parse(JSON.stringify(f))];
  delete a[id]; b[id].$title = '<img src=x>';
  h = n.htmlDosConflitos(n.api.merge(f, [a, b], { nomes: ['a', 'b'] }), 'x');
  assert.ok(!h.includes('<img') && !h.includes('<textarea'));
  assert.match(h, /\(removido\)/);
});
