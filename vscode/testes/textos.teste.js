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

test('textos: a página não monta HTML com o texto do fluxo, e cada id que ela usa existe no painel', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'media', 'textos.js'), 'utf8');
  const ts = fs.readFileSync(path.join(__dirname, '..', 'src', 'textos.ts'), 'utf8');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
  for (const [, id] of js.matchAll(/\$\('(\w+)'\)/g)) assert.ok(ts.includes(`id="${id}"`), id);
});
