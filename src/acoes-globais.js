'use strict';
// push --parte acoes-globais: envia as ações globais de um bot ao RASCUNHO do Builder. Nunca publica.
// Mesmo padrão do push do fluxo e do "recursos push": sem confirmar é simulação; PRD é recusado; a base é
// o arquivo do pull; um valor que mudou no bot depois do pull só é gravado por cima com sobrescrever;
// antes de gravar, as ações globais atuais vão para backups/ (servem para desfazer); depois, relê e confere.
// O formato das ações globais no Blip real está a confirmar: o blipflow trata o bucket como um JSON qualquer
// e só usa $enteringCustomActions/$leavingCustomActions, quando existem, para mostrar as ações mudadas.
const fs = require('fs');
const path = require('path');
const F = require('./flow');
const { caminhos } = require('./diff');
const { nomeBucket } = require('./client');
const { registrarPush } = require('./ultimo-push');
const SF = require('./segredos-fluxo');

const RASCUNHO = nomeBucket('working', 'acoes-globais');
const PUBLICADO = nomeBucket('published', 'acoes-globais');
const carimbo = (d) => d.toISOString().replace(/[:.]/g, '-');

// Aceita o JSON do "pull --parte acoes-globais" (ou acoes-globais_rascunho.json de um backup) e o
// envelope { flow, globalActions } do botão "Baixar fluxo", de onde usa só globalActions.
function extrair(dados, origem) {
  if (F.ehEnvelope(dados)) {
    if (!dados.globalActions || typeof dados.globalActions !== 'object' || Array.isArray(dados.globalActions)) {
      throw new Error(`${origem} é um fluxo do "Baixar fluxo" sem globalActions`);
    }
    return { valor: dados.globalActions, doEnvelope: true };
  }
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new Error(`${origem}: as ações globais devem ser um objeto JSON`);
  const n = F.ehBloco(dados) ? 0 : F.blocos(dados).length;
  if (n) throw new Error(`${origem} parece um fluxo (${n} blocos), não as ações globais. Baixe-as com "pull <bot> --parte acoes-globais".`);
  return { valor: dados, doEnvelope: false };
}

function lerAcoesGlobais(caminho) {
  let bruto;
  try { bruto = fs.readFileSync(caminho, 'utf8').replace(/^﻿/, ''); } catch (e) {
    throw new Error(`${caminho}: ${e.code === 'ENOENT' ? 'o arquivo não existe' : e.message}`);
  }
  let dados;
  try { dados = JSON.parse(bruto); } catch (e) { throw new Error(`${caminho} não é um JSON válido: ${e.message}`); }
  return extrair(dados, caminho);
}

// Lê um bucket; se o Blip disser que não existe (recusa não temporária), devolve { ausente }.
async function lerDoBot(client, bucket, leitura) {
  try { return { valor: (await client.comando({ method: 'get', uri: `/buckets/${bucket}` }, leitura)).resource }; } catch (e) {
    if (!e.recusado || e.transitorio) throw e;
    return { ausente: e.message };
  }
}

// As ações de entrada e de saída, quando as ações globais têm a forma de um bloco do Builder.
function listaAcoes(v) {
  if (!v || typeof v !== 'object') return null;
  const listas = [['$enteringCustomActions', 'entrada'], ['$leavingCustomActions', 'saída']].filter(([k]) => Array.isArray(v[k]));
  if (!listas.length) return null;
  return listas.flatMap(([k, onde]) => v[k].map((a, i) => ({
    onde, chave: a && a.$id ? `${onde}:${a.$id}` : `${onde}[${i}]`,
    titulo: (a && (a.$title || a.type)) || '(sem título)', acao: a,
  })));
}

function compararAcoes(antes, depois) {
  const A = listaAcoes(antes); const B = listaAcoes(depois);
  if (!A || !B) return null;
  const mA = new Map(A.map((x) => [x.chave, x])); const mB = new Map(B.map((x) => [x.chave, x]));
  return {
    adicionadas: B.filter((x) => !mA.has(x.chave)),
    removidas: A.filter((x) => !mB.has(x.chave)),
    alteradas: B.filter((x) => mA.has(x.chave) && !F.igual(mA.get(x.chave).acao, x.acao)),
  };
}

// Só lê. novo e base são os valores já extraídos dos arquivos.
async function planejarAcoesGlobais({ client, novo, base, leitura }) {
  const atual = await lerDoBot(client, RASCUNHO, leitura);
  const publicado = await lerDoBot(client, PUBLICADO, leitura);
  const plano = {
    ausente: atual.ausente || null,
    atual: atual.valor,
    publicado: publicado.valor,
    novo,
    igual: !atual.ausente && F.igual(atual.valor, novo),
    campos: atual.ausente ? [] : caminhos(atual.valor, novo),
    acoes: atual.ausente ? null : compararAcoes(atual.valor, novo),
    semConferencia: null,
    camposDesdeOPull: [],
    // Rascunho diferente do publicado: alguém (ou você) mexeu e não publicou. Bot nunca publicado não conta.
    rascunhoNaoPublicado: !atual.ausente && !publicado.ausente && !F.igual(publicado.valor, atual.valor),
  };
  if (atual.ausente) plano.semConferencia = 'o rascunho do bot não tem ações globais para conferir com o --base';
  else if (!F.igual(base, atual.valor)) {
    plano.semConferencia = 'as ações globais do rascunho mudaram no bot depois do pull (ou o --base é de outro bot)';
    plano.camposDesdeOPull = caminhos(base, atual.valor);
  }
  return plano;
}

async function enviarAcoesGlobais({ client, bot, novo, base, confirmar = false, sobrescrever = false, aceitarRascunho = false, aceitarErros = false, backupDir = 'backups', desfaz = null, agora = new Date(), leitura }) {
  if (bot.ambiente === 'prd') throw new Error('PRD é somente leitura: envio recusado');
  const plano = await planejarAcoesGlobais({ client, novo, base, leitura });
  const daBase = new Set(SF.acharSegredos({}, { globais: base }).map((a) => a.valor));
  plano.segredosNovos = SF.acharSegredos({}, { globais: novo }).filter((a) => !daBase.has(a.valor)).map((a) => SF.mensagem(a));
  if (confirmar && !plano.igual && plano.segredosNovos.length && !aceitarErros) {
    throw new Error(`as ações globais têm ${plano.segredosNovos.length} segredo(s) novo(s) em relação ao --base; nada foi gravado. ${plano.segredosNovos.join('; ')}. Se for intencional, use --aceitar-erros.`);
  }
  if (!confirmar || plano.igual) return { gravado: false, plano };
  if (plano.semConferencia && !sobrescrever) {
    const campos = plano.camposDesdeOPull.length ? ` (${resumoCampos(plano.camposDesdeOPull, 6)})` : '';
    throw new Error(`${plano.semConferencia}${campos}. Baixe de novo com "pull <bot> --parte acoes-globais" e refaça, ou use --sobrescrever se for intencional. Nada foi gravado.`);
  }
  if (plano.rascunhoNaoPublicado && !aceitarRascunho) {
    throw new Error('as ações globais do rascunho têm alterações NÃO publicadas (de outra pessoa ou sua). Use --aceitar-rascunho se for intencional. Nada foi gravado.');
  }

  let backup = null;
  if (!plano.ausente) {
    fs.mkdirSync(backupDir, { recursive: true });
    backup = path.join(backupDir, `${bot.id}_acoes-globais_rascunho_${carimbo(agora)}.json`);
    fs.writeFileSync(backup, JSON.stringify(plano.atual, null, 2), { encoding: 'utf8', flag: 'wx' });
  }
  try { await client.gravarRascunho('acoes-globais', novo); } catch (e) {
    throw new Error(`falha ao gravar as ações globais: ${e.message}.${backup ? ` Valores anteriores em ${backup}.` : ''}`);
  }
  const depois = await lerDoBot(client, RASCUNHO, leitura);
  if (depois.ausente || !F.igual(novo, depois.valor)) {
    throw new Error(`as ações globais relidas não conferem com o enviado${backup ? ` (valores anteriores em ${backup})` : ''}`);
  }
  // Para o conferir-push: uma aba do Builder aberta antes do envio ainda pode gravar por cima depois.
  const { arquivo: registro } = registrarPush({ pasta: backupDir, bot, parte: 'acoes-globais', enviado: novo, backup, desfaz, agora });
  return { gravado: true, plano, backup, registro };
}

function resumoCampos(campos, max) {
  const mais = campos.length >= 20 ? ', …' : campos.length > max ? `, … e mais ${campos.length - max}` : '';
  return campos.slice(0, max).join(', ') + mais;
}

function relatorioAcoesGlobais(plano) {
  const l = [];
  if (plano.ausente) l.push('+ ações globais: o rascunho do bot não tem ações globais; o arquivo entra como novo');
  else if (plano.igual) return '= ações globais: iguais às do rascunho do bot'; // nada a gravar: os avisos não importam
  else {
    l.push(`~ ações globais: ${plano.campos.length >= 20 ? '20 ou mais' : plano.campos.length} campo(s) diferentes do rascunho do bot`);
    if (plano.acoes) {
      plano.acoes.adicionadas.forEach((x) => l.push(`    + ${x.onde}: ${x.titulo}`));
      plano.acoes.removidas.forEach((x) => l.push(`    - ${x.onde}: ${x.titulo}`));
      plano.acoes.alteradas.forEach((x) => l.push(`    ~ ${x.onde}: ${x.titulo}`));
    }
    l.push(`    campos: ${resumoCampos(plano.campos, 8)}`);
  }
  (plano.segredosNovos || []).forEach((m) => l.push(`✗ ${m}`));
  if (plano.semConferencia) {
    const campos = plano.camposDesdeOPull.length ? ` [${resumoCampos(plano.camposDesdeOPull, 4)}]` : '';
    l.push(`! ${plano.semConferencia}${campos}`);
  }
  if (plano.rascunhoNaoPublicado) l.push('! o rascunho das ações globais tem alterações não publicadas');
  return l.join('\n');
}

// O comando que põe de volta o que estava no rascunho antes do envio; null se não havia nada para guardar.
function comandoDesfazer({ nome, backup }) {
  if (!backup) return null;
  return `blipflow desfazer-push ${/[\s"]/.test(nome) ? `"${nome}"` : nome} --parte acoes-globais --confirmar`;
}

module.exports = { lerAcoesGlobais, extrair, listaAcoes, compararAcoes, planejarAcoesGlobais, enviarAcoesGlobais, relatorioAcoesGlobais, comandoDesfazer, RASCUNHO, PUBLICADO };
