'use strict';
// Envio seguro do fluxo para o RASCUNHO de um bot. Nunca publica.
const fs = require('fs');
const path = require('path');
const F = require('./flow');
const { diffFluxos, relatorioDiff } = require('./diff');
const { validarFluxo } = require('./validar');
const { lintFluxo } = require('./lint-script');
const { registrarPush } = require('./ultimo-push');
const { conferirNomesNoBot } = require('./definicoes');
const SF = require('./segredos-fluxo');

// Erros do validar e do lint-fluxo de um fluxo. A chave usa o id do bloco e o $id da ação, e não o
// título, para que renomear um bloco que já tinha erro não faça o erro parecer novo.
function errosDoFluxo(fluxo, { permitidos } = {}) {
  const erros = [];
  for (const a of validarFluxo(fluxo).achados) {
    if (a.nivel !== 'erro') continue;
    erros.push({
      origem: 'validar', regra: a.regra,
      chave: ['validar', a.regra, a.blocoId || '', a.msg].join('\u0000'),
      texto: `[${a.regra}] ${a.bloco ? a.bloco + ': ' : ''}${a.msg}`,
    });
  }
  for (const s of lintFluxo(fluxo, { blocos: F.blocos })) {
    for (const a of s.achados) {
      if (a.nivel !== 'erro') continue;
      erros.push({
        origem: 'lint-fluxo', regra: a.regra,
        chave: ['lint-fluxo', s.blocoId, s.acaoId || s.acao, a.regra, a.msg].join('\u0000'),
        texto: `${s.bloco} · ${s.acao}, linha ${a.linha}: ${a.msg}`,
      });
    }
  }
  for (const a of SF.acharSegredos(fluxo, { permitidos })) erros.push(SF.erroDeSegredo(a));
  return erros;
}

// Compara os erros do fluxo que vai ser enviado com os do fluxo de base. Conta repetições:
// um segundo for...of no mesmo script é um erro novo, mesmo que o primeiro já existisse.
function conferirFluxo(base, novo, contexto) {
  const restantes = new Map();
  for (const e of errosDoFluxo(base, contexto)) restantes.set(e.chave, (restantes.get(e.chave) || 0) + 1);
  const novos = []; let existentes = 0;
  for (const e of errosDoFluxo(novo, contexto)) {
    const n = restantes.get(e.chave) || 0;
    if (n > 0) { restantes.set(e.chave, n - 1); existentes++; } else novos.push(e);
  }
  let corrigidos = 0;
  restantes.forEach((n) => { corrigidos += n; });
  return { novos, existentes, corrigidos };
}

function relatorioConferencia(c) {
  const linhas = [`Conferência (validar e lint-fluxo, comparando com o --base): ${c.novos.length} erro(s) novo(s), ${c.existentes} que já existia(m), ${c.corrigidos} corrigido(s)`];
  for (const e of c.novos) linhas.push(`  ✗ ${e.origem}: ${e.texto}`);
  return linhas.join('\n');
}

// base: o fluxo sobre o qual as alterações foram feitas (o arquivo do "pull").
// Recusa se o rascunho do bot mudou desde então (risco R2: apagar trabalho de terceiros).
// Recusa também se o fluxo novo tem erros de validar ou lint-fluxo que a base não tinha
// (aceitarErros libera); essa conferência é offline e vem antes de qualquer acesso ao bot.
// Cada recusa leva um "codigo" no erro, para quem chama decidir sem ler o texto: erros-novos,
// rascunho-mudou, rascunho-nao-publicado e releitura-nao-confere (com o backup). Depois de gravar, registra o
// push em backupDir (registro: o arquivo), para o conferir-push e o desfazer-push (que informa em desfaz a
// data do push desfeito).
// A simulação também confere as variáveis e os Recursos com o bot e o roteador ("nomes": só avisos). contexto e
// roteador: veja definicoes.js.
async function enviarRascunho({ client, bot, novo, base, contexto, roteador, aceitarRascunho = false, aceitarErros = false, confirmar = false, backupDir = 'backups', desfaz = null }) {
  if (bot.ambiente === 'prd') throw new Error('PRD é somente leitura: envio recusado');
  const conferencia = conferirFluxo(base, novo, contexto);
  if (confirmar && conferencia.novos.length && !aceitarErros) {
    throw Object.assign(new Error(`o fluxo tem ${conferencia.novos.length} erro(s) novo(s) em relação ao --base; nada foi gravado. Corrija o fluxo ou use --aceitar-erros se for intencional.\n${relatorioConferencia(conferencia)}`), { codigo: 'erros-novos' });
  }
  const atual = await client.lerFluxo('working');
  const mudou = diffFluxos(base, atual);
  if (!mudou.iguais) throw Object.assign(new Error(`o rascunho do bot mudou desde o pull (${mudou.adicionados.length} novos, ${mudou.removidos.length} removidos, ${mudou.alterados.length} alterados). Baixe de novo e refaça (confira também se o --base é do mesmo bot).\n${relatorioDiff(mudou, 8)}`), { codigo: 'rascunho-mudou' });
  let publicado = null;
  try { publicado = await client.lerFluxo('published'); } catch { /* bot nunca publicado */ }
  if (publicado && !diffFluxos(publicado, atual).iguais && !aceitarRascunho) {
    throw Object.assign(new Error('o rascunho tem alterações NÃO publicadas (de outra pessoa ou sua). Use --aceitar-rascunho se for intencional.'), { codigo: 'rascunho-nao-publicado' });
  }
  const plano = diffFluxos(atual, novo);
  if (!confirmar) return { gravado: false, plano, conferencia, nomes: await conferirNomesNoBot({ client, novo, base, contexto, roteador }).catch((e) => ({ novos: [], existentes: 0, falhas: [`não consegui conferir as variáveis e os Recursos (${e.message})`] })) };
  fs.mkdirSync(backupDir, { recursive: true });
  const arq = path.join(backupDir, `${bot.id}_rascunho_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(arq, JSON.stringify(atual, null, 2), 'utf8');
  await client.gravarRascunho('fluxo', novo);
  const depois = await client.lerFluxo('working');
  const conferido = diffFluxos(novo, depois);
  if (!conferido.iguais) throw Object.assign(new Error(`o rascunho relido não confere com o enviado (backup em ${arq})`), { codigo: 'releitura-nao-confere', backup: arq });
  // Uma aba do Builder aberta antes do push ainda pode gravar por cima depois: o registro permite conferir
  // mais tarde (conferir-push) se o rascunho continua sendo o enviado.
  const { arquivo: registro } = registrarPush({ pasta: backupDir, bot, parte: 'fluxo', enviado: novo, backup: arq, desfaz });
  return { gravado: true, plano, conferencia, backup: arq, registro };
}

module.exports = { enviarRascunho, conferirFluxo, relatorioConferencia, errosDoFluxo };
