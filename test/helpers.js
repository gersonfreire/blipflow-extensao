'use strict';
// Fluxos sintéticos no formato real do Builder (campos $contentActions, $conditionOutputs, etc.).
const F = require('../src/flow');
let n = 0;
function bloco({ id, titulo, entrada = false, saidas = [], saida = [], entrando = [], root = false, top = 0 }) {
  return {
    $contentActions: [
      ...(entrada ? [] : [{ action: { type: 'SendMessage', settings: { content: { type: 'text/plain', content: `msg de ${titulo}` } } }, $invalid: false }]),
      // O bloco inicial sempre espera entrada (o Builder recusa publicar sem isso).
      ...(entrada || root ? [{ input: { bypass: false, variable: 'resp', expiration: '0:10' }, $invalid: false }] : []),
    ],
    $conditionOutputs: saidas.map(([destino, variavel, valores]) => ({ stateId: destino, typeOfStateId: 'state', $connId: `con_${++n}`, $id: F.novoId(), conditions: [{ source: 'context', comparison: 'equals', values: valores, variable: variavel }], $invalid: false })),
    $enteringCustomActions: entrando,
    $leavingCustomActions: saida,
    $defaultOutput: { stateId: 'a', $invalid: false }, // "a" é o bloco inicial de fluxoBase
    id, $title: titulo, root, $position: { left: '100px', top: `${top}px` }, $invalid: false,
  };
}
const script = (titulo, source, extra = {}) => ({ $id: F.novoId(), $typeOfContent: '', type: 'ExecuteScript', $title: titulo, $invalid: false, settings: { function: 'run', source, inputVariables: [], outputVariable: 'saida', LocalTimeZoneEnabled: false, ...extra }, conditions: [] });

function fluxoBase() {
  return {
    a: bloco({ id: 'a', titulo: 'Início', root: true, saidas: [['b', 'x', ['1']]] }),
    b: bloco({ id: 'b', titulo: '[T.5.1][INPUT] Menu', entrada: true, saidas: [['c', 'tipo', ['diu']]], saida: [script('Processar regex', 'function run(i){ return i; }')] }),
    c: bloco({ id: 'c', titulo: '[T.5.4] Local', top: 200 }),
  };
}
module.exports = { bloco, script, fluxoBase };
