// Editor visual do subbot.json: o formulário (HTML), as edições que ele faz na especificação, a
// gravação no mesmo estilo dos exemplos e a pré-visualização do fluxo gerado. Não depende do VS Code;
// a especificação no arquivo continua sendo a fonte da verdade.
import * as fs from 'fs';
import * as path from 'path';
import { api } from './api';
import { esc } from './conversa';
import { modeloDoDesenho, svgDoDesenho, ModeloDesenho, resumoDoDesenho } from './desenho';

export type Spec = Record<string, any> & { blocos?: any[] };
export type Edicao =
  | { op: 'definir'; caminho: (string | number)[]; valor: unknown }
  | { op: 'json'; caminho: (string | number)[]; texto: string }
  | { op: 'linhas'; caminho: (string | number)[]; texto: string }
  | { op: 'renomear'; indice: number; titulo: string }
  | { op: 'novoBloco' }
  | { op: 'removerBloco'; indice: number }
  | { op: 'moverBloco'; indice: number; delta: number }
  | { op: 'adicionar'; caminho: (string | number)[]; valor: unknown }
  | { op: 'remover'; caminho: (string | number)[] }
  | { op: 'opcao'; indice: number; valor: string; para: string }
  | { op: 'origem'; caminho: (string | number)[]; origem: 'entrada' | 'variavel' }
  | { op: 'redirecionar'; indice: number; valor: string };

export const COMPARACOES = ['equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'endsWith', 'matches',
  'greaterThan', 'lessThan', 'greaterThanOrEquals', 'lessThanOrEquals', 'approximateTo', 'exists', 'notExists'];
const AVANCADO_BLOCO = ['menu', 'definir', 'registro', 'antes', 'depois'] as const;

const clonar = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const tira = (s: unknown) => String(s == null ? '' : s).trim();

// ---------- leitura e gravação ----------

export function lerSpecDoTexto(texto: string): { spec: Spec | null; erro: string | null } {
  const limpo = texto.replace(/^\uFEFF/, '');
  if (!limpo.trim()) return { spec: null, erro: 'o arquivo está vazio' };
  try {
    const spec = JSON.parse(limpo);
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return { spec: null, erro: 'a especificação precisa ser um objeto JSON' };
    return { spec, erro: null };
  } catch (e) { return { spec: null, erro: `o arquivo não é um JSON válido: ${(e as Error).message}` }; }
}

const inline = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(inline).join(', ')}]`;
  const ks = Object.keys(v as object).filter((k) => (v as any)[k] !== undefined);
  return ks.length ? `{ ${ks.map((k) => `${JSON.stringify(k)}: ${inline((v as any)[k])}`).join(', ')} }` : '{}';
};

// Quais valores ficam em várias linhas: a especificação, a lista de blocos, cada bloco, os destinos,
// as opções de um menu e as listas de objetos de um bloco (saídas, antes, depois). O resto fica numa
// linha só, como nos exemplos de examples/subbot/.
function multilinha(v: unknown, caminho: (string | number)[]): boolean {
  if (v === null || typeof v !== 'object') return false;
  const vazio = Array.isArray(v) ? !v.length : !Object.keys(v as object).length;
  if (vazio) return false;
  const n = caminho.length;
  if (n === 0) return true;
  if (n === 1) return caminho[0] === 'blocos' || caminho[0] === 'destinos';
  if (n === 2) return caminho[0] === 'blocos';
  if (n === 3 && caminho[0] === 'blocos') {
    if (caminho[2] === 'opcoes') return true;
    return Array.isArray(v) && v.some((x) => x !== null && typeof x === 'object');
  }
  return false;
}

function formatar(v: unknown, caminho: (string | number)[], recuo: string): string {
  if (!multilinha(v, caminho)) return inline(v);
  const dentro = recuo + '  ';
  if (Array.isArray(v)) return `[\n${v.map((x, i) => dentro + formatar(x, [...caminho, i], dentro)).join(',\n')}\n${recuo}]`;
  const ks = Object.keys(v as object).filter((k) => (v as any)[k] !== undefined);
  return `{\n${ks.map((k) => `${dentro}${JSON.stringify(k)}: ${formatar((v as any)[k], [...caminho, k], dentro)}`).join(',\n')}\n${recuo}}`;
}

// O texto do subbot.json, no estilo dos exemplos, com o fim de linha do arquivo original (LF ou CRLF).
export function formatarSpec(spec: Spec, original = ''): string {
  const crlf = /\r\n/.test(original);
  const texto = formatar(spec, [], '') + '\n';
  return crlf ? texto.replace(/\n/g, '\r\n') : texto;
}

// ---------- edições do formulário ----------

function pai(spec: any, caminho: (string | number)[], criar = false): any {
  let o = spec;
  for (let i = 0; i < caminho.length - 1; i++) {
    const k = caminho[i];
    if (o[k] === undefined || o[k] === null || typeof o[k] !== 'object') {
      if (!criar) return null;
      o[k] = typeof caminho[i + 1] === 'number' ? [] : {};
    }
    o = o[k];
  }
  return o;
}

function apagar(spec: any, caminho: (string | number)[]): void {
  const p = pai(spec, caminho);
  if (!p) return;
  const k = caminho[caminho.length - 1];
  if (Array.isArray(p) && typeof k === 'number') p.splice(k, 1); else delete p[k];
  // Lista ou objeto de dentro de um bloco que ficou vazio some (o bloco e a lista de blocos, não).
  const vazio = Array.isArray(p) ? !p.length : !Object.keys(p).length;
  const cpai = caminho.slice(0, -1);
  if (vazio && cpai.length >= 3 && cpai[0] === 'blocos') apagar(spec, cpai);
}

function definir(spec: any, caminho: (string | number)[], valor: unknown): void {
  const ultimo = caminho[caminho.length - 1];
  if ((valor === '' || valor === undefined || valor === null) && typeof ultimo === 'string') { apagar(spec, caminho); return; }
  const p = pai(spec, caminho, true);
  p[ultimo] = valor;
}

// Destinos que apontam para um título: inicio, proximo, para das saídas e valores de opcoes.
function trocarDestino(spec: Spec, antigo: string, novo: string): number {
  let n = 0;
  const troca = (v: unknown) => { if (typeof v === 'string' && tira(v) === antigo) { n++; return novo; } return v; };
  if (spec.inicio !== undefined) spec.inicio = troca(spec.inicio);
  for (const b of spec.blocos || []) {
    if (!b || typeof b !== 'object') continue;
    if (b.proximo !== undefined) b.proximo = troca(b.proximo);
    for (const s of Array.isArray(b.saidas) ? b.saidas : []) if (s && typeof s === 'object' && s.para !== undefined) s.para = troca(s.para);
    if (b.opcoes && typeof b.opcoes === 'object') for (const k of Object.keys(b.opcoes)) b.opcoes[k] = troca(b.opcoes[k]);
  }
  return n;
}

function tituloNovo(spec: Spec): string {
  const usados = new Set((spec.blocos || []).map((b: any) => tira(b && b.titulo)));
  for (let i = 1; ; i++) if (!usados.has(`Novo bloco ${i}`)) return `Novo bloco ${i}`;
}

// Aplica uma edição numa cópia da especificação. Devolve a cópia e, em "abrir", o bloco que o
// formulário deve deixar aberto (o novo, o movido). Lança erro com texto para a pessoa.
export function aplicarEdicao(original: Spec, e: Edicao): { spec: Spec; abrir: number | null; nota: string | null } {
  const spec = clonar(original);
  if (!Array.isArray(spec.blocos)) spec.blocos = [];
  const bloco = (i: number) => {
    if (!Number.isInteger(i) || i < 0 || i >= spec.blocos!.length) throw new Error(`o bloco ${i + 1} não existe`);
    return spec.blocos![i];
  };
  switch (e.op) {
    case 'definir': definir(spec, e.caminho, e.valor); return { spec, abrir: null, nota: null };
    case 'json': {
      const t = e.texto.trim();
      if (!t) { apagar(spec, e.caminho); return { spec, abrir: null, nota: null }; }
      let v;
      try { v = JSON.parse(t); } catch (x) { throw new Error(`"${e.caminho[e.caminho.length - 1]}" não é um JSON válido: ${(x as Error).message}`); }
      definir(spec, e.caminho, v);
      return { spec, abrir: null, nota: null };
    }
    case 'linhas': {
      const linhas = e.texto.split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== '');
      if (!linhas.length) apagar(spec, e.caminho); else definir(spec, e.caminho, linhas);
      // "valores" substitui "valor" (um valor só) na mesma condição.
      if (e.caminho[e.caminho.length - 1] === 'valores') { const q = pai(spec, e.caminho); if (q && !Array.isArray(q)) delete q.valor; }
      return { spec, abrir: null, nota: null };
    }
    case 'renomear': {
      const b = bloco(e.indice);
      const antigo = tira(b.titulo); const novo = tira(e.titulo);
      if (!novo) throw new Error('o título do bloco não pode ficar vazio');
      if (novo === antigo) return { spec, abrir: null, nota: null };
      if (spec.blocos.some((x: any, i: number) => i !== e.indice && tira(x && x.titulo) === novo)) throw new Error(`já existe um bloco "${novo}"`);
      b.titulo = novo;
      const n = antigo ? trocarDestino(spec, antigo, novo) : 0;
      return { spec, abrir: e.indice, nota: n ? `${n} ligação(ões) para "${antigo}" agora apontam para "${novo}"` : null };
    }
    case 'novoBloco': {
      spec.blocos.push({ titulo: tituloNovo(spec), mensagens: [''] });
      return { spec, abrir: spec.blocos.length - 1, nota: null };
    }
    case 'removerBloco': {
      const b = bloco(e.indice);
      spec.blocos.splice(e.indice, 1);
      const t = tira(b && b.titulo);
      const restantes = t ? JSON.stringify(spec).includes(JSON.stringify(t)) : false;
      return { spec, abrir: null, nota: restantes ? `ainda há ligações para "${t}": veja os erros na pré-visualização` : null };
    }
    case 'moverBloco': {
      bloco(e.indice);
      const j = e.indice + e.delta;
      if (j < 0 || j >= spec.blocos.length) return { spec, abrir: e.indice, nota: null };
      const [b] = spec.blocos.splice(e.indice, 1);
      spec.blocos.splice(j, 0, b);
      return { spec, abrir: j, nota: null };
    }
    case 'adicionar': {
      const p = pai(spec, [...e.caminho, 0], true);
      if (!Array.isArray(p)) throw new Error(`"${e.caminho.join('.')}" não é uma lista`);
      p.push(clonar(e.valor));
      return { spec, abrir: typeof e.caminho[1] === 'number' ? e.caminho[1] : null, nota: null };
    }
    case 'remover': apagar(spec, e.caminho); return { spec, abrir: typeof e.caminho[1] === 'number' ? e.caminho[1] : null, nota: null };
    case 'opcao': {
      const b = bloco(e.indice);
      const para = tira(e.para);
      if (para) { b.opcoes = b.opcoes && typeof b.opcoes === 'object' ? b.opcoes : {}; b.opcoes[e.valor] = para; } else apagar(spec, ['blocos', e.indice, 'opcoes', e.valor]);
      return { spec, abrir: e.indice, nota: null };
    }
    case 'origem': {
      const q = pai(spec, [...e.caminho, 'x'], true);
      if (e.origem === 'entrada') { q.origem = 'entrada'; delete q.variavel; } else { delete q.origem; if (q.variavel === undefined) q.variavel = ''; }
      return { spec, abrir: typeof e.caminho[1] === 'number' ? e.caminho[1] : null, nota: null };
    }
    case 'redirecionar': {
      const b = bloco(e.indice);
      const v = tira(e.valor);
      let nota: string | null = null;
      if (!v) delete b.redirecionar;
      else {
        b.redirecionar = v === 'roteador' ? true : v;
        if (b.proximo !== undefined) { delete b.proximo; nota = `"proximo" saiu de "${tira(b.titulo)}": depois do redirecionamento a conversa sai do subbot`; }
      }
      return { spec, abrir: e.indice, nota };
    }
  }
  throw new Error(`edição desconhecida: ${(e as { op: string }).op}`);
}

// ---------- menus ----------

// Os valores das opções de um menu (o objeto, o caminho de um menu.json ou { arquivo, … }), para o
// formulário mostrar uma linha por opção. Menu que não se lê dá lista vazia (o gerador diz o erro).
export function valoresDoMenu(menu: unknown, base: string): string[] {
  let m: any = menu;
  try {
    const caminho = typeof m === 'string' ? m : m && typeof m === 'object' && typeof m.arquivo === 'string' ? m.arquivo : null;
    if (caminho) {
      const extra = typeof m === 'object' ? m : {};
      m = { ...JSON.parse(fs.readFileSync(path.resolve(base, caminho), 'utf8').replace(/^\uFEFF/, '')), ...extra };
    }
  } catch { return []; }
  if (!m || !Array.isArray(m.opcoes)) return [];
  return m.opcoes.map((o: any) => (o && o.valor !== undefined ? String(o.valor) : '')).filter((v: string) => v !== '');
}

// ---------- pré-visualização ----------

export interface Previa {
  ok: boolean; erros: string[]; avisos: string[]; desenho: ModeloDesenho | null; svg: string | null;
  resumo: string; inicio: string | null; blocos: number;
}

// Gera o fluxo da especificação (o mesmo subbot gerar, sem gravar nada nem rodar o roteiro) e desenha.
export function previaDoSubbot(texto: string, base: string): Previa {
  const { spec, erro } = lerSpecDoTexto(texto);
  if (!spec) return { ok: false, erros: [erro as string], avisos: [], desenho: null, svg: null, resumo: '', inicio: null, blocos: 0 };
  let r;
  try { r = api.subbot(spec, { base }); } catch (e) { return { ok: false, erros: [(e as Error).message], avisos: [], desenho: null, svg: null, resumo: '', inicio: null, blocos: 0 }; }
  if (r.erros.length || !r.fluxo) return { ok: false, erros: r.erros, avisos: r.avisos, desenho: null, svg: null, resumo: '', inicio: null, blocos: 0 };
  const desenho = modeloDoDesenho(JSON.stringify(r.fluxo));
  return { ok: true, erros: [], avisos: r.avisos, desenho, svg: svgDoDesenho(desenho, { idSvg: 'previa' }), resumo: resumoDoDesenho(desenho), inicio: r.inicio, blocos: desenho.nos.length };
}

// ---------- o formulário ----------

const attr = (v: unknown) => esc(JSON.stringify(v));
const campo = (c: (string | number)[]) => `data-campo="${attr(c)}"`;
const json = (v: unknown) => (v === undefined ? '' : JSON.stringify(v, null, 2));

function opcoesDeDestino(titulos: string[], atual: unknown, vazio: string): string {
  const v = atual === undefined || atual === null ? '' : tira(atual);
  const l = [`<option value=""${v === '' ? ' selected' : ''}>${esc(vazio)}</option>`,
    `<option value="fallback"${v === 'fallback' ? ' selected' : ''}>tratamento de exceções (fallback)</option>`];
  titulos.forEach((t) => l.push(`<option value="${esc(t)}"${t === v ? ' selected' : ''}>${esc(t)}</option>`));
  if (v && v !== 'fallback' && !titulos.includes(v)) l.push(`<option value="${esc(v)}" selected>${esc(v)}${/\{\{/.test(v) ? '' : ' (não existe)'}</option>`);
  return l.join('');
}

function textarea(c: (string | number)[], valor: string, extra: { op?: string; linhas?: number; classe?: string; dica?: string } = {}): string {
  const linhas = extra.linhas ?? Math.min(12, Math.max(2, valor.split('\n').length));
  return `<textarea ${campo(c)}${extra.op ? ` data-op="${extra.op}"` : ''} rows="${linhas}" class="${extra.classe || ''}"${extra.dica ? ` placeholder="${esc(extra.dica)}"` : ''}>${esc(valor)}</textarea>`;
}

const botao = (rotulo: string, op: unknown, extra: { classe?: string; dica?: string } = {}) =>
  `<button type="button" class="${extra.classe || 'sec'}" data-edicao="${attr(op)}"${extra.dica ? ` title="${esc(extra.dica)}"` : ''}>${esc(rotulo)}</button>`;

// Uma saída condicional simples (uma condição só) vira campos; uma composta (lista de condições) ou
// fora do formato vira JSON.
function htmlDaSaida(i: number, j: number, s: any, titulos: string[]): string {
  const base: (string | number)[] = ['blocos', i, 'saidas', j];
  const q = s && s.quando;
  const simples = q && typeof q === 'object' && (!Array.isArray(q) || q.length === 1);
  const remover = botao('✕', { op: 'remover', caminho: base }, { dica: 'Remover esta saída' });
  if (!simples) {
    return `<div class="saida-form composta"><label>Saída ${j + 1} (condição composta, em JSON)</label>${textarea(base, json(s), { op: 'json', classe: 'codigo' })}${remover}</div>`;
  }
  const qc: (string | number)[] = Array.isArray(q) ? [...base, 'quando', 0] : [...base, 'quando'];
  const c = Array.isArray(q) ? q[0] : q;
  const entrada = c.origem === 'entrada';
  const comp = c.comparacao || 'equals';
  const valores = c.valores !== undefined ? [].concat(c.valores).map(String) : c.valor !== undefined ? [String(c.valor)] : [];
  const comps = COMPARACOES.map((x) => `<option value="${x}"${x === comp ? ' selected' : ''}>${x}</option>`).join('');
  return `<div class="saida-form">
<div class="linha-campos"><select data-origem="${attr(qc)}" title="O que comparar"><option value="variavel"${entrada ? '' : ' selected'}>variável</option><option value="entrada"${entrada ? ' selected' : ''}>resposta da pessoa</option></select>
${entrada ? '' : `<input type="text" ${campo([...qc, 'variavel'])} value="${esc(c.variavel ?? '')}" placeholder="nome da variável">`}
<select ${campo([...qc, 'comparacao'])} data-padrao="equals">${comps}</select></div>
<div class="linha-campos"><textarea ${campo([...qc, 'valores'])} data-op="linhas" rows="${Math.max(1, valores.length)}" placeholder="um valor por linha" title="Valores (um por linha; basta um casar)">${esc(valores.join('\n'))}</textarea>
<span class="seta-txt">→</span><select ${campo([...base, 'para'])} title="Para onde vai">${opcoesDeDestino(titulos, s.para, '(escolha o destino)')}</select>${remover}</div>
</div>`;
}

function htmlDoBloco(spec: Spec, i: number, titulos: string[], base: string, aberto: boolean, destinos: string[]): string {
  const b = spec.blocos![i] && typeof spec.blocos![i] === 'object' ? spec.blocos![i] : {};
  const t = tira(b.titulo);
  const inicio = tira(spec.inicio) || titulos[0];
  const selos = [t === inicio ? '<span class="selo-form inicio">início</span>' : '', b.entrada ? '<span class="selo-form">⌨ espera resposta</span>' : '',
    b.menu !== undefined ? '<span class="selo-form">menu</span>' : '', b.redirecionar ? '<span class="selo-form">↪ sai do subbot</span>' : ''].join('');
  const l: string[] = [];
  l.push(`<details class="bloco-form" data-indice="${i}" data-titulo="${esc(t)}"${aberto ? ' open' : ''}><summary><b>${esc(t || `(bloco ${i + 1} sem título)`)}</b> ${selos}</summary>`);
  l.push(`<div class="acoes-bloco">${botao('↑', { op: 'moverBloco', indice: i, delta: -1 }, { dica: 'Subir' })}${botao('↓', { op: 'moverBloco', indice: i, delta: 1 }, { dica: 'Descer' })}${botao('Remover bloco', { op: 'removerBloco', indice: i }, { classe: 'sec perigo' })}</div>`);
  l.push(`<label>Título</label><input type="text" data-renomear="${i}" value="${esc(b.titulo ?? '')}" title="Ao mudar o título, as ligações para este bloco mudam junto">`);
  // Mensagens
  l.push('<label>Mensagens</label>');
  const msgs = b.mensagens === undefined ? [] : [].concat(b.mensagens).map((m: unknown) => String(m));
  msgs.forEach((m: string, j: number) => l.push(`<div class="item-lista">${textarea(['blocos', i, 'mensagens', j], m, { dica: 'texto da mensagem; aceita {{variavel}} e {{resource.nome}}' })}${botao('✕', { op: 'remover', caminho: ['blocos', i, 'mensagens', j] }, { dica: 'Remover esta mensagem' })}</div>`));
  l.push(botao('+ mensagem', { op: 'adicionar', caminho: ['blocos', i, 'mensagens'], valor: '' }));
  l.push(`<label>Entrada <span class="nota">(variável que guarda a resposta; vazio: o bloco não espera resposta)</span></label><input type="text" ${campo(['blocos', i, 'entrada'])} value="${esc(b.entrada ?? '')}">`);
  // Menu e opções
  if (b.menu !== undefined) {
    const valores = valoresDoMenu(b.menu, base);
    const ops = b.opcoes && typeof b.opcoes === 'object' ? b.opcoes : {};
    const todas = [...valores, ...Object.keys(ops).filter((k) => !valores.includes(k))];
    l.push(`<label>Opções do menu <span class="nota">(${typeof b.menu === 'string' ? esc(b.menu) : 'menu no próprio bloco'})</span></label>`);
    if (!todas.length) l.push('<p class="nota">Não consegui ler as opções do menu; veja os erros na pré-visualização.</p>');
    todas.forEach((v) => l.push(`<div class="linha-campos"><code class="valor-opcao">${esc(v)}</code><span class="seta-txt">→</span><select data-opcao="${attr({ indice: i, valor: v })}">${opcoesDeDestino(titulos, ops[v], '(sem destino)')}</select>${valores.includes(v) ? '' : '<span class="nota erro">não está no menu</span>'}</div>`));
  }
  // Saídas
  l.push(`<label>Saídas condicionais <span class="nota">(na ordem; vale a primeira que casar)</span></label>`);
  (Array.isArray(b.saidas) ? b.saidas : []).forEach((s: any, j: number) => l.push(htmlDaSaida(i, j, s, titulos)));
  l.push(botao('+ saída', { op: 'adicionar', caminho: ['blocos', i, 'saidas'], valor: { quando: { variavel: b.entrada || '', valores: [''] }, para: '' } }));
  l.push(`<label>Próximo <span class="nota">(saída padrão${b.menu !== undefined ? '; no menu, a opção inválida' : ''})</span></label><select ${campo(['blocos', i, 'proximo'])}>${opcoesDeDestino(titulos, b.proximo, '(sem saída padrão)')}</select>`);
  // Redirecionar
  const r = b.redirecionar;
  const atual = r === true ? 'roteador' : typeof r === 'string' ? tira(r) : '';
  const rObj = r && typeof r === 'object';
  const opsR = [`<option value=""${!atual && !rObj ? ' selected' : ''}>não, segue no subbot</option>`, `<option value="roteador"${atual === 'roteador' ? ' selected' : ''}>volta ao roteador</option>`,
    ...destinos.map((d) => `<option value="${esc(d)}"${d === atual ? ' selected' : ''}>destino "${esc(d)}"</option>`),
    ...(atual && atual !== 'roteador' && !destinos.includes(atual) ? [`<option value="${esc(atual)}" selected>${esc(atual)} (não existe)</option>`] : []),
    ...(rObj ? ['<option value="__bloco" selected>destino escrito no bloco (em Avançado)</option>'] : [])].join('');
  l.push(`<label>Sai do subbot ao sair do bloco</label><select data-redirecionar="${i}">${opsR}</select>`);
  if (rObj) l.push(`<label>Destino escrito no bloco (JSON)</label>${textarea(['blocos', i, 'redirecionar'], json(r), { op: 'json', classe: 'codigo' })}`);
  // Avançado
  const temAvancado = AVANCADO_BLOCO.some((k) => b[k] !== undefined);
  l.push(`<details class="avancado"${temAvancado ? ' open' : ''}><summary>Avançado: menu, definir, registro, antes e depois (JSON)</summary>`);
  for (const k of AVANCADO_BLOCO) {
    const dica = k === 'menu' ? '"../menu.json" ou { "arquivo": "...", "formato": "lista" }' : k === 'definir' ? '{ "fila": "atendimento-geral" }' : k === 'registro' ? '{ "categoria": "loja", "acao": "inicio" }' : '[{ "http": { … } }, { "script": { … } }]';
    l.push(`<label>${k}</label>${textarea(['blocos', i, k], json(b[k]), { op: 'json', classe: 'codigo', dica })}`);
  }
  l.push('</details>');
  l.push('</details>');
  return l.join('\n');
}

// HTML do formulário inteiro. abertos: índices dos blocos abertos; base: pasta do subbot.json (para ler
// os menus citados por caminho).
export function htmlDoFormulario(spec: Spec, base: string, abertos: number[] = []): string {
  const blocos = Array.isArray(spec.blocos) ? spec.blocos : [];
  const titulos = blocos.map((b: any) => tira(b && b.titulo)).filter(Boolean);
  const destinos = spec.destinos && typeof spec.destinos === 'object' && !Array.isArray(spec.destinos) ? Object.keys(spec.destinos) : [];
  const inicio = tira(spec.inicio);
  const l: string[] = [];
  l.push('<section class="geral"><h3>Subbot</h3>');
  l.push(`<label>Nome <span class="nota">(muda todos os ids do fluxo gerado)</span></label><input type="text" ${campo(['nome'])} value="${esc(spec.nome ?? '')}">`);
  l.push(`<label>Descrição</label>${textarea(['descricao'], String(spec.descricao ?? ''))}`);
  l.push(`<label>Bloco inicial</label><select ${campo(['inicio'])}><option value=""${inicio ? '' : ' selected'}>o primeiro da lista${titulos[0] ? ` (${esc(titulos[0])})` : ''}</option>${titulos.map((t) => `<option value="${esc(t)}"${t === inicio ? ' selected' : ''}>${esc(t)}</option>`).join('')}${inicio && !titulos.includes(inicio) ? `<option value="${esc(inicio)}" selected>${esc(inicio)} (não existe)</option>` : ''}</select>`);
  l.push(`<label>Roteiro de conversa <span class="nota">(caminho relativo a este arquivo)</span></label><input type="text" ${campo(['roteiro'])} value="${esc(spec.roteiro ?? '')}">`);
  l.push(`<details class="avancado"${spec.roteador !== undefined || destinos.length ? ' open' : ''}><summary>Avançado: roteador e destinos (JSON)</summary>`);
  l.push(`<label>roteador</label>${textarea(['roteador'], json(spec.roteador), { op: 'json', classe: 'codigo', dica: '{ "endereco": "{{objRoteador@destination}}", "contexto": "{{objRoteador}}" }' })}`);
  l.push(`<label>destinos</label>${textarea(['destinos'], json(spec.destinos), { op: 'json', classe: 'codigo', dica: '{ "retencao": { "tipo": "servico", "servico": "retencao" } }' })}`);
  l.push('</details></section>');
  l.push(`<section class="blocos"><h3>Blocos (${blocos.length})</h3>`);
  blocos.forEach((_b: unknown, i: number) => l.push(htmlDoBloco(spec, i, titulos, base, abertos.includes(i), destinos)));
  l.push(botao('+ bloco', { op: 'novoBloco' }, { classe: '' }));
  l.push('</section>');
  return l.join('\n');
}
