'use strict';
// Testes do roteiro do bot DEV sem VS Code: a leitura do docs/teste-no-dev.md real (partes, passos,
// comandos, saídas esperadas e a tabela de 30 resultados), a classificação dos comandos (nenhuma
// gravação roda sozinha) e a tabela de resultados preenchida. Rode com "npm test" na pasta vscode/.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const n = require('../out/nucleo');

const md = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'teste-no-dev.md'), 'utf8');
const r = n.lerRoteiro(md);
const passo = (id) => r.passos.find((p) => p.id === id);
const comandos = (p) => p.trechos.filter((t) => t.tipo === 'comandos').flatMap((t) => t.comandos);

test('roteiro: lê o teste-no-dev.md real sem problemas de forma', () => {
  assert.deepStrictEqual(n.conferirRoteiro(r), []);
  assert.strictEqual(r.titulo, 'Roteiro: primeiro teste num bot [DEV]');
  assert.strictEqual(r.resultados.length, 30);
  assert.deepStrictEqual(r.resultados.map((x) => x.n), Array.from({ length: 30 }, (_, i) => i + 1));
  assert.deepStrictEqual(r.partes.map((p) => p.id), ['o-que-voce-vai-mexer', 'antes-de-comecar', '1', '2', '3', '4', '5', '6', '7', '8']);
  for (const id of ['1.1', '1.2', '1.3', '2.5', '3.5', '4.2', '5.A', '5.F', '6.2', '7', '8.1', '8.7']) assert.ok(passo(id), `falta o passo ${id}`);
  assert.ok(!r.partes.some((p) => /fica de fora|Resultados/.test(p.titulo)));
});

test('roteiro: cada passo responde às linhas da tabela que cita ou que a coluna "Onde" aponta', () => {
  assert.deepStrictEqual(passo('1.2').resultados, [1]);
  assert.deepStrictEqual(passo('1.3').resultados, [2, 3]);
  assert.deepStrictEqual(passo('2.3').resultados, [4, 26]);
  assert.deepStrictEqual(passo('2.5').resultados, [21, 22, 26]);
  assert.deepStrictEqual(passo('5.F').resultados, [27, 28, 29, 30]);
  assert.deepStrictEqual(passo('7').resultados, [15]);
  assert.deepStrictEqual(passo('antes-de-comecar').resultados, [18]);
  assert.strictEqual(passo('5.B').titulo, 'B. Tela antiga salva por cima');
  // "Anote no resultado 21 a linha settings:" não é a faixa 21 a 23.
  assert.deepStrictEqual(n.resultadosCitados('Anote no resultado 21 a linha `settings:`'), [21]);
  assert.deepStrictEqual(n.resultadosCitados('(resultados 27 a 30) e (resultados 5 e 6)'), [5, 6, 27, 28, 29, 30]);
});

test('roteiro: blocos powershell viram comandos, blocos text viram saída esperada', () => {
  const p = passo('1.3');
  assert.deepStrictEqual(p.trechos.map((t) => t.tipo), ['comandos', 'texto', 'esperado', 'texto', 'comandos', 'texto']);
  assert.deepStrictEqual(comandos(p).slice(0, 2).map((c) => c.linha), ['bf backup $bot --out teste-dev\\backup-antes', 'bf backup --verificar teste-dev\\backup-antes']);
  assert.match(p.trechos[2].texto, /fluxo_rascunho\.json {2}10 blocos/);
  // Blocos recuados dentro de listas (Antes de começar) também são lidos, sem o recuo.
  const antes = comandos(passo('antes-de-comecar'));
  assert.deepStrictEqual(antes.map((c) => c.linha), ['Push-Location $repo', 'git checkout dev', 'git pull', 'node --test', 'Pop-Location',
    '$repo = "$repo"', '$bot  = "nome-do-bot-dev"', 'function bf { node "$repo\\bin\\blipflow.js" @args; Write-Host "[código $LASTEXITCODE]" }', 'mkdir teste-dev']);
  assert.deepStrictEqual(antes.map((c) => c.tipo), ['leitura', 'leitura', 'leitura', 'leitura', 'leitura', 'preparo', 'preparo', 'preparo', 'preparo']);
});

test('roteiro: toda linha com --confirmar é gravação, e só elas; nada que grava roda sozinho', () => {
  const todos = r.passos.flatMap(comandos);
  const gravacoes = todos.filter((c) => c.tipo === 'gravacao');
  assert.ok(gravacoes.length >= 9, String(gravacoes.length));
  for (const c of todos) assert.strictEqual(c.tipo === 'gravacao', /--confirmar/.test(c.linha), c.linha);
  // Os únicos comandos que falam com o bot sem --confirmar são leituras e simulações do CLI.
  for (const c of todos.filter((x) => x.tipo === 'leitura' && /^bf /.test(x.linha))) {
    assert.match(c.linha, /^bf (doctor|backup|pull|apply|validar|diff|buscar|push|recursos (listar|pull|push)|subbot gerar)\b/, c.linha);
  }
  // O 6.2 só diz no texto para repetir com --confirmar: o painel oferece a gravação ao lado da simulação.
  const g62 = comandos(passo('6.2')).filter((c) => c.tipo === 'gravacao');
  assert.deepStrictEqual(g62.map((c) => c.extra), [true]);
  assert.match(g62[0].linha, /^bf push \$bot teste-dev\\backup-antes\\acoes-globais_rascunho\.json --parte acoes-globais .* --aceitar-rascunho --confirmar$/);
  // A Parte 7 só simula: nenhuma gravação.
  assert.ok(!comandos(passo('7')).some((c) => c.tipo === 'gravacao'));
  // Texto a trocar antes do Enter.
  assert.deepStrictEqual(todos.filter((c) => c.tipo === 'editar').map((c) => c.linha.slice(0, 30)), ['node "$repo\\examples\\teste-dev', '$vazio = "nome-do-bot-dev-vazi']);
});

test('roteiro: classificar e preâmbulo do terminal', () => {
  assert.strictEqual(n.classificar('bf push $bot a.json --base b.json').tipo, 'leitura');
  assert.strictEqual(n.classificar('bf push $bot a.json --base b.json --confirmar').tipo, 'gravacao');
  assert.strictEqual(n.classificar('bf push $bot a.json --confirmar-algo').tipo, 'leitura');
  assert.strictEqual(n.classificar('cd C:\\caminho\\do\\blipflow').linha, 'Push-Location $repo');
  assert.deepStrictEqual(n.preambulo("C:\\repo d'Ana", 'meu-bot'), [
    "$repo = 'C:\\repo d''Ana'", "$bot = 'meu-bot'",
    'function bf { node "$repo\\bin\\blipflow.js" @args; Write-Host "[código $LASTEXITCODE]" }',
    'if (-not (Test-Path teste-dev)) { New-Item -ItemType Directory teste-dev | Out-Null }',
  ]);
});

test('roteiro: tabela de resultados preenchida, com a Parte 8 e os passos que falharam', () => {
  const estado = n.estadoVazio();
  estado.resultados['1'] = { estado: 'ok', obs: 'HTTP 401\nUnauthorized' };
  estado.resultados['7'] = { estado: 'nao-feito' };
  estado.resultados['9'] = { estado: 'falhou', obs: 'veio text/plain | sem tipo' };
  estado.passos['8.2'] = { estado: 'ok' };
  estado.passos['8.5'] = { estado: 'falhou', obs: 'mostrou 2 blocos' };
  estado.passos['2.3'] = { estado: 'falhou', obs: 'erro 400' };
  const t = n.tabelaDeResultados(r, estado, { bot: 'loja-dev', data: '2026-12-22' });
  const linhas = t.split('\n');
  assert.strictEqual(linhas[0], '**Resultados do roteiro no bot DEV · bot loja-dev · 2026-12-22**');
  assert.ok(linhas.includes('| # | Ponto | Onde | O `blipflow` supõe | O que você viu |'));
  assert.ok(linhas.some((l) => l.startsWith('| 1 | Código HTTP de uma chave inválida | 1.2 |') && l.endsWith('| ok: HTTP 401<br>Unauthorized |')), t);
  assert.ok(linhas.some((l) => l.startsWith('| 7 |') && l.endsWith('| não feito |')));
  assert.ok(linhas.some((l) => l.startsWith('| 9 |') && l.endsWith('| falhou: veio text/plain \\| sem tipo |')));
  assert.ok(linhas.some((l) => l.startsWith('| 2 |') && l.endsWith('|  |')));
  assert.ok(linhas.includes('| Parte 8 | Primeiro push pela extensão do VS Code, conferido no Builder | 8 | o mesmo resultado do CLI | 8.2 ok; 8.5 falhou: mostrou 2 blocos |'));
  assert.ok(linhas.includes('- 2.3 Simular e enviar: erro 400'));
  assert.ok(linhas.includes('1 ok, 1 com falha, 1 não feito(s) e 27 sem resposta, de 30.'));
  assert.strictEqual(linhas.filter((l) => /^\| \d+ \|/.test(l)).length, 30);
});
