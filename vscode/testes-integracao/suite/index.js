'use strict';
// Roda dentro do VS Code (extension host). Cada teste usa a extensão como a pessoa usaria: abre o
// fluxo, olha a árvore, abre um script, edita, salva e confere o arquivo do fluxo no disco.
const vscode = require('vscode');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const TRABALHO = process.env.BLIPFLOW_TRABALHO;
const EX = path.join(TRABALHO, 'examples');
const api = require(path.join(process.env.BLIPFLOW_REPO, 'src', 'api.js'));
const testes = [];
const test = (nome, fn) => testes.push({ nome, fn });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

async function esperar(descricao, cond, ms = 20000, passo = 200) {
  const fim = Date.now() + ms;
  let ultimo;
  for (;;) {
    try { const v = await cond(); if (v) return v; } catch (e) { ultimo = e; }
    if (Date.now() > fim) throw new Error(`tempo esgotado esperando ${descricao}${ultimo ? `: ${ultimo.message}` : ''}`);
    await dormir(passo);
  }
}

let ext;
const rotulo = (x) => (typeof x.label === 'string' ? x.label : x.label.label);
const itemPorRotulo = (lista, re) => lista.find((i) => re.test(rotulo(ext.arvore.getTreeItem(i))));

async function abrirFluxo(nome, copiaDe) {
  const f = path.join(EX, nome);
  if (copiaDe) fs.copyFileSync(path.join(EX, copiaDe), f);
  const doc = await vscode.workspace.openTextDocument(f);
  await vscode.window.showTextDocument(doc, { preview: false });
  await esperar(`a árvore mostrar ${nome}`, () => ext.arvore.uri && ext.arvore.uri.fsPath === doc.uri.fsPath && ext.arvore.modelo);
  return doc;
}

const scriptsDaArvore = () => ext.arvore.getChildren(itemPorRotulo(ext.arvore.getChildren(), /^Scripts/));

async function abrirScript(re) {
  const item = itemPorRotulo(scriptsDaArvore(), re);
  assert.ok(item, `script ${re} na árvore`);
  await vscode.commands.executeCommand('blipflow.abrirScript', item);
  return esperar('o editor do script', () => {
    const ed = vscode.window.activeTextEditor;
    return ed && ext.espelhos.meta(ed.document.uri) && ext.espelhos.meta(ed.document.uri).acaoId === item.acao.id ? ed : null;
  });
}

async function completar(doc, pos, quer, ms = 90000) {
  return esperar(`sugestões com ${quer}`, async () => {
    const lista = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', doc.uri, pos);
    const nomes = lista.items.map(rotulo);
    return nomes.includes(quer) ? nomes : null;
  }, ms, 1000);
}

// Com BLIPFLOW_PRINTS (só na CI do Linux), grava a tela inteira para os prints do README.
async function tirarPrint(nome) {
  const pasta = process.env.BLIPFLOW_PRINTS;
  if (!pasta) return;
  await dormir(1500);
  fs.mkdirSync(pasta, { recursive: true });
  const r = require('child_process').spawnSync('import', ['-window', 'root', path.join(pasta, `${nome}.png`)], { stdio: 'inherit' });
  if (r.status !== 0) console.log(`print ${nome}: import saiu com ${r.status}`);
}

async function desfazer(doc) {
  await vscode.window.showTextDocument(doc);
  await vscode.commands.executeCommand('workbench.action.files.revert');
}

test('ativa e mostra blocos, scripts e Recursos do fluxo aberto', async () => {
  ext = await vscode.extensions.getExtension('gersonfreire.blipflow').activate();
  assert.strictEqual(ext.versaoBlipflow, require(path.join(process.env.BLIPFLOW_REPO, 'package.json')).version);
  await abrirFluxo('fluxo-loja.json');
  const raiz = ext.arvore.getChildren().map((i) => rotulo(ext.arvore.getTreeItem(i)));
  assert.deepStrictEqual(raiz, ['Blocos (10)', 'Scripts (2)', 'Variáveis (5)', 'Recursos (2)']);
  const blocos = ext.arvore.getChildren(ext.arvore.getChildren()[0]);
  const menu = itemPorRotulo(blocos, /^\[INPUT\] Menu principal$/);
  const filhos = ext.arvore.getChildren(menu).map((i) => `${rotulo(ext.arvore.getTreeItem(i))} ${ext.arvore.getTreeItem(i).description}`);
  assert.ok(filhos.includes('Normalizar opção ao sair · Script'), filhos.join(' | '));
  assert.ok(filhos.includes('opcaoMenu equals "horarios" → Horários'), filhos.join(' | '));
  assert.ok(filhos.includes('padrão → Opção inválida'), filhos.join(' | '));
  // Clicar no bloco seleciona o título dele no JSON.
  const horarios = itemPorRotulo(blocos, /^Horários$/);
  await vscode.commands.executeCommand('blipflow.irPara', horarios);
  const ed = vscode.window.activeTextEditor;
  assert.strictEqual(ed.document.getText(ed.selection), '"$title": "Horários"');
});

test('achados do validar e do lint-script no Problemas, na linha certa', async () => {
  const doc = await abrirFluxo('fluxo-com-problemas.json');
  const esperado = api.diagnosticos(doc.uri.fsPath).achados;
  const lista = await esperar('os diagnósticos', () => {
    const d = vscode.languages.getDiagnostics(doc.uri).filter((x) => String(x.source).startsWith('blipflow'));
    return d.length === esperado.length ? d : null;
  });
  esperado.forEach((a, i) => {
    const d = lista[i];
    assert.strictEqual(d.code, a.regra);
    assert.deepStrictEqual([d.range.start.line, d.range.start.character, d.range.end.line, d.range.end.character], [a.linha - 1, a.coluna - 1, a.fimLinha - 1, a.fimColuna - 1]);
    assert.strictEqual(d.severity, a.nivel === 'erro' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
  });
  const match = lista.find((d) => d.code === 'match');
  assert.strictEqual(doc.getText(match.range), '.match(');
});

test('abre o script como .js com o lint dele, e salvar grava só o código no fluxo', async () => {
  const doc = await abrirFluxo('loja-editar.json', 'fluxo-loja.json');
  const antes = fs.readFileSync(doc.uri.fsPath, 'utf8');
  const ed = await abrirScript(/^Validar pedido$/);
  assert.strictEqual(ed.document.languageId, 'javascript');
  assert.strictEqual(ed.document.getText(), fs.readFileSync(path.join(EX, 'scripts', 'validarPedido.js'), 'utf8').replace(/\r\n/g, '\n'));
  const jsconfig = JSON.parse(fs.readFileSync(path.join(path.dirname(ed.document.uri.fsPath), 'jsconfig.json'), 'utf8'));
  assert.deepStrictEqual([jsconfig.compilerOptions.target, jsconfig.compilerOptions.lib], ['es2015', ['es5']]);
  const fim = ed.document.lineAt(ed.document.lineCount - 1).range.end;
  await ed.edit((e) => e.insert(fim, 'var extra = "a".match(/a/);\n'));
  await esperar('o achado do lint no script', () => vscode.languages.getDiagnostics(ed.document.uri).some((d) => d.code === 'match' && d.range.start.line === fim.line));
  assert.ok(await ed.document.save());
  const depois = await esperar('o fluxo gravado', () => {
    const t = fs.readFileSync(doc.uri.fsPath, 'utf8');
    return t !== antes ? t : null;
  });
  const linhasA = antes.split('\n'); const linhasB = depois.split('\n');
  assert.strictEqual(linhasB.length, linhasA.length);
  const mudaram = linhasA.filter((l, i) => l !== linhasB[i]);
  assert.strictEqual(mudaram.length, 1);
  assert.match(mudaram[0], /"source":/);
  const diff = api.diff({ texto: antes }, { texto: depois });
  assert.deepStrictEqual(diff.alterados.map((a) => a.titulo), ['[INPUT] Número do pedido']);
  assert.ok(depois.includes('var extra = \\"a\\".match(/a/);\\n'));
  await esperar('o fluxo salvo', () => !doc.isDirty);
  // Ir para a ação no fluxo a partir do script.
  await vscode.window.showTextDocument(ed.document);
  await vscode.commands.executeCommand('blipflow.irParaAcaoDoScript');
  const noFluxo = vscode.window.activeTextEditor;
  assert.strictEqual(noFluxo.document.uri.fsPath, doc.uri.fsPath);
  assert.strictEqual(noFluxo.document.getText(noFluxo.selection), '"$title": "Validar pedido"');
});

test('IntelliSense: Executar script em ES5 e Script 2.0 com time, context e request', async () => {
  const fluxo = JSON.parse(fs.readFileSync(path.join(EX, 'fluxo-loja.json'), 'utf8'));
  for (const b of Object.values(fluxo)) for (const a of b.$leavingCustomActions || []) if (a.$title === 'Validar pedido') a.type = 'ExecuteScriptV2';
  fs.writeFileSync(path.join(EX, 'loja-v2.json'), JSON.stringify(fluxo, null, 2));
  await abrirFluxo('loja-v2.json');

  const v1 = await abrirScript(/^Normalizar opção$/);
  const l1 = v1.document.lineCount - 1;
  await v1.edit((e) => e.insert(new vscode.Position(l1, 0), "''."));
  // O serviço de JavaScript pode responder antes de ler o jsconfig.json (lib es5) da pasta: espera a
  // lista sem includes, que é o estado final, e só então falha se ele não vier.
  let nomesV1 = [];
  await esperar('as sugestões do ES5 (sem includes)', async () => {
    const lista = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', v1.document.uri, new vscode.Position(l1, 3));
    nomesV1 = lista.items.map(rotulo);
    return nomesV1.includes('charAt') && !nomesV1.includes('includes');
  }, 90000, 1000).catch(() => undefined);
  assert.ok(nomesV1.includes('charAt'), 'sugestões de String');
  assert.ok(!nomesV1.includes('includes'), 'ES5 não tem String.prototype.includes');
  await desfazer(v1.document);

  const v2 = await abrirScript(/^Validar pedido$/);
  const jsconfig = JSON.parse(fs.readFileSync(path.join(path.dirname(v2.document.uri.fsPath), 'jsconfig.json'), 'utf8'));
  assert.deepStrictEqual(jsconfig.compilerOptions.lib, ['es2022']);
  const l2 = v2.document.lineCount - 1;
  await v2.edit((e) => e.insert(new vscode.Position(l2, 0), "time.\n''.\nawait context.getVariableAsync('"));
  await completar(v2.document, new vscode.Position(l2, 5), 'parseDate');
  await completar(v2.document, new vscode.Position(l2 + 1, 3), 'includes');
  // Nomes das variáveis do fluxo dentro de getVariableAsync('...').
  const fimLinha = v2.document.lineAt(l2 + 2).range.end;
  await completar(v2.document, fimLinha, 'numeroPedido', 20000);
  await desfazer(v2.document);
});

test('{{ completa variáveis do Blip, do fluxo e Recursos; o hover explica', async () => {
  const doc = await abrirFluxo('fluxo-loja.json');
  const ed = vscode.window.activeTextEditor;
  const i = doc.getText().indexOf('Olá! Eu sou');
  const pos = doc.positionAt(i);
  await ed.edit((e) => e.insert(pos, '{{'));
  const depois = new vscode.Position(pos.line, pos.character + 2);
  const nomes = await completar(doc, depois, 'contact.name', 20000);
  for (const n of ['opcaoMenu', 'resource.lojaOpcoesMenu', 'calendar.date']) assert.ok(nomes.includes(n), n);
  await desfazer(doc);
  const textoDoHover = async (d, pos) => {
    const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', d.uri, pos);
    // O MarkdownString.appendText troca espaços por &nbsp;.
    return hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n').replace(/&nbsp;/g, ' ');
  };
  // No script aberto à parte (linha curta) e no próprio fluxo.
  const ed2 = await abrirScript(/^Normalizar opção$/);
  const k = ed2.document.getText().indexOf('{{resource.lojaOpcoesMenu}}');
  const noScript = await esperar('o hover no script', async () => /Recurso usado neste fluxo/.test(await textoDoHover(ed2.document, ed2.document.positionAt(k + 4))), 15000, 500);
  assert.ok(noScript);
  const j = doc.getText().indexOf('{{resource.lojaOpcoesMenu}}');
  const pj = doc.positionAt(j + 4);
  const direto = ext.variaveis.provideHover(doc, pj);
  const texto = await textoDoHover(doc, pj);
  assert.match(texto, /Recurso usado neste fluxo/, `provedor direto: ${direto ? 'devolveu hover' : 'nada'}; linha ${pj.line} com ${doc.lineAt(pj.line).text.length} caracteres`);
});

test('esquema JSON: chave errada num subbot.json aparece no Problemas', async () => {
  const f = path.join(EX, 'subbot', 'erro.subbot.json');
  fs.writeFileSync(f, JSON.stringify({ nome: 'Teste', blocos: [{ titulo: 'A', mensagem: ['oi'] }] }, null, 2));
  const doc = await vscode.workspace.openTextDocument(f);
  await vscode.window.showTextDocument(doc);
  const d = await esperar('o aviso do esquema', () => {
    const l = vscode.languages.getDiagnostics(doc.uri);
    return l.length ? l : null;
  }, 30000);
  assert.ok(d.some((x) => doc.getText(x.range).includes('mensagem')), d.map((x) => x.message).join(' | '));
});

// ---------- Fase 2 ----------

test('painel de conversa: anda até a pergunta, responde, passo a passo e pontos "a confirmar"', async () => {
  const uri = vscode.Uri.file(path.join(EX, 'fluxo-loja.json'));
  const p = await ext.abrirConversa(uri);
  assert.strictEqual(ext.conversa(), p);
  let s = await esperar('a conversa esperar resposta', () => (p.ultimo && p.ultimo.aguardando ? p.ultimo : null));
  // O bloco inicial só espera a primeira mensagem do usuário.
  assert.deepStrictEqual(s.passos.map((x) => x.titulo), ['Início']);
  s = await p.receber({ tipo: 'enviar', texto: 'oi' });
  assert.deepStrictEqual(s.passos.map((x) => x.titulo), ['Início', '[INPUT] Menu principal']);
  assert.ok(s.passos[1].aConfirmar.some((x) => /maiúsculas/.test(x)));
  await tirarPrint('conversa');
  // Depurar e Conversar trocam só o que se vê; a conversa fica onde está.
  assert.strictEqual(p.depurar, false);
  s = await p.receber({ tipo: 'modo', depurar: true });
  assert.ok(p.depurar && s.passos.length === 2);
  await tirarPrint('conversa-depurar');
  s = await p.receber({ tipo: 'enviar', texto: '1', passoAPasso: true });
  assert.deepStrictEqual(s.passos.map((x) => x.titulo), ['Início', '[INPUT] Menu principal', 'Horários']);
  s = await p.receber({ tipo: 'passo' });
  assert.strictEqual(s.passos.at(-1).titulo, 'Despedida');
  s = await p.receber({ tipo: 'pergunta' });
  assert.ok(s.aguardando);
  assert.strictEqual(s.variaveis.opcaoMenu, 'horarios');
  s = await p.receber({ tipo: 'desfazer' });
  assert.deepStrictEqual(s.respostas, ['oi']);
  s = await p.receber({ tipo: 'repetir' });
  assert.deepStrictEqual([s.passos.length, s.respostas], [1, ['oi']], 'do primeiro bloco, com a mesma resposta');
  s = await p.receber({ tipo: 'modo', depurar: false });
  assert.ok(s.aguardando && s.passos.length === 2, 'voltar a Conversar anda até a pergunta');
  s = await p.receber({ tipo: 'nova' });
  assert.deepStrictEqual([s.respostas, s.passos.map((x) => x.titulo)], [[], ['Início']]);
  s = await p.receber({ tipo: 'enviar', texto: 'oi' });
  // Clicar no bloco leva ao título dele no JSON.
  await p.receber({ tipo: 'bloco', id: s.passos[1].id });
  const ed = await esperar('o fluxo no editor', () => (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri.fsPath === uri.fsPath ? vscode.window.activeTextEditor : null));
  assert.strictEqual(ed.document.getText(ed.selection), '"$title": "[INPUT] Menu principal"');
  // A aba que volta com a IDE refaz a conversa com as mesmas respostas.
  const deVolta = await ext.reabrirConversa(vscode.window.createWebviewPanel('blipflow.conversa', 'Conversa', vscode.ViewColumn.Beside), { fluxo: uri.fsPath, respostas: [['oi']] });
  assert.strictEqual(ext.conversa(), deVolta);
  assert.deepStrictEqual([deVolta.ultimo.respostas, deVolta.ultimo.passos.map((x) => x.titulo)], [['oi'], ['Início', '[INPUT] Menu principal']]);
  deVolta.painel.dispose();
});

test('roteiros no Test Explorer: um teste por cenário; falha mostra o que não passou', async () => {
  await ext.roteiros.descobrir();
  const c = ext.roteiros.controlador;
  const arq = vscode.Uri.file(path.join(EX, 'conversas', 'loja.roteiro.json'));
  const item = await esperar('o roteiro da loja', () => c.items.get(arq.toString()));
  ext.roteiros.lerArquivo(item);
  assert.strictEqual(item.children.size, 6);
  const nomes = []; item.children.forEach((x) => nomes.push(x.label));
  assert.strictEqual(nomes[0], 'Horários pelo número');
  await ext.roteiros.executar(new vscode.TestRunRequest([item]));
  item.children.forEach((x) => assert.strictEqual(ext.roteiros.estados.get(x.id), 'passou', x.label));
  // Um roteiro com esperado errado: o cenário falha.
  const ruim = JSON.parse(fs.readFileSync(arq.fsPath, 'utf8'));
  ruim.cenarios = [ruim.cenarios[0], { ...ruim.cenarios[0], nome: 'Esperado errado', esperado: { passaPor: ['Bloco que não existe'] } }];
  const arqRuim = path.join(EX, 'conversas', 'ruim.roteiro.json');
  fs.writeFileSync(arqRuim, JSON.stringify(ruim, null, 2));
  await ext.roteiros.descobrir();
  const itemRuim = await esperar('o roteiro novo', () => c.items.get(vscode.Uri.file(arqRuim).toString()));
  ext.roteiros.lerArquivo(itemRuim);
  await ext.roteiros.executar(new vscode.TestRunRequest([itemRuim]));
  const estados = []; itemRuim.children.forEach((x) => estados.push(ext.roteiros.estados.get(x.id)));
  assert.deepStrictEqual(estados, ['passou', 'falhou']);
  // Abrir um cenário no painel de conversa usa as respostas e os Recursos do roteiro.
  const cenario = []; item.children.forEach((x) => cenario.push(x));
  const p = await vscode.commands.executeCommand('blipflow.cenarioNaConversa', cenario[2]);
  const s = await esperar('o cenário no painel', () => (p.ultimo && p.ultimo.fim ? p.ultimo : null));
  assert.deepStrictEqual(s.respostas, ['oi', '2', 'PED12345']);
  assert.ok(s.passos.some((x) => x.titulo === 'Status do pedido'), s.passos.map((x) => x.titulo).join(' → '));
  await vscode.commands.executeCommand('workbench.view.testing.focus');
  await tirarPrint('roteiros');
  p.painel.dispose();
});

test('salvar cenário: a conversa do painel vira um cenário que passa no Test Explorer, sem mexer nos outros', async () => {
  const fluxo = vscode.Uri.file(path.join(EX, 'fluxo-loja.json'));
  const p = await ext.abrirConversa(fluxo);
  await p.receber({ tipo: 'enviar', texto: 'oi' });
  await p.receber({ tipo: 'enviar', texto: '3' });
  // Roteiro novo: a prévia recusada não grava; a aceita grava, e o cenário roda e passa.
  const novo = vscode.Uri.file(path.join(EX, 'conversas', 'painel.roteiro.json'));
  let r = await ext.salvarCenario.salvar(p, { roteiro: novo, nome: 'Atendente', confirmar: false });
  assert.strictEqual(r.gravado, false);
  assert.ok(!fs.existsSync(novo.fsPath));
  r = await ext.salvarCenario.salvar(p, { roteiro: novo, nome: 'Atendente', confirmar: true });
  assert.ok(r.gravado, r.plano.problemas.join(' | '));
  assert.strictEqual(await ext.roteiros.rodarCenario(novo, 0), 'passou');
  // Num roteiro que já existe, entra no fim e o começo do arquivo continua igual.
  const loja = path.join(EX, 'conversas', 'loja.roteiro.json');
  const copia = vscode.Uri.file(path.join(EX, 'conversas', 'copia.roteiro.json'));
  fs.copyFileSync(loja, copia.fsPath);
  const antes = fs.readFileSync(copia.fsPath, 'utf8');
  r = await ext.salvarCenario.salvar(p, { roteiro: copia, nome: 'Atendente pelo painel', confirmar: true });
  assert.ok(r.gravado);
  assert.strictEqual(r.plano.indice, 6);
  const fimDoUltimo = antes.lastIndexOf('}', antes.lastIndexOf(']'));
  assert.ok(fs.readFileSync(copia.fsPath, 'utf8').startsWith(antes.slice(0, fimDoUltimo + 1)));
  assert.strictEqual(await ext.roteiros.rodarCenario(copia, 6), 'passou');
  // O botão do painel chama a gravação.
  const guardado = p.constructor.aoSalvarCenario;
  let chamado = null;
  p.constructor.aoSalvarCenario = async (x) => { chamado = x; };
  try { await p.receber({ tipo: 'cenario' }); } finally { p.constructor.aoSalvarCenario = guardado; }
  assert.strictEqual(chamado, p);
  p.painel.dispose();
  for (const f of [novo.fsPath, copia.fsPath]) fs.rmSync(f);
});

test('diff visual: blocos alterados, texto longo lado a lado e diff --md gravado', async () => {
  const antes = vscode.Uri.file(path.join(EX, 'fluxo-loja.json'));
  const depois = vscode.Uri.file(path.join(EX, 'fluxo-com-problemas.json'));
  const p = await ext.abrirDiff(antes, depois);
  assert.strictEqual(p.modelo.resumo, '0 adicionado(s) · 1 removido(s) · 3 alterado(s)');
  await tirarPrint('diff');
  const i = p.modelo.alterados.findIndex((b) => b.linhas.some((l) => l.longo));
  const j = p.modelo.alterados[i].linhas.findIndex((l) => l.longo);
  await p.receber({ tipo: 'lado', alterado: i, linha: j });
  await esperar('o editor de diferenças', () => {
    const t = vscode.window.tabGroups.activeTabGroup.activeTab;
    return t && t.input instanceof vscode.TabInputTextDiff;
  });
  const md = vscode.Uri.file(path.join(TRABALHO, 'saidas', 'revisao.md'));
  await vscode.commands.executeCommand('blipflow.gerarDiffMd', antes, depois, md);
  const texto = fs.readFileSync(md.fsPath, 'utf8');
  assert.match(texto, /^## Diferenças do fluxo/);
  const ler = (u) => ({ texto: fs.readFileSync(u.fsPath, 'utf8') });
  assert.strictEqual(texto, api.diffMd(ler(antes), ler(depois), { nomeAntes: 'examples/fluxo-loja.json', nomeDepois: 'examples/fluxo-com-problemas.json' }));
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  p.painel.dispose();
});

test('comparar conversas: duas mensagens trocadas que o roteiro não acusa, lado a lado e em Markdown', async () => {
  const antes = vscode.Uri.file(path.join(EX, 'fluxo-loja.json'));
  const depois = vscode.Uri.file(path.join(EX, 'fluxo-trocado.json'));
  const f = JSON.parse(fs.readFileSync(antes.fsPath, 'utf8'));
  const falas = ['Despedida', 'Falar com atendente'].map((t) => Object.values(f).find((b) => b.$title === t).$contentActions[0].action.settings);
  [falas[0].content, falas[1].content] = [falas[1].content, falas[0].content];
  fs.writeFileSync(depois.fsPath, JSON.stringify(f, null, 2));
  const roteiro = vscode.Uri.file(path.join(EX, 'conversas', 'loja.roteiro.json'));
  const p = await vscode.commands.executeCommand('blipflow.compararConversas', antes, depois, [roteiro]);
  assert.deepStrictEqual(p.resultado.totais, { cenarios: 6, mudaram: 5, semAviso: 5, passaramAFalhar: 0 });
  assert.strictEqual(p.resultado.antes, 'examples/fluxo-loja.json');
  await tirarPrint('conversas');
  // Sem dizer os roteiros, valem os do fluxo: o da loja aponta para ela.
  const q = await vscode.commands.executeCommand('blipflow.compararConversas', antes, depois);
  assert.ok(q.roteiros.some((u) => u.fsPath === roteiro.fsPath), q.roteiros.map((u) => u.fsPath).join(' | '));
  q.painel.dispose();
  // O texto do editor vale, salvo ou não.
  const doc = await vscode.workspace.openTextDocument(depois);
  falas[0].content = 'Pronto! Vou chamar uma pessoa da nossa equipe.';
  const ed = new vscode.WorkspaceEdit();
  ed.replace(depois, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), JSON.stringify(f, null, 2));
  await vscode.workspace.applyEdit(ed);
  await p.receber({ tipo: 'atualizar' });
  assert.match(p.resultado.mensagens[0].depois.texto, /^Pronto! Vou chamar/);
  // Clicar no bloco leva a ele no fluxo do lado clicado.
  const m = p.resultado.mensagens[0];
  await p.receber({ tipo: 'bloco', id: m.id, lado: 'depois' });
  const aberto = await esperar('o fluxo de depois no editor', () => (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri.fsPath === depois.fsPath ? vscode.window.activeTextEditor : null));
  assert.strictEqual(aberto.document.getText(aberto.selection), `"$title": "${m.bloco}"`);
  await p.receber({ tipo: 'inverter' });
  assert.strictEqual(p.resultado.depois, 'examples/fluxo-loja.json');
  const md = vscode.Uri.file(path.join(TRABALHO, 'saidas', 'conversas.md'));
  await ext.gerarComparacaoMd(antes, depois, [roteiro], md, 'Chamado 1');
  assert.match(fs.readFileSync(md.fsPath, 'utf8'), /^## Chamado 1\n[\s\S]*\+ bot: Pronto! Vou chamar uma pessoa da nossa equipe\./);
  p.painel.dispose();
  await vscode.commands.executeCommand('workbench.action.files.revert');
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  fs.rmSync(depois.fsPath);
});

test('apply, merge, subbot gerar, menu e demanda check pela paleta, com o mesmo resultado do CLI', async () => {
  const loja = vscode.Uri.file(path.join(EX, 'fluxo-loja.json'));
  const saidas = path.join(TRABALHO, 'saidas');
  fs.mkdirSync(saidas, { recursive: true });
  const out = vscode.Uri.file(path.join(saidas, 'aplicado.json'));
  const ops = vscode.Uri.file(path.join(EX, 'ops', 'alteracao-loja.ops.json'));
  const r = await vscode.commands.executeCommand('blipflow.aplicarOps', ops, loja, out);
  assert.strictEqual(r.relatorio.length, 5);
  // As operações que criam ações e blocos sorteiam ids novos: compara o relatório e os títulos mudados.
  const cli = api.aplicarOps(loja.fsPath, ops.fsPath);
  assert.deepStrictEqual(r.relatorio, cli.relatorio);
  const titulos = (d) => [d.adicionados, d.removidos, d.alterados].map((l) => l.map((b) => b.titulo).sort());
  assert.deepStrictEqual(titulos(api.diff(loja.fsPath, out.fsPath)), titulos(cli.diff));
  // Operação que falha: nada é gravado.
  const nada = await vscode.commands.executeCommand('blipflow.aplicarOps', vscode.Uri.file(path.join(EX, 'ops', 'expect-falha.ops.json')), loja, vscode.Uri.file(path.join(saidas, 'nao.json')));
  assert.strictEqual(nada, undefined);
  assert.ok(!fs.existsSync(path.join(saidas, 'nao.json')));

  const copia = (nome) => { const f = path.join(saidas, `${nome}.json`); fs.writeFileSync(f, JSON.stringify(api.aplicarOps(loja.fsPath, path.join(EX, 'ops', 'equipe', `${nome}.ops.json`)).fluxo, null, 2)); return vscode.Uri.file(f); };
  const m = await vscode.commands.executeCommand('blipflow.mesclar', loja, [copia('ana'), copia('bruno')], vscode.Uri.file(path.join(saidas, 'mesclado.json')));
  assert.deepStrictEqual(m.conflitos, []);
  assert.strictEqual(api.lerFluxo(m.out.fsPath).blocos, 10);

  // Conflito: o painel aberto pelo arquivo de escolhas mostra os lados, e a escolha vai para o fluxo juntado.
  const j = await vscode.commands.executeCommand('blipflow.mesclar', loja, [copia('ana'), copia('carla')], vscode.Uri.file(path.join(saidas, 'junto.json')));
  assert.deepStrictEqual([j.pendentes, j.conflitos.map((c) => c.opcoes.map((o) => o.lado))], [1, [['base', 'ana', 'carla']]]);
  const painel = await vscode.commands.executeCommand('blipflow.abrirConflitos', j.escolhas);
  assert.match(fs.readFileSync(j.out.fsPath, 'utf8'), /das 8h às 20h/);
  await painel.receber({ tipo: 'lado', n: 1, opcao: 2, com: 1 });
  await esperar('o editor de diferenças do conflito', () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((t) => /Horários → conteúdo #1 → texto \(ana ↔ carla\)/.test(t.label)));
  await painel.receber({ tipo: 'usar', n: 1, opcao: 2 });
  assert.match(fs.readFileSync(j.out.fsPath, 'utf8'), /das 10h às 19h/);
  assert.strictEqual(JSON.parse(fs.readFileSync(j.escolhas.fsPath, 'utf8')).conflitos[0].escolha, 'carla');
  // O mesmo merge de novo reaplica a escolha.
  const denovo = await vscode.commands.executeCommand('blipflow.mesclar', loja, [copia('ana'), copia('carla')], j.out);
  assert.strictEqual(denovo.pendentes, 0);
  painel.painel.reveal();
  await tirarPrint('conflitos-do-merge');
  painel.painel.dispose();
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');

  const spec = vscode.Uri.file(path.join(EX, 'subbot', 'loja.subbot.json'));
  const s = await vscode.commands.executeCommand('blipflow.gerarSubbot', spec, vscode.Uri.file(path.join(saidas, 'subbot.json')), null);
  assert.deepStrictEqual([s.erros, s.roteiroOk], [0, true]);

  const menu = await vscode.commands.executeCommand('blipflow.gerarMenu', vscode.Uri.file(path.join(EX, 'menu-loja.json')));
  assert.deepStrictEqual(menu.problemas, []);

  const itens = await vscode.commands.executeCommand('blipflow.checarDemanda', vscode.Uri.file(path.join(EX, 'demanda-modelo')));
  assert.deepStrictEqual(itens, await api.checarDemanda(path.join(EX, 'demanda-modelo')));
  assert.ok(!itens.some((i) => i.nivel === 'erro'));
});

// O clique com o botão direito no Explorer chama o comando com o item e a lista dos selecionados. As janelas
// do VS Code são respondidas aqui, na ordem; uma mensagem de erro da extensão derruba o teste.
async function peloExplorer(comando, uri, ...respostas) {
  const nomes = ['showQuickPick', 'showInputBox', 'showSaveDialog', 'showOpenDialog', 'showErrorMessage', 'showInformationMessage'];
  const originais = nomes.map((k) => vscode.window[k]);
  const erros = [];
  const responder = (tipo) => async (...args) => {
    const r = respostas.shift();
    assert.ok(r && r[0] === tipo, `esperava ${r ? r[0] : 'nada'}, veio ${tipo}`);
    return r[1](...args);
  };
  nomes.slice(0, 4).forEach((k) => { vscode.window[k] = responder(k); });
  vscode.window.showErrorMessage = async (m) => { erros.push(m); };
  vscode.window.showInformationMessage = async () => undefined;
  try {
    const r = await vscode.commands.executeCommand(comando, uri, [uri]);
    assert.deepStrictEqual(erros, []);
    assert.strictEqual(respostas.length, 0, 'sobrou resposta preparada');
    return r;
  } finally { nomes.forEach((k, i) => { vscode.window[k] = originais[i]; }); }
}

test('botão direito no Explorer: apply, subbot gerar e nova função perguntam o resto, como na paleta', async () => {
  const saidas = path.join(TRABALHO, 'saidas-explorer');
  fs.mkdirSync(saidas, { recursive: true });
  await abrirFluxo('fluxo-loja.json');
  const salvarEm = (nome) => ['showSaveDialog', () => vscode.Uri.file(path.join(saidas, nome))];
  const primeira = ['showQuickPick', (itens) => itens[0]];
  const a = await peloExplorer('blipflow.aplicarOps', vscode.Uri.file(path.join(EX, 'ops', 'alteracao-loja.ops.json')), primeira, salvarEm('aplicado.json'));
  assert.strictEqual(a.relatorio.length, 5);
  assert.ok(fs.existsSync(path.join(saidas, 'aplicado.json')));
  const s = await peloExplorer('blipflow.gerarSubbot', vscode.Uri.file(path.join(EX, 'subbot', 'loja.subbot.json')), ['showQuickPick', (itens) => { assert.strictEqual(itens[0].label, 'Sem modelo'); return itens[0]; }], salvarEm('subbot.json'));
  assert.deepStrictEqual([s.erros, s.roteiroOk], [0, true]);
  assert.ok(fs.existsSync(path.join(saidas, 'subbot.json')));
  // Uma pasta com o jsconfig.json de até a 0.7.0, que o VS Code marca com erro: a função nova o atualiza.
  const pasta = path.join(saidas, 'biblioteca');
  fs.mkdirSync(pasta);
  const antigo = { compilerOptions: { target: 'es5', lib: ['es5'], checkJs: false, allowJs: true, noEmit: true, types: [] }, include: ['*.js'] };
  fs.writeFileSync(path.join(pasta, 'jsconfig.json'), JSON.stringify(antigo, null, 2) + '\n');
  const texto = (t) => ['showInputBox', () => t];
  const f = await peloExplorer('blipflow.novaFuncaoBiblioteca', vscode.Uri.file(pasta), texto('despedida'), texto('nome'), texto('Até logo com o nome'), ['showQuickPick', (itens) => itens[0]]);
  assert.strictEqual(f.fsPath, vscode.Uri.file(path.join(pasta, 'despedida.js')).fsPath);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(pasta, 'biblioteca.json'), 'utf8')).funcoes, [{ chave: 'despedida', descricao: 'Até logo com o nome', entradas: ['nome'] }]);
  const novo = JSON.parse(fs.readFileSync(path.join(pasta, 'jsconfig.json'), 'utf8')).compilerOptions;
  assert.deepStrictEqual([novo.target, novo.lib], ['es2015', ['es5']]);
});

test('migrar: especificação e roteiro de antes da 0.4.1 no formato novo, só com a gravação confirmada', async () => {
  // Em migrar/dados/, os caminhos ../../examples da cópia continuam valendo.
  const d = path.join(TRABALHO, 'migrar', 'dados');
  fs.mkdirSync(d, { recursive: true });
  for (const n of ['loja-0.4.0.subbot.json', 'loja-0.4.0.roteiro.json']) fs.copyFileSync(path.join(process.env.BLIPFLOW_REPO, 'test', 'dados', n), path.join(d, n));
  const spec = vscode.Uri.file(path.join(d, 'loja-0.4.0.subbot.json'));
  const antes = fs.readFileSync(spec.fsPath, 'utf8');
  const nao = await vscode.commands.executeCommand('blipflow.migrar', spec, false);
  assert.ok(nao.plano.ok && nao.plano.mudou, nao.plano.problemas.join('; '));
  assert.deepStrictEqual(nao.gravados, []);
  assert.strictEqual(fs.readFileSync(spec.fsPath, 'utf8'), antes);
  const cli = await api.migrar(spec.fsPath);
  assert.deepStrictEqual(nao.plano.arquivos.map((a) => a.depois), cli.arquivos.map((a) => a.depois));
  const sim = await vscode.commands.executeCommand('blipflow.migrar', spec, true);
  assert.strictEqual(sim.gravados.length, 2);
  assert.strictEqual(JSON.parse(fs.readFileSync(spec.fsPath, 'utf8')).inicio, 'Abertura');
  const s = await vscode.commands.executeCommand('blipflow.gerarSubbot', spec, vscode.Uri.file(path.join(d, 'loja.fluxo.json')), null);
  assert.deepStrictEqual([s.erros, s.roteiroOk], [0, true]);
  const outra = await vscode.commands.executeCommand('blipflow.migrar', spec, true);
  assert.ok(!outra.plano.mudou && !outra.gravados.length);
});

test('variáveis: quem grava e quem lê na árvore, e o nome trocado no fluxo, no roteiro e no script aberto', async () => {
  const d = path.join(TRABALHO, 'variaveis');
  // Os exemplos do repositório: outros testes mexem na cópia de TRABALHO e criam roteiros nela.
  fs.cpSync(path.join(process.env.BLIPFLOW_REPO, 'examples'), d, { recursive: true });
  const fluxo = vscode.Uri.file(path.join(d, 'fluxo-loja.json')); const roteiro = path.join(d, 'conversas', 'loja.roteiro.json');
  const doc = await vscode.workspace.openTextDocument(fluxo);
  await vscode.window.showTextDocument(doc, { preview: false });
  await esperar('a árvore mostrar a cópia', () => ext.arvore.uri && ext.arvore.uri.fsPath === fluxo.fsPath && ext.arvore.modelo);

  const item = await vscode.commands.executeCommand('blipflow.usosDaVariavel', 'respostaMenu');
  assert.strictEqual(ext.arvore.getTreeItem(item).description, '1 grava · 1 lê');
  const usos = ext.arvore.getChildren(item);
  assert.deepStrictEqual(usos.map((u) => `${rotulo(ext.arvore.getTreeItem(u))} | ${ext.arvore.getTreeItem(u).description}`), [
    'resposta do usuário | grava · [INPUT] Menu principal',
    'ação ao sair "Normalizar opção", entrada do script | lê · [INPUT] Menu principal',
  ]);
  await vscode.commands.executeCommand('blipflow.irPara', usos[0]);
  const ed = vscode.window.activeTextEditor;
  assert.strictEqual(ed.document.getText(ed.selection), 'respostaMenu');
  assert.match(ed.document.lineAt(ed.selection.start.line).text, /"variable": "respostaMenu"/);

  // Um script do fluxo aberto à parte continua ligado a ele depois da troca.
  const script = await abrirScript(/^Validar pedido$/);
  const antes = [fs.readFileSync(fluxo.fsPath, 'utf8'), fs.readFileSync(roteiro, 'utf8')];
  const nao = await vscode.commands.executeCommand('blipflow.renomearVariavel', { arquivo: fluxo, de: 'numeroPedido', para: 'codigoPedido', confirmar: false });
  assert.ok(nao.plano.ok, nao.plano.problemas.join('; '));
  assert.deepStrictEqual(nao.gravados, []);
  assert.deepStrictEqual([fs.readFileSync(fluxo.fsPath, 'utf8'), fs.readFileSync(roteiro, 'utf8')], antes);
  const cli = await api.renomearVariavel({ arquivos: [fluxo.fsPath], de: 'numeroPedido', para: 'codigoPedido' });
  assert.deepStrictEqual(nao.plano.arquivos.map((a) => a.depois), cli.arquivos.map((a) => a.depois));
  assert.ok(cli.conferencia.some((c) => /6 cenários com o mesmo resultado/.test(c)), cli.conferencia.join('; '));

  const sim = await vscode.commands.executeCommand('blipflow.renomearVariavel', { arquivo: fluxo, de: 'numeroPedido', para: 'codigoPedido', confirmar: true });
  assert.strictEqual(sim.gravados.length, 2);
  assert.strictEqual(fs.readFileSync(fluxo.fsPath, 'utf8'), cli.arquivos[0].depois);
  await esperar('a árvore com o nome novo', () => ext.arvore.modelo.variaveis.some((v) => v.nome === 'codigoPedido') && !ext.arvore.modelo.variaveis.some((v) => v.nome === 'numeroPedido'));
  assert.deepStrictEqual(ext.espelhos.meta(script.document.uri).entradas, ['codigoPedido']);

  // Um nome que já existe não junta as duas variáveis sem o aceite.
  const existe = await vscode.commands.executeCommand('blipflow.renomearVariavel', { arquivo: fluxo, de: 'codigoPedido', para: 'opcaoMenu', confirmar: true });
  assert.deepStrictEqual(existe.gravados, []);
  assert.ok(existe.plano.existentes.length > 0);
});

test('preparar release: versão nova nos arquivos da extensão, só com a gravação confirmada', async () => {
  // Uma cópia dos arquivos de verdade, com uma versão pendente no CHANGELOG; o repositório não é tocado.
  const pasta = path.join(TRABALHO, 'release', 'vscode');
  fs.mkdirSync(pasta, { recursive: true });
  for (const n of ['package.json', 'package-lock.json', 'conferir-release.js']) fs.copyFileSync(path.join(process.env.BLIPFLOW_REPO, 'vscode', n), path.join(pasta, n));
  const atual = JSON.parse(fs.readFileSync(path.join(pasta, 'package.json'), 'utf8')).version;
  fs.writeFileSync(path.join(pasta, 'CHANGELOG.md'), `# Mudanças\n\n## Não lançada\n\nNovidade.\n\n## ${atual} (01/01/2026)\n\nAnterior.\n`);
  const ler = () => ['package.json', 'package-lock.json', 'CHANGELOG.md'].map((n) => fs.readFileSync(path.join(pasta, n), 'utf8'));
  const antes = ler();
  const opcoes = { pasta, versao: 'major', data: '02/01/2026' };
  const nao = await vscode.commands.executeCommand('blipflow.prepararRelease', { ...opcoes, confirmar: false });
  assert.ok(nao.plano.ok && nao.plano.mudou, nao.plano.problemas.join('; '));
  assert.deepStrictEqual(nao.gravados, []);
  assert.deepStrictEqual(ler(), antes);
  // Com o CHANGELOG alterado e não salvo no editor, não grava.
  const doc = await vscode.workspace.openTextDocument(path.join(pasta, 'CHANGELOG.md'));
  const ed = await vscode.window.showTextDocument(doc);
  await ed.edit((e) => e.insert(new vscode.Position(4, 0), 'Outra. '));
  assert.strictEqual(await vscode.commands.executeCommand('blipflow.prepararRelease', { ...opcoes, confirmar: true }), undefined);
  assert.deepStrictEqual(ler(), antes);
  await doc.save();
  const sim = await vscode.commands.executeCommand('blipflow.prepararRelease', { ...opcoes, confirmar: true });
  assert.strictEqual(sim.gravados.length, 3);
  const [pacote, lock, changelog] = ler();
  assert.strictEqual(JSON.parse(pacote).version, sim.plano.versao);
  assert.strictEqual(JSON.parse(lock).packages[''].version, sim.plano.versao);
  assert.ok(changelog.includes(`## ${sim.plano.versao} (02/01/2026)`) && changelog.includes('Outra. Novidade.'));
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
});

test('correção rápida do .match() no script aberto à parte', async () => {
  await abrirFluxo('loja-match.json', 'fluxo-loja.json');
  const ed = await abrirScript(/^Validar pedido$/);
  const fim = ed.document.lineAt(ed.document.lineCount - 1).range.end;
  await ed.edit((e) => e.insert(fim, 'var m = numero.match(/^PED(\\d+)$/);\n'));
  const linha = fim.line;
  const d = await esperar('o achado do .match', () => vscode.languages.getDiagnostics(ed.document.uri).find((x) => x.code === 'match' && x.range.start.line === linha));
  const acoes = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', ed.document.uri, d.range, vscode.CodeActionKind.QuickFix.value);
  const exec = acoes.find((a) => /RegExp\.exec/.test(a.title));
  assert.ok(exec, acoes.map((a) => a.title).join(' | '));
  assert.ok(exec.isPreferred);
  await vscode.workspace.applyEdit(exec.edit);
  assert.strictEqual(ed.document.lineAt(linha).text, 'var m = /^PED(\\d+)$/.exec(numero);');
  await esperar('o achado sumir', () => !vscode.languages.getDiagnostics(ed.document.uri).some((x) => x.code === 'match'));
  await tirarPrint('script');
  await desfazer(ed.document);
});

test('fase 3: chave no cofre, doctor, pull, backup, Recursos e push com confirmação, contra o simulador', async () => {
  const { criarSimulador } = require(path.join(process.env.BLIPFLOW_REPO, 'examples', 'simulador', 'simulador-blip.js'));
  const publicado = JSON.parse(fs.readFileSync(path.join(EX, 'fluxo-loja.json'), 'utf8'));
  const sets = [];
  const sim = criarSimulador({ publicado, recursos: { saudacao: 'Olá!' }, log: (m) => { if (/\] set /.test(m)) sets.push(m); } });
  await new Promise((r) => sim.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${sim.address().port}/commands`;
  const botsJson = path.join(TRABALHO, 'bots.json');
  fs.writeFileSync(botsJson, JSON.stringify({ bots: {
    'loja-dev': { id: 'lojaexemplodev', ambiente: 'dev' }, 'loja-hmg': { id: 'lojaexemplohmg', ambiente: 'hmg' }, 'loja-prd': { id: 'lojaexemploprd', ambiente: 'prd' },
  } }, null, 2));
  const c = ext.conexao;
  // Respostas na ordem em que a extensão pergunta; cada uma recebe a pergunta e confere o que precisar.
  const fila = [];
  const responder = (tipo) => async (...args) => {
    const r = fila.shift();
    assert.ok(r, `pergunta sem resposta preparada: ${tipo} ${JSON.stringify(args[0] && (args[0].title || args[0].placeHolder || args[0])).slice(0, 120)}`);
    assert.strictEqual(r.tipo, tipo, `esperava ${r.tipo}, veio ${tipo}`);
    return r.fn(...args);
  };
  c.usarInteracao({ escolher: responder('escolher'), escrever: responder('escrever'), confirmar: responder('confirmar') });
  const resp = (tipo, fn) => fila.push({ tipo, fn });
  const contexto = async (nome) => (await c.getTreeItem((await c.getChildren()).find((i) => i.nome === nome))).contextValue;
  const credDe = (id, chave) => 'Key ' + Buffer.from(`${id}:${chave}`).toString('base64');
  try {
    await esperar('os bots na visão', async () => (await c.getChildren()).length === 3);
    assert.strictEqual(await contexto('loja-dev'), 'bot.dev.sem');

    // Chaves: a validação recusa a chave de outro bot e o http fora da máquina; a chave vai para o cofre.
    for (const [nome, id] of [['loja-dev', 'lojaexemplodev'], ['loja-hmg', 'lojaexemplohmg'], ['loja-prd', 'lojaexemploprd']]) {
      resp('escrever', (o) => { assert.ok(o.password); assert.match(o.validateInput(credDe('outrobot', 'x')), /é do bot "outrobot"/); return `segredo-${nome}`; });
      resp('escrever', (o) => { assert.match(o.validateInput('http://exemplo.com/commands'), /https/); return url; });
      resp('confirmar', (titulo, texto, botao) => { assert.match(titulo, /endereço desta máquina/); return botao; }); // chave que não é do simulador
      assert.strictEqual(await c.adicionarChave(nome), true);
      assert.deepStrictEqual(await c.credencial({ id, ambiente: 'dev' }), { auth: credDe(id, `segredo-${nome}`), url });
    }
    assert.strictEqual(await contexto('loja-dev'), 'bot.dev.com');
    assert.strictEqual(await contexto('loja-prd'), 'bot.prd.com');

    const doc = await c.doctor();
    assert.deepStrictEqual(doc, { erros: 0, avisos: 0 }, c.relatorios.at(-1));
    assert.match(c.relatorios.at(-1), /chave no cofre do VS Code, do bot "lojaexemplohmg"/);

    // pull do rascunho: o mesmo arquivo do CLI, aberto na árvore.
    const base = path.join(TRABALHO, 'fluxos-baixados', 'lojaexemplodev_fluxo_rascunho_teste.json');
    assert.strictEqual(await c.pull('loja-dev', { tipo: 'rascunho', parte: 'fluxo', arquivo: base, recursos: false }), base);
    assert.ok(!fs.existsSync(path.join(TRABALHO, 'conversa-preparada')), 'sem os Recursos, só o fluxo');
    assert.strictEqual(fs.readFileSync(base, 'utf8'), JSON.stringify(publicado, null, 2));
    await esperar('a árvore mostrar o pull', () => ext.arvore.uri && ext.arvore.uri.fsPath === vscode.Uri.file(base).fsPath);

    // O indicador do rascunho: igual logo depois do pull; mudou quando o Builder grava outra coisa; o clique
    // mostra as diferenças; de volta ao que era, igual de novo.
    const ind = ext.rascunho;
    const situacao = () => ind.mostrado && ind.mostrado.nome === 'loja-dev' && ind.mostrado.estado.situacao;
    await esperar('o indicador igual depois do pull', () => situacao() === 'igual');
    const doBuilder = JSON.parse(JSON.stringify(publicado));
    Object.values(doBuilder)[0].$title = 'Mudado no Builder';
    sim.dados.set('/buckets/blip_portal:builder_working_flow', doBuilder);
    assert.strictEqual((await ind.conferir()).situacao, 'mudou');
    assert.deepStrictEqual([ind.mostrado.barra, ind.mostrado.alerta], ['$(warning) loja-dev: rascunho mudou (1 bloco)', true]);
    resp('escolher', (itens, o) => { assert.match(o.placeHolder, /mudou no Builder depois do último pull/); assert.match(itens[0].label, /Ver diferenças/); return itens[0]; });
    await vscode.commands.executeCommand('blipflow.rascunhoNoBuilder');
    assert.ok(fs.readdirSync(path.join(TRABALHO, 'backups')).some((f) => /_rascunho-depois-do-pull_/.test(f)));
    sim.dados.set('/buckets/blip_portal:builder_working_flow', publicado);
    assert.strictEqual((await ind.conferir()).situacao, 'igual');
    // Com outra atualização no meio, quem pediu a primeira só segue com a barra já redesenhada.
    ind.mostrado = null;
    const primeira = ind.atualizar();
    ind.atualizar();
    await primeira;
    assert.strictEqual(situacao(), 'igual');

    const pastaBackup = await c.backup('loja-dev', { pasta: path.join(TRABALHO, 'backups', 'teste_completo') });
    assert.ok(fs.existsSync(path.join(pastaBackup, 'manifesto.json')));
    assert.strictEqual(await c.verificarBackup(vscode.Uri.file(pastaBackup)), 0);
    const pastaRec = await c.recursosPull('loja-dev', { pasta: path.join(TRABALHO, 'recursos-baixados', 'teste') });
    assert.strictEqual(fs.readFileSync(path.join(pastaRec, 'saudacao.txt'), 'utf8'), 'Olá!\n');

    // Recurso que falta na conversa: o cartão indica a pasta que acabou de ser baixada, e também baixa do bot.
    const comRecurso = JSON.parse(fs.readFileSync(base, 'utf8'));
    const raizDoFluxo = Object.values(comRecurso).find((x) => x && x.root);
    raizDoFluxo.$enteringCustomActions = [{ $id: 'le-recurso', type: 'ExecuteScript', $title: 'Ler saudação', conditions: [], settings: { function: 'run', source: 'function run() { return "{{resource.saudacao}}"; }', inputVariables: [], outputVariable: 'saudacao' } }];
    const doBot = path.join(TRABALHO, 'conversa-hmg', `${JSON.parse(fs.readFileSync(path.join(TRABALHO, 'bots.json'), 'utf8')).bots['loja-dev'].id}_fluxo_rascunho_teste.json`);
    fs.mkdirSync(path.dirname(doBot), { recursive: true }); fs.writeFileSync(doBot, JSON.stringify(comRecurso, null, 2));
    for (const acao of [{ tipo: 'usarPasta', indice: 0 }, { tipo: 'baixarRecursos', bot: 'loja-dev' }]) {
      const painel = await ext.abrirConversa(vscode.Uri.file(doBot));
      // O que falta aparece antes da primeira mensagem, e a conversa só começa com um clique.
      assert.strictEqual(painel.ultimo.passos.length, 0);
      assert.deepStrictEqual(painel.lista.itens.filter((x) => x.marca === 'para').map((x) => x.nome), ['saudacao', 'lojaOpcoesMenu', 'lojaFormatoPedido']);
      if (acao.tipo === 'usarPasta') await tirarPrint('preparar-conversa');
      await painel.receber({ tipo: 'assimMesmo' });
      const parada = await esperar('a conversa parar no Recurso', () => (painel.ultimo && painel.ultimo.recursosAusentes ? painel.ultimo : null));
      assert.strictEqual(parada.fim.motivo, 'erro-script');
      assert.deepStrictEqual(parada.recursosAusentes.faltam.filter((x) => x.parou).map((x) => x.nome), ['saudacao']);
      assert.strictEqual(path.relative(pastaRec, parada.recursosAusentes.outras[0].pasta), '');
      assert.strictEqual(parada.recursosAusentes.bots[0].nome, 'loja-dev');
      if (acao.tipo === 'usarPasta') await tirarPrint('recurso-ausente');
      const seguiu = await painel.receber(acao);
      assert.strictEqual(seguiu.variaveis.saudacao, 'Olá!', JSON.stringify(seguiu.fim));
      painel.painel.dispose();
    }
    // Preparar conversa: baixa do bot o que o fluxo usa, e a conversa acha tudo sozinha, agora e ao reabrir. Dois
    // Recursos não existem em bot nenhum: não há o que perguntar, e o relatório diz.
    const aPreparar = await ext.abrirConversa(vscode.Uri.file(doBot));
    const preparado = path.join(TRABALHO, 'conversa-preparada', 'lojaexemplodev');
    await aPreparar.receber({ tipo: 'preparar' });
    assert.deepStrictEqual(aPreparar.lista.itens.filter((x) => x.marca === 'para').map((x) => x.nome), ['lojaOpcoesMenu', 'lojaFormatoPedido'], c.relatorios.at(-1));
    assert.strictEqual((await aPreparar.receber({ tipo: 'assimMesmo' })).variaveis.saudacao, 'Olá!', c.relatorios.at(-1));
    assert.ok(fs.existsSync(path.join(preparado, 'recursos', 'saudacao.txt')) && fs.existsSync(path.join(preparado, '..', '.gitignore')));
    assert.match(c.relatorios.at(-1), /^preparar conversa loja-dev\nLido de loja-dev \(DEV\)\. Nada foi gravado no Blip\./);
    aPreparar.painel.dispose();
    const reaberto = await ext.abrirConversa(vscode.Uri.file(doBot));
    assert.strictEqual((await reaberto.receber({ tipo: 'assimMesmo' })).variaveis.saudacao, 'Olá!');
    reaberto.painel.dispose();
    // Conferir com o bot: nada mudou; depois de mudar um Recurso, só ele é acusado, e Atualizar o troca.
    const aConferir = await ext.abrirConversa(vscode.Uri.file(doBot));
    await aConferir.receber({ tipo: 'conferirBot' });
    const doRecurso = () => aConferir.lista.conferido.mudancas.filter((x) => x.parte === 'recurso').map((x) => `${x.nome} ${x.situacao}`);
    assert.deepStrictEqual(doRecurso(), [], c.relatorios.at(-1));
    const recursoAntes = sim.recursos.get('saudacao');
    sim.recursos.set('saudacao', { tipo: 'text/plain', valor: 'Oi, mudei!' });
    await aConferir.receber({ tipo: 'conferirBot' });
    assert.deepStrictEqual(doRecurso(), ['saudacao mudou'], c.relatorios.at(-1));
    await aConferir.receber({ tipo: 'atualizarPreparo' });
    assert.strictEqual((await aConferir.receber({ tipo: 'assimMesmo' })).variaveis.saudacao, 'Oi, mudei!', c.relatorios.at(-1));
    sim.recursos.set('saudacao', recursoAntes);
    aConferir.painel.dispose();
    // O que não se baixa: Preencher abre o arquivo no item, e salvar no editor refaz a conversa aberta.
    const comVariavel = JSON.parse(JSON.stringify(comRecurso));
    Object.values(comVariavel).find((x) => x && x.root).$enteringCustomActions.push({ $id: 'usa-fora', type: 'SetVariable', $title: 'Copiar cidade', conditions: [], settings: { variable: 'copia', value: '{{cidadeDeFora}}' } });
    fs.writeFileSync(doBot, JSON.stringify(comVariavel, null, 2));
    const aPreencher = await ext.abrirConversa(vscode.Uri.file(doBot));
    const item = aPreencher.lista.itens.findIndex((x) => x.nome === 'cidadeDeFora');
    assert.deepStrictEqual(aPreencher.lista.itens[item].preencher, { arquivo: 'valores.json', caminho: null }, 'o fluxo mudou depois do preparo');
    await aPreencher.receber({ tipo: 'preencher', indice: item });
    const edValores = vscode.window.activeTextEditor;
    assert.strictEqual(edValores.document.uri.fsPath.toLowerCase(), path.join(preparado, 'valores.json').toLowerCase());
    assert.match(edValores.document.getText(edValores.selection), /cidadeDeFora/);
    await aPreencher.receber({ tipo: 'assimMesmo' });
    const texto = edValores.document.getText(); const pos = texto.indexOf('""', texto.indexOf('"cidadeDeFora"')) + 1;
    await edValores.edit((b) => b.insert(edValores.document.positionAt(pos), 'Vitória'));
    await edValores.document.save();
    await esperar('a conversa usar o valor salvo', () => aPreencher.ultimo.variaveis.copia === 'Vitória');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    aPreencher.painel.dispose();
    // Conversar com o destino: a conversa que vai para um bot já preparado (aqui, ele mesmo, pelo id) segue numa conversa nova.
    const vaiEmbora = JSON.parse(JSON.stringify(comRecurso)); const raizDela = Object.values(vaiEmbora).find((x) => x && x.root); const seguinte = vaiEmbora[raizDela.$defaultOutput.stateId];
    raizDela.$enteringCustomActions = [];
    seguinte.$enteringCustomActions = [{ $id: 'vai-embora', type: 'Redirect', $title: 'Ir ao outro bot', conditions: [], settings: { address: 'lojaexemplodev@msging.net', context: { type: 'text/plain', value: 'vim de lá' } } }];
    fs.writeFileSync(doBot, JSON.stringify(vaiEmbora, null, 2));
    const deSaida = await ext.abrirConversa(vscode.Uri.file(doBot));
    await deSaida.receber({ tipo: 'assimMesmo' });
    const saiu = await deSaida.receber({ tipo: 'enviar', texto: 'oi' });
    assert.strictEqual(saiu.fim.motivo, 'redirect', JSON.stringify(saiu.fim));
    const chegou = await deSaida.receber({ tipo: 'destino' });
    assert.deepStrictEqual(chegou && chegou.respostas, ['vim de lá'], c.relatorios.at(-1));
    assert.strictEqual(ext.conversa(), deSaida, 'no mesmo painel');
    await deSaida.receber({ tipo: 'desfazer' });
    assert.deepStrictEqual([deSaida.trechos.length, deSaida.sessao.respostas], [0, []], 'desfazer volta ao bot de antes');
    ext.conversa().painel.dispose();
    fs.writeFileSync(doBot, JSON.stringify(comVariavel, null, 2));
    fs.rmSync(path.join(preparado, '..'), { recursive: true, maxRetries: 10, retryDelay: 100 }); // o Windows pode segurar a pasta por instantes
    // Baixar o fluxo traz junto os Recursos que ele usa, sem perguntar nada.
    sim.recursos.set('lojaOpcoesMenu', { tipo: 'application/json', valor: { 1: 'horarios' } });
    const comTudo = path.join(TRABALHO, 'fluxos-baixados', 'lojaexemplodev_fluxo_rascunho_com-recursos.json');
    assert.strictEqual(await c.pull('loja-dev', { tipo: 'rascunho', parte: 'fluxo', arquivo: comTudo }), comTudo);
    assert.ok(fs.existsSync(path.join(preparado, 'recursos', 'lojaOpcoesMenu.json')), c.relatorios.at(-1));
    assert.match(c.relatorios.at(-1), /"lojaFormatoPedido": procurei/);
    sim.recursos.delete('lojaOpcoesMenu'); fs.unlinkSync(comTudo);
    fs.rmSync(path.join(preparado, '..'), { recursive: true, maxRetries: 10, retryDelay: 100 });
    // O painel volta ao fluxo de antes, que é o da árvore nos testes seguintes.
    await vscode.window.showTextDocument(vscode.Uri.file(base));
    assert.strictEqual(sets.length, 0, 'ler não grava nada');

    // push no DEV: cancelado na confirmação não grava; confirmado grava com backup.
    const fluxo = JSON.parse(fs.readFileSync(base, 'utf8'));
    const id = Object.keys(fluxo).find((k) => fluxo[k] && fluxo[k].$title === 'Horários');
    fluxo[id].$title = 'Horários de atendimento';
    const editado = path.join(TRABALHO, 'editado.json');
    fs.writeFileSync(editado, JSON.stringify(fluxo, null, 2));
    resp('confirmar', () => undefined);
    assert.deepStrictEqual(await c.push('loja-dev', { fluxo: editado, base }), { gravado: false });
    assert.strictEqual(sets.length, 0);
    resp('confirmar', (m, d, ...botoes) => {
      assert.match(m, /Gravar editado\.json no rascunho de loja-dev \(DEV\)\?/); assert.match(d, /1 alterado/); assert.deepStrictEqual(botoes, ['Gravar no rascunho']);
      assert.match(d, /Feche ou recarregue \(F5\) as abas do Builder de loja-dev abertas antes de agora: .* relido por 10 min/);
      return botoes[0];
    });
    c.intervaloDaVigiaMs = 100;
    const g = await c.push('loja-dev', { fluxo: editado, base });
    assert.strictEqual(g.gravado, true, c.relatorios.at(-1));
    assert.ok(fs.existsSync(g.backup));
    assert.strictEqual(sets.length, 1);
    assert.match(c.relatorios.at(-1), /Recarregue \(F5\) as abas do Builder deste bot/);

    // Depois do push, a vigia relê o rascunho; uma aba antiga do Builder que salva por cima é avisada.
    const vigia = c.vigiaDe('lojaexemplodev');
    assert.ok(vigia, 'a vigia começou');
    await esperar('o indicador dar lugar à vigia', () => ind.mostrado === null);
    const URI_FLUXO = '/buckets/blip_portal:builder_working_flow';
    const abaAntiga = JSON.parse(JSON.stringify(publicado));
    abaAntiga[id].$position = { left: '999px', top: '999px' };
    sim.dados.set(URI_FLUXO, abaAntiga);
    const v = await vigia;
    assert.strictEqual(v.estado, 'desfeito', c.relatorios.at(-1));
    assert.deepStrictEqual(v.desfeitas.map((x) => `${x.bloco}: ${x.campo}`), ['Horários de atendimento: $title']);
    assert.match(c.relatorios.at(-1), /^conferir-push loja-dev\n.*\n✗ 1 mudança\(s\) do push voltaram ao que eram antes dele/);
    assert.strictEqual(c.vigiaDe('lojaexemplodev'), undefined, 'a vigia acabou');
    await esperar('o indicador com o que a vigia leu', () => situacao() === 'desfeito');
    // Ver diferenças: o rascunho relido vai para backups/, ao lado da cópia do enviado.
    const relido = await c.verDiferencasDoPush({ tipo: 'bot', nome: 'loja-dev', bot: { id: 'lojaexemplodev', ambiente: 'dev' } }, v);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(relido, 'utf8')), abaAntiga);
    // O comando "Conferir o último push" lê de novo; com o enviado de volta, confere.
    assert.strictEqual((await c.conferirPush('loja-dev')).estado, 'desfeito');
    sim.dados.set(URI_FLUXO, JSON.parse(fs.readFileSync(editado, 'utf8')));
    assert.strictEqual((await c.conferirPush('loja-dev')).estado, 'confere');
    // A barra mostra o que o comando leu, sem esperar a próxima leitura dela.
    await esperar('o indicador igual depois de conferir', () => situacao() === 'igual');
    sim.dados.set(URI_FLUXO, abaAntiga);
    assert.strictEqual((await c.conferirPush('loja-dev')).estado, 'desfeito');
    await esperar('o indicador com o push desfeito que o comando leu', () => situacao() === 'desfeito', 5000);
    sim.dados.set(URI_FLUXO, JSON.parse(fs.readFileSync(editado, 'utf8')));
    assert.strictEqual((await c.conferirPush('loja-dev')).estado, 'confere');
    assert.strictEqual(sets.length, 1, 'conferir só lê');

    // Desfazer o último push: cancelado não grava; com o rascunho mexido depois, recusa sem perguntar;
    // confirmado, volta ao de antes, e repetir não refaz o push.
    resp('confirmar', () => undefined);
    assert.deepStrictEqual(await c.desfazerPush('loja-dev'), { estado: 'pronto', gravado: false });
    sim.dados.set(URI_FLUXO, abaAntiga);
    assert.deepStrictEqual(await c.desfazerPush('loja-dev'), { estado: 'mudou-depois', gravado: false });
    assert.match(c.relatorios.at(-1), /^desfazer-push loja-dev\n.*\n✗ Não desfeito: alguém mexeu no rascunho depois do push/);
    sim.dados.set(URI_FLUXO, JSON.parse(fs.readFileSync(editado, 'utf8')));
    assert.strictEqual(sets.length, 1);
    resp('confirmar', (m, d, ...botoes) => {
      assert.match(m, /Desfazer o último push no rascunho de loja-dev \(DEV\)\?/); assert.match(d, /1 alterado/); assert.deepStrictEqual(botoes, ['Desfazer o push']);
      return botoes[0];
    });
    const volta = await c.desfazerPush('loja-dev');
    assert.strictEqual(volta.gravado, true, c.relatorios.at(-1));
    assert.ok(fs.existsSync(volta.backup));
    assert.deepStrictEqual(sim.dados.get(URI_FLUXO), publicado);
    assert.strictEqual(sets.length, 2);
    assert.ok(c.vigiaDe('lojaexemplodev'), 'a vigia acompanha a volta');
    assert.strictEqual(c.pararVigia(), 1);
    assert.deepStrictEqual(await c.desfazerPush('loja-dev'), { estado: 'ja-e-volta', gravado: false });
    // Para o resto do teste, o rascunho com o que tinha sido enviado.
    sim.dados.set(URI_FLUXO, JSON.parse(fs.readFileSync(editado, 'utf8')));

    // push no HMG sobre o rascunho não publicado: pergunta antes, confirma e pede o nome do bot.
    fluxo[id].$title = 'Horários (HMG)';
    const editado2 = path.join(TRABALHO, 'editado2.json');
    fs.writeFileSync(editado2, JSON.stringify(fluxo, null, 2));
    resp('confirmar', (m, d, ...botoes) => { assert.match(m, /não publicadas/); return botoes[0]; });
    resp('confirmar', (m, d, ...botoes) => botoes[0]);
    resp('escrever', (o) => { assert.match(o.validateInput('loja'), /digite exatamente loja-hmg/); return 'loja-hmg'; });
    assert.strictEqual((await c.push('loja-hmg', { fluxo: editado2, base: editado })).gravado, true, c.relatorios.at(-1));
    assert.strictEqual(sets.length, 3);
    assert.ok(c.vigiaDe('lojaexemplohmg'));
    assert.strictEqual(c.pararVigia(), 1);
    assert.strictEqual(await c.vigiaDe('lojaexemplohmg'), undefined);
    c.intervaloDaVigiaMs = 30000;

    // Bot cadastrado como dev, mas sem DEV nem HMG no nome e no id: a confirmação avisa e pede o nome; sem ele, não grava.
    const semMarca = { tipo: 'bot', nome: 'loja', bot: { id: 'lojaexemplo', ambiente: 'dev' } };
    resp('escrever', () => 'segredo-loja-sem-marca');
    resp('escrever', () => url);
    resp('confirmar', (_t, _x, botao) => botao);
    assert.strictEqual(await c.adicionarChave(semMarca), true);
    resp('confirmar', (m, d, ...botoes) => { assert.match(m, /não publicadas/); return botoes[0]; });
    resp('confirmar', (m, d, ...botoes) => { assert.match(d, /ATENÇÃO: nem o nome "loja" nem o id "lojaexemplo" têm DEV ou HMG/); return botoes[0]; });
    resp('escrever', (o) => { assert.match(o.title, /Conferir o bot antes de gravar: loja/); assert.match(o.validateInput('sim'), /digite exatamente loja/); return undefined; });
    assert.deepStrictEqual(await c.push(semMarca, { fluxo: editado, base: editado2 }), { gravado: false });
    assert.strictEqual(sets.length, 3);

    // PRD: recusado antes de qualquer pergunta ou acesso.
    assert.strictEqual(await c.push('loja-prd', { fluxo: editado2, base: editado }), undefined);
    assert.strictEqual(await c.desfazerPush('loja-prd'), undefined);
    assert.strictEqual(await c.recursosPush('loja-prd', { pasta: pastaRec }), undefined);
    assert.strictEqual(sets.length, 3);

    // recursos push com a pasta do pull.
    fs.writeFileSync(path.join(pastaRec, 'saudacao.txt'), 'Olá, tudo bem?\n');
    resp('confirmar', (m, d, ...botoes) => { assert.match(m, /Gravar 1 Recurso\(s\) em loja-dev/); return botoes[0]; });
    assert.strictEqual((await c.recursosPush('loja-dev', { pasta: pastaRec })).gravado, true, c.relatorios.at(-1));
    assert.strictEqual(sets.length, 4);

    // Ações globais pelo mesmo push: sem pull não grava; com a base, confirma, grava, vigia e desfaz.
    const URI_GLOBAIS = '/buckets/blip_portal:builder_working_global_actions';
    const acao = (i, titulo) => ({ $id: i, type: 'SetVariable', $title: titulo, conditions: [], settings: { variable: i, value: 'x' } });
    const antesG = { $enteringCustomActions: [acao('canal', 'Guardar canal')], $leavingCustomActions: [] };
    sim.dados.set(URI_GLOBAIS, antesG);
    sim.dados.set('/buckets/blip_portal:builder_published_global_actions', antesG);
    const novasG = path.join(TRABALHO, 'novas-globais.json');
    fs.writeFileSync(novasG, JSON.stringify({ ...antesG, $enteringCustomActions: [...antesG.$enteringCustomActions, acao('origem', 'Registrar origem')] }, null, 2));
    const gravados = sets.length;
    assert.deepStrictEqual(await c.push('loja-dev', { fluxo: novasG }), { gravado: false }, 'sem o pull das ações globais não grava');
    assert.strictEqual(sets.length, gravados);
    const baseG = path.join(TRABALHO, 'fluxos-baixados', 'lojaexemplodev_acoes-globais_rascunho_teste.json');
    assert.strictEqual(await c.pull('loja-dev', { tipo: 'rascunho', parte: 'acoes-globais', arquivo: baseG }), baseG);
    resp('confirmar', (m, d, ...botoes) => { assert.match(m, /nas ações globais de loja-dev \(DEV\)\?/); assert.match(d, /1 nova\(s\)/); assert.deepStrictEqual(botoes, ['Gravar no rascunho']); return botoes[0]; });
    c.intervaloDaVigiaMs = 30000;
    assert.strictEqual((await c.push('loja-dev', { fluxo: novasG, base: baseG })).gravado, true, c.relatorios.at(-1));
    assert.strictEqual(sets.length, gravados + 1);
    assert.ok(c.vigiaDe('lojaexemplodev', 'acoes-globais'), 'a vigia das ações globais começou');
    c.pararVigia();
    assert.strictEqual((await c.conferirPush('loja-dev', { parte: 'acoes-globais' })).estado, 'confere');
    // Com push do fluxo e das ações globais registrados, o desfazer pergunta qual.
    resp('escolher', (itens) => itens.find((i) => i.valor === 'acoes-globais'));
    resp('confirmar', (m, d, ...botoes) => { assert.match(m, /nas ações globais de loja-dev/); assert.match(d, /1 sai\(em\)/); return botoes[0]; });
    assert.strictEqual((await c.desfazerPush('loja-dev')).gravado, true, c.relatorios.at(-1));
    assert.deepStrictEqual(sim.dados.get(URI_GLOBAIS), antesG);
    c.pararVigia();

    // Nenhuma chave nos relatórios nem em arquivos da pasta de trabalho.
    // Abrir pelo roteador: o loja-hmg faz de roteador do loja-dev, de um bot PRD e de um que não está no bots.json.
    const ab = ext.abertos; const filhos = (no) => ab.getChildren(no); const abaDe = (arq) => vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((x) => x.input instanceof vscode.TabInputText && x.input.uri.fsPath === vscode.Uri.file(arq).fsPath);
    await vscode.commands.executeCommand('blipflow.abertos.fecharTodos');
    assert.ok(ab.lista.vazia && !ext.arvore.uri, 'fechar todos limpa a árvore');
    const filho = (service, id, isDefault) => ({ service, identity: `${id}@msging.net`, longName: `Bot ${service}`, shortName: service, isDefault });
    sim.dados.set('/configuration/caller', { items: [{ name: 'Application', value: JSON.stringify({ settings: { children: [filho('sac', 'lojaexemploprd'), filho('inicio', 'lojaexemplodev', true), filho('outro', 'botdesconhecido')] } }) }] });
    // Um roteador do bots.json abre sozinho, só com a lista de bots: nada é baixado. O que a pessoa fechou não volta.
    const semRoteador = fs.readFileSync(botsJson, 'utf8'); const comRoteador = JSON.parse(semRoteador); comRoteador.bots['loja-dev'].roteador = 'loja-hmg';
    fs.writeFileSync(botsJson, JSON.stringify(comRoteador));
    const aberto = await esperar('o roteador aberto sozinho', () => ab.lista.roteadores.find((x) => x.nome === 'loja-hmg'));
    assert.deepStrictEqual(aberto.bots.map((x) => x.id), ['lojaexemplodev', 'lojaexemploprd', 'botdesconhecido']);
    await vscode.commands.executeCommand('blipflow.abertos.fechar', (await filhos())[0]);
    await ab.abrirConhecidos();
    assert.deepStrictEqual(await filhos(), [], 'fechado, não volta sozinho');
    fs.writeFileSync(botsJson, semRoteador);
    await esperar('o bots.json de antes', () => !c.lerBots().bots['loja-dev'].roteador);
    await vscode.commands.executeCommand('blipflow.abrirRoteador', 'loja-hmg', { baixar: 'todos' });
    const [rot] = await filhos();
    assert.strictEqual(rot.tipo, 'roteador');
    const [doDev, sem] = await filhos(rot);
    assert.deepStrictEqual([doDev.b.id, sem.tipo, (await filhos(sem)).map((x) => x.acesso.estado)], ['lojaexemplodev', 'sem-acesso', ['prd', 'sem-cadastro']]);
    const baixado = doDev.b.arquivo;
    await esperar('o fluxo padrão na árvore', () => ext.arvore.uri && ext.arvore.uri.fsPath === vscode.Uri.file(baixado).fsPath && abaDe(baixado));
    assert.strictEqual(await contexto('loja-hmg'), 'bot.hmg.com.roteador');
    await vscode.commands.executeCommand('blipflow.abertos.focus');
    await tirarPrint('abertos');
    // Conversar pelo roteador começa no bot padrão dele. A conversa pode esperar um clique, se algo do preparo falta.
    const peloRoteador = await vscode.commands.executeCommand('blipflow.abertos.conversar', rot);
    assert.strictEqual(peloRoteador.fluxo.fsPath, vscode.Uri.file(baixado).fsPath);
    assert.strictEqual(peloRoteador.painel.title, 'Conversa: loja-hmg → loja-dev');
    peloRoteador.painel.dispose();
    // Testar o roteador testa cada fluxo baixado, e o resultado fica ao lado dele até o arquivo mudar.
    const testes = await vscode.commands.executeCommand('blipflow.abertos.testar', rot);
    assert.deepStrictEqual(Object.keys(testes), [baixado]);
    assert.ok(testes[baixado].linhas.some((x) => /estrutura|erro\(s\) no fluxo/.test(x)), testes[baixado].linhas.join());
    assert.ok(ab.getTreeItem((await filhos(rot))[0]).description.includes(testes[baixado].resumo));
    // Ao mesmo tempo, uma pasta de fluxos e um fluxo solto; fechar um deixa os outros, e nenhum arquivo some.
    const pasta = path.join(TRABALHO, 'pasta-de-fluxos'); const naPasta = path.join(pasta, 'um.json'); const solto = path.join(TRABALHO, 'solto.json');
    fs.mkdirSync(pasta, { recursive: true }); for (const arq of [naPasta, solto]) fs.copyFileSync(path.join(EX, 'fluxo-loja.json'), arq);
    await vscode.commands.executeCommand('blipflow.abrirPastaDeFluxos', vscode.Uri.file(pasta));
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(solto), { preview: false });
    await esperar('o fluxo solto na lista', async () => (await filhos()).map((x) => x.tipo).join() === 'roteador,pasta,fluxo');
    // Uma comparação com o fluxo fecha com ele. A do push, aberta acima e com outros arquivos, fica, e ao receber o foco não entra na lista.
    const comparacoes = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((x) => x.input instanceof vscode.TabInputTextDiff).map((x) => x.label);
    await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(solto), vscode.Uri.file(naPasta), 'solto ↔ um', { preview: false });
    await esperar('a comparação aberta', () => comparacoes().includes('solto ↔ um'));
    await vscode.window.showTextDocument(vscode.Uri.file(solto), { preview: false });
    await esperar('o fluxo solto de volta na árvore', () => ext.arvore.uri && ext.arvore.uri.fsPath === vscode.Uri.file(solto).fsPath);
    await vscode.commands.executeCommand('blipflow.abertos.fechar', (await filhos(rot))[0]);
    assert.ok(!abaDe(baixado) && abaDe(solto) && fs.existsSync(baixado), 'só a aba do que foi fechado');
    await vscode.commands.executeCommand('blipflow.fecharFluxo');
    assert.ok(!abaDe(solto) && fs.existsSync(solto));
    assert.ok(!comparacoes().includes('solto ↔ um'), 'a comparação fecha com o fluxo');
    await dormir(1000); // o foco passa para a aba vizinha
    assert.deepStrictEqual((await filhos()).map((x) => x.arquivo ?? x.tipo), ['roteador', 'pasta'], comparacoes().join());
    await vscode.commands.executeCommand('blipflow.abertos.fechar', (await filhos())[0]);
    assert.deepStrictEqual((await filhos()).map((x) => x.tipo), ['pasta']);
    await vscode.commands.executeCommand('blipflow.abertos.fecharTodos');
    assert.ok(ab.lista.vazia && !ext.arvore.uri);
    sim.dados.delete('/configuration/caller');

    const todos = c.relatorios.join('\n');
    for (const nome of ['loja-dev', 'loja-hmg', 'loja-prd']) {
      assert.ok(!todos.includes(`segredo-${nome}`), 'chave num relatório');
      assert.ok(!todos.includes(credDe('lojaexemplodev', 'segredo-loja-dev').slice(4)), 'base64 num relatório');
    }
    const arquivos = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of arquivos(TRABALHO)) assert.ok(!fs.readFileSync(f, 'utf8').includes('segredo-loja'), `chave em ${f}`);

    resp('confirmar', (m, d, ...botoes) => botoes[0]);
    assert.strictEqual(await c.esquecerChave('loja-dev'), 1);
    assert.strictEqual(await contexto('loja-dev'), 'bot.dev.sem');
    assert.strictEqual(fila.length, 0, 'sobrou resposta preparada');
    await vscode.commands.executeCommand('blipflow.bots.focus');
    await tirarPrint('bots');
  } finally {
    fs.rmSync(botsJson, { force: true });
    await new Promise((r) => { sim.close(r); sim.closeAllConnections(); });
  }
});

test('bot do blipflow-simulador: aparece como SIMULADO, sem pergunta a mais, e a chave não vai para fora da máquina', async () => {
  const botsJson = path.join(TRABALHO, 'bots.json');
  const antes = fs.existsSync(botsJson) ? fs.readFileSync(botsJson, 'utf8') : null;
  fs.writeFileSync(botsJson, JSON.stringify({ bots: { ensaio: { id: 'ensaiosimdev', ambiente: 'dev' } } }));
  const c = ext.conexao;
  const fila = [];
  const responder = (tipo) => async (...args) => { const r = fila.shift(); assert.ok(r && r.tipo === tipo, `pergunta inesperada: ${tipo} ${JSON.stringify(args[0]).slice(0, 120)}`); return r.fn(...args); };
  c.usarInteracao({ escolher: responder('escolher'), escrever: responder('escrever'), confirmar: responder('confirmar') });
  const chave = `Key ${Buffer.from('ensaiosimdev:sim-ficticia').toString('base64')}`;
  try {
    await esperar('o bot na visão', async () => (await c.getChildren()).some((i) => i.nome === 'ensaio'));
    fila.push({ tipo: 'escrever', fn: () => chave }, { tipo: 'escrever', fn: () => 'https://contrato.http.msging.net/commands' });
    assert.strictEqual(await c.adicionarChave('ensaio'), false);
    fila.push({ tipo: 'escrever', fn: () => chave }, { tipo: 'escrever', fn: () => 'http://127.0.0.1:1/commands' });
    assert.strictEqual(await c.adicionarChave('ensaio'), true);
    assert.strictEqual(fila.length, 0);
    const item = await c.getTreeItem((await c.getChildren()).find((i) => i.nome === 'ensaio'));
    assert.strictEqual(item.description, 'DEV · SIMULADO · ensaiosimdev');
    assert.ok(c.ehSimulado('ensaiosimdev'));
  } finally {
    if (antes === null) fs.rmSync(botsJson); else fs.writeFileSync(botsJson, antes);
  }
});

test('criar bot no simulador: pergunta nome e ambiente, guarda a chave no cofre e cadastra no bots.json', async () => {
  const chaveDe = (id, segredo) => `Key ${Buffer.from(`${id}:sim-${segredo}`).toString('base64')}`;
  const pedidos = [];
  // O mínimo do blipflow-simulador: a chamada que cria o bot.
  const sim = require('http').createServer((req, res) => {
    let corpo = '';
    req.on('data', (d) => { corpo += d; });
    req.on('end', () => {
      const cmd = JSON.parse(corpo); pedidos.push(cmd);
      res.end(JSON.stringify({ id: cmd.id, status: 'success', resource: { nome: cmd.resource.nome, id: 'sacsimdev', ambiente: cmd.resource.ambiente, authEnv: 'BLIP_AUTH_SAC', chave: chaveDe('sacsimdev', 'nova') } }));
    });
  });
  await new Promise((r) => sim.listen(0, '127.0.0.1', r));
  const botsJson = path.join(TRABALHO, 'bots.json');
  const antes = fs.existsSync(botsJson) ? fs.readFileSync(botsJson, 'utf8') : null;
  fs.writeFileSync(botsJson, JSON.stringify({ bots: { portal: { id: 'portalsimdev', ambiente: 'dev' } } }));
  const c = ext.conexao;
  const fila = [];
  const responder = (tipo) => async (...args) => { const r = fila.shift(); assert.ok(r && r.tipo === tipo, `pergunta inesperada: ${tipo} ${JSON.stringify(args[0]).slice(0, 120)}`); return r.fn(...args); };
  c.usarInteracao({ escolher: responder('escolher'), escrever: responder('escrever'), confirmar: responder('confirmar') });
  try {
    await esperar('o bot na visão', async () => (await c.getChildren()).some((i) => i.nome === 'portal'));
    fila.push({ tipo: 'escrever', fn: () => chaveDe('portalsimdev', 'a') }, { tipo: 'escrever', fn: () => `http://127.0.0.1:${sim.address().port}/commands` });
    assert.strictEqual(await c.adicionarChave('portal'), true);
    fila.push(
      { tipo: 'escrever', fn: (o) => { assert.match(o.validateInput('portal'), /já existe/); return 'sac'; } },
      { tipo: 'escolher', fn: (itens) => itens.find((i) => i.label === 'DEV') },
    );
    await vscode.commands.executeCommand('blipflow.criarBotSimulado');
    assert.strictEqual(fila.length, 0);
    assert.deepStrictEqual(pedidos.map((p) => [p.method, p.uri, p.resource]), [['set', '/simulador/bots', { nome: 'sac', ambiente: 'dev' }]]);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(botsJson, 'utf8')).bots.sac, { id: 'sacsimdev', ambiente: 'dev', authEnv: 'BLIP_AUTH_SAC' });
    const item = await c.getTreeItem((await c.getChildren()).find((i) => i.nome === 'sac'));
    assert.strictEqual(item.description, 'DEV · SIMULADO · sacsimdev');
  } finally {
    sim.close();
    if (antes === null) fs.rmSync(botsJson); else fs.writeFileSync(botsJson, antes);
  }
});

test('cofre: a chave trocada logo depois de outra gravação não volta para a antiga', async () => {
  // O VS Code devolve à janela, uns 200 ms depois, o aviso da primeira gravação, com o valor já trocado. Conta
  // quantas vezes o cofre dele devolveu a antiga; a extensão nunca pode ler a antiga.
  const c = ext.conexao;
  const bot = { id: 'cofreexemplodev', ambiente: 'dev' };
  const cred = (x) => ({ auth: `Key ${Buffer.from(`${bot.id}:ficticia-${x}`).toString('base64')}`, url: 'http://127.0.0.1:1/commands' });
  const intervalos = [0, 100, 120, 140, 160, 180, 200];
  let voltou = 0;
  try {
    for (const [i, ms] of intervalos.entries()) {
      await c.guardar(bot, cred(`antiga-${i}`));
      await dormir(ms);
      await c.guardar(bot, cred(`nova-${i}`));
      let antiga = false;
      for (const fim = Date.now() + 350; Date.now() < fim; await dormir(5)) {
        antiga = antiga || (await c.ctx.secrets.get(`blipflow.bot.${bot.id}`) || '').includes(cred(`antiga-${i}`).auth);
        assert.deepStrictEqual(await c.credencial(bot), cred(`nova-${i}`), `intervalo de ${ms} ms`);
      }
      if (antiga) voltou++;
    }
  } finally { await c.esquecer(bot.id); }
  console.log(`o cofre do VS Code devolveu a chave antiga em ${voltou} de ${intervalos.length} trocas; a extensão, em nenhuma`);
});

test('importar .env com a pasta aberta: atualiza o bots.json e confirma os bots que já existem', async () => {
  assert.strictEqual(ext.conexao.raiz(), ext.conexao.pastaAberta());
  await require('./importar-env')(ext, TRABALHO);
});

test('desenho do fluxo: abre, segue a edição sem salvar e leva o bloco ao JSON e à árvore', async () => {
  const doc = await abrirFluxo('fluxo-desenho.json', 'fluxo-loja.json');
  const painel = await vscode.commands.executeCommand('blipflow.desenharFluxo', doc.uri);
  assert.ok(painel && painel.modelo, 'o painel do desenho');
  assert.strictEqual(ext.desenho(doc.uri), painel);
  assert.strictEqual(painel.modelo.nos.length, 10);
  const horarios = painel.modelo.nos.find((n) => n.titulo === 'Horários');
  assert.deepStrictEqual([horarios.x, horarios.y], [380, 120]);

  // Editar o título no editor (sem salvar) atualiza o desenho.
  const ed = await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
  const i = doc.getText().indexOf('"$title": "Horários"');
  assert.ok(i > 0);
  await ed.edit((e) => e.replace(new vscode.Range(doc.positionAt(i), doc.positionAt(i + '"$title": "Horários"'.length)), '"$title": "Horários de atendimento"'));
  await esperar('o desenho com o título novo', () => painel.modelo.nos.some((n) => n.titulo === 'Horários de atendimento'));

  // Clique duplo num bloco (a mensagem do painel): seleciona o título no JSON e o bloco na árvore.
  await painel.receber({ tipo: 'bloco', id: horarios.id });
  const ativo = await esperar('o editor do fluxo com a seleção', () => {
    const e = vscode.window.activeTextEditor;
    return e && e.document.uri.toString() === doc.uri.toString() && !e.selection.isEmpty ? e : null;
  });
  assert.strictEqual(ativo.document.getText(ativo.selection), '"$title": "Horários de atendimento"');
  await esperar('o bloco selecionado na árvore', () => {
    const sel = ext.arvore.view.selection[0];
    return sel && sel.tipo === 'bloco' && sel.bloco.id === horarios.id;
  });

  // "Mostrar no desenho" a partir da árvore reaproveita o mesmo painel.
  const item = ext.arvore.getChildren(ext.arvore.getChildren()[0]).find((x) => x.bloco && x.bloco.id === horarios.id);
  assert.strictEqual(await vscode.commands.executeCommand('blipflow.mostrarNoDesenho', item), painel);
  assert.strictEqual(painel.selecionado, horarios.id);
  await tirarPrint('desenho');
  await desfazer(doc);
  painel.painel.dispose();
  assert.strictEqual(ext.desenho(doc.uri), null);
});

test('desenho do fluxo: Cobertura marca o que os roteiros não percorrem e mede de novo ao salvar', async () => {
  const doc = await abrirFluxo('fluxo-cobertura.json', 'fluxo-loja.json');
  const roteiro = path.join(EX, 'fluxo-cobertura.roteiro.json');
  const cenario = (nome, ...respostas) => ({ nome, respostas });
  fs.writeFileSync(roteiro, JSON.stringify({ recursos: 'recursos', cenarios: [cenario('horários', 'oi', '1')] }, null, 2));
  const painel = await ext.abrirDesenho(doc.uri);
  const estado = (t) => painel.modelo.nos.find((n) => n.titulo === t).cobertura;
  assert.strictEqual(estado('Horários'), null);
  await painel.receber({ tipo: 'cobertura' });
  assert.ok(painel.medicao, 'a medição');
  assert.deepStrictEqual(painel.medicao.roteiros.map((r) => path.basename(r.arquivo)), ['fluxo-cobertura.roteiro.json']);
  assert.deepStrictEqual([estado('Horários'), estado('Falar com atendente')], ['coberto', 'sem-teste']);
  await tirarPrint('cobertura');

  // Salvar o roteiro com mais um cenário mede de novo.
  const docRoteiro = await vscode.workspace.openTextDocument(roteiro);
  const ed = await vscode.window.showTextDocument(docRoteiro, vscode.ViewColumn.One);
  const novo = JSON.stringify({ recursos: 'recursos', cenarios: [cenario('horários', 'oi', '1'), cenario('atendente', 'oi', '3')] }, null, 2);
  await ed.edit((e) => e.replace(new vscode.Range(0, 0, docRoteiro.lineCount, 0), novo));
  await docRoteiro.save();
  await esperar('a cobertura com o cenário novo', () => estado('Falar com atendente') === 'coberto');

  await painel.receber({ tipo: 'cobertura' });
  assert.strictEqual(painel.medicao, null);
  assert.strictEqual(estado('Horários'), null);
  painel.painel.dispose();
  fs.unlinkSync(roteiro);
});

test('textos do bot: aplica no editor sem salvar, avisa antes, e desfaz', async () => {
  const doc = await abrirFluxo('fluxo-textos.json', 'fluxo-loja.json');
  const antes = doc.getText();
  const painel = await vscode.commands.executeCommand('blipflow.revisarTextos', doc.uri);
  assert.ok(painel.itens.length > 5);
  const x = painel.itens.find((i) => i.bloco === 'Status do pedido');
  // Sem a variável, avisa e não troca; com o segundo clique, troca a ação e o cartão.
  const para = 'Seu pedido está em separação.';
  const r = await painel.receber({ tipo: 'aplicar', id: x.id, de: x.texto, para });
  assert.deepStrictEqual([r.trocou, r.avisos.map((a) => a.texto), doc.getText() === antes], [false, ['sumiu a variável {{numeroPedido}}'], true]);
  assert.strictEqual((await painel.receber({ tipo: 'aplicar', id: x.id, de: x.texto, para, aceitar: true })).trocou, true);
  assert.strictEqual(doc.getText().split(JSON.stringify(para)).length - 1, 2);
  assert.ok(doc.isDirty, 'quem salva é a pessoa');
  assert.strictEqual(painel.itens.find((i) => i.id === x.id).texto, para);
  await tirarPrint('textos');
  assert.strictEqual(await painel.receber({ tipo: 'desfazer' }), true);
  assert.strictEqual(doc.getText(), antes);
  // Ctrl+Z no editor também desfaz.
  await painel.receber({ tipo: 'aplicar', id: x.id, de: x.texto, para, aceitar: true });
  await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
  await vscode.commands.executeCommand('undo');
  await esperar('o Ctrl+Z', () => doc.getText() === antes);
  await painel.receber({ tipo: 'texto', id: x.id });
  assert.match(vscode.window.activeTextEditor.document.getText(vscode.window.activeTextEditor.selection), /numeroPedido/);
  await desfazer(doc);
  painel.painel.dispose();
});

test('planilha dos textos: exporta, traz de volta só o que for aceito, aponta conflito e desfaz de uma vez', async () => {
  const doc = await abrirFluxo('fluxo-planilha.json', 'fluxo-loja.json');
  const antes = doc.getText();
  const painel = await vscode.commands.executeCommand('blipflow.revisarTextos', doc.uri);
  const csv = vscode.Uri.file(doc.uri.fsPath.replace(/\.json$/, '.textos.csv'));
  await painel.exportar(csv);
  // Sem nada escrito na coluna "Texto novo", não há o que aplicar.
  assert.deepStrictEqual((await painel.importar(csv)).mudancas, []);
  const [a, b] = painel.itens.filter((i) => i.editavel && i.tipo === 'mensagem' && !i.texto.includes('{{') && !i.texto.includes('\n'));
  const linhas = fs.readFileSync(csv.fsPath, 'utf8').split('\r\n');
  const escrever = (x, novo) => { const i = linhas.findIndex((l) => l.includes(`"${x.texto}";""`)); assert.ok(i > 0, x.texto); linhas[i] = linhas[i].replace(`"${x.texto}";""`, () => `"${x.texto}";"${novo}"`); };
  escrever(a, 'Olá, ação! 😀'); escrever(b, 'Outro texto');
  fs.writeFileSync(csv.fsPath, linhas.join('\r\n'));
  let lida = await painel.importar(csv);
  assert.deepStrictEqual(lida.mudancas.map((m) => [m.para, m.conflito]), [['Olá, ação! 😀', false], ['Outro texto', false]]);
  assert.strictEqual(doc.getText(), antes, 'importar não muda o fluxo');
  await tirarPrint('planilha');
  // Um texto que mudou no fluxo depois da exportação vira conflito.
  await painel.receber({ tipo: 'aplicar', id: b.id, de: b.texto, para: 'Mudou no fluxo', aceitar: true });
  assert.deepStrictEqual(painel.planilha.mudancas.map((m) => m.conflito), [false, true]);
  await painel.receber({ tipo: 'desfazer' });
  lida = painel.planilha;
  const trocas = lida.mudancas.map(({ id, de, para }) => ({ id, de, para }));
  assert.strictEqual(await painel.receber({ tipo: 'aplicarPlanilha', trocas }), 2);
  assert.ok(doc.getText().includes('Olá, ação! 😀') && doc.getText().includes('Outro texto') && doc.isDirty);
  assert.strictEqual(painel.planilha, null, 'sem mudança que falte, a planilha fecha');
  await painel.receber({ tipo: 'desfazer' });
  assert.strictEqual(doc.getText(), antes, 'um desfazer volta todas');
  await desfazer(doc);
  painel.painel.dispose();
  fs.rmSync(csv.fsPath, { force: true });
});

test('editor do subbot: formulário grava no .subbot.json, renomeia ligações e mostra a pré-visualização', async () => {
  const pasta = path.join(EX, 'subbot');
  const arq = path.join(pasta, 'formulario.subbot.json');
  fs.copyFileSync(path.join(pasta, 'loja.subbot.json'), arq);
  const uri = vscode.Uri.file(arq);
  await vscode.commands.executeCommand('blipflow.editarSubbot', uri);
  const s = await esperar('a sessão do editor do subbot', () => ext.editorSubbot.sessao(uri));
  await esperar('a pré-visualização', () => s.previa && s.previa.ok);
  const blocos = JSON.parse(fs.readFileSync(arq, 'utf8')).blocos.length;
  assert.strictEqual(s.previa.blocos, blocos + 1); // + o bloco "Exceções"

  // Renomear pelo formulário muda o título e as ligações; o arquivo fica sujo até salvar.
  assert.strictEqual(await ext.editorSubbot.receber(s, { tipo: 'edicao', edicao: { op: 'renomear', indice: 1, titulo: '[INPUT] Menu' } }), true);
  let spec = JSON.parse(s.doc.getText());
  assert.strictEqual(spec.blocos[1].titulo, '[INPUT] Menu');
  assert.strictEqual(spec.blocos.find((b) => b.titulo === 'Boas-vindas').proximo, '[INPUT] Menu');
  assert.ok(s.doc.isDirty);
  await esperar('a pré-visualização com o título novo', () => s.previa && s.previa.ok && s.previa.desenho.nos.some((n) => n.titulo === '[INPUT] Menu'));

  // Um destino que não existe aparece como erro na pré-visualização; desfazer volta.
  await ext.editorSubbot.receber(s, { tipo: 'edicao', edicao: { op: 'json', caminho: ['blocos', 0, 'definir'], texto: '{ "origem": "formulario" }' } });
  assert.deepStrictEqual(JSON.parse(s.doc.getText()).blocos[0].definir, { origem: 'formulario' });
  await ext.editorSubbot.receber(s, { tipo: 'edicao', edicao: { op: 'definir', caminho: ['blocos', 0, 'proximo'], valor: 'Não existe' } });
  await esperar('o erro na pré-visualização', () => s.previa && !s.previa.ok && s.previa.erros.some((e) => /Não existe/.test(e)));
  await vscode.commands.executeCommand('undo');
  await esperar('o desfazer', () => JSON.parse(s.doc.getText()).blocos[0].proximo === 'Boas-vindas');

  // JSON quebrado no arquivo: o formulário recusa a edição e diz o motivo.
  await assert.rejects(ext.editorSubbot.editar({ ...s, doc: { getText: () => '{ quebrado' } }, { op: 'novoBloco' }), /não é um JSON válido/);

  // Salvar grava o arquivo no mesmo estilo dos exemplos; gerar usa o comando de sempre.
  await s.doc.save();
  spec = JSON.parse(fs.readFileSync(arq, 'utf8'));
  assert.strictEqual(spec.blocos[1].titulo, '[INPUT] Menu');
  assert.match(fs.readFileSync(arq, 'utf8'), /\n {6}"mensagens": \["Olá! Aqui é a Loja Exemplo\."\],\r?\n/);
  const out = vscode.Uri.file(path.join(pasta, 'formulario.fluxo.json'));
  const r = await ext.comandos.gerarSubbot(uri, out, null);
  assert.ok(r && r.erros === 0, 'gerou sem erros');
  assert.ok(JSON.stringify(JSON.parse(fs.readFileSync(out.fsPath, 'utf8'))).includes('[INPUT] Menu'));
  await tirarPrint('editor-subbot');
  s.painel.dispose();
  assert.strictEqual(ext.editorSubbot.sessao(uri), undefined);
});

test('Format On Save ligado: avisa uma vez ao abrir um fluxo e desliga só no projeto, para JSON e JavaScript', async () => {
  const editor = (languageId) => vscode.workspace.getConfiguration('editor', languageId ? { languageId } : undefined);
  const { showWarningMessage } = vscode.window;
  const avisos = [];
  await editor().update('formatOnSave', true, vscode.ConfigurationTarget.Workspace);
  try {
    vscode.window.showWarningMessage = async (texto, ...botoes) => { avisos.push([texto, botoes]); return 'Desligar neste projeto'; };
    // Controle: um JSON que não é do Blip é formatado ao salvar, e não gera aviso.
    const solto = path.join(EX, 'solto.json');
    fs.writeFileSync(solto, '{"a":[1,2]}');
    const s0 = await vscode.workspace.openTextDocument(solto);
    await vscode.window.showTextDocument(s0, { preview: false });
    const ws = new vscode.WorkspaceEdit();
    ws.insert(s0.uri, new vscode.Position(0, 0), ' ');
    await vscode.workspace.applyEdit(ws);
    await s0.save();
    assert.notStrictEqual(fs.readFileSync(solto, 'utf8'), ' {"a":[1,2]}', 'o formatador do editor não agiu');
    assert.strictEqual(avisos.length, 0);

    const doc = await abrirFluxo('loja-aviso.json', 'fluxo-loja.json');
    await esperar('o formatar ao salvar desligado para JSON e JavaScript', () => ['json', 'jsonc', 'javascript'].every((l) => editor(l).get('formatOnSave') === false));
    assert.match(avisos[0][0], /Formatar ao salvar/);
    assert.deepStrictEqual(avisos[0][1], ['Desligar neste projeto', 'Não perguntar de novo']);

    // O efeito: salvar um script muda só a linha do código no fluxo.
    const antes = fs.readFileSync(doc.uri.fsPath, 'utf8').split('\n');
    const ed = await abrirScript(/^Validar pedido$/);
    await ed.edit((e) => e.insert(ed.document.lineAt(ed.document.lineCount - 1).range.end, 'var extra = 1;'));
    assert.ok(await ed.document.save());
    const depois = await esperar('o fluxo gravado', () => {
      const t = fs.readFileSync(doc.uri.fsPath, 'utf8');
      return t.includes('var extra = 1;') && !doc.isDirty ? t.split('\n') : null;
    });
    assert.strictEqual(depois.length, antes.length, 'o fluxo foi reformatado');

    await abrirFluxo('loja-aviso-2.json', 'fluxo-loja.json');
    assert.strictEqual(avisos.length, 1, 'perguntou de novo');
  } finally {
    vscode.window.showWarningMessage = showWarningMessage;
    for (const l of ['json', 'jsonc', 'javascript']) await editor(l).update('formatOnSave', undefined, vscode.ConfigurationTarget.Workspace, true);
    await editor().update('formatOnSave', undefined, vscode.ConfigurationTarget.Workspace);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
});

test('roteiro do bot DEV: só bot dev, leituras com Enter, gravação confirmada e sem Enter, tabela preenchida', async () => {
  const botsJson = path.join(TRABALHO, 'bots.json');
  fs.writeFileSync(botsJson, JSON.stringify({ bots: { 'loja-dev': { id: 'lojaexemplodev', ambiente: 'dev' }, 'loja-prd': { id: 'lojaexemploprd', ambiente: 'prd' } } }, null, 2));
  const enviados = [];
  const fila = [];
  const responder = (tipo) => async (...args) => {
    const r = fila.shift();
    assert.ok(r, `pergunta sem resposta preparada: ${tipo} ${String(args[0]).slice(0, 120)}`);
    assert.strictEqual(r.tipo, tipo, `esperava ${r.tipo}, veio ${tipo}`);
    return r.fn(...args);
  };
  const resp = (tipo, fn) => fila.push({ tipo, fn });
  const avisos = [];
  // No Windows o VS Code escreve a letra do disco em minúscula.
  const mesmoCaminho = (a, b) => (process.platform === 'win32' ? [a.toLowerCase(), b.toLowerCase()] : [a, b]);
  ext.usarInteracaoDoRoteiro({
    escolherBot: responder('escolherBot'), escolherRepositorio: responder('escolherRepositorio'), confirmar: responder('confirmar'),
    criarTerminal: (cwd) => { assert.strictEqual(...mesmoCaminho(cwd, TRABALHO)); return { sendText: (texto, executar) => enviados.push([texto, executar !== false]), show: () => undefined, dispose: () => undefined }; },
    avisar: (t) => avisos.push(t),
  });
  try {
    // PRD é recusado; com um bot dev só, ele é escolhido sem perguntar; o repositório é pedido uma vez.
    assert.strictEqual(await ext.abrirRoteiroDev('loja-prd'), null);
    resp('escolherRepositorio', async () => process.env.BLIPFLOW_REPO);
    const p = await vscode.commands.executeCommand('blipflow.roteiroDev');
    assert.ok(p, 'o painel não abriu');
    assert.strictEqual(p.bot, 'loja-dev');
    assert.deepStrictEqual(p.problemas, []);
    assert.strictEqual(p.roteiro.resultados.length, 30);
    const idx = (id, re) => {
      const passo = p.roteiro.passos.find((x) => x.id === id);
      for (let t = 0; t < passo.trechos.length; t++) {
        const tr = passo.trechos[t];
        if (tr.tipo !== 'comandos') continue;
        const i = tr.comandos.findIndex((c) => re.test(c.linha));
        if (i >= 0) return [t, i];
      }
      throw new Error(`comando ${re} não achado em ${id}`);
    };

    // Leitura: o preâmbulo vai antes, uma vez, e o comando vai com Enter.
    let [t, i] = idx('1.1', /^bf doctor \$bot$/);
    assert.strictEqual(await p.receber({ tipo: 'rodar', passo: '1.1', trecho: t, indice: i }), true);
    assert.deepStrictEqual(enviados.map((e) => e[0].split(' ')[0]), ['$repo', '$bot', 'function', 'if', 'bf']);
    assert.deepStrictEqual(enviados[0], [`$repo = '${process.env.BLIPFLOW_REPO.replace(/'/g, "''")}'`, true]);
    assert.deepStrictEqual(enviados[4], ['bf doctor $bot', true]);

    // Gravação: cancelada não manda nada; confirmada vai sem Enter.
    [t, i] = idx('2.3', /--confirmar$/);
    resp('confirmar', async (msg, detalhe) => { assert.match(msg, /loja-dev \(DEV\)/); assert.match(detalhe, /sem apertar Enter/); return false; });
    assert.strictEqual(await p.receber({ tipo: 'rodar', passo: '2.3', trecho: t, indice: i }), false);
    assert.strictEqual(enviados.length, 5);
    resp('confirmar', async () => true);
    assert.strictEqual(await p.receber({ tipo: 'rodar', passo: '2.3', trecho: t, indice: i }), true);
    assert.deepStrictEqual(enviados[5], ['bf push $bot teste-dev\\fluxo-teste.json --base teste-dev\\fluxo-base.json --confirmar', false]);

    // Bloco com gravação não roda de uma vez; bloco só de leitura roda as linhas em ordem.
    [t] = idx('2.5', /--aceitar-rascunho --confirmar$/);
    await assert.rejects(p.receber({ tipo: 'rodarBloco', passo: '2.5', trecho: t }), /use os botões de cada linha/);
    [t] = idx('1.3', /^bf backup \$bot/);
    assert.strictEqual(await p.receber({ tipo: 'rodarBloco', passo: '1.3', trecho: t }), 2);
    assert.deepStrictEqual(enviados.slice(-2).map((e) => e[1]), [true, true]);
    // Preparo não vai ao terminal.
    [t, i] = idx('antes-de-comecar', /^function bf/);
    assert.strictEqual(await p.receber({ tipo: 'rodar', passo: 'antes-de-comecar', trecho: t, indice: i }), false);

    // Gravação recusada se o bot deixar de ser dev no bots.json.
    fs.writeFileSync(botsJson, JSON.stringify({ bots: { 'loja-dev': { id: 'lojaexemplodev', ambiente: 'hmg' } } }));
    [t, i] = idx('3.2', /--confirmar$/);
    const antes = enviados.length;
    assert.strictEqual(await p.receber({ tipo: 'rodar', passo: '3.2', trecho: t, indice: i }), false);
    assert.strictEqual(enviados.length, antes);
    fs.writeFileSync(botsJson, JSON.stringify({ bots: { 'loja-dev': { id: 'lojaexemplodev', ambiente: 'dev' } } }));

    // Marcas e tabela; o estado volta ao reabrir o painel.
    await p.receber({ tipo: 'marcar', alvo: 'resultado', id: '1', estado: 'ok', obs: 'HTTP 401' });
    await p.receber({ tipo: 'marcar', alvo: 'passo', id: '8.2', estado: 'falhou', obs: 'sem a linha do cofre' });
    const md = await p.receber({ tipo: 'tabela' });
    assert.ok(md.split('\n').some((l) => l.startsWith('| 1 |') && l.endsWith('| ok: HTTP 401 |')), md);
    assert.match(md, /\| 8\.2 falhou: sem a linha do cofre \|/);
    const uri = await p.receber({ tipo: 'salvar' });
    assert.strictEqual(...mesmoCaminho(uri.fsPath, path.join(TRABALHO, 'teste-dev', 'resultados.md')));
    assert.match(fs.readFileSync(uri.fsPath, 'utf8'), /bot loja-dev/);
    await tirarPrint('roteiro-dev');
    p.painel.dispose();
    assert.strictEqual(ext.roteiroDev(), null);
    const p2 = await ext.abrirRoteiroDev();
    assert.deepStrictEqual(p2.estado.resultados['1'], { estado: 'ok', obs: 'HTTP 401' });
    p2.painel.dispose();
    assert.strictEqual(fila.length, 0, 'sobrou resposta preparada');
  } finally {
    fs.rmSync(botsJson, { force: true });
    fs.rmSync(path.join(TRABALHO, 'teste-dev'), { recursive: true, force: true });
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
});

test('o bloco que a página do simulador pede aparece no fluxo e na árvore', async () => {
  const pasta = path.join(EX, 'pasta-do-simulador'); const fluxo = path.join(pasta, 'bots', 'loja-dev', 'rascunho', 'fluxo.json');
  fs.mkdirSync(path.dirname(fluxo), { recursive: true }); fs.writeFileSync(path.join(pasta, 'simulador.json'), '{}');
  const id = 'bloco-pedido-pela-pagina';
  fs.writeFileSync(fluxo, JSON.stringify({ [id]: { id, $title: 'Pedido pela página', root: true, $contentActions: [], $conditionOutputs: [], $enteringCustomActions: [], $leavingCustomActions: [], $defaultOutput: { stateId: id } } }, null, 2));
  // Como o simulador grava: num provisório, trocado de nome. A pasta já existe antes; numa recém-criada, o VS Code só avisa dela.
  const pedido = path.join(pasta, 'mostrar.json');
  const pedir = () => { fs.writeFileSync(`${pedido}.novo`, JSON.stringify({ bot: 'loja-dev', id, em: new Date().toISOString() })); fs.renameSync(`${pedido}.novo`, pedido); };
  await dormir(1500);
  pedir();
  await esperar('o editor no bloco', () => { const e = vscode.window.activeTextEditor; return e && e.document.uri.fsPath.toLowerCase() === fluxo.toLowerCase() && /Pedido pela página/.test(e.document.getText(e.selection)); });
  await esperar('a árvore do fluxo', () => ext.arvore.uri && ext.arvore.uri.fsPath.toLowerCase() === fluxo.toLowerCase());
});

test('simulador: a barra diz se está ligado, e Parar o desliga', async () => {
  const http = require('http'); const raiz = vscode.workspace.workspaceFolders[0].uri.fsPath; const codigo = 'd'.repeat(32); const pedidos = [];
  const marca = path.join(raiz, 'simulador.json'); const pagina = path.join(raiz, 'pagina.json');
  const s = http.createServer((req, res) => {
    if (req.headers['x-codigo'] !== codigo) { res.statusCode = 403; return res.end(); }
    if (req.method === 'POST') { pedidos.push(req.url); res.on('finish', () => { s.close(); s.closeAllConnections(); }); }
    return res.end('{}');
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  try {
    await ext.simulador.conferir();
    assert.strictEqual(ext.simulador.mostrado, null, 'sem a pasta do simulador, nada aparece');
    fs.writeFileSync(marca, '{}');
    await ext.simulador.conferir();
    assert.strictEqual(ext.simulador.mostrado, 'desligado');
    fs.writeFileSync(pagina, JSON.stringify({ pagina: `http://127.0.0.1:${s.address().port}/#codigo=${codigo}` }));
    await ext.simulador.conferir();
    assert.strictEqual(ext.simulador.mostrado, 'ligado');
    await vscode.commands.executeCommand('blipflow.pararSimulador');
    assert.deepStrictEqual(pedidos, ['/controle/desligar']);
    assert.strictEqual(ext.simulador.mostrado, 'desligado');
  } finally {
    for (const f of [marca, pagina]) fs.rmSync(f, { force: true });
    s.close(); s.closeAllConnections(); await ext.simulador.conferir();
  }
});

test('biblioteca de funções: nova função, jsconfig, lint no .js e no biblioteca.json, conferir', async () => {
  const pasta = path.join(TRABALHO, 'biblioteca');
  const uri = await vscode.commands.executeCommand('blipflow.novaFuncaoBiblioteca', vscode.Uri.file(pasta), { chave: 'saudacao', entradas: ['nome'], descricao: 'Bom dia com o nome', v2: false });
  assert.ok(uri && fs.existsSync(uri.fsPath), 'o .js da função');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(pasta, 'biblioteca.json'), 'utf8')).funcoes, [{ chave: 'saudacao', descricao: 'Bom dia com o nome', entradas: ['nome'] }]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(pasta, 'jsconfig.json'), 'utf8')).compilerOptions.lib, ['es5']);

  const doc = await vscode.workspace.openTextDocument(uri);
  const ed = await vscode.window.showTextDocument(doc, { preview: false });
  await ed.edit((e) => e.insert(new vscode.Position(doc.lineCount, 0), 'function run(nome) {\n  return nome.match(/x/) ? "s" : "n";\n}\n'));
  const d = await esperar('o achado do .match() na função', () => {
    const l = vscode.languages.getDiagnostics(doc.uri).filter((x) => x.code === 'match');
    return l.length ? l : null;
  });
  assert.strictEqual(d[0].range.start.line, doc.lineCount - 3);
  await doc.save();

  // Chave fora da regra no biblioteca.json: achado no trecho dela.
  const man = await vscode.workspace.openTextDocument(path.join(pasta, 'biblioteca.json'));
  const edm = await vscode.window.showTextDocument(man, { preview: false });
  const i = man.getText().indexOf('"saudacao"');
  await edm.edit((e) => e.replace(new vscode.Range(man.positionAt(i), man.positionAt(i + '"saudacao"'.length)), '"sauda cao"'));
  const dm = await esperar('o achado da chave no biblioteca.json', () => {
    const l = vscode.languages.getDiagnostics(man.uri).filter((x) => /só pode ter letras/.test(x.message));
    return l.length ? l : null;
  });
  assert.strictEqual(dm[0].range.start.line, man.positionAt(i).line);
  await desfazer(man);

  const r = await ext.biblioteca.conferir(vscode.Uri.file(pasta), false);
  assert.deepStrictEqual(r, { erros: 1, avisos: 0 }, 'o .match() salvo é o único erro');
});

exports.run = async function run() {
  const falhas = [];
  for (const t of testes) {
    const inicio = Date.now();
    try {
      // Sem limite, um teste que espera para sempre prende a CI até o GitHub cortar.
      let limite;
      await Promise.race([t.fn(), new Promise((_, erro) => { limite = setTimeout(() => erro(new Error('tempo limite do teste (180 s)')), 180000); })]).finally(() => clearTimeout(limite));
      console.log(`ok - ${t.nome} (${Date.now() - inicio} ms)`);
    } catch (e) {
      falhas.push(t.nome);
      console.error(`FALHOU - ${t.nome}\n${e && e.stack ? e.stack : e}`);
      if (/tempo limite do teste/.test(String(e))) break; // o teste preso continua rodando: não há como seguir
    }
  }
  console.log(`${testes.length - falhas.length} de ${testes.length} teste(s) de integração ok`);
  if (falhas.length) throw new Error(`${falhas.length} teste(s) de integração falharam: ${falhas.join('; ')}`);
};
