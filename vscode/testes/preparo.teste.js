'use strict';
// O quadro do painel de conversa: o que falta antes da primeira mensagem, as ações globais e o Preparar conversa.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const n = require('../out/nucleo');
const { criarSimulador } = require('../../examples/simulador/simulador-blip');
const { fluxoDoPedido } = require('../../test/helpers-preparo');

const EXEMPLOS = path.join(__dirname, '..', '..', 'examples');
const BOTS = { 'loja-hmg': { id: 'lojahmg', ambiente: 'hmg', roteador: 'roteador-hmg' }, 'roteador-hmg': { id: 'roteadorhmg', ambiente: 'hmg' } };
const fluxoLoja = () => JSON.parse(fs.readFileSync(path.join(EXEMPLOS, 'fluxo-loja.json'), 'utf8'));
const recurso = (x) => ({ tipo: 'application/json', valor: JSON.parse(fs.readFileSync(path.join(EXEMPLOS, 'recursos', `${x}.json`), 'utf8')) });
const cred = (id, url) => ({ auth: `Key ${Buffer.from(`${id}:ficticia`).toString('base64')}`, url });
const pasta = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bf-quadro-')));

// Os dois bots fictícios num endereço só: a chave diz qual é.
async function plataforma(t, bots) {
  const sims = Object.fromEntries(Object.entries(bots).map(([id, o]) => [id, criarSimulador(o)]));
  const s = http.createServer((req, res) => sims[Buffer.from(req.headers.authorization.slice(4), 'base64').toString().split(':')[0]].emit('request', req, res));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.sims = sims;
  t.after(() => new Promise((r) => { s.close(r); s.closeAllConnections(); }));
  return `http://127.0.0.1:${s.address().port}/commands`;
}

test('quadro: sem preparo, a lista vem antes da conversa, com o bloco de cada item e o botão que baixa', () => {
  const d = pasta(); fs.mkdirSync(path.join(d, 'fluxos-baixados'));
  const arquivo = path.join(d, 'fluxos-baixados', 'lojahmg_fluxo_rascunho_2026-12-24.json');
  fs.writeFileSync(arquivo, JSON.stringify(fluxoLoja()));
  const l = n.api.conferirConversa({ texto: fs.readFileSync(arquivo, 'utf8'), arquivo }, { raiz: d, bots: BOTS });
  assert.strictEqual(l.param, 2);
  assert.strictEqual(n.botParaPreparar(l), 'loja-hmg');
  const html = n.htmlDoPreparo(l, { raiz: d, esperando: true });
  assert.match(html, /<div class="preparo problema"><details open><summary>Falta: 2 itens que param a conversa e 1 que deixa um valor vazio<\/summary>/);
  assert.match(html, /<li class="para"><span class="sinal">✗<\/span> Recurso &quot;lojaOpcoesMenu&quot;: ainda não foi baixado <span class="nota">em <a href="#" data-bloco="[^"]+">\[INPUT\] Menu principal<\/a><\/span><\/li>/);
  assert.match(html, /<li class="vazio"><span class="sinal">!<\/span> Ações globais: ainda não foram baixadas/);
  assert.match(html, /<button data-preparar="" [^>]*>Preparar conversa<\/button><button class="sec" data-assim-mesmo="1">Conversar assim mesmo<\/button>/);
  assert.ok(!html.includes('data-globais'), 'sem ações globais, não há o que desligar');
  // Num roteiro, quem diz de onde vêm os Recursos é ele; e, sem esperar, a lista fica fechada.
  const doRoteiro = n.htmlDoPreparo(l, { raiz: d, roteiro: true });
  assert.ok(!doRoteiro.includes('data-preparar') && doRoteiro.includes('<details><summary>'));
  assert.strictEqual(n.botParaPreparar(null), undefined);
});

test('quadro: preparado do bot e do roteador, fica pronto, com o aviso e o botão das ações globais', async (t) => {
  const fluxo = fluxoLoja(); const TOKEN = 'tk-ficticio-1a2b3c4d';
  Object.values(fluxo).find((b) => b && b.root).$leavingCustomActions = [{ $id: 'g', type: 'SetVariable', $title: 'Guardar', conditions: [], settings: { variable: 'tokenLoja', value: '{{resource.tokenLoja}}' } }];
  const globais = JSON.parse(fs.readFileSync(path.join(EXEMPLOS, 'acoes-globais-loja.json'), 'utf8'));
  const url = await plataforma(t, { lojahmg: { rascunho: fluxo, acoesGlobais: globais, recursos: { lojaOpcoesMenu: recurso('lojaOpcoesMenu'), tokenLoja: TOKEN } }, roteadorhmg: { recursos: { lojaFormatoPedido: recurso('lojaFormatoPedido') } } });
  const d = pasta(); const o = { bot: BOTS['loja-hmg'], nome: 'loja-hmg', cred: cred('lojahmg', url), raiz: d, bots: BOTS, leitura: { tentativas: 1, espera: 1 } };
  const roteador = { nome: 'roteador-hmg', bot: BOTS['roteador-hmg'], cred: cred('roteadorhmg', url) };
  // Sem a chave do roteador no cofre, o resto vem, e a lista diz o que não foi lido.
  const sem = await n.prepararDoBot({ ...o, roteador: { ...roteador, cred: null } });
  assert.match(sem.texto, /^preparar conversa loja-hmg\nLido de loja-hmg \(HMG\)\./);
  assert.match(sem.texto, /! roteador roteador-hmg: sem chave no cofre/);
  assert.match(sem.texto, /✗ Recurso "lojaFormatoPedido": não existe no bot, e o roteador roteador-hmg não foi lido \(sem chave no cofre\)/);
  assert.strictEqual(n.roteadorDoPreparo(d, BOTS['loja-hmg']), 'roteador-hmg');
  assert.strictEqual(n.roteadorDoPreparo(d, { id: 'outro', ambiente: 'dev' }), null);

  const r = await n.prepararDoBot({ ...o, roteador });
  assert.strictEqual(r.lista.param, 0, r.texto); assert.ok(!r.texto.includes(TOKEN));
  const entrada = () => ({ texto: fs.readFileSync(r.arquivo, 'utf8'), arquivo: r.arquivo });
  const l = n.api.conferirConversa(entrada(), { raiz: d, bots: BOTS });
  assert.match(n.resumoDoPreparo(l), /^Pronto · loja-hmg · baixado em \d\d\/\d\d\/\d{4},? \d\d:\d\d$/);
  const html = n.htmlDoPreparo(l, { raiz: d });
  assert.match(html, /<input type="checkbox" data-globais="1" checked> usar as ações globais<\/label> <span class="nota">Ações globais: 1 ação, as da pasta preparada\.<\/span><div class="nota">Atenção: a conversa simulada roda as ações globais em todo bloco/);
  assert.match(html, /data-preparar="" [^>]*>Preparar de novo</);
  assert.match(html, /supus que o contexto do roteador roteador-hmg está ligado/);
  assert.ok(!html.includes('data-assim-mesmo'));

  // A conversa do painel: usa as duas pastas e as ações globais, e não mostra o token.
  const s = await new n.SessaoConversa(entrada, { recursos: l.fontes.recursos, acoesGlobais: l.fontes.acoesGlobais }, ['oi', '2']).ateAPergunta();
  assert.strictEqual(s.recursosAusentes, null); assert.strictEqual(s.variaveis.canal, 'whatsapp');
  assert.deepStrictEqual(s.passos[0].aConfirmar.includes(n.A_CONFIRMAR.globais), true);
  assert.ok(!(n.htmlDaConversa(s) + n.htmlDoLado(s)).includes(TOKEN));

  // Desligadas: o quadro mantém a caixa, para ligar de novo.
  const des = n.api.conferirConversa(entrada(), { raiz: d, bots: BOTS, acoesGlobais: false });
  const semGlobais = n.htmlDoPreparo(des, { raiz: d, semGlobais: true });
  assert.match(semGlobais, /data-globais="1"> usar as ações globais<\/label> <span class="nota">Ações globais: desligadas nesta conversa\./);
  assert.ok(!semGlobais.includes('Atenção:'));
  const s2 = await new n.SessaoConversa(entrada, { recursos: des.fontes.recursos, acoesGlobais: des.fontes.acoesGlobais }, ['oi']).ateAPergunta();
  assert.strictEqual(s2.variaveis.canal, undefined);
  assert.ok(!s2.passos[0].aConfirmar.includes(n.A_CONFIRMAR.globais));
});

test('painel: uma senha digitada na conversa aparece oculta, também na lista de respostas', async () => {
  const f = { a: { id: 'a', $title: 'Início', root: true, $contentActions: [{ input: { bypass: false, variable: 'senhaCliente' } }], $conditionOutputs: [], $enteringCustomActions: [], $leavingCustomActions: [], $defaultOutput: { stateId: 'b' } } };
  f.b = { ...f.a, id: 'b', $title: 'Fim', root: false, $contentActions: [{ action: { type: 'SendMessage', settings: { type: 'text/plain', content: 'Recebi {{senhaCliente}}' } } }, { input: { bypass: false } }] };
  const sessao = new n.SessaoConversa(() => ({ texto: JSON.stringify(f) }), {}, ['minha-senha-1']);
  const s = await sessao.ateAPergunta();
  assert.deepStrictEqual(s.respostas, ['minha-senha-1'], 'para repetir a conversa');
  assert.deepStrictEqual(s.respostasMostradas, ['(oculto)']);
  const html = n.htmlDaConversa(s) + n.htmlDoLado(s);
  assert.ok(!html.includes('minha-senha-1')); assert.match(html, /Recebi \(oculto\)/);
});

test('configDoCenario: "acoesGlobais" do cenário vale mais que a do roteiro, com o caminho completo', () => {
  const d = pasta(); const arq = path.join(d, 'a.roteiro.json');
  fs.writeFileSync(arq, JSON.stringify({ acoesGlobais: 'globais.json', cenarios: [{ respostas: [] }, { respostas: [], acoesGlobais: false }] }));
  assert.strictEqual(n.configDoCenario(arq, 0).acoesGlobais, path.join(d, 'globais.json'));
  assert.strictEqual(n.configDoCenario(arq, 1).acoesGlobais, false);
});

test('quadro e conversa: preencher, responder uma requisição ali mesmo, simular falha e voltar', async (t) => {
  const url = await plataforma(t, { lojahmg: { rascunho: fluxoDoPedido() }, roteadorhmg: {} });
  const d = pasta();
  const r = await n.prepararDoBot({ bot: BOTS['loja-hmg'], nome: 'loja-hmg', cred: cred('lojahmg', url), raiz: d, bots: BOTS, leitura: { tentativas: 1, espera: 1 }, roteador: { nome: 'roteador-hmg', bot: BOTS['roteador-hmg'], cred: cred('roteadorhmg', url) } });
  const entrada = () => ({ texto: fs.readFileSync(r.arquivo, 'utf8'), arquivo: r.arquivo });
  const lista = () => n.api.conferirConversa(entrada(), { raiz: d, bots: BOTS });
  const l = lista(); const quadro = n.htmlDoPreparo(l, { raiz: d });
  const i = l.itens.findIndex((x) => x.nome === 'clienteVip');
  assert.deepStrictEqual(l.itens[i].preencher, { arquivo: 'valores.json', caminho: ['variaveis', 'clienteVip'] });
  assert.ok(quadro.includes(`data-preencher="${i}"`)); assert.match(quadro, /Seus arquivos: <a href="#" data-abrir="respostas-http\.json">/);
  assert.ok(!quadro.includes(`data-preencher="${l.itens.findIndex((x) => x.tipo === 'redirecionamento')}"`), 'o que a simulação não faz não se preenche');

  const conversar = async () => {
    const { fontes } = lista(); const s = await new n.SessaoConversa(entrada, n.api.opcoesDasFontes(fontes), ['oi', '123']).ateAPergunta();
    return { s, html: n.htmlDaConversa(s, { respostaAtual: (q) => { const e = n.api.escolherRespostaHttp(fontes.http, q, { falhar: false }); return e.novo ? null : e.item; } }) };
  };
  const requisicao = (s) => s.passos[1].eventos.find((e) => e.requisicao).requisicao;
  let c = await conversar();
  assert.match(c.html, /data-abrir-resposta="1\.\d">Responder agora</); assert.match(c.html, /<form class="resposta-http" data-resposta-http="1\.\d" hidden>/);
  assert.match(c.html, /&quot;situacao&quot;: &quot;&quot;/, 'o formulário já traz os campos que o fluxo lê');
  assert.strictEqual(c.s.passos.at(-1).titulo, 'Fora do ar');
  const q = requisicao(c.s);
  n.api.guardarRespostaHttp(r.pasta, q, { status: 200, corpo: n.api.lerCorpoHttp('{"situacao":"enviado"}') });
  c = await conversar(); assert.match(c.html, />Trocar a resposta</); assert.strictEqual(c.s.passos.at(-1).titulo, 'Pedido achado');
  n.api.guardarRespostaHttp(r.pasta, q, { falhar: true });
  c = await conversar(); assert.match(c.html, /data-falhar="nao" data-onde="1\.\d">Voltar à resposta</); assert.strictEqual(c.s.passos.at(-1).titulo, 'Fora do ar');
  n.api.guardarRespostaHttp(r.pasta, q, { falhar: false });
  c = await conversar(); assert.strictEqual(c.s.passos.at(-1).titulo, 'Pedido achado');
});

test('conversa do painel: {{random.*}} e {{calendar.*}} ficam iguais quando uma resposta refaz a simulação', async () => {
  const b = (id, titulo, texto, para, root) => ({ id, $title: titulo, root, $contentActions: [{ action: { type: 'SendMessage', settings: { type: 'text/plain', content: texto } } }, { input: { bypass: false } }], $conditionOutputs: [], $enteringCustomActions: [], $leavingCustomActions: [], $defaultOutput: { stateId: para } });
  const f = { a: b('a', 'Início', '', 'b', true), b: b('b', 'Dados', '{{random.guid}} {{calendar.unixTimeMilliseconds}}', 'c', false), c: b('c', 'Fim', 'fim', 'b', false) };
  f.a.$contentActions.shift();
  const s = new n.SessaoConversa(() => ({ texto: JSON.stringify(f) }), {}, ['oi']);
  const texto = (e) => e.passos[1].eventos.find((x) => x.tipo === 'mensagem').texto;
  const antes = texto(await s.ateAPergunta()); assert.match(antes, /^[0-9a-f-]{36} \d{13}$/);
  await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(texto(await s.responder('1')), antes);
  assert.notStrictEqual(texto(await s.reiniciar(2)), antes);
});

test('problemas: o que falta e o que parece dado de verdade nos arquivos da pasta preparada', () => {
  const arq = (...p) => n.arquivoInformado(path.join('x', ...p));
  assert.strictEqual(arq('conversa-preparada', 'lojahmg', 'valores.json'), 'valores.json');
  assert.strictEqual(arq('outra', 'lojahmg', 'valores.json'), null); assert.strictEqual(arq('conversa-preparada', 'lojahmg', 'preparo.json'), null);
  const l = n.diagnosticosDosInformados('[\n  { "titulo": "A", "pendente": true, "corpo": { "cpf": "529.982.247-25" } }\n]', 'respostas-http.json');
  assert.deepStrictEqual(l.map((x) => [x.nivel, x.faixa.linha]), [['info', 1], ['aviso', 1]]);
  assert.ok(!JSON.stringify(l).includes('529.982'));
});

test('quadro: o que mudou no bot depois do preparo, com o botão que troca só isso', async (t) => {
  const url = await plataforma(t, { lojahmg: { rascunho: fluxoDoPedido(), recursos: {} }, roteadorhmg: {} });
  const d = pasta(); const o = { bot: BOTS['loja-hmg'], nome: 'loja-hmg', cred: cred('lojahmg', url), raiz: d, bots: BOTS, leitura: { tentativas: 1, espera: 1 }, roteador: { nome: 'roteador-hmg', bot: BOTS['roteador-hmg'], cred: cred('roteadorhmg', url) } };
  const r = await n.prepararDoBot(o);
  const lista = () => n.api.conferirConversa({ texto: fs.readFileSync(r.arquivo, 'utf8'), arquivo: r.arquivo }, { raiz: d, bots: BOTS });
  assert.ok(!n.htmlDoPreparo(lista(), { raiz: d }).includes('data-atualizar')); assert.match(n.htmlDoPreparo(lista(), { raiz: d }), /data-conferir-bot="1"/);
  let c = await n.conferirPreparoDoBot(o); assert.match(c.texto, /^conferir conversa loja-hmg\nConferido com loja-hmg.*\n {2}✓ Nada mudou/);
  assert.match(n.resumoDoPreparo(lista()), /baixado em .*, conferido em /);
  t.sims.lojahmg.dados.set('/buckets/blip_portal:builder_working_global_actions', { id: 'global-actions', $enteringCustomActions: [], $leavingCustomActions: [] });
  c = await n.conferirPreparoDoBot(o); assert.strictEqual(c.mudancas.length, 1);
  const html = n.htmlDoPreparo(lista(), { raiz: d });
  assert.match(html, /<li class="velho"><span class="sinal">⟳<\/span> Ações globais: agora existem no bot<\/li>/); assert.match(html, /<button data-atualizar="1"/); assert.match(n.resumoDoPreparo(lista()), / · 1 mudança no bot$/);
  assert.ok(!n.htmlDoPreparo(lista(), { raiz: d, roteiro: true }).includes('data-conferir-bot'));
  c = await n.conferirPreparoDoBot({ ...o, atualizar: true }); assert.match(c.texto, /^atualizar conversa loja-hmg\n/); assert.strictEqual(c.atualizado, true);
  assert.deepStrictEqual(lista().conferido.mudancas, []);
  // Só o fluxo da pessoa mudou no Builder: não há o que trocar na pasta.
  const doFluxo = { ...lista(), conferido: { data: '2026-12-25T12:00:00.000Z', mudancas: [{ parte: 'fluxo', nome: null, de: 'bot', situacao: 'mudou', soSegredo: false, desde: { referencia: 'pull', data: '2026-12-25T10:00:00.000Z' } }] } };
  const h = n.htmlDoPreparo(doFluxo, { raiz: d }); assert.match(h, /mudou no Builder depois do último pull/); assert.ok(!h.includes('data-atualizar'));
});

test('quadro: avisa quando a barra de status viu o rascunho mudar depois do preparo', () => {
  const em = Date.parse('2026-12-25T12:00:00.000Z'); const c = (campo) => ({ estado: 'mudou', outras: [{ partes: ['b1', campo] }, { partes: ['b2', campo] }] });
  const visto = (situacao, campo = '$title', id = 'lojahmg') => ({ nome: 'loja-hmg', id, estado: { situacao, em, c: c(campo) } });
  const preparo = { id: 'lojahmg', data: '2026-12-25T11:00:00.000Z' };
  const aviso = n.avisoDoRascunho(visto('mudou'), preparo); assert.match(aviso, /^O rascunho de loja-hmg mudou no Builder \(2 blocos\), visto às /);
  for (const [v, p] of [[visto('igual'), preparo], [visto('mudou', '$position'), preparo], [visto('mudou', '$title', 'outro'), preparo], [null, preparo], [visto('mudou'), { ...preparo, data: '2026-12-25T13:00:00.000Z' }], [visto('mudou'), { ...preparo, conferido: '2026-12-25T12:30:00.000Z' }]]) assert.strictEqual(n.avisoDoRascunho(v, p), null);
});

test('baixar o fluxo: os Recursos vêm junto, do roteador achado entre os outros bots, e o resumo diz de onde', async (t) => {
  const fluxo = fluxoLoja(); const d = pasta();
  const url = await plataforma(t, { lojahmg: { rascunho: fluxo, recursos: {} }, principalhmg: { recursos: {} }, roteadorhmg: { recursos: { lojaOpcoesMenu: recurso('lojaOpcoesMenu'), lojaFormatoPedido: recurso('lojaFormatoPedido') } } });
  const bots = { 'loja-hmg': { id: 'lojahmg', ambiente: 'hmg' }, 'principal-hmg': { id: 'principalhmg', ambiente: 'hmg' }, 'roteador-hmg': { id: 'roteadorhmg', ambiente: 'hmg' } };
  const arquivo = path.join(d, 'lojahmg_fluxo_rascunho_2027-01-01.json'); fs.writeFileSync(arquivo, JSON.stringify(fluxo));
  const um = (nome) => ({ nome, bot: bots[nome], cred: cred(bots[nome].id, url) });
  const base = { bot: bots['loja-hmg'], nome: 'loja-hmg', cred: cred('lojahmg', url), raiz: d, bots, tipo: 'rascunho', fluxo: { texto: JSON.stringify(fluxo), arquivo }, leitura: { esperas: [1] } };
  const r = await n.prepararDoBot({ ...base, roteador: um('principal-hmg'), outros: async () => [um('principal-hmg'), um('roteador-hmg')] });
  assert.deepStrictEqual(n.resumoDosRecursosDoFluxo(r), { texto: 'Os 2 Recursos que ele usa vieram junto, do bot e de roteador-hmg.', faltam: [] });
  assert.ok(fs.existsSync(path.join(d, 'conversa-preparada', 'lojahmg', 'recursos-do-roteador', 'lojaOpcoesMenu.json')), r.texto);
  assert.strictEqual(n.roteadorDoPreparo(d, bots['loja-hmg']), 'roteador-hmg', 'o certo fica lembrado');
  const fixo = await n.prepararDoBot({ ...base, roteador: um('principal-hmg'), roteadorFixo: true, outros: async () => assert.fail('o do bots.json não se troca') });
  assert.strictEqual(n.resumoDosRecursosDoFluxo(fixo).texto, 'Não vieram 2 Recursos dos 2 que ele usa: lojaFormatoPedido, lojaOpcoesMenu.');
});
