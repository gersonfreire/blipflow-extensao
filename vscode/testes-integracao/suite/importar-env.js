'use strict';
// Importar um .env sobre um bots.json que já tem bots: os novos entram, os que já existem só mudam com
// confirmação. Usado com a pasta aberta (index.js) e sem nenhuma (sem-pasta.js). Chaves fictícias; nada
// aqui fala com o Blip.
const vscode = require('vscode');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

// Porta sem ninguém: se o indicador do rascunho tentar ler um destes bots, não sai da máquina.
const URL_A = 'http://127.0.0.1:1/commands';
const cab = (id, chave) => 'Key ' + Buffer.from(`${id}:${chave}`).toString('base64');

module.exports = async function importarSobreBotsExistentes(ext, pasta) {
  const c = ext.conexao;
  const botsJson = path.join(c.raiz(), 'bots.json');
  const env = path.join(pasta, 'existentes.env');
  const chaves = ['ficticia-loja-1', 'ficticia-loja-2', 'ficticia-prd-1', 'ficticia-prd-2', 'ficticia-suporte', 'ficticia-vendas', 'ficticia-contato'];
  // Ids só deste teste: os outros deixam chaves no cofre.
  const ids = ['lojaimportadev', 'lojaimportaprd', 'suportenovodev', 'vendasexemplohmg', 'contatonovodev'];
  const gravarEnv = (linhas) => fs.writeFileSync(env, [`BLIP_COMMANDS_URL=${URL_A}`, ...linhas].join('\n') + '\n');
  const ler = () => JSON.parse(fs.readFileSync(botsJson, 'utf8'));
  const chaveDe = async (id) => { const x = await c.credencial({ id, ambiente: 'dev' }); return x && x.auth; };
  const fila = []; const vistos = [];
  c.usarInteracao({
    escolher: async (i, o) => { throw new Error(`pergunta não esperada: ${o.placeHolder}`); },
    escrever: async (o) => { throw new Error(`pergunta não esperada: ${o.title}`); },
    confirmar: async (m, d, ...botoes) => {
      vistos.push(`${m}\n${d}`);
      const f = fila.shift();
      assert.ok(f, `confirmação sem resposta preparada: ${m}`);
      return f(m, d, botoes);
    },
  });
  const importar = async (...respostas) => {
    fila.push(...respostas);
    const n = await c.importarChavesDoEnv(vscode.Uri.file(env));
    assert.strictEqual(fila.length, 0, 'sobrou resposta preparada');
    return n;
  };
  const inicial = { _comentario: 'manter', bots: {
    'loja-dev': { id: 'lojaimportadev', ambiente: 'dev', authEnv: 'BLIP_AUTH_LOJA_DEV', observacao: 'minha' },
    'meu-prd': { id: 'lojaimportaprd', ambiente: 'prd' },
    'suporte-dev': { id: 'suporteantigodev', ambiente: 'dev', authEnv: 'BLIP_AUTH_SUPORTE_DEV', dono: 'equipe' },
    quieto: { id: 'botquietohmg', ambiente: 'hmg' },
  } };
  const VENDAS = { id: 'vendasexemplohmg', ambiente: 'hmg', authEnv: 'BLIP_AUTH_VENDAS_HMG' };
  try {
    fs.mkdirSync(path.dirname(botsJson), { recursive: true });
    fs.writeFileSync(botsJson, JSON.stringify(inicial, null, 2));
    const linhas = (loja, prd) => [`BLIP_AUTH_LOJA_DEV=${cab('lojaimportadev', loja)}`, `BLIP_AUTH_LOJA=${cab('lojaimportaprd', prd)}`,
      `BLIP_AUTH_SUPORTE_DEV=${cab('suportenovodev', 'ficticia-suporte')}`, `BLIP_AUTH_VENDAS_HMG=${cab('vendasexemplohmg', 'ficticia-vendas')}`];
    gravarEnv(linhas('ficticia-loja-1', 'ficticia-prd-1'));

    // Cancelar não grava nada.
    assert.strictEqual(await importar(() => undefined), 0);
    assert.deepStrictEqual(ler(), inicial);
    assert.strictEqual(await chaveDe('vendasexemplohmg'), null);

    // Só os novos, e o cadastro com outro bot fica como está: entra um bot, o resto não muda nem no cofre.
    assert.strictEqual(await importar((m, d, botoes) => {
      assert.match(m, /^Importar 1 bot\(s\) do existentes\.env e atualizar 2 que já existem\?$/);
      assert.match(d, /• vendas-hmg \(vendasexemplohmg, HMG\)\n/);
      assert.match(d, /• loja-dev \(lojaimportadev, DEV\): põe a chave no cofre\n/);
      assert.match(d, /• meu-prd \(lojaimportaprd, PRD\): variável: \(vazio\) → BLIP_AUTH_LOJA; põe a chave no cofre\n/);
      assert.match(d, /Com outro bot no \.env \(pergunto um a um a seguir\): suporte-dev\./);
      assert.deepStrictEqual(botoes, ['Importar e atualizar', 'Escolher um a um', 'Só os novos']);
      return 'Só os novos';
    }, (m, d, botoes) => {
      assert.match(m, /suporte-dev é outro bot\. Trocar\?/);
      assert.match(d, /já tem suporte-dev com o bot suporteantigodev\. No \.env, BLIP_AUTH_SUPORTE_DEV é do bot suportenovodev\./);
      assert.match(d, /• id: suporteantigodev → suportenovodev/);
      assert.deepStrictEqual(botoes, ['Trocar', 'Manter como está']);
      return undefined;
    }), 1);
    assert.deepStrictEqual(ler(), { ...inicial, bots: { ...inicial.bots, 'vendas-hmg': VENDAS } });
    assert.ok(await chaveDe('vendasexemplohmg'));
    for (const id of ['lojaimportadev', 'lojaimportaprd', 'suportenovodev']) assert.strictEqual(await chaveDe(id), null, id);

    // Atualizar os que existem e trocar o outro: campos próprios, ambiente e ordem ficam.
    assert.strictEqual(await importar((m, d, botoes) => {
      assert.match(m, /^Atualizar 2 que já existem no bots\.json/);
      assert.match(d, /Já em dia: vendas-hmg\./);
      assert.deepStrictEqual(botoes, ['Atualizar', 'Escolher um a um']);
      return 'Atualizar';
    }, () => 'Trocar'), 3);
    const atualizado = { _comentario: 'manter', bots: {
      'loja-dev': inicial.bots['loja-dev'],
      'meu-prd': { id: 'lojaimportaprd', ambiente: 'prd', authEnv: 'BLIP_AUTH_LOJA' },
      'suporte-dev': { id: 'suportenovodev', ambiente: 'dev', authEnv: 'BLIP_AUTH_SUPORTE_DEV', dono: 'equipe' },
      quieto: inicial.bots.quieto, 'vendas-hmg': VENDAS,
    } };
    assert.deepStrictEqual(ler(), atualizado);
    assert.deepStrictEqual(Object.keys(ler().bots), Object.keys(atualizado.bots));
    assert.strictEqual(await chaveDe('lojaimportadev'), cab('lojaimportadev', 'ficticia-loja-1'));

    // O mesmo .env de novo: nada a mudar, nada a perguntar, o arquivo não é regravado.
    const mtime = fs.statSync(botsJson).mtimeMs;
    assert.strictEqual(await importar(), 0);
    assert.strictEqual(fs.statSync(botsJson).mtimeMs, mtime);

    // Um a um, com chaves novas: só o aceito troca a chave.
    gravarEnv(linhas('ficticia-loja-2', 'ficticia-prd-2'));
    assert.strictEqual(await importar(() => 'Escolher um a um',
      (m, d) => { assert.match(m, /^Atualizar loja-dev, que já existe\?$/); assert.match(d, /• troca a chave do cofre/); return 'Atualizar'; },
      (m) => { assert.match(m, /^Atualizar meu-prd/); return 'Manter como está'; }), 1);
    assert.strictEqual(await chaveDe('lojaimportadev'), cab('lojaimportadev', 'ficticia-loja-2'));
    assert.strictEqual(await chaveDe('lojaimportaprd'), cab('lojaimportaprd', 'ficticia-prd-1'));
    assert.deepStrictEqual(ler(), atualizado);

    // Mesmo nome, outro bot e outra variável: dá para ficar com os dois.
    fs.writeFileSync(botsJson, JSON.stringify({ bots: { contato: { id: 'contatoantigodev', ambiente: 'dev' } } }));
    gravarEnv([`BLIP_AUTH_CONTATO=${cab('contatonovodev', 'ficticia-contato')}`]);
    // O bots.json mudou durante a pergunta: nada é gravado, nem no cofre.
    const outroTexto = JSON.stringify({ bots: { contato: { id: 'contatoantigodev', ambiente: 'hmg' } } });
    assert.strictEqual(await importar(() => { fs.writeFileSync(botsJson, outroTexto); return 'Trocar'; }), 0);
    assert.strictEqual(fs.readFileSync(botsJson, 'utf8'), outroTexto);
    assert.strictEqual(await chaveDe('contatonovodev'), null);
    assert.strictEqual(await importar((m, d, botoes) => { assert.deepStrictEqual(botoes, ['Trocar', 'Cadastrar como contato-2', 'Manter como está']); return botoes[1]; }), 1);
    assert.deepStrictEqual(ler().bots, { contato: { id: 'contatoantigodev', ambiente: 'hmg' }, 'contato-2': { id: 'contatonovodev', ambiente: 'dev', authEnv: 'BLIP_AUTH_CONTATO' } });

    // Nenhuma chave nas perguntas, nos relatórios nem no bots.json.
    const textos = [...vistos, ...c.relatorios, fs.readFileSync(botsJson, 'utf8')].join('\n');
    for (const s of chaves) assert.ok(!textos.includes(s), 'chave num texto');
    for (const id of ids) for (const s of chaves) assert.ok(!textos.includes(cab(id, s).slice(4)), 'base64 num texto');
  } finally {
    c.usarInteracao({ escolher: async () => undefined, escrever: async () => undefined, confirmar: async (m, d, ...botoes) => botoes[0] });
    for (const id of ids) await c.esquecerChave({ tipo: 'bot', nome: id, bot: { id, ambiente: 'dev' } });
    fs.rmSync(botsJson, { force: true });
    fs.rmSync(env, { force: true });
    c.atualizar();
  }
};
