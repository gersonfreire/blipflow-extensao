// Desenho do fluxo: os blocos nas posições do Builder ($position) e as saídas como setas, montado como
// SVG para o painel do desenho e para a pré-visualização do editor do subbot. Não depende do VS Code.
import { api, Cobertura } from './api';
import { modeloDoFluxo, NoBloco } from './fluxo';
import { esc } from './conversa';

export const LARGURA_BLOCO = 220;
const ALTURA_TITULO = 30;
const ALTURA_LINHA = 16;
const MAX_LINHAS = 3;
const MAX_TEXTO = 32;
const MAX_ROTULO = 32;
const MARGEM = 60;
const ESPACO_SEM_POSICAO = { x: 300, y: 160 };

// Com a cobertura dos roteiros: coberto, sem-teste (nenhum cenário passa) ou fora (não conta). null: sem medir.
export type EstadoCobertura = 'coberto' | 'sem-teste' | 'fora' | null;
export interface NoDesenho {
  id: string; titulo: string; x: number; y: number; w: number; h: number;
  inicial: boolean; esperaEntrada: boolean; linhas: string[]; detalhe: string[];
  erros: number; avisos: number; semPosicao: boolean; cobertura: EstadoCobertura;
}
// Para onde vai uma saída: um bloco do fluxo (para) ou um destino fora dele (externo), como o
// tratamento de exceções que o fluxo não tem, uma variável ({{destino}}) ou um id que não existe.
export interface ArestaDesenho {
  de: string; para: string | null; externo: string | null; quebrada: boolean;
  tipo: 'condicao' | 'padrao'; indice: number; rotulo: string; condicao: string; cobertura: EstadoCobertura;
}
export interface ExternoDesenho { chave: string; de: string; texto: string; quebrado: boolean; x: number; y: number; w: number; h: number }
export interface ModeloDesenho {
  nos: NoDesenho[]; arestas: ArestaDesenho[]; externos: ExternoDesenho[];
  minX: number; minY: number; largura: number; altura: number; semPosicao: number; inicio: string | null; comCobertura: boolean;
}
export interface ContagemAchados { erros: number; avisos: number }
export interface OpcoesDesenho {
  // Achados por id do bloco (do validar e do lint-fluxo), para marcar os blocos com problema.
  achados?: Record<string, ContagemAchados>;
  // A cobertura dos roteiros, para marcar os blocos e as saídas que nenhum cenário percorre.
  cobertura?: Cobertura | null;
}

const estado = (x: { fora: unknown } | undefined, coberto: boolean): EstadoCobertura => (!x ? null : x.fora ? 'fora' : coberto ? 'coberto' : 'sem-teste');
const corta = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const umaLinha = (s: string) => s.replace(/\s+/g, ' ').trim();
const px = (v: unknown): number | null => {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const n = parseFloat(v);
  return isFinite(n) ? n : null;
};

// Texto de uma mensagem do bloco: texto simples, a lista interativa (corpo) ou o tipo do conteúdo.
function textoDaMensagem(settings: any): string | null {
  if (!settings) return null;
  const c = settings.content;
  if (typeof c === 'string') return c;
  if (c && typeof c === 'object') {
    const corpo = c.interactive && c.interactive.body && c.interactive.body.text;
    if (typeof corpo === 'string') return `[lista] ${corpo}`;
    if (typeof c.text === 'string') return c.text;
  }
  return settings.type ? `[${settings.type}]` : null;
}

// O que o bloco mostra no desenho: a primeira mensagem, a entrada e o resumo das ações. "detalhe" vai
// para a dica (o título do SVG), com todas as mensagens e ações.
function linhasDoBloco(b: NoBloco, cru: any): { linhas: string[]; detalhe: string[] } {
  const mensagens: string[] = [];
  let variavel: string | null = null;
  for (const c of (cru && Array.isArray(cru.$contentActions) ? cru.$contentActions : [])) {
    if (c && c.action && c.action.type === 'SendMessage') {
      const t = textoDaMensagem(c.action.settings);
      if (t) mensagens.push(umaLinha(t));
    }
    if (c && c.input && c.input.bypass === false) variavel = c.input.variable || '(entrada)';
  }
  const linhas: string[] = [];
  const detalhe: string[] = [];
  if (mensagens.length) {
    linhas.push(`💬 ${corta(mensagens[0], MAX_TEXTO)}${mensagens.length > 1 ? ` (+${mensagens.length - 1})` : ''}`);
    mensagens.forEach((m) => detalhe.push(`💬 ${corta(m, 120)}`));
  }
  if (variavel) { linhas.push(`⌨ ${corta(variavel, MAX_TEXTO)}`); detalhe.push(`⌨ espera resposta em ${variavel}`); }
  if (b.acoes.length) {
    const scripts = b.acoes.filter((a) => a.script).length;
    const http = b.acoes.filter((a) => a.tipo === 'ProcessHttp').length;
    const redirect = b.acoes.some((a) => a.tipo === 'Redirect');
    const partes = [`${b.acoes.length} ação(ões)`];
    if (scripts) partes.push(`${scripts} script(s)`);
    if (http) partes.push(`${http} HTTP`);
    if (redirect) partes.push('↪ redireciona');
    linhas.push(`⚙ ${partes.join(' · ')}`);
    b.acoes.forEach((a) => detalhe.push(`⚙ ${a.momento === 'entrada' ? 'ao entrar' : 'ao sair'}: ${a.titulo} (${a.tipo})`));
  }
  return { linhas: linhas.slice(0, MAX_LINHAS), detalhe };
}

// Monta o desenho a partir do texto do fluxo (com BOM, CRLF ou o envelope do "Baixar fluxo").
export function modeloDoDesenho(texto: string, opcoes: OpcoesDesenho = {}): ModeloDesenho {
  const modelo = modeloDoFluxo(texto);
  const { fluxo } = api.lerFluxo({ texto });
  const porId = new Map<string, NoBloco>();
  for (const b of modelo.blocos) {
    porId.set(b.id, b);
    const cru = fluxo[b.id];
    if (cru && typeof cru.id === 'string' && cru.id !== b.id && !porId.has(cru.id)) porId.set(cru.id, b);
  }
  const cobertos = new Map((opcoes.cobertura ? opcoes.cobertura.blocos : []).map((b) => [b.id, b]));
  const nos: NoDesenho[] = [];
  for (const b of modelo.blocos) {
    const cru = fluxo[b.id] || {};
    const p = cru.$position || {};
    const x = px(p.left); const y = px(p.top);
    const { linhas, detalhe } = linhasDoBloco(b, cru);
    const a = (opcoes.achados && opcoes.achados[b.id]) || { erros: 0, avisos: 0 };
    const cob = cobertos.get(b.id);
    if (cob) {
      const faltam = cob.saidas.filter((s) => !s.fora && !s.coberta).length;
      if (cob.fora) detalhe.push('cobertura: fora da conta, o simulador não tem como chegar aqui');
      else if (!cob.coberto) detalhe.push('cobertura: sem teste, nenhum cenário passa por este bloco');
      else detalhe.push(`cobertura: ${cob.cenarios.length} cenário(s) passam aqui${faltam ? `, ${faltam} saída(s) sem teste` : ''}`);
    }
    nos.push({
      id: b.id, titulo: b.titulo, x: x ?? 0, y: y ?? 0, w: LARGURA_BLOCO, h: ALTURA_TITULO + 8 + Math.max(1, linhas.length) * ALTURA_LINHA,
      inicial: b.inicial, esperaEntrada: b.esperaEntrada, linhas, detalhe, erros: a.erros, avisos: a.avisos, semPosicao: x === null || y === null, cobertura: estado(cob, !!cob?.coberto),
    });
  }
  // Blocos sem posição (fluxo montado à mão) vão numa fila abaixo dos outros.
  const posicionados = nos.filter((n) => !n.semPosicao);
  const baseY = posicionados.length ? Math.max(...posicionados.map((n) => n.y + n.h)) + ESPACO_SEM_POSICAO.y / 2 : 0;
  const baseX = posicionados.length ? Math.min(...posicionados.map((n) => n.x)) : 0;
  nos.filter((n) => n.semPosicao).forEach((n, i) => { n.x = baseX + (i % 6) * ESPACO_SEM_POSICAO.x; n.y = baseY + Math.floor(i / 6) * ESPACO_SEM_POSICAO.y; });

  const arestas: ArestaDesenho[] = [];
  const externos: ExternoDesenho[] = [];
  for (const b of modelo.blocos) {
    const no = nos.find((n) => n.id === b.id) as NoDesenho;
    for (const s of b.saidas) {
      const alvo = s.destinoId ? porId.get(s.destinoId) : undefined;
      const rotulo = s.tipo === 'padrao' ? '' : corta(s.texto, MAX_ROTULO);
      const condicao = s.tipo === 'padrao' ? '' : s.texto;
      const sc = cobertos.get(b.id)?.saidas.find((x) => x.indice === s.indice);
      const cobertura = estado(sc, !!sc?.coberta);
      if (alvo) { arestas.push({ de: b.id, para: alvo.id, externo: null, quebrada: false, tipo: s.tipo, indice: s.indice, rotulo, condicao, cobertura }); continue; }
      const id = s.destinoId || '';
      const conhecido = id === 'fallback' || id === 'onboarding' || /\{\{/.test(id);
      const texto = id === 'fallback' ? 'tratamento de exceções' : id === 'onboarding' ? 'início do bot' : /\{\{/.test(id) ? id : `? ${id || '(sem destino)'}`;
      const chave = `${b.id}|${texto}`;
      if (!externos.some((e) => e.chave === chave)) {
        const ordem = externos.filter((e) => e.de === b.id).length;
        externos.push({ chave, de: b.id, texto: corta(texto, MAX_ROTULO), quebrado: !conhecido, x: no.x + no.w + 40, y: no.y + no.h + 12 + ordem * 28, w: 150, h: 22 });
      }
      arestas.push({ de: b.id, para: null, externo: chave, quebrada: !conhecido, tipo: s.tipo, indice: s.indice, rotulo, condicao, cobertura });
    }
  }
  const caixas = [...nos, ...externos];
  const minX = caixas.length ? Math.min(...caixas.map((c) => c.x)) - MARGEM : 0;
  const minY = caixas.length ? Math.min(...caixas.map((c) => c.y)) - MARGEM : 0;
  const maxX = caixas.length ? Math.max(...caixas.map((c) => c.x + c.w)) + MARGEM : 400;
  const maxY = caixas.length ? Math.max(...caixas.map((c) => c.y + c.h)) + MARGEM : 300;
  const inicio = nos.find((n) => n.inicial);
  return { nos, arestas, externos, minX, minY, largura: maxX - minX, altura: maxY - minY, semPosicao: nos.filter((n) => n.semPosicao).length, inicio: inicio ? inicio.id : null, comCobertura: !!opcoes.cobertura };
}

// Contagem dos achados de diagnosticos() por bloco.
export function achadosPorBloco(achados: { blocoId: string | null; nivel: 'erro' | 'aviso' }[]): Record<string, ContagemAchados> {
  const r: Record<string, ContagemAchados> = {};
  for (const a of achados) {
    if (!a.blocoId) continue;
    const c = r[a.blocoId] || (r[a.blocoId] = { erros: 0, avisos: 0 });
    if (a.nivel === 'erro') c.erros++; else c.avisos++;
  }
  return r;
}

// Curva da saída: sai pela direita do bloco (cada saída um pouco mais abaixo) e chega pela esquerda do
// destino. Para um destino atrás, a curva dá a volta por baixo dos dois blocos.
function curva(x1: number, y1: number, x2: number, y2: number, porBaixo: number | null): string {
  if (porBaixo !== null) {
    const d = 40;
    return `M${x1},${y1} C${x1 + d},${y1} ${x1 + d},${porBaixo} ${(x1 + x2) / 2},${porBaixo} S${x2 - d},${y2} ${x2},${y2}`;
  }
  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

const num = (n: number) => Math.round(n * 10) / 10;

const classeDaCobertura = (e: EstadoCobertura) => (e === 'sem-teste' ? 'sem-teste' : e === 'fora' ? 'fora-da-conta' : '');
const DICA_DA_SAIDA = { coberto: '', 'sem-teste': '\nsem teste: nenhum cenário segue por aqui', fora: '\nfora da conta da cobertura: o simulador não chega a esta saída' };

// O SVG do desenho. Cada bloco tem data-id e data-titulo (o painel usa para ir ao bloco); cada seta,
// data-de e data-para (para destacar as ligações do bloco sob o mouse).
export function svgDoDesenho(m: ModeloDesenho, opcoes: { idSvg?: string } = {}): string {
  const l: string[] = [];
  l.push(`<svg xmlns="http://www.w3.org/2000/svg" class="desenho" id="${esc(opcoes.idSvg || 'desenho')}" viewBox="${num(m.minX)} ${num(m.minY)} ${num(m.largura)} ${num(m.altura)}" data-largura="${num(m.largura)}" data-altura="${num(m.altura)}" data-min-x="${num(m.minX)}" data-min-y="${num(m.minY)}">`);
  l.push('<defs><marker id="seta" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="ponta"/></marker>'
    + '<marker id="seta-quebrada" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="ponta quebrada"/></marker>'
    + (m.comCobertura ? '<marker id="seta-sem-teste" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="ponta sem-teste"/></marker>' : '')
    + '</defs>');
  l.push('<g class="camada">');
  const porId = new Map(m.nos.map((n) => [n.id, n]));
  const externos = new Map(m.externos.map((e) => [e.chave, e]));
  const saidasDe = new Map<string, number>();
  m.arestas.forEach((a) => saidasDe.set(a.de, (saidasDe.get(a.de) || 0) + 1));
  const ordem = new Map<string, number>();
  l.push('<g class="setas">');
  for (const a of m.arestas) {
    const de = porId.get(a.de);
    if (!de) continue;
    const i = ordem.get(a.de) || 0; ordem.set(a.de, i + 1);
    const total = saidasDe.get(a.de) || 1;
    const x1 = de.x + de.w;
    const y1 = de.y + ALTURA_TITULO / 2 + (de.h - ALTURA_TITULO / 2) * ((i + 1) / (total + 1));
    let x2: number; let y2: number; let porBaixo: number | null = null;
    if (a.para) {
      const p = porId.get(a.para) as NoDesenho;
      x2 = p.x; y2 = p.y + ALTURA_TITULO / 2;
      if (x2 < x1 + 20) porBaixo = Math.max(de.y + de.h, p.y + p.h) + 24 + i * 6;
      if (p.id === de.id) { x2 = de.x; y2 = de.y + ALTURA_TITULO / 2; porBaixo = de.y + de.h + 24 + i * 6; }
    } else {
      const e = externos.get(a.externo as string) as ExternoDesenho;
      x2 = e.x; y2 = e.y + e.h / 2;
    }
    const classe = ['seta', a.tipo === 'padrao' ? 'padrao' : 'condicao', a.quebrada ? 'quebrada' : '', classeDaCobertura(a.cobertura)].filter(Boolean).join(' ');
    const dica = (a.tipo === 'padrao' ? 'saída padrão' : `condição: ${a.condicao}`) + DICA_DA_SAIDA[a.cobertura || 'coberto'];
    l.push(`<g class="${classe}" data-de="${esc(a.de)}" data-para="${esc(a.para || '')}"><title>${esc(dica)}</title>`
      + `<path d="${curva(num(x1), num(y1), num(x2), num(y2), porBaixo === null ? null : num(porBaixo))}" marker-end="url(#${a.quebrada ? 'seta-quebrada' : a.cobertura === 'sem-teste' ? 'seta-sem-teste' : 'seta'})"/>`
      + (a.rotulo ? `<text x="${num(x1 + 6)}" y="${num(y1 - 3)}" class="rotulo">${esc(a.rotulo)}</text>` : '')
      + '</g>');
  }
  l.push('</g>');
  for (const e of m.externos) {
    l.push(`<g class="externo${e.quebrado ? ' quebrado' : ''}" data-de="${esc(e.de)}"><rect x="${num(e.x)}" y="${num(e.y)}" width="${e.w}" height="${e.h}" rx="11"/>`
      + `<text x="${num(e.x + e.w / 2)}" y="${num(e.y + 15)}" text-anchor="middle">${esc(e.texto)}</text></g>`);
  }
  for (const n of m.nos) {
    const classes = ['bloco', n.inicial ? 'inicial' : '', n.erros ? 'com-erro' : n.avisos ? 'com-aviso' : '', n.semPosicao ? 'sem-posicao' : '', classeDaCobertura(n.cobertura)].filter(Boolean).join(' ');
    const dica = [n.titulo, ...(n.inicial ? ['(bloco inicial)'] : []), ...n.detalhe,
      ...(n.erros || n.avisos ? [`${n.erros} erro(s) e ${n.avisos} aviso(s) no painel Problemas`] : []),
      ...(n.semPosicao ? ['sem $position no fluxo: posição escolhida pelo desenho'] : [])].join('\n');
    l.push(`<g class="${classes}" data-id="${esc(n.id)}" data-titulo="${esc(n.titulo)}" tabindex="0"><title>${esc(dica)}</title>`);
    if (n.cobertura === 'sem-teste') {
      l.push(`<rect class="anel" x="${num(n.x - 5)}" y="${num(n.y - 5)}" width="${n.w + 10}" height="${n.h + 10}" rx="9"/>`
        + `<text class="selo sem-teste" x="${num(n.x + n.w)}" y="${num(n.y - 10)}" text-anchor="end">sem teste</text>`);
    }
    l.push(`<rect class="caixa" x="${num(n.x)}" y="${num(n.y)}" width="${n.w}" height="${n.h}" rx="6"/>`);
    l.push(`<rect class="faixa" x="${num(n.x)}" y="${num(n.y)}" width="${n.w}" height="${ALTURA_TITULO}" rx="6"/>`);
    const marcas = `${n.inicial ? '▶ ' : ''}`;
    l.push(`<text class="titulo" x="${num(n.x + 10)}" y="${num(n.y + 20)}">${esc(marcas + corta(n.titulo, n.erros || n.avisos ? 22 : 27))}</text>`);
    if (n.erros || n.avisos) {
      l.push(`<text class="selo ${n.erros ? 'erro' : 'aviso'}" x="${num(n.x + n.w - 10)}" y="${num(n.y + 20)}" text-anchor="end">${n.erros ? `✗${n.erros}` : `!${n.avisos}`}</text>`);
    }
    n.linhas.forEach((t, j) => l.push(`<text class="linha" x="${num(n.x + 10)}" y="${num(n.y + ALTURA_TITULO + 16 + j * ALTURA_LINHA)}">${esc(t)}</text>`));
    if (!n.linhas.length) l.push(`<text class="linha vazio" x="${num(n.x + 10)}" y="${num(n.y + ALTURA_TITULO + 16)}">(sem mensagens nem ações)</text>`);
    l.push('</g>');
  }
  l.push('</g></svg>');
  return l.join('\n');
}

// Resumo em uma linha, para a barra do painel.
export function resumoDoDesenho(m: ModeloDesenho): string {
  const quebradas = m.arestas.filter((a) => a.quebrada).length;
  const partes = [`${m.nos.length} bloco(s)`, `${m.arestas.length} saída(s)`];
  if (quebradas) partes.push(`${quebradas} para destino que não existe`);
  if (m.semPosicao) partes.push(`${m.semPosicao} sem posição no fluxo`);
  return partes.join(' · ');
}
