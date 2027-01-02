'use strict';
// Os textos que o contato lê (mensagens, menus, botões, avisos de resposta inválida), numa lista: para revisar
// sem abrir bloco por bloco. Trocar um texto muda só ele, nos lugares em que o Builder o guarda (a ação e o
// cartão), e o resto do arquivo fica igual byte a byte. Nada aqui grava: quem chama aplica as edições.
const F = require('./flow');
const P = require('./posicao');
const { LIMITES, tam } = require('./limits');
const { COMPARACOES } = require('./conversa');

const VARIAVEL = /\{\{\s*([^{}]+?)\s*\}\}/g;
const variaveisDe = (t) => [...String(t).matchAll(VARIAVEL)].map((m) => m[1]);
// Sem o valor das variáveis, que só se conhece na conversa.
const tamanhoDe = (t) => tam(String(t).replace(VARIAVEL, ''));
const pegar = (o, caminho) => caminho.reduce((x, k) => (x === null || x === undefined ? undefined : x[k]), o);
const comTexto = (v) => typeof v === 'string' && v.trim() !== '';
const idDe = (caminho, dentro) => JSON.stringify(dentro ? [caminho, dentro] : [caminho]);

// ---- onde há texto em cada tipo de conteúdo: [{ rel, tipo, limite, iguais }] ----

function doSelect(c, rel) {
  // Com "scope": "immediate", as opções viram botões de resposta rápida; sem ele, uma lista no próprio texto.
  const limite = c.scope === 'immediate' ? LIMITES.botoes.rotulo : null;
  return [
    { rel: [...rel, 'text'], tipo: 'menu' },
    ...(c.options || []).map((o, i) => ({ rel: [...rel, 'options', i, 'text'], tipo: 'opção', limite, iguais: [[...rel, 'options', i, 'previewText']] })),
  ];
}

function doInterativo(it, rel) {
  const a = it.action || {}; const r = (...x) => [...rel, ...x];
  return [
    { rel: r('header', 'text'), tipo: 'cabeçalho' }, { rel: r('body', 'text'), tipo: 'mensagem' }, { rel: r('footer', 'text'), tipo: 'rodapé' },
    { rel: r('action', 'button'), tipo: 'botão da lista', limite: LIMITES.lista.botao },
    { rel: r('action', 'parameters', 'flow_cta'), tipo: 'botão' }, { rel: r('action', 'parameters', 'display_text'), tipo: 'botão' },
    ...(Array.isArray(a.buttons) ? a.buttons : []).map((b, i) => ({ rel: r('action', 'buttons', i, ...(b && b.reply ? ['reply', 'title'] : ['title'])), tipo: 'opção', limite: LIMITES.botoes.rotulo })),
    ...(Array.isArray(a.sections) ? a.sections : []).flatMap((s, i) => [
      { rel: r('action', 'sections', i, 'title'), tipo: 'título da seção' },
      ...((s && s.rows) || []).flatMap((_, j) => [
        { rel: r('action', 'sections', i, 'rows', j, 'title'), tipo: 'opção', limite: LIMITES.lista.titulo },
        { rel: r('action', 'sections', i, 'rows', j, 'description'), tipo: 'descrição', limite: LIMITES.lista.descricao },
      ]),
    ]),
  ];
}

// { type, value } do LIME, ou o valor direto.
function doRotulo(d, rel, tipo) {
  const valor = d && typeof d === 'object' && 'value' in d ? [...rel, 'value'] : rel;
  return [{ rel: valor, tipo }, { rel: [...valor, 'title'], tipo }, { rel: [...valor, 'text'], tipo: tipo === 'opção' ? tipo : 'mensagem' }];
}

function doConteudo(tipo, c, rel) {
  if (typeof c === 'string') return !tipo || tipo === 'text/plain' ? [{ rel, tipo: 'mensagem' }] : [];
  if (!c || typeof c !== 'object') return [];
  const r = (k) => ({ rel: [...rel, k], tipo: 'legenda' });
  switch (tipo) {
    case 'application/vnd.lime.select+json': return doSelect(c, rel);
    case 'application/vnd.lime.media-link+json': case 'application/vnd.lime.web-link+json': case 'application/vnd.lime.location+json': return [r('title'), r('text')];
    case 'application/vnd.lime.document-select+json':
      return [...doRotulo(c.header, [...rel, 'header'], 'cabeçalho'), ...(c.options || []).flatMap((o, i) => doRotulo(o && o.label, [...rel, 'options', i, 'label'], 'opção'))];
    case 'application/vnd.lime.collection+json': return (c.items || []).flatMap((x, i) => (x && x.type && 'value' in x ? doConteudo(x.type, x.value, [...rel, 'items', i, 'value']) : doConteudo(c.itemType, x, [...rel, 'items', i])));
    case 'application/json': return c.interactive ? doInterativo(c.interactive, [...rel, 'interactive']) : [];
    default: return !tipo && c.type ? doConteudo(c.type, c.content, [...rel, 'content']) : [];
  }
}

// ---- a lista ----

// Os blocos na ordem em que a conversa passa: do início, pelas condições e depois pela saída padrão.
function naOrdem(fluxo) {
  const todos = F.blocos(fluxo); const porId = new Map(todos.map(([k, b]) => [k, b]));
  const vistos = new Set(); const fila = todos.filter(([, b]) => b.root).map(([k]) => k);
  for (let i = 0; i < fila.length; i++) {
    const k = fila[i];
    if (vistos.has(k) || !porId.has(k)) continue;
    vistos.add(k); const b = porId.get(k);
    fila.push(...(b.$conditionOutputs || []).map((s) => s.stateId), ...(b.$defaultOutput ? [b.$defaultOutput.stateId] : []));
  }
  return [...[...vistos].map((k) => ({ id: k, bloco: porId.get(k), semCaminho: false })), ...todos.filter(([k]) => !vistos.has(k)).map(([id, bloco]) => ({ id, bloco, semCaminho: true }))];
}

// As mensagens de um bloco: [{ caminho (até a ação), acao }], na ordem em que saem.
function mensagensDo(bloco) {
  const soltas = (lista) => (bloco[lista] || []).map((acao, i) => ({ caminho: [lista, i], acao }));
  return [...soltas('$enteringCustomActions'),
    ...(bloco.$contentActions || []).flatMap((x, i) => [...(x && x.action ? [{ caminho: ['$contentActions', i, 'action'], acao: x.action }] : []), ...(x && x.input ? [{ caminho: ['$contentActions', i, 'input'], entrada: x.input }] : [])]),
    ...soltas('$leavingCustomActions')];
}

function textosDoBloco(bloco, base) {
  const itens = []; const item = (o) => itens.push({ limite: null, copias: [], dentro: null, editavel: true, motivo: null, cartaoDiferente: false, ...o });
  const semTexto = (caminho, texto, motivo) => item({ tipo: 'mensagem', texto, caminho: [...base, ...caminho], editavel: false, motivo });
  for (const { caminho, acao, entrada } of mensagensDo(bloco)) {
    if (entrada) {
      const erro = [...caminho, 'validation', 'error'];
      if (comTexto(pegar(bloco, erro))) item({ tipo: 'resposta inválida', texto: pegar(bloco, erro), caminho: [...base, ...erro] });
      continue;
    }
    const s = acao.settings || {};
    if (acao.type === 'SendMessage') {
      const achados = doConteudo(s.type, s.content, []);
      if (typeof s.content === 'string' && s.type && s.type !== 'text/plain' && comTexto(s.content)) semTexto([...caminho, 'settings', 'content'], s.content, 'o conteúdo é montado por um script ou Recurso');
      for (const { rel, tipo, limite = null, iguais = [] } of achados) {
        const texto = pegar(s.content, rel);
        if (!comTexto(texto)) continue;
        const noCartao = pegar(acao, ['$cardContent', 'document', 'content', ...rel]);
        const copias = iguais.filter((x) => pegar(s.content, x) === texto).map((x) => ['settings', 'content', ...x]);
        if (typeof noCartao === 'string') copias.push(['$cardContent', 'document', 'content', ...rel], ...iguais.filter((x) => pegar(acao, ['$cardContent', 'document', 'content', ...x]) === noCartao).map((x) => ['$cardContent', 'document', 'content', ...x]));
        item({ tipo, limite, texto, caminho: [...base, ...caminho, 'settings', 'content', ...rel], copias: copias.map((x) => [...base, ...caminho, ...x]), cartaoDiferente: typeof noCartao === 'string' && noCartao !== texto });
      }
    } else if (acao.type === 'SendRawMessage' && comTexto(s.rawContent)) {
      const onde = [...caminho, 'settings', 'rawContent'];
      if (s.type === 'text/plain') { item({ tipo: 'mensagem', texto: s.rawContent, caminho: [...base, ...onde] }); continue; }
      let c; try { c = JSON.parse(s.rawContent); } catch { semTexto(onde, s.rawContent, 'o conteúdo é montado por um script ou Recurso'); continue; }
      for (const { rel, tipo, limite = null } of doConteudo(s.type, c, [])) {
        const texto = pegar(c, rel);
        if (comTexto(texto)) item({ tipo, limite, texto, caminho: [...base, ...onde], dentro: rel });
      }
    }
  }
  return itens;
}

const avisoDoLimite = (texto, limite) => (limite && tamanhoDe(texto) > limite ? [{ tipo: 'limite', texto: `tem ${tamanhoDe(texto)} caracteres, e o WhatsApp aceita ${limite}` }] : []);

// entrada: a de abrirEntrada (api.js). Cada item: { id, blocoId, bloco, semCaminho, tipo, texto, tamanho, limite, caminho, dentro
// (o caminho no JSON de um conteúdo bruto, ou null), copias, editavel, motivo, avisos }.
function listarTextos({ lido, prefixo }) {
  return naOrdem(lido.fluxo).flatMap(({ id, bloco, semCaminho }) => textosDoBloco(bloco, [...prefixo, id]).map(({ cartaoDiferente, ...x }) => ({
    id: idDe(x.caminho, x.dentro), blocoId: id, bloco: String(bloco.$title || id).trim(), semCaminho, ...x, tamanho: tamanhoDe(x.texto),
    avisos: [...avisoDoLimite(x.texto, x.limite), ...(cartaoDiferente ? [{ tipo: 'cartao', texto: 'o cartão do Builder mostra outro texto; ao mudar aqui, os dois ficam iguais' }] : [])],
  })));
}

const SUMIU = 'esse texto não está mais no fluxo; atualize a tabela';
function acharTexto(entrada, id) {
  const item = listarTextos(entrada).find((x) => x.id === id);
  if (!item) throw new Error(SUMIU);
  return item;
}

// ---- conferir antes de trocar ----

const lista = (l) => l.map((x) => `{{${x}}}`).join(', ');
const contar = (l) => l.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
const aMais = (a, b) => { const cb = contar(b); return [...contar(a)].filter(([k, n]) => n > (cb.get(k) || 0)).map(([k]) => k); };

function casa(c, texto) {
  const f = COMPARACOES[c.comparison];
  if (!f) return false;
  try { return (c.values || []).some((v) => f(texto, String(v))); } catch { return false; }
}

// As condições que o texto antigo de uma opção atendia e o novo não atende: as que leem a resposta deste bloco, direto
// ou pela variável em que ele a guarda, e os scripts que citam a opção entre aspas.
function usosDaOpcao({ lido, prefixo }, item, novo) {
  const { fluxo } = lido; const dono = fluxo[item.blocoId]; const avisos = [];
  const entrada = (dono.$contentActions || []).map((x) => x && x.input).find((x) => x && x.bypass === false);
  const variavel = entrada && entrada.variable;
  for (const [id, b] of F.blocos(fluxo)) {
    const titulo = String(b.$title || id).trim();
    const dosLugares = [
      ...(b.$conditionOutputs || []).map((s, i) => ({ conditions: s.conditions, caminho: ['$conditionOutputs', i, 'conditions'], onde: `a saída ${i + 1} de "${titulo}"` })),
      ...['$enteringCustomActions', '$leavingCustomActions'].flatMap((l) => (b[l] || []).map((a, i) => ({ conditions: a.conditions, caminho: [l, i, 'conditions'], onde: `a ação "${a.$title || a.type}" de "${titulo}"` }))),
    ];
    for (const { conditions, caminho, onde } of dosLugares) {
      (conditions || []).forEach((c, i) => {
        const le = c.source === 'input' ? id === item.blocoId : !!variavel && c.variable === variavel;
        if (le && casa(c, item.texto) && !casa(c, novo)) avisos.push({ tipo: 'condicao', texto: `${onde} espera ${(c.values || []).map((v) => JSON.stringify(v)).join(' ou ')}: com o texto novo, ela pode não valer mais`, caminho: [...prefixo, id, ...caminho, i] });
      });
    }
    for (const l of ['$enteringCustomActions', '$leavingCustomActions']) {
      (b[l] || []).forEach((a, i) => {
        const fonte = a.settings && a.settings.source;
        if (typeof fonte === 'string' && ["'", '"', '`'].some((q) => fonte.includes(q + item.texto + q))) avisos.push({ tipo: 'script', texto: `o script "${a.$title || a.type}" de "${titulo}" cita o texto antigo`, caminho: [...prefixo, id, l, i, 'settings', 'source'] });
      });
    }
  }
  return avisos;
}

// O que pode dar errado com o texto novo: [{ tipo: 'vazio' | 'limite' | 'variavel' | 'condicao' | 'script', texto, caminho? }].
const conferirTexto = (entrada, id, novo) => avisosDoNovo(entrada, acharTexto(entrada, id), novo);

function avisosDoNovo(entrada, item, novo) {
  if (novo === item.texto) return [];
  if (!comTexto(novo)) return [{ tipo: 'vazio', texto: 'o texto ficou vazio' }];
  const antes = variaveisDe(item.texto); const agora = variaveisDe(novo);
  const sumiram = aMais(antes, agora); const novas = aMais(agora, antes);
  const soltas = novo.replace(VARIAVEL, '');
  return [
    ...avisoDoLimite(novo, item.limite),
    ...(sumiram.length ? [{ tipo: 'variavel', texto: `${sumiram.length === 1 ? 'sumiu a variável' : 'sumiram as variáveis'} ${lista(sumiram)}` }] : []),
    ...(novas.length ? [{ tipo: 'variavel', texto: `${novas.length === 1 ? 'entrou a variável' : 'entraram as variáveis'} ${lista(novas)}: confira o nome` }] : []),
    ...(/\{\{|\}\}/.test(soltas) ? [{ tipo: 'variavel', texto: 'há "{{" ou "}}" sem par' }] : []),
    ...(item.tipo === 'opção' ? usosDaOpcao(entrada, item, novo) : []),
  ];
}

// ---- trocar ----

// As trocas no arquivo para o texto de um item: [{ inicio, fim, texto }], sem sobreposição, em ordem.
function edicoesDe(entrada, item, para) {
  const indice = entrada.indice();
  if (!indice) throw new Error('para trocar, informe o arquivo ou o { texto } do fluxo');
  const valor = JSON.stringify(para);
  if (!item.dentro) return [item.caminho, ...item.copias].map((c) => ({ ...P.intervalo(indice, c), texto: valor })).sort((a, b) => a.inicio - b.inicio);
  // Dentro de um JSON guardado como texto: a posição lá dentro vira a posição no arquivo, e só o trecho muda.
  const bruto = pegar(entrada.lido.envelope || entrada.lido.fluxo, item.caminho);
  const x = P.intervalo(P.indexar(bruto), item.dentro);
  return [{ inicio: P.deslocamentoNaString(indice, item.caminho, x.inicio), fim: P.deslocamentoNaString(indice, item.caminho, x.fim), texto: JSON.stringify(valor).slice(1, -1) }];
}

// Troca o texto de um item. de: o texto que a pessoa viu; se o do fluxo já é outro, recusa. Devolve { texto (o arquivo inteiro),
// edicoes: [{ inicio, fim, texto }], volta (as edições que desfazem, no texto novo) }.
const trocarTexto = (entrada, troca) => trocarTextos(entrada, [troca]);

// Várias trocas de uma vez: ou todas valem, ou nenhuma.
function trocarTextos(entrada, trocas) {
  const itens = new Map(listarTextos(entrada).map((x) => [x.id, x]));
  if (new Set(trocas.map((t) => t.id)).size < trocas.length) throw new Error('há mais de uma troca para o mesmo texto');
  const edicoes = trocas.flatMap((t) => edicoesDaTroca(entrada, itens.get(t.id), t)).sort((a, b) => a.inicio - b.inicio);
  let texto = ''; let ate = 0; const volta = [];
  for (const e of edicoes) {
    texto += entrada.texto.slice(ate, e.inicio);
    volta.push({ inicio: texto.length, fim: texto.length + e.texto.length, texto: entrada.texto.slice(e.inicio, e.fim) });
    texto += e.texto; ate = e.fim;
  }
  return { texto: entrada.texto === null ? null : texto + entrada.texto.slice(ate), edicoes, volta };
}

function edicoesDaTroca(entrada, item, { de, para }) {
  if (!item) throw new Error(SUMIU);
  if (!item.editavel) throw new Error(`esse texto não dá para mudar aqui: ${item.motivo}`);
  if (item.texto !== de) throw new Error('o texto mudou no fluxo depois que a tabela foi lida; confira e tente de novo');
  if (typeof para !== 'string') throw new Error('o texto novo deve ser um texto');
  if (para === item.texto && !item.avisos.some((a) => a.tipo === 'cartao')) return [];
  return edicoesDe(entrada, item, para);
}

module.exports = { listarTextos, conferirTexto, avisosDoNovo, trocarTexto, trocarTextos, variaveisDe };
