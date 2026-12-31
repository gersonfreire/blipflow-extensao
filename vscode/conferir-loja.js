'use strict';
// Confere se o .vsix pode ir para uma loja pública (Open VSX e Marketplace do VS Code).
// Uso: unzip -q blipflow.vsix -d pacote && node vscode/conferir-loja.js pacote
// O workflow "release da extensão" roda este arquivo antes das lojas. Se ele falhar, a Release do GitHub
// sai do mesmo jeito; só as lojas ficam de fora.
const fs = require('fs');
const path = require('path');

// Nomes de clientes e empresas que não podem aparecer no pacote público. Sem acento e em minúsculas.
const NOMES_RESERVADOS = ['clientex'];
const TEXTO = /\.(js|json|md|txt|css|svg|ts|xml|vsixmanifest)$/i;
const ICONE_MINIMO = 128;

const semAcento = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function arquivosDe(pasta, base = pasta) {
  return fs.readdirSync(pasta, { withFileTypes: true }).flatMap((e) => {
    const alvo = path.join(pasta, e.name);
    return e.isDirectory() ? arquivosDe(alvo, base) : [path.relative(base, alvo).split(path.sep).join('/')];
  });
}

/** Largura e altura de um PNG, ou null se o arquivo não for um. */
function tamanhoPng(dados) {
  if (dados.length < 24 || dados.toString('latin1', 1, 4) !== 'PNG') return null;
  return { largura: dados.readUInt32BE(16), altura: dados.readUInt32BE(20) };
}

/** Os destinos dos links e imagens do Markdown, fora os blocos de código. */
function linksDoMarkdown(texto) {
  const semCodigo = texto.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  return [...semCodigo.matchAll(/\]\(\s*<?([^)\s>]+)/g), ...semCodigo.matchAll(/\b(?:href|src)=["']([^"']+)/g)].map((m) => m[1]);
}

/**
 * Confere a pasta do .vsix extraído (a que tem extension/). Devolve a lista de problemas.
 * @param {string} pasta
 */
function conferirPacote(pasta) {
  const problemas = [];
  const ext = path.join(pasta, 'extension');
  if (!fs.existsSync(path.join(ext, 'package.json'))) return [`${pasta} não é um .vsix extraído: falta extension/package.json.`];
  const pacote = JSON.parse(fs.readFileSync(path.join(ext, 'package.json'), 'utf8'));
  const arquivos = arquivosDe(pasta);
  const licenca = String(pacote.license || '').trim();

  if (!licenca || /^unlicensed$/i.test(licenca)) {
    problemas.push('Falta escolher a licença: o package.json está com "UNLICENSED", e o Open VSX só aceita extensão com licença. Veja docs/publicar-nas-lojas.md.');
  }
  if (!arquivos.some((a) => /^extension\/licen[sc]e(\.md|\.txt)?$/i.test(a))) {
    problemas.push('O pacote não tem o arquivo da licença (vscode/LICENSE.txt).');
  }

  const icone = pacote.icon ? path.join(ext, pacote.icon) : null;
  const tamanho = icone && fs.existsSync(icone) ? tamanhoPng(fs.readFileSync(icone)) : null;
  if (!tamanho) problemas.push('O ícone do package.json não é um PNG que esteja no pacote.');
  else if (tamanho.largura < ICONE_MINIMO || tamanho.altura < ICONE_MINIMO) {
    problemas.push(`O ícone tem ${tamanho.largura}x${tamanho.altura}; o mínimo é ${ICONE_MINIMO}x${ICONE_MINIMO}.`);
  }

  for (const nome of ['readme.md', 'changelog.md']) {
    const achado = arquivos.find((a) => a.toLowerCase() === `extension/${nome}`);
    if (!achado) { problemas.push(`O pacote não tem ${nome}, que é o texto da página na loja.`); continue; }
    for (const link of linksDoMarkdown(fs.readFileSync(path.join(pasta, achado), 'utf8'))) {
      if (link.startsWith('#')) continue;
      if (!/^https:\/\//i.test(link)) problemas.push(`${nome}: o link "${link}" não abre na loja; use um endereço https ou tire o link.`);
      else if (/^https:\/\/(www\.)?github\.com\/gersonfreire\/blipflow(?![\w-])/i.test(link)) problemas.push(`${nome}: o link "${link}" aponta para o repositório privado.`);
    }
  }

  if (arquivos.some((a) => /\.map$/i.test(a))) problemas.push('O pacote tem sourcemap (.map), que mostra o código-fonte.');
  for (const a of arquivos.filter((x) => TEXTO.test(x))) {
    const texto = semAcento(fs.readFileSync(path.join(pasta, a), 'utf8'));
    for (const nome of NOMES_RESERVADOS) if (texto.includes(nome)) problemas.push(`${a} cita "${nome}", que não pode ir para uma página pública.`);
  }
  return problemas;
}

function main(argv, env) {
  if (!argv[0]) { console.error('Uso: node conferir-loja.js <pasta do .vsix extraído>'); return 2; }
  const problemas = conferirPacote(argv[0]);
  for (const p of problemas) console.error(env.GITHUB_ACTIONS === 'true' ? `::error::${p}` : `✗ ${p}`);
  if (problemas.length) return 1;
  console.log('✓ O pacote pode ir para as lojas.');
  return 0;
}

module.exports = { conferirPacote, linksDoMarkdown, tamanhoPng, NOMES_RESERVADOS };

if (require.main === module) process.exit(main(process.argv.slice(2), process.env));
