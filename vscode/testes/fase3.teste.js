'use strict';
// Testes da fase 3 sem VS Code: bots.json, credencial do cofre, doctor, pull, backup, Recursos e push,
// tudo contra o simulador da API (examples/simulador), nunca contra um bot real.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const n = require('../out/nucleo');
const { criarSimulador } = require('../../examples/simulador/simulador-blip');

const EX = path.join(__dirname, '..', '..', 'examples');
const LOJA = path.join(EX, 'fluxo-loja.json');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bf-fase3-'));
const lerJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const DEV = { id: 'lojaexemplodev', ambiente: 'dev' };
const HMG = { id: 'lojaexemplohmg', ambiente: 'hmg' };
const PRD = { id: 'lojaexemploprd', ambiente: 'prd' };
const LEITURA = { tentativas: 1, espera: 1 };

async function simulador(opcoes = {}) {
  const comandos = [];
  const s = criarSimulador({ publicado: lerJson(LOJA), recursos: { saudacao: 'Olá!', config: { tipo: 'json', valor: 1 } }, ...opcoes, log: (m) => comandos.push(m) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}/commands`;
  return { url, comandos, sets: () => comandos.filter((c) => /\] set /.test(c)), fechar: () => new Promise((r) => { s.close(r); s.closeAllConnections(); }) };
}

test('lerBots: só id e ambiente; cadastro inválido fica de fora com o motivo', () => {
  const r = n.lerBots('\uFEFF' + JSON.stringify({ bots: { dev: { id: ' lojaexemplodev ', ambiente: 'dev', authEnv: 'X' }, semId: { ambiente: 'dev' }, errado: { id: 'x', ambiente: 'producao' } } }));
  assert.deepStrictEqual(Object.keys(r.bots), ['dev']);
  assert.strictEqual(r.bots.dev.id, 'lojaexemplodev');
  assert.strictEqual(r.problemas.length, 2);
  assert.match(r.problemas.join('\n'), /semId: sem "id"/);
  assert.match(r.problemas.join('\n'), /errado: "ambiente" deve ser dev, hmg ou prd/);
  assert.match(n.lerBots('{').problemas[0], /não é um JSON válido/);
  assert.match(n.lerBots('{"x":1}').problemas[0], /objeto "bots"/);
  assert.ok(n.podeGravar(DEV) && n.podeGravar(HMG) && !n.podeGravar(PRD));
});

test('conferirUrl: https do Blip passa; http fora da máquina e endereço do exemplo são recusados', () => {
  assert.deepStrictEqual(n.conferirUrl('https://contrato.http.msging.net/commands'), {});
  assert.deepStrictEqual(n.conferirUrl('http://localhost:8787/commands'), {});
  assert.match(n.conferirUrl('http://contrato.http.msging.net/commands').erro, /https/);
  assert.match(n.conferirUrl('https://CONTRATO.http.msging.net/commands').erro, /CONTRATO/);
  assert.match(n.conferirUrl('nada').erro, /não é um endereço/);
  assert.match(n.conferirUrl('https://u:s@contrato.http.msging.net/commands').erro, /usuário ou senha/);
  assert.match(n.conferirUrl('https://outro.example.com/commands').aviso, /não é um endereço do Blip/);
  assert.match(n.conferirUrl('https://contrato.http.msging.net/').aviso, /commands/);
});

test('montarCredencial: chave de acesso ou cabeçalho Key do mesmo bot, sem a chave nos erros', () => {
  const url = 'https://contrato.http.msging.net/commands';
  const c = n.montarCredencial(DEV, '  segredo-de-acesso  ', url);
  assert.strictEqual(c.auth, 'Key ' + Buffer.from('lojaexemplodev:segredo-de-acesso').toString('base64'));
  assert.strictEqual(c.url, url);
  assert.deepStrictEqual(n.lerCredencial(n.guardarCredencial(c)), c);
  assert.deepStrictEqual(n.montarCredencial(DEV, 'key ' + c.auth.slice(4), url), c, 'cabeçalho colado');
  const alheio = 'Key ' + Buffer.from('outrobot:segredo-alheio').toString('base64');
  const erro = (f) => { try { f(); } catch (e) { return e.message; } return null; };
  const m = erro(() => n.montarCredencial(DEV, alheio, url));
  assert.match(m, /é do bot "outrobot", mas o cadastro pede "lojaexemplodev"/);
  assert.ok(!/segredo/.test(m));
  assert.match(erro(() => n.montarCredencial(DEV, '', url)), /informe a chave/);
  assert.match(erro(() => n.montarCredencial(DEV, 'duas partes', url)), /não tem espaços/);
  assert.match(erro(() => n.montarCredencial(DEV, 'segredo', 'http://contrato.http.msging.net/commands')), /endereço da API: use https/);
  assert.strictEqual(n.lerCredencial('{"auth":"x"}'), null);
  assert.strictEqual(n.lerCredencial('não é json'), null);
  assert.strictEqual(n.lerCredencial(undefined), null);
});

test('semSegredos: tira cabeçalho, base64, "id:chave" e a chave de qualquer texto', () => {
  const c = n.montarCredencial(DEV, 'segredo-de-acesso', 'http://localhost/commands');
  const b64 = c.auth.slice(4);
  const t = n.semSegredos(`a ${c.auth} b ${b64} c lojaexemplodev:segredo-de-acesso d segredo-de-acesso e lojaexemplodev`, [c, null]);
  assert.ok(!t.includes('segredo') && !t.includes(b64), t);
  assert.match(t, /e lojaexemplodev$/, 'o id do bot continua');
});

test('basesDoPull e nomes dos arquivos: o pull mais novo do rascunho do fluxo do bot primeiro', () => {
  const raiz = tmp();
  const pasta = path.join(raiz, 'fluxos-baixados');
  fs.mkdirSync(pasta);
  const f = (nome, t) => { const a = path.join(pasta, nome); fs.writeFileSync(a, '{}'); fs.utimesSync(a, t, t); return a; };
  const velho = f('lojaexemplodev_fluxo_rascunho_2026-12-01.json', 1000);
  const novo = f('lojaexemplodev_fluxo_rascunho_2026-12-20.json', 2000);
  f('lojaexemplodev_fluxo_publicado_2026-12-21.json', 3000);
  f('outro_fluxo_rascunho_2026-12-21.json', 3000);
  assert.deepStrictEqual(n.basesDoPull(pasta, DEV), [novo, velho]);
  assert.deepStrictEqual(n.basesDoPull(path.join(raiz, 'nao-existe'), DEV), []);
  const d = new Date('2026-12-22T01:02:03.456Z');
  assert.strictEqual(n.arquivoDoPull(raiz, DEV, 'fluxo', 'rascunho', d), path.join(raiz, 'fluxos-baixados', 'lojaexemplodev_fluxo_rascunho_2026-12-22.json'));
  assert.strictEqual(n.pastaDoBackup(raiz, DEV, d), path.join(raiz, 'backups', 'lojaexemplodev_completo_2026-12-22T01-02-03-456Z'));
  assert.strictEqual(n.pastaDosRecursos(raiz, DEV, d), path.join(raiz, 'recursos-baixados', 'lojaexemplodev_2026-12-22T01-02-03-456Z'));
  assert.deepStrictEqual(n.ambienteDeProxy({ HTTPS_PROXY: 'x', BLIP_AUTH_X: 'Key y', PATH: '/bin' }), { HTTPS_PROXY: 'x' });
});

test('doctorDosBots: cada bot com a chave e o endereço do cofre; bot sem chave é erro', async () => {
  const sim = await simulador();
  try {
    const cred = n.montarCredencial(DEV, 'segredo-dev', sim.url);
    const r = await n.doctorDosBots({ raiz: tmp(), bots: { dev: DEV, prd: PRD }, credenciais: { dev: cred, prd: null }, cabecalho: 'Blipflow 0.3.0', leitura: LEITURA });
    assert.match(r.texto, /^Blipflow 0\.3\.0/);
    assert.match(r.texto, /bots\.json com 2 bot\(s\): dev, prd/);
    assert.match(r.texto, /chave no cofre do VS Code, do bot "lojaexemplodev"/);
    assert.match(r.texto, /leu o rascunho do fluxo \(\d+ blocos\)/);
    assert.match(r.texto, /Bot prd\n {2}✓ ambiente prd: somente leitura\n {2}✗ sem chave no cofre/);
    assert.strictEqual(r.erros, 1);
    assert.ok(!r.texto.includes('segredo') && !r.texto.includes(cred.auth.slice(4)));
    assert.ok(!/informados por parâmetro/.test(r.texto));
    assert.strictEqual(sim.sets().length, 0, 'o doctor nunca grava');
  } finally { await sim.fechar(); }
});

test('pull, backup e recursos pull: só leem e gravam os arquivos que o CLI grava', async () => {
  const sim = await simulador({ acoesGlobais: { actions: [] } });
  try {
    const raiz = tmp();
    const cred = n.montarCredencial(DEV, 'segredo-dev', sim.url);
    const arq = n.arquivoDoPull(raiz, DEV);
    const p = await n.pullDoBot({ bot: DEV, cred, arquivo: arq, leitura: LEITURA });
    assert.deepStrictEqual(lerJson(arq), lerJson(LOJA));
    assert.strictEqual(fs.readFileSync(arq, 'utf8'), JSON.stringify(lerJson(LOJA), null, 2));
    assert.match(p.texto, /builder_working_flow: \d+ blocos/);
    assert.ok(!fs.existsSync(path.join(raiz, 'backups')), 'sem registroEm, só o arquivo');
    await n.pullDoBot({ bot: DEV, cred, arquivo: arq, registroEm: path.join(raiz, 'backups'), leitura: LEITURA });
    assert.strictEqual(n.api.registroDaReferencia({ pasta: path.join(raiz, 'backups'), bot: DEV }).referencia, 'pull');
    const semPasta = await n.pullDoBot({ bot: DEV, cred, arquivo: arq, registroEm: arq, leitura: LEITURA });
    assert.match(semPasta.texto, /Salvo em .*\n {2}! o registro do pull não foi gravado/, 'o pull vale mesmo sem o registro');
    const g = await n.pullDoBot({ bot: DEV, cred, tipo: 'publicado', parte: 'acoes-globais', arquivo: path.join(raiz, 'ag.json'), leitura: LEITURA });
    assert.strictEqual(g.blocos, null);
    assert.match(g.texto, /builder_published_global_actions: 1 itens/);

    const b = await n.backupDoBot({ bot: DEV, nome: 'dev', cred, pasta: n.pastaDoBackup(raiz, DEV), leitura: LEITURA });
    assert.ok(fs.existsSync(path.join(b.pasta, 'manifesto.json')));
    assert.ok(fs.existsSync(path.join(b.pasta, 'recursos', 'saudacao.txt')));
    assert.match(b.texto, /Backup de dev/);
    const v = n.api.verificarBackup(b.pasta);
    assert.strictEqual(v.erros, 0);
    assert.match(n.textoDaVerificacao(b.pasta, v), /0 erro\(s\)/);

    const rp = await n.recursosPullDoBot({ bot: DEV, nome: 'dev', cred, pasta: n.pastaDosRecursos(raiz, DEV), leitura: LEITURA });
    assert.strictEqual(fs.readFileSync(path.join(rp.pasta, 'saudacao.txt'), 'utf8'), 'Olá!\n');
    assert.match(rp.texto, /2 Recurso\(s\) salvos/);
    assert.strictEqual(sim.sets().length, 0, 'nada foi gravado no bot');
  } finally { await sim.fechar(); }
});

test('push: simulação só lê; gravação guarda backup, relê e o rascunho fica igual ao fluxo', async () => {
  const sim = await simulador();
  try {
    const raiz = tmp();
    const cred = n.montarCredencial(DEV, 'segredo-dev', sim.url);
    const base = n.arquivoDoPull(raiz, DEV);
    await n.pullDoBot({ bot: DEV, cred, arquivo: base, leitura: LEITURA });
    const fluxo = lerJson(base);
    const id = Object.keys(fluxo).find((k) => fluxo[k] && fluxo[k].$title === 'Horários');
    assert.ok(id, 'bloco Horários');
    fluxo[id].$title = 'Horários de atendimento';
    const editado = path.join(raiz, 'editado.json');
    fs.writeFileSync(editado, JSON.stringify(fluxo, null, 2));
    const o = { bot: DEV, nome: 'dev', cred, fluxo: editado, base, leitura: LEITURA };

    const s = await n.simularPush(o);
    assert.strictEqual(s.r.gravado, false);
    assert.strictEqual(s.r.plano.alterados.length, 1);
    assert.match(s.texto, /Simulação: nada foi gravado/);
    assert.match(n.resumoDoPush('dev', DEV, s.r), /0 novo\(s\), 0 removido\(s\), 1 alterado\(s\)/);
    assert.strictEqual(sim.sets().length, 0);

    const g = await n.gravarPush({ ...o, backupDir: path.join(raiz, 'backups') });
    assert.strictEqual(g.r.gravado, true);
    assert.ok(fs.existsSync(g.r.backup));
    assert.match(g.texto, /Rascunho gravado e conferido/);
    assert.deepStrictEqual(sim.sets(), ['[simulador] set /buckets/blip_portal:builder_working_flow']);
    // A base agora é velha: o mesmo push é recusado com o código, sem gravar de novo.
    await assert.rejects(n.simularPush(o), (e) => e.codigo === 'rascunho-mudou');
    // Com a base nova (o próprio fluxo enviado), o rascunho não publicado pede a decisão da pessoa.
    await assert.rejects(n.simularPush({ ...o, base: editado }), (e) => e.codigo === 'rascunho-nao-publicado');
    const igual = await n.simularPush({ ...o, base: editado, aceitarRascunho: true });
    assert.ok(igual.r.plano.iguais);
    assert.match(igual.texto, /Nada a enviar/);
  } finally { await sim.fechar(); }
});

test('depois do push: registro, conferência, aviso da aba antiga e o rascunho relido ao lado do enviado', async () => {
  const sim = await simulador();
  try {
    const raiz = tmp();
    const cred = n.montarCredencial(DEV, 'segredo-dev', sim.url);
    const base = n.arquivoDoPull(raiz, DEV);
    await n.pullDoBot({ bot: DEV, cred, arquivo: base, leitura: LEITURA });
    const fluxo = lerJson(base);
    const id = Object.keys(fluxo).find((k) => fluxo[k] && fluxo[k].$title === 'Horários');
    fluxo[id].$title = 'Horários de atendimento';
    const editado = path.join(raiz, 'editado.json');
    fs.writeFileSync(editado, JSON.stringify(fluxo, null, 2));
    const backups = path.join(raiz, 'backups');
    const o = { bot: DEV, nome: 'loja-dev', cred, leitura: LEITURA, pasta: backups };

    assert.strictEqual((await n.conferirPushDoBot(o)).c.estado, 'sem-registro');
    const s = await n.simularPush({ ...o, fluxo: editado, base });
    assert.match(n.resumoDoPush('loja-dev', DEV, s.r), /Feche ou recarregue \(F5\) as abas do Builder de loja-dev abertas antes de agora: ao salvar, uma aba antiga desfaz este envio\.$/);
    assert.match(n.resumoDoPush('loja-dev', DEV, s.r, 10), /desfaz este envio\. Depois de gravar, o rascunho é relido por 10 min e você é avisado se isso acontecer\.$/);
    const g = await n.gravarPush({ ...o, fluxo: editado, base, backupDir: backups });
    assert.ok(fs.existsSync(g.r.registro));
    assert.match(g.texto, /Recarregue \(F5\) as abas do Builder deste bot que estavam abertas antes do push/);

    const ok = await n.conferirPushDoBot(o);
    assert.strictEqual(ok.c.estado, 'confere');
    assert.strictEqual(n.avisoDoPush('loja-dev', ok.c), null);
    assert.match(ok.texto, /✓ O rascunho continua igual ao que foi enviado\./);

    // A aba antiga do Builder salva o fluxo de antes do push, com um bloco arrastado.
    const antigo = lerJson(base);
    antigo[id].$position = { left: '1px', top: '2px' };
    await n.cliente(DEV, cred, true).gravarRascunho('fluxo', antigo);
    const d = await n.conferirPushDoBot(o);
    assert.strictEqual(d.c.estado, 'desfeito');
    assert.strictEqual(n.avisoDoPush('loja-dev', d.c), 'Blipflow: 1 mudança(s) do push em loja-dev voltaram ao que eram antes dele. Uma aba do Builder aberta antes do push provavelmente salvou por cima.');
    assert.match(d.texto, /↺ Horários de atendimento: \$title/);
    const relido = n.gravarRascunhoRelido(d.c, new Date('2026-12-23T10:00:00Z'));
    assert.strictEqual(path.basename(relido), 'lojaexemplodev_fluxo_rascunho-depois-do-push_2026-12-23T10-00-00-000Z.json');
    assert.deepStrictEqual(lerJson(relido), antigo);

    // Alguém editou depois do push sem desfazer nada: "mudou".
    const outro = lerJson(editado);
    outro[id].$title = 'Horários (outra pessoa)';
    await n.cliente(DEV, cred, true).gravarRascunho('fluxo', outro);
    const m = await n.conferirPushDoBot(o);
    assert.strictEqual(m.c.estado, 'mudou');
    assert.match(n.avisoDoPush('loja-dev', m.c), /mudou depois do push, sem desfazer o que foi enviado/);
  } finally { await sim.fechar(); }
});

test('desfazer o último push: simulação só lê, volta ao de antes, recusa se alguém mexeu, sem a cópia e em PRD', async () => {
  const sim = await simulador();
  try {
    const raiz = tmp();
    const cred = n.montarCredencial(DEV, 'segredo-dev', sim.url);
    const base = n.arquivoDoPull(raiz, DEV);
    await n.pullDoBot({ bot: DEV, cred, arquivo: base, leitura: LEITURA });
    const fluxo = lerJson(base);
    const id = Object.keys(fluxo).find((k) => fluxo[k] && fluxo[k].$title === 'Horários');
    fluxo[id].$title = 'Horários de atendimento';
    const editado = path.join(raiz, 'editado.json');
    fs.writeFileSync(editado, JSON.stringify(fluxo, null, 2));
    const pasta = path.join(raiz, 'backups');
    const o = { bot: DEV, nome: 'loja-dev', cred, leitura: LEITURA, pasta };
    const aviso = async () => n.avisoDoDesfazer('loja-dev', (await n.simularDesfazer(o)).r);

    assert.match(await aviso(), /nada a desfazer; nenhum push do fluxo em loja-dev está registrado/);
    const g = await n.gravarPush({ ...o, fluxo: editado, base, backupDir: pasta });

    const s = await n.simularDesfazer(o);
    assert.deepStrictEqual([s.r.estado, s.r.gravado, n.avisoDoDesfazer('loja-dev', s.r)], ['pronto', false, null]);
    assert.match(s.texto, /^desfazer-push loja-dev\nÚltimo push do fluxo em lojaexemplodev: .*\n[\s\S]*~ Horários {2}\[\$title\]\n\nSimulação: nada foi gravado\.$/);
    const resumo = n.resumoDoDesfazer('loja-dev', DEV, s.r, 10);
    assert.match(resumo, /Blocos: 0 volta\(m\), 0 sai\(em\), 1 alterado\(s\)\./);
    assert.match(resumo, /uma aba antiga desfaz esta volta\. Depois de gravar, o rascunho é relido por 10 min/);
    assert.doesNotMatch(resumo, /já foi publicado|erro\(s\)/);
    assert.match(n.resumoDoDesfazer('loja-dev', DEV, { ...s.r, publicado: true }), /O push já foi publicado: o bot continua no ar com ele/);
    assert.strictEqual(sim.sets().length, 1, 'a simulação não grava');

    // Alguém mexeu no Builder depois do push: recusa também na gravação.
    const outro = lerJson(editado);
    outro[id].$position = { left: '1px', top: '2px' };
    await n.cliente(DEV, cred, true).gravarRascunho('fluxo', outro);
    const m = await n.gravarDesfazer(o);
    assert.deepStrictEqual([m.r.estado, m.r.gravado], ['mudou-depois', false]);
    assert.match(n.avisoDoDesfazer('loja-dev', m.r), /não foi desfeito: alguém mexeu no rascunho depois dele/);
    await n.cliente(DEV, cred, true).gravarRascunho('fluxo', fluxo);

    // Sem a cópia de antes, diz isso e para.
    const guardado = fs.readFileSync(g.r.backup);
    fs.rmSync(g.r.backup);
    assert.match(await aviso(), /a cópia do rascunho de antes dele não está mais em backups\//);
    fs.writeFileSync(g.r.backup, guardado);

    const antes = sim.sets().length;
    const d = await n.gravarDesfazer(o);
    assert.strictEqual(d.r.gravado, true);
    assert.match(d.texto, /Rascunho de volta ao que era, gravado e conferido\..*\nNada foi publicado: .*\nRecarregue \(F5\)/);
    assert.strictEqual(sim.sets().length, antes + 1);
    const agora = path.join(raiz, 'agora.json');
    await n.pullDoBot({ bot: DEV, cred, arquivo: agora, leitura: LEITURA });
    assert.deepStrictEqual(lerJson(agora), lerJson(base));
    assert.match(await aviso(), /já foi a volta do anterior/);

    const credPrd = n.montarCredencial(PRD, 'segredo-prd', sim.url);
    await assert.rejects(n.simularDesfazer({ ...o, bot: PRD, cred: credPrd }), /PRD é somente leitura/);
    await assert.rejects(n.gravarDesfazer({ ...o, bot: PRD, cred: credPrd }), /PRD é somente leitura/);
  } finally { await sim.fechar(); }
});

test('push: a simulação avisa do Recurso que não está no bot nem no roteador, sem impedir o envio', async () => {
  const sim = await simulador({ recursos: { lojaOpcoesMenu: '{}', lojaFormatoPedido: '{}' } });
  const rot = await simulador({ recursos: { doRoteador: 'x' } });
  try {
    const raiz = tmp();
    const cred = n.montarCredencial(DEV, 'segredo-dev', sim.url);
    const base = n.arquivoDoPull(raiz, DEV);
    await n.pullDoBot({ bot: DEV, cred, arquivo: base, leitura: LEITURA });
    const fluxo = lerJson(base);
    const id = Object.keys(fluxo).find((k) => fluxo[k] && fluxo[k].$title === 'Horários');
    fluxo[id].$contentActions.find((c) => c.action).action.settings.content = '{{resource.doRoteador}} {{resource.errado}}';
    const editado = path.join(raiz, 'editado.json');
    fs.writeFileSync(editado, JSON.stringify(fluxo, null, 2));
    const o = { bot: DEV, nome: 'dev', cred, fluxo: editado, base, leitura: LEITURA };
    const ROTEADOR = { id: 'roteadorexemplo', ambiente: 'prd' };
    const roteador = { nome: 'roteador', bot: ROTEADOR, cred: n.montarCredencial(ROTEADOR, 'segredo-roteador', rot.url) };

    const s = await n.simularPush({ ...o, roteador });
    assert.deepStrictEqual(s.r.nomes.novos.map((x) => x.nome), ['errado']);
    assert.match(s.texto, /sem definição \(só aviso, não impede o envio\): 1 novo\(s\).*\n {2}! Horários: o Recurso "errado" não está no bot nem no roteador \(roteador\)/);
    assert.match(n.resumoDoPush('dev', DEV, s.r), /Sem definição \(variável ou Recurso\): errado \(veja o painel Saída\)\./);
    for (const [r, motivo] of [[{ nome: 'outro' }, /"outro" \(ele não está no bots\.json\)/], [{ ...roteador, cred: null }, /"roteador" \(sem chave no cofre\)/]]) assert.match((await n.simularPush({ ...o, roteador: r })).texto, motivo);
    assert.strictEqual(sim.sets().length + rot.sets().length, 0);
    assert.strictEqual((await n.gravarPush({ ...o, roteador, backupDir: path.join(raiz, 'backups') })).r.gravado, true);
  } finally { await sim.fechar(); await rot.fechar(); }
});

test('push: erro novo recusa a gravação; PRD recusado antes de qualquer acesso', async () => {
  const sim = await simulador();
  try {
    const raiz = tmp();
    const cred = n.montarCredencial(DEV, 'segredo-dev', sim.url);
    const base = n.arquivoDoPull(raiz, DEV);
    await n.pullDoBot({ bot: DEV, cred, arquivo: base, leitura: LEITURA });
    const fluxo = lerJson(base);
    const id = Object.keys(fluxo).find((k) => fluxo[k] && fluxo[k].$title === 'Horários');
    fluxo[id].$defaultOutput = { stateId: 'nao-existe', $invalid: false };
    const comErro = path.join(raiz, 'com-erro.json');
    fs.writeFileSync(comErro, JSON.stringify(fluxo, null, 2));
    const o = { bot: DEV, nome: 'dev', cred, fluxo: comErro, base, leitura: LEITURA, backupDir: path.join(raiz, 'backups') };
    const s = await n.simularPush(o);
    assert.ok(s.r.conferencia.novos.length >= 1);
    assert.match(n.resumoDoPush('dev', DEV, s.r), /erro\(s\) novo\(s\)/);
    await assert.rejects(n.gravarPush(o), (e) => e.codigo === 'erros-novos');
    assert.strictEqual(sim.sets().length, 0);
    const antes = sim.comandos.length;
    const credPrd = n.montarCredencial(PRD, 'segredo-prd', sim.url);
    const p = { ...o, bot: PRD, nome: 'prd', cred: credPrd };
    await assert.rejects(n.simularPush(p), /PRD é somente leitura/);
    await assert.rejects(n.gravarPush(p), /PRD é somente leitura/);
    await assert.rejects(n.simularRecursos({ ...p, pasta: raiz }), /PRD é somente leitura/);
    await assert.rejects(n.gravarRecursos({ ...p, pasta: raiz }), /PRD é somente leitura/);
    assert.throws(() => n.cliente(PRD, credPrd, true), /PRD/);
    assert.strictEqual(sim.comandos.length, antes, 'nada do PRD chegou ao simulador');
  } finally { await sim.fechar(); }
});

test('recursos push: simulação mostra o plano; valor não conferido só com sobrescrever; backup dos substituídos', async () => {
  const sim = await simulador();
  try {
    const raiz = tmp();
    const cred = n.montarCredencial(HMG, 'segredo-hmg', sim.url);
    const rp = await n.recursosPullDoBot({ bot: HMG, nome: 'hmg', cred, pasta: n.pastaDosRecursos(raiz, HMG), leitura: LEITURA });
    fs.writeFileSync(path.join(rp.pasta, 'saudacao.txt'), 'Olá, tudo bem?\n');
    fs.writeFileSync(path.join(rp.pasta, 'novo.txt'), 'novo\n');
    const o = { bot: HMG, nome: 'hmg', cred, pasta: rp.pasta, leitura: LEITURA, backupDir: path.join(raiz, 'backups') };
    const s = await n.simularRecursos(o);
    assert.strictEqual(s.r.plano.aGravar.length, 2);
    assert.match(n.resumoDosRecursos('hmg', HMG, s.r.plano), /1 novo\(s\), 1 alterado\(s\), 1 igual/);
    assert.strictEqual(sim.sets().length, 0);
    const g = await n.gravarRecursos(o);
    assert.strictEqual(g.r.gravado, true);
    assert.ok(g.r.backup && fs.existsSync(path.join(g.r.backup, 'saudacao.txt')));
    assert.strictEqual(sim.sets().length, 2);
    // Pasta sem manifesto: alterar um Recurso existente exige sobrescrever.
    const solta = path.join(raiz, 'solta');
    fs.mkdirSync(solta);
    fs.writeFileSync(path.join(solta, 'saudacao.txt'), 'Oi\n');
    const s2 = await n.simularRecursos({ ...o, pasta: solta });
    assert.strictEqual(s2.r.plano.semConferencia.length, 1);
    assert.match(n.resumoDosRecursos('hmg', HMG, s2.r.plano), /não conferido: saudacao \(sem manifesto/);
    await assert.rejects(n.gravarRecursos({ ...o, pasta: solta }), /sobrescrever/);
    const g2 = await n.gravarRecursos({ ...o, pasta: solta, sobrescrever: true });
    assert.strictEqual(g2.r.gravado, true);
  } finally { await sim.fechar(); }
});

test('antes de gravar: em HMG e em bot sem DEV nem HMG no nome e no id, a pessoa digita o nome', () => {
  const dev = { id: 'lojaexemplodev', ambiente: 'dev' };
  assert.strictEqual(n.pedidoDoNome('loja-dev', dev), null);
  assert.match(n.pedidoDoNome('loja-hmg', { id: 'lojaexemplohmg', ambiente: 'hmg' }).titulo, /^Gravar em HMG: loja-hmg$/);
  const semMarca = { id: 'lojaexemplo', ambiente: 'dev' };
  const p = n.pedidoDoNome('loja', semMarca);
  assert.strictEqual(p.titulo, 'Conferir o bot antes de gravar: loja');
  assert.match(p.texto, /^Atenção: nem o nome "loja" nem o id "lojaexemplo" têm DEV ou HMG.* Digite loja para gravar mesmo assim$/);
  assert.match(n.pedidoDoNome('loja-dev', { id: 'lojaexemploprd', ambiente: 'dev' }).texto, /o id "lojaexemploprd" parece de produção/);

  const r = { plano: { adicionados: [], removidos: [], alterados: [{}], iguais: false }, conferencia: { novos: [] } };
  assert.match(n.resumoDoPush('loja', semMarca, r), /\nATENÇÃO: nem o nome "loja" .* No próximo passo, você digita o nome do bot para confirmar\.\nBlocos: /);
  assert.doesNotMatch(n.resumoDoPush('loja-dev', dev, r), /ATENÇÃO/);
  const plano = { itens: [], semConferencia: [] };
  assert.match(n.resumoDosRecursos('loja', semMarca, plano), /\nATENÇÃO: /);
  assert.doesNotMatch(n.resumoDosRecursos('loja-dev', dev, plano), /ATENÇÃO/);
});
