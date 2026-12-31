'use strict';
// Compara a conversa simulada no fluxo de antes com a do fluxo de depois da mudança: roda os mesmos
// roteiros nos dois e lista, por cenário, o que muda para quem conversa com o bot: mensagens, caminho,
// variáveis, contato e fim. Pega também o que o "esperado" do roteiro não confere: um cenário passa nos dois
// fluxos quando ninguém escreveu no roteiro a mensagem que mudou. Offline, no simulador (conversa.js).
//
// Os dois lados recebem as mesmas respostas, Recursos, respostas HTTP, variáveis, relógio e sorteio: o que
// aparece de diferente vem do fluxo. A ordem das mensagens é comparada entre uma resposta da pessoa e a
// seguinte; uma mensagem do mesmo bloco com outro texto conta como trocada, e não como uma que saiu e outra
// que entrou. Blocos são os mesmos pelo id ou pelo título: renomear um bloco não muda o caminho.
//
// O resultado costuma ir para um card: o que parece senha ou token (segredos.js), inclusive o que veio de um Recurso, sai oculto.
const vm = require('vm');
const F = require('./flow');
const C = require('./conversa');
const { segredosDe, ocultador } = require('./segredos');
const { diffFluxos, celula, escMd, cercado, plural } = require('./diff');

const CONTEXTO = 2; // falas iguais mostradas em volta de cada mudança
const MAX_CAMINHO = 12; // blocos mostrados do trecho do caminho que mudou
const OCULTO = '(oculto: parece senha ou token)';
const SO_NO_BUILDER = new Set(['$position', '$title', '$tags']); // campos que não mudam a conversa

// O mesmo instante e o mesmo sorteio em todo script dos dois lados. O relógio anda 1 ms a cada leitura,
// para um script que espera o tempo passar não ficar preso.
const relogioFixo = (agora) => `(function () {
  var D = Date, t = ${agora}, s = 20260101;
  var ler = function () { return t++; };
  Date = new Proxy(D, {
    construct: function (_, args) { return args.length ? Reflect.construct(D, args) : new D(ler()); },
    apply: function () { return new D(ler()).toString(); },
    get: function (alvo, nome) { return nome === 'now' ? ler : alvo[nome]; }
  });
  Math.random = function () { s = (s * 48271) % 2147483647; return s / 2147483647; };
})();`;

// ---- as falas de uma conversa ----

// O que a pessoa vê, na ordem: as mensagens do bot e as respostas dela, em trechos. O primeiro trecho é o que
// o bot diz antes da primeira resposta; cada um dos outros começa com uma resposta.
function trechosDaConversa(r) {
  const trechos = [{ resposta: null, falas: [] }];
  for (const p of r.passos) {
    for (const e of p.eventos) {
      if (e.tipo === 'entrada') trechos.push({ resposta: { de: 'pessoa', texto: e.resposta, opcoes: [], formato: 'text/plain', bloco: p.titulo, id: p.id }, falas: [] });
      else if (e.tipo === 'mensagem') trechos[trechos.length - 1].falas.push({ de: 'bot', texto: String(e.texto), opcoes: e.opcoes || [], formato: e.formato === 'validacao' ? 'text/plain' : e.formato, bloco: p.titulo, id: p.id });
    }
  }
  return trechos;
}

const mesmoBloco = (a, b) => a.id === b.id || a.titulo === b.titulo;
const mesmoTexto = (a, b) => a.texto === b.texto && a.opcoes.join('\n') === b.opcoes.join('\n');
const mesmaFala = (a, b) => mesmoTexto(a, b) && a.formato === b.formato;

// Alinha duas listas de falas. Cada linha: { sinal, antes, depois }, com o sinal '=' (igual), '~' (o mesmo
// bloco com outro texto), '-' (só antes) ou '+' (só depois).
function alinhar(A, B) {
  const n = A.length; const m = B.length;
  const pontos = (a, b) => (mesmaFala(a, b) ? 3 : mesmoBloco({ id: a.id, titulo: a.bloco }, { id: b.id, titulo: b.bloco }) ? 1 : 0);
  const T = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) { const p = pontos(A[i], B[j]); T[i][j] = Math.max(T[i + 1][j], T[i][j + 1], p ? T[i + 1][j + 1] + p : 0); }
  }
  const linhas = [];
  let i = 0; let j = 0;
  while (i < n || j < m) {
    const p = i < n && j < m ? pontos(A[i], B[j]) : 0;
    if (p && T[i][j] === T[i + 1][j + 1] + p) { linhas.push({ sinal: p === 3 ? '=' : '~', antes: A[i++], depois: B[j++] }); }
    else if (i < n && (j === m || T[i + 1][j] >= T[i][j + 1])) linhas.push({ sinal: '-', antes: A[i++], depois: null });
    else linhas.push({ sinal: '+', antes: null, depois: B[j++] });
  }
  return linhas;
}

function linhasDaComparacao(antes, depois) {
  const A = trechosDaConversa(antes); const B = trechosDaConversa(depois);
  const linhas = [];
  for (let k = 0; k < Math.max(A.length, B.length); k++) {
    const a = A[k]; const b = B[k];
    if (k) linhas.push({ sinal: a && b ? '=' : a ? '-' : '+', antes: a ? a.resposta : null, depois: b ? b.resposta : null });
    linhas.push(...alinhar(a ? a.falas : [], b ? b.falas : []));
  }
  return linhas;
}

// ---- um cenário ----

// Valores que mudaram entre dois objetos { nome: texto }; null é "sem valor".
function mudancasDeValores(a = {}, b = {}) {
  const tem = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .map((nome) => ({ nome, antes: tem(a, nome) ? a[nome] : null, depois: tem(b, nome) ? b[nome] : null }))
    .filter((x) => x.antes !== x.depois);
}

// O valor de cada variável ou extra que parece segredo, trocado em todos os textos do cenário.
function ocultarSegredos(cenario, segredos) {
  if (!segredos.length) return cenario;
  const limpar = ocultador(segredos, OCULTO);
  const trocar = (v, chave) => {
    if (typeof v === 'string') return ['nome', 'roteiro', 'bloco', 'id', 'sinal', 'tipo', 'motivo'].includes(chave) ? v : limpar(v);
    if (Array.isArray(v)) return v.map((x) => trocar(x, chave));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trocar(x, k)]));
    return v;
  };
  return trocar(cenario, null);
}

const fimCurto = (f) => ({ motivo: f.motivo, bloco: f.bloco, id: f.id, texto: f.texto, ...(f.destino === undefined ? {} : { destino: f.destino }) });
const COM_TEXTO = new Set(['erro-script', 'bloco-inexistente']); // fins em que o texto diz o que houve
const mesmoFim = (a, b) => a.motivo === b.motivo && a.destino === b.destino && (a.id === b.id || a.bloco === b.bloco) && (!COM_TEXTO.has(a.motivo) || a.texto === b.texto);

function compararCenario(roteiro, a, b) {
  const ra = a.resultado; const rb = b.resultado;
  const linhas = linhasDaComparacao(ra, rb);
  const mensagens = linhas.filter((l) => l.sinal !== '=' && (l.antes || l.depois).de === 'bot')
    .map((l) => ({ tipo: { '~': 'trocada', '-': 'saiu', '+': 'entrou' }[l.sinal], bloco: (l.depois || l.antes).bloco, id: (l.depois || l.antes).id, antes: l.antes, depois: l.depois }));
  const pa = ra.passos; const pb = rb.passos;
  const caminhoIgual = pa.length === pb.length && pa.every((p, i) => mesmoBloco(p, pb[i]));
  const titulos = (passos) => passos.map((p) => p.titulo);
  const variaveis = mudancasDeValores(ra.variaveis, rb.variaveis);
  const contato = mudancasDeValores(ra.contato, rb.contato);
  const fim = mesmoFim(ra.fim, rb.fim) ? null : { antes: fimCurto(ra.fim), depois: fimCurto(rb.fim) };
  const mudou = !!(mensagens.length || !caminhoIgual || variaveis.length || contato.length || fim);
  const lado = (c) => ({ ok: c.ok, respostas: c.respostas, abertura: c.abertura, fim: fimCurto(c.resultado.fim), falhas: c.verificacoes.filter((v) => !v.ok).map((v) => v.texto) });
  const segredos = [...new Set([ra, rb].flatMap((r) => [...C.segredosDaConversa(r), ...[r.variaveis, r.contato].flatMap((o) => Object.entries(o || {}).flatMap(([nome, v]) => segredosDe(v, nome)))]))];
  return ocultarSegredos({
    roteiro, nome: a.nome, mudou, mensagens,
    caminho: caminhoIgual ? null : { antes: titulos(pa), depois: titulos(pb) },
    variaveis, contato, fim,
    avisos: { novos: rb.avisos.filter((x) => !ra.avisos.includes(x)), sumiram: ra.avisos.filter((x) => !rb.avisos.includes(x)) },
    // O roteiro acusa a mudança? 'passa-nos-dois' com mudou: ninguém escreveu isso no "esperado".
    roteiroDiz: a.ok && b.ok ? 'passa-nos-dois' : a.ok ? 'passou-a-falhar' : b.ok ? 'passou-a-passar' : 'falha-nos-dois',
    antes: lado(a), depois: lado(b), linhas,
  }, segredos);
}

// ---- os roteiros ----

// Com o bloco inicial só esperando a primeira mensagem nos dois fluxos, um roteiro de antes da 0.4.1 poderia
// rodar com "oi" de um lado e sem ele do outro (vale o que passar). Aqui os dois usam o mesmo: o do antes, se
// ele passa; se não, o do depois.
async function rodarNosDois(arquivo, antes, depois, opcoes) {
  const rodar = (x, aberturas) => C.rodarRoteiro(arquivo, { ...opcoes, semOcultar: true, lido: x.lido, fluxo: x.arquivo, aberturas });
  let a = await rodar(antes); let b = await rodar(depois);
  const diferentes = a.cenarios.some((c, i) => c.abertura !== b.cenarios[i].abertura);
  if (diferentes && C.raizQueSoEspera(antes.lido.fluxo) && C.raizQueSoEspera(depois.lido.fluxo)) {
    const aberturas = a.cenarios.map((c, i) => (!c.ok && b.cenarios[i].ok ? b.cenarios[i].abertura : c.abertura));
    a = await rodar(antes, aberturas); b = await rodar(depois, aberturas);
  }
  return [a, b];
}

// Os blocos que o fluxo novo muda e por onde nenhum cenário passa: a comparação não diz nada sobre eles.
function blocosSemCenario(antes, depois, cenarios) {
  const passou = new Set(cenarios.flatMap((c) => c.passos));
  const chaves = (lido, chave) => { const b = lido.fluxo[chave]; return [chave, b && b.id]; };
  const visto = (chave) => [...chaves(antes, chave), ...chaves(depois, chave)].some((x) => x && passou.has(x));
  const d = diffFluxos(antes.fluxo, depois.fluxo);
  // O mesmo título com outro id nos dois lados: um bloco refeito, e não um que saiu e outro que entrou.
  const par = (x, lista) => lista.find((y) => String(y.titulo).trim() === String(x.titulo).trim());
  const mudaAConversa = (x) => x.maisCampos || x.mudancas.some((m) => !SO_NO_BUILDER.has(m.partes[0]));
  return [
    ...d.alterados.filter(mudaAConversa).map((x) => ({ tipo: 'alterado', id: x.id, titulo: x.titulo })),
    ...d.adicionados.map((x) => { const p = par(x, d.removidos); return { tipo: p ? 'recriado' : 'novo', id: x.id, titulo: x.titulo, idAntes: p && p.id }; }),
    ...d.removidos.filter((x) => !par(x, d.adicionados)).map((x) => ({ tipo: 'removido', id: x.id, titulo: x.titulo })),
  ].filter((x) => !visto(x.id) && !(x.idAntes && visto(x.idAntes))).map(({ tipo, id, titulo }) => ({ tipo, id, titulo: String(titulo || '(sem título)').trim() }));
}

// antes e depois: { lido (flow.abrir), nome (o que aparece no relatório), arquivo (o caminho, se houver) }. roteiros: os arquivos, rodados nos
// dois fluxos, valha o que valer o "fluxo" de cada um. Um roteiro que não rodou vem em erros e não conta.
// Devolve { antes, depois (nomes), cenarios, mensagens (as mudanças juntas, com os cenários de cada uma),
// blocosSemCenario, notas, erros, totais, iguais }.
async function compararConversas(antes, depois, roteiros, { maxPassos } = {}) {
  const instante = Date.now(); const codigo = relogioFixo(instante);
  // calendar.* e random.* saem iguais dos dois lados, como nos scripts.
  const opcoes = { maxPassos, agora: () => new Date(instante), sorteio: () => 0.4217, aoCriarContexto: (ctx) => { vm.runInContext(codigo, ctx); } };
  const cenarios = []; const percorridos = []; const erros = [];
  for (const arquivo of roteiros) {
    let ra; let rb;
    try { [ra, rb] = await rodarNosDois(arquivo, antes, depois, opcoes); } catch (e) { erros.push({ arquivo, erro: e.message }); continue; }
    ra.cenarios.forEach((c, i) => {
      cenarios.push(compararCenario(arquivo, c, rb.cenarios[i]));
      percorridos.push({ passos: [...c.resultado.passos, ...rb.cenarios[i].resultado.passos].map((p) => p.id) });
    });
  }

  const juntas = new Map();
  cenarios.forEach((c, i) => c.mensagens.forEach((m) => {
    const t = (f) => (f ? [f.formato, f.texto, ...f.opcoes] : null);
    const chave = JSON.stringify([m.tipo, m.id, t(m.antes), t(m.depois)]);
    if (!juntas.has(chave)) juntas.set(chave, { ...m, cenarios: [] });
    const x = juntas.get(chave);
    if (!x.cenarios.includes(i)) x.cenarios.push(i);
  }));

  const notas = [];
  const [ra, rb] = [antes, depois].map((x) => F.blocos(x.lido.fluxo).map(([, b]) => b).find((b) => b.root));
  const espera = (x) => F.temEntrada(x === antes ? ra : rb);
  if (ra && rb && espera(antes) !== espera(depois)) notas.push(`Só o bloco inicial do fluxo de ${espera(antes) ? 'antes' : 'depois'} espera a primeira mensagem da pessoa. As respostas podem ter ido para blocos diferentes em cada lado, e parte do que mudou abaixo pode vir disso.`);
  const mudaram = cenarios.filter((c) => c.mudou);
  return {
    antes: antes.nome, depois: depois.nome, roteiros: [...roteiros], cenarios, mensagens: [...juntas.values()],
    blocosSemCenario: blocosSemCenario(antes.lido, depois.lido, percorridos), notas, erros,
    totais: {
      cenarios: cenarios.length, mudaram: mudaram.length,
      semAviso: mudaram.filter((c) => c.roteiroDiz === 'passa-nos-dois').length,
      passaramAFalhar: cenarios.filter((c) => c.roteiroDiz === 'passou-a-falhar').length,
    },
    iguais: !mudaram.length && !erros.length,
  };
}

// ---- textos ----

const DO_ROTEIRO = {
  'passa-nos-dois': 'passa nos dois', 'passou-a-falhar': 'passava e agora falha',
  'passou-a-passar': 'falhava e agora passa', 'falha-nos-dois': 'falha nos dois',
};
// O que o roteiro diz de um cenário; quando ele não acusa a mudança, diz isso.
const situacaoNoRoteiro = (c) => DO_ROTEIRO[c.roteiroDiz] + (c.mudou && c.roteiroDiz === 'passa-nos-dois' ? ', o "esperado" não acusa a mudança' : '');

// O que mudou num cenário, em poucas palavras.
function resumoDoCenario(c) {
  if (!c.mudou) return 'nada muda na conversa';
  const n = (tipo) => c.mensagens.filter((m) => m.tipo === tipo).length;
  const l = [];
  if (n('trocada')) l.push(plural(n('trocada'), 'mensagem trocada', 'mensagens trocadas'));
  if (n('saiu')) l.push(plural(n('saiu'), 'mensagem a menos', 'mensagens a menos'));
  if (n('entrou')) l.push(plural(n('entrou'), 'mensagem a mais', 'mensagens a mais'));
  if (c.caminho) l.push('outro caminho');
  if (c.variaveis.length) l.push(plural(c.variaveis.length, 'variável', 'variáveis'));
  if (c.contato.length) l.push(plural(c.contato.length, 'extra do contato', 'extras do contato'));
  if (c.fim) l.push('outro fim');
  return l.join(', ');
}

function resumoDaComparacao(r) {
  const t = r.totais;
  return [`${t.mudaram} de ${t.cenarios} cenário(s) com a conversa diferente`,
    ...(t.semAviso ? [`em ${t.semAviso}, o roteiro passa nos dois e não acusa`] : []), ...(t.passaramAFalhar ? [`${plural(t.passaramAFalhar, 'passava e agora falha', 'passavam e agora falham')}`] : []),
    ...(r.erros.length ? [`${r.erros.length} roteiro(s) não rodaram`] : [])].join(' · ');
}

// O texto de uma fala, com as opções; o formato só quando é a única diferença.
const textoDaFala = (f, comFormato) => [f.texto || '(vazia)', ...f.opcoes.map((o) => `[${o}]`), ...(comFormato ? [`(${f.formato})`] : [])].join('\n');
const textosDaLinha = (l) => {
  const soFormato = !!l.antes && !!l.depois && l.sinal === '~' && mesmoTexto(l.antes, l.depois);
  return [l.antes && textoDaFala(l.antes, soFormato), l.depois && textoDaFala(l.depois, soFormato)];
};

// As falas com mudança e as vizinhas, como um diff: "- " antes, "+ " depois.
function linhasDoDiff(c) {
  const mostrar = c.linhas.map(() => false);
  c.linhas.forEach((l, k) => { if (l.sinal !== '=') for (let x = Math.max(0, k - CONTEXTO); x <= Math.min(c.linhas.length - 1, k + CONTEXTO); x++) mostrar[x] = true; });
  const saida = []; let pulou = false;
  const fala = (sinal, f, texto) => {
    const quem = f.de === 'bot' ? 'bot: ' : 'você: ';
    texto.split(/\r?\n/).forEach((t, i) => saida.push(`${sinal} ${i ? ' '.repeat(quem.length) : quem}${t}`));
  };
  c.linhas.forEach((l, k) => {
    if (!mostrar[k]) { pulou = true; return; }
    if (pulou) saida.push('@@ … @@');
    pulou = false;
    const [a, d] = textosDaLinha(l);
    if (l.sinal === '=') { fala(' ', l.depois, d); return; }
    if (l.antes) fala('-', l.antes, a);
    if (l.depois) fala('+', l.depois, d);
  });
  if (pulou && saida.length) saida.push('@@ … @@');
  return saida;
}

// O trecho do caminho que mudou nos dois lados, com um bloco igual antes e um depois.
function trechoDoCaminho({ antes, depois }) {
  let i = 0;
  while (i < antes.length && i < depois.length && antes[i] === depois[i]) i++;
  let f = 0;
  while (f < antes.length - i && f < depois.length - i && antes[antes.length - 1 - f] === depois[depois.length - 1 - f]) f++;
  const ini = Math.max(0, i - 1); const resto = Math.max(0, f - 1);
  return [antes, depois].map((l) => {
    if (!l.length) return '(nenhum bloco)';
    let meio = l.slice(ini, l.length - resto);
    if (meio.length > MAX_CAMINHO) meio = [...meio.slice(0, MAX_CAMINHO - 1), `mais ${meio.length - MAX_CAMINHO + 1} bloco(s)`];
    return [...(ini ? ['…'] : []), ...meio, ...(resto ? ['…'] : [])].join(' → ');
  });
}

const NOMES_DOS_FINS = { aguardando: 'espera uma resposta', redirect: 'redireciona', fallback: 'fica sem saída', 'erro-script': 'para com erro num script', 'bloco-inexistente': 'para num bloco que não existe', laco: 'anda em círculo', 'max-passos': 'para no limite de blocos' };
const descreverFim = (f) => (COM_TEXTO.has(f.motivo) ? f.texto : `${NOMES_DOS_FINS[f.motivo] || f.motivo}${f.destino !== undefined ? ` para ${f.destino || '(sem endereço)'}` : ''}${f.bloco ? ` em "${f.bloco}"` : ''}`);
const valorCurto = (v) => { if (v === null) return '(sem valor)'; const t = JSON.stringify(v); return t.length > 120 ? `${t.slice(0, 120)}…` : t; };
const TIPOS_DE_BLOCO = { alterado: 'alterado', novo: 'novo', removido: 'removido', recriado: 'refeito com outro id' };

// O relatório no terminal: um bloco por cenário que mudou e uma linha por cenário igual.
function relatorioComparacao(r) {
  const l = [`Antes:  ${r.antes}`, `Depois: ${r.depois}`, ...r.notas.map((x) => `! ${x}`), ''];
  const varios = r.roteiros.length > 1;
  let ultimo = null;
  for (const c of r.cenarios) {
    if (varios && c.roteiro !== ultimo) { l.push(`${ultimo === null ? '' : '\n'}roteiro ${c.roteiro}:`); ultimo = c.roteiro; }
    l.push(`${c.mudou ? '≠' : '='} ${c.nome}  (respostas: ${c.depois.respostas.map((x) => JSON.stringify(x)).join(', ') || 'nenhuma'})`);
    if (c.mudou) {
      l.push(`    ${resumoDoCenario(c)}`);
      if (c.mensagens.length) l.push(...linhasDoDiff(c).map((x) => `      ${x}`));
      if (c.caminho) { const [a, d] = trechoDoCaminho(c.caminho); l.push(`    caminho antes:  ${a}`, `    caminho depois: ${d}`); }
      c.variaveis.forEach((v) => l.push(`    ${v.nome}: ${valorCurto(v.antes)} → ${valorCurto(v.depois)}`));
      c.contato.forEach((v) => l.push(`    contato, ${v.nome}: ${valorCurto(v.antes)} → ${valorCurto(v.depois)}`));
      if (c.fim) l.push(`    fim antes:  ${descreverFim(c.fim.antes)}`, `    fim depois: ${descreverFim(c.fim.depois)}`);
    }
    if (c.mudou || c.roteiroDiz !== 'passa-nos-dois') l.push(`    roteiro: ${situacaoNoRoteiro(c)}`);
    c.avisos.novos.forEach((a) => l.push(`    ! aviso novo do simulador: ${a}`));
  }
  if (r.blocosSemCenario.length) l.push('', `Mudaram no fluxo, mas nenhum cenário passa por eles (${r.blocosSemCenario.length}):`, ...r.blocosSemCenario.map((b) => `  ○ ${b.titulo} (${TIPOS_DE_BLOCO[b.tipo]})`));
  r.erros.forEach((e) => l.push('', `✗ ${e.arquivo} não rodou: ${e.erro}`));
  l.push('', resumoDaComparacao(r));
  return l.join('\n');
}

// O mesmo em Markdown, para colar no card: o resumo por cenário, as mensagens que mudaram e o detalhe.
function relatorioComparacaoMd(r, { titulo } = {}) {
  const codigo = (s) => `\`${String(s).replace(/`/g, "'")}\``;
  const nome = (c) => escMd(c.nome);
  const l = [`## ${escMd(titulo || 'O que muda na conversa')}`, '',
    `- Antes: ${codigo(r.antes)}`, `- Depois: ${codigo(r.depois)}`, `- Roteiro: ${r.roteiros.map(codigo).join(', ')}`,
    `- Resultado: ${r.iguais ? `**nenhuma diferença na conversa** em ${plural(r.totais.cenarios, 'cenário', 'cenários')}` : resumoDaComparacao(r)}`,
    '- Conversas simuladas, sem o Blip, com as mesmas respostas, Recursos e respostas HTTP nos dois fluxos.',
    ...r.notas.map((x) => `- **Atenção:** ${escMd(x)}`), ...r.erros.map((e) => `- **Atenção:** ${codigo(e.arquivo)} não rodou: ${escMd(e.erro)}`)];
  if (r.cenarios.length) {
    l.push('', '### Por cenário', '', '| Cenário | O que muda | Roteiro |', '|---|---|---|');
    r.cenarios.forEach((c) => l.push(`| ${nome(c)} | ${escMd(c.mudou ? resumoDoCenario(c) : 'nada')} | ${escMd(situacaoNoRoteiro(c))} |`));
  }
  if (r.mensagens.length) {
    l.push('', `### Mensagens que mudaram (${r.mensagens.length})`, '', '| Bloco | Antes | Depois | Cenários |', '|---|---|---|---|');
    for (const m of r.mensagens) {
      const [a, d] = textosDaLinha({ sinal: m.tipo === 'trocada' ? '~' : '', antes: m.antes, depois: m.depois });
      l.push(`| ${escMd(m.bloco)} | ${a === null ? '*(não havia)*' : celula(a)} | ${d === null ? '*(não aparece mais)*' : celula(d)} | ${m.cenarios.length} |`);
    }
  }
  for (const c of r.cenarios.filter((x) => x.mudou || x.avisos.novos.length)) {
    l.push('', `### ${nome(c)}`, '', `Respostas: ${c.depois.respostas.map((x) => celula(x)).join(', ') || 'nenhuma'}`);
    if (c.mensagens.length) l.push('', ...cercado(linhasDoDiff(c), 'diff'));
    if (c.caminho) { const [a, d] = trechoDoCaminho(c.caminho); l.push('', `- Caminho antes: ${escMd(a)}`, `- Caminho depois: ${escMd(d)}`); }
    if (c.fim) l.push('', `- Fim antes: ${escMd(descreverFim(c.fim.antes))}`, `- Fim depois: ${escMd(descreverFim(c.fim.depois))}`);
    const valores = [...c.variaveis.map((v) => [v.nome, v]), ...c.contato.map((v) => [`contato: ${v.nome}`, v])];
    if (valores.length) l.push('', '| Variável no fim | Antes | Depois |', '|---|---|---|', ...valores.map(([n, v]) => `| ${celula(n)} | ${v.antes === null ? '*(sem valor)*' : celula(v.antes)} | ${v.depois === null ? '*(sem valor)*' : celula(v.depois)} |`));
    if (c.depois.falhas.length && c.roteiroDiz === 'passou-a-falhar') l.push('', 'O que o roteiro esperava e não veio:', '', ...c.depois.falhas.map((x) => `- ${escMd(x)}`));
    if (c.avisos.novos.length) l.push('', 'Avisos novos do simulador:', '', ...c.avisos.novos.map((x) => `- ${escMd(x)}`));
  }
  if (r.blocosSemCenario.length) l.push('', `### Mudaram no fluxo, mas nenhum cenário passa por eles (${r.blocosSemCenario.length})`, '', ...r.blocosSemCenario.map((b) => `- ${escMd(b.titulo)} (${TIPOS_DE_BLOCO[b.tipo]})`));
  return `${l.join('\n')}\n`;
}

module.exports = { compararConversas, relatorioComparacao, relatorioComparacaoMd, resumoDaComparacao, resumoDoCenario, situacaoNoRoteiro, trechoDoCaminho, descreverFim };
