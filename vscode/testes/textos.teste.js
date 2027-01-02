'use strict';
// A tabela de textos: o resumo, e a página (media/textos.js) só usa o que a extensão manda e põe na barra.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const n = require('../out/nucleo');

const LOJA = path.join(__dirname, '..', '..', 'examples', 'fluxo-loja.json');

test('textos: o motor empacotado lista e troca, e o resumo conta', () => {
  const entrada = { texto: fs.readFileSync(LOJA, 'utf8'), arquivo: LOJA };
  const itens = n.api.listarTextos(entrada);
  assert.match(n.resumoDosTextos(itens), /^\d+ textos em \d+ blocos$/);
  const [x] = itens; const r = n.api.trocarTexto(entrada, { id: x.id, de: x.texto, para: 'Oi!' });
  assert.strictEqual(r.edicoes.length, 2, 'a ação e o cartão');
  assert.strictEqual(n.resumoDosTextos([{ ...x, avisos: [{ tipo: 'limite', texto: '' }] }, { ...x, editavel: false }]), '2 textos em 1 bloco · 1 com aviso · 1 montado por script ou Recurso');
});

test('planilha: o motor empacotado exporta e lê de volta, e os resumos contam', () => {
  const entrada = { texto: fs.readFileSync(LOJA, 'utf8'), arquivo: LOJA };
  const e = n.api.exportarTextos(entrada);
  assert.match(n.resumoDaExportacao(e), /^\d+ textos na planilha/);
  assert.strictEqual(n.resumoDaExportacao({ linhas: 1, porScript: 2, ocultos: 1 }), '1 texto na planilha; 2 montados por script ou Recurso ficaram de fora; 1 com valor oculto, que não pode ser mudado por ela');
  const igual = n.api.lerPlanilhaDeTextos(entrada, Buffer.from(e.csv, 'utf8'));
  assert.deepStrictEqual([igual.mudancas, igual.problemas], [[], []]);
  assert.match(n.resumoDaPlanilha(igual), /^nenhum texto novo para aplicar · \d+ sem mudança$/);
  const m = { conflito: false, avisos: [] };
  assert.strictEqual(n.resumoDaPlanilha({ mudancas: [m, { ...m, conflito: true }, { ...m, avisos: [{}] }], problemas: [], iguais: 1, vazias: 0, avisos: [] }), '3 textos novos · 1 conflito · 1 com aviso · 1 já está igual no fluxo');
});

test('textos: a página não monta HTML com o texto do fluxo, e cada id que ela usa existe no painel', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'media', 'textos.js'), 'utf8');
  const ts = fs.readFileSync(path.join(__dirname, '..', 'src', 'textos.ts'), 'utf8');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
  for (const [, id] of js.matchAll(/\$\('(\w+)'\)/g)) assert.ok(ts.includes(`id="${id}"`), id);
});
