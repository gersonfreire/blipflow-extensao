'use strict';
// Limites das mensagens interativas do WhatsApp Business (levantados num projeto real).
// Confirme no documento atual da Meta/Blip antes de depender de um valor no limite.
const LIMITES = {
  lista: { linhas: 10, titulo: 24, descricao: 72, botao: 20 },
  botoes: { maximo: 3, rotulo: 20 },
};
const tam = (s) => [...String(s || '')].length;

function validarLista({ botao, linhas }) {
  const p = [];
  if (linhas.length > LIMITES.lista.linhas) p.push(`lista com ${linhas.length} linhas (máximo ${LIMITES.lista.linhas})`);
  if (botao !== undefined && tam(botao) > LIMITES.lista.botao) p.push(`botão "${botao}" tem ${tam(botao)} caracteres (máximo ${LIMITES.lista.botao})`);
  linhas.forEach((l, i) => {
    if (tam(l.titulo) === 0) p.push(`linha ${i + 1} sem título`);
    if (tam(l.titulo) > LIMITES.lista.titulo) p.push(`título "${l.titulo}" tem ${tam(l.titulo)} caracteres (máximo ${LIMITES.lista.titulo})`);
    if (tam(l.descricao) > LIMITES.lista.descricao) p.push(`descrição de "${l.titulo}" tem ${tam(l.descricao)} caracteres (máximo ${LIMITES.lista.descricao})`);
  });
  const titulos = linhas.map((l) => String(l.titulo).toLowerCase());
  titulos.forEach((t, i) => { if (titulos.indexOf(t) !== i) p.push(`título repetido: "${linhas[i].titulo}"`); });
  return p;
}

function validarBotoes(rotulos) {
  const p = [];
  if (rotulos.length > LIMITES.botoes.maximo) p.push(`${rotulos.length} botões (máximo ${LIMITES.botoes.maximo})`);
  rotulos.forEach((r) => { if (tam(r) > LIMITES.botoes.rotulo) p.push(`rótulo "${r}" tem ${tam(r)} caracteres (máximo ${LIMITES.botoes.rotulo})`); });
  return p;
}

module.exports = { LIMITES, tam, validarLista, validarBotoes };
