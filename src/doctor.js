'use strict';
// doctor: confere se a pasta atual está pronta para falar com o Blip, sem gravar nada.
// Olha o Node, o .env, o bots.json, o endereço da API, cada chave (formato e se é do bot
// cadastrado) e, fora do modo --offline, lê o rascunho e o publicado de cada bot.
// Nunca mostra o valor de uma chave: só nomes de variáveis e o id do bot.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { BlipClient, nomeBucket } = require('./client');
const { diffFluxos } = require('./diff');
const F = require('./flow');

const AMBIENTES = ['dev', 'hmg', 'prd'];
const LOCAIS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

// Decodifica "Key <base64(id:chave)>" e diz se o formato bate, sem expor a chave.
function lerChave(auth) {
  const b64 = String(auth).replace(/^Key\s+/, '').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { valida: false };
  const texto = Buffer.from(b64, 'base64').toString('utf8');
  const i = texto.indexOf(':');
  if (i <= 0 || i === texto.length - 1) return { valida: false };
  return { valida: true, id: texto.slice(0, i) };
}

// Variáveis que o bot usa, nas duas formas aceitas por config.credencial.
function variaveisDoBot(bot) {
  const sufixo = String(bot.authEnv || '').replace(/^BLIP_AUTH_/, '');
  return [bot.authEnv, `BLIP_ID_${sufixo}`, `BLIP_ACCESSKEY_${sufixo}`].filter(Boolean);
}

function contarBlocos(dados) {
  if (!dados || typeof dados !== 'object') return 0;
  return F.blocos(F.abrir(dados).fluxo).length;
}

// fetch com prazo: sem isso, um endereço que não responde deixa o doctor parado.
function fetchComPrazo(fetchImpl, ms) {
  const base = fetchImpl || globalThis.fetch;
  return (url, init = {}) => base(url, { ...init, signal: AbortSignal.timeout(ms) });
}

function explicarFalha(e, ambiente, local = false) {
  const msg = e && e.message ? e.message : String(e);
  if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return `${msg.replace(/\.$/, '')} (o endereço não respondeu a tempo)`;
  if (/fetch failed/.test(msg)) {
    const temProxy = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'].some((v) => ambiente[v]);
    const dica = temProxy && !ambiente.NODE_USE_ENV_PROXY && !local
      ? '; há um proxy configurado no sistema e o Node só o usa com NODE_USE_ENV_PROXY=1 (Node 22+)'
      : '; confira a rede, o endereço em BLIP_COMMANDS_URL e o proxy';
    return `${msg}${dica}`;
  }
  if (/^HTTP 40[13]\b/.test(msg)) return `${msg} (o Blip recusou a chave: confira se ela não foi revogada ou trocada no portal)`;
  return msg;
}

async function diagnosticar({
  raiz = process.cwd(), ambiente = process.env, nome = null, offline = false,
  fetchImpl, prazoMs = 30000, leitura = { tentativas: 2, espera: 1000 }, versaoNode = process.versions.node,
  // Por parâmetro, para quem não usa .env e bots.json (o cofre do editor): bots no formato do bots.json,
  // chaves por nome do bot ("Key ..." ou { id, chave }) e o endereço da API. O que vier aqui vale mais.
  bots: botsInformados = null, credenciais = {}, url: urlInformada = null,
} = {}) {
  const itens = [];
  const add = (secao, nivel, texto) => itens.push({ secao, nivel, texto });

  // Node
  const major = Number(String(versaoNode).split('.')[0]);
  if (major >= 18) add('Node', 'ok', `Node ${versaoNode}`);
  else add('Node', 'erro', `Node ${versaoNode}: o blipflow precisa do Node 18 ou mais novo`);

  // .env
  const arqEnv = path.join(raiz, '.env');
  const doArquivo = config.lerEnv(arqEnv);
  const temEnv = fs.existsSync(arqEnv);
  if (temEnv) add('Arquivos', 'ok', `.env encontrado (${Object.keys(doArquivo).length} variável(is))`);
  else if (!botsInformados) add('Arquivos', 'aviso', '.env não existe nesta pasta: só as variáveis do sistema serão usadas (copie .env.example para .env)');
  const env = { ...doArquivo, ...ambiente };

  // bots.json
  const arqBots = path.join(raiz, 'bots.json');
  let bots = null;
  if (botsInformados) {
    if (typeof botsInformados !== 'object' || Array.isArray(botsInformados) || !Object.keys(botsInformados).length) add('Arquivos', 'erro', 'os bots informados por parâmetro devem ser um objeto { nome: { id, ambiente } } com pelo menos um bot');
    else { bots = botsInformados; add('Arquivos', 'ok', `${Object.keys(bots).length} bot(s) informados por parâmetro: ${Object.keys(bots).join(', ')}`); }
  } else if (!fs.existsSync(arqBots)) {
    add('Arquivos', 'erro', 'bots.json não existe nesta pasta (copie bots.example.json para bots.json); o blipflow procura .env e bots.json na pasta atual');
  } else {
    try {
      const lido = JSON.parse(fs.readFileSync(arqBots, 'utf8').replace(/^﻿/, ''));
      if (!lido || typeof lido.bots !== 'object' || lido.bots === null || Array.isArray(lido.bots)) {
        add('Arquivos', 'erro', 'bots.json não tem o objeto "bots" (veja bots.example.json)');
      } else if (!Object.keys(lido.bots).length) {
        add('Arquivos', 'erro', 'bots.json não tem nenhum bot cadastrado');
      } else {
        bots = lido.bots;
        add('Arquivos', 'ok', `bots.json com ${Object.keys(bots).length} bot(s): ${Object.keys(bots).join(', ')}`);
      }
    } catch (e) {
      add('Arquivos', 'erro', `bots.json não é um JSON válido: ${e.message}`);
    }
  }

  // Segredos fora do git (só se a pasta for um repositório).
  if (fs.existsSync(path.join(raiz, '.git'))) {
    const arqIgnore = path.join(raiz, '.gitignore');
    const linhas = fs.existsSync(arqIgnore) ? fs.readFileSync(arqIgnore, 'utf8').split(/\r?\n/).map((l) => l.trim()) : [];
    const faltam = ['.env', 'bots.json'].filter((n) => !linhas.includes(n) && !linhas.includes(`/${n}`));
    if (faltam.length) add('Arquivos', 'aviso', `o .gitignore não lista ${faltam.join(' nem ')}: confira com "git check-ignore -v .env bots.json" antes de pôr chaves`);
    else add('Arquivos', 'ok', '.env e bots.json estão no .gitignore');
  }

  // Variáveis do sistema que escondem o .env (inclusive vazias).
  const relevantes = new Set(['BLIP_COMMANDS_URL', ...Object.values(bots || {}).flatMap((b) => (b && typeof b === 'object' ? variaveisDoBot(b) : []))]);
  for (const v of relevantes) {
    if (v in doArquivo && v in ambiente && ambiente[v] !== doArquivo[v]) {
      add('Arquivos', 'aviso', `${v} está definida no sistema${ambiente[v] === '' ? ' (vazia)' : ''} e vale mais que o valor do .env`);
    }
  }

  // Endereço da API
  let urlOk = false;
  let local = false;
  const url = urlInformada || env.BLIP_COMMANDS_URL;
  if (!url) add('Endereço da API', 'erro', 'BLIP_COMMANDS_URL não definido (veja .env.example)');
  else if (/CONTRATO/.test(url)) add('Endereço da API', 'erro', 'BLIP_COMMANDS_URL ainda é o exemplo do .env.example: troque CONTRATO pelo endereço do seu contrato');
  else {
    let u = null;
    try { u = new URL(url); } catch { add('Endereço da API', 'erro', `BLIP_COMMANDS_URL não é um endereço válido: ${url}`); }
    if (u) {
      urlOk = true;
      local = LOCAIS.has(u.hostname);
      if (u.protocol === 'http:' && !LOCAIS.has(u.hostname)) add('Endereço da API', 'aviso', `BLIP_COMMANDS_URL usa http sem s: as chaves iriam sem criptografia para ${u.host}`);
      else if (!['http:', 'https:'].includes(u.protocol)) { urlOk = false; add('Endereço da API', 'erro', `BLIP_COMMANDS_URL deve começar com https:// (veio ${u.protocol})`); }
      if (urlOk && !/\/commands\/?$/.test(u.pathname)) add('Endereço da API', 'aviso', `BLIP_COMMANDS_URL normalmente termina em /commands (veio ${u.pathname})`);
      if (urlOk) add('Endereço da API', 'ok', `BLIP_COMMANDS_URL aponta para ${u.host}${LOCAIS.has(u.hostname) ? ' (máquina local: simulador?)' : ''}`);
    }
  }

  // Bots
  if (bots) {
    let nomes = Object.keys(bots);
    if (nome) {
      if (!bots[nome]) { add(`Bot ${nome}`, 'erro', `bot "${nome}" não está em bots.json (cadastrados: ${nomes.join(', ')})`); nomes = []; }
      else nomes = [nome];
    }
    const porId = {};
    for (const [n, b] of Object.entries(bots)) if (b && b.id) (porId[b.id] = porId[b.id] || []).push(n);

    for (const n of nomes) {
      const secao = `Bot ${n}`;
      const bot = bots[n];
      if (!bot || typeof bot !== 'object') { add(secao, 'erro', 'o cadastro deve ser um objeto com id, ambiente e authEnv'); continue; }
      let pronto = true;
      const falta = (msg) => { pronto = false; add(secao, 'erro', msg); };

      if (!bot.id) falta('sem "id": o identificador do bot no Blip');
      else if (porId[bot.id].length > 1) add(secao, 'aviso', `o id "${bot.id}" também está cadastrado como ${porId[bot.id].filter((x) => x !== n).join(', ')}`);

      if (!AMBIENTES.includes(bot.ambiente)) {
        falta(`"ambiente" deve ser dev, hmg ou prd (veio ${JSON.stringify(bot.ambiente)}); o push só recusa "prd", então este bot poderia ser gravado`);
      } else if (bot.ambiente === 'prd') add(secao, 'ok', 'ambiente prd: somente leitura (o push recusa)');
      else add(secao, 'ok', `ambiente ${bot.ambiente}`);

      let auth = null;
      const informada = credenciais && Object.prototype.hasOwnProperty.call(credenciais, n);
      if (informada) {
        try {
          auth = config.credencialInformada(credenciais[n]);
          const chave = lerChave(auth);
          if (!chave.valida) { falta('a chave informada por parâmetro não tem o formato esperado (base64 de "id:chave")'); auth = null; }
          else if (bot.id && chave.id !== bot.id) { falta(`a chave informada por parâmetro é do bot "${chave.id}", mas o cadastro pede "${bot.id}"`); auth = null; }
          else add(secao, 'ok', `chave informada por parâmetro, do bot "${chave.id}"`);
        } catch (e) { falta(e.message); }
      } else if (!bot.authEnv) falta('sem "authEnv": o nome da variável do .env com a chave deste bot');
      else {
        try {
          auth = config.credencial(bot, env);
          const forma = env[bot.authEnv] ? bot.authEnv : variaveisDoBot(bot).slice(1).join(' + ');
          const chave = lerChave(auth);
          if (!chave.valida) { falta(`a chave em ${forma} não tem o formato esperado (base64 de "id:chave")`); auth = null; }
          else if (bot.id && chave.id !== bot.id) { falta(`a chave em ${forma} é do bot "${chave.id}", mas o cadastro pede "${bot.id}"`); auth = null; }
          else add(secao, 'ok', `chave em ${forma}, do bot "${chave.id}"`);
        } catch (e) { falta(e.message); }
      }

      if (offline) continue;
      if (!pronto || !urlOk || !auth) { add(secao, 'info', 'leitura no Blip não testada: corrija os itens acima'); continue; }

      const client = new BlipClient({ url, auth, bot, permitirEscrita: false, fetchImpl: fetchComPrazo(fetchImpl, prazoMs) });
      const ler = (estado) => client.comando({ method: 'get', uri: `/buckets/${nomeBucket(estado, 'fluxo')}` }, leitura).then((r) => r.resource);
      let rascunho;
      try {
        rascunho = await ler('working');
        add(secao, 'ok', `leu o rascunho do fluxo (${contarBlocos(rascunho)} blocos)`);
      } catch (e) { add(secao, 'erro', `não leu o rascunho: ${explicarFalha(e, ambiente, local)}`); continue; }
      try {
        const publicado = await ler('published');
        const d = diffFluxos(F.abrir(publicado).fluxo, F.abrir(rascunho).fluxo);
        if (d.iguais) add(secao, 'ok', `leu o publicado (${contarBlocos(publicado)} blocos): igual ao rascunho`);
        else add(secao, 'aviso', `o rascunho tem alterações não publicadas (${d.adicionados.length} novos, ${d.removidos.length} removidos, ${d.alterados.length} alterados): o push vai pedir --aceitar-rascunho`);
      } catch (e) { add(secao, 'aviso', `não leu o publicado (o bot pode nunca ter sido publicado): ${explicarFalha(e, ambiente, local)}`); }
    }
  }

  const conta = (nv) => itens.filter((i) => i.nivel === nv).length;
  return { itens, ok: conta('ok'), erros: conta('erro'), avisos: conta('aviso') };
}

const SIMBOLO = { ok: '✓', erro: '✗', aviso: '!', info: '·' };

function relatorioDoctor(r) {
  const linhas = [];
  let secao = null;
  for (const i of r.itens) {
    if (i.secao !== secao) { if (secao !== null) linhas.push(''); linhas.push(i.secao); secao = i.secao; }
    linhas.push(`  ${SIMBOLO[i.nivel]} ${i.texto}`);
  }
  linhas.push('', `${r.ok} ok · ${r.erros} erro(s) · ${r.avisos} aviso(s)`);
  return linhas.join('\n');
}

module.exports = { diagnosticar, relatorioDoctor, lerChave };
