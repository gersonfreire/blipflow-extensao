'use strict';
// Merge de três vias entre cópias do mesmo fluxo e a base de onde todas partiram.
// Caso de uso: várias pessoas alteram cópias [DEV] do mesmo bot (o Builder só deixa um editor
// por vez) e as cópias precisam ser juntadas antes do HMG.
// Granularidade: bloco → campo → item de lista (conteúdo, ação ou saída) → campo do item. Só conflita
// quando duas cópias mudaram o MESMO valor de formas diferentes. Todas as cópias são comparadas de uma vez
// com a base, então um conflito traz o valor de cada uma. As escolhas da equipe ficam em escolhas-merge.js.
const { igual, clonar, IGNORADOS } = require('./flow');

const ehObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ORDEM = '(ordem)';

// Chave de um item de lista. Em $contentActions o $id fica dentro de action, e a entrada (uma por bloco)
// não tem $id.
function chaveItem(i) {
  if (!ehObj(i)) return undefined;
  const k = i.$id || i.id || (ehObj(i.action) ? i.action.$id : undefined) || (ehObj(i.input) ? 'entrada' : undefined);
  return k === undefined || k === '' ? undefined : String(k);
}
// Lista que dá para juntar item a item: todos com chave, sem repetir (com repetição, um item sumiria).
function comChaves(arr) {
  if (!Array.isArray(arr)) return false;
  const ks = arr.map(chaveItem);
  return ks.every((k) => k !== undefined) && new Set(ks).size === ks.length;
}

// Tipo de uma ação ou mensagem. Texto de um lado e menu do outro não se misturam campo a campo.
const assinatura = (v) => (ehObj(v) && 'type' in v && ehObj(v.settings) ? JSON.stringify([v.type, v.$typeOfContent, v.settings.type]) : '');
// Código e parâmetros de um script andam juntos: a função run recebe inputVariables na ordem.
const parametros = (v) => (ehObj(v) && typeof v.source === 'string' ? JSON.stringify([v.function, v.inputVariables]) : '');
const distintos = (lista) => lista.reduce((d, v) => (d.some((x) => igual(x, v)) ? d : [...d, v]), []);

// Valores que só fazem sentido inteiros, mesmo sendo objetos.
function indivisivel(partes, mudados) {
  if (partes[partes.length - 1] === '$position') return true;
  if (new Set(mudados.map(assinatura)).size > 1) return true;
  return distintos(mudados.map((v) => (ehObj(v) ? v.source : undefined))).length > 1 && new Set(mudados.map(parametros)).size > 1;
}

// ctx: { conflitos, avisos, escolhas (Map caminho → { copia } | { base: true } | { valor }) }.
function conflito(base, valores, partes, ctx) {
  const caminho = partes.join('.');
  const mudou = valores.map((v) => !igual(v, base));
  const e = ctx.escolhas.get(caminho);
  const ficou = e && e.copia !== undefined ? e.copia : mudou.indexOf(true);
  ctx.conflitos.push({ caminho, partes, base, valores, mudou, ficou, escolha: e || null });
  if (!e) return valores[ficou]; // sem escolha, fica o valor da primeira cópia que mudou
  if (e.base) return base;
  return 'valor' in e ? e.valor : valores[ficou];
}

// A ordem dos itens: a de quem mexeu nela. Itens novos entram depois do item que os precedia na cópia deles.
function ordenar(base, listas, partes, ctx) {
  const chaves = listas.map((l) => l.map(chaveItem));
  const daBase = base.map(chaveItem);
  const comuns = new Set(daBase.filter((k) => chaves.every((c) => c.includes(k))));
  const ordemDos = (c) => c.filter((k) => comuns.has(k)).join('\n');
  const mexeram = chaves.map((c, i) => i).filter((i) => ordemDos(chaves[i]) !== ordemDos(daBase));
  let guia = mexeram.length ? mexeram[0] : 0;
  let primeiro = chaves[guia];
  if (new Set(mexeram.map((i) => ordemDos(chaves[i]))).size > 1) {
    const soComuns = (c) => c.filter((k) => comuns.has(k));
    const escolhida = conflito(soComuns(daBase), chaves.map(soComuns), [...partes, ORDEM], ctx);
    guia = chaves.findIndex((c) => igual(soComuns(c), escolhida));
    primeiro = guia >= 0 ? chaves[guia] : daBase;
  }
  const ordem = [...primeiro];
  const novo = (k) => !daBase.includes(k);
  chaves.forEach((c, i) => {
    if (i === guia) return;
    c.forEach((k, idx) => {
      if (ordem.includes(k)) return;
      let pos = 0;
      for (let j = idx - 1; j >= 0; j--) if (ordem.includes(c[j])) { pos = ordem.indexOf(c[j]) + 1; break; }
      const vizinhos = [];
      while (novo(k) && pos < ordem.length && novo(ordem[pos]) && !c.includes(ordem[pos])) vizinhos.push(ordem[pos++]);
      if (vizinhos.length) ctx.avisos.push({ partes, itens: [...vizinhos, k] });
      ordem.splice(pos, 0, k);
    });
  });
  return ordem;
}

function mergeLista(base, listas, partes, ctx) {
  const b = new Map(base.map((i) => [chaveItem(i), i]));
  const mapas = listas.map((l) => new Map(l.map((i) => [chaveItem(i), i])));
  const saida = [];
  for (const k of ordenar(base, listas, partes, ctx)) {
    const v = mergeValor(b.get(k), mapas.map((m) => m.get(k)), [...partes, `[${k}]`], ctx);
    if (v !== undefined) saida.push(v); // undefined: removido por uma cópia e intocado nas outras
  }
  return saida;
}

function mergeValor(base, valores, partes, ctx) {
  const mudados = valores.filter((v) => !igual(v, base));
  if (!mudados.length) return valores[0];
  if (distintos(mudados).length === 1) return mudados[0];
  if (mudados.every(ehObj) && !indivisivel(partes, mudados)) {
    const de = (v) => (ehObj(v) ? v : {});
    const saida = {};
    const chaves = [...new Set([...valores.map(de), de(base)].flatMap((v) => Object.keys(v)))].filter((k) => !IGNORADOS.has(k));
    for (const k of chaves) {
      // As marcas $invalid* do Builder são sim ou não: falsa é o mesmo que ausente.
      const r = k.startsWith('$invalid') && valores.every((v) => !de(v)[k] || de(v)[k] === true)
        ? mergeMarca(de(base)[k], valores.map((v) => de(v)[k]))
        : mergeValor(de(base)[k], valores.map((v) => de(v)[k]), [...partes, k], ctx);
      if (r !== undefined) saida[k] = r;
    }
    return saida;
  }
  if (mudados.every(comChaves) && (base === undefined || comChaves(base))) return mergeLista(base || [], valores.map((v) => v || []), partes, ctx);
  return conflito(base, valores, partes, ctx);
}

const mergeMarca = (base, valores) => { const i = valores.findIndex((v) => !!v !== !!base); return i >= 0 ? valores[i] : valores[0]; };

// O Builder guarda o conteúdo de uma mensagem duas vezes (settings e $cardContent.document), e o nome da
// variável da entrada também. O caminho do original de um campo que é cópia, ou null.
function caminhoOriginal(partes) {
  const i = partes.indexOf('$cardContent');
  if (i < 1 || partes[i + 1] !== 'document') return null;
  const resto = partes.slice(i + 2);
  if (partes[i - 1] === 'action') return [...partes.slice(0, i), 'settings', ...resto].join('.');
  if (partes[i - 1] === 'input' && /^(content|textContent)$/.test(resto.join('.'))) return [...partes.slice(0, i), 'variable'].join('.');
  return null;
}

// Uma rodada sobre as cópias. As duas partes de uma mensagem são um conflito só: a segunda segue a primeira.
function rodar(base, copias, escolhas) {
  const ctx = { conflitos: [], avisos: [], escolhas };
  const fluxo = mergeValor(base, copias, [], ctx);
  const porCaminho = new Map(ctx.conflitos.map((c) => [c.caminho, c]));
  const segue = new Map();
  for (const c of ctx.conflitos) { const o = caminhoOriginal(c.partes); if (o !== null && porCaminho.has(o)) segue.set(c.caminho, o); }
  return { fluxo, ctx, segue, porCaminho };
}

const CAMPOS = { $title: 'título', $position: 'posição no desenho', $defaultOutput: 'saída padrão', $contentActions: 'conteúdo', $conditionOutputs: 'condições', $enteringCustomActions: 'ações de entrada', $leavingCustomActions: 'ações de saída', $localCustomActions: 'ações locais', $tags: 'etiquetas' };
const ACOES = { $enteringCustomActions: 'ação de entrada', $leavingCustomActions: 'ação de saída', $localCustomActions: 'ação local' };
const DO_ITEM = { 'action.settings.content': 'texto', action: 'mensagem inteira', 'input.variable': 'variável', 'settings.source': 'código', settings: 'código e parâmetros', stateId: 'destino', conditions: 'condições', $title: 'título' };

// Onde fica um caminho do bloco, em palavras: "conteúdo #1 → texto", "ação de saída: Validar pedido → código".
function descrever(partes, fluxos) {
  const [id, campo, item, ...resto] = partes;
  if (campo === undefined) return 'bloco inteiro';
  if (item === undefined) return CAMPOS[campo] || campo;
  if (item === ORDEM) return `${CAMPOS[campo] || campo} → ordem`;
  if (!/^\[.*\]$/.test(item)) return `${CAMPOS[campo] || campo} → ${[item, ...resto].join('.')}`;
  const chave = item.slice(1, -1);
  let nome = item;
  for (const f of fluxos) {
    const lista = f && f[id] && Array.isArray(f[id][campo]) ? f[id][campo] : [];
    const i = lista.findIndex((x) => chaveItem(x) === chave);
    if (i < 0) continue;
    if (ACOES[campo]) nome = `${ACOES[campo]}: ${lista[i].$title || lista[i].type}`;
    else if (campo === '$conditionOutputs') nome = `condição #${i + 1}`;
    else if (campo === '$contentActions') nome = `conteúdo #${i + 1}`;
    else nome = `${campo} #${i + 1}`;
    break;
  }
  const texto = resto.join('.');
  return texto ? `${nome} → ${DO_ITEM[texto] || texto}` : `${nome} → inteiro`;
}

// Um item de lista em poucas palavras, para dizer a ordem: o texto da mensagem, o título da ação, o destino da saída.
function rotularItem(partes, chave, fluxos, titulo) {
  const item = fluxos.flatMap((f) => valorEm(f, partes)).find((x) => chaveItem(x) === chave);
  if (!item) return chave;
  if (item.input) return 'entrada do usuário';
  const a = item.action || item;
  const texto = a.settings && a.settings.content;
  if (typeof texto === 'string' && texto) { const t = texto.replace(/\s+/g, ' '); return `"${t.length > 40 ? `${t.slice(0, 40)}…` : t}"`; }
  return a.$title || (a.stateId ? `→ ${titulo(a.stateId)}` : a.type) || chave;
}

// Junta várias cópias derivadas da mesma base: { fluxo, conflitos, avisos }.
// escolhas: Map caminho do conflito → { copia: índice } | { base: true } | { valor }.
// Cada conflito: { caminho, caminhos (com os que repetem o valor), partes, bloco, blocoId, onde, base,
// valores (um por cópia), mudou (idem, em relação à base), ficou (índice da cópia que valeu ou valeria sem
// escolha), escolha, itens (só na ordem: chave → o item em poucas palavras), ours (o valor da cópia "ficou"), theirs (o primeiro valor diferente dele) }.
function mergeVarios(base, copias, { escolhas = new Map() } = {}) {
  const b = clonar(base); const cs = copias.map(clonar);
  const r1 = rodar(b, cs, new Map());
  const usar = new Map([...escolhas].filter(([c]) => r1.porCaminho.has(c) && !r1.segue.has(c)));
  // A segunda parte de cada mensagem vai sempre com o mesmo lado da primeira, com ou sem escolha.
  for (const [copia, original] of r1.segue) usar.set(copia, usar.get(original) || { copia: r1.porCaminho.get(original).ficou });
  const r = usar.size ? rodar(b, cs, usar) : r1;
  const fluxos = [b, ...cs];
  const titulo = (id) => fluxos.map((f) => f[id] && f[id].$title).find(Boolean) || id;
  const caminhosDe = new Map();
  for (const [copia, original] of r1.segue) caminhosDe.set(original, [...(caminhosDe.get(original) || [original]), copia]);
  const conflitos = r.ctx.conflitos.filter((c) => !r1.segue.has(c.caminho)).map((c) => ({
    caminho: c.caminho, base: c.base, ours: c.valores[c.ficou], theirs: c.valores.find((v, i) => c.mudou[i] && !igual(v, c.valores[c.ficou])),
    bloco: titulo(c.partes[0]), blocoId: c.partes[0], onde: descrever(c.partes, fluxos), partes: c.partes, caminhos: caminhosDe.get(c.caminho) || [c.caminho],
    valores: c.valores, mudou: c.mudou, ficou: c.ficou, escolha: c.escolha,
    ...(c.partes[c.partes.length - 1] === ORDEM ? { itens: Object.fromEntries(c.base.map((k) => [k, rotularItem(c.partes.slice(0, -1), k, fluxos, titulo)])) } : {}),
  }));
  const avisos = r.ctx.avisos.map((a) => ({
    bloco: titulo(a.partes[0]), blocoId: a.partes[0], caminho: a.partes.join('.'), onde: descrever(a.partes, fluxos),
    itens: a.itens.map((k) => ({ item: rotularItem(a.partes, k, cs, titulo), copia: cs.findIndex((f) => valorEm(f, a.partes).some((x) => chaveItem(x) === k)) })),
  }));
  return { fluxo: r.fluxo, conflitos, avisos };
}

const valorEm = (fluxo, partes) => { const v = partes.reduce((o, k) => (o == null ? undefined : o[k]), fluxo); return Array.isArray(v) ? v : []; };

const mergeFluxos = (base, ours, theirs, opcoes) => mergeVarios(base, [ours, theirs], opcoes);

module.exports = { mergeFluxos, mergeVarios, chaveItem, ORDEM };
