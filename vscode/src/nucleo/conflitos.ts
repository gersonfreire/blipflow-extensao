// Os conflitos do merge para o painel da extensão, sem depender do VS Code: a sessão (cópias, escolhas e
// arquivos gravados) e o HTML. Quem junta, confere e guarda as escolhas é o blipflow (src/escolhas-merge.js).
import * as fs from 'fs';
import * as path from 'path';
import { api, ConflitoMerge, DocumentoEscolhas, EntradaTexto, EscolhaMerge, OpcaoMerge, ResultadoMerge } from './api';
import { arquivoAoLado } from './comandos';
import { esc } from './conversa';
import { textoDoValor } from './revisao';

export interface ArquivosDoMerge { base: string; copias: string[]; saida: string; escolhas: string }

// fluxo.mesclado.json → fluxo.mesclado.escolhas.json
export const arquivoDasEscolhas = (saida: string) => arquivoAoLado(saida, 'escolhas');

// Os arquivos de um merge já feito, a partir do arquivo de escolhas (os caminhos são relativos a ele).
export function arquivosDasEscolhas(escolhas: string): ArquivosDoMerge {
  const doc = api.lerEscolhasDoMerge(escolhas);
  if (!doc) throw new Error(`${escolhas} não existe`);
  if (!doc.base || !doc.saida || !doc.copias || doc.copias.length < 2) throw new Error(`${path.basename(escolhas)} não diz a base, as cópias e a saída do merge`);
  const abs = (p: string) => path.resolve(path.dirname(escolhas), p);
  const r = { base: abs(doc.base), copias: doc.copias.map(abs), saida: abs(doc.saida), escolhas };
  const falta = [r.base, ...r.copias].find((a) => !fs.existsSync(a));
  if (falta) throw new Error(`o arquivo ${falta}, usado neste merge, não existe mais`);
  return r;
}

// Um merge aberto no painel. ler: a entrada de um arquivo (na extensão, o texto do editor, salvo ou não).
export class SessaoMerge {
  resultado!: ResultadoMerge;
  private ultimaSaida: string | null = null;

  constructor(readonly arquivos: ArquivosDoMerge, private readonly ler: (arquivo: string) => EntradaTexto) { this.rodar(); }

  // Junta de novo, com as escolhas do arquivo (se já existe) ou as da rodada anterior. Não grava.
  rodar(): ResultadoMerge {
    const doc = api.lerEscolhasDoMerge(this.arquivos.escolhas) ?? (this.resultado ? this.resultado.documento : null);
    return this.juntar(doc);
  }

  private juntar(escolhas: DocumentoEscolhas | null): ResultadoMerge {
    this.resultado = api.merge(this.ler(this.arquivos.base), this.arquivos.copias.map(this.ler), { escolhas });
    if (this.ultimaSaida === null) this.ultimaSaida = this.texto();
    return this.resultado;
  }

  texto(): string { return api.serializarFluxo(this.ler(this.arquivos.base), this.resultado.fluxo); }

  // n: número do conflito, ou "todos" (os que estão sem escolha). Se um arquivo mudou desde o que a pessoa viu,
  // o número pode ser de outro conflito: nada é escolhido, e o resultado novo fica para ela olhar.
  escolher(n: number | 'todos', lado: EscolhaMerge): ResultadoMerge {
    const vistos = this.resultado.conflitos.map((c) => JSON.stringify([c.caminho, c.opcoes]));
    const agora = this.rodar().conflitos.map((c) => JSON.stringify([c.caminho, c.opcoes]));
    if (vistos.join('\n') !== agora.join('\n')) throw new Error('a base ou uma cópia mudou desde que o painel foi aberto; os conflitos foram refeitos, confira e escolha de novo');
    return this.juntar(api.escolherNoMerge(this.resultado.documento, n, lado, { nomes: this.nomes() }));
  }

  nomes(): string[] { const c = this.resultado.conflitos[0]; return c ? [...c.opcoes.slice(1).map((o) => o.lado), ...c.semMudanca] : []; }

  // A saída no disco não é a do último merge: alguém a editou, e gravar por cima perderia essa edição.
  saidaMudou(): boolean {
    if (!fs.existsSync(this.arquivos.saida)) return false;
    return fs.readFileSync(this.arquivos.saida, 'utf8') !== this.ultimaSaida;
  }

  // Grava o fluxo juntado e o arquivo de escolhas (este só se há ou houve conflito).
  gravar(): void {
    const { base, copias, saida, escolhas } = this.arquivos;
    const texto = this.texto();
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    fs.writeFileSync(saida, texto, 'utf8');
    this.ultimaSaida = texto;
    if (this.resultado.conflitos.length || fs.existsSync(escolhas)) api.gravarEscolhasDoMerge(escolhas, this.resultado.documento, { base, copias, saida });
  }
}

const MAX_MOSTRADO = 6000;

// O valor de um lado como texto, ou null se ele não existe ali (removido, ou ausente na base).
export function textoDaOpcao(o: OpcaoMerge, c: ConflitoMerge): string | null {
  if (!('valor' in o)) return null;
  if (c.itens) return (o.valor as string[]).map((k, i) => `${i + 1}. ${c.itens![k] ?? k}`).join('\n');
  return textoDoValor(o.valor);
}

export const extensaoDoConflito = (c: ConflitoMerge) => (/settings\.source$/.test(c.caminho) ? '.js' : c.opcoes.some((o) => 'valor' in o && typeof o.valor !== 'string') && !c.itens ? '.json' : '.txt');

// Dá para escrever outro valor à mão? Só quando todos os lados são texto.
export const aceitaTexto = (c: ConflitoMerge) => !c.itens && c.opcoes.every((o) => !('valor' in o) || typeof o.valor === 'string') && c.opcoes.some((o) => 'valor' in o);

export function resumoDosConflitos(r: ResultadoMerge): string {
  if (!r.conflitos.length) return 'Sem conflitos.';
  return `${r.conflitos.length - r.pendentes} de ${r.conflitos.length} conflito(s) com escolha`;
}

// Conteúdo do painel. Os botões levam data-n (o conflito) e data-opcao (a posição do lado em opcoes).
export function htmlDosConflitos(r: ResultadoMerge, saida: string): string {
  const l: string[] = [`<p class="resumo ${r.pendentes ? 'pendente' : ''}">${esc(resumoDosConflitos(r))}. Resultado em <b>${esc(saida)}</b>.</p>`];
  if (r.pendentes) l.push('<p class="nota">Onde ninguém escolheu ainda, o resultado está com o valor da primeira cópia que mudou.</p>');
  for (const a of r.avisos) l.push(`<p class="aviso-merge">${esc(`${a.bloco} → ${a.onde}: ${[...new Set(a.itens.map((x) => x.copia))].join(' e ')} puseram itens novos no mesmo lugar. Ficaram todos, nesta ordem: ${a.itens.map((x) => `${x.item} (${x.copia})`).join(', ')}. Confira a ordem.`)}</p>`);
  for (const c of r.conflitos) {
    const feito = c.escolha !== null;
    l.push(`<section class="conflito ${feito ? 'escolhido' : 'pendente'}" data-n="${c.n}">`);
    l.push(`<h3>${c.n}. <a href="#" data-bloco="${esc(c.blocoId)}">${esc(c.bloco)}</a> → ${esc(c.onde)} <span class="selo-form">${feito ? 'escolhido' : 'sem escolha'}</span></h3>`);
    if (c.vencida) l.push(`<p class="aviso-merge">A escolha gravada (${esc(typeof c.escolhaAnterior === 'string' ? c.escolhaAnterior : 'valor escrito à mão')}) não vale mais, porque os valores mudaram depois dela. Escolha de novo.</p>`);
    l.push('<div class="lados">');
    c.opcoes.forEach((o, i) => {
      const t = textoDaOpcao(o, c);
      const vale = c.vale === o.lado;
      const corpo = t === null ? `<p class="nota">${i === 0 ? '(não existe na base)' : 'valor' in c.opcoes[0] ? '(removido)' : '(não existe)'}</p>` : t === '' ? '<p class="nota">(vazio)</p>'
        : `<pre>${esc(t.length > MAX_MOSTRADO ? `${t.slice(0, MAX_MOSTRADO)}\n… (abra lado a lado para ver o resto)` : t)}</pre>`;
      l.push(`<div class="lado-merge${vale ? ' vale' : ''}"><h4>${esc(o.lado)}${vale ? ` <span class="nota">${feito ? '✓ escolhido' : 'está no resultado'}</span>` : ''}</h4>${corpo}<div>`
        + `<button class="usar${vale && feito ? ' sec' : ''}" data-n="${c.n}" data-opcao="${i}"${vale && feito ? ' disabled' : ''}>${i === 0 ? 'Manter o da base' : `Usar ${esc(o.lado)}`}</button>`
        + `${i > 0 ? `<button class="lado sec" data-n="${c.n}" data-opcao="${i}" title="Abre no editor de diferenças">Comparar com a base</button>` : ''}</div></div>`);
    });
    l.push('</div>');
    if (c.vale === null && c.escolha && typeof c.escolha === 'object') l.push(`<div class="lado-merge vale"><h4>Escrito à mão <span class="nota">✓ escolhido</span></h4><pre>${esc(String(c.escolha.valor))}</pre></div>`);
    if (c.opcoes.length > 2) l.push(`<button class="lado sec" data-n="${c.n}" data-opcao="2" data-com="1">Lado a lado: ${esc(c.opcoes[1].lado)} ↔ ${esc(c.opcoes[2].lado)}</button>`);
    if (aceitaTexto(c)) {
      const atual = c.escolha && typeof c.escolha === 'object' ? String(c.escolha.valor) : textoDaOpcao(c.opcoes.find((o) => o.lado === c.vale) ?? c.opcoes[1], c) ?? '';
      l.push(`<details class="manual" data-n="${c.n}"><summary>Juntar os dois à mão</summary><textarea rows="${Math.min(18, Math.max(3, atual.split('\n').length + 1))}" data-n="${c.n}" spellcheck="false">\n${esc(atual)}</textarea><button class="escrito" data-n="${c.n}">Usar este texto</button></details>`);
    }
    l.push('</section>');
  }
  return l.join('\n');
}
