// O teste de um fluxo, com um clique: o que dá erro no Builder, os Recursos que faltam, se a conversa começa e os roteiros dele.
import { api, BotCadastro, EntradaTexto, ListaDeFaltas } from './api';
import { falhasDoCenario, roteirosDoFluxo } from './roteiros';

export interface TesteDoFluxo { ok: boolean; resumo: string; linhas: string[] }

// Os Recursos que a conversa lê e não tem, pelo nome.
export const recursosQueFaltam = (l: ListaDeFaltas): string[] => [...new Set(l.itens.filter((i) => i.tipo === 'recurso' && i.nome).map((i) => i.nome!))];

// roteiros: todos os *.roteiro.json do projeto; só entram os deste fluxo.
export async function testarFluxo(e: EntradaTexto & { arquivo: string }, { raiz, bots, roteiros = [] }: { raiz: string; bots: Record<string, BotCadastro>; roteiros?: string[] }): Promise<TesteDoFluxo> {
  const linhas: string[] = []; const problemas: string[] = [];
  const diz = (ok: boolean, texto: string, curto = '') => { linhas.push(`${ok ? '✓' : '✗'} ${texto}`); if (!ok) problemas.push(curto || texto); };
  const erros = api.validar(e).achados.filter((a) => a.nivel === 'erro');
  diz(!erros.length, erros.length ? `${erros.length} erro(s) no fluxo:${erros.slice(0, 10).map((a) => `\n    ${a.bloco ? `${a.bloco}: ` : ''}${a.msg}`).join('')}${erros.length > 10 ? `\n    e mais ${erros.length - 10}` : ''}` : 'sem erro na estrutura do fluxo', `${erros.length} erro(s) no fluxo`);
  const lista = api.conferirConversa(e, { raiz, bots, automatico: true }); const faltam = recursosQueFaltam(lista);
  diz(!faltam.length, faltam.length ? `faltam ${faltam.length} Recurso(s): ${faltam.join(', ')}` : `os Recursos que ele usa estão aqui (${lista.recursos.usados})`, `faltam ${faltam.length} Recurso(s)`);
  const c = await api.simularConversa(e, { ...api.opcoesDasFontes(lista.fontes), respostas: ['oi'] });
  diz(c.ok, c.ok ? 'a conversa começa' : `a conversa parou: ${c.fim.texto}`, 'a conversa não começa');
  const meus = roteirosDoFluxo(roteiros, e.arquivo); let cenarios = 0;
  for (const r of meus) {
    try {
      for (const x of (await api.rodarRoteiro(r, { fluxo: e.arquivo })).cenarios) { cenarios++; diz(x.ok, x.ok ? x.nome : `${x.nome}\n    ${falhasDoCenario(x).join('\n    ')}`, `o teste "${x.nome}" falhou`); }
    } catch (x) { diz(false, `${r}: ${(x as Error).message}`, 'um roteiro não rodou'); }
  }
  if (!meus.length) linhas.push('· nenhuma conversa salva como teste para este fluxo');
  return { ok: !problemas.length, resumo: problemas.length ? problemas.length === 1 ? problemas[0] : `${problemas.length} problemas` : `teste passou${cenarios ? ` (${cenarios} conversa${cenarios === 1 ? '' : 's'})` : ''}`, linhas };
}
