'use strict';
// Conferência do .vsix antes das lojas (conferir-loja.js) e o texto da página da loja (README-loja.md).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { conferirPacote, linksDoMarkdown } = require('../conferir-loja');

const VSCODE = path.join(__dirname, '..');
const LEIAME = fs.readFileSync(path.join(VSCODE, 'README-loja.md'), 'utf8');
const ICONE = fs.readFileSync(path.join(VSCODE, 'media', 'blipflow.png'));

// Um .vsix extraído que passa; mudar troca ou tira (null) arquivos.
function pacote(t, mudar = {}) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'blipflow-loja-'));
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const arquivos = {
    'extension/package.json': JSON.stringify({ name: 'blipflow', license: 'SEE LICENSE IN LICENSE.txt', icon: 'media/blipflow.png' }),
    'extension/LICENSE.txt': 'Licença',
    'extension/readme.md': LEIAME,
    'extension/changelog.md': '# Mudanças\n\n## 0.7.0 (24/12/2026)\n\nTexto.\n',
    'extension/media/blipflow.png': ICONE,
    'extension/dist/extension.js': 'module.exports = {};',
    ...mudar,
  };
  for (const [nome, dados] of Object.entries(arquivos)) {
    if (dados === null) continue;
    fs.mkdirSync(path.dirname(path.join(pasta, nome)), { recursive: true });
    fs.writeFileSync(path.join(pasta, nome), dados);
  }
  return pasta;
}
const umProblema = (r, trecho) => {
  assert.strictEqual(r.length, 1, r.join('\n'));
  assert.match(r[0], trecho);
};

test('loja: pacote com licença, ícone e o README da loja passa', (t) => {
  assert.deepStrictEqual(conferirPacote(pacote(t)), []);
});

test('loja: sem licença escolhida, recusa', (t) => {
  const json = (license) => JSON.stringify({ name: 'blipflow', license, icon: 'media/blipflow.png' });
  umProblema(conferirPacote(pacote(t, { 'extension/package.json': json('UNLICENSED') })), /Falta escolher a licença/);
  umProblema(conferirPacote(pacote(t, { 'extension/package.json': json(undefined) })), /Falta escolher a licença/);
  umProblema(conferirPacote(pacote(t, { 'extension/LICENSE.txt': null })), /não tem o arquivo da licença/);
});

test('loja: link relativo ou para o repositório privado, recusa', (t) => {
  umProblema(conferirPacote(pacote(t, { 'extension/readme.md': 'Veja [docs](../docs/a.md).' })), /não abre na loja/);
  umProblema(conferirPacote(pacote(t, { 'extension/readme.md': '[x](https://github.com/gersonfreire/blipflow/blob/HEAD/README.md)' })), /repositório privado/);
  umProblema(conferirPacote(pacote(t, { 'extension/changelog.md': null })), /não tem changelog\.md/);
});

test('loja: nome de cliente em qualquer texto do pacote, recusa', (t) => {
  umProblema(conferirPacote(pacote(t, { 'extension/dist/extension.js': 'const a = "CLIÉNTEX";' })), /extension\.js cita "clientex"/);
});

test('loja: sourcemap e ícone pequeno ou de outro formato, recusa', (t) => {
  umProblema(conferirPacote(pacote(t, { 'extension/dist/extension.js.map': '{}' })), /sourcemap/);
  const pequeno = Buffer.from(ICONE);
  pequeno.writeUInt32BE(64, 16);
  umProblema(conferirPacote(pacote(t, { 'extension/media/blipflow.png': pequeno })), /64x128/);
  umProblema(conferirPacote(pacote(t, { 'extension/media/blipflow.png': 'GIF' })), /não é um PNG/);
});

test('loja: uma pasta que não é um .vsix extraído', () => {
  umProblema(conferirPacote(__dirname), /não é um \.vsix extraído/);
});

test('loja: links do Markdown, fora os de código', () => {
  assert.deepStrictEqual(linksDoMarkdown('[a](https://x.y/z "t") ![b](c.png) `[n](o)`\n```\n[n](o)\n```\n<img src="d.png">'), ['https://x.y/z', 'c.png', 'd.png']);
});

test('loja: o README da loja só cita configurações que existem', () => {
  const pacoteJson = JSON.parse(fs.readFileSync(path.join(VSCODE, 'package.json'), 'utf8'));
  const existentes = Object.keys([].concat(pacoteJson.contributes.configuration).reduce((o, c) => ({ ...o, ...c.properties }), {}));
  for (const [, chave] of LEIAME.matchAll(/`(blipflow\.[\w.]+)`/g)) assert.ok(existentes.includes(chave), chave);
});
