'use strict';
// Os esquemas JSON da extensão (esquemas/*.schema.json) aceitam todos os exemplos do blipflow e
// recusam os erros de digitação mais comuns. O VS Code usa os mesmos esquemas no editor de JSON.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const Ajv = require('ajv');

const RAIZ = path.join(__dirname, '..', '..');
const ajv = new Ajv({ allErrors: true, strict: false });
const compilados = new Map();
const esquema = (nome) => {
  if (!compilados.has(nome)) compilados.set(nome, ajv.compile(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'esquemas', `${nome}.schema.json`), 'utf8'))));
  return compilados.get(nome);
};
// Exemplos feitos para ter problemas de propósito (o esquema deve acusar).
const COM_PROBLEMAS = new Set([path.join('examples', 'menu-com-problemas.json')]);
const ler = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));

function arquivos(dir, fim) {
  const r = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.') && e.name !== 'vscode') r.push(...arquivos(f, fim)); } else if (fim(e.name)) r.push(f);
  }
  return r;
}

const CASOS = [
  ['subbot', (n) => n.endsWith('.subbot.json')],
  ['roteiro', (n) => n.endsWith('.roteiro.json')],
  ['menu', (n) => /^menu(-.*)?\.json$/.test(n)],
  ['demanda', (n) => n === 'demanda.json'],
  ['ops', (n) => n.endsWith('.ops.json')],
  ['biblioteca', (n) => n === 'biblioteca.json'],
];

for (const [nome, casa] of CASOS) {
  test(`esquema ${nome}: aceita os exemplos do repositório`, () => {
    const validar = esquema(nome);
    const lista = arquivos(RAIZ, casa);
    assert.ok(lista.length > 0, `nenhum exemplo de ${nome}`);
    for (const f of lista) {
      if (COM_PROBLEMAS.has(path.relative(RAIZ, f))) { assert.ok(!validar(ler(f)), `${f} deveria ter problemas`); continue; }
      const ok = validar(ler(f));
      assert.ok(ok, `${path.relative(RAIZ, f)}: ${ajv.errorsText(validar.errors)}`);
    }
  });
}

test('esquemas: recusam chave com erro de digitação e valor fora da lista', () => {
  const subbot = esquema('subbot');
  assert.ok(!subbot({ blocos: [{ titulo: 'A', mensagem: ['oi'] }] }), 'mensagem no lugar de mensagens');
  assert.ok(!subbot({ blocos: [{ titulo: 'A', redirecionar: true, proximo: 'B' }] }), 'redirecionar com proximo');
  assert.ok(!subbot({ blocos: [{ titulo: 'A', antes: [{ script: { codigo: 'x' } }] }] }), 'script sem saida');
  assert.ok(subbot({ blocos: [{ titulo: 'A', redirecionar: true }] }));
  assert.ok(subbot({ destinos: { ret: { tipo: 'servico', servico: 'retencao' } }, blocos: [{ titulo: 'A', redirecionar: 'ret' }] }));
  assert.ok(subbot({ blocos: [{ titulo: 'A', redirecionar: { tipo: 'atendimento', fila: 'Financeiro' } }] }));
  assert.ok(!subbot({ blocos: [{ titulo: 'A', redirecionar: { tipo: 'atendimento' } }] }), 'atendimento sem fila');
  assert.ok(!subbot({ destinos: { x: { tipo: 'servico', servico: 'a', fila: 'b' } }, blocos: [{ titulo: 'A' }] }), 'fila num destino servico');
  assert.ok(!subbot({ destinos: { roteador: { tipo: 'servico', servico: 'a' } }, blocos: [{ titulo: 'A' }] }), 'roteador é embutido');
  assert.ok(!subbot({ blocos: [{ titulo: 'A', redirecionar: 'ret', proximo: 'B' }] }), 'redirecionar com nome e proximo');
  const roteiro = esquema('roteiro');
  assert.ok(!roteiro({ cenarios: [{ nome: 'x', esperado: { passapor: ['A'] } }] }), 'passapor');
  assert.ok(!roteiro({ cenarios: [{ esperado: { fim: 'terminou' } }] }), 'fim inválido');
  assert.ok(roteiro({ cenarios: [{ esperado: { redirecionaPara: 'retencao', contato: { fila: 'F', x: null } } }] }));
  assert.ok(!roteiro({ cenarios: [{ esperado: { contato: { fila: 1 } } }] }), 'contato com número');
  assert.ok(roteiro({ contato: { name: 'A', extras: { plano: 'x' } }, config: { u: '1' }, segredos: { k: 'x' }, cenarios: [{ contato: { name: 'B' }, http: [{ titulo: 'A', falhar: true }] }] }));
  const respostas = esquema('respostas-http');
  assert.ok(respostas([{ titulo: 'A', metodo: 'GET', uri: '{{u}}/a', pendente: true, status: 200, corpo: { a: '' } }, { titulo: 'B', falhar: true }]));
  assert.ok(!respostas([{ titulo: 'A', pendentes: true }]), 'pendentes'); assert.ok(!respostas([{ status: 200 }]), 'sem título nem endereço');
  const servicos = esquema('servicos-roteador');
  assert.ok(servicos(['a', { nome: 'b', bot: 'loja' }])); assert.ok(servicos({ roteador: 'r', data: '2026-12-25', servicos: [{ servico: 'a' }] })); assert.ok(!servicos([{ bot: 'loja' }]), 'bot sem o nome do serviço');
  const valores = esquema('valores');
  assert.ok(valores({ variaveis: { a: { b: '' } }, contato: { name: 'A', extras: {} }, config: {}, segredos: {} })); assert.ok(!valores({ variavel: {} }), 'variavel');
  const menu = esquema('menu');
  assert.ok(!menu({ opcoes: [{ titulo: 'Um título que passa de vinte e quatro', valor: 'a' }] }), 'título longo');
  const demanda = esquema('demanda');
  assert.ok(!demanda({ scripts: [{ arquivo: 'a.js', casos: [{ esperdo: 1 }] }] }), 'esperdo');
  assert.ok(demanda({ _nota: 'comentário', scripts: [{ arquivo: 'a.js', _x: 1, casos: [] }] }));
  const ops = esquema('ops');
  assert.ok(!ops({ ops: [{ op: 'renomear', match: { title: 'A' } }] }), 'op desconhecida');
  assert.ok(!ops({ ops: [{ op: 'setScript', match: { title: 'A' }, action: 'x' }] }), 'setScript sem source');
  assert.ok(ops({ ops: [{ op: 'setScript', match: { id: 'b' }, actionId: 'a1', source: 'function run(){}' }] }));
});
