#!/usr/bin/env node
'use strict';
// Executa os scripts de examples/scripts no sandbox local, com os Recursos de examples/recursos,
// e confere a saída de cada caso. Rode da raiz do repositório:  node examples/testar-scripts.js
// O sandbox não reproduz o Blip por inteiro: combine com o lint-script e com um teste num bot [DEV].
const fs = require('fs');
const path = require('path');
const { executar } = require('../src/sandbox');

const aqui = __dirname;
const script = (nome) => fs.readFileSync(path.join(aqui, 'scripts', nome), 'utf8');
const recurso = (nome) => fs.readFileSync(path.join(aqui, 'recursos', nome), 'utf8');
const recursos = {
  lojaOpcoesMenu: recurso('lojaOpcoesMenu.json'),
  lojaFormatoPedido: recurso('lojaFormatoPedido.json'),
};

// [arquivo do script, argumentos de run(), saída esperada]
const casos = [
  ['normalizarOpcao.js', ['1'], 'horarios'],
  ['normalizarOpcao.js', ['Horários'], 'horarios'],
  ['normalizarOpcao.js', ['  RASTREAR '], 'pedido'],
  ['normalizarOpcao.js', ['falar com atendente'], 'atendente'],
  ['normalizarOpcao.js', ['4'], 'invalida'],
  ['validarPedido.js', ['PED12345'], 'valido'],
  ['validarPedido.js', ['ped12345'], 'valido'],
  ['validarPedido.js', ['PED-12345'], 'invalido'],
  ['validarPedidoTolerante.js', ['PED-12345'], 'valido'],
  ['validarPedidoTolerante.js', ['ped 123 45'], 'valido'],
  ['validarPedidoTolerante.js', ['PED1234'], 'invalido'],
];

let falhas = 0;
for (const [arq, args, esperado] of casos) {
  const veio = executar(script(arq), recursos, args);
  const ok = veio === esperado;
  if (!ok) falhas++;
  console.log(`${ok ? '✓' : '✗'} ${arq} ${JSON.stringify(args)} → ${JSON.stringify(veio)}${ok ? '' : ` (esperado ${JSON.stringify(esperado)})`}`);
}
console.log(`\n${casos.length - falhas} ok · ${falhas} falha(s)`);
process.exitCode = falhas ? 1 : 0;
