// Conversa passo a passo com o simulador do blipflow (passosDaConversa), sem depender do VS Code.
// A sessão guarda as respostas digitadas e mostra os blocos um a um. Como o simulador recebe todas as
// respostas de uma vez, uma resposta nova refaz a simulação desde o começo e avança até o mesmo passo
// em que a pessoa estava (o fluxo é relido a cada vez, então edições ainda não salvas entram).
import * as fs from 'fs';
import * as path from 'path';
import { api, EntradaFluxo, EventoPasso, FimConversa, ItemHttp, RequisicaoHttp, Redirecionamento, DestinoDoFluxo, PassoConversa, OpcoesConversa, RecursosAusentes, FonteDeRecursos } from './api';

export interface PassoMostrado extends PassoConversa { aConfirmar: string[] }

export interface EstadoConversa {
  passos: PassoMostrado[];
  fim: FimConversa | null;
  aConfirmarNoFim: string[];
  variaveis: Record<string, string>;
  avisos: string[];
  respostas: string[];
  // As mesmas, com a que for senha ou token trocada por "(oculto)": é o que o painel mostra.
  respostasMostradas: string[];
  respostasUsadas: number;
  aguardando: boolean;
  terminou: boolean;
  erro: string | null;
  // Por que faltaram Recursos, quando a conversa parou ou deixou um texto vazio por causa deles.
  recursosAusentes: RecursosAusentes | null;
  // Para onde a conversa foi, quando terminou num redirecionamento.
  redirecionamento: Redirecionamento | null;
}

// Comparações de texto: o simulador diferencia maiúsculas e minúsculas; o Blip, a confirmar.
const TEXTUAIS = new Set(['equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'endsWith']);
const CAMPOS_ACOES = ['$enteringCustomActions', '$leavingCustomActions'];

export const A_CONFIRMAR = {
  globais: 'Ações globais: o simulador roda as de entrada antes das do bloco e as de saída depois, em todo bloco; a ordem e a frequência no Blip são a confirmar.',
  maiusculas: 'Comparação de texto: o simulador diferencia maiúsculas e minúsculas; no Blip, a confirmar.',
  aproximado: 'approximateTo: a tolerância é a do simulador (até 1/4 das letras diferentes); a do Blip, a confirmar.',
  validacao: (regra: string) => `Validação da entrada "${regra}": simulada pelo nome da regra; a confirmar no Blip.`,
  retornoObjeto: (titulo: string) => `O script "${titulo}" devolveu um objeto ou lista: o simulador grava o JSON na variável; como o Blip converte, a confirmar.`,
  erroScript: 'Script com erro: o simulador para a conversa aqui; o que o Blip faz quando um script falha é a confirmar.',
  fallback: 'Sem saída para outro bloco: no Blip, a conversa iria para o tratamento de exceções; para qual bloco, a confirmar.',
  redirect: 'Redirecionamento: o simulador não segue para outros bots.',
};

const condicoesDoBloco = (b: any): any[] => [
  ...(b.$conditionOutputs || []).flatMap((o: any) => (o && Array.isArray(o.conditions) ? o.conditions : [])),
  ...CAMPOS_ACOES.flatMap((c) => (b[c] || []).flatMap((a: any) => (a && Array.isArray(a.conditions) ? a.conditions : []))),
];

const pareceObjeto = (v: unknown) => {
  if (typeof v !== 'string') return false;
  const t = v.trim();
  if (!/^[[{]/.test(t)) return false;
  try { const x = JSON.parse(t); return !!x && typeof x === 'object'; } catch { return false; }
};

// O que o simulador decidiu neste passo e que não foi conferido no Blip real (docs/referencia/comandos.md#conversa).
export function aConfirmarNoPasso(passo: PassoConversa, bloco: any, opcoes: { comGlobais: boolean; primeiro: boolean; variaveis: Record<string, string> }): string[] {
  const l: string[] = [];
  if (opcoes.primeiro && opcoes.comGlobais) l.push(A_CONFIRMAR.globais);
  if (!bloco || typeof bloco !== 'object') return l;
  const conds = condicoesDoBloco(bloco);
  if (conds.some((c) => TEXTUAIS.has(c && c.comparison))) l.push(A_CONFIRMAR.maiusculas);
  if (conds.some((c) => c && c.comparison === 'approximateTo')) l.push(A_CONFIRMAR.aproximado);
  for (const c of bloco.$contentActions || []) {
    const regra = c && c.input && c.input.bypass === false && c.input.validation && c.input.validation.rule;
    if (regra && regra !== 'text' && passo.eventos.some((e) => e.tipo === 'entrada')) l.push(A_CONFIRMAR.validacao(String(regra)));
  }
  const scripts = CAMPOS_ACOES.flatMap((c) => bloco[c] || []).filter((a: any) => a && (a.type === 'ExecuteScript' || a.type === 'ExecuteScriptV2'));
  for (const e of passo.eventos) {
    if (e.tipo !== 'acao' || e.erro || e.pulada || (e.acao !== 'ExecuteScript' && e.acao !== 'ExecuteScriptV2')) continue;
    const a = scripts.find((x: any) => (x.$title || x.type) === e.titulo);
    const saida = a && a.settings && a.settings.outputVariable;
    if (saida && pareceObjeto(opcoes.variaveis[saida])) l.push(A_CONFIRMAR.retornoObjeto(e.titulo));
  }
  return [...new Set(l)];
}

export function aConfirmarNoFim(fim: FimConversa | null): string[] {
  if (!fim) return [];
  if (fim.motivo === 'erro-script') return [A_CONFIRMAR.erroScript];
  if (fim.motivo === 'fallback') return [A_CONFIRMAR.fallback];
  if (fim.motivo === 'redirect') return [A_CONFIRMAR.redirect];
  return [];
}

export class SessaoConversa {
  respostas: string[];
  passos: PassoMostrado[] = [];
  fim: FimConversa | null = null;
  variaveis: Record<string, string> = {};
  avisos: string[] = [];
  respostasUsadas = 0;
  erro: string | null = null;
  recursosAusentes: RecursosAusentes | null = null;
  redirecionamento: Redirecionamento | null = null;
  private gerador: AsyncGenerator<EventoPasso> | null = null;
  private fluxo: Record<string, any> = {};
  private comGlobais = false;
  private fila: Promise<unknown> = Promise.resolve();
  // Cada resposta refaz a simulação: o relógio e os sorteios ({{calendar.*}}, {{random.*}}) têm de ser os mesmos.
  private momento = new Date();
  private sorteados: number[] = [];

  // lerFluxo: o fluxo atual (o texto do editor, salvo ou não). opcoes: recursos, http, variaveis, inicio, maxPassos.
  constructor(private readonly lerFluxo: () => EntradaFluxo, public opcoes: Omit<OpcoesConversa, 'respostas'> = {}, respostas: string[] = []) {
    this.respostas = [...respostas];
  }

  // As opções desta simulação, para outra igual: o mesmo relógio e os mesmos sorteios.
  opcoesDeAgora(): OpcoesConversa {
    let i = 0;
    const sorteio = () => { if (i === this.sorteados.length) this.sorteados.push(Math.random()); return this.sorteados[i++]; };
    return { ...this.opcoes, agora: () => this.momento, sorteio, respostas: this.respostas };
  }

  // As operações entram numa fila: dois cliques seguidos não misturam duas simulações.
  private emFila<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.fila.then(fn, fn);
    this.fila = p.catch(() => undefined);
    return p;
  }

  private async fecharGerador(): Promise<void> {
    const g = this.gerador;
    this.gerador = null;
    if (g) { try { await g.return(undefined); } catch { /* a simulação interrompida rejeita; nada a fazer */ } }
  }

  private async comecar(): Promise<void> {
    await this.fecharGerador();
    this.passos = []; this.fim = null; this.variaveis = {}; this.avisos = []; this.respostasUsadas = 0; this.erro = null; this.recursosAusentes = null; this.redirecionamento = null;
    let entrada: EntradaFluxo;
    try {
      entrada = this.lerFluxo();
      const lido = api.lerFluxo(entrada);
      this.fluxo = lido.fluxo;
      const escolhidas = this.opcoes.acoesGlobais;
      const g = (escolhidas === undefined ? lido.globais : typeof escolhidas === 'string' ? JSON.parse(fs.readFileSync(escolhidas, 'utf8').replace(/^\uFEFF/, '')) : escolhidas) as any;
      this.comGlobais = !!g && ((g.$enteringCustomActions || []).length + (g.$leavingCustomActions || []).length) > 0;
    } catch (e) { this.erro = `o fluxo não pôde ser lido: ${(e as Error).message}`; return; }
    this.gerador = api.passosDaConversa(entrada, this.opcoesDeAgora());
  }

  // Um bloco a mais. Devolve false quando a conversa já terminou.
  private async umPasso(): Promise<boolean> {
    if (!this.gerador) return false;
    let r: IteratorResult<EventoPasso>;
    try { r = await this.gerador.next(); } catch (e) { this.erro = (e as Error).message; this.gerador = null; return false; }
    if (r.done) { this.gerador = null; return false; }
    const ev = r.value;
    if (ev.tipo === 'passo') {
      const bloco = this.fluxo[ev.passo.id];
      const aConfirmar = aConfirmarNoPasso(ev.passo, bloco, { comGlobais: this.comGlobais, primeiro: this.passos.length === 0, variaveis: ev.variaveis });
      this.passos.push({ ...ev.passo, aConfirmar });
      this.variaveis = ev.variaveis; this.avisos = ev.avisos; this.respostasUsadas = ev.respostasUsadas;
    } else {
      const res = ev.resultado;
      this.fim = ev.fim; this.variaveis = res.variaveis; this.avisos = res.avisos; this.respostasUsadas = res.respostasUsadas;
      this.recursosAusentes = res.recursosAusentes ?? null; this.redirecionamento = res.redirecionamento ?? null;
      // O último passo pode ter ganho eventos depois de entregue (o bloco que espera resposta).
      res.passos.forEach((p, i) => { if (this.passos[i]) this.passos[i] = { ...p, aConfirmar: this.passos[i].aConfirmar }; });
      await this.fecharGerador();
    }
    return true;
  }

  private async ateParar(limite = 10000): Promise<void> {
    for (let i = 0; i < limite && !this.fim && !this.erro && (await this.umPasso()); i++) { /* anda */ }
  }

  // Recomeça do zero com as respostas atuais e anda até mostrar "mostrar" passos (ou até o fim).
  reiniciar(mostrar = 0): Promise<EstadoConversa> {
    return this.emFila(async () => {
      this.momento = new Date(); this.sorteados = [];
      await this.comecar();
      while (this.passos.length < mostrar && !this.fim && !this.erro && (await this.umPasso())) { /* avança */ }
      return this.estado();
    });
  }

  proximoPasso(): Promise<EstadoConversa> {
    return this.emFila(async () => {
      if (!this.gerador && !this.fim && !this.erro) await this.comecar();
      await this.umPasso();
      return this.estado();
    });
  }

  ateAPergunta(): Promise<EstadoConversa> {
    return this.emFila(async () => {
      if (!this.gerador && !this.fim && !this.erro) await this.comecar();
      await this.ateParar();
      return this.estado();
    });
  }

  // Resposta nova: refaz a simulação e avança até o bloco em que a conversa esperava; sem passoAPasso,
  // segue até a próxima pergunta.
  responder(texto: string, { passoAPasso = false } = {}): Promise<EstadoConversa> {
    return this.emFila(async () => {
      const mostrados = this.passos.length;
      this.respostas.push(String(texto));
      await this.comecar();
      while (this.passos.length < mostrados && !this.fim && !this.erro && (await this.umPasso())) { /* avança */ }
      if (!passoAPasso) await this.ateParar();
      else if (!this.fim && this.passos.length === mostrados) await this.umPasso();
      return this.estado();
    });
  }

  // Tira a última resposta e mostra a conversa até a pergunta que ela respondia.
  desfazer(): Promise<EstadoConversa> {
    return this.emFila(async () => {
      this.respostas.pop();
      await this.comecar();
      await this.ateParar();
      return this.estado();
    });
  }

  estado(): EstadoConversa {
    // As usadas vêm dos eventos, que o blipflow já entrega sem segredo.
    const usadas = this.passos.flatMap((p) => p.eventos).flatMap((e) => (e.tipo === 'entrada' ? [e.resposta] : []));
    return {
      respostasMostradas: this.respostas.map((r, i) => usadas[i] ?? r),
      passos: this.passos, fim: this.fim, aConfirmarNoFim: aConfirmarNoFim(this.fim),
      variaveis: this.variaveis, avisos: this.avisos, respostas: [...this.respostas], respostasUsadas: this.respostasUsadas,
      aguardando: !!this.fim && this.fim.motivo === 'aguardando', terminou: !!this.fim || !!this.erro, erro: this.erro, recursosAusentes: this.recursosAusentes, redirecionamento: this.redirecionamento,
    };
  }

  fechar(): Promise<void> { return this.emFila(() => this.fecharGerador()); }
}

// Os Recursos da conversa com mais uma pasta. Se a de antes não tinha nenhum dos que o fluxo usa, a nova fica
// no lugar dela; se tinha, as duas valem, e naFrente diz qual decide um nome que está nas duas.
export function somarRecursos(atual: FonteDeRecursos | undefined, pasta: string, ausentes: RecursosAusentes | null, { naFrente = false } = {}): FonteDeRecursos {
  if (atual === undefined || (ausentes && !ausentes.tinha.doFluxo)) return pasta;
  const antes = (Array.isArray(atual) ? atual : [atual]).filter((x) => x !== pasta);
  return naFrente ? [pasta, ...antes] : [...antes, pasta];
}

// ---------- HTML do painel (o webview só troca o conteúdo) ----------

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const multilinha = (s: string) => esc(s).replace(/\n/g, '<br>');
const curto = (s: string, max = 160) => (s.length > max ? s.slice(0, max) + '…' : s);

const FINS: Record<string, string> = {
  'erro-script': 'Parou: um script falhou.',
  'bloco-inexistente': 'Parou: a saída leva a um bloco que não existe.',
  fallback: 'Parou: nenhuma saída levou a outro bloco.',
  laco: 'Parou: o fluxo parece andar em círculo.',
  'max-passos': 'Parou: limite de blocos atingido.',
  redirect: 'A conversa foi passada para outro bot.',
};

// O que dá para responder agora: os botões da última fala do bot ou, num menu escrito como texto, as linhas numeradas.
// Lista vazia: a resposta é livre.
export interface RespostaSugerida { texto: string; rotulo: string }
const SEM_DETALHE = / \(.*\)$/;
const LINHA_NUMERADA = /^[\s*_~]*(\d{1,2})(?:\uFE0F?\u20E3[\s*_~]*|[\s*_~]*[-–—.):][\s*_~]*)(\S.*?)[\s*_~]*$/u;
export function respostasSugeridas(s: EstadoConversa): RespostaSugerida[] {
  const eventos = s.passos.flatMap((p) => p.eventos);
  const ultima = eventos.map((e) => e.tipo).lastIndexOf('entrada');
  const falas = eventos.slice(ultima + 1).flatMap((e) => (e.tipo === 'mensagem' ? [e] : []));
  if (ultima < 0 && !falas.length) return [{ texto: 'oi', rotulo: 'oi' }];
  for (const f of falas.reverse()) {
    if (f.opcoes?.length) return f.opcoes.map((o) => ({ texto: o.replace(SEM_DETALHE, ''), rotulo: o }));
    const linhas = f.texto.split('\n').flatMap((l) => { const m = LINHA_NUMERADA.exec(l); return m ? [{ texto: m[1], rotulo: `${m[1]} - ${m[2]}` }] : []; });
    // Uma lista que repete números, ou uma linha só, não é um menu.
    if (linhas.length > 1 && new Set(linhas.map((x) => x.texto)).size === linhas.length) return linhas;
  }
  return [];
}

function htmlDaVez(s: EstadoConversa): string {
  const l = respostasSugeridas(s);
  const inicio = !s.passos.some((p) => p.eventos.some((e) => e.tipo === 'entrada' || e.tipo === 'mensagem'));
  const frase = inicio ? 'Mande a primeira mensagem, como o cliente faria.' : l.length ? 'Escolha uma opção ou escreva a resposta no campo abaixo.' : 'O bot espera uma resposta livre: escreva no campo abaixo o que o cliente responderia.';
  return `<div class="sua-vez"><b>Sua vez.</b> ${frase}${l.length ? `<div class="opcoes">${l.map((r) => `<button class="opcao" data-resposta="${esc(r.texto)}">${esc(r.rotulo)}</button>`).join('')}</div>` : ''}</div>`;
}

// Os botões de uma requisição HTTP e o formulário da resposta. onde: "passo.evento", para o painel achar a requisição.
export type RespostaAtual = (r: RequisicaoHttp) => ItemHttp | null;
function htmlDaRequisicao(e: Extract<PassoConversa['eventos'][number], { tipo: 'acao' }>, onde: string, atual?: RespostaAtual): string {
  if (!e.requisicao || e.pulada || e.erro) return '';
  if (e.falhaSimulada) return `<div class="botoes"><button class="sec" data-falhar="nao" data-onde="${onde}">Voltar à resposta</button></div>`;
  const tem = e.respostaHttp !== null && e.respostaHttp !== undefined; const item = atual ? atual(e.requisicao) : null;
  const corpo = item && item.corpo !== undefined ? (typeof item.corpo === 'string' ? item.corpo : JSON.stringify(item.corpo, null, 2)) : '';
  return `<div class="botoes"><button${tem ? ' class="sec"' : ''} data-abrir-resposta="${onde}">${tem ? 'Trocar a resposta' : 'Responder agora'}</button><button class="sec" data-falhar="sim" data-onde="${onde}" title="A conversa segue como se a API tivesse falhado: status 500 e corpo vazio">Simular falha</button></div>`
    + `<form class="resposta-http" data-resposta-http="${onde}" hidden><label>Status <input type="number" name="status" min="100" max="599" value="${esc(item?.status ?? 200)}"></label><label>Corpo (JSON ou texto), com valores fictícios<textarea name="corpo" rows="6" spellcheck="false">${esc(corpo)}</textarea></label><div class="botoes"><button type="submit">Usar esta resposta</button></div></form>`;
}

function htmlEvento(e: PassoConversa['eventos'][number], onde = '', atual?: RespostaAtual): string {
  if (e.tipo === 'mensagem') {
    const validacao = e.formato === 'validacao';
    const opcoes = (e.opcoes || []).map((o) => `<button class="opcao" data-resposta="${esc(o.replace(/ \(.*\)$/, ''))}">${esc(o)}</button>`).join('');
    return `<div class="msg bot${validacao ? ' validacao' : ''}"><div class="balao">${multilinha(e.texto) || '<i>(vazia)</i>'}${opcoes ? `<div class="opcoes">${opcoes}</div>` : ''}</div></div>`;
  }
  if (e.tipo === 'entrada') return `<div class="msg voce"><div class="balao">${multilinha(e.resposta)}</div>${e.variavel ? `<div class="nota">→ ${esc(e.variavel)}</div>` : ''}</div>`;
  if (e.tipo === 'acao') {
    const sinal = e.erro ? '✗' : e.pulada ? '·' : '⚙';
    return `<div class="acao${e.erro ? ' erro' : ''}${e.pulada ? ' pulada' : ''}">${sinal} <b>${esc(e.titulo)}</b> <span class="tipo">${esc(e.acao)}</span>${e.pulada ? ' pulada' : ''}: ${e.erro ? `<span class="erro">${esc(e.erro)}</span>; ` : ''}${esc(curto(e.detalhe || ''))}${htmlDaRequisicao(e, onde, atual)}</div>`;
  }
  return `<div class="saida">→ ${esc(e.titulo || e.para || '(sem destino)')} <span class="como">(${esc(e.como)})</span></div>`;
}

// Por que faltaram Recursos, com um botão para cada saída: a pasta por perto que tem os que faltam, baixar do
// bot do fluxo ou do roteador dele, ou escolher outra pasta. Só nomes, nunca valores.
export function htmlDosAusentes(x: RecursosAusentes, raiz?: string, podePreparar = false): string {
  const caminho = (p: string) => { const r = raiz ? path.relative(raiz, p) : p; return !r || r.startsWith('..') || path.isAbsolute(r) ? p : r; };
  const n = x.faltam.length; const parou = x.faltam.some((f) => f.parou);
  const l = [`<div class="ausentes${parou ? ' problema' : ''}"><b>${n === 1 ? 'Falta 1 Recurso' : `Faltam ${n} Recursos`}.</b> ${esc(api.porQueFaltamRecursos(x, { raiz }))}`];
  l.push(`<ul>${x.faltam.map((f) => `<li><code>${esc(f.nome)}</code>: ${esc(api.textoDoRecursoAusente(f))}.</li>`).join('')}</ul>`);
  // O nome ou o arquivo está errado: outra pasta não resolve.
  const soCorrigir = x.faltam.every((f) => f.causa === 'grafia' || f.causa === 'arquivo' || f.causa === 'campo');
  if (soCorrigir) l.push('<p class="nota">Corrija o nome no fluxo ou o arquivo na pasta e clique em <b>Mais → Repetir com as mesmas respostas</b>.</p>');
  else {
    l.push(...x.outras.map((o, i) => `<div><button data-usar="${i}">Usar ${esc(caminho(o.pasta))}</button> <span class="nota">${esc(api.textoDaPastaComRecursos(o, x))}</span></div>`));
    const preparar = podePreparar && !x.outras.length;
    const sec = x.outras.length || preparar ? ' class="sec"' : '';
    if (preparar) l.push('<div><button data-preparar="">Preparar conversa</button> <span class="nota">baixa do bot tudo o que o fluxo usa</span></div>');
    const deBots = x.bots.map((b) => `<button${sec} data-baixar="${esc(b.nome)}">Baixar ${b.papel === 'roteador' ? 'do roteador' : 'de'} ${esc(b.nome)}${b.ambiente ? ` (${esc(String(b.ambiente).toUpperCase())})` : ''}</button>`);
    l.push(`<div>${deBots.join('')}<button class="sec" data-baixar="">Baixar de ${x.bots.length ? 'outro' : 'um'} bot…</button><button class="sec" data-escolher="1">Escolher pasta…</button></div>`);
  }
  return `${l.join('\n')}</div>`;
}

// O que fazer quando a conversa foi para outro bot: falar com ele, prepará-lo antes, ou por que não dá.
export function htmlDoDestino(d: DestinoDoFluxo): string {
  const quem = d.bot ? `${d.papel === 'roteador' ? 'o roteador ' : ''}${d.bot.nome}` : '';
  if (d.estado === 'preparado') return `<div class="destino"><button data-destino="conversar">Continuar com ${esc(quem)}</button> <span class="nota">a conversa segue aqui mesmo, nesse bot</span></div>`;
  if (d.estado === 'sem-preparo') return `<div class="destino"><button data-destino="preparar">Baixar e continuar com ${esc(quem)}</button> <span class="nota">baixa o fluxo desse bot e o que ele usa; só lê</span></div>`;
  const porque: Partial<Record<DestinoDoFluxo['estado'], string>> = {
    'sem-lista': `Para conversar com o destino, diga de que bot é o serviço "${d.endereco}" no servicos-roteador.json, na pasta do projeto.`,
    'sem-bot': `Para conversar com o destino, ponha o "bot" do serviço "${d.endereco}" no servicos-roteador.json.`,
    'bot-desconhecido': `O servicos-roteador.json diz que "${d.endereco}" é ${d.bot?.nome}, que não está no bots.json.`,
    'nao-existe': `O serviço "${d.endereco}" não está no servicos-roteador.json${d.sugestao ? `; o mais parecido é "${d.sugestao}"` : ''}.`,
  };
  return porque[d.estado] ? `<div class="destino nota">${esc(porque[d.estado])}</div>` : '';
}

// Uma ação que a pessoa precisa ver mesmo no modo Conversar: a que falhou e a API que ficou sem resposta.
const pedeAtencao = (e: EventoDoPasso): boolean => e.tipo === 'acao' && !e.pulada && (!!e.erro || (!!e.requisicao && !e.falhaSimulada && (e.respostaHttp === null || e.respostaHttp === undefined)));
type EventoDoPasso = PassoConversa['eventos'][number];

function htmlDaAtencao(e: Extract<EventoDoPasso, { tipo: 'acao' }>, onde: string, atual?: RespostaAtual): string {
  if (e.erro) return `<div class="atencao erro">A ação "${esc(e.titulo)}" falhou: ${esc(e.erro)}</div>`;
  return `<div class="atencao">O bot chamou uma API em "${esc(e.titulo)}", e não há resposta de teste para ela.${htmlDaRequisicao(e, onde, atual)}</div>`;
}

export interface OpcoesDoHtml { depurar?: boolean; raiz?: string; podePreparar?: boolean; respostaAtual?: RespostaAtual; destino?: DestinoDoFluxo | null; passouPara?: string }
// O conteúdo do painel para um estado da conversa. depurar: cada bloco com as ações, a saída e as observações do
// simulador; sem ele, só a conversa. raiz: a pasta do projeto, para encurtar os caminhos. passouPara: o bot que continuou a conversa.
export function htmlDaConversa(s: EstadoConversa, { depurar = true, raiz, podePreparar, respostaAtual, destino, passouPara }: OpcoesDoHtml = {}): string {
  const partes: string[] = [];
  const observacoes = (l: string[]) => (l.length && depurar ? `<details class="confirmar"><summary>${l.length === 1 ? '1 observação' : `${l.length} observações`} sobre a simulação</summary><ul>${l.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : '');
  if (s.erro) partes.push(`<div class="fim problema">${esc(s.erro)}</div>`);
  if (!s.passos.length && !s.erro && !s.fim) partes.push('<div class="vazio">A conversa ainda não começou.</div>');
  s.passos.forEach((p, i) => {
    const eventos = p.eventos.map((e, j) => ({ e, onde: `${i}.${j}` }));
    const titulo = `<a href="#" class="bloco" title="Mostrar este bloco no fluxo" data-bloco="${esc(p.id)}">${p.n}. ${esc(p.titulo)}</a>`;
    if (!depurar) {
      const vistos = eventos.filter(({ e }) => e.tipo === 'mensagem' || e.tipo === 'entrada' || pedeAtencao(e));
      if (vistos.length) partes.push(`<section class="fala">${vistos.map(({ e, onde }) => (e.tipo === 'acao' ? htmlDaAtencao(e, onde, respostaAtual) : htmlEvento(e.tipo === 'entrada' ? { ...e, variavel: null } : e, onde, respostaAtual))).join('')}</section>`);
      return;
    }
    partes.push(`<section class="passo${i === s.passos.length - 1 ? ' atual' : ''}"><h3>${titulo}</h3>`);
    partes.push(...eventos.filter(({ e }) => !(e.tipo === 'acao' && e.pulada)).map(({ e, onde }) => htmlEvento(e, onde, respostaAtual)));
    const puladas = eventos.filter(({ e }) => e.tipo === 'acao' && e.pulada);
    if (puladas.length) partes.push(`<details class="puladas"><summary>${puladas.length === 1 ? '1 ação não rodou' : `${puladas.length} ações não rodaram`}: a condição delas não valia</summary>${puladas.map(({ e, onde }) => htmlEvento(e, onde, respostaAtual)).join('')}</details>`);
    partes.push(observacoes(p.aConfirmar), '</section>');
  });
  if (passouPara !== undefined) partes.push(`<div class="passou">A conversa passou para <b>${esc(passouPara)}</b></div>`);
  else if (s.fim?.motivo === 'aguardando') partes.push(htmlDaVez(s));
  else if (s.fim) {
    const passou = s.fim.motivo === 'redirect';
    partes.push(`<div class="fim${passou ? '' : ' problema'}"><b>${esc(FINS[s.fim.motivo] || s.fim.motivo)}</b>${passou && !depurar ? '' : ` ${esc(s.fim.texto)}.`}</div>`);
    if (destino && passou) partes.push(htmlDoDestino(destino));
  }
  if (s.fim && s.recursosAusentes) partes.push(htmlDosAusentes(s.recursosAusentes, raiz, podePreparar));
  partes.push(observacoes(s.aConfirmarNoFim));
  return partes.filter(Boolean).join('\n');
}

// A conversa inteira, quando passou por mais de um bot: cada trecho com o nome do bot, e o atual por último.
export interface TrechoMostrado { bot: string; para: string; estado: EstadoConversa }
export function htmlDosTrechos(antes: TrechoMostrado[], bot: string, atual: string, opcoes: Pick<OpcoesDoHtml, 'depurar' | 'raiz'> = {}): string {
  if (!antes.length) return atual;
  const nome = (x: string) => `<h2 class="bot">${esc(x)}</h2>`;
  return [...antes.map((t, i) => `<div class="trecho" data-trecho="${i}">${nome(t.bot)}${htmlDaConversa(t.estado, { ...opcoes, passouPara: t.para })}</div>`), nome(bot), atual].join('\n');
}

// O que refaz a conversa depois de reabrir a IDE: o primeiro fluxo e as respostas dadas a cada bot, na ordem.
// Uma resposta que parece senha ou token não é guardada: a conversa volta até ali.
export interface ConversaGuardada { fluxo: string; titulo?: string; seguir?: boolean; respostas: string[][] }
export function paraGuardar(c: ConversaGuardada): ConversaGuardada {
  const respostas: string[][] = [];
  for (const doBot of c.respostas) {
    const i = doBot.findIndex((r) => api.ocultarValor(r, null).valor !== r);
    respostas.push(i < 0 ? doBot : doBot.slice(0, i));
    if (i >= 0) break;
  }
  return { ...c, respostas };
}
export function lerGuardada(v: unknown): ConversaGuardada | null {
  const c = v as Partial<ConversaGuardada> | null | undefined;
  if (!c || typeof c.fluxo !== 'string' || !c.fluxo || !Array.isArray(c.respostas) || !c.respostas.every((l) => Array.isArray(l) && l.every((r) => typeof r === 'string'))) return null;
  return { fluxo: c.fluxo, respostas: c.respostas, seguir: c.seguir === true, ...(typeof c.titulo === 'string' ? { titulo: c.titulo } : {}) };
}

export function htmlDoLado(s: EstadoConversa): string {
  const vars = Object.entries(s.variaveis);
  const l: string[] = [];
  l.push(`<h4>Respostas (${s.respostasUsadas} de ${s.respostas.length} usadas)</h4>`);
  l.push(s.respostas.length ? `<ol class="respostas">${s.respostasMostradas.map((r, i) => `<li${i < s.respostasUsadas ? '' : ' class="sobrando"'}>${esc(r)}</li>`).join('')}</ol>` : '<p class="nota">Nenhuma ainda.</p>');
  l.push(`<h4>Variáveis (${vars.length})</h4>`);
  l.push(vars.length ? `<table class="vars">${vars.map(([k, v]) => `<tr><td>${esc(k)}</td><td title="${esc(v)}">${esc(curto(String(v), 120))}</td></tr>`).join('')}</table>` : '<p class="nota">Nenhuma ainda.</p>');
  if (s.avisos.length) l.push(`<h4>Avisos do simulador (${s.avisos.length})</h4><ul class="avisos">${s.avisos.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`);
  return l.join('\n');
}
