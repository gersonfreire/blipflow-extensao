'use strict';
// Levantamento de um fluxo: o que existe, onde um termo aparece, quais Recursos os scripts usam.
// Serve à "Etapa 1 — Levantamento técnico" das demandas (achar listas fixas, textos, variáveis).
const F = require('./flow');
const { recursosUsados } = require('./lint-script');

function locais(b) {
  const l = [];
  (b.$contentActions || []).forEach((a, i) => l.push({ onde: `conteúdo #${i + 1}`, texto: JSON.stringify(a) }));
  for (const [campo, rot] of [['$enteringCustomActions', 'entrada'], ['$leavingCustomActions', 'saída'], ['$localCustomActions', 'local']]) {
    (b[campo] || []).forEach((a) => l.push({ onde: `ação de ${rot}: ${a.$title || a.type}`, texto: JSON.stringify(a.settings || a) }));
  }
  (b.$conditionOutputs || []).forEach((o, i) => l.push({ onde: `condição #${i + 1}`, texto: JSON.stringify(o.conditions || []) }));
  return l;
}

// Onde aparece um termo (texto literal ou /regex/). Scripts são pesquisados no código real, não escapado.
function buscar(fluxo, termo, { regex = false } = {}) {
  const re = regex ? new RegExp(termo, 'g') : new RegExp(termo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
  const achados = [];
  for (const [, b] of F.blocos(fluxo)) {
    const alvos = locais(b).map((x) => ({ ...x }));
    for (const a of F.acoes(b)) {
      if (/^ExecuteScript(V2)?$/.test(a.type) && a.settings && a.settings.source) {
        const i = alvos.findIndex((x) => x.onde.endsWith(`: ${a.$title || a.type}`));
        if (i >= 0) alvos[i].texto = a.settings.source;
      }
    }
    alvos.push({ onde: 'título', texto: b.$title || '' });
    for (const x of alvos) {
      re.lastIndex = 0;
      const m = re.exec(x.texto);
      if (m) {
        const ini = Math.max(0, m.index - 30);
        achados.push({ bloco: b.$title, onde: x.onde, trecho: x.texto.slice(ini, m.index + m[0].length + 30).replace(/\s+/g, ' ') });
      }
    }
  }
  return achados;
}

function inventario(fluxo) {
  const lista = F.blocos(fluxo).map(([, b]) => b);
  const tipos = {};
  const scripts = [];
  for (const b of lista) {
    for (const a of F.acoes(b)) {
      tipos[a.type] = (tipos[a.type] || 0) + 1;
      if (/^ExecuteScript(V2)?$/.test(a.type) && a.settings) {
        const fonte = a.settings.source || '';
        scripts.push({ bloco: b.$title, acao: a.$title, linhas: fonte.split('\n').length, recursos: recursosUsados(fonte), saida: a.settings.outputVariable });
      }
    }
  }
  const recursos = [...new Set(scripts.flatMap((s) => s.recursos))].sort();
  return {
    blocos: lista.length,
    comEntrada: lista.filter(F.temEntrada).length,
    semPadraoInput: lista.filter((b) => F.temEntrada(b) && !/\[INPUT\]|\[Flow\]/.test(b.$title || '')).map((b) => b.$title),
    acoesPorTipo: tipos,
    scripts,
    recursosUsados: recursos,
  };
}

module.exports = { buscar, inventario };
