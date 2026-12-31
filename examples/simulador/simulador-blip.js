#!/usr/bin/env node
'use strict';
// Simulador MÍNIMO da API de comandos, só para os tutoriais de pull e push rodarem sem o Blip.
// Ele guarda buckets e Recursos em memória e responde no formato que o cliente do blipflow
// (src/client.js) espera: { status: "success", resource }. NÃO reproduz o Blip: não confere a
// chave, não tem Builder, não publica e não imita erros reais além do 503 opcional.
//
// Uso:
//   node simulador-blip.js --fluxo <publicado.json> [--rascunho <rascunho.json>] [--porta 8787] [--falhar-503 N]
//                          [--acoes-globais <arq.json>] [--configuracao <arq.json>] [--recursos <pasta>]
//     --fluxo          semeia o fluxo publicado e o rascunho com o mesmo arquivo
//     --rascunho       semeia o rascunho com outro arquivo (simula trabalho não publicado)
//     --acoes-globais  semeia as ações globais (rascunho e publicado) com qualquer JSON
//     --configuracao   semeia a configuração (rascunho e publicado) com qualquer JSON
//     --recursos       semeia os Recursos com os arquivos de uma pasta: <nome>.txt vira texto (sem a
//                      quebra de linha final) e <nome>.json vira JSON, como no "recursos pull"
//     --falhar-503     responde HTTP 503 às N primeiras leituras (para ver o cliente repetir)
// O simulador não sabe o formato real das ações globais nem da configuração: guarda o JSON que receber.
// Recursos: a lista responde a GET /resources?$skip=&$take= com uma coleção { total, itemType, items };
// cada Recurso responde com { type, resource }. Esse é o formato que o blipflow espera, a confirmar no Blip real.
//
// Os testes usam o mesmo simulador por require:
// criarSimulador({ publicado, rascunho, acoesGlobais, configuracao, recursos, recusar, falhar503 }) devolve
// um http.Server ainda sem porta (chame .listen(0) para pegar uma porta livre).
//   recursos  { nome: "texto" | qualquer JSON | { tipo, valor } }
//   recusar   lista de começos de URI que o simulador recusa (status failure), para testar Recursos ausentes
const http = require('http');
const fs = require('fs');
const path = require('path');

const ler = (arq) => JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^﻿/, ''));
const responder = (res, codigo, corpo) => { res.writeHead(codigo, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corpo)); };

const ehTipado = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join() === 'tipo,valor';

function lerPastaRecursos(pasta) {
  const r = {};
  for (const arq of fs.readdirSync(pasta)) {
    const m = /^(.+)\.(txt|json)$/.exec(arq);
    if (!m || m[1] === '_manifesto') continue;
    const bruto = fs.readFileSync(path.join(pasta, arq), 'utf8').replace(/^\uFEFF/, '');
    r[m[1]] = m[2] === 'json' ? { tipo: 'application/json', valor: JSON.parse(bruto) } : { tipo: 'text/plain', valor: bruto.replace(/\r\n/g, '\n').replace(/\n$/, '') };
  }
  return r;
}

function criarSimulador({ publicado, rascunho, acoesGlobais, configuracao, recursos = {}, recusar = [], falhar503 = 0, log = () => {} } = {}) {
  let falhas = Number(falhar503) || 0;
  const dados = new Map();
  const mapaRecursos = new Map();
  for (const [nome, v] of Object.entries(recursos)) {
    mapaRecursos.set(nome, ehTipado(v) ? { ...v } : { tipo: typeof v === 'string' ? 'text/plain' : 'application/json', valor: v });
  }
  if (publicado !== undefined) {
    dados.set('/buckets/blip_portal:builder_published_flow', publicado);
    dados.set('/buckets/blip_portal:builder_working_flow', publicado);
  }
  if (rascunho !== undefined) dados.set('/buckets/blip_portal:builder_working_flow', rascunho);
  for (const [parte, valor] of [['global_actions', acoesGlobais], ['configuration', configuracao]]) {
    if (valor === undefined) continue;
    dados.set(`/buckets/blip_portal:builder_published_${parte}`, valor);
    dados.set(`/buckets/blip_portal:builder_working_${parte}`, valor);
  }

  const servidor = http.createServer((req, resp) => {
    let corpo = '';
    req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
      let cmd;
      try { cmd = JSON.parse(corpo); } catch { return responder(resp, 400, { status: 'failure', reason: { description: 'JSON inválido (simulador)' } }); }
      log(`[simulador] ${cmd.method} ${cmd.uri}`);
      const naoAchou = { id: cmd.id, method: cmd.method, status: 'failure', reason: { code: 0, description: 'não encontrado no simulador' } };
      if (recusar.some((p) => String(cmd.uri).startsWith(p))) return responder(resp, 200, { id: cmd.id, method: cmd.method, status: 'failure', reason: { code: 0, description: 'recusado pelo simulador' } });
      const [caminho, consulta = ''] = String(cmd.uri).split('?');
      const nomeRecurso = caminho.startsWith('/resources/') ? decodeURIComponent(caminho.slice('/resources/'.length)) : null;
      if (cmd.method === 'get') {
        if (falhas > 0) { falhas--; log('[simulador]   → HTTP 503 (simulado)'); return responder(resp, 503, {}); }
        if (caminho === '/resources') {
          const q = new URLSearchParams(consulta);
          const skip = Number(q.get('$skip') || 0); const take = Number(q.get('$take') || 20);
          const nomes = [...mapaRecursos.keys()].sort();
          // Como o Blip real (22/12/2026): bot sem nenhum Recurso não devolve lista vazia, recusa com 67.
          if (!nomes.length) return responder(resp, 200, { id: cmd.id, method: 'get', status: 'failure', reason: { code: 67, description: 'No keys has been found' } });
          return responder(resp, 200, { id: cmd.id, method: 'get', status: 'success', type: 'application/vnd.lime.collection+json', resource: { total: nomes.length, itemType: 'text/plain', items: nomes.slice(skip, skip + take) } });
        }
        if (nomeRecurso !== null) {
          if (!mapaRecursos.has(nomeRecurso)) return responder(resp, 200, naoAchou);
          const r = mapaRecursos.get(nomeRecurso);
          return responder(resp, 200, { id: cmd.id, method: 'get', status: 'success', type: r.tipo, resource: r.valor });
        }
        if (!dados.has(cmd.uri)) return responder(resp, 200, naoAchou);
        return responder(resp, 200, { id: cmd.id, method: 'get', status: 'success', resource: dados.get(cmd.uri) });
      }
      if (cmd.method === 'set') {
        if (nomeRecurso !== null) mapaRecursos.set(nomeRecurso, { tipo: cmd.type, valor: cmd.resource });
        else dados.set(cmd.uri, cmd.resource);
        return responder(resp, 200, { id: cmd.id, method: 'set', status: 'success' });
      }
      return responder(resp, 200, { id: cmd.id, status: 'failure', reason: { code: 0, description: `método ${cmd.method} não existe no simulador` } });
    });
  });
  servidor.dados = dados;
  servidor.recursos = mapaRecursos;
  return servidor;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (nome, padrao) => { const i = args.indexOf(`--${nome}`); return i >= 0 ? args[i + 1] : padrao; };
  const porta = Number(opt('porta', 8787));
  criarSimulador({
    publicado: opt('fluxo') ? ler(opt('fluxo')) : undefined,
    rascunho: opt('rascunho') ? ler(opt('rascunho')) : undefined,
    acoesGlobais: opt('acoes-globais') ? ler(opt('acoes-globais')) : undefined,
    configuracao: opt('configuracao') ? ler(opt('configuracao')) : undefined,
    recursos: opt('recursos') ? lerPastaRecursos(opt('recursos')) : undefined,
    falhar503: opt('falhar-503', 0),
    log: (m) => console.log(m),
  }).listen(porta, () => console.log(`[simulador] ouvindo em http://localhost:${porta}/commands (Ctrl+C para parar)`));
}

module.exports = { criarSimulador, lerPastaRecursos };
