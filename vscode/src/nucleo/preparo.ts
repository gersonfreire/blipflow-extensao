// O quadro no alto do painel de conversa: de onde vieram os Recursos e as ações globais, o que falta antes da
// primeira mensagem e o que resolve cada item. A lista é a do blipflow (src/preparar-conversa.js); só nomes.
import { api, ItemQueFalta, ListaDeFaltas } from './api';
import { esc } from './conversa';

const SINAL: Record<ItemQueFalta['marca'], string> = { para: '✗', vazio: '!', 'nao-faz': '·' };
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

function quando(data: string): string {
  const d = new Date(data);
  return Number.isNaN(d.getTime()) ? 'sem data' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// indice: a posição em lista.itens, para o painel achar o item do botão Preencher.
function htmlDoItem(i: ItemQueFalta, indice: number): string {
  // Um link para cada bloco em que o item aparece; nas ações globais não há bloco para abrir.
  const blocos = [...new Map(i.usos.filter((u) => u.blocoId !== null).map((u) => [u.blocoId, u.bloco])).entries()];
  const links = blocos.slice(0, 3).map(([id, bloco]) => `<a href="#" data-bloco="${esc(id)}">${esc(bloco)}</a>`);
  const onde = [...links, ...(blocos.length > 3 ? [`e mais ${blocos.length - 3}`] : []), ...(i.usos.some((u) => u.blocoId === null) ? ['ações globais'] : [])].join(', ');
  return `<li class="${i.marca}"><span class="sinal">${SINAL[i.marca]}</span> ${esc(i.texto)}${onde ? ` <span class="nota">em ${onde}</span>` : ''}${i.preencher ? ` <button class="sec" data-preencher="${indice}" title="Abre ${esc(i.preencher.arquivo)} no lugar certo">Preencher</button>` : ''}</li>`;
}

// O resumo em uma linha: pronto, o que falta, ou quantos valores ficam vazios.
export function resumoDoPreparo(l: ListaDeFaltas): string {
  const p = l.preparada; const de = p ? ` · ${p.bot.nome ?? p.bot.id} · baixado em ${quando(p.data)}${l.conferido && !l.conferido.mudancas.length ? `, conferido em ${quando(l.conferido.data)}` : ''}` : '';
  const mudou = l.conferido?.mudancas.length ? ` · ${plural(l.conferido.mudancas.length, 'mudança', 'mudanças')} no bot` : '';
  if (!l.param && !l.vazios) return `Pronto${de}${mudou}`;
  const partes = [...(l.param ? [plural(l.param, 'item que para a conversa', 'itens que param a conversa')] : []), ...(l.vazios ? [plural(l.vazios, 'que deixa um valor vazio', 'que deixam um valor vazio')] : [])];
  return `Falta: ${partes.join(' e ')}${de}${mudou}`;
}

export interface OpcoesDoQuadro { raiz?: string; esperando?: boolean; roteiro?: boolean; semGlobais?: boolean; rascunho?: string | null }

// esperando: a conversa ainda não começou, porque algo a faz parar. roteiro: veio de um cenário, que diz o que usa.
// rascunho: o aviso de que o rascunho mudou no Builder depois do preparo (avisoDoRascunho).
export function htmlDoPreparo(l: ListaDeFaltas, { raiz, esperando = false, roteiro = false, semGlobais = false, rascunho = null }: OpcoesDoQuadro = {}): string {
  const naoFazer = (i: ItemQueFalta) => i.marca === 'nao-faz';
  const falta = l.itens.filter((i) => !naoFazer(i)); const naoFaz = l.itens.filter(naoFazer);
  const linhas = (x: ItemQueFalta[]) => x.map((i) => htmlDoItem(i, l.itens.indexOf(i))).join('');
  const h: string[] = [];
  const botoes: string[] = [];
  if (!roteiro) {
    const baixar = falta.some((i) => i.resolver === 'baixar');
    botoes.push(`<button${baixar ? '' : ' class="sec"'} data-preparar="" title="Baixa do bot, e do roteador dele, só o que este fluxo usa. Só leitura.">${l.preparada ? 'Preparar de novo' : 'Preparar conversa'}</button>`);
    if (falta.some((i) => i.resolver === 'baixar-todos')) botoes.push('<button class="sec" data-preparar="todos">Baixar todos os Recursos</button>');
    // Os destinos dos redirecionamentos que ainda não dá para simular; o nome de cada um está na lista.
    const destinos = new Set(l.destinos.filter((d) => d.estado === 'sem-preparo').map((d) => d.bot!.nome));
    if (l.preparada && destinos.size) botoes.push(`<button class="sec" data-preparar-destinos="1" title="Baixa de cada bot o fluxo e o que ele usa. Só leitura: ${esc([...destinos].join(', '))}">Preparar ${destinos.size === 1 ? 'o destino' : `os ${destinos.size} destinos`}</button>`);
    if (l.preparada) {
      // O que é da pessoa (o fluxo dela) não se atualiza: só o que foi baixado.
      if (l.conferido?.mudancas.some((m) => !m.desde)) botoes.push('<button data-atualizar="1" title="Troca na pasta só o que mudou. O seu fluxo e o que você preencheu não são tocados.">Atualizar o que mudou</button>');
      botoes.push('<button class="sec" data-conferir-bot="1" title="Relê do bot e do roteador o que esta pasta tem e diz o que mudou. Só leitura.">Conferir com o bot</button>');
    }
  }
  if (esperando) botoes.push('<button class="sec" data-assim-mesmo="1">Conversar assim mesmo</button>');
  const mudancas = l.conferido?.mudancas ?? [];
  if (mudancas.length) h.push(`<p class="nota">Mudou depois do preparo, conferido em ${esc(quando(l.conferido!.data))}:</p><ul class="faltas">${mudancas.map((m) => `<li class="velho"><span class="sinal">⟳</span> ${esc(api.textoDaMudancaNoBot(m))}</li>`).join('')}</ul>`);
  if (falta.length) h.push(`<ul class="faltas">${linhas(falta)}</ul>`);
  if (naoFaz.length) h.push(`<p class="nota">A simulação não faz:</p><ul class="faltas">${linhas(naoFaz)}</ul>`);
  const notas = [...(l.preparada ? l.preparada.falhas : []), ...api.notasDoPreparo(l), ...l.problemas];
  if (notas.length) h.push(`<ul class="avisos">${notas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`);
  const lista = h.length ? `<details${esperando ? ' open' : ''}><summary>${esc(resumoDoPreparo(l))}</summary>${h.join('')}</details>` : `<div>${esc(resumoDoPreparo(l))}</div>`;
  // Os arquivos que a pessoa preenche ficam à mão também quando nada falta.
  const seus = l.informados ? ([[api.ARQUIVO_RESPOSTAS_HTTP, l.informados.existe.http], [api.ARQUIVO_VALORES, l.informados.existe.valores]] as [string, boolean][]).filter(([, existe]) => existe).map(([a]) => `<a href="#" data-abrir="${esc(a)}">${esc(a)}</a>`) : [];
  let globais = '';
  if (l.globais.acoes || semGlobais) {
    globais = `<div class="globais"><label><input type="checkbox" data-globais="1"${semGlobais ? '' : ' checked'}> usar as ações globais</label> <span class="nota">${esc(api.textoDasGlobais(l.globais, { raiz }) ?? '')}</span>${semGlobais ? '' : `<div class="nota">Atenção: ${esc(api.AVISO_GLOBAIS)}.</div>`}</div>`;
  }
  return `<div class="preparo${l.param ? ' problema' : ''}">${rascunho && !roteiro ? `<div class="rascunho">⟳ ${esc(rascunho)}</div>` : ''}${lista}${seus.length ? `<div class="nota seus">Seus arquivos: ${seus.join(' e ')}</div>` : ''}${globais}${botoes.length ? `<div class="botoes">${botoes.join('')}</div>` : ''}</div>`;
}

// O bot de onde preparar, quando o fluxo ou o preparo anterior dizem qual é. null: a pessoa escolhe.
export function botParaPreparar(l: ListaDeFaltas | null): string | undefined {
  if (!l) return undefined;
  return l.preparada?.bot.nome ?? l.bots.find((b) => b.papel === 'bot')?.nome;
}
