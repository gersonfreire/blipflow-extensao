// Roteiros de conversa (*.roteiro.json) como testes: os cenários de um arquivo, com a linha de cada um,
// e as mensagens de falha de um cenário rodado. Não depende do VS Code.
import * as fs from 'fs';
import * as path from 'path';
import { api, CenarioRodado, CoberturaDosRoteiros, FonteDeGlobais, FonteDeRecursos } from './api';

export interface CenarioDoArquivo { indice: number; nome: string; linha: number; fimLinha: number }
export interface RoteiroDoArquivo { fluxo: string | null; cenarios: CenarioDoArquivo[] }

// Lê os cenários de um roteiro (lista "cenarios" ou o próprio arquivo como um cenário só). Linhas a partir de 0.
export function cenariosDoRoteiro(texto: string): RoteiroDoArquivo {
  const semBom = texto.replace(/^\uFEFF/, '');
  const r = JSON.parse(semBom);
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error('o roteiro deve ser um objeto JSON');
  const fluxo = typeof r.fluxo === 'string' && r.fluxo ? r.fluxo : null;
  if (!Array.isArray(r.cenarios)) {
    return { fluxo, cenarios: [{ indice: 0, nome: typeof r.nome === 'string' && r.nome ? r.nome : 'cenário 1', linha: 0, fimLinha: 0 }] };
  }
  const cenarios = r.cenarios.map((c: any, i: number) => {
    const p = api.localizar(semBom, ['cenarios', i]);
    return { indice: i, nome: c && typeof c.nome === 'string' && c.nome ? c.nome : `cenário ${i + 1}`, linha: p.linha - 1, fimLinha: p.fimLinha - 1 };
  });
  return { fluxo, cenarios };
}

// O que falhou num cenário, uma linha por item: o fim com problema e as verificações que não passaram.
export function falhasDoCenario(c: CenarioRodado): string[] {
  const l: string[] = [];
  if (!c.resultado.ok) l.push(`fim com problema (${c.resultado.fim.motivo}): ${c.resultado.fim.texto}`);
  for (const v of c.verificacoes) if (!v.ok) l.push(v.texto);
  return l;
}

// O que esperar de um cenário, em texto (para o painel Resultados do teste).
export function relatorioDoCenario(c: CenarioRodado): string {
  const l = [`${c.ok ? '✓' : '✗'} ${c.nome}  (respostas: ${api.respostasParaMostrar(c).map((x) => JSON.stringify(x)).join(', ') || 'nenhuma'})`];
  if (c.aberturaAutomatica) l.push(`! ${JSON.stringify(c.abertura)} acrescentado no começo: o roteiro é de antes da 0.4.1 e o bloco inicial só espera a primeira mensagem (ponha ${JSON.stringify(c.abertura)} em "respostas" ou "abertura" no roteiro).`);
  l.push('');
  l.push(api.relatorioConversa(c.resultado));
  l.push('', ...c.verificacoes.map((v) => `${v.ok ? '✓' : '✗'} ${v.texto}`));
  return l.join('\n');
}

// Os roteiros que testam um fluxo, entre os arquivos dados: os que dizem "fluxo" com o caminho dele e, dos
// que não dizem nenhum, o de mesmo nome na mesma pasta (loja.fluxo.json ou loja.json com loja.roteiro.json).
export function roteirosDoFluxo(arquivos: string[], fluxo: string): string[] {
  const mesmo = (a: string, b: string) => path.relative(a, b) === '';
  const nome = path.basename(fluxo).replace(/(\.fluxo)?\.json$/i, '');
  const vizinho = path.join(path.dirname(fluxo), `${nome}.roteiro.json`);
  const vistos = new Set<string>();
  return arquivos.filter((a) => {
    if (vistos.has(path.resolve(a))) return false;
    vistos.add(path.resolve(a));
    try {
      const r = JSON.parse(fs.readFileSync(a, 'utf8').replace(/^\uFEFF/, ''));
      if (!r || typeof r !== 'object') return false;
      return typeof r.fluxo === 'string' && r.fluxo ? mesmo(path.resolve(path.dirname(a), r.fluxo), fluxo) : mesmo(a, vizinho);
    } catch { return false; }
  }).sort();
}

// A cobertura em uma linha, para a barra do desenho: o percentual, de quantos cenários e o que não rodou.
export function resumoDaMedicao(m: CoberturaDosRoteiros): string {
  const cenarios = m.roteiros.flatMap((r) => (r.resultado ? r.resultado.cenarios : []));
  const falhas = cenarios.filter((c) => !c.ok).length;
  const erros = m.roteiros.filter((r) => r.erro).length;
  return [api.resumoCobertura(m.cobertura), `${cenarios.length} cenário(s) de ${m.roteiros.length} roteiro(s)`,
    ...(falhas ? [`${falhas} com falha`] : []), ...(erros ? [`${erros} roteiro(s) não rodaram`] : [])].join(' · ');
}

// Pasta de Recursos de um fluxo: recursos/ ao lado dele ou uma pasta acima (o formato do recursos pull).
export function lugaresDeRecursos(arquivoDoFluxo: string): string[] {
  const dir = path.dirname(arquivoDoFluxo);
  return [dir, path.dirname(dir)].map((base) => path.join(base, 'recursos'));
}
export function pastaDeRecursos(arquivoDoFluxo: string): string | null {
  for (const p of lugaresDeRecursos(arquivoDoFluxo)) {
    try { if (fs.statSync(p).isDirectory()) return p; } catch { /* não existe */ }
  }
  return null;
}

export interface ConfigCenario { nome: string; fluxo: string | null; respostas: string[]; recursos?: FonteDeRecursos; acoesGlobais?: FonteDeGlobais; http: unknown[]; variaveis: Record<string, unknown>; contato?: Record<string, unknown>; config?: Record<string, unknown>; segredos?: Record<string, unknown>; inicio?: string; maxPassos?: number }

// O que um cenário passa para o simulador, com os caminhos já resolvidos a partir da pasta do roteiro,
// para abrir o cenário no painel de conversa. Diferença do rodarRoteiro: se o cenário tem "recursos"
// próprios, eles valem no lugar dos do roteiro (o painel recebe uma fonte só).
export function configDoCenario(arquivo: string, indice: number): ConfigCenario {
  const base = path.dirname(path.resolve(arquivo));
  const r = JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, ''));
  const lista = Array.isArray(r.cenarios) ? r.cenarios : [r];
  const c = lista[indice];
  if (!c) throw new Error(`o roteiro não tem o cenário ${indice + 1}`);
  const proprio = c !== r;
  const caminho = (x: unknown): unknown => (typeof x === 'string' && x ? path.resolve(base, x) : Array.isArray(x) ? x.map(caminho) : x);
  const http = (x: unknown): unknown[] => {
    if (!x) return [];
    if (Array.isArray(x)) return x;
    const lido = JSON.parse(fs.readFileSync(path.resolve(base, String(x)), 'utf8').replace(/^\uFEFF/, ''));
    if (!Array.isArray(lido)) throw new Error(`${x}: o arquivo de respostas HTTP deve ter uma lista`);
    return lido;
  };
  const recursos = proprio && c.recursos !== undefined ? c.recursos : r.recursos;
  const globais = proprio && c.acoesGlobais !== undefined ? c.acoesGlobais : r.acoesGlobais;
  const soma = (k: 'contato' | 'config' | 'segredos'): Record<string, unknown> => ({ ...(r[k] || {}), ...(proprio ? c[k] || {} : {}) });
  const extras = { ...((r.contato || {}).extras || {}), ...(proprio ? (c.contato || {}).extras || {} : {}) };
  return {
    nome: c.nome || `cenário ${indice + 1}`,
    fluxo: typeof r.fluxo === 'string' && r.fluxo ? path.resolve(base, r.fluxo) : null,
    respostas: Array.isArray(c.respostas) ? c.respostas.map(String) : [],
    recursos: recursos === undefined ? undefined : (caminho(recursos) as FonteDeRecursos),
    acoesGlobais: globais === undefined ? undefined : (caminho(globais) as FonteDeGlobais),
    http: [...(proprio ? http(c.http) : []), ...http(r.http)],
    variaveis: { ...(r.variaveis || {}), ...(proprio ? c.variaveis || {} : {}) },
    contato: { ...soma('contato'), extras }, config: soma('config'), segredos: soma('segredos'),
    inicio: c.inicio || r.inicio,
    maxPassos: c.maxPassos || r.maxPassos,
  };
}
