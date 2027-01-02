// Os resumos da tabela de textos e da planilha (src/textos.js e src/planilha-textos.js do blipflow fazem o resto).
import { PlanilhaLida, TextoDoBot } from './api';

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function resumoDosTextos(itens: TextoDoBot[]): string {
  const avisos = itens.filter((x) => x.avisos.length).length; const fixos = itens.filter((x) => !x.editavel).length;
  return [
    `${plural(itens.length, 'texto', 'textos')} em ${plural(new Set(itens.map((x) => x.blocoId)).size, 'bloco', 'blocos')}`,
    ...(avisos ? [`${avisos} com aviso`] : []),
    ...(fixos ? [plural(fixos, 'montado por script ou Recurso', 'montados por script ou Recurso')] : []),
  ].join(' · ');
}

export function resumoDaExportacao(r: { linhas: number; ocultos: number; porScript: number }): string {
  return [
    `${plural(r.linhas, 'texto', 'textos')} na planilha`,
    ...(r.porScript ? [`${plural(r.porScript, 'montado por script ou Recurso ficou', 'montados por script ou Recurso ficaram')} de fora`] : []),
    ...(r.ocultos ? [`${plural(r.ocultos, 'com valor oculto, que não pode ser mudado', 'com valor oculto, que não podem ser mudados')} por ela`] : []),
  ].join('; ');
}

export function resumoDaPlanilha(p: PlanilhaLida): string {
  const conflitos = p.mudancas.filter((m) => m.conflito).length; const avisos = p.mudancas.filter((m) => !m.conflito && m.avisos.length).length;
  return [
    p.mudancas.length ? plural(p.mudancas.length, 'texto novo', 'textos novos') : 'nenhum texto novo para aplicar',
    ...(conflitos ? [plural(conflitos, 'conflito', 'conflitos')] : []),
    ...(avisos ? [`${avisos} com aviso`] : []),
    ...(p.iguais ? [plural(p.iguais, 'já está igual no fluxo', 'já estão iguais no fluxo')] : []),
    ...(p.vazias ? [`${p.vazias} sem mudança`] : []),
  ].join(' · ');
}
