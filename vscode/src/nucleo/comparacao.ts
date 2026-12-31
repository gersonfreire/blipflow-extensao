// As conversas de antes e de depois, lado a lado, sem depender do VS Code. A comparação é a do blipflow
// (src/comparar-conversas.js); aqui só se escolhem os roteiros e se monta o HTML do painel.
import { api, CenarioComparado, ComparacaoDeConversas, Fala, LinhaComparada } from './api';
import { esc } from './conversa';
import { roteirosDoFluxo } from './roteiros';

// Os roteiros de qualquer um dos dois fluxos, entre os arquivos dados. Vazio: a pessoa escolhe.
export function roteirosDosDois(arquivos: string[], antes: string, depois: string): string[] {
  return [...new Set([...roteirosDoFluxo(arquivos, depois), ...roteirosDoFluxo(arquivos, antes)])];
}

const linhas = (s: string) => esc(s).replace(/\r?\n/g, '<br>');

function htmlFala(f: Fala | null, lado: 'antes' | 'depois', l: LinhaComparada): string {
  const classe = l.sinal === '=' ? '' : lado === 'antes' ? ' saiu' : ' entrou';
  if (!f) return `<div class="fala vazia ${lado}"></div>`;
  const outroLado = lado === 'antes' ? l.depois : l.antes;
  const soFormato = l.sinal === '~' && !!outroLado && outroLado.texto === f.texto && outroLado.opcoes.join('\n') === f.opcoes.join('\n');
  const opcoes = f.opcoes.length ? `<div class="opcoes">${f.opcoes.map((o) => `<span>${esc(o)}</span>`).join('')}</div>` : '';
  const bloco = f.de === 'bot' ? `<div class="nota"><a href="#" data-lado="${lado}" data-bloco="${esc(f.id)}">${esc(f.bloco)}</a>${soFormato ? ` · formato ${esc(f.formato)}` : ''}</div>` : '';
  return `<div class="fala ${lado}${classe}"><div class="msg ${f.de === 'bot' ? 'bot' : 'voce'}"><div class="balao">${linhas(f.texto) || '<i>(vazia)</i>'}${opcoes}</div>${bloco}</div></div>`;
}

const valor = (v: string | null) => (v === null ? '<i>(sem valor)</i>' : `<code>${esc(v.length > 200 ? `${v.slice(0, 200)}…` : v)}</code>`);

function htmlCenario(c: CenarioComparado): string {
  const naoAcusa = c.mudou && c.roteiroDiz === 'passa-nos-dois';
  const l: string[] = [];
  l.push(`<details class="cenario ${c.mudou ? 'mudou' : 'igual'}"${c.mudou ? ' open' : ''}><summary>${c.mudou ? '≠' : '='} <b>${esc(c.nome)}</b>: ${esc(api.resumoDoCenario(c))} <span class="situacao${naoAcusa || c.roteiroDiz === 'passou-a-falhar' ? ' alerta' : ''}">(roteiro: ${esc(api.situacaoNoRoteiro(c))})</span></summary>`);
  const linhasDaTabela: [string, string, string][] = [];
  if (c.caminho) { const [a, d] = api.trechoDoCaminho(c.caminho); linhasDaTabela.push(['Caminho', esc(a), esc(d)]); }
  if (c.fim) linhasDaTabela.push(['Fim', esc(api.descreverFim(c.fim.antes)), esc(api.descreverFim(c.fim.depois))]);
  c.variaveis.forEach((v) => linhasDaTabela.push([`<code>${esc(v.nome)}</code>`, valor(v.antes), valor(v.depois)]));
  c.contato.forEach((v) => linhasDaTabela.push([`contato: <code>${esc(v.nome)}</code>`, valor(v.antes), valor(v.depois)]));
  if (linhasDaTabela.length) l.push(`<table><tr><th></th><th>Antes</th><th>Depois</th></tr>${linhasDaTabela.map(([n, a, d]) => `<tr><td>${n}</td><td class="antes">${a}</td><td class="depois">${d}</td></tr>`).join('')}</table>`);
  if (c.avisos.novos.length) l.push(`<ul class="avisos">${c.avisos.novos.map((a) => `<li>Aviso novo do simulador: ${esc(a)}</li>`).join('')}</ul>`);
  if (c.roteiroDiz === 'passou-a-falhar' && c.depois.falhas.length) l.push(`<ul class="avisos">${c.depois.falhas.map((f) => `<li>O roteiro esperava: ${esc(f)}</li>`).join('')}</ul>`);
  l.push('<div class="lados"><div class="titulo">Antes</div><div class="titulo">Depois</div>');
  c.linhas.forEach((x) => l.push(htmlFala(x.antes, 'antes', x) + htmlFala(x.depois, 'depois', x)));
  l.push('</div></details>');
  return l.join('\n');
}

const TIPOS = { alterado: 'alterado', novo: 'novo', removido: 'removido', recriado: 'refeito com outro id' };

// O conteúdo do painel. avisos: os do editor (arquivo não salvo).
export function htmlDaComparacao(r: ComparacaoDeConversas, avisos: string[] = []): string {
  const l: string[] = [];
  l.push(`<p class="nomes"><span class="antes">Antes: <b>${esc(r.antes)}</b></span> <span class="depois">Depois: <b>${esc(r.depois)}</b></span></p>`);
  l.push(`<p class="resumo">${r.iguais ? `Nada muda na conversa nos ${r.totais.cenarios} cenário(s).` : esc(api.resumoDaComparacao(r))}</p>`);
  const atencao = [...r.notas, ...avisos, ...r.erros.map((e) => `${e.arquivo} não rodou: ${e.erro}`)];
  if (atencao.length) l.push(`<ul class="confirmar">${atencao.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`);
  if (r.blocosSemCenario.length) {
    l.push(`<details open><summary>Mudaram no fluxo, mas nenhum cenário passa por eles (${r.blocosSemCenario.length})</summary><ul>`);
    r.blocosSemCenario.forEach((b) => l.push(`<li><a href="#" data-lado="${b.tipo === 'removido' ? 'antes' : 'depois'}" data-bloco="${esc(b.id)}">${esc(b.titulo)}</a> (${TIPOS[b.tipo]})</li>`));
    l.push('</ul></details>');
  }
  let roteiro: string | null = null;
  for (const c of r.cenarios) {
    if (r.roteiros.length > 1 && c.roteiro !== roteiro) { roteiro = c.roteiro; l.push(`<h3>${esc(roteiro.replace(/^.*[\\/]/, ''))}</h3>`); }
    l.push(htmlCenario(c));
  }
  return l.join('\n');
}
