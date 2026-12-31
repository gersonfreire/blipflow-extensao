// Comparação de dois fluxos para o painel de revisão (diff visual), sem depender do VS Code. A lógica
// é a do diff do blipflow; aqui só se monta o que o painel mostra e o HTML dele.
import { api, EntradaFluxo, ResultadoDiff } from './api';
import { esc } from './conversa';

const IGNORADOS = new Set(['$$hashKey', '$connId']);
const MAX_CELULA = 80;

export interface LinhaDiff { campo: string; antes: string | null; depois: string | null; longo: boolean; linguagem: 'javascript' | 'json' | 'plaintext' }
export interface BlocoDiff { id: string; titulo: string; tituloAntes: string; linhas: LinhaDiff[]; maisCampos: boolean }
export interface ModeloDiff { iguais: boolean; adicionados: { id: string; titulo: string }[]; removidos: { id: string; titulo: string }[]; alterados: BlocoDiff[]; resumo: string }

// O valor como texto: strings como estão; o resto em JSON com 2 espaços, sem as marcas do Builder.
export function textoDoValor(v: unknown): string | null {
  if (v === undefined) return null;
  if (typeof v === 'string') return v;
  return JSON.stringify(v, (k, x) => (IGNORADOS.has(k) ? undefined : x), 2);
}

export function resumoDoDiff(d: ResultadoDiff): string {
  return `${d.adicionados.length} adicionado(s) · ${d.removidos.length} removido(s) · ${d.alterados.length} alterado(s)`;
}

export function modeloDoDiff(antes: EntradaFluxo, depois: EntradaFluxo): ModeloDiff {
  const d = api.diff(antes, depois);
  const alterados = d.alterados.map((b) => ({
    id: b.id, titulo: b.titulo, tituloAntes: b.tituloAntes, maisCampos: b.maisCampos,
    linhas: b.mudancas.map((m) => {
      const a = textoDoValor(m.antes); const z = textoDoValor(m.depois);
      const campo = m.partes.join('.') || '(bloco inteiro)';
      const longo = [a, z].some((t) => t !== null && (t.includes('\n') || t.length > MAX_CELULA));
      const ehCodigo = /settings\.source$/.test(campo);
      const ehObjeto = [m.antes, m.depois].some((x) => x !== null && typeof x === 'object');
      return { campo, antes: a, depois: z, longo, linguagem: ehCodigo ? 'javascript' : ehObjeto ? 'json' : 'plaintext' } as LinhaDiff;
    }),
  }));
  return { iguais: d.iguais, adicionados: d.adicionados, removidos: d.removidos, alterados, resumo: resumoDoDiff(d) };
}

const celula = (t: string | null) => {
  if (t === null) return '<i>(ausente)</i>';
  if (t === '') return '<i>(vazio)</i>';
  const linha = t.replace(/\r?\n/g, ' ⏎ ');
  return `<code>${esc(linha.length > MAX_CELULA ? linha.slice(0, MAX_CELULA) + '…' : linha)}</code>`;
};

// Conteúdo do painel. Os botões levam data-* que a extensão usa para abrir o bloco ou o lado a lado.
export function htmlDoDiff(m: ModeloDiff, nomes: { antes: string; depois: string }): string {
  const l: string[] = [];
  l.push(`<p class="nomes"><span class="antes">Antes: <b>${esc(nomes.antes)}</b></span> <span class="depois">Depois: <b>${esc(nomes.depois)}</b></span></p>`);
  l.push(`<p class="resumo">${m.iguais ? 'Os dois fluxos são iguais (fora $$hashKey e $connId).' : esc(m.resumo)}</p>`);
  if (m.adicionados.length) {
    l.push(`<h3>Adicionados (${m.adicionados.length})</h3><ul>`);
    m.adicionados.forEach((b) => l.push(`<li class="mais"><a href="#" data-lado="depois" data-bloco="${esc(b.id)}">+ ${esc(b.titulo)}</a></li>`));
    l.push('</ul>');
  }
  if (m.removidos.length) {
    l.push(`<h3>Removidos (${m.removidos.length})</h3><ul>`);
    m.removidos.forEach((b) => l.push(`<li class="menos"><a href="#" data-lado="antes" data-bloco="${esc(b.id)}">- ${esc(b.titulo)}</a></li>`));
    l.push('</ul>');
  }
  if (m.alterados.length) {
    l.push(`<h3>Alterados (${m.alterados.length})</h3>`);
    m.alterados.forEach((b, i) => {
      const renomeado = b.tituloAntes !== b.titulo ? ` <span class="nota">(antes: ${esc(b.tituloAntes)})</span>` : '';
      l.push(`<details open><summary><a href="#" data-lado="depois" data-bloco="${esc(b.id)}">~ ${esc(b.titulo)}</a>${renomeado} <span class="nota">${b.linhas.length}${b.maisCampos ? '+' : ''} campo(s)</span></summary>`);
      l.push('<table><tr><th>Campo</th><th>Antes</th><th>Depois</th><th></th></tr>');
      b.linhas.forEach((x, j) => l.push(`<tr><td><code>${esc(x.campo)}</code></td><td class="antes">${celula(x.antes)}</td><td class="depois">${celula(x.depois)}</td><td>${x.longo ? `<button class="lado" data-alterado="${i}" data-linha="${j}">Lado a lado</button>` : ''}</td></tr>`));
      l.push('</table>');
      if (b.maisCampos) l.push('<p class="nota">O diff mostra até 20 campos por bloco; há mais mudanças neste.</p>');
      l.push('</details>');
    });
  }
  return l.join('\n');
}
