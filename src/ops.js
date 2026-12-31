'use strict';
// Operações declarativas sobre o fluxo. Um arquivo de operações é um JSON:
//   { "nome": "...", "ops": [ { "op": "rename", "match": { "title": "..." }, ... } ] }
// Toda operação é idempotente: rodar de novo no resultado não muda nada.
// "expect" (opcional) exige exatamente N blocos selecionados; sem isso a operação para.
const fs = require('fs');
const path = require('path');
const F = require('./flow');

function alvo(fluxo, op, rel) {
  const sel = F.selecionar(fluxo, op.match);
  if (op.expect !== undefined && sel.length !== op.expect) {
    throw new Error(`${op.op}: esperava ${op.expect} bloco(s) para ${JSON.stringify(op.match)} e achou ${sel.length}`);
  }
  if (!sel.length) throw new Error(`${op.op}: nenhum bloco para ${JSON.stringify(op.match)}`);
  return sel;
}

const idPorTitulo = (fluxo, titulo) => {
  const s = F.selecionar(fluxo, typeof titulo === 'string' ? { title: titulo } : titulo);
  if (s.length !== 1) throw new Error(`destino ${JSON.stringify(titulo)} deve achar 1 bloco e achou ${s.length}`);
  return s[0][1].id || s[0][0];
};

function proximoConn(fluxo) {
  let max = 0;
  for (const [, b] of F.blocos(fluxo)) for (const o of b.$conditionOutputs || []) max = Math.max(max, parseInt(String(o.$connId || '').replace('con_', ''), 10) || 0);
  return `con_${max + 1}`;
}

const CHAVES_FIXAS = new Set(['id', '$id', 'stateId', 'type', '$typeOfContent', 'typeOfStateId']);

// Percorre todas as strings de conteúdo e de ações (nunca ids) aplicando fn(valor).
function mapearTextos(no, fn, chave) {
  if (typeof no === 'string') return CHAVES_FIXAS.has(chave) ? no : fn(no);
  if (Array.isArray(no)) return no.map((x) => mapearTextos(x, fn, chave));
  if (no && typeof no === 'object') { const o = {}; for (const k of Object.keys(no)) o[k] = mapearTextos(no[k], fn, k); return o; }
  return no;
}

function renovarIds(no) {
  if (Array.isArray(no)) return no.map(renovarIds);
  if (no && typeof no === 'object') {
    const o = {};
    for (const k of Object.keys(no)) {
      if (k === '$connId') continue;
      o[k] = (k === 'id' || k === '$id') && typeof no[k] === 'string' ? F.novoId() : renovarIds(no[k]);
    }
    return o;
  }
  return no;
}

const mesmaCondicao = (a, b) => F.igual(a, b);

const TIPOS_SCRIPT = ['ExecuteScript', 'ExecuteScriptV2'];

const OPS = {
  // { op:"rename", match, to }
  rename(fluxo, op, rel) {
    if (!F.selecionar(fluxo, op.match).length && F.selecionar(fluxo, { title: op.to }).length) { rel.push(`= ${op.to}: já renomeado`); return; }
    for (const [, b] of alvo(fluxo, op)) {
      if (b.$title === op.to) { rel.push(`= ${op.to}: já renomeado`); continue; }
      rel.push(`~ renomeado "${b.$title}" → "${op.to}"`); b.$title = op.to;
    }
  },

  // { op:"replaceText", match, find, with, regex? } — troca em mensagens, ações e scripts do bloco.
  replaceText(fluxo, op, rel) {
    const re = op.regex ? new RegExp(op.find, 'g') : null;
    for (const [, b] of alvo(fluxo, op)) {
      let n = 0;
      // Quando o texto novo contém o antigo (ex.: "9h" → "9h30"), os trechos que já são o texto
      // novo ficam como estão; sem isso, rodar de novo trocaria outra vez ("9h3030").
      const literal = (s) => (op.with.includes(op.find)
        ? s.split(op.with).map((p) => p.split(op.find).join(op.with)).join(op.with)
        : s.split(op.find).join(op.with));
      const troca = (s) => {
        const novo = re ? s.replace(re, op.with) : literal(s);
        if (novo !== s) n++;
        return novo;
      };
      for (const campo of ['$contentActions', '$enteringCustomActions', '$leavingCustomActions', '$localCustomActions']) {
        if (b[campo]) b[campo] = mapearTextos(b[campo], troca);
      }
      rel.push(n ? `~ ${b.$title}: ${n} texto(s) alterado(s)` : `= ${b.$title}: nada a trocar`);
    }
  },

  // { op:"setScript", match, action:"título da ação" | actionId, source | sourceFile, inputVariables?, outputVariable?, function?, actionType? }
  // Vale para ExecuteScript e ExecuteScriptV2; o tipo da ação não muda. "actionType" escolhe um dos dois
  // quando o bloco tem ações de script dos dois tipos com o mesmo título. "actionId" (o $id da ação) acha
  // a ação mesmo com título repetido ou renomeado: é o que a extensão do VS Code usa.
  setScript(fluxo, op, rel, ctx) {
    if (op.actionType !== undefined && !TIPOS_SCRIPT.includes(op.actionType)) {
      throw new Error(`setScript: actionType "${op.actionType}" inválido (válidos: ${TIPOS_SCRIPT.join(', ')})`);
    }
    if (op.action === undefined && op.actionId === undefined) throw new Error('setScript: informe action (título da ação) ou actionId');
    const tipos = op.actionType ? [op.actionType] : TIPOS_SCRIPT;
    const fonte = op.source !== undefined ? op.source : fs.readFileSync(path.resolve(ctx.base, op.sourceFile), 'utf8').replace(/\r\n/g, '\n');
    const nome = op.actionId !== undefined ? `$id ${op.actionId}` : op.action;
    const casa = (x) => (op.actionId !== undefined ? x.$id === op.actionId : x.$title === op.action);
    for (const [, b] of alvo(fluxo, op)) {
      const achadas = F.acoes(b).filter((x) => tipos.includes(x.type) && casa(x));
      if (!achadas.length) {
        const outroTipo = op.actionType && F.acoes(b).find((x) => TIPOS_SCRIPT.includes(x.type) && casa(x));
        throw new Error(`setScript: ação "${nome}" não existe em "${b.$title}"${outroTipo ? ` (existe como ${outroTipo.type})` : ''}`);
      }
      if (achadas.length > 1) {
        const lista = achadas.map((x) => x.type).join(', ');
        throw new Error(`setScript: "${b.$title}" tem ${achadas.length} ações de script "${op.action}" (${lista}); ${op.actionType ? 'deixe um título único no Builder' : 'use actionType para escolher uma'}`);
      }
      const a = achadas[0];
      a.settings = a.settings || {};
      const titulo = a.$title || op.action || a.type;
      let mudou = a.settings.source !== fonte;
      a.settings.source = fonte;
      for (const k of ['inputVariables', 'outputVariable', 'function']) {
        if (op[k] !== undefined && !F.igual(a.settings[k], op[k])) { a.settings[k] = op[k]; mudou = true; }
      }
      const tipo = a.type === 'ExecuteScriptV2' ? ' (ExecuteScriptV2)' : '';
      rel.push(mudou ? `~ ${b.$title}: script "${titulo}"${tipo} atualizado` : `= ${b.$title}: script "${titulo}"${tipo} já igual`);
    }
  },

  // { op:"addAction", match, where:"entering"|"leaving", position?:"first"|"last", action:{...} } — idempotente pelo $title.
  addAction(fluxo, op, rel) {
    const campo = op.where === 'entering' ? '$enteringCustomActions' : '$leavingCustomActions';
    for (const [, b] of alvo(fluxo, op)) {
      b[campo] = b[campo] || [];
      if (b[campo].some((a) => a.$title === op.action.$title)) { rel.push(`= ${b.$title}: ação "${op.action.$title}" já existe`); continue; }
      const nova = { $id: F.novoId(), $typeOfContent: '', $invalid: false, conditions: [], ...F.clonar(op.action) };
      if (op.position === 'first') b[campo].unshift(nova); else b[campo].push(nova);
      rel.push(`+ ${b.$title}: ação "${nova.$title}"`);
    }
  },

  // { op:"insertCondition", match, condition:{variable,comparison,values,source?}, to:"título do destino", position?:"first"|"last" }
  insertCondition(fluxo, op, rel) {
    const destino = idPorTitulo(fluxo, op.to);
    const cond = { source: 'context', ...op.condition };
    for (const [, b] of alvo(fluxo, op)) {
      b.$conditionOutputs = b.$conditionOutputs || [];
      const ja = b.$conditionOutputs.find((o) => o.stateId === destino && o.conditions && o.conditions.length === 1 && mesmaCondicao(o.conditions[0], cond));
      const lista = b.$conditionOutputs;
      if (ja) {
        const bemPosicionada = op.position === 'last' ? lista[lista.length - 1] === ja : lista[0] === ja;
        if (bemPosicionada) { rel.push(`= ${b.$title}: condição já presente`); continue; }
        lista.splice(lista.indexOf(ja), 1);
        op.position === 'last' ? lista.push(ja) : lista.unshift(ja);
        rel.push(`~ ${b.$title}: condição movida`); continue;
      }
      const saida = { stateId: destino, typeOfStateId: 'state', $connId: proximoConn(fluxo), $id: F.novoId(), conditions: [cond], $invalid: false };
      op.position === 'last' ? lista.push(saida) : lista.unshift(saida);
      rel.push(`+ ${b.$title}: condição ${cond.variable} ${cond.comparison} ${JSON.stringify(cond.values)} → ${typeof op.to === 'string' ? op.to : JSON.stringify(op.to)}`);
    }
  },

  // { op:"connect", match, whenVariable, whenValues, to } — troca o destino de uma saída existente.
  connect(fluxo, op, rel) {
    const destino = idPorTitulo(fluxo, op.to);
    for (const [, b] of alvo(fluxo, op)) {
      const saida = (b.$conditionOutputs || []).find((o) => (o.conditions || []).some((c) => c.variable === op.whenVariable && F.igual(c.values, op.whenValues)));
      if (!saida) throw new Error(`connect: "${b.$title}" não tem saída para ${op.whenVariable}=${JSON.stringify(op.whenValues)}`);
      if (saida.stateId === destino) { rel.push(`= ${b.$title}: saída já liga a "${op.to}"`); continue; }
      saida.stateId = destino; rel.push(`~ ${b.$title}: saída ${JSON.stringify(op.whenValues)} → "${op.to}"`);
    }
  },

  // { op:"cloneBlock", from:{title}, title, replace?:[{find,with}], offset?:{left,top}, outputs?:"keep"|"clear" }
  cloneBlock(fluxo, op, rel) {
    if (F.selecionar(fluxo, { title: op.title }).length) { rel.push(`= bloco "${op.title}" já existe`); return; }
    const origem = F.selecionar(fluxo, op.from);
    if (origem.length !== 1) throw new Error(`cloneBlock: origem ${JSON.stringify(op.from)} deve achar 1 bloco e achou ${origem.length}`);
    const novo = renovarIds(F.clonar(origem[0][1]));
    const id = F.novoId();
    novo.id = id; novo.$title = op.title; delete novo.root;
    for (const r of op.replace || []) {
      for (const campo of ['$contentActions', '$enteringCustomActions', '$leavingCustomActions', '$localCustomActions']) {
        if (novo[campo]) novo[campo] = mapearTextos(novo[campo], (s) => s.split(r.find).join(r.with));
      }
    }
    if (op.outputs === 'clear') novo.$conditionOutputs = [];
    else {
      let n = parseInt(proximoConn(fluxo).replace('con_', ''), 10);
      (novo.$conditionOutputs || []).forEach((o) => { o.$connId = `con_${n++}`; });
    }
    const off = op.offset || { left: 0, top: 220 };
    const p = origem[0][1].$position || { left: '0px', top: '0px' };
    novo.$position = { ...p, left: `${(parseInt(p.left, 10) || 0) + off.left}px`, top: `${(parseInt(p.top, 10) || 0) + off.top}px` };
    fluxo[id] = novo;
    rel.push(`+ bloco "${op.title}" (cópia de "${origem[0][1].$title}")`);
  },
};

function carregarOps(caminho) {
  const dados = JSON.parse(fs.readFileSync(caminho, 'utf8').replace(/^\uFEFF/, ''));
  return { nome: dados.nome || path.basename(caminho), ops: dados.ops || [], base: path.dirname(path.resolve(caminho)) };
}

function aplicarOps(fluxo, { ops, base = process.cwd() }) {
  const rel = [];
  ops.forEach((op, i) => {
    const fn = OPS[op.op];
    if (!fn) throw new Error(`operação ${i + 1}: "${op.op}" desconhecida (válidas: ${Object.keys(OPS).join(', ')})`);
    try { fn(fluxo, op, rel, { base }); } catch (e) { throw new Error(`operação ${i + 1} (${op.op}): ${e.message}`); }
  });
  return rel;
}

module.exports = { OPS, carregarOps, aplicarOps };
