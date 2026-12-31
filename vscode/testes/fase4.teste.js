'use strict';
// Testes da fase 4 sem VS Code: o desenho do fluxo (posições, setas, destinos fora do fluxo, achados) e o
// editor do subbot (gravação no estilo dos exemplos, edições do formulário, pré-visualização e HTML).
// Rode com "npm test" na pasta vscode/.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const n = require('../out/nucleo');

const EX = path.join(__dirname, '..', '..', 'examples');
const textoLoja = fs.readFileSync(path.join(EX, 'fluxo-loja.json'), 'utf8');
const PASTA_SUBBOT = path.join(EX, 'subbot');
const textoSubbot = fs.readFileSync(path.join(PASTA_SUBBOT, 'loja.subbot.json'), 'utf8');
const textoDestinos = fs.readFileSync(path.join(PASTA_SUBBOT, 'destinos.subbot.json'), 'utf8');
const porTitulo = (m, t) => m.nos.find((x) => x.titulo === t);

test('desenho: blocos nas posições do Builder, com o início e o que cada um mostra', () => {
  const m = n.modeloDoDesenho(textoLoja);
  assert.strictEqual(m.nos.length, 10);
  const inicio = porTitulo(m, 'Início');
  assert.deepStrictEqual([inicio.x, inicio.y, inicio.inicial], [40, 40, true]);
  assert.strictEqual(m.inicio, inicio.id);
  const menu = porTitulo(m, '[INPUT] Menu principal');
  assert.deepStrictEqual([menu.x, menu.y, menu.esperaEntrada], [40, 260, true]);
  assert.ok(menu.linhas.some((l) => l.startsWith('💬 Olá! Eu sou o assistente')), menu.linhas.join(' | '));
  assert.ok(menu.linhas.includes('⌨ respostaMenu'));
  assert.ok(menu.linhas.some((l) => /^⚙ 1 ação\(ões\) · 1 script/.test(l)));
  assert.ok(menu.detalhe.some((l) => /ao sair: Normalizar opção \(ExecuteScript\)/.test(l)));
  assert.strictEqual(m.semPosicao, 0);
  assert.ok(m.minX < 40 && m.minY < 40 && m.largura > 1060 && m.altura > 560);
});

test('desenho: uma seta por saída, com a condição como rótulo e a padrão sem rótulo', () => {
  const m = n.modeloDoDesenho(textoLoja);
  const menu = porTitulo(m, '[INPUT] Menu principal');
  const saidas = m.arestas.filter((a) => a.de === menu.id);
  const titulos = saidas.map((a) => (a.para ? m.nos.find((x) => x.id === a.para).titulo : a.externo));
  assert.deepStrictEqual(titulos, ['Horários', '[INPUT] Número do pedido', 'Falar com atendente', 'Opção inválida']);
  assert.deepStrictEqual(saidas.map((a) => a.tipo), ['condicao', 'condicao', 'condicao', 'padrao']);
  assert.strictEqual(saidas[0].rotulo, 'opcaoMenu equals "horarios"');
  assert.strictEqual(saidas[3].rotulo, '');
  assert.ok(m.arestas.every((a) => !a.quebrada));
});

test('desenho: destino fora do fluxo, id que não existe e bloco sem posição', () => {
  const fluxo = JSON.parse(textoLoja);
  const ids = Object.keys(fluxo);
  const [a, b, c] = ids;
  fluxo[a].$defaultOutput = { stateId: 'fallback', $invalid: false };
  fluxo[b].$conditionOutputs[0].stateId = 'nao-existe-1234';
  fluxo[c].$conditionOutputs = [{ stateId: '{{destino}}', conditions: [{ source: 'context', variable: 'x', comparison: 'exists', values: [] }] }];
  delete fluxo[c].$position;
  const m = n.modeloDoDesenho(JSON.stringify(fluxo, null, 2));
  const de = (id) => m.arestas.filter((x) => x.de === id && !x.para);
  assert.deepStrictEqual(de(a).map((x) => [x.externo.split('|')[1], x.quebrada]), [['tratamento de exceções', false]]);
  assert.deepStrictEqual(de(b).map((x) => [x.externo.split('|')[1], x.quebrada]), [['? nao-existe-1234', true]]);
  assert.deepStrictEqual(de(c).map((x) => [x.externo.split('|')[1], x.quebrada]), [['{{destino}}', false]]);
  assert.strictEqual(m.semPosicao, 1);
  const semPos = m.nos.find((x) => x.id === c);
  assert.ok(semPos.semPosicao && semPos.y > Math.max(...m.nos.filter((x) => x.id !== c).map((x) => x.y)));
  assert.match(n.resumoDoDesenho(m), /1 para destino que não existe · 1 sem posição no fluxo/);
});

test('desenho: envelope do "Baixar fluxo", achados por bloco e o SVG', () => {
  const envelope = JSON.stringify({ flow: JSON.parse(textoLoja), globalActions: {} });
  const m = n.modeloDoDesenho(envelope);
  assert.strictEqual(m.nos.length, 10);
  const r = n.api.diagnosticos({ texto: fs.readFileSync(path.join(EX, 'fluxo-com-problemas.json'), 'utf8') });
  const achados = n.achadosPorBloco(r.achados);
  assert.ok(Object.values(achados).some((c) => c.erros > 0));
  const comProblemas = n.modeloDoDesenho(fs.readFileSync(path.join(EX, 'fluxo-com-problemas.json'), 'utf8'), { achados });
  const errado = comProblemas.nos.find((x) => x.erros > 0);
  const svg = n.svgDoDesenho(comProblemas);
  assert.match(svg, /^<svg [^>]*viewBox="[-\d.]+ [-\d.]+ [\d.]+ [\d.]+"/);
  assert.ok(svg.includes(`data-id="${errado.id}"`));
  assert.match(svg, /class="bloco[^"]*com-erro/);
  assert.strictEqual((svg.match(/<g class="seta /g) || []).length, comProblemas.arestas.length);
  // Títulos e textos vão escapados.
  const fluxo = JSON.parse(textoLoja);
  fluxo[Object.keys(fluxo)[0]].$title = '<b>"x" & y</b>';
  assert.ok(n.svgDoDesenho(n.modeloDoDesenho(JSON.stringify(fluxo))).includes('&lt;b&gt;&quot;x&quot; &amp; y&lt;/b&gt;'));
});

test('desenho com a cobertura dos roteiros: marca os blocos e as saídas que nenhum cenário percorre', async () => {
  const os = require('os');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-cobertura-'));
  const roteiro = path.join(d, 'um.roteiro.json');
  fs.writeFileSync(roteiro, JSON.stringify({ recursos: path.join(EX, 'recursos'), cenarios: [{ nome: 'horários', respostas: ['oi', '1'] }, { nome: 'falha', respostas: ['oi', '1'], esperado: { fim: 'redirect' } }] }));
  const medicao = await n.api.cobertura({ texto: textoLoja }, [roteiro, path.join(d, 'nao-existe.roteiro.json')]);
  const m = n.modeloDoDesenho(textoLoja, { cobertura: medicao.cobertura });
  assert.strictEqual(porTitulo(m, 'Horários').cobertura, 'coberto');
  assert.strictEqual(porTitulo(m, 'Falar com atendente').cobertura, 'sem-teste');
  assert.strictEqual(porTitulo(m, 'Promoção de inverno (desativado)').cobertura, 'fora');
  const menu = porTitulo(m, '[INPUT] Menu principal');
  assert.deepStrictEqual(m.arestas.filter((a) => a.de === menu.id).map((a) => a.cobertura), ['coberto', 'sem-teste', 'sem-teste', 'sem-teste']);
  assert.ok(menu.detalhe.includes('cobertura: 2 cenário(s) passam aqui, 3 saída(s) sem teste'), menu.detalhe.join(' | '));
  const svg = n.svgDoDesenho(m);
  const semTeste = medicao.cobertura.totais.blocos - medicao.cobertura.totais.blocosCobertos;
  assert.strictEqual((svg.match(/>sem teste<\/text>/g) || []).length, semTeste);
  assert.strictEqual((svg.match(/<g class="seta [^"]*sem-teste"/g) || []).length, medicao.cobertura.totais.saidas - medicao.cobertura.totais.saidasCobertas);
  assert.match(svg, /marker-end="url\(#seta-sem-teste\)"/);
  assert.match(n.resumoDaMedicao(medicao), /^Cobertura: 4 de 9 bloco\(s\) \(44%\) · .* · 2 cenário\(s\) de 2 roteiro\(s\) · 1 com falha · 1 roteiro\(s\) não rodaram$/);
  // Sem medir, nada muda no desenho.
  const limpo = n.svgDoDesenho(n.modeloDoDesenho(textoLoja));
  assert.ok(!/sem-teste|fora-da-conta/.test(limpo));
});

test('roteirosDoFluxo: os que apontam para o fluxo e o vizinho de mesmo nome', () => {
  const os = require('os');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-roteiros-'));
  fs.mkdirSync(path.join(d, 'conversas'));
  const grava = (nome, obj) => { const p = path.join(d, nome); fs.writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj)); return p; };
  const aponta = grava('conversas/a.roteiro.json', { fluxo: '../loja.fluxo.json', cenarios: [] });
  const vizinho = grava('loja.roteiro.json', { cenarios: [] });
  const outros = [grava('outra.roteiro.json', { cenarios: [] }), grava('b.roteiro.json', { fluxo: 'outro.json' }), grava('c.roteiro.json', '{ quebrado'), path.join(d, 'nao-existe.roteiro.json')];
  assert.deepStrictEqual(n.roteirosDoFluxo([vizinho, aponta, ...outros, vizinho], path.join(d, 'loja.fluxo.json')), [aponta, vizinho].sort());
  assert.deepStrictEqual(n.roteirosDoFluxo([vizinho], path.join(d, 'loja.json')), [vizinho]);
  assert.deepStrictEqual(n.roteirosDoFluxo([vizinho], path.join(d, 'conversas', 'loja.json')), []);
});

test('subbot: formatarSpec grava os exemplos byte a byte e respeita o CRLF', () => {
  for (const t of [textoSubbot, textoDestinos]) assert.strictEqual(n.formatarSpec(JSON.parse(t), t), t);
  // No Windows o checkout pode trazer o exemplo em CRLF; o teste vale para os dois.
  const crlf = textoSubbot.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
  assert.strictEqual(n.formatarSpec(JSON.parse(crlf), crlf), crlf);
  assert.deepStrictEqual(n.lerSpecDoTexto('\uFEFF{"blocos": []}').spec, { blocos: [] });
  assert.match(n.lerSpecDoTexto('{ quebrado').erro, /não é um JSON válido/);
  assert.match(n.lerSpecDoTexto('[1]').erro, /precisa ser um objeto/);
});

test('subbot: renomear um bloco muda as ligações para ele', () => {
  const spec = JSON.parse(textoSubbot);
  const r = n.aplicarEdicao(spec, { op: 'renomear', indice: 1, titulo: '[INPUT] Menu' });
  const b = r.spec.blocos;
  assert.strictEqual(b[1].titulo, '[INPUT] Menu');
  assert.strictEqual(b.find((x) => x.titulo === 'Boas-vindas').proximo, '[INPUT] Menu');
  assert.strictEqual(b.find((x) => x.titulo === 'Horários').proximo, '[INPUT] Menu');
  assert.match(r.nota, /ligação\(ões\) para "\[INPUT\] Menu principal"/);
  assert.strictEqual(spec.blocos[1].titulo, '[INPUT] Menu principal', 'a original não muda');
  assert.throws(() => n.aplicarEdicao(spec, { op: 'renomear', indice: 1, titulo: 'Horários' }), /já existe um bloco "Horários"/);
  assert.throws(() => n.aplicarEdicao(spec, { op: 'renomear', indice: 1, titulo: '  ' }), /não pode ficar vazio/);
  // Renomear o inicial muda "inicio"; as opções do menu também seguem.
  const r2 = n.aplicarEdicao(spec, { op: 'renomear', indice: 0, titulo: 'Entrada' });
  assert.strictEqual(r2.spec.inicio, 'Entrada');
  const r3 = n.aplicarEdicao(spec, { op: 'renomear', indice: 2, titulo: 'Horário' });
  assert.strictEqual(r3.spec.blocos[1].opcoes.horarios, 'Horário');
  // O fluxo gerado continua sem erros.
  assert.ok(n.previaDoSubbot(n.formatarSpec(r3.spec), PASTA_SUBBOT).ok);
});

test('subbot: definir, json, linhas, adicionar, remover, mover e blocos novos', () => {
  let spec = JSON.parse(textoSubbot);
  const ed = (e) => { const r = n.aplicarEdicao(spec, e); spec = r.spec; return r; };
  ed({ op: 'definir', caminho: ['blocos', 2, 'entrada'], valor: 'resposta' });
  assert.strictEqual(spec.blocos[2].entrada, 'resposta');
  ed({ op: 'definir', caminho: ['blocos', 2, 'entrada'], valor: '' });
  assert.ok(!('entrada' in spec.blocos[2]));
  ed({ op: 'json', caminho: ['blocos', 2, 'definir'], texto: '{ "fila": "x" }' });
  assert.deepStrictEqual(spec.blocos[2].definir, { fila: 'x' });
  assert.throws(() => n.aplicarEdicao(spec, { op: 'json', caminho: ['blocos', 2, 'definir'], texto: '{ fila' }), /"definir" não é um JSON válido/);
  ed({ op: 'json', caminho: ['blocos', 2, 'definir'], texto: '' });
  assert.ok(!('definir' in spec.blocos[2]));
  // Valores de uma saída, um por linha; "valores" toma o lugar de "valor".
  spec.blocos[3].saidas[0].quando = { variavel: 'numeroPedido', valor: 'a' };
  ed({ op: 'linhas', caminho: ['blocos', 3, 'saidas', 0, 'quando', 'valores'], texto: '^x$\n\n ^y$ \n' });
  assert.deepStrictEqual(spec.blocos[3].saidas[0].quando, { variavel: 'numeroPedido', valores: ['^x$', '^y$'] });
  ed({ op: 'origem', caminho: ['blocos', 3, 'saidas', 0, 'quando'], origem: 'entrada' });
  assert.deepStrictEqual(spec.blocos[3].saidas[0].quando, { valores: ['^x$', '^y$'], origem: 'entrada' });
  // Remover a última saída tira a chave "saidas".
  ed({ op: 'remover', caminho: ['blocos', 3, 'saidas', 0] });
  assert.ok(!('saidas' in spec.blocos[3]));
  ed({ op: 'adicionar', caminho: ['blocos', 3, 'saidas'], valor: { quando: { variavel: 'v', valores: ['1'] }, para: 'Horários' } });
  assert.strictEqual(spec.blocos[3].saidas.length, 1);
  ed({ op: 'adicionar', caminho: ['blocos', 2, 'mensagens'], valor: 'Segunda' });
  assert.deepStrictEqual(spec.blocos[2].mensagens.slice(-1), ['Segunda']);
  const r = ed({ op: 'moverBloco', indice: 2, delta: 1 });
  assert.strictEqual(r.abrir, 3);
  assert.strictEqual(spec.blocos[3].titulo, 'Horários');
  ed({ op: 'moverBloco', indice: 0, delta: -1 });
  assert.strictEqual(spec.blocos[0].titulo, 'Início');
  const novo = ed({ op: 'novoBloco' });
  assert.deepStrictEqual(spec.blocos[novo.abrir], { titulo: 'Novo bloco 1', mensagens: [''] });
  ed({ op: 'novoBloco' });
  assert.strictEqual(spec.blocos.at(-1).titulo, 'Novo bloco 2');
  const rem = ed({ op: 'removerBloco', indice: spec.blocos.findIndex((b) => b.titulo === 'Horários') });
  assert.match(rem.nota, /ainda há ligações para "Horários"/);
  assert.ok(!n.previaDoSubbot(n.formatarSpec(spec), PASTA_SUBBOT).ok);
});

test('subbot: opções do menu e redirecionar', () => {
  let spec = JSON.parse(textoSubbot);
  assert.deepStrictEqual(n.valoresDoMenu(spec.blocos[1].menu, PASTA_SUBBOT), ['horarios', 'pedido', 'atendente']);
  assert.deepStrictEqual(n.valoresDoMenu({ arquivo: '../menu-loja.json', formato: 'lista' }, PASTA_SUBBOT), ['horarios', 'pedido', 'atendente']);
  assert.deepStrictEqual(n.valoresDoMenu('nao-existe.json', PASTA_SUBBOT), []);
  spec = n.aplicarEdicao(spec, { op: 'opcao', indice: 1, valor: 'horarios', para: '' }).spec;
  assert.deepStrictEqual(Object.keys(spec.blocos[1].opcoes), ['pedido', 'atendente']);
  spec = n.aplicarEdicao(spec, { op: 'opcao', indice: 1, valor: 'horarios', para: 'Horários' }).spec;
  assert.strictEqual(spec.blocos[1].opcoes.horarios, 'Horários');
  // Redirecionar tira o "proximo" (não combinam) e avisa.
  const r = n.aplicarEdicao(spec, { op: 'redirecionar', indice: 2, valor: 'roteador' });
  assert.strictEqual(r.spec.blocos[2].redirecionar, true);
  assert.ok(!('proximo' in r.spec.blocos[2]));
  assert.match(r.nota, /"proximo" saiu de "Horários"/);
  const r2 = n.aplicarEdicao(r.spec, { op: 'redirecionar', indice: 2, valor: '' });
  assert.ok(!('redirecionar' in r2.spec.blocos[2]));
  const d = JSON.parse(textoDestinos);
  const r3 = n.aplicarEdicao(d, { op: 'redirecionar', indice: 2, valor: 'financeiro' });
  assert.strictEqual(r3.spec.blocos[2].redirecionar, 'financeiro');
});

test('subbot: pré-visualização do fluxo gerado, com os erros quando não gera', () => {
  const p = n.previaDoSubbot(textoSubbot, PASTA_SUBBOT);
  assert.ok(p.ok, p.erros.join('\n'));
  const spec = JSON.parse(textoSubbot);
  assert.strictEqual(p.blocos, spec.blocos.length + 1); // + o bloco "Exceções"
  assert.strictEqual(p.inicio, 'Início');
  assert.ok(p.svg.includes('data-titulo="[INPUT] Menu principal"'));
  assert.ok(p.desenho.nos.every((x) => !x.semPosicao), 'o gerador põe $position em todos');
  assert.match(p.resumo, /\d+ bloco\(s\) · \d+ saída\(s\)/);
  // Mesmo resultado que o "subbot gerar" pelo arquivo.
  assert.deepStrictEqual(Object.keys(n.api.subbot(path.join(PASTA_SUBBOT, 'loja.subbot.json')).fluxo).sort(), p.desenho.nos.map((x) => x.id).sort());
  spec.blocos[0].proximo = 'Não existe';
  const q = n.previaDoSubbot(JSON.stringify(spec), PASTA_SUBBOT);
  assert.ok(!q.ok && !q.svg);
  assert.ok(q.erros.some((e) => /não existe \("Não existe"\)/.test(e)), q.erros.join('\n'));
  assert.deepStrictEqual(n.previaDoSubbot('{ x', PASTA_SUBBOT).erros.length, 1);
});

test('subbot: HTML do formulário com os campos, destinos e caminhos de edição', () => {
  const spec = JSON.parse(textoSubbot);
  const html = n.htmlDoFormulario(spec, PASTA_SUBBOT, [1]);
  assert.strictEqual((html.match(/<details class="bloco-form"/g) || []).length, spec.blocos.length);
  assert.match(html, /<details class="bloco-form" data-indice="1" data-titulo="\[INPUT\] Menu principal" open>/);
  assert.ok(html.includes('data-renomear="0"'));
  assert.ok(html.includes(`data-campo="${n.esc(JSON.stringify(['blocos', 1, 'entrada']))}"`));
  // Opções do menu: uma linha por valor do menu.json, com o destino escolhido.
  for (const v of ['horarios', 'pedido', 'atendente']) assert.ok(html.includes(n.esc(JSON.stringify({ indice: 1, valor: v }))), v);
  assert.match(html, /<option value="Horários" selected>Horários<\/option>/);
  // Saída condicional simples vira campos; "matches" vem marcado.
  assert.match(html, /<option value="matches" selected>matches<\/option>/);
  // O bloco inicial e os selos.
  assert.match(html, /<b>Início<\/b> <span class="selo-form inicio">início<\/span>/);
  // Escapa o que vem da especificação.
  spec.blocos[0].mensagens = ['<script>alert(1)</script>'];
  assert.ok(!n.htmlDoFormulario(spec, PASTA_SUBBOT).includes('<script>'));
  // Destinos com nome viram opções de "sai do subbot".
  const d = n.htmlDoFormulario(JSON.parse(textoDestinos), PASTA_SUBBOT);
  assert.match(d, /<option value="financeiro" selected>destino "financeiro"<\/option>/);
  assert.match(d, /<option value="roteador" selected>volta ao roteador<\/option>/);
});

test('biblioteca: de que função é um .js, achados no código e no biblioteca.json, jsconfig', () => {
  const pasta = path.join(EX, 'biblioteca');
  const f = n.funcaoDoArquivo(path.join(pasta, 'formatarCpf.js'));
  assert.deepStrictEqual([f.funcao.chave, f.funcao.funcao, f.funcao.entradas, f.v2], ['formatarCpf', 'run', ['cpf'], false]);
  assert.strictEqual(n.funcaoDoArquivo(path.join(EX, 'scripts', 'nao-existe.js')), null);
  assert.strictEqual(n.funcaoDoArquivo(path.join(pasta, 'avulso.js')), null);
  // No código: .match() e o número de parâmetros; sem "funcao", não exige a função de entrada.
  const d = n.diagnosticosDaFuncao('function run(cpf, x) {\r\n  return cpf.match(/1/);\r\n}', f.funcao, false);
  assert.deepStrictEqual(d.map((x) => [x.regra, x.faixa.linha]), [['match', 1], ['entradas', 0]]);
  assert.deepStrictEqual(n.diagnosticosDaFuncao('return 1;', { funcao: null, entradas: [] }, false), []);
  // No biblioteca.json (texto do editor): a chave fora da regra fica no trecho dela.
  const texto = JSON.stringify({ funcoes: [{ chave: 'formatarCpf', entradas: ['cpf'] }, { chave: 'primeiro nome' }] }, null, 2);
  const m = n.diagnosticosDoManifesto(texto, path.join(pasta, 'biblioteca.json'));
  const chave = m.find((x) => /a chave só pode ter letras/.test(x.msg));
  assert.ok(chave, m.map((x) => x.msg).join('\n'));
  assert.strictEqual(texto.split('\n')[chave.faixa.linha].trim().startsWith('"chave": "primeiro nome"'), true);
  assert.ok(m.some((x) => /primeiroNome\.js está na pasta/.test(x.msg) && x.faixa.linha === 0));
  const es5 = n.jsconfigDaBiblioteca(false);
  assert.deepStrictEqual([es5.compilerOptions.target, es5.compilerOptions.lib], ['es2015', ['es5']]);
  // O de até a 0.7.0 é reconhecido para ser trocado; o de agora e um que a pessoa mudou, não.
  const antes = '{\n  "compilerOptions": {\n    "target": "es5",\n    "lib": [\n      "es5"\n    ],\n    "checkJs": false,\n    "allowJs": true,\n    "noEmit": true,\n    "types": []\n  },\n  "include": [\n    "*.js"\n  ]\n}\n';
  assert.ok(n.jsconfigDeAntes(antes) && n.jsconfigDeAntes(antes.replace(/\n/g, '\r\n')));
  assert.ok(!n.jsconfigDeAntes(n.textoDoJsconfig(es5)) && !n.jsconfigDeAntes(antes.replace('"checkJs": false', '"checkJs": true')));
  assert.deepStrictEqual(n.jsconfigDaBiblioteca(true).include, ['*.js', 'tipos/blip-script-v2.d.ts']);
  assert.match(n.textoDaBiblioteca(pasta).texto, /✓ formatarCpf\(cpf\)/);
});
