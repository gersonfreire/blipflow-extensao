'use strict';
// Segredos escritos direto no fluxo ou nas ações globais: onde estão e como não repeti-los nas saídas.
// O que conta como segredo está em segredos.js; aqui só se percorre o fluxo. Exceções (falsos positivos) vão
// por lugar, nunca pelo valor, no segredos-permitidos.json: [{ "bloco": "<título ou id>", "campo": "<campo>" }].
const F = require('./flow');
const S = require('./segredos');

const ARQUIVO_PERMITIDOS = 'segredos-permitidos.json';
const REGRA = 'segredo-literal';
const GLOBAIS = 'Ações globais';
const SEM_SEGREDO = new Set(['id', '$id', '$connId', '$$hashKey', 'stateId', 'typeOfStateId']);
const LISTAS_DE_ACOES = ['$enteringCustomActions', '$leavingCustomActions', '$contentActions'];
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// O que o diff e o pacote já puseram no lugar de um valor.
const MARCAS = /\((?:oculto|valor omitido)(?: \d+)?\)/g;
// Parecem segredo e não são: o flow_token identifica a conversa num WhatsApp Flow; estes campos guardam nomes
// de variáveis, não valores.
const NAO_SAO_VALORES = /^(flow_?token|variable|inputVariables|\w*Variable)$/i;
const PREFIXO = /^(key|bearer|basic|token)\s+/i;

function noTexto(texto, nome) {
  const v = texto.trim();
  if (MARCAS.test(v)) {
    MARCAS.lastIndex = 0;
    const resto = v.replace(MARCAS, '').replace(/^\s*(key|bearer|basic|token)\b/i, '').trim();
    return resto.length < S.MIN_SEGREDO ? [] : noTexto(resto, nome);
  }
  // Num script, um GUID solto é um identificador (bloco, bot, fila); só conta se o nome que o recebe é de segredo.
  if (nome === 'source') return S.segredosNoTexto(v, { codigo: true }).filter((s) => !GUID.test(s) || nomesQueRecebem(v, s).some(S.nomeDeSegredo));
  if (GUID.test(v) && !S.nomeDeSegredo(nome)) return [];
  return S.ehSegredo(nome, v) ? [v] : S.segredosNoTexto(v);
}

const nomesQueRecebem = (codigo, valor) => [...codigo.matchAll(new RegExp(`([\\p{L}\\p{N}_$-]+)["']?\\s*[:=]\\s*["'\`]${valor}`, 'gu'))].map((m) => m[1]);

// Percorre um valor e chama fn(segredo, caminho) para cada um achado.
function percorrer(valor, nome, caminho, fn) {
  if (Array.isArray(valor)) { valor.forEach((x, i) => percorrer(x, nome, [...caminho, i], fn)); return; }
  if (valor && typeof valor === 'object') {
    for (const [k, x] of Object.entries(valor)) {
      if (SEM_SEGREDO.has(k) || NAO_SAO_VALORES.test(k)) continue;
      // SetVariable: o nome que vale para o "value" é o da variável que o recebe.
      const chave = k === 'value' && typeof valor.variable === 'string' ? valor.variable : k;
      percorrer(x, chave, [...caminho, k], fn);
    }
    return;
  }
  if (typeof valor !== 'string') return;
  if (nome !== 'source' && /^\s*[[{]/.test(valor)) {
    let dentro;
    try { dentro = JSON.parse(valor); } catch { dentro = undefined; }
    if (dentro && typeof dentro === 'object') { percorrer(dentro, nome, [], (s) => fn(s, caminho)); return; }
  }
  // Sem o "Bearer ": o que se esconde e se compara é o segredo, e o prefixo continua legível.
  noTexto(valor, nome).forEach((s) => fn(s.replace(PREFIXO, ''), caminho));
}

// "settings.headers.Authorization" dentro de uma ação; o caminho inteiro fora dela.
const campoDe = (caminho) => caminho.slice(LISTAS_DE_ACOES.includes(caminho[0]) ? 2 : 0).join('.');

// [{ bloco, blocoId (null nas ações globais), acao, campo, caminho, valor }]. O valor é para quem precisa
// escondê-lo ou compará-lo: nunca vai para uma saída.
function acharSegredos(fluxo, { globais = null, permitidos = [] } = {}) {
  const donos = [...F.blocos(fluxo).map(([id, b]) => [id, b.$title || id, b]), ...(globais ? [[null, GLOBAIS, globais]] : [])];
  const achados = [];
  const vistos = new Set();
  for (const [blocoId, bloco, dono] of donos) {
    percorrer(dono, '', [], (valor, caminho) => {
      const item = LISTAS_DE_ACOES.includes(caminho[0]) ? dono[caminho[0]][caminho[1]] : null;
      const acao = (item && (item.$title || item.type || (item.action && item.action.type))) || null;
      const campo = campoDe(caminho);
      // O Builder guarda uma cópia do conteúdo em $cardContent: o mesmo valor na mesma ação conta uma vez.
      const unico = JSON.stringify([blocoId, caminho[0], caminho[1], valor]);
      if (vistos.has(unico)) return;
      vistos.add(unico);
      if (permitidos.some((p) => (p.bloco === bloco || p.bloco === blocoId) && p.campo === campo)) return;
      achados.push({ bloco, blocoId, acao, campo, caminho, valor });
    });
  }
  return achados;
}

const mensagem = (a) => `segredo escrito direto ${a.acao ? `em "${a.acao}" ` : ''}(campo ${a.campo}): passe o valor para um Recurso e use {{resource.nome}}`;

// Os erros novos para o push. A chave leva o valor, para uma troca de segredo contar como nova, e não é
// enumerável: não sai no --json nem em nenhuma cópia do objeto.
function erroDeSegredo(a) {
  const erro = { origem: 'validar', regra: REGRA, texto: `[${REGRA}] ${a.bloco}: ${mensagem(a)}` };
  return Object.defineProperty(erro, 'chave', { value: ['segredo', a.blocoId || '', a.valor].join('\u0000') });
}

// Devolve uma função que troca, em qualquer valor, cada segredo dos documentos por "(oculto N)". O mesmo valor
// tem sempre o mesmo número, então uma troca de chave continua visível.
function mascaraDe(...documentos) {
  const valores = new Set();
  for (const d of documentos) if (d) percorrer(d, '', [], (v) => valores.add(v));
  const numeros = new Map();
  const lista = [...valores].sort((a, b) => b.length - a.length);
  const trocar = lista.map((v) => {
    const o = S.ocultador([v], '\u0000');
    return (t) => (o(t).includes('\u0000') ? o(t).split('\u0000').join(`(oculto ${numeros.get(v) || numeros.set(v, numeros.size + 1).get(v)})`) : t);
  });
  const andar = (x) => {
    if (typeof x === 'string') return trocar.reduce((t, f) => f(t), x);
    if (Array.isArray(x)) return x.map(andar);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, andar(v)]));
    return x;
  };
  return lista.length ? andar : (x) => x;
}

module.exports = { ARQUIVO_PERMITIDOS, REGRA, GLOBAIS, acharSegredos, mensagem, erroDeSegredo, mascaraDe };
