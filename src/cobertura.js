'use strict';
// Cobertura dos roteiros: que blocos e saídas do fluxo os cenários percorreram, e quais nenhum percorreu.
// Junta os passos que o simulador já registra (src/conversa.js): o bloco de cada passo e, no evento
// "saida", o índice da saída escolhida (-1 é a padrão). Não roda nada e não fala com o Blip.
//
// Um cenário que falha também conta: a cobertura diz por onde a conversa passou, não se o resultado
// era o esperado. Ficam fora da conta, para 100% ser um número possível:
//   - as saídas de um bloco que sempre redireciona (Redirect sem condição): o simulador para ali;
//   - os blocos aonde nenhuma saída que o simulador segue chega (um bloco desativado, ou o de exceções
//     quando só os redirecionamentos apontam para ele).
// O que está fora da conta aparece à parte no relatório, e volta a contar se algum cenário passar por lá.
const F = require('./flow');

const texto = (s) => String(s == null ? '' : s).trim();

function saidasDoBloco(b) {
  const l = (b.$conditionOutputs || []).map((o, i) => ({
    tipo: 'condicao', indice: i, condicao: F.descreverCondicoes(o && o.conditions) || '(sem condição)',
    destinoId: o && o.stateId !== undefined && o.stateId !== null ? String(o.stateId) : null,
  }));
  if (b.$defaultOutput) l.push({ tipo: 'padrao', indice: -1, condicao: null, destinoId: b.$defaultOutput.stateId ? String(b.$defaultOutput.stateId) : null });
  return l;
}

// lido: o fluxo aberto (F.abrir); cenarios: os de um ou mais resultados do rodarRoteiro ({ nome, resultado }).
// Devolve { blocos: [{ id (a chave no JSON), titulo, coberto, fora (null, 'sem-caminho' ou, numa saída, 'redireciona'), cenarios (nomes),
// saidas: [{ tipo, indice, condicao, destinoId, destino (título), coberta, fora, cenarios }] }], totais, porcentagem, cenarios }.
function medirCobertura(lido, cenarios = []) {
  const lista = F.blocos(lido.fluxo);
  const porId = new Map(); // id ou chave -> item da cobertura (o primeiro com o id, como o simulador)
  const globais = lido.globais || {};
  const acoesGlobais = F.acoes(globais);
  const blocos = lista.map(([chave, b]) => {
    const redireciona = [...acoesGlobais, ...F.acoes(b)].some((a) => a && a.type === 'Redirect' && !(a.conditions || []).length);
    const item = {
      id: chave, titulo: texto(b.$title) || chave, coberto: false, fora: null, cenarios: [],
      saidas: saidasDoBloco(b).map((s) => ({ ...s, destino: null, coberta: false, fora: redireciona ? 'redireciona' : null, cenarios: [] })),
    };
    return item;
  });
  lista.forEach(([, b], i) => { if (b.id !== undefined && !porId.has(b.id)) porId.set(b.id, blocos[i]); });
  lista.forEach(([chave], i) => { if (!porId.has(chave)) porId.set(chave, blocos[i]); });
  for (const b of blocos) for (const s of b.saidas) { const d = porId.get(s.destinoId); s.destino = d ? d.titulo : null; }

  const marcar = (x, nome) => { if (!x.cenarios.includes(nome)) x.cenarios.push(nome); };
  for (const c of cenarios) {
    for (const p of (c.resultado && c.resultado.passos) || []) {
      const b = porId.get(p.id);
      if (!b) continue;
      b.coberto = true; marcar(b, c.nome);
      for (const e of p.eventos) {
        if (e.tipo !== 'saida') continue;
        const s = b.saidas.find((x) => x.indice === e.indice);
        if (s) { s.coberta = true; s.fora = null; marcar(s, c.nome); }
      }
    }
  }

  // Até onde o simulador consegue chegar: do bloco inicial e dos blocos percorridos, pelas saídas que contam.
  const inicial = lista.findIndex(([, b]) => b.root);
  const fila = blocos.filter((b, i) => b.coberto || i === inicial);
  const alcancados = new Set();
  let qualquer = false; // uma saída para uma variável ({{destino}}) pode chegar a qualquer bloco
  while (fila.length) {
    const b = fila.pop();
    if (alcancados.has(b)) continue;
    alcancados.add(b);
    for (const s of b.saidas) {
      if (s.fora) continue;
      if (/\{\{/.test(s.destinoId || '')) qualquer = true;
      const d = porId.get(s.destinoId);
      if (d) fila.push(d);
    }
  }
  if (!qualquer) {
    for (const b of blocos) if (!alcancados.has(b)) { b.fora = 'sem-caminho'; b.saidas.forEach((s) => { s.fora = 'sem-caminho'; }); }
  }

  const contam = blocos.filter((b) => !b.fora);
  const saidas = blocos.flatMap((b) => b.saidas).filter((s) => !s.fora);
  const totais = {
    blocos: contam.length, blocosCobertos: contam.filter((b) => b.coberto).length,
    saidas: saidas.length, saidasCobertas: saidas.filter((s) => s.coberta).length,
  };
  // Para baixo, para 100% só aparecer quando não falta nada.
  const pct = (n, total) => (total ? Math.floor((100 * n) / total) : 100);
  return {
    blocos, totais, cenarios: cenarios.length,
    porcentagem: { blocos: pct(totais.blocosCobertos, totais.blocos), saidas: pct(totais.saidasCobertas, totais.saidas) },
  };
}

function resumoCobertura(c) {
  const t = c.totais;
  return `Cobertura: ${t.blocosCobertos} de ${t.blocos} bloco(s) (${c.porcentagem.blocos}%) · ${t.saidasCobertas} de ${t.saidas} saída(s) (${c.porcentagem.saidas}%)`;
}

const descreverSaida = (s) => `${s.tipo === 'padrao' ? 'saída padrão' : s.condicao} → ${s.destino || s.destinoId || '(sem destino)'}`;

// O percentual e a lista do que falta. Num bloco sem teste, as saídas dele só são contadas: faltam todas.
function relatorioCobertura(c) {
  const l = [resumoCobertura(c)];
  const semBloco = c.blocos.filter((b) => !b.fora && !b.coberto);
  const comFalta = c.blocos.filter((b) => !b.fora && b.coberto).map((b) => [b, b.saidas.filter((s) => !s.fora && !s.coberta)]).filter(([, s]) => s.length);
  if (!semBloco.length && !comFalta.length) l.push('  ✓ os cenários percorrem todos os blocos e saídas que contam');
  if (semBloco.length) {
    l.push('', `Blocos que nenhum cenário percorre (${semBloco.length}):`);
    for (const b of semBloco) { const n = b.saidas.filter((s) => !s.fora).length; l.push(`  ○ ${b.titulo}${n ? `  (e ${n === 1 ? 'a saída dele' : `as ${n} saídas dele`})` : ''}`); }
  }
  if (comFalta.length) {
    l.push('', `Saídas que nenhum cenário percorre, em blocos percorridos (${comFalta.reduce((n, [, s]) => n + s.length, 0)}):`);
    for (const [b, saidas] of comFalta) { l.push(`  ${b.titulo}`); saidas.forEach((s) => l.push(`    ○ ${descreverSaida(s)}`)); }
  }
  const blocosFora = c.blocos.filter((b) => b.fora);
  const redirecionam = c.blocos.filter((b) => !b.fora && b.saidas.some((s) => s.fora));
  if (blocosFora.length || redirecionam.length) {
    l.push('', 'Fora da conta:');
    if (blocosFora.length) l.push(`  · blocos aonde o simulador não tem como chegar: ${blocosFora.map((b) => b.titulo).join(', ')}`);
    if (redirecionam.length) l.push(`  · saídas depois de redirecionar (o simulador para ali): ${redirecionam.map((b) => b.titulo).join(', ')}`);
  }
  return l.join('\n');
}

module.exports = { medirCobertura, resumoCobertura, relatorioCobertura, descreverSaida };
