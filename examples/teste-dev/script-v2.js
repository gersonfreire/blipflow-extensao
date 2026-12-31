#!/usr/bin/env node
'use strict';
// Apoio ao Passo 2.5 do roteiro de teste no DEV (docs/teste-no-dev.md). Só lê e grava arquivos locais;
// não fala com o Blip.
//
//   node script-v2.js <fluxo.json>
//       lista as ações ExecuteScriptV2 do fluxo, com os campos de settings de cada uma, e os campos
//       usados pelas ações ExecuteScript (V1), para comparar.
//
//   node script-v2.js <fluxo.json> "<título do bloco>" "<título da ação>" [--out <pasta>]
//       grava, na pasta (padrão: a do fluxo), script-v2.js com o código atual da ação mais uma linha de
//       comentário no fim, e script-v2.ops.json com um setScript que troca o código por esse arquivo.
//       O setScript leva actionType "ExecuteScriptV2" e repete as variáveis de entrada e de saída que a
//       ação já tem: depois do apply, só o código pode aparecer como alterado.
const fs = require('fs');
const path = require('path');
const F = require('../../src/flow');

const MARCA = '// teste blipflow: pode apagar esta linha';
const ARQ_JS = 'script-v2.js';
const ARQ_OPS = 'script-v2.ops.json';

function scripts(fluxo) {
  const lista = [];
  for (const [, b] of F.blocos(fluxo)) {
    for (const [onde, campo] of [['entrada', '$enteringCustomActions'], ['saída', '$leavingCustomActions']]) {
      for (const a of b[campo] || []) {
        if (a.type === 'ExecuteScript' || a.type === 'ExecuteScriptV2') lista.push({ bloco: b, acao: a, onde });
      }
    }
  }
  return lista;
}

const campos = (a) => Object.keys(a.settings || {}).sort();
const variaveis = (a) => {
  const s = a.settings || {};
  const ent = Array.isArray(s.inputVariables) ? (s.inputVariables.join(', ') || '(nenhuma)') : '(sem inputVariables)';
  const sai = s.outputVariable !== undefined ? (s.outputVariable || '(vazia)') : '(sem outputVariable)';
  return `entrada: ${ent} · saída: ${sai}`;
};

function listar(fluxo) {
  const todos = scripts(fluxo);
  const v2 = todos.filter((s) => s.acao.type === 'ExecuteScriptV2');
  const v1 = todos.filter((s) => s.acao.type === 'ExecuteScript');
  const linhas = [`Ações ExecuteScriptV2: ${v2.length}`];
  for (const s of v2) {
    linhas.push(`  "${s.bloco.$title}" / "${s.acao.$title}"  (ação de ${s.onde})`);
    linhas.push(`      settings: ${campos(s.acao).join(', ')}`);
    linhas.push(`      ${variaveis(s.acao)}`);
  }
  if (!v2.length) linhas.push('  (nenhuma: pule o Passo 2.5 e anote no resultado 21)');
  const camposV1 = [...new Set(v1.flatMap((s) => campos(s.acao)))].sort();
  linhas.push(`Ações ExecuteScript (V1): ${v1.length}${v1.length ? `; campos de settings: ${camposV1.join(', ')}` : ''}`);
  return linhas.join('\n');
}

function preparar(fluxo, tituloBloco, tituloAcao, pasta) {
  const v2 = scripts(fluxo).filter((s) => s.acao.type === 'ExecuteScriptV2');
  const achadas = v2.filter((s) => s.bloco.$title === tituloBloco && s.acao.$title === tituloAcao);
  if (achadas.length !== 1) {
    const motivo = achadas.length ? `${achadas.length} ações` : 'nenhuma ação';
    throw new Error(`${motivo} ExecuteScriptV2 "${tituloAcao}" no bloco "${tituloBloco}". Confira os títulos na lista:\n${listar(fluxo)}`);
  }
  const s = achadas[0].acao.settings || {};
  const fonte = String(s.source || '').replace(/\r\n/g, '\n');
  const jaMarcado = fonte.split('\n').includes(MARCA);
  const novo = jaMarcado ? fonte : `${fonte}${fonte.endsWith('\n') || !fonte ? '' : '\n'}${MARCA}\n`;
  const op = { op: 'setScript', match: { title: tituloBloco }, expect: 1, action: tituloAcao, actionType: 'ExecuteScriptV2', sourceFile: ARQ_JS };
  if (s.inputVariables !== undefined) op.inputVariables = s.inputVariables;
  if (s.outputVariable !== undefined) op.outputVariable = s.outputVariable;
  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(path.join(pasta, ARQ_JS), novo, 'utf8');
  fs.writeFileSync(path.join(pasta, ARQ_OPS), JSON.stringify({ nome: 'teste no DEV: comentário no fim de um script ExecuteScriptV2', ops: [op] }, null, 2) + '\n', 'utf8');
  return [
    `${jaMarcado ? '= o código já tinha a linha de teste' : '+ linha de teste no fim do código'}: ${path.join(pasta, ARQ_JS)}`,
    `  setScript com actionType ExecuteScriptV2${op.inputVariables !== undefined ? ', inputVariables' : ''}${op.outputVariable !== undefined ? ', outputVariable' : ''}: ${path.join(pasta, ARQ_OPS)}`,
  ].join('\n');
}

function main(argv) {
  const args = [...argv];
  let out;
  const i = args.indexOf('--out');
  if (i >= 0) { out = args[i + 1]; args.splice(i, 2); }
  if (args.length !== 1 && args.length !== 3) {
    console.error('uso: node script-v2.js <fluxo.json> ["<título do bloco>" "<título da ação>" [--out <pasta>]]');
    return 2;
  }
  try {
    const { fluxo } = F.lerFluxo(args[0]);
    if (args.length === 1) console.log(listar(fluxo));
    else console.log(preparar(fluxo, args[1], args[2], out || path.dirname(path.resolve(args[0]))));
    return 0;
  } catch (e) {
    console.error(`erro: ${e.message}`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { MARCA, listar, preparar, scripts };
