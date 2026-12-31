'use strict';
// Confere se a extensão está pronta para a tag vscode-vX.Y.Z, antes de publicar a Release.
// Uso (em vscode/): npm run conferir-release            (confere a versão do package.json)
//                   node conferir-release.js vscode-v0.5.1  (confere uma tag ou versão)
// O workflow "release da extensão" roda o mesmo arquivo com a tag empurrada e não publica se ele falhar.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const R = require('../src/conferir-release');
const { conferir, secoesDoChangelog, versaoDoAlvo, compararVersoes, dataValida, tagExiste, SEMVER, PREFIXO_TAG } = R;

/** Fora do CI: arquivos da versão com mudança não gravada e tag que já existe. A tag leva o commit, não a pasta. */
function conferirGit(pasta, versao) {
  const git = (...args) => spawnSync('git', args, { cwd: pasta, encoding: 'utf8' });
  if (git('rev-parse', '--git-dir').status !== 0) return [];
  const problemas = [];
  const arquivos = ['package.json', 'package-lock.json', 'CHANGELOG.md'];
  const status = git('status', '--porcelain', '--', ...arquivos);
  if (status.status === 0 && status.stdout.trim()) {
    const lista = status.stdout.split('\n').filter((l) => l.trim()).map((l) => l.slice(3)).join(', ');
    problemas.push(`Há mudanças não gravadas em ${lista}. Faça o commit e o push antes da tag: ela leva o commit, não o que está na pasta.`);
  }
  if (tagExiste(pasta, versao)) {
    problemas.push(`A tag ${PREFIXO_TAG}${versao} já existe neste repositório. Para soltar outra versão, suba a versão no package.json e no CHANGELOG.`);
  }
  return problemas;
}

function main(argv, env) {
  const pasta = __dirname;
  const ler = (nome) => fs.readFileSync(path.join(pasta, nome), 'utf8');
  const pacote = JSON.parse(ler('package.json'));
  let lock;
  try { lock = JSON.parse(ler('package-lock.json')); } catch { lock = undefined; }
  const versao = argv[0] ? versaoDoAlvo(argv[0]) : pacote.version;
  const noCi = env.GITHUB_ACTIONS === 'true';
  const problemas = conferir({ versao, pacote, lock, changelog: ler('CHANGELOG.md') });
  if (!noCi) problemas.push(...conferirGit(pasta, versao));
  if (problemas.length) {
    for (const p of problemas) console.error(noCi ? `::error::${p}` : `✗ ${p}`);
    console.error(`\nA tag ${PREFIXO_TAG}${versao} não deve ser criada assim: corrija ${problemas.length === 1 ? 'o problema' : `os ${problemas.length} problemas`} acima.`);
    return 1;
  }
  console.log(`✓ Versão ${versao} coerente no package.json, no package-lock.json e no CHANGELOG.md.`);
  if (!noCi) console.log(`Pode criar a tag ${PREFIXO_TAG}${versao}.`);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `versao=${versao}\n`);
  return 0;
}

module.exports = R;

if (require.main === module) process.exit(main(process.argv.slice(2), process.env));
