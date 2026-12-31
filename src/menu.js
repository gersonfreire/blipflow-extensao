'use strict';
// Gera, a partir de uma especificação única, as três representações de um menu do Builder
// que hoje são mantidas à mão e podem sair de ordem: a lista do WhatsApp, a lista numerada
// (texto) e os padrões de regex que normalizam a resposta.
// O formato exato dos blocos reais deve ser conferido no levantamento (Etapa 1) antes de colar.
const { validarLista } = require('./limits');

const semAcento = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function gerarMenu(spec) {
  const problemas = [];
  const linhas = spec.opcoes.map((o, i) => ({ id: o.id || `1.${i + 1}`, titulo: o.titulo, descricao: o.descricao || '' }));
  problemas.push(...validarLista({ botao: spec.botao, linhas }));
  const valores = spec.opcoes.map((o) => o.valor);
  valores.forEach((v, i) => { if (!v) problemas.push(`opção ${i + 1} sem "valor"`); else if (valores.indexOf(v) !== i) problemas.push(`valor repetido: ${v}`); });
  const textMenu = spec.opcoes.map((o, i) => `${i + 1} - ${o.titulo}`).join('\n');
  const regex = spec.opcoes.map((o, i) => {
    const alternativas = [String(i + 1), ...[o.titulo, ...(o.aliases || [])].map((t) => escapar(semAcento(t)))];
    return { pattern: `^(${[...new Set(alternativas)].join('|')})$`, flags: 'im', value: o.valor };
  });
  return { linhas, textMenu, regex, problemas };
}

module.exports = { gerarMenu, semAcento };
