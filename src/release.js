'use strict';
// preparar-release: deixa os arquivos da extensão do VS Code prontos para a tag vscode-vX.Y.Z.
//
// - vscode/package.json e vscode/package-lock.json: a versão nova (no lock ela aparece em dois lugares);
// - vscode/CHANGELOG.md: o título "## Não lançada" (ou "## X.Y.Z (não lançada)") vira "## X.Y.Z (dd/mm/aaaa)".
//
// Muda só o trecho da versão e do título, para manter o resto do arquivo como está (recuo, CRLF). Antes de
// devolver, passa o resultado pela mesma conferência do "npm run conferir-release" e do workflow de release.
// prepararRelease não grava nada; gravarRelease grava os três arquivos. Commit, push e tag ficam com a pessoa.
const fs = require('fs');
const path = require('path');
const { conferir, secoesDoChangelog, versaoDoAlvo, compararVersoes, tagExiste, SEMVER, PREFIXO_TAG } = require('./conferir-release');
const { mapear, diffTexto } = require('./migrar');

const PASTA_PADRAO = path.join(__dirname, '..', 'vscode');
const ARQUIVOS = ['package.json', 'package-lock.json', 'CHANGELOG.md'];
const TIPOS = ['patch', 'minor', 'major'];
const NAO_LANCADA = /n[ãa]o lan[çc]ada/i;

const lerTexto = (arq) => fs.readFileSync(arq, 'utf8');
const semBom = (t) => t.replace(/^\uFEFF/, '');

// A data do computador de quem roda, dd/mm/aaaa.
function dataDeHoje(d = new Date()) {
  const dois = (n) => String(n).padStart(2, '0');
  return `${dois(d.getDate())}/${dois(d.getMonth() + 1)}/${d.getFullYear()}`;
}

// A pasta tem os três arquivos e é a da extensão do blipflow? (a extensão usa para saber se mostra o comando)
function ehPastaDaExtensao(pasta) {
  try {
    if (![...ARQUIVOS, 'conferir-release.js'].every((n) => fs.existsSync(path.join(pasta, n)))) return false;
    const p = JSON.parse(semBom(lerTexto(path.join(pasta, 'package.json'))));
    return p.name === 'blipflow' && !!(p.engines && p.engines.vscode);
  } catch { return false; }
}

function lerPasta(pasta) {
  if (!ehPastaDaExtensao(pasta)) throw new Error(`${pasta} não é a pasta da extensão do blipflow (vscode/, com ${ARQUIVOS.join(', ')} e conferir-release.js)`);
  const textos = Object.fromEntries(ARQUIVOS.map((n) => [n, lerTexto(path.join(pasta, n))]));
  const pacote = JSON.parse(semBom(textos['package.json']));
  const secoes = secoesDoChangelog(textos['CHANGELOG.md']);
  const pendente = (s) => NAO_LANCADA.test(s.versao) || (s.data !== null && NAO_LANCADA.test(s.data));
  // A última versão lançada: a primeira seção X.Y.Z do CHANGELOG que não está pendente.
  const lancada = secoes.find((s) => SEMVER.test(s.versao) && !pendente(s));
  return { textos, pacote, secoes, pendentes: secoes.filter(pendente), ultima: lancada ? lancada.versao : pacote.version };
}

function somar(versao, tipo) {
  const [a, b, c] = SEMVER.exec(versao).slice(1).map(Number);
  if (tipo === 'major') return `${a + 1}.0.0`;
  return tipo === 'minor' ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
}

function sugestoesDe({ ultima, pendentes }) {
  if (!SEMVER.test(ultima)) throw new Error(`a última versão ("${ultima}") não está no formato X.Y.Z`);
  const escrita = pendentes.map((s) => s.versao).find((v) => SEMVER.test(v)) || null;
  return { ultima, escrita, patch: somar(ultima, 'patch'), minor: somar(ultima, 'minor'), major: somar(ultima, 'major') };
}

// As próximas versões possíveis, contadas da última lançada no CHANGELOG:
// { ultima, escrita (a de um título "## X.Y.Z (não lançada)", ou null), patch, minor, major }.
const proximasVersoes = (pasta = PASTA_PADRAO) => sugestoesDe(lerPasta(pasta));

// Troca o valor de texto em cada caminho do JSON, sem tocar no resto do arquivo.
function trocarNoJson(texto, caminhos, valor) {
  const raiz = mapear(texto);
  const nos = caminhos.map((caminho) => caminho.reduce((no, chave) => {
    const m = no && no.tipo === 'objeto' ? no.membros.find((x) => x.chave === chave) : null;
    return m ? m.no : null;
  }, raiz)).filter(Boolean).sort((a, b) => b.inicio - a.inicio);
  return nos.reduce((t, no) => t.slice(0, no.inicio) + JSON.stringify(valor) + t.slice(no.fim), texto);
}

// versao: X.Y.Z (ou a tag vscode-vX.Y.Z), 'patch', 'minor' ou 'major'. data: dd/mm/aaaa (padrão: hoje).
// Devolve { pasta, versao, tag, anterior, data, arquivos: [{ arquivo, antes, depois, mudou, mudancas }],
// problemas: [textos], mudou, ok }. Nada é gravado.
function prepararRelease({ versao, data = dataDeHoje(), pasta = PASTA_PADRAO } = {}) {
  const lido = lerPasta(pasta);
  const { textos, pacote, secoes, pendentes } = lido;
  if (!versao) throw new Error('diga a versão: X.Y.Z, patch, minor ou major');
  const alvo = TIPOS.includes(versao) ? sugestoesDe(lido)[versao] : versaoDoAlvo(versao);
  if (!SEMVER.test(alvo)) throw new Error(`"${versao}" não é uma versão: use X.Y.Z, patch, minor ou major`);

  const problemas = [];
  if (SEMVER.test(pacote.version) && compararVersoes(alvo, pacote.version) < 0) problemas.push(`A versão ${alvo} é menor que a do package.json (${pacote.version}).`);
  if (tagExiste(pasta, alvo)) problemas.push(`A tag ${PREFIXO_TAG}${alvo} já existe neste repositório: essa versão já foi solta.`);

  const jaTem = secoes.some((s) => s.versao === alvo && !pendentes.includes(s));
  let changelog = textos['CHANGELOG.md'];
  let mudancaChangelog = null;
  if (pendentes.length > 1) {
    problemas.push(`O CHANGELOG.md tem ${pendentes.length} seções não lançadas (${pendentes.map((s) => `"${s.titulo}"`).join(', ')}): junte numa só.`);
  } else if (pendentes.length) {
    const s = pendentes[0];
    if (SEMVER.test(s.versao) && s.versao !== alvo) problemas.push(`O CHANGELOG.md está com "${s.titulo}", e a versão pedida é a ${alvo}: use ${s.versao} ou acerte o título.`);
    const novo = `## ${alvo} (${data})`;
    changelog = changelog.split('\n').map((l) => (l.replace(/\r$/, '') === s.titulo ? novo + (l.endsWith('\r') ? '\r' : '') : l)).join('\n');
    mudancaChangelog = `"${s.titulo}" → "${novo}"`;
  } else if (!jaTem) {
    problemas.push('O CHANGELOG.md não tem a seção "## Não lançada": escreva nela o que mudou antes de preparar a versão.');
  }

  const depois = {
    'package.json': trocarNoJson(textos['package.json'], [['version']], alvo),
    'package-lock.json': trocarNoJson(textos['package-lock.json'], [['version'], ['packages', '', 'version']], alvo),
    'CHANGELOG.md': changelog,
  };
  // A conferência da release, sobre o resultado; sem seção para a versão, o problema já foi dito acima.
  if (!problemas.length) {
    problemas.push(...conferir({
      versao: alvo, changelog: semBom(changelog),
      pacote: JSON.parse(semBom(depois['package.json'])), lock: JSON.parse(semBom(depois['package-lock.json'])),
    }));
  }
  const mudancas = {
    'package.json': `versão ${pacote.version} → ${alvo}`,
    'package-lock.json': `versão ${JSON.parse(semBom(textos['package-lock.json'])).version} → ${alvo}`,
    'CHANGELOG.md': mudancaChangelog,
  };
  const arquivos = ARQUIVOS.map((n) => {
    const mudou = depois[n] !== textos[n];
    return { arquivo: path.join(pasta, n), antes: textos[n], depois: depois[n], mudou, mudancas: mudou ? [mudancas[n]] : [] };
  });
  return { pasta, versao: alvo, tag: PREFIXO_TAG + alvo, anterior: pacote.version, data, arquivos, problemas, mudou: arquivos.some((a) => a.mudou), ok: !problemas.length };
}

// Grava os arquivos que mudaram, se o texto no disco ainda for o da prévia. Devolve a lista gravada.
function gravarRelease(plano) {
  if (!plano.ok) throw new Error('a release não passou na conferência; nada foi gravado');
  const mudaram = plano.arquivos.filter((a) => a.mudou);
  for (const a of plano.arquivos) if (lerTexto(a.arquivo) !== a.antes) throw new Error(`${a.arquivo} mudou desde a prévia; rode o preparar-release de novo. Nada foi gravado`);
  for (const a of mudaram) fs.writeFileSync(a.arquivo, a.depois, 'utf8');
  return mudaram.map((a) => a.arquivo);
}

const diffDoArquivo = (a, nome = a.arquivo) => diffTexto(a.antes, a.depois, { nome, contexto: 1, marca: 'preparado' });

// O texto que o CLI imprime (e a extensão mostra no painel Saída).
function relatorioRelease(plano, { relativo = (a) => a, diff = true, gravados = null } = {}) {
  const l = [`Release ${plano.versao} da extensão (tag ${plano.tag})`, ''];
  for (const a of plano.arquivos) {
    l.push(`${relativo(a.arquivo)}${a.mudou ? '' : ': nada a mudar'}`);
    a.mudancas.forEach((m) => l.push(`  ~ ${m}`));
  }
  if (plano.problemas.length) {
    l.push('', 'Não dá para preparar assim:');
    plano.problemas.forEach((p) => l.push(`  ✗ ${p}`));
  } else l.push('', 'Conferido:', '  ✓ passa na conferência da release (a mesma do conferir-release e do workflow)');
  if (diff && plano.ok) for (const a of plano.arquivos.filter((x) => x.mudou)) l.push('', diffDoArquivo(a, relativo(a.arquivo)));
  l.push('');
  if (!plano.ok) { l.push('Nada foi gravado.'); return l.join('\n'); }
  if (!plano.mudou) l.push('Os arquivos já estão prontos: nada a gravar.');
  else if (gravados) l.push(`Gravado: ${gravados.map(relativo).join(', ')}.`);
  else { l.push('Prévia: nada foi gravado. Para gravar, rode de novo com --confirmar.'); return l.join('\n'); }
  l.push('Falta, com você:', '  1. commit e push destes arquivos', '  2. em vscode/: npm run conferir-release',
    `  3. git tag ${plano.tag}`, `  4. git push origin ${plano.tag}   (é a tag que solta a Release)`);
  return l.join('\n');
}

module.exports = { prepararRelease, gravarRelease, relatorioRelease, proximasVersoes, ehPastaDaExtensao, diffDoArquivo, dataDeHoje };
