'use strict';
// demanda check --todas: confere cada pasta de demandas/ como o demanda check confere uma, para que uma
// mudança que quebre um chamado antigo apareça no próprio commit. Com --github, cada erro também sai como
// anotação do GitHub Actions, no arquivo e na linha.
const fs = require('fs');
const path = require('path');
const { checarDemanda, ARQUIVO } = require('./demanda');

const PASTA_PADRAO = 'demandas';
const SINAL = { ok: '✓', erro: '✗', pendente: '…' };

const contar = (itens) => {
  const n = (nv) => itens.filter((i) => i.nivel === nv).length;
  return { ok: n('ok'), erros: n('erro'), pendencias: n('pendente') };
};

// Todas as subpastas de raiz, em ordem de nome (as que começam com "." ficam de fora). Uma pasta sem
// demanda.json é erro: sem ele, nada dela seria conferido e ninguém ficaria sabendo.
async function checarTodas(raiz = PASTA_PADRAO) {
  if (!fs.existsSync(raiz) || !fs.statSync(raiz).isDirectory()) throw new Error(`a pasta ${raiz} não existe`);
  const nomes = fs.readdirSync(raiz, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
  if (!nomes.length) throw new Error(`nenhuma pasta de demanda em ${raiz}`);
  const demandas = [];
  for (const nome of nomes) {
    const pasta = path.join(raiz, nome);
    let itens;
    // Um demanda.json com formato inesperado não pode impedir a conferência das outras pastas.
    try { itens = await checarDemanda(pasta); } catch (e) { itens = [{ nivel: 'erro', texto: `a conferência parou: ${e.message}`, arquivo: ARQUIVO, linha: 1, coluna: 1 }]; }
    demandas.push({ pasta, itens, ...contar(itens) });
  }
  const soma = (k) => demandas.reduce((t, d) => t + d[k], 0);
  return { raiz, demandas, ok: soma('ok'), erros: soma('erros'), pendencias: soma('pendencias') };
}

const linhaDoItem = (i) => `${SINAL[i.nivel]} ${i.texto}`;
const totais = (d) => `${d.ok} ok · ${d.erros} erro(s) · ${d.pendencias} pendência(s)`;

function relatorioTodas(r, { estrito = false } = {}) {
  const l = [];
  for (const d of r.demandas) l.push(d.pasta, ...d.itens.map((i) => `  ${linhaDoItem(i)}`), '');
  for (const d of r.demandas) l.push(`${d.erros || (estrito && d.pendencias) ? '✗' : '✓'} ${d.pasta}: ${totais(d)}`);
  l.push('', `${r.demandas.length} demanda(s) · ${totais(r)}`);
  return l.join('\n');
}

// O GitHub mostra até 10 anotações de erro por passo do workflow e descarta as outras sem avisar.
const MAX_ANOTACOES = 10;
const escapar = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escaparCampo = (s) => escapar(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

// Linhas "::error file=...,line=...::texto", que o GitHub Actions lê na saída do passo. Os caminhos são
// relativos à raiz do repositório. O primeiro erro de cada demanda vem antes do segundo de qualquer uma:
// assim, uma demanda com muitos erros não esconde as outras. Com --estrito, as pendências também entram.
function anotacoesGithub(demandas, { estrito = false, raizDoRepo = process.env.GITHUB_WORKSPACE || process.cwd() } = {}) {
  const achados = demandas.flatMap((d) => d.itens
    .filter((i) => i.nivel === 'erro' || (estrito && i.nivel === 'pendente'))
    .map((i, ordem) => ({ ordem, texto: i.texto, titulo: `Demanda ${path.basename(path.resolve(d.pasta))}`, linha: i.linha, coluna: i.coluna,
      arquivo: path.relative(raizDoRepo, path.resolve(d.pasta, i.arquivo)).split(path.sep).join('/') })))
    .sort((a, b) => a.ordem - b.ordem);
  const cabem = achados.length > MAX_ANOTACOES ? achados.slice(0, MAX_ANOTACOES - 1) : achados;
  const linhas = cabem.map((a) => `::error file=${escaparCampo(a.arquivo)},line=${a.linha},col=${a.coluna},title=${escaparCampo(a.titulo)}::${escapar(a.texto)}`);
  if (cabem.length < achados.length) linhas.push(`::error title=${escaparCampo('Demandas')}::${escapar(`mais ${achados.length - cabem.length} erro(s) além destes ${cabem.length}: veja a saída do demanda check no log`)}`);
  return linhas;
}

module.exports = { checarTodas, relatorioTodas, anotacoesGithub, contar, linhaDoItem, totais, PASTA_PADRAO, MAX_ANOTACOES };
