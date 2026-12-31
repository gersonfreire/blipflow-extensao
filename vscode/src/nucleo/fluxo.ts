// Modelo da árvore do bot a partir do texto de um fluxo do Builder: blocos, ações, scripts, saídas,
// variáveis e Recursos, cada um com o caminho JSON do trecho (para ir até ele no arquivo). Não depende do VS Code.
import { api, Caminho, GrupoDeUsos } from './api';

const CAMPOS_ACOES = [['$enteringCustomActions', 'entrada'], ['$leavingCustomActions', 'saida']] as const;
const RE_RECURSO = /\{\{\s*resource\.([A-Za-z0-9_-]+)\s*\}\}/g;
const ehScript = (tipo: unknown) => tipo === 'ExecuteScript' || tipo === 'ExecuteScriptV2';

export interface InfoScript { v2: boolean; funcao: string; entradas: string[]; saida: string | null; linhas: number; recursos: string[] }
export interface NoAcao { id: string; titulo: string; tipo: string; momento: 'entrada' | 'saida'; indice: number; caminho: Caminho; script: InfoScript | null }
export interface NoSaida { tipo: 'condicao' | 'padrao'; indice: number; texto: string; destinoId: string | null; destinoTitulo: string | null; caminho: Caminho }
export interface NoBloco { id: string; titulo: string; inicial: boolean; esperaEntrada: boolean; caminho: Caminho; acoes: NoAcao[]; saidas: NoSaida[]; recursos: string[] }
export interface UsoRecurso { blocoId: string; bloco: string; acaoId: string | null; acao: string | null }
export interface NoRecurso { nome: string; usos: UsoRecurso[] }
export interface ScriptDoFluxo { bloco: NoBloco; acao: NoAcao }
export interface ModeloFluxo { envelope: boolean; blocos: NoBloco[]; scripts: ScriptDoFluxo[]; variaveis: GrupoDeUsos[]; recursos: NoRecurso[] }

// Teste barato para não abrir como fluxo todo JSON do workspace.
export function pareceFluxo(texto: string): boolean {
  return texto.includes('"$contentActions"');
}

const recursosDe = (texto: string) => {
  const nomes = new Set<string>();
  for (const m of texto.matchAll(RE_RECURSO)) nomes.add(m[1]);
  return [...nomes];
};

function textoCondicao(c: any): string {
  const origem = c.source === 'input' ? 'entrada' : c.variable || '?';
  const valores = Array.isArray(c.values) ? c.values.map((v: unknown) => JSON.stringify(v)).join(', ') : '';
  return `${origem} ${c.comparison || 'equals'}${valores ? ' ' + valores : ''}`;
}

// Monta o modelo da árvore. entrada: o texto do arquivo (com BOM, CRLF ou envelope, tanto faz).
export function modeloDoFluxo(texto: string): ModeloFluxo {
  const lido = api.lerFluxo({ texto });
  const fluxo = lido.fluxo;
  const prefixo: Caminho = lido.envelope ? ['flow'] : [];
  const titulos = new Map<string, string>();
  for (const [chave, b] of Object.entries(fluxo)) {
    if (b && typeof b === 'object' && Array.isArray((b as any).$contentActions)) {
      titulos.set(chave, (b as any).$title || chave);
      if ((b as any).id && (b as any).id !== chave) titulos.set((b as any).id, (b as any).$title || chave);
    }
  }
  const destino = (id: unknown) => (typeof id === 'string' ? titulos.get(id) ?? null : null);
  const blocos: NoBloco[] = [];
  const scripts: ScriptDoFluxo[] = [];
  const recursos = new Map<string, UsoRecurso[]>();
  const usa = (nome: string, uso: UsoRecurso) => {
    const lista = recursos.get(nome) || [];
    if (!lista.some((u) => u.blocoId === uso.blocoId && u.acaoId === uso.acaoId)) lista.push(uso);
    recursos.set(nome, lista);
  };
  for (const [chave, b] of Object.entries(fluxo) as [string, any][]) {
    if (!b || typeof b !== 'object' || !Array.isArray(b.$contentActions)) continue;
    const titulo = b.$title || chave;
    const no: NoBloco = {
      id: chave, titulo, inicial: !!b.root,
      esperaEntrada: b.$contentActions.some((a: any) => a && a.input && a.input.bypass === false),
      caminho: [...prefixo, chave], acoes: [], saidas: [], recursos: [],
    };
    for (const [campo, momento] of CAMPOS_ACOES) {
      (b[campo] || []).forEach((a: any, i: number) => {
        if (!a || typeof a !== 'object') return;
        const s = a.settings || {};
        const fonte = typeof s.source === 'string' ? s.source : '';
        const script: InfoScript | null = ehScript(a.type) ? {
          v2: a.type === 'ExecuteScriptV2', funcao: s.function || 'run',
          entradas: Array.isArray(s.inputVariables) ? s.inputVariables.map(String) : [],
          saida: typeof s.outputVariable === 'string' ? s.outputVariable : null,
          linhas: fonte ? fonte.split('\n').length : 0, recursos: recursosDe(fonte),
        } : null;
        const acao: NoAcao = { id: a.$id || `${campo}#${i}`, titulo: a.$title || a.type || 'ação', tipo: a.type || '?', momento, indice: i, caminho: [...prefixo, chave, campo, i], script };
        no.acoes.push(acao);
        if (script) scripts.push({ bloco: no, acao });
        for (const r of recursosDe(JSON.stringify(s))) usa(r, { blocoId: chave, bloco: titulo, acaoId: acao.id, acao: acao.titulo });
      });
    }
    for (const r of recursosDe(JSON.stringify(b.$contentActions))) usa(r, { blocoId: chave, bloco: titulo, acaoId: null, acao: null });
    (b.$conditionOutputs || []).forEach((o: any, i: number) => {
      const conds = Array.isArray(o && o.conditions) ? o.conditions : [];
      no.saidas.push({
        tipo: 'condicao', indice: i, texto: conds.length ? conds.map(textoCondicao).join(' e ') : '(sem condição)',
        destinoId: o && typeof o.stateId === 'string' ? o.stateId : null, destinoTitulo: destino(o && o.stateId), caminho: [...prefixo, chave, '$conditionOutputs', i],
      });
    });
    if (b.$defaultOutput) {
      no.saidas.push({ tipo: 'padrao', indice: -1, texto: 'padrão', destinoId: typeof b.$defaultOutput.stateId === 'string' ? b.$defaultOutput.stateId : null, destinoTitulo: destino(b.$defaultOutput.stateId), caminho: [...prefixo, chave, '$defaultOutput'] });
    }
    no.recursos = [...recursos.entries()].filter(([, us]) => us.some((u) => u.blocoId === chave)).map(([n]) => n);
    blocos.push(no);
  }
  const listaRecursos = [...recursos.entries()].map(([nome, usos]) => ({ nome, usos })).sort((a, b) => a.nome.localeCompare(b.nome));
  // Quem grava primeiro, depois quem lê, na ordem do fluxo.
  const variaveis = api.agruparUsos(api.usosDoFluxo(fluxo, { globais: lido.globais, prefixo }).usos)
    .map((v) => ({ ...v, usos: [...v.usos.filter((u) => u.acesso === 'grava'), ...v.usos.filter((u) => u.acesso === 'le')] }));
  return { envelope: lido.envelope, blocos, scripts, variaveis, recursos: listaRecursos };
}

// Procura a ação de script pela chave do bloco e pelo $id da ação.
export function acharScript(modelo: ModeloFluxo, blocoId: string, acaoId: string): ScriptDoFluxo | null {
  return modelo.scripts.find((s) => s.bloco.id === blocoId && s.acao.id === acaoId) || null;
}

// O código atual de uma ação de script no texto do fluxo (null se a ação não existe).
export function fonteDoScript(texto: string, blocoId: string, acaoId: string): string | null {
  const { fluxo } = api.lerFluxo({ texto });
  const b = fluxo[blocoId];
  if (!b) return null;
  for (const [campo] of CAMPOS_ACOES) {
    const a = (b[campo] || []).find((x: any) => x && x.$id === acaoId && ehScript(x.type));
    if (a) return typeof (a.settings && a.settings.source) === 'string' ? a.settings.source : '';
  }
  return null;
}
