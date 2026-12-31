'use strict';
// A conferência da versão e do CHANGELOG da extensão, sem o comando: usada pelo vscode/conferir-release.js e pelo
// preparar-release (release.js). Fica em src/ para o pacote do motor não depender da pasta vscode/.
const { spawnSync } = require('child_process');

const PREFIXO_TAG = 'vscode-v';
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
// "## 0.5.0 (23/12/2026)"
const TITULO = /^## (\S+)(?:\s+\((.*)\))?\s*$/;

function versaoDoAlvo(alvo) {
  return String(alvo).trim().replace(new RegExp('^' + PREFIXO_TAG), '');
}

function compararVersoes(a, b) {
  const x = SEMVER.exec(a).slice(1).map(Number);
  const y = SEMVER.exec(b).slice(1).map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

function dataValida(texto) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
  if (!m) return false;
  const [d, mes, a] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const data = new Date(Date.UTC(a, mes - 1, d));
  return data.getUTCFullYear() === a && data.getUTCMonth() === mes - 1 && data.getUTCDate() === d;
}

/** As seções "## ..." do CHANGELOG, na ordem do arquivo, com o texto de cada uma. */
function secoesDoChangelog(texto) {
  const secoes = [];
  let atual = null;
  for (const linha of texto.replace(/\r\n/g, '\n').split('\n')) {
    if (linha.startsWith('## ')) {
      const m = TITULO.exec(linha);
      atual = { titulo: linha, versao: m ? m[1] : linha.slice(3).trim(), data: m && m[2] !== undefined ? m[2].trim() : null, corpo: '' };
      secoes.push(atual);
    } else if (atual) {
      atual.corpo += linha + '\n';
    }
  }
  return secoes;
}

/**
 * Confere versão e CHANGELOG. Devolve a lista de problemas (vazia quando está tudo certo).
 * @param {{ versao: string, pacote: {version?: string}, lock?: any, changelog: string }} e
 */
function conferir({ versao, pacote, lock, changelog }) {
  const problemas = [];
  const tag = PREFIXO_TAG + versao;
  if (!SEMVER.test(versao)) {
    problemas.push(`"${versao}" não é uma versão X.Y.Z (a tag deve ser como ${PREFIXO_TAG}0.5.1).`);
    return problemas;
  }
  if (pacote.version !== versao) {
    problemas.push(`A tag ${tag} pede a versão ${versao}, mas vscode/package.json está em ${pacote.version}.`);
  }
  if (lock) {
    const raiz = lock.packages && lock.packages[''] ? lock.packages[''].version : undefined;
    if (lock.version !== versao || (raiz !== undefined && raiz !== versao)) {
      problemas.push(`vscode/package-lock.json está em ${lock.version}, não em ${versao}. Rode "npm install" em vscode/ e grave o package-lock.json junto.`);
    }
  }
  const secoes = secoesDoChangelog(changelog);
  const indice = secoes.findIndex((s) => s.versao === versao);
  if (indice < 0) {
    problemas.push(`vscode/CHANGELOG.md não tem a seção "## ${versao} (dd/mm/aaaa)".`);
    return problemas;
  }
  const secao = secoes[indice];
  if (indice > 0) {
    const primeira = secoes[0];
    if (!SEMVER.test(primeira.versao)) {
      problemas.push(`O vscode/CHANGELOG.md tem "${primeira.titulo}" acima da seção ${versao}: o que está nela ficaria fora da release. Para soltar a versão nova, troque esse título por "## X.Y.Z (dd/mm/aaaa)" e suba a versão no package.json.`);
    } else {
      problemas.push(`A seção da ${versao} não é a primeira do vscode/CHANGELOG.md: a primeira é "${primeira.titulo}". A versão nova vai no topo.`);
    }
  }
  if (secao.data === null) {
    problemas.push(`A seção "${secao.titulo}" do vscode/CHANGELOG.md está sem data. Escreva "## ${versao} (dd/mm/aaaa)".`);
  } else if (/n[ãa]o lan[çc]ada/i.test(secao.data)) {
    problemas.push(`A seção "${secao.titulo}" do vscode/CHANGELOG.md ainda diz que a versão não foi lançada. Troque pela data, "## ${versao} (dd/mm/aaaa)", e grave antes de criar a tag.`);
  } else if (!dataValida(secao.data)) {
    problemas.push(`A data "${secao.data}" da seção ${versao} do vscode/CHANGELOG.md não é uma data dd/mm/aaaa válida.`);
  }
  if (!secao.corpo.trim()) {
    problemas.push(`A seção ${versao} do vscode/CHANGELOG.md está vazia: as notas da Release saem dela.`);
  }
  const anterior = secoes.slice(indice + 1).find((s) => SEMVER.test(s.versao));
  if (anterior && compararVersoes(versao, anterior.versao) <= 0) {
    problemas.push(`A versão ${versao} não é maior que a ${anterior.versao}, que vem logo abaixo no vscode/CHANGELOG.md.`);
  }
  return problemas;
}

/** A tag da versão já existe neste repositório? Fora de um repositório git, não. */
function tagExiste(pasta, versao) {
  const r = spawnSync('git', ['tag', '--list', PREFIXO_TAG + versao], { cwd: pasta, encoding: 'utf8' });
  return r.status === 0 && !!r.stdout.trim();
}

module.exports = { conferir, secoesDoChangelog, versaoDoAlvo, compararVersoes, dataValida, tagExiste, SEMVER, PREFIXO_TAG };
