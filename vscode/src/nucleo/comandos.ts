// Textos e nomes de arquivo dos comandos offline (apply, merge, subbot gerar, menu, demanda check),
// sem depender do VS Code. A lógica é do blipflow; aqui só o que a extensão mostra e grava.
import * as path from 'path';
import { api, ResultadoDiff, ResultadoMerge } from './api';
import { resumoDoDiff } from './revisao';

// Arquivo novo ao lado de outro: fluxo-loja.json → fluxo-loja.aplicado.json (sem gravar por cima da entrada).
export function arquivoAoLado(arquivo: string, sufixo: string, extensao = '.json'): string {
  const dir = path.dirname(arquivo);
  let base = path.basename(arquivo);
  for (const e of ['.subbot.json', '.ops.json', '.roteiro.json', '.json']) if (base.toLowerCase().endsWith(e)) { base = base.slice(0, -e.length); break; }
  return path.join(dir, `${base}.${sufixo}${extensao}`);
}

// Pelo botão direito no Explorer, o VS Code chama o comando com o item clicado e, em segundo lugar, a lista
// dos selecionados. Num comando que recebe mais que o arquivo (fluxo, destino, dados), essa lista não é o
// segundo argumento dele: fica só o item clicado, e o resto o comando pergunta, como na paleta.
export function semSelecaoDoExplorer(args: unknown[]): unknown[] {
  return Array.isArray(args[1]) ? args.slice(0, 1) : args;
}

export function textoDoApply(fluxo: string, ops: string, relatorio: string[], diff: ResultadoDiff): string {
  return [`apply ${fluxo} ${ops}`, ...relatorio.map((l) => `  ${l}`), `Diferença: ${resumoDoDiff(diff)}`].join('\n');
}

export function textoDoMerge(base: string, copias: string[], blocos: number, r: ResultadoMerge): string {
  return [`merge --base ${base} ${copias.join(' ')}`, `  ${blocos} blocos no resultado`, ...api.relatorioMerge(r).split('\n').map((x) => `  ${x}`)].join('\n');
}

export interface ItemDemanda { nivel: 'ok' | 'erro' | 'pendente'; texto: string }
const SINAL = { ok: '✓', erro: '✗', pendente: '…' };

export function contarDemanda(itens: ItemDemanda[]) {
  const n = (nv: ItemDemanda['nivel']) => itens.filter((i) => i.nivel === nv).length;
  return { ok: n('ok'), erros: n('erro'), pendencias: n('pendente') };
}

export function textoDaDemanda(pasta: string, itens: ItemDemanda[]): string {
  const c = contarDemanda(itens);
  return [`demanda check ${pasta}`, ...itens.map((i) => `${SINAL[i.nivel]} ${i.texto}`), '', `${c.ok} ok · ${c.erros} erro(s) · ${c.pendencias} pendência(s)`].join('\n');
}

export function textoDoSubbot(spec: string, out: string, r: { inicio: string; origem: Record<string, string>; avisos: string[] }, blocos: number, modelo: string | null): string {
  const l = [`subbot gerar ${spec}`, `Fluxo gravado em ${out}: ${blocos} blocos, início "${r.inicio}".`];
  const doModelo = Object.entries(r.origem).filter(([, v]) => v === 'modelo').map(([k]) => k);
  const doZero = Object.entries(r.origem).filter(([, v]) => v === 'embutido').map(([k]) => k);
  if (doModelo.length) l.push(`  ✓ no formato do modelo ${modelo}: ${doModelo.join(', ')}`);
  if (doZero.length) l.push(`  ! montados do zero, formato a confirmar no Builder de um bot [DEV]: ${doZero.join(', ')}`);
  r.avisos.forEach((a) => l.push(`  ! ${a}`));
  return l.join('\n');
}

export function textoDoMenu(arquivo: string, m: { linhas: { id: string; titulo: string; descricao: string }[]; textMenu: string; regex: { pattern: string; flags: string; value: string }[]; problemas: string[] }): string {
  const l = [`menu ${arquivo}`, '— Lista do WhatsApp', ...m.linhas.map((x) => `${x.id}  ${x.titulo}  (${x.descricao})`), '', '— Lista numerada', m.textMenu, '', '— Regex', ...m.regex.map((r) => `/${r.pattern}/${r.flags} → ${r.value}`)];
  if (m.problemas.length) l.push('', 'Problemas:', ...m.problemas.map((p) => `  ✗ ${p}`));
  else l.push('', 'Sem problemas.');
  return l.join('\n');
}
