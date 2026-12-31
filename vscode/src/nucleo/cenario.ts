// A conversa do painel como cenário de um roteiro: que roteiros servem, o que perguntar e os textos.
// O plano (o que entra, as trocas e a conferência) é do blipflow (src/cenario.js). Não depende do VS Code.
import * as path from 'path';
import { PlanoCenario } from './api';
import { EstadoConversa } from './conversa';

const PROBLEMAS = new Set(['erro-script', 'bloco-inexistente', 'laco', 'max-passos']);

// Dá para gravar a conversa como está? Um cenário que termina com problema nunca passaria.
export const podeVirarCenario = (s: EstadoConversa): boolean => s.passos.length > 0 && !s.erro && !(s.fim && PROBLEMAS.has(s.fim.motivo));

export interface RoteiroPossivel { arquivo: string; nomes: string[]; semFluxo: boolean }

// Dos roteiros lidos, os que aceitam um cenário deste fluxo: têm a lista "cenarios" e são do mesmo fluxo ou
// não dizem qual é o deles. primeiro: o roteiro de onde a conversa veio, que fica no alto da lista.
export function roteirosPossiveis(lidos: { arquivo: string; texto: string }[], fluxo: string, primeiro?: string): RoteiroPossivel[] {
  const normal = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  const l: RoteiroPossivel[] = [];
  for (const { arquivo, texto } of lidos) {
    let r: any;
    try { r = JSON.parse(texto.replace(/^\uFEFF/, '')); } catch { continue; }
    if (!r || typeof r !== 'object' || !Array.isArray(r.cenarios)) continue;
    const semFluxo = !(typeof r.fluxo === 'string' && r.fluxo);
    if (!semFluxo && normal(path.resolve(path.dirname(arquivo), r.fluxo)) !== normal(fluxo)) continue;
    l.push({ arquivo, semFluxo, nomes: r.cenarios.map((c: any, i: number) => (c && typeof c.nome === 'string' && c.nome) || `cenário ${i + 1}`) });
  }
  const peso = (x: RoteiroPossivel) => (primeiro && normal(x.arquivo) === normal(primeiro) ? 0 : x.semFluxo ? 2 : 1);
  return l.sort((a, b) => peso(a) - peso(b) || a.arquivo.localeCompare(b.arquivo));
}

// O arquivo sugerido para um roteiro novo (fluxo-loja.json → fluxo-loja.roteiro.json, ao lado) e o nome que
// a pessoa escolheu com o final que o Test Explorer procura.
export const roteiroAoLado = (fluxo: string) => path.join(path.dirname(fluxo), `${path.basename(fluxo).replace(/(\.fluxo)?\.json$/i, '')}.roteiro.json`);
export const comFinalDeRoteiro = (arquivo: string) => (/\.roteiro\.json$/i.test(arquivo) ? arquivo : `${arquivo.replace(/\.json$/i, '')}.roteiro.json`);

// "CPF (resposta 2) e e-mail (resposta 3)": o que foi achado, sem o valor.
export function dadosAchados(plano: PlanoCenario): string {
  const l = [...new Set(plano.pessoais.map((p) => `${p.tipo} (${p.onde})`))];
  return l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}` : l[0] ?? '';
}

export function resumoDoPlano(plano: PlanoCenario): string {
  const partes = [`${plano.cenario.respostas.length} resposta(s) e ${plano.cenario.esperado.caminho.length} bloco(s)`];
  if (plano.pessoais.some((p) => p.troca)) partes.push('dados pessoais trocados por fictícios');
  if (plano.pessoais.some((p) => !p.troca)) partes.push('dados pessoais como foram digitados');
  if (plano.copias.some((c) => c.gravar)) partes.push('uma cópia dos Recursos vai junto');
  if (plano.segredos.length) partes.push('senha ou token trocado');
  if (plano.avisos.length) partes.push(`${plano.avisos.length} aviso(s) no painel Saída`);
  return partes.join('; ');
}
