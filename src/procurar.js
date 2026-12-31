'use strict';
// procurar: um termo (ou regex) no fluxo e nas ações globais de vários bots, para saber o que uma mudança
// afeta. Só lê, também em PRD. Os segredos são ocultados ANTES de buscar e de guardar: não aparecem no
// resultado, não ficam na cópia local e a busca não serve para adivinhar um valor.
const fs = require('fs');
const path = require('path');
const F = require('./flow');
const { lerParte } = require('./pacote');
const SF = require('./segredos-fluxo');

const PASTA = 'busca-local';
const TIPOS = ['publicado', 'rascunho'];
const MARCAS_DO_EDITOR = new Set(['$$hashKey', '$connId']);
const LISTAS_DE_ACOES = ['$enteringCustomActions', '$leavingCustomActions', '$contentActions'];
const CONTEXTO = 30; // caracteres antes e depois no trecho

function textos(valor, caminho, fn) {
  if (typeof valor === 'string') { fn(valor, caminho); return; }
  if (Array.isArray(valor)) { valor.forEach((x, i) => textos(x, [...caminho, i], fn)); return; }
  if (valor && typeof valor === 'object') Object.entries(valor).forEach(([k, x]) => { if (!MARCAS_DO_EDITOR.has(k)) textos(x, [...caminho, k], fn); });
}

function ocorrencias(fluxo, globais, re) {
  const donos = [...F.blocos(fluxo).map(([id, b]) => [id, b.$title || id, b]), ...(globais ? [[null, SF.GLOBAIS, globais]] : [])];
  const achados = [];
  const vistos = new Set();
  for (const [blocoId, bloco, dono] of donos) {
    textos(dono, [], (texto, caminho) => {
      const m = re.exec(texto);
      if (!m) return;
      const naAcao = LISTAS_DE_ACOES.includes(caminho[0]);
      const item = naAcao ? dono[caminho[0]][caminho[1]] : null;
      const acao = (item && (item.$title || item.type || (item.action && item.action.type))) || null;
      const campo = caminho.slice(naAcao ? 2 : 0).join('.');
      const trecho = texto.slice(Math.max(0, m.index - CONTEXTO), m.index + m[0].length + CONTEXTO).replace(/\s+/g, ' ');
      // O Builder guarda uma cópia do conteúdo em $cardContent: o mesmo trecho na mesma ação conta uma vez.
      const unico = JSON.stringify([blocoId, naAcao ? caminho.slice(0, 2) : campo, trecho]);
      if (vistos.has(unico)) return;
      vistos.add(unico);
      achados.push({ bloco, blocoId, acao, campo, trecho });
    });
  }
  return achados;
}

const arquivoDaCopia = (pasta, bot, tipo) => path.join(pasta, `${String(bot.id).replace(/[^A-Za-z0-9_.-]+/g, '-')}_${tipo}.json`);

async function baixar(b, tipo, leitura, agora) {
  const fl = await lerParte(b.client, tipo, 'fluxo', leitura);
  if (fl.ausente) throw new Error(`não há fluxo ${tipo}: ${fl.ausente}`);
  const ag = await lerParte(b.client, tipo, 'acoes-globais', leitura);
  const fluxo = F.abrir(fl.valor).fluxo; const globais = ag.ausente ? null : ag.valor;
  const ocultar = SF.mascaraDe(fluxo, globais);
  return { id: b.bot.id, tipo, data: agora.toISOString(), fluxo: ocultar(fluxo), globais: globais && ocultar(globais) };
}

function guardar(pasta, bot, copia) {
  fs.mkdirSync(pasta, { recursive: true });
  // A pasta se ignora sozinha: o projeto de quem roda pode não ter isso no .gitignore dele.
  fs.writeFileSync(path.join(pasta, '.gitignore'), '*\n', 'utf8');
  fs.writeFileSync(arquivoDaCopia(pasta, bot, copia.tipo), JSON.stringify(copia), 'utf8');
}

function ler(pasta, bot, tipo) {
  try { return JSON.parse(fs.readFileSync(arquivoDaCopia(pasta, bot, tipo), 'utf8')); } catch (e) {
    throw new Error(e.code === 'ENOENT' ? `sem cópia local do ${tipo}; rode sem --offline` : `a cópia local está estragada (${e.message})`);
  }
}

// bots: [{ nome, bot, client }] ou { nome, bot, erro } (sem como ler). Um bot que falha é informado e os
// outros seguem. Devolve { termo, regex, tipo, offline, total, falhas, bots: [{ nome, id, ambiente, data,
// erro, ocorrencias }] }.
async function procurar(termo, { bots, regex = false, tipo = 'publicado', offline = false, pasta = PASTA, leitura, agora = new Date() } = {}) {
  if (!termo) throw new Error('informe o que procurar');
  if (!TIPOS.includes(tipo)) throw new Error(`o tipo deve ser rascunho ou publicado (veio ${JSON.stringify(tipo)})`);
  let re;
  try { re = new RegExp(regex ? termo : termo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); } catch (e) { throw new Error(`regex inválida: ${e.message}`); }
  const saida = [];
  for (const b of bots) {
    const r = { nome: b.nome, id: b.bot.id, ambiente: b.bot.ambiente, data: null, erro: null, ocorrencias: [] };
    saida.push(r);
    try {
      let copia;
      if (offline) copia = ler(pasta, b.bot, tipo);
      else {
        if (b.erro) throw new Error(b.erro);
        copia = await baixar(b, tipo, leitura, agora);
        guardar(pasta, b.bot, copia);
      }
      r.data = copia.data;
      r.ocorrencias = ocorrencias(copia.fluxo, copia.globais, re);
    } catch (e) { r.erro = e.message; }
  }
  return { termo, regex, tipo, offline, total: saida.reduce((s, b) => s + b.ocorrencias.length, 0), falhas: saida.filter((b) => b.erro).length, bots: saida };
}

function relatorioProcura(r) {
  const l = [`"${r.termo}"${r.regex ? ' (regex)' : ''} no ${r.tipo} de ${r.bots.length} bot(s)${r.offline ? ', na cópia local' : ''}`];
  for (const b of r.bots) {
    if (b.erro) { l.push('', `${b.nome} (${b.ambiente})`, `  ✗ ${b.erro}`); continue; }
    if (!b.ocorrencias.length) continue;
    l.push('', `${b.nome} (${b.ambiente})${r.offline ? `, baixado em ${b.data}` : ''}`);
    let bloco = null;
    for (const x of b.ocorrencias) {
      if (x.bloco !== bloco) { bloco = x.bloco; l.push(`  ${bloco}`); }
      l.push(`    ${x.acao || x.campo}  |  …${x.trecho}…`);
    }
  }
  const sem = r.bots.filter((b) => !b.erro && !b.ocorrencias.length).map((b) => b.nome);
  if (sem.length) l.push('', `Sem ocorrência: ${sem.join(', ')}`);
  l.push('', `${r.total} ocorrência(s) em ${r.bots.filter((b) => b.ocorrencias.length).length} bot(s)${r.falhas ? ` · ${r.falhas} bot(s) com falha` : ''}`);
  return l.join('\n');
}

module.exports = { PASTA, procurar, relatorioProcura };
