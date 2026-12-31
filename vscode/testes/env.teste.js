'use strict';
// Importar bots de um arquivo .env (sem VS Code). Só chaves fictícias.
const test = require('node:test');
const assert = require('node:assert');
const n = require('../out/nucleo');

const cab = (id, chave = 'segredo-de-teste') => 'Key ' + Buffer.from(`${id}:${chave}`, 'utf8').toString('base64');
const URL_OK = 'https://contrato-teste.http.msging.net/commands';

test('.env: cada chave vira um bot, com o id da chave, o nome da variável e o ambiente do nome', () => {
  const env = [
    '\uFEFF# comentário',
    `BLIP_COMMANDS_URL="${URL_OK}"`,
    `BLIP_AUTH_LOJA_DEV=${cab('lojateste1dev')}`,
    `export BLIP_ID_LOJA_HMG=lojateste1hmg`,
    `BLIP_ACCESSKEY_LOJA_HMG='chave-ficticia'`,
    `BLIP_AUTH_SUPORTE=${cab('suportetesteprd')}`,
    `BLIP_AUTH_OUTRO=${cab('semambiente')}`,
    'BLIP_AUTH_VAZIO=',
  ].join('\r\n');
  const r = n.botsDoEnv(env, {});
  assert.strictEqual(r.url, URL_OK);
  assert.deepStrictEqual(r.bots.map((b) => [b.nome, b.id, b.ambiente, b.authEnv, b.cadastrado]), [
    ['loja-dev', 'lojateste1dev', 'dev', 'BLIP_AUTH_LOJA_DEV', false],
    ['loja-hmg', 'lojateste1hmg', 'hmg', 'BLIP_AUTH_LOJA_HMG', false],
    ['suporte', 'suportetesteprd', 'prd', 'BLIP_AUTH_SUPORTE', false],
    ['outro', 'semambiente', null, 'BLIP_AUTH_OUTRO', false],
  ]);
  assert.strictEqual(r.bots[1].auth, cab('lojateste1hmg', 'chave-ficticia'));
  assert.deepStrictEqual(r.problemas, []);
  assert.match(r.avisos.join('\n'), /VAZIO: sem valor/);
});

test('.env: bots já cadastrados, nomes repetidos, chave de outro bot e linhas com problema', () => {
  const cadastrados = {
    'loja-dev': { id: 'lojateste1dev', ambiente: 'dev', authEnv: 'BLIP_AUTH_LOJA_DEV' },
    suporte: { id: 'outrobotqualquer', ambiente: 'hmg' },
    velho: { id: 'botvelhodev', ambiente: 'dev', authEnv: 'BLIP_AUTH_VELHO' },
  };
  const env = [
    `BLIP_COMMANDS_URL=${URL_OK}`,
    `BLIP_AUTH_LOJA_DEV=${cab('lojateste1dev')}`,
    `BLIP_AUTH_SUPORTE_DEV=${cab('suporte2dev')}`,
    `BLIP_AUTH_SUPORTE=${cab('suportenovodev')}`,
    `BLIP_AUTH_VELHO=${cab('trocadodev')}`,
    `BLIP_AUTH_REPETIDO=${cab('lojateste1dev')}`,
    'BLIP_AUTH_SEMKEY=abc',
    'BLIP_ID_METADE=xyz',
  ].join('\n');
  const r = n.botsDoEnv(env, cadastrados);
  assert.deepStrictEqual(r.bots.map((b) => [b.nome, b.id, b.cadastrado]), [
    ['loja-dev', 'lojateste1dev', true],
    ['suporte-dev', 'suporte2dev', false],
    ['suporte', 'suportenovodev', true],
    ['velho', 'trocadodev', true],
  ]);
  // O mesmo bot, sem nada a mudar; pelo nome ou pela variável, o .env traz outro bot, com o que mudaria.
  assert.deepStrictEqual(r.bots.map((b) => [b.por, b.idAtual, b.nomeLivre, b.mudancas.map(n.textoDaMudanca)]), [
    ['id', 'lojateste1dev', undefined, []],
    [undefined, undefined, undefined, []],
    ['nome', 'outrobotqualquer', 'suporte-2', ['id: outrobotqualquer → suportenovodev', 'ambiente: HMG → DEV', 'variável: (vazio) → BLIP_AUTH_SUPORTE']],
    ['variavel', 'botvelhodev', undefined, ['id: botvelhodev → trocadodev']],
  ]);
  const outro = n.comoOutroBot(r.bots[2]);
  assert.deepStrictEqual([outro.nome, outro.cadastrado, outro.authEnv], ['suporte-2', false, 'BLIP_AUTH_SUPORTE']);
  const tudo = [...r.problemas, ...r.avisos].join('\n');
  assert.match(tudo, /REPETIDO: é o mesmo bot \(lojateste1dev\) de LOJA_DEV/);
  assert.match(tudo, /BLIP_AUTH_SEMKEY: o valor deve começar com "Key "/);
  assert.match(tudo, /METADE: falta BLIP_ACCESSKEY_METADE/);
  // Nenhuma mensagem traz a chave.
  assert.doesNotMatch(tudo, /segredo-de-teste|c2VncmVkby1kZS10ZXN0ZQ/);
});

test('.env: sem chaves de bot é problema; bots.json recebe só id, ambiente e authEnv', () => {
  assert.match(n.botsDoEnv('BLIP_COMMANDS_URL=x\nOUTRA=1', {}).problemas[0], /nenhuma chave de bot/);
  const r = n.botsDoEnv(`BLIP_AUTH_A_DEV=${cab('adev')}`, {});
  assert.strictEqual(r.url, null);
  const texto = n.botsJsonDoEnv(JSON.stringify({ _comentario: 'manter', bots: { b: { id: 'b', ambiente: 'prd' } } }), r.bots);
  const d = JSON.parse(texto);
  assert.strictEqual(d._comentario, 'manter');
  assert.deepStrictEqual(d.bots, { b: { id: 'b', ambiente: 'prd' }, 'a-dev': { id: 'adev', ambiente: 'dev', authEnv: 'BLIP_AUTH_A_DEV' } });
  assert.doesNotMatch(texto, /Key|segredo/);
  assert.deepStrictEqual(JSON.parse(n.botsJsonDoEnv(null, r.bots)).bots['a-dev'].id, 'adev');
  assert.throws(() => n.botsJsonDoEnv(null, [{ ...r.bots[0], ambiente: null }]), /falta o ambiente/);
  assert.strictEqual(n.ambienteDoNome('X', 'meubothom'), 'hmg');
  assert.strictEqual(n.ambienteDoNome('LOJA_PROD', 'x'), 'prd');
  assert.strictEqual(n.ambienteDoNome('LOJA_DEV', 'lojaprd'), null, 'nome e id discordam: a pessoa escolhe');
  assert.strictEqual(n.ambienteDoNome('LOJA', 'lojaexemplo'), null);
});

test('.env sobre bots que já existem: o ambiente e os outros campos do cadastro ficam', () => {
  const arquivo = JSON.stringify({ bots: {
    // Cadastrado como prd, mas o nome e o id dizem dev: a importação não rebaixa a proteção.
    'loja-dev': { id: 'lojatestedev', ambiente: 'prd', observacao: 'não mexer' },
    semAmbiente: { id: 'botincompletohmg', ambiente: 'producao', dono: 'eu' },
    'so-nome-dev': { dono: 'equipe' },
    outro: { id: 'outrohmg', ambiente: 'hmg' },
  } }, null, 2);
  const env = [`BLIP_AUTH_LOJA_DEV=${cab('lojatestedev')}`, `BLIP_AUTH_INCOMPLETO=${cab('botincompletohmg')}`, `BLIP_AUTH_SO_NOME_DEV=${cab('sonomedev')}`].join('\n');
  const r = n.botsDoEnv(env, n.lerBots(arquivo).cadastros);
  assert.deepStrictEqual(r.bots.map((b) => [b.nome, b.por, b.ambiente]), [['loja-dev', 'id', 'prd'], ['semAmbiente', 'id', 'hmg'], ['so-nome-dev', 'nome', 'dev']]);
  assert.match(r.avisos.join('\n'), /loja-dev: .* parece DEV, mas o bots\.json diz PRD; o ambiente não muda/);
  assert.deepStrictEqual(r.bots[1].mudancas.map(n.textoDaMudanca), ['ambiente: "producao" (não vale) → HMG', 'variável: (vazio) → BLIP_AUTH_INCOMPLETO']);
  assert.deepStrictEqual(JSON.parse(n.botsJsonDoEnv(arquivo, r.bots)).bots, {
    'loja-dev': { id: 'lojatestedev', ambiente: 'prd', observacao: 'não mexer', authEnv: 'BLIP_AUTH_LOJA_DEV' },
    semAmbiente: { id: 'botincompletohmg', ambiente: 'hmg', dono: 'eu', authEnv: 'BLIP_AUTH_INCOMPLETO' },
    'so-nome-dev': { dono: 'equipe', id: 'sonomedev', ambiente: 'dev', authEnv: 'BLIP_AUTH_SO_NOME_DEV' },
    outro: { id: 'outrohmg', ambiente: 'hmg' },
  });
  // Sem nada aceito, ou com tudo em dia, o texto do arquivo é o mesmo, com a formatação da pessoa.
  assert.strictEqual(n.botsJsonDoEnv(arquivo, []), arquivo);
  assert.throws(() => n.botsJsonDoEnv(arquivo, [{ ...r.bots[0], cadastrado: false }]), /já existe no bots\.json/);
});

test('.env sobre bots que já existem: o id vale mais que a variável, e a variável não fica em dois cadastros', () => {
  const cadastrados = { a: { id: 'umdev', ambiente: 'dev', authEnv: 'BLIP_AUTH_A' }, b: { id: 'doisdev', ambiente: 'dev', authEnv: 'BLIP_AUTH_B' } };
  // A variável A agora tem a chave do bot de "b".
  let r = n.botsDoEnv(`BLIP_AUTH_A=${cab('doisdev')}`, cadastrados);
  assert.deepStrictEqual(r.bots.map((b) => [b.nome, b.por, b.mudancas]), [['b', 'id', []]]);
  assert.match(r.avisos.join('\n'), /BLIP_AUTH_A já é a variável de a no bots\.json; a de b não muda/);
  // O mesmo bot em duas variáveis: vale a do cadastro, mesmo não sendo a primeira.
  r = n.botsDoEnv(`BLIP_AUTH_NOVA=${cab('umdev', 'x1')}\nBLIP_AUTH_A=${cab('umdev', 'x2')}`, cadastrados);
  assert.deepStrictEqual(r.bots.map((b) => [b.nome, b.authEnv, b.mudancas]), [['a', 'BLIP_AUTH_A', []]]);
  assert.strictEqual(r.bots[0].auth, cab('umdev', 'x2'));
  // "a" passou para outra variável e a antiga trouxe um bot novo: ninguém toma o cadastro de ninguém.
  r = n.botsDoEnv(`BLIP_AUTH_A=${cab('tresdev')}\nBLIP_AUTH_C=${cab('umdev')}`, cadastrados);
  assert.deepStrictEqual(r.bots.map((b) => [b.nome, b.id, b.cadastrado]), [['a-2', 'tresdev', false], ['a', 'umdev', true]]);
  const so = (bots) => n.variaveisRepetidas(n.botsJsonDoEnv(JSON.stringify({ bots: cadastrados }), bots));
  assert.deepStrictEqual(so(r.bots), []);
  assert.match(so([r.bots[0]])[0], /BLIP_AUTH_A está em a e a-2/);
});
