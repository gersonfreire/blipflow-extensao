'use strict';
// Modelo mínimo do fluxo do Builder. O JSON é interno e sem documentação oficial:
// só tocamos no que precisamos e preservamos todo o resto, inclusive a ordem das chaves.
const fs = require('fs');
const crypto = require('crypto');

const IGNORADOS = new Set(['$$hashKey', '$connId']); // marcas do editor, sem significado de negócio
// Ao publicar, o Builder deixa marcas de validação "$invalid…: false" só num dos lados: a marca falsa é
// o mesmo que ausente. A verdadeira continua aparecendo como diferença.
const semSentido = (o, k) => IGNORADOS.has(k) || (k.startsWith('$invalid') && !o[k]);

const ehBloco = (o) => !!o && typeof o === 'object' && Array.isArray(o.$contentActions);
const ehEnvelope = (d) => !!d && typeof d === 'object' && !ehBloco(d) && !!d.flow && typeof d.flow === 'object' && !ehBloco(d.flow);

// Aceita o mapa de blocos (API) e o envelope { flow, globalActions } do botão "Baixar fluxo".
function abrir(dados, extra = {}) {
  if (ehEnvelope(dados)) return { fluxo: dados.flow, globais: dados.globalActions || null, envelope: dados, ...extra };
  return { fluxo: dados, globais: null, envelope: null, ...extra };
}

function lerFluxo(caminho) {
  const bruto = fs.readFileSync(caminho, 'utf8').replace(/^﻿/, '');
  return abrir(JSON.parse(bruto), { crlf: bruto.includes('\r\n') });
}

function serializar(lido, fluxo) {
  const dados = lido.envelope ? { ...lido.envelope, flow: fluxo } : fluxo;
  const texto = JSON.stringify(dados, null, 2);
  return lido.crlf ? texto.replace(/\n/g, '\r\n') : texto;
}

function gravarFluxo(caminho, lido, fluxo) {
  fs.writeFileSync(caminho, serializar(lido, fluxo), 'utf8');
}

const blocos = (fluxo) => Object.entries(fluxo).filter(([, b]) => ehBloco(b));
const novoId = () => crypto.randomUUID();
const temEntrada = (b) => (b.$contentActions || []).some((a) => a.input && a.input.bypass === false);
const acoes = (b) => [...(b.$enteringCustomActions || []), ...(b.$leavingCustomActions || [])];

// As condições de uma saída ou ação em texto: 'opcaoMenu equals "1" e entrada exists'.
const descreverCondicoes = (lista) => (lista || []).map((c) => `${c.source === 'input' ? 'entrada' : c.variable} ${c.comparison}${(c.values || []).length ? ' ' + c.values.map((x) => JSON.stringify(x)).join(' | ') : ''}`).join(' e ');

// Igualdade profunda ignorando as marcas do editor.
function igual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => igual(x, b[i]));
  const ka = Object.keys(a).filter((k) => !semSentido(a, k));
  const kb = Object.keys(b).filter((k) => !semSentido(b, k));
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && igual(a[k], b[k]));
}

const clonar = (o) => JSON.parse(JSON.stringify(o));

// Seleção de blocos por título: { title } exato, { titleIncludes } ou { titleRegex }.
function selecionar(fluxo, filtro) {
  const f = filtro || {};
  return blocos(fluxo).filter(([, b]) => {
    const t = b.$title || '';
    if (f.id) return b.id === f.id;
    if (f.title !== undefined) return t === f.title;
    if (f.titleIncludes !== undefined) return t.includes(f.titleIncludes);
    if (f.titleRegex !== undefined) return new RegExp(f.titleRegex, f.flags || '').test(t);
    return false;
  });
}

module.exports = { IGNORADOS, semSentido, ehBloco, ehEnvelope, abrir, lerFluxo, serializar, gravarFluxo, blocos, novoId, temEntrada, acoes, descreverCondicoes, igual, clonar, selecionar };
