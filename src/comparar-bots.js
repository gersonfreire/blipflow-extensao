'use strict';
// comparar-bots: o que falta ou difere num bot (destino) em relação a outro (origem): fluxo, ações globais e
// nomes dos Recursos. Só lê, também em PRD, e nunca pede o valor de um Recurso.
const fs = require('fs');
const F = require('./flow');
const D = require('./diff');
const R = require('./recursos');
const { lerParte, compararGlobais, recursosUsados } = require('./pacote');

const ARQUIVO_EQUIVALENCIAS = 'equivalencias.json';
const MIN_EQUIVALENCIA = 3; // menor que isto trocaria pedaços de qualquer texto
const TIPOS = ['publicado', 'rascunho'];

// O que muda por ambiente (ids de bots, URLs, filas): [{ origem, destino }] ou { equivalencias: [...] }.
function lerEquivalencias(arquivo) {
  let dados;
  try { dados = JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
    throw new Error(`${arquivo}: ${e.code === 'ENOENT' ? 'o arquivo não existe' : 'não é um JSON válido'}`);
  }
  return conferirEquivalencias(Array.isArray(dados) ? dados : dados && dados.equivalencias, arquivo);
}

function conferirEquivalencias(lista, onde = 'equivalências') {
  if (!Array.isArray(lista)) throw new Error(`${onde}: esperava uma lista de { "origem", "destino" }`);
  lista.forEach((x, i) => {
    if (!x || typeof x.origem !== 'string' || typeof x.destino !== 'string') throw new Error(`${onde}: o item ${i + 1} precisa de "origem" e "destino", em texto`);
    if (x.origem.length < MIN_EQUIVALENCIA) throw new Error(`${onde}: a "origem" do item ${i + 1} precisa de pelo menos ${MIN_EQUIVALENCIA} caracteres`);
  });
  return lista;
}

// Uma passada só, do trecho maior para o menor: "a → b" e "b → c" não encadeiam.
function tradutor(equivalencias) {
  if (!equivalencias.length) return (v) => v;
  const mapa = new Map(equivalencias.map((x) => [x.origem, x.destino]));
  const re = new RegExp([...mapa.keys()].sort((a, b) => b.length - a.length).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  const andar = (v) => {
    if (typeof v === 'string') return v.replace(re, (m) => mapa.get(m));
    if (Array.isArray(v)) return v.map(andar);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, andar(x)]));
    return v;
  };
  return andar;
}

// Mover um bloco no desenho não é diferença entre ambientes.
const semPosicao = (fluxo) => Object.fromEntries(Object.entries(fluxo).map(([k, b]) => {
  if (!F.ehBloco(b)) return [k, b];
  const { $position, ...resto } = b;
  return [k, resto];
}));

// Um lado: { nome, bot, client, roteador: { nome, client } | { nome, erro } | null }.
async function lerLado(lado, tipo, leitura, falhas) {
  const fl = await lerParte(lado.client, tipo, 'fluxo', leitura);
  const ag = await lerParte(lado.client, tipo, 'acoes-globais', leitura);
  const nomes = new Set(await R.listarNomes(lado.client, leitura));
  if (lado.roteador) {
    try {
      if (lado.roteador.erro) throw new Error(lado.roteador.erro);
      (await R.listarNomes(lado.roteador.client, leitura)).forEach((n) => nomes.add(n));
    } catch (e) { falhas.push(`não consegui ler os Recursos do roteador "${lado.roteador.nome}" (${e.message})`); }
  }
  return { fluxo: fl.ausente ? null : F.abrir(fl.valor).fluxo, globais: ag.ausente ? null : ag.valor, nomes };
}

async function compararBots({ origem, destino, tipo = 'publicado', equivalencias = [], leitura } = {}) {
  if (!TIPOS.includes(tipo)) throw new Error(`o tipo deve ser rascunho ou publicado (veio ${JSON.stringify(tipo)})`);
  conferirEquivalencias(equivalencias);
  const falhas = [];
  const de = await lerLado(origem, tipo, leitura, falhas);
  const para = await lerLado(destino, tipo, leitura, falhas);
  if (!de.fluxo) throw new Error(`${origem.nome} não tem fluxo ${tipo}: não há o que comparar`);
  const traduzir = tradutor(equivalencias);
  const quem = (l) => ({ nome: l.nome, id: l.bot.id, ambiente: l.bot.ambiente });

  let fluxo = { estado: 'ausente' };
  if (para.fluxo) {
    const diff = D.diffFluxos(semPosicao(para.fluxo), semPosicao(traduzir(de.fluxo)));
    fluxo = diff.iguais ? { estado: 'igual' } : { estado: 'diferente', diff };
  }

  const vazias = { $enteringCustomActions: [], $leavingCustomActions: [] };
  const gDe = traduzir(de.globais || vazias); const gPara = para.globais || vazias;
  const c = compararGlobais(gDe, gPara);
  const acoesGlobais = c
    ? { estado: c.equivalente ? 'igual' : 'diferente', faltam: c.faltam, outras: c.outras, aMais: c.aMais, ordem: c.ordem, campos: c.equivalente ? [] : D.caminhos(gPara, gDe) }
    : { estado: F.igual(gDe, gPara) ? 'igual' : 'diferente', faltam: [], outras: [], aMais: [], ordem: false, campos: D.caminhos(gPara, gDe) };

  const ordenar = (l) => [...l].sort((a, b) => a.localeCompare(b));
  const usados = recursosUsados(de.fluxo, de.globais);
  const recursos = {
    usados,
    faltam: usados.filter((n) => !para.nomes.has(n)),
    soNaOrigem: ordenar([...de.nomes].filter((n) => !para.nomes.has(n))),
    soNoDestino: ordenar([...para.nomes].filter((n) => !de.nomes.has(n))),
  };

  const iguais = fluxo.estado === 'igual' && acoesGlobais.estado === 'igual' && !recursos.faltam.length && !recursos.soNaOrigem.length && !recursos.soNoDestino.length && !falhas.length;
  return { origem: quem(origem), destino: quem(destino), tipo, equivalencias: equivalencias.length, fluxo, acoesGlobais, recursos, falhas, iguais };
}

const titulos = (l) => l.map((x) => x.titulo || '(sem título)');

function relatorioComparacaoDeBots(r, { max = 20 } = {}) {
  const lado = (x) => `${x.nome} (${x.id}, ${x.ambiente})`;
  const l = [`${r.tipo === 'publicado' ? 'Publicado' : 'Rascunho'}: origem ${lado(r.origem)} → destino ${lado(r.destino)}${r.equivalencias ? `, com ${r.equivalencias} equivalência(s)` : ''}`];
  if (r.fluxo.estado === 'igual') l.push('  ✓ fluxo: igual');
  else if (r.fluxo.estado === 'ausente') l.push('  ✗ fluxo: o destino não tem');
  else {
    const d = r.fluxo.diff;
    const linhas = [...titulos(d.adicionados).map((t) => `    - falta no destino: ${t}`), ...titulos(d.removidos).map((t) => `    + só no destino: ${t}`), ...d.alterados.map((x) => `    ~ diferente: ${x.titulo}  [${x.campos.slice(0, 4).join(', ')}${x.campos.length > 4 ? ', …' : ''}]`)];
    l.push('  ✗ fluxo: diferente', ...linhas.slice(0, max));
    if (linhas.length > max) l.push(`    … e mais ${linhas.length - max} bloco(s)`);
  }
  const g = r.acoesGlobais;
  if (g.estado === 'igual') l.push('  ✓ ações globais: iguais');
  else {
    l.push('  ✗ ações globais: diferentes', ...g.faltam.map((t) => `    - falta no destino: ${t}`), ...g.outras.map((t) => `    ~ diferente: ${t}`), ...g.aMais.map((t) => `    + só no destino: ${t}`));
    if (g.ordem) l.push('    ~ as mesmas ações, em outra ordem');
    if (!g.faltam.length && !g.outras.length && !g.aMais.length && !g.ordem) l.push(`    campos: ${g.campos.slice(0, 8).join(', ')}`);
  }
  const x = r.recursos;
  if (x.faltam.length) x.faltam.forEach((n) => l.push(`  ✗ Recurso ${n}: o fluxo usa e o destino não tem`));
  else l.push(`  ✓ Recursos que o fluxo usa: o destino tem todos (${x.usados.length})`);
  const outros = x.soNaOrigem.filter((n) => !x.faltam.includes(n));
  if (outros.length) l.push(`  · Recursos só na origem, fora do fluxo: ${outros.join(', ')}`);
  if (x.soNoDestino.length) l.push(`  · Recursos só no destino: ${x.soNoDestino.join(', ')}`);
  r.falhas.forEach((t) => l.push(`  ✗ ${t}`));
  l.push('', r.iguais ? 'Os dois bots estão iguais no que foi comparado.' : 'Os dois bots são diferentes.');
  return l.join('\n');
}

function relatorioComparacaoDeBotsMd(r, { titulo } = {}) {
  const lado = (x) => `${D.escMd(x.nome)} (\`${x.id}\`, ${x.ambiente})`;
  const l = [`## ${D.escMd(titulo || `Comparação de bots: ${r.origem.nome} → ${r.destino.nome}`)}`, '', `- Origem: ${lado(r.origem)}`, `- Destino: ${lado(r.destino)}`, `- Comparado: ${r.tipo}${r.equivalencias ? `, com ${r.equivalencias} equivalência(s)` : ''}`, `- Resultado: **${r.iguais ? 'iguais' : 'diferentes'}**`];
  r.falhas.forEach((t) => l.push(`- Atenção: ${D.escMd(t)}`));
  const secao = (nome, itens) => { if (itens.length) l.push('', `### ${nome} (${itens.length})`, '', ...itens.map((t) => `- ${t}`)); };

  secao('Recursos que o fluxo usa e o destino não tem', r.recursos.faltam.map((n) => D.celula(n)));
  secao('Outros Recursos só na origem', r.recursos.soNaOrigem.filter((n) => !r.recursos.faltam.includes(n)).map((n) => D.celula(n)));
  secao('Recursos só no destino', r.recursos.soNoDestino.map((n) => D.celula(n)));

  const g = r.acoesGlobais;
  if (g.estado !== 'igual') {
    const itens = [...g.faltam.map((t) => `falta no destino: ${D.escMd(t)}`), ...g.outras.map((t) => `diferente: ${D.escMd(t)}`), ...g.aMais.map((t) => `só no destino: ${D.escMd(t)}`), ...(g.ordem ? ['as mesmas ações, em outra ordem'] : [])];
    secao('Ações globais', itens.length ? itens : [`campos: ${g.campos.slice(0, 8).map((c) => D.celula(c)).join(', ')}`]);
  }

  if (r.fluxo.estado === 'ausente') l.push('', '### Fluxo', '', 'O destino não tem fluxo.');
  else if (r.fluxo.estado === 'diferente') {
    // O diff vai do destino para a origem: o que ele "adiciona" é o que falta no destino.
    const troca = [[/^## .*$/, '### Fluxo'], [/^### Adicionados /, '#### Falta no destino '], [/^### Removidos /, '#### Só no destino '], [/^### Alterados /, '#### Diferentes '], [/^#### (?!Falta no destino|Só no destino|Diferentes)/, '##### '], [/^\| Campo \| Antes \| Depois \|$/, '| Campo | No destino | Na origem |']];
    const corpo = D.relatorioDiffMd(r.fluxo.diff).split('\n').filter((x) => !/^- (Resultado|Comparação)/.test(x));
    l.push('', ...corpo.map((x) => troca.reduce((t, [de, para]) => t.replace(de, para), x)));
    l.push('', 'Nas comparações linha a linha, `-` é o que está no destino e `+` o que está na origem.');
  }
  return `${l.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

module.exports = { ARQUIVO_EQUIVALENCIAS, compararBots, lerEquivalencias, relatorioComparacaoDeBots, relatorioComparacaoDeBotsMd };
