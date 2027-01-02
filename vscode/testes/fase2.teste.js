'use strict';
// Testes da fase 2 sem VS Code: conversa passo a passo, roteiros como testes, diff para o painel,
// correção do .match() e os textos dos comandos offline. Rode com "npm test" na pasta vscode/.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const n = require('../out/nucleo');

const EX = path.join(__dirname, '..', '..', 'examples');
const LOJA = path.join(EX, 'fluxo-loja.json');
const RECURSOS = path.join(EX, 'recursos');
const textoLoja = fs.readFileSync(LOJA, 'utf8');
const titulos = (s) => s.passos.map((p) => p.titulo);

test('SessaoConversa: passo a passo, até a pergunta, resposta e desfazer', async () => {
  const s = new n.SessaoConversa(() => ({ texto: textoLoja }), { recursos: RECURSOS });
  let e = await s.proximoPasso();
  assert.deepStrictEqual(titulos(e), ['Início']);
  assert.strictEqual(e.terminou, false);
  // O bloco inicial só espera a primeira mensagem do usuário.
  e = await s.ateAPergunta();
  assert.deepStrictEqual(titulos(e), ['Início']);
  e = await s.responder('oi');
  assert.deepStrictEqual(titulos(e), ['Início', '[INPUT] Menu principal']);
  assert.strictEqual(e.aguardando, true);
  assert.strictEqual(e.fim.motivo, 'aguardando');
  assert.ok(e.passos[1].eventos.some((x) => x.tipo === 'mensagem' && /1 - Horários/.test(x.texto)));

  // Passo a passo: a resposta mostra o mesmo bloco, agora com a resposta e a saída, e para ali.
  e = await s.responder('1', { passoAPasso: true });
  assert.deepStrictEqual(titulos(e), ['Início', '[INPUT] Menu principal', 'Horários']);
  assert.ok(e.passos[1].eventos.some((x) => x.tipo === 'entrada' && x.resposta === '1'));
  assert.strictEqual(e.variaveis.opcaoMenu, 'horarios');
  assert.strictEqual(e.terminou, false);
  e = await s.ateAPergunta();
  assert.deepStrictEqual(titulos(e), ['Início', '[INPUT] Menu principal', 'Horários', 'Despedida', 'Início']);
  assert.ok(e.aguardando);

  e = await s.responder('oi');
  e = await s.responder('2');
  assert.strictEqual(e.passos.at(-1).titulo, '[INPUT] Número do pedido');
  assert.deepStrictEqual(e.respostas, ['oi', '1', 'oi', '2']);
  e = await s.desfazer();
  assert.deepStrictEqual(e.respostas, ['oi', '1', 'oi']);
  assert.strictEqual(e.passos.length, 6);
  await s.fechar();
});

test('SessaoConversa: o fluxo é relido a cada vez (edição ainda não salva entra) e JSON inválido vira erro', async () => {
  let texto = textoLoja;
  const s = new n.SessaoConversa(() => ({ texto }), { recursos: RECURSOS }, ['oi']); // a primeira mensagem abre a conversa
  await s.ateAPergunta();
  texto = textoLoja.replace('das 9h às 18h', 'das 7h às 22h');
  const e = await s.responder('1');
  const msgs = e.passos.flatMap((p) => p.eventos.filter((x) => x.tipo === 'mensagem').map((x) => x.texto)).join('\n');
  assert.match(msgs, /das 7h às 22h/);
  texto = '{ "a": ';
  const ruim = await s.reiniciar();
  assert.match(ruim.erro, /não pôde ser lido/);
  assert.strictEqual(ruim.terminou, true);
  assert.match(n.htmlDaConversa(ruim), /class="fim problema"/);
});

test('pontos "a confirmar": comparação de texto, ações globais, script com erro e fallback', async () => {
  const s = new n.SessaoConversa(() => ({ texto: textoLoja }), { recursos: RECURSOS }, ['oi', '1']);
  const e = await s.ateAPergunta();
  const menu = e.passos.find((p) => p.titulo === '[INPUT] Menu principal');
  assert.ok(menu.aConfirmar.includes(n.A_CONFIRMAR.maiusculas), menu.aConfirmar.join(' | '));
  assert.ok(!e.passos[0].aConfirmar.includes(n.A_CONFIRMAR.globais), 'o fluxo da loja não tem ações globais');

  // Com ações globais (envelope do "Baixar fluxo"): avisa a ordem no primeiro passo.
  const fluxo = JSON.parse(textoLoja);
  const globais = { $enteringCustomActions: [{ $id: 'g1', type: 'SetVariable', $title: 'Marca', settings: { variable: 'global', value: 'sim' } }], $leavingCustomActions: [] };
  const comGlobais = JSON.stringify({ flow: fluxo, globalActions: globais });
  const s2 = new n.SessaoConversa(() => ({ texto: comGlobais }), { recursos: RECURSOS });
  const e2 = await s2.proximoPasso();
  assert.deepStrictEqual(e2.passos[0].aConfirmar, [n.A_CONFIRMAR.globais]);

  assert.deepStrictEqual(n.aConfirmarNoFim({ motivo: 'erro-script', bloco: 'x', id: 'x', texto: '' }), [n.A_CONFIRMAR.erroScript]);
  assert.deepStrictEqual(n.aConfirmarNoFim({ motivo: 'fallback', bloco: 'x', id: 'x', texto: '' }), [n.A_CONFIRMAR.fallback]);
  assert.deepStrictEqual(n.aConfirmarNoFim({ motivo: 'aguardando', bloco: 'x', id: 'x', texto: '' }), []);

  const passo = { n: 1, id: 'b', titulo: 'B', eventos: [{ tipo: 'entrada', resposta: '12', variavel: 'n' }, { tipo: 'acao', acao: 'ExecuteScript', titulo: 'Montar', detalhe: '' }] };
  const bloco = {
    $contentActions: [{ input: { bypass: false, validation: { rule: 'number' } } }],
    $leavingCustomActions: [{ type: 'ExecuteScript', $title: 'Montar', settings: { outputVariable: 'obj' } }],
    $conditionOutputs: [{ conditions: [{ comparison: 'approximateTo', values: ['sim'] }] }],
  };
  const l = n.aConfirmarNoPasso(passo, bloco, { comGlobais: false, primeiro: false, variaveis: { obj: '{"a":1}' } });
  assert.deepStrictEqual(l, [n.A_CONFIRMAR.aproximado, n.A_CONFIRMAR.validacao('number'), n.A_CONFIRMAR.retornoObjeto('Montar')]);
});

test('htmlDaConversa: escapa o texto do fluxo, opções viram botões e o bloco é um link', async () => {
  const s = new n.SessaoConversa(() => ({ texto: textoLoja }), { recursos: RECURSOS }, ['oi']); // a primeira mensagem abre a conversa
  const e = await s.ateAPergunta();
  const html = n.htmlDaConversa(e);
  assert.match(html, /data-bloco="[^"]+">2\. \[INPUT\] Menu principal/);
  const comOpcoes = { ...e, passos: [{ n: 1, id: 'm', titulo: 'Menu', eventos: [{ tipo: 'mensagem', formato: 'application/json', texto: 'Escolha', opcoes: ['Horários', 'Pedido (acompanhar)'] }], aConfirmar: [] }] };
  assert.match(n.htmlDaConversa(comOpcoes), /<button class="opcao" data-resposta="Horários">Horários<\/button><button class="opcao" data-resposta="Pedido">Pedido \(acompanhar\)<\/button>/);
  assert.match(html, /Sua vez\./);
  const falso = { ...e, passos: [{ n: 1, id: 'x', titulo: '<script>alert(1)</script>', eventos: [{ tipo: 'mensagem', formato: 'text/plain', texto: '<img src=x>' }], aConfirmar: [] }], fim: null };
  const h = n.htmlDaConversa(falso);
  assert.ok(!h.includes('<script>') && !h.includes('<img'), h);
  assert.match(n.htmlDoLado(e), /Variáveis \(/);
});

test('cenariosDoRoteiro: nome e linha de cada cenário; roteiro de um cenário só', () => {
  const texto = fs.readFileSync(path.join(EX, 'conversas', 'loja.roteiro.json'), 'utf8');
  const r = n.cenariosDoRoteiro(texto);
  assert.strictEqual(r.fluxo, '../fluxo-loja.json');
  assert.strictEqual(r.cenarios.length, 6);
  assert.strictEqual(r.cenarios[0].nome, 'Horários pelo número');
  const linhas = texto.split('\n');
  for (const c of r.cenarios) assert.match(linhas[c.linha], /\{/, `linha ${c.linha} do cenário ${c.nome}`);
  assert.ok(linhas.slice(r.cenarios[1].linha, r.cenarios[1].linha + 3).join('\n').includes(r.cenarios[1].nome));
  const um = n.cenariosDoRoteiro('{ "nome": "Só um", "respostas": ["1"] }');
  assert.deepStrictEqual(um.cenarios.map((c) => c.nome), ['Só um']);
  assert.strictEqual(um.fluxo, null);
  assert.throws(() => n.cenariosDoRoteiro('[]'), /objeto/);
});

test('falhasDoCenario e relatorioDoCenario a partir do rodarRoteiro', async () => {
  const roteiro = path.join(EX, 'conversas', 'loja.roteiro.json');
  const rr = await n.api.rodarRoteiro(roteiro);
  assert.ok(rr.ok);
  assert.deepStrictEqual(n.falhasDoCenario(rr.cenarios[0]), []);
  assert.match(n.relatorioDoCenario(rr.cenarios[0]), /^✓ Horários pelo número/);
  const quebrado = { ...rr.cenarios[0], ok: false, verificacoes: [{ ok: false, texto: 'passa por "X"' }], resultado: { ...rr.cenarios[0].resultado, ok: false, fim: { motivo: 'laco', texto: 'andou em círculo' } } };
  assert.deepStrictEqual(n.falhasDoCenario(quebrado), ['fim com problema (laco): andou em círculo', 'passa por "X"']);
});

test('modeloDoDiff e htmlDoDiff: campos, textos longos lado a lado e escape', () => {
  const m = n.modeloDoDiff(LOJA, path.join(EX, 'fluxo-com-problemas.json'));
  assert.strictEqual(m.iguais, false);
  assert.strictEqual(m.resumo, '0 adicionado(s) · 1 removido(s) · 3 alterado(s)');
  assert.deepStrictEqual(m.removidos.map((b) => b.titulo), ['Horários']);
  const script = m.alterados.flatMap((b) => b.linhas).find((l) => /settings\.source$/.test(l.campo));
  assert.ok(script && script.longo && script.linguagem === 'javascript');
  assert.match(script.antes, /\n/);
  const raiz = m.alterados.flatMap((b) => b.linhas).find((l) => l.campo === 'root');
  assert.deepStrictEqual([raiz.antes, raiz.depois, raiz.longo], ['true', 'false', false]);
  const html = n.htmlDoDiff(m, { antes: 'a<b>.json', depois: 'b.json' });
  assert.match(html, /a&lt;b&gt;\.json/);
  assert.match(html, /<button class="lado" data-alterado="\d+" data-linha="\d+">Lado a lado<\/button>/);
  assert.strictEqual(n.modeloDoDiff(LOJA, LOJA).iguais, true);
  assert.strictEqual(n.textoDoValor(undefined), null);
  assert.strictEqual(n.textoDoValor({ a: 1, $$hashKey: 'x' }), '{\n  "a": 1\n}');
});

test('correcoesDeMatch: exec equivalente, test em condição, flag g e casos que não mexe', () => {
  const aplicar = (linha, c) => linha.slice(0, c.inicio) + c.texto + linha.slice(c.fim);
  const em = (linha) => n.correcoesDeMatch(linha, linha.indexOf('.match'));

  let l = 'var m = texto.match(/^PED(\\d{5})$/i);';
  let cs = em(l);
  assert.deepStrictEqual(cs.map((c) => aplicar(l, c)), ['var m = /^PED(\\d{5})$/i.test(texto);', 'var m = /^PED(\\d{5})$/i.exec(texto);']);
  assert.deepStrictEqual(cs.map((c) => c.preferida), [false, true]);

  l = '  if (String(x).trim().match(/[a-z]/)) {';
  cs = em(l);
  assert.strictEqual(aplicar(l, cs[0]), '  if (/[a-z]/.test(String(x).trim())) {');
  assert.ok(cs[0].preferida && !cs[1].preferida);

  l = 'return !obj.lista[0].nome.match("^a(b)c$") && ok;';
  cs = em(l);
  assert.strictEqual(aplicar(l, cs[0]), 'return !new RegExp("^a(b)c$").test(obj.lista[0].nome) && ok;');

  l = 'var todas = s.match(/a/g);';
  cs = em(l);
  assert.deepStrictEqual(cs.map((c) => [aplicar(l, c), c.preferida]), [['var todas = /a/.test(s);', true]]);

  assert.deepStrictEqual(em('x.match(re)'), [], 'variável: pode ser texto ou RegExp, não mexe');
  assert.deepStrictEqual(em('"abc".match(/a/)'), []);
  assert.deepStrictEqual(em('s.matchAll(/a/g)'), []);
  assert.strictEqual(aplicar('(a || b).match(/x/)', em('(a || b).match(/x/)')[1]), '/x/.exec((a || b))');
});

test('textos e nomes dos comandos offline', () => {
  assert.strictEqual(n.arquivoAoLado(path.join('a', 'fluxo-loja.json'), 'aplicado'), path.join('a', 'fluxo-loja.aplicado.json'));
  assert.strictEqual(n.arquivoAoLado('loja.subbot.json', 'fluxo'), 'loja.fluxo.json');
  assert.strictEqual(n.arquivoAoLado('x.json', 'diff', '.md'), 'x.diff.md');
  const itens = [{ nivel: 'ok', texto: 'a' }, { nivel: 'erro', texto: 'b' }, { nivel: 'pendente', texto: 'c' }];
  assert.deepStrictEqual(n.contarDemanda(itens), { ok: 1, erros: 1, pendencias: 1 });
  assert.match(n.textoDaDemanda('d', itens), /✓ a\n✗ b\n… c\n\n1 ok · 1 erro\(s\) · 1 pendência\(s\)$/);
const cores = ['A', 'B'].map((t) => { const f = n.api.lerFluxo(LOJA).fluxo; f[Object.keys(f)[0]].$title = t; return f; });
  assert.match(n.textoDoMerge('b.json', ['c1', 'c2'], 10, n.api.merge(LOJA, cores, { nomes: ['c1', 'c2'] })), /^merge --base b\.json c1 c2\n  10 blocos no resultado\n  1 conflito\(s\), 1 sem escolha\.\n    ! 1\. Início → título\n +base: Início\n +c1 {2}\[ficou, sem escolha\]: A\n +c2: B$/);
  const r = n.api.aplicarOps(LOJA, path.join(EX, 'ops', 'alteracao-loja.ops.json'));
  assert.match(n.textoDoApply('f', 'o', r.relatorio, r.diff), /Diferença: 1 adicionado\(s\)/);
});

test('botão direito no Explorer: a lista dos selecionados não vira o segundo argumento do comando', () => {
  const [ops, fluxo, out] = [{ fsPath: 'a.ops.json' }, { fsPath: 'fluxo.json' }, { fsPath: 'saida.json' }];
  assert.deepStrictEqual(n.semSelecaoDoExplorer([ops, [ops]]), [ops]);
  assert.deepStrictEqual(n.semSelecaoDoExplorer([ops, [ops, fluxo]]), [ops]);
  // Pela paleta (sem nada) e por quem chama o comando com os dados, tudo passa como veio.
  assert.deepStrictEqual(n.semSelecaoDoExplorer([]), []);
  assert.deepStrictEqual(n.semSelecaoDoExplorer([ops, fluxo, out]), [ops, fluxo, out]);
  assert.deepStrictEqual(n.semSelecaoDoExplorer([ops, fluxo, null]), [ops, fluxo, null]);
  assert.deepStrictEqual(n.semSelecaoDoExplorer([ops, { chave: 'saudacao' }]), [ops, { chave: 'saudacao' }]);
});

test('conversas antes e depois: lado a lado, com o que o roteiro não acusa, e o texto do fluxo escapado', async () => {
  const depois = JSON.parse(textoLoja);
  const falas = ['Despedida', 'Falar com atendente'].map((t) => Object.values(depois).find((b) => b.$title === t).$contentActions[0].action.settings);
  falas[0].content = '<img src=x>\nAté logo!'; // a despedida muda; o atendente, não
  const roteiro = path.join(EX, 'conversas', 'loja.roteiro.json');
  const r = await n.api.compararConversas({ texto: textoLoja }, { texto: JSON.stringify(depois) }, [roteiro], { nomeAntes: 'a.json', nomeDepois: 'b.json' });
  const html = n.htmlDaComparacao(r, ['aviso do editor']);
  assert.match(html, /5 de 6 cenário\(s\) com a conversa diferente · em 5, o roteiro passa nos dois e não acusa/);
  assert.match(html, /<li>aviso do editor<\/li>/);
  assert.ok(!html.includes('<img'), 'o texto do fluxo vai escapado');
  assert.match(html, /class="fala antes saiu">.*Obrigado por falar com a Loja Exemplo!.*\n?.*class="fala depois entrou">.*&lt;img src=x&gt;<br>Até logo!/);
  // Cada linha tem os dois lados, e o cenário igual fica fechado.
  assert.strictEqual((html.match(/class="fala [^"]*antes/g) || []).length, (html.match(/class="fala [^"]*depois/g) || []).length);
  assert.strictEqual((html.match(/<details class="cenario mudou" open>/g) || []).length, 5);
  assert.strictEqual((html.match(/<details class="cenario igual">/g) || []).length, 1);
  const igual = n.htmlDaComparacao(await n.api.compararConversas(LOJA, LOJA, [roteiro]));
  assert.match(igual, /Nada muda na conversa nos 6 cenário\(s\)/);

  // Os roteiros: os que apontam para um dos dois fluxos, sem repetir.
  assert.deepStrictEqual(n.roteirosDosDois([roteiro], path.join(EX, 'outro.json'), LOJA), [roteiro]);
  assert.deepStrictEqual(n.roteirosDosDois([roteiro], LOJA, LOJA), [roteiro]);
  assert.deepStrictEqual(n.roteirosDosDois([roteiro], 'x.json', 'y.json'), []);
});

// Um estado mínimo, com as falas dadas depois da última resposta.
const falando = (...falas) => ({
  passos: [{ n: 1, id: 'b', titulo: '[INPUT] Menu', aConfirmar: ['Uma suposição.'], eventos: [{ tipo: 'entrada', resposta: 'oi' },
    { tipo: 'acao', acao: 'SetVariable', titulo: 'Guardar', resumo: 'x = 1' }, { tipo: 'acao', acao: 'SetVariable', titulo: 'Não rodou', pulada: true, resumo: 'condição falsa' },
    ...falas.map((f) => (typeof f === 'string' ? { tipo: 'mensagem', texto: f } : { tipo: 'mensagem', ...f }))] }],
  fim: { motivo: 'aguardando', bloco: '[INPUT] Menu', id: 'b', texto: 'a conversa espera uma resposta em "[INPUT] Menu" e as respostas acabaram' },
  aConfirmarNoFim: [], variaveis: {}, avisos: [], respostas: ['oi'], respostasMostradas: ['oi'], respostasUsadas: 1, aguardando: true, terminou: true, erro: null, recursosAusentes: null, redirecionamento: null,
});

test('respostas sugeridas: os botões do bot, o menu escrito como texto, ou nenhuma quando a resposta é livre', () => {
  const r = (...f) => n.respostasSugeridas(falando(...f)).map((x) => [x.texto, x.rotulo]);
  assert.deepStrictEqual(r('Você é cliente de qual loja?\n\n*1* - Loja Centro\n*2* - Outra loja'), [['1', '1 - Loja Centro'], ['2', '2 - Outra loja']]);
  assert.deepStrictEqual(r('1. Sim\n2) Não\n3️⃣ Talvez'), [['1', '1 - Sim'], ['2', '2 - Não'], ['3', '3 - Talvez']]);
  assert.deepStrictEqual(r({ texto: 'Escolha:', opcoes: ['Horários', 'Pedido (acompanhar)'] }), [['Horários', 'Horários'], ['Pedido', 'Pedido (acompanhar)']]);
  assert.deepStrictEqual(r('Escolha:\n1 - A\n2 - B', 'Aguardo a sua resposta.'), [['1', '1 - A'], ['2', '2 - B']], 'a última fala com opções');
  for (const livre of ['Digite o CPF.', 'Atendemos das 8 às 18.\n10 - 12 é o almoço', 'Ligue:\n1 - 3333\n1 - 4444']) assert.deepStrictEqual(r(livre), [], livre);
  assert.deepStrictEqual(n.respostasSugeridas({ ...falando(), passos: [] }), [{ texto: 'oi', rotulo: 'oi' }], 'a primeira mensagem');
});

test('modo Conversar: só as falas e o que responder; Depurar mostra ações e recolhe o que não rodou e as observações', () => {
  const s = falando('Escolha:\n1 - A\n2 - B');
  const simples = n.htmlDaConversa(s, { depurar: false });
  for (const x of ['Guardar', 'Não rodou', 'suposição', '[INPUT] Menu', 'respostas acabaram', 'observaç']) assert.ok(!simples.includes(x), x);
  assert.match(simples, /Sua vez\..*data-resposta="1">1 - A<.*data-resposta="2">2 - B</s);
  const depurar = n.htmlDaConversa(s, { depurar: true });
  assert.match(depurar, /Guardar/); assert.match(depurar, /<details class="puladas"><summary>1 ação não rodou.*Não rodou.*<\/details>/s);
  assert.match(depurar, /<details class="confirmar"><summary>1 observação sobre a simulação<\/summary>.*Uma suposição/s);
  assert.ok(!depurar.includes('respostas acabaram'));
  // O que pede uma ação da pessoa aparece nos dois modos.
  s.passos[0].eventos.push({ tipo: 'acao', acao: 'ExecuteScript', titulo: 'Validar', erro: 'x is not defined', resumo: '' });
  assert.match(n.htmlDaConversa(s, { depurar: false }), /A ação "Validar" falhou: x is not defined/);
});

test('conversa: o que se guarda para voltar com a IDE não leva senha nem token', () => {
  const g = { fluxo: 'C:/p/loja.json', titulo: 'porta → loja', seguir: true, respostas: [['oi', '1'], ['12345']] };
  assert.deepStrictEqual(n.lerGuardada(JSON.parse(JSON.stringify(n.paraGuardar(g)))), g);
  const token = `Key ${'a1B2'.repeat(12)}`;
  assert.deepStrictEqual(n.paraGuardar({ ...g, respostas: [['oi', token, '2'], ['3']] }).respostas, [['oi']]);
  for (const ruim of [null, {}, { fluxo: '', respostas: [] }, { fluxo: 'a', respostas: 'x' }, { fluxo: 'a', respostas: [[1]] }]) assert.strictEqual(n.lerGuardada(ruim), null);
});
