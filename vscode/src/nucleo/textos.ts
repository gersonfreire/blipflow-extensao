// O resumo da tabela de textos (src/textos.js do blipflow faz a parte que lê, confere e troca).
import { TextoDoBot } from './api';

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function resumoDosTextos(itens: TextoDoBot[]): string {
  const avisos = itens.filter((x) => x.avisos.length).length; const fixos = itens.filter((x) => !x.editavel).length;
  return [
    `${plural(itens.length, 'texto', 'textos')} em ${plural(new Set(itens.map((x) => x.blocoId)).size, 'bloco', 'blocos')}`,
    ...(avisos ? [`${avisos} com aviso`] : []),
    ...(fixos ? [plural(fixos, 'montado por script ou Recurso', 'montados por script ou Recurso')] : []),
  ].join(' · ');
}
