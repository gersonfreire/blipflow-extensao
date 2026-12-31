'use strict';
// Testes da lógica da extensão que não depende do VS Code (src/nucleo), com os fluxos sintéticos de
// examples/. Rode com "npm test" na pasta vscode/ (gera out/nucleo.js antes).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const n = require('../out/nucleo');

const EXEMPLOS = path.join(__dirname, '..', '..', 'examples');
const LOJA = path.join(EXEMPLOS, 'fluxo-loja.json');
const ler = (f) => fs.readFileSync(f, 'utf8');
const textoLoja = ler(LOJA);

test('modeloDoFluxo: blocos, ações, scripts, saídas e Recursos da Loja Exemplo', () => {
  const m = n.modeloDoFluxo(textoLoja);
  assert.strictEqual(m.envelope, false);
  assert.strictEqual(m.blocos.length, 10);
  const inicio = m.blocos.find((b) => b.titulo === 'Início');
  assert.strictEqual(inicio.inicial, true);
  assert.deepStrictEqual(inicio.saidas.map((s) => [s.tipo, s.destinoTitulo]), [['padrao', '[INPUT] Menu principal']]);
  const menu = m.blocos.find((b) => b.titulo === '[INPUT] Menu principal');
  assert.strictEqual(menu.esperaEntrada, true);
  assert.deepStrictEqual(menu.saidas.map((s) => `${s.texto} → ${s.destinoTitulo}`), [
    'opcaoMenu equals "horarios" → Horários', 'opcaoMenu equals "pedido" → [INPUT] Número do pedido',
    'opcaoMenu equals "atendente" → Falar com atendente', 'padrão → Opção inválida',
  ]);
  assert.deepStrictEqual(m.scripts.map((s) => [s.bloco.titulo, s.acao.titulo, s.acao.momento, s.acao.script.v2, s.acao.script.entradas, s.acao.script.saida]), [
    ['[INPUT] Menu principal', 'Normalizar opção', 'saida', false, ['respostaMenu'], 'opcaoMenu'],
    ['[INPUT] Número do pedido', 'Validar pedido', 'saida', false, ['numeroPedido'], 'pedidoValido'],
  ]);
  assert.deepStrictEqual(m.scripts[0].acao.caminho, [menu.id, '$leavingCustomActions', 0]);
  assert.deepStrictEqual(m.recursos.map((r) => [r.nome, r.usos.map((u) => u.acao)]), [['lojaFormatoPedido', ['Validar pedido']], ['lojaOpcoesMenu', ['Normalizar opção']]]);
  const atendente = m.blocos.find((b) => b.titulo === 'Falar com atendente');
  assert.deepStrictEqual(atendente.acoes.map((a) => [a.titulo, a.tipo, a.script]), [['Definir fila', 'SetVariable', null]]);
});

test('modeloDoFluxo: variáveis com quem grava primeiro, e as das ações globais no "Baixar fluxo"', () => {
  const m = n.modeloDoFluxo(textoLoja);
  assert.deepStrictEqual(m.variaveis.map((v) => [v.nome, v.gravam, v.leem]), [['fila', 1, 0], ['numeroPedido', 1, 2], ['opcaoMenu', 1, 3], ['pedidoValido', 1, 1], ['respostaMenu', 1, 1]]);
  const opcao = m.variaveis.find((v) => v.nome === 'opcaoMenu');
  assert.deepStrictEqual(opcao.usos.map((u) => u.acesso), ['grava', 'le', 'le', 'le']);
  const fluxo = JSON.parse(textoLoja);
  assert.strictEqual(opcao.usos[1].caminho.reduce((o, k) => o[k], fluxo), 'opcaoMenu');
  const globais = JSON.parse(ler(path.join(EXEMPLOS, 'acoes-globais-loja.json')));
  const baixado = { flow: fluxo, globalActions: globais };
  const canal = n.modeloDoFluxo(JSON.stringify(baixado)).variaveis.find((v) => v.nome === 'canal');
  assert.deepStrictEqual(canal.usos.map((u) => [u.bloco, u.caminho.reduce((o, k) => o[k], baixado)]), [['Ações globais', 'canal']]);
});

test('modeloDoFluxo: envelope do "Baixar fluxo", BOM, CRLF, destino que não existe e JSON inválido', () => {
  const fluxo = JSON.parse(textoLoja);
  const texto = '\uFEFF' + JSON.stringify({ flow: fluxo, globalActions: {} }, null, 2).replace(/\n/g, '\r\n');
  const m = n.modeloDoFluxo(texto);
  assert.strictEqual(m.envelope, true);
  assert.strictEqual(m.blocos[0].caminho[0], 'flow');
  assert.strictEqual(m.scripts[0].acao.caminho[0], 'flow');
  const problemas = n.modeloDoFluxo(ler(path.join(EXEMPLOS, 'fluxo-com-problemas.json')));
  const solta = problemas.blocos.flatMap((b) => b.saidas).find((s) => s.destinoId && !s.destinoTitulo);
  assert.ok(solta, 'esperava uma saída para um bloco que não existe');
  assert.throws(() => n.modeloDoFluxo('{ "a": '), /JSON|Unexpected|end/i);
});

test('fonteDoScript e acharScript: pela chave do bloco e pelo $id da ação', () => {
  const m = n.modeloDoFluxo(textoLoja);
  const { bloco, acao } = m.scripts[1];
  assert.strictEqual(n.acharScript(m, bloco.id, acao.id).acao.titulo, 'Validar pedido');
  assert.strictEqual(n.acharScript(m, bloco.id, 'outra'), null);
  // O git no Windows pode trazer os .js com CRLF; dentro do fluxo o código é LF.
  assert.strictEqual(n.fonteDoScript(textoLoja, bloco.id, acao.id), ler(path.join(EXEMPLOS, 'scripts', 'validarPedido.js')).replace(/\r\n/g, '\n'));
  assert.strictEqual(n.fonteDoScript(textoLoja, 'nao-existe', acao.id), null);
});

test('variáveis: as do fluxo, o contexto do cursor e a descrição', () => {
  assert.deepStrictEqual(n.variaveisDoFluxo(JSON.parse(textoLoja)), ['fila', 'numeroPedido', 'opcaoMenu', 'pedidoValido', 'respostaMenu']);
  const linha = '"content": "Olá {{con';
  assert.deepStrictEqual(n.contextoDeVariavel(linha), { inicio: linha.length - 3, prefixo: 'con' });
  assert.deepStrictEqual(n.contextoDeVariavel('Olá {{ '), { inicio: 7, prefixo: '' });
  assert.strictEqual(n.contextoDeVariavel('Olá {{nome}} e '), null);
  const js = "  const v = await context.getVariableAsync('ped";
  assert.deepStrictEqual(n.contextoDeVariavelNoScript(js), { inicio: js.length - 3, prefixo: 'ped' });
  assert.strictEqual(n.contextoDeVariavelNoScript('context.getVariableAsync(nome'), null);
  const lista = n.variaveisParaCompletar(['opcaoMenu', 'contact.name'], ['lojaOpcoesMenu']);
  assert.strictEqual(lista.filter((v) => v.nome === 'contact.name').length, 1);
  assert.ok(lista.some((v) => v.nome === 'resource.lojaOpcoesMenu' && v.tipo === 'recurso'));
  assert.ok(lista.some((v) => v.nome === 'opcaoMenu' && v.tipo === 'contexto'));
  assert.ok(lista.some((v) => v.nome === 'calendar.date'));
  assert.strictEqual(n.descreverVariavel('contact.name', [], []), 'Nome do contato');
  assert.match(n.descreverVariavel('opcaoMenu@campo', ['opcaoMenu'], []), /contexto/);
  assert.match(n.descreverVariavel('resource.x', [], ['x']), /Recurso usado/);
  assert.strictEqual(n.descreverVariavel('inventada', [], []), null);
});

test('diagnosticosDoFluxo: as posições da api menos 1, e JSON inválido não gera achado', () => {
  const texto = ler(path.join(EXEMPLOS, 'fluxo-com-problemas.json'));
  const api = n.api.diagnosticos({ texto });
  const r = n.diagnosticosDoFluxo(texto);
  assert.strictEqual(r.invalido, null);
  assert.strictEqual(r.diagnosticos.length, api.achados.length);
  assert.ok(r.diagnosticos.length >= 4);
  r.diagnosticos.forEach((d, i) => {
    const a = api.achados[i];
    assert.deepStrictEqual(d.faixa, { linha: a.linha - 1, coluna: a.coluna - 1, fimLinha: a.fimLinha - 1, fimColuna: a.fimColuna - 1 });
    assert.strictEqual(d.regra, a.regra);
  });
  const lint = r.diagnosticos.find((d) => d.regra === 'match');
  assert.match(lint.msg, /^script "Validar pedido" em "\[INPUT\] Número do pedido": /);
  assert.strictEqual(lint.origem, 'blipflow lint-script');
  const linha = texto.split('\n')[lint.faixa.linha];
  assert.strictEqual(linha.slice(lint.faixa.coluna, lint.faixa.fimColuna), '.match(');
  const ruim = n.diagnosticosDoFluxo('{"a": {"$contentActions": [');
  assert.deepStrictEqual(ruim.diagnosticos, []);
  assert.ok(ruim.invalido);
});

test('diagnosticosDoFluxo: variável e Recurso que ninguém define são avisos em cima do nome', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-nomes-'));
  const arquivo = path.join(pasta, 'loja.json');
  fs.mkdirSync(path.join(pasta, 'recursos'));
  for (const r of ['lojaOpcoesMenu', 'lojaFormatoPedido']) fs.writeFileSync(path.join(pasta, 'recursos', `${r}.txt`), 'x');
  const texto = textoLoja.replace('{{numeroPedido}}', '{{numeroPedid}}').replace('{{resource.lojaOpcoesMenu}}', '{{resource.lojaOpcoesMenus}}');
  const de = () => n.diagnosticosDoFluxo(texto, arquivo).diagnosticos.filter((d) => /-sem-definicao$/.test(d.regra));
  const marcado = (d) => texto.split('\n')[d.faixa.linha].slice(d.faixa.coluna, d.faixa.fimColuna);
  assert.deepStrictEqual(de().map((d) => [d.nivel, d.regra, marcado(d)]), [['aviso', 'variavel-sem-definicao', 'numeroPedid'], ['aviso', 'recurso-sem-definicao', 'lojaOpcoesMenus']]);
  assert.match(de()[0].msg, /a mais parecida é "numeroPedido"/);
  fs.writeFileSync(path.join(pasta, 'variaveis-externas.json'), JSON.stringify({ variaveis: ['numeroPedid'], recursos: ['lojaOpcoesMenus'] }));
  assert.deepStrictEqual(de(), []);
  assert.deepStrictEqual(n.diagnosticosDoFluxo(textoLoja, LOJA).diagnosticos.filter((d) => /-sem-definicao$/.test(d.regra)), []);
});

test('diagnosticosDoScript: linha e coluna dentro do script, V1 e V2, CRLF', () => {
  const fonte = 'function run(x) {\r\n  var m = x.match(/a/);\r\n  return async function () {};\r\n}\r\n';
  const v1 = n.diagnosticosDoScript(fonte, { funcao: 'run', v2: false });
  const match = v1.find((d) => d.regra === 'match');
  assert.deepStrictEqual(match.faixa, { linha: 1, coluna: 11, fimLinha: 1, fimColuna: 18 });
  assert.ok(v1.some((d) => d.regra === 'async' && d.nivel === 'erro'));
  const v2 = n.diagnosticosDoScript(fonte, { funcao: 'run', v2: true });
  assert.ok(!v2.some((d) => d.regra === 'async'));
  const semFuncao = n.diagnosticosDoScript('var x = 1;', { funcao: 'run', v2: false });
  assert.deepStrictEqual(semFuncao.map((d) => [d.regra, d.faixa]), [['funcao', { linha: 0, coluna: 0, fimLinha: 0, fimColuna: 1 }]]);
});

test('espelho: nomes seguros, um lugar por ação e o jsconfig de cada versão', () => {
  assert.strictEqual(n.nomeSeguro('[INPUT] Menu: a/b?'), '[INPUT] Menu_ a_b_');
  assert.strictEqual(n.nomeSeguro('CON'), '_CON');
  assert.strictEqual(n.nomeSeguro('fim. '), 'fim');
  assert.strictEqual(n.nomeSeguro(''), '_sem-nome');
  const raiz = path.join(os.tmpdir(), 'bf');
  const a = n.localDoEspelho(raiz, LOJA, 'b1', 'a1', '[INPUT] Menu', 'Normalizar opção');
  const b = n.localDoEspelho(raiz, LOJA, 'b1', 'a2', '[INPUT] Menu', 'Normalizar opção');
  assert.notStrictEqual(a.pasta, b.pasta);
  assert.strictEqual(path.basename(a.arquivo), 'Normalizar opção.js');
  assert.deepStrictEqual(n.localDoEspelho(raiz, LOJA, 'b1', 'a1', '[INPUT] Menu', 'Normalizar opção'), a);
  assert.ok(a.pasta.startsWith(path.join(raiz, 'scripts')));
  const v1 = n.jsconfig(false, a.arquivo, path.join(raiz, 'tipos'));
  assert.deepStrictEqual([v1.compilerOptions.target, v1.compilerOptions.lib], ['es2015', ['es5']]);
  assert.deepStrictEqual(v1.files, ['Normalizar opção.js']);
  const v2 = n.jsconfig(true, a.arquivo, path.join(raiz, 'tipos'));
  assert.deepStrictEqual(v2.compilerOptions.lib, ['es2022']);
  assert.ok(v2.files[1].endsWith('tipos/blip-script-v2.d.ts'));
  assert.ok(!v2.files[1].includes('\\'));
  assert.match(n.resumoDaAcao({ v2: true, funcao: 'run', entradas: ['a', 'b'], saida: 'c' }), /Executar script 2\.0 .* run\(a, b\) → c/);
});

// O TypeScript do npm ci. O 6 (o do VS Code) acusa "target=ES5 is deprecated"; o 7 já não aceita.
const TSC = path.join(__dirname, '..', 'node_modules', 'typescript', 'bin', 'tsc');
test('jsconfig dos scripts e da Biblioteca: o TypeScript aceita sem nenhum erro de configuração', { skip: !fs.existsSync(TSC) && 'sem o typescript do npm ci' }, () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-jsconfig-'));
  const tipos = path.join(__dirname, '..', 'tipos');
  fs.mkdirSync(path.join(pasta, 'tipos'));
  fs.copyFileSync(path.join(tipos, 'blip-script-v2.d.ts'), path.join(pasta, 'tipos', 'blip-script-v2.d.ts'));
  fs.writeFileSync(path.join(pasta, 'run.js'), "function run(nome) {\n  return 'Olá, ' + nome;\n}\n");
  const conferir = (o) => {
    fs.writeFileSync(path.join(pasta, 'jsconfig.json'), n.textoDoJsconfig(o));
    const r = spawnSync(process.execPath, [TSC, '-p', path.join(pasta, 'jsconfig.json')], { encoding: 'utf8' });
    return `${r.status} ${r.stdout}${r.stderr}`.trim();
  };
  for (const v2 of [false, true]) {
    assert.strictEqual(conferir(n.jsconfig(v2, path.join(pasta, 'run.js'), tipos)), '0', `script, v2 ${v2}`);
    assert.strictEqual(conferir(n.jsconfigDaBiblioteca(v2)), '0', `Biblioteca, v2 ${v2}`);
  }
  assert.match(conferir(n.jsconfigDaBiblioteca(false, 'es5')), /^[^0].*ES5/s, 'o de antes tem o erro');
});

test('espelho: o que fazer ao salvar e a menor troca de texto', () => {
  const meta = { fonteAoAbrir: 'function run() {}\n' };
  assert.strictEqual(n.conferirAntesDeGravar('function run() {}\n', meta, 'function run() { return 1; }\n'), 'gravar');
  assert.strictEqual(n.conferirAntesDeGravar('function run() {}\n', meta, 'function run() {}\r\n'), 'igual');
  assert.strictEqual(n.conferirAntesDeGravar('function run() { mudou(); }\n', meta, 'function run() { return 1; }\n'), 'mudou-por-fora');
  assert.strictEqual(n.conferirAntesDeGravar(null, meta, 'x'), 'acao-sumiu');
  const casos = [['abc', 'abc'], ['abc', 'abXc'], ['abc', ''], ['', 'xyz'], ['aaaa', 'aa'], ['ação', 'açao'], ['x\r\ny', 'x\ny']];
  for (const [antes, depois] of casos) {
    const t = n.menorTroca(antes, depois);
    assert.strictEqual(antes.slice(0, t.inicio) + t.texto + antes.slice(t.fim), depois, `${antes} → ${depois}`);
  }
  assert.deepStrictEqual(n.menorTroca('abcdef', 'abXdef'), { inicio: 2, fim: 3, texto: 'X' });
});

test('ida e volta: gravar o mesmo código não muda nenhum byte, e mudar um script troca só o valor dele', () => {
  const arquivos = [LOJA, path.join(EXEMPLOS, 'fluxo-com-problemas.json')];
  for (const f of arquivos) {
    const texto = ler(f);
    const m = n.modeloDoFluxo(texto);
    assert.ok(m.scripts.length > 0);
    for (const { bloco, acao } of m.scripts) {
      const fonte = n.fonteDoScript(texto, bloco.id, acao.id);
      const igual = n.api.gravarScript({ texto }, { blocoId: bloco.id, acaoId: acao.id, fonte });
      assert.strictEqual(igual.mudou, false);
      assert.strictEqual(igual.texto, texto);
      const novo = n.api.gravarScript({ texto }, { blocoId: bloco.id, acaoId: acao.id, fonte: fonte + '// fim\n' });
      assert.strictEqual(novo.minimo, true);
      const t = n.menorTroca(texto, novo.texto);
      assert.ok(!texto.slice(t.inicio, t.fim).includes('\n'), 'a troca fica numa linha só');
      assert.strictEqual(n.fonteDoScript(novo.texto, bloco.id, acao.id), fonte + '// fim\n');
    }
  }
});

test('esquemas e tipos: arquivos que o package.json aponta existem e são JSON', () => {
  const pkg = require('../package.json');
  for (const j of pkg.contributes.jsonValidation) {
    const f = path.join(__dirname, '..', j.url);
    const esquema = JSON.parse(ler(f));
    assert.ok(esquema.$schema && esquema.title, j.url);
  }
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'tipos', 'blip-script-v2.d.ts')));
});
