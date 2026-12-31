'use strict';
// Conferência da versão e do CHANGELOG antes da tag vscode-vX.Y.Z (conferir-release.js).
const test = require('node:test');
const assert = require('node:assert');
const { conferir, versaoDoAlvo, secoesDoChangelog } = require('../conferir-release');

const CHANGELOG = [
  '# Mudanças',
  '',
  '## 0.5.1 (24/12/2026)',
  '',
  'Correção.',
  '',
  '## 0.5.0 (23/12/2026)',
  '',
  'Biblioteca.',
  '',
].join('\n');
const lock = (v) => ({ version: v, packages: { '': { version: v } } });
const bom = (mudar = {}) => ({ versao: '0.5.1', pacote: { version: '0.5.1' }, lock: lock('0.5.1'), changelog: CHANGELOG, ...mudar });
const umProblema = (r, trecho) => {
  assert.strictEqual(r.length, 1, r.join('\n'));
  assert.match(r[0], trecho);
};

test('release: versão, lock e CHANGELOG coerentes passam', () => {
  assert.deepStrictEqual(conferir(bom()), []);
  assert.deepStrictEqual(conferir(bom({ changelog: CHANGELOG.replace(/\n/g, '\r\n') })), []);
  assert.deepStrictEqual(conferir(bom({ lock: undefined })), []);
});

test('release: a tag vira a versão', () => {
  assert.strictEqual(versaoDoAlvo('vscode-v0.5.1'), '0.5.1');
  assert.strictEqual(versaoDoAlvo('0.5.1'), '0.5.1');
});

test('release: o caso da 0.5.0, seção ainda "não lançada", é recusado', () => {
  const r = conferir(bom({ changelog: CHANGELOG.replace('0.5.1 (24/12/2026)', '0.5.1 (não lançada)') }));
  umProblema(r, /ainda diz que a versão não foi lançada/);
  umProblema(conferir(bom({ changelog: CHANGELOG.replace('0.5.1 (24/12/2026)', '0.5.1 (Não Lançada)') })), /não foi lançada/);
});

test('release: seção sem data ou com data inválida é recusada', () => {
  umProblema(conferir(bom({ changelog: CHANGELOG.replace('## 0.5.1 (24/12/2026)', '## 0.5.1') })), /sem data/);
  umProblema(conferir(bom({ changelog: CHANGELOG.replace('24/12/2026', '31/02/2026') })), /não é uma data/);
  umProblema(conferir(bom({ changelog: CHANGELOG.replace('24/12/2026', '2026-12-24') })), /não é uma data/);
});

test('release: tag diferente do package.json é recusada', () => {
  umProblema(conferir(bom({ pacote: { version: '0.5.0' } })), /pede a versão 0\.5\.1, mas vscode\/package\.json está em 0\.5\.0/);
});

test('release: package-lock.json em outra versão é recusado', () => {
  umProblema(conferir(bom({ lock: lock('0.5.0') })), /package-lock\.json está em 0\.5\.0/);
  umProblema(conferir(bom({ lock: { version: '0.5.1', packages: { '': { version: '0.5.0' } } } })), /package-lock/);
});

test('release: versão sem seção no CHANGELOG é recusada', () => {
  umProblema(conferir(bom({ versao: '0.6.0', pacote: { version: '0.6.0' }, lock: lock('0.6.0') })), /não tem a seção "## 0\.6\.0/);
});

test('release: seção fora de ordem ou versão que não sobe é recusada', () => {
  const invertido = ['# Mudanças', '', '## 0.5.0 (23/12/2026)', '', 'Biblioteca.', '', '## 0.5.1 (24/12/2026)', '', 'Correção.', ''].join('\n');
  const r = conferir(bom({ changelog: invertido }));
  assert.ok(r.some((p) => /não é a primeira/.test(p)), r.join('\n'));
  const repetida = CHANGELOG.replace('## 0.5.0 (23/12/2026)', '## 0.5.1 (23/12/2026)').replace('## 0.5.1 (24/12/2026)', '## 0.5.0 (24/12/2026)');
  const r2 = conferir(bom({ versao: '0.5.0', pacote: { version: '0.5.0' }, lock: lock('0.5.0'), changelog: repetida }));
  assert.ok(r2.some((p) => /não é maior que a 0\.5\.1/.test(p)), r2.join('\n'));
});

test('release: seção "## Não lançada" acima da versão é recusada', () => {
  const comNaoLancada = CHANGELOG.replace('# Mudanças\n', '# Mudanças\n\n## Não lançada\n\nComando novo.\n');
  umProblema(conferir(bom({ changelog: comNaoLancada })), /"## Não lançada" acima da seção 0\.5\.1/);
});

test('release: seção vazia é recusada', () => {
  umProblema(conferir(bom({ changelog: CHANGELOG.replace('Correção.', '') })), /está vazia/);
});

test('release: tag que não é X.Y.Z é recusada', () => {
  umProblema(conferir(bom({ versao: '0.5' })), /não é uma versão X\.Y\.Z/);
});

