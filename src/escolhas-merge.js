'use strict';
// As escolhas da equipe nos conflitos do merge, num arquivo que o merge lê e reaplica (*.escolhas.json).
// Cada conflito guarda o valor da base e o de cada cópia que mudou. Uma escolha só vale enquanto esses valores
// são os mesmos: se alguém mexeu na cópia depois, ela volta a ficar pendente, em vez de valer às cegas.
const fs = require('fs');
const path = require('path');
const { igual } = require('./flow');
const { mergeVarios, ORDEM } = require('./merge');
const { mudancas, diffLinhas } = require('./diff');

const BASE = 'base';
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// O nome de cada cópia nas escolhas: o do arquivo sem .json, com a pasta quando dois arquivos têm o mesmo.
function nomesDasCopias(arquivos) {
  const curto = (a) => path.basename(a).replace(/\.json$/i, '');
  const nomes = arquivos.map((a, i) => (a ? curto(a) : `cópia ${i + 1}`));
  const repetido = (n) => n === BASE || nomes.filter((x) => x === n).length > 1;
  const longos = nomes.map((n, i) => (repetido(n) && arquivos[i] ? `${path.basename(path.dirname(path.resolve(arquivos[i])))}/${n}` : n));
  return longos.map((n, i) => (n === BASE || longos.indexOf(n) !== i ? `${n} (${i + 1})` : n));
}

const opcaoDe = (lado, valor) => (valor === undefined ? { lado, existe: false } : { lado, valor });
const mesmaOpcao = (a, b) => ('valor' in a) === ('valor' in b) && igual(a.valor, b.valor);

// Confere se a escolha gravada ainda vale para o conflito de agora. Devolve { decisao, escolha } (a decisão
// para o merge e o nome do lado nas cópias de agora) ou { vencida: true }.
function reaplicar(entrada, c, nomes, n) {
  const { escolha, opcoes = [] } = entrada;
  const erro = (m) => new Error(`conflito ${n} (${c.bloco} → ${c.onde}): ${m}`);
  const doArquivo = (lado) => opcoes.find((o) => o.lado === lado);
  const agora = [opcaoDe(BASE, c.base), ...c.valores.map((v, i) => opcaoDe(nomes[i], v)).filter((o, i) => c.mudou[i])];
  const mudou = !doArquivo(BASE) || !mesmaOpcao(doArquivo(BASE), agora[0]) || agora.slice(1).some((a) => !opcoes.some((o) => o.lado !== BASE && mesmaOpcao(o, a)));
  if (typeof escolha === 'object') {
    if (!('valor' in escolha)) throw erro('a escolha deve ser o nome de um lado ou { "valor": ... }');
    if (c.partes[c.partes.length - 1] === ORDEM) throw erro('na ordem dos itens, escolha um dos lados');
    if (agora.every((o) => !('valor' in o) || typeof o.valor === 'string') && typeof escolha.valor !== 'string') throw erro('o valor escrito à mão deve ser um texto, como os dos lados');
    return mudou ? { vencida: true } : { decisao: { valor: escolha.valor }, escolha };
  }
  const lado = doArquivo(escolha);
  if (!lado) throw erro(`"${escolha}" não é um dos lados: ${opcoes.map((o) => o.lado).join(', ')}`);
  if (mudou) return { vencida: true };
  if (escolha === BASE) return { decisao: { base: true }, escolha };
  // Pelo valor, e não pelo nome: a cópia pode ter sido baixada de novo com outro nome de arquivo.
  const iguais = c.valores.map((v, i) => i).filter((i) => c.mudou[i] && mesmaOpcao(opcaoDe('', c.valores[i]), lado));
  const copia = iguais.find((i) => nomes[i] === escolha) ?? iguais[0] ?? -1;
  return copia < 0 ? { vencida: true } : { decisao: { copia }, escolha: nomes[copia] };
}

// Junta as cópias e reaplica as escolhas de um documento (ou null). Devolve { fluxo, conflitos, avisos,
// pendentes, documento }: o documento é o que gravarEscolhas grava, com os conflitos de agora. Nada é gravado aqui.
// Cada conflito ganha n (o número, na ordem), opcoes, escolha (null, um lado ou { valor }), vale (o lado que
// está no resultado, ou null se foi escrito à mão) e, se a escolha gravada venceu, vencida e escolhaAnterior.
function mesclar(base, copias, { nomes = copias.map((c, i) => `cópia ${i + 1}`), escolhas = null } = {}) {
  if (escolhas) conferirDocumento(escolhas);
  const antes = [...((escolhas && escolhas.conflitos) || []), ...((escolhas && escolhas.semConflito) || [])];
  const decisoes = new Map(); const situacao = new Map(); const usadas = new Set();
  mergeVarios(base, copias).conflitos.forEach((c, i) => {
    const entrada = antes.find((e) => e.caminho === c.caminho);
    if (!entrada) return;
    usadas.add(entrada);
    if (entrada.escolha === null || entrada.escolha === undefined) { if (entrada.escolhaAnterior !== undefined) situacao.set(c.caminho, { escolhaAnterior: entrada.escolhaAnterior }); return; }
    const r = reaplicar(entrada, c, nomes, i + 1);
    if (r.vencida) { situacao.set(c.caminho, { vencida: true, escolhaAnterior: entrada.escolha }); return; }
    decisoes.set(c.caminho, r.decisao); situacao.set(c.caminho, { escolha: r.escolha });
  });
  const r = mergeVarios(base, copias, { escolhas: decisoes });
  const conflitos = r.conflitos.map((c, i) => {
    const s = situacao.get(c.caminho) || {};
    const { escolha: decisao, valores, mudou, ficou, ...resto } = c;
    const manual = !!decisao && 'valor' in decisao;
    return {
      n: i + 1, ...resto, opcoes: [opcaoDe(BASE, c.base), ...valores.map((v, k) => opcaoDe(nomes[k], v)).filter((o, k) => mudou[k])],
      semMudanca: nomes.filter((x, k) => !mudou[k]), escolha: s.escolha === undefined ? null : s.escolha,
      vale: manual ? null : decisao && decisao.base ? BASE : nomes[ficou],
      ...(s.vencida ? { vencida: true } : {}), ...(s.escolhaAnterior !== undefined ? { escolhaAnterior: s.escolhaAnterior } : {}),
    };
  });
  const avisos = r.avisos.map((a) => ({ ...a, itens: a.itens.map((x) => ({ item: x.item, copia: nomes[x.copia] ?? null })) }));
  // Uma escolha feita não some porque o conflito não apareceu desta vez (cópia errada, conflito já resolvido).
  const semConflito = antes.filter((e) => !usadas.has(e) && e.escolha !== null && e.escolha !== undefined);
  const documento = {
    ...(escolhas || {}),
    conflitos: conflitos.map((c) => ({ n: c.n, bloco: c.bloco, onde: c.onde, caminho: c.caminho, ...(c.itens ? { itens: c.itens } : {}), opcoes: c.opcoes, escolha: c.escolha, ...(c.escolhaAnterior !== undefined ? { escolhaAnterior: c.escolhaAnterior } : {}) })),
    ...(semConflito.length ? { semConflito } : {}),
  };
  if (!semConflito.length) delete documento.semConflito;
  return { fluxo: r.fluxo, conflitos, avisos, pendentes: conflitos.filter((c) => c.escolha === null).length, documento };
}

function conferirDocumento(doc, arquivo = 'o arquivo de escolhas') {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.conflitos) || doc.conflitos.some((c) => !c || typeof c.caminho !== 'string')) throw new Error(`${arquivo} não é um arquivo de escolhas do merge (falta a lista "conflitos")`);
  return doc;
}

// O documento de um arquivo, ou null se o arquivo ainda não existe.
function lerEscolhas(arquivo) {
  if (!fs.existsSync(arquivo)) return null;
  let doc;
  try { doc = JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { throw new Error(`${arquivo} não é um JSON válido: ${e.message}`); }
  return conferirDocumento(doc, arquivo);
}

// Grava o documento com os caminhos da base, das cópias e da saída relativos a ele, para o merge ser reaberto.
function gravarEscolhas(arquivo, documento, { base, copias = [], saida } = {}) {
  const rel = (p) => (p ? path.relative(path.dirname(path.resolve(arquivo)), path.resolve(p)).split(path.sep).join('/') : null);
  const { base: b, copias: cs, saida: s, ...resto } = documento;
  const doc = { base: base ? rel(base) : b ?? null, copias: copias.length ? copias.map(rel) : cs ?? [], saida: saida ? rel(saida) : s ?? null, ...resto };
  fs.mkdirSync(path.dirname(path.resolve(arquivo)), { recursive: true });
  fs.writeFileSync(arquivo, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  return doc;
}

// Marca escolhas num documento, sem mexer no original. n: o número do conflito ou "todos" (os pendentes).
// lado: o nome de um lado, o número da cópia na linha de comando (com nomes) ou { valor }.
function escolher(documento, n, lado, { nomes = [] } = {}) {
  const doc = JSON.parse(JSON.stringify(conferirDocumento(documento)));
  const alvos = n === 'todos' ? doc.conflitos.filter((c) => c.escolha === null || c.escolha === undefined) : doc.conflitos.filter((c) => c.n === Number(n));
  if (n !== 'todos' && !alvos.length) throw new Error(`não há conflito ${n}: ${doc.conflitos.length ? `são de 1 a ${doc.conflitos.length}` : 'o merge não tem conflitos'}`);
  for (const c of alvos) {
    let escolha = lado;
    if (typeof lado === 'string') {
      const lados = c.opcoes.map((o) => o.lado);
      if (!lados.includes(lado) && /^\d+$/.test(lado) && nomes[Number(lado) - 1] !== undefined) escolha = nomes[Number(lado) - 1];
      if (!lados.includes(escolha)) {
        if (n === 'todos' && nomes.includes(escolha)) continue; // esta cópia não mudou nada aqui: segue pendente
        throw new Error(`conflito ${c.n} (${c.bloco} → ${c.onde}): "${escolha}" não é um dos lados: ${lados.join(', ')}`);
      }
    }
    c.escolha = escolha;
    delete c.escolhaAnterior;
  }
  return doc;
}

// ---------- O que o CLI e a extensão mostram ----------

const MAX_TEXTO = 200;
const MAX_LINHAS = 12;
const cortar = (t) => (t.length > MAX_TEXTO ? `${t.slice(0, MAX_TEXTO)}… (${t.length} caracteres)` : t);
const emLinha = (v) => (v === undefined ? '(não existe)' : v === '' ? '(vazio)' : typeof v === 'string' ? cortar(v.replace(/\r?\n/g, ' ⏎ ')) : cortar(JSON.stringify(v)));

// O valor de um lado em linhas. Texto de várias linhas e objeto: só o que muda em relação à base.
function linhasDaOpcao(o, base, itens) {
  if (itens) return [o.valor.map((k) => itens[k]).join(', ')];
  if (!('valor' in o)) return [o.lado === BASE ? '(não existe na base)' : 'valor' in base ? '(removido)' : '(não existe)'];
  if (typeof o.valor === 'string') {
    if (!/\n/.test(o.valor)) return [emLinha(o.valor)];
    const ls = o.lado !== BASE && typeof base.valor === 'string' ? diffLinhas(base.valor, o.valor) : null;
    if (!ls) return [emLinha(o.valor)];
    const mudam = ls.filter((l) => /^[-+]/.test(l));
    return ['', ...mudam.slice(0, MAX_LINHAS), ...(mudam.length > MAX_LINHAS ? [`… e mais ${plural(mudam.length - MAX_LINHAS, 'linha', 'linhas')}`] : [])];
  }
  if (o.lado !== BASE && base.valor && typeof base.valor === 'object' && typeof o.valor === 'object' && !Array.isArray(o.valor)) {
    const ms = mudancas(base.valor, o.valor);
    return ['', ...ms.slice(0, 6).map((m) => `${m.partes.join('.')}: ${emLinha(m.depois)}`), ...(ms.length > 6 ? [`… e mais ${plural(ms.length - 6, 'campo', 'campos')}`] : [])];
  }
  return [emLinha(o.valor)];
}

const textoDoAviso = (a) => `${a.bloco} → ${a.onde}: ${[...new Set(a.itens.map((x) => x.copia))].join(' e ')} puseram itens novos no mesmo lugar; ficaram todos, nesta ordem: ${a.itens.map((x) => `${x.item} (${x.copia})`).join(', ')}. Confira a ordem.`;

const contagem = (r) => {
  const feitas = r.conflitos.length - r.pendentes;
  if (!r.conflitos.length) return 'Sem conflitos.';
  return `${r.conflitos.length} conflito(s), ${r.pendentes ? `${r.pendentes} sem escolha` : 'todos escolhidos'}${feitas && r.pendentes ? ` e ${feitas} já ${feitas === 1 ? 'escolhido' : 'escolhidos'}` : ''}.`;
};

function relatorioMerge(r) {
  const l = [contagem(r)];
  for (const c of r.conflitos) {
    l.push(`  ${c.escolha === null ? '!' : '✓'} ${c.n}. ${c.bloco} → ${c.onde}`);
    if (c.vencida) l.push(`      a escolha gravada (${typeof c.escolhaAnterior === 'string' ? c.escolhaAnterior : 'valor escrito à mão'}) não vale mais: os valores mudaram depois dela`);
    for (const o of c.opcoes) {
      const [primeira, ...resto] = linhasDaOpcao(o, c.opcoes[0], c.itens);
      const marca = c.vale !== o.lado ? '' : c.escolha === null ? '  [ficou, sem escolha]' : '  [escolhido]';
      l.push(`      ${o.lado}${marca}:${primeira ? ` ${primeira}` : ''}`, ...resto.map((x) => `        ${x}`));
    }
    if (c.vale === null) l.push(`      [escolhido] escrito à mão: ${emLinha(c.escolha.valor)}`);
  }
  r.avisos.forEach((a) => l.push(`  aviso: ${textoDoAviso(a)}`));
  return l.join('\n');
}

module.exports = { mesclar, escolher, lerEscolhas, gravarEscolhas, nomesDasCopias, relatorioMerge, contagem, textoDoAviso, linhasDaOpcao, BASE };
