// Árvore do bot na barra lateral: blocos (com ações e saídas), scripts, variáveis e Recursos do fluxo aberto.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { modeloDoFluxo, ModeloFluxo, NoBloco, NoAcao, NoSaida, NoRecurso, UsoRecurso, resumoDaAcao, Caminho, GrupoDeUsos, UsoVariavel } from './nucleo';

export type Item =
  | { tipo: 'grupo'; grupo: 'blocos' | 'scripts' | 'variaveis' | 'recursos' }
  | { tipo: 'bloco'; bloco: NoBloco }
  | { tipo: 'acao'; bloco: NoBloco; acao: NoAcao; naLista?: boolean }
  | { tipo: 'saida'; bloco: NoBloco; saida: NoSaida }
  | { tipo: 'variavel'; variavel: GrupoDeUsos }
  | { tipo: 'usoVariavel'; variavel: GrupoDeUsos; uso: UsoVariavel; indice: number }
  | { tipo: 'recurso'; recurso: NoRecurso }
  | { tipo: 'uso'; recurso: NoRecurso; uso: UsoRecurso };

const NOMES_GRUPO = { blocos: 'Blocos', scripts: 'Scripts', variaveis: 'Variáveis', recursos: 'Recursos' };

export class Arvore implements vscode.TreeDataProvider<Item> {
  private readonly emissor = new vscode.EventEmitter<Item | undefined>();
  readonly onDidChangeTreeData = this.emissor.event;
  uri: vscode.Uri | null = null;
  modelo: ModeloFluxo | null = null;
  erro: string | null = null;
  view: vscode.TreeView<Item> | null = null;
  private readonly grupos: Record<string, Item> = { blocos: { tipo: 'grupo', grupo: 'blocos' }, scripts: { tipo: 'grupo', grupo: 'scripts' }, variaveis: { tipo: 'grupo', grupo: 'variaveis' }, recursos: { tipo: 'grupo', grupo: 'recursos' } };

  // Quem guarda a lista de fluxos abertos (abertos.ts), ligado na ativação.
  aoMostrar: (uri: vscode.Uri) => void = () => undefined;
  aoLimpar: () => void = () => undefined;

  // Mostra o fluxo de um documento aberto.
  mostrar(doc: vscode.TextDocument): void {
    this.uri = doc.uri;
    this.recalcular(doc.getText());
    this.aoMostrar(doc.uri);
  }

  // Recalcula a partir do texto atual (o do editor, salvo ou não). Com JSON inválido, mantém a última
  // árvore boa e avisa na mensagem da visão.
  recalcular(texto: string): void {
    try { this.modelo = modeloDoFluxo(texto); this.erro = null; } catch (e) { this.erro = (e as Error).message; }
    if (this.view) {
      this.view.description = this.uri ? path.basename(this.uri.fsPath) : undefined;
      this.view.message = this.erro ? `O JSON do fluxo está inválido; a árvore mostra a última versão lida. ${this.erro}` : undefined;
    }
    vscode.commands.executeCommand('setContext', 'blipflow.temFluxo', !!this.uri);
    this.emissor.fire(undefined);
  }

  limpar(): void { this.aoLimpar(); this.uri = null; this.modelo = null; this.erro = null; if (this.view) { this.view.description = undefined; this.view.message = undefined; } vscode.commands.executeCommand('setContext', 'blipflow.temFluxo', false); this.emissor.fire(undefined); }

  blocoPorId(id: string | null): NoBloco | null {
    if (!id || !this.modelo) return null;
    return this.modelo.blocos.find((b) => b.id === id) || null;
  }

  getParent(item: Item): Item | undefined {
    if (item.tipo === 'bloco') return this.grupos.blocos;
    if (item.tipo === 'saida' || (item.tipo === 'acao' && !item.naLista)) return { tipo: 'bloco', bloco: item.bloco };
    if (item.tipo === 'acao') return this.grupos.scripts;
    if (item.tipo === 'variavel') return this.grupos.variaveis;
    if (item.tipo === 'usoVariavel') return { tipo: 'variavel', variavel: item.variavel };
    if (item.tipo === 'recurso') return this.grupos.recursos;
    if (item.tipo === 'uso') return { tipo: 'recurso', recurso: item.recurso };
    return undefined;
  }

  getChildren(item?: Item): Item[] {
    const m = this.modelo;
    if (!m) return [];
    if (!item) return [this.grupos.blocos, this.grupos.scripts, this.grupos.variaveis, this.grupos.recursos];
    switch (item.tipo) {
      case 'grupo':
        if (item.grupo === 'blocos') return m.blocos.map((bloco) => ({ tipo: 'bloco', bloco }));
        if (item.grupo === 'scripts') return m.scripts.map((s) => ({ tipo: 'acao', bloco: s.bloco, acao: s.acao, naLista: true }));
        if (item.grupo === 'variaveis') return m.variaveis.map((variavel) => ({ tipo: 'variavel', variavel }));
        return m.recursos.map((recurso) => ({ tipo: 'recurso', recurso }));
      case 'bloco':
        return [
          ...item.bloco.acoes.map((acao): Item => ({ tipo: 'acao', bloco: item.bloco, acao })),
          ...item.bloco.saidas.map((saida): Item => ({ tipo: 'saida', bloco: item.bloco, saida })),
        ];
      case 'variavel':
        return item.variavel.usos.map((uso, indice) => ({ tipo: 'usoVariavel', variavel: item.variavel, uso, indice }));
      case 'recurso':
        return item.recurso.usos.map((uso) => ({ tipo: 'uso', recurso: item.recurso, uso }));
      default:
        return [];
    }
  }

  getTreeItem(item: Item): vscode.TreeItem {
    const m = this.modelo!;
    const sem = vscode.TreeItemCollapsibleState.None;
    switch (item.tipo) {
      case 'grupo': {
        const n = m[item.grupo].length;
        const t = new vscode.TreeItem(`${NOMES_GRUPO[item.grupo]} (${n})`, item.grupo === 'recursos' || item.grupo === 'variaveis' ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.Expanded);
        t.id = `grupo:${item.grupo}`;
        t.contextValue = 'grupo';
        return t;
      }
      case 'bloco': {
        const b = item.bloco;
        const filhos = b.acoes.length + b.saidas.length;
        const t = new vscode.TreeItem(b.titulo, filhos ? vscode.TreeItemCollapsibleState.Collapsed : sem);
        t.id = `bloco:${b.id}`;
        t.description = [b.inicial ? 'inicial' : '', b.esperaEntrada ? 'espera resposta' : ''].filter(Boolean).join(' · ') || undefined;
        t.iconPath = new vscode.ThemeIcon(b.inicial ? 'debug-start' : b.esperaEntrada ? 'comment-discussion' : 'symbol-class');
        t.tooltip = `${b.titulo}\n${b.acoes.length} ação(ões), ${b.saidas.length} saída(s)${b.recursos.length ? `\nRecursos: ${b.recursos.join(', ')}` : ''}`;
        t.contextValue = 'bloco';
        t.command = { command: 'blipflow.irPara', title: 'Ir para o bloco', arguments: [item] };
        return t;
      }
      case 'acao': {
        const { acao, bloco } = item;
        const t = new vscode.TreeItem(acao.titulo, sem);
        t.id = `${item.naLista ? 'lista' : 'acao'}:${bloco.id}:${acao.id}`;
        const momento = acao.momento === 'entrada' ? 'ao entrar' : 'ao sair';
        if (acao.script) {
          const versao = acao.script.v2 ? 'Script 2.0' : 'Script';
          t.description = item.naLista ? `${bloco.titulo} · ${versao}` : `${momento} · ${versao}`;
          t.iconPath = new vscode.ThemeIcon(acao.script.v2 ? 'symbol-event' : 'symbol-method');
          t.tooltip = `${acao.titulo} (${bloco.titulo})\n${resumoDaAcao(acao.script)}\n${acao.script.linhas} linha(s)${acao.script.recursos.length ? ` · Recursos: ${acao.script.recursos.join(', ')}` : ''}\nClique para editar como arquivo .js; ao salvar, o código volta para o fluxo.`;
          t.contextValue = 'script';
          t.command = { command: 'blipflow.abrirScript', title: 'Abrir script', arguments: [item] };
        } else {
          t.description = `${momento} · ${acao.tipo}`;
          t.iconPath = new vscode.ThemeIcon('gear');
          t.contextValue = 'acao';
          t.command = { command: 'blipflow.irPara', title: 'Ir para a ação', arguments: [item] };
        }
        return t;
      }
      case 'saida': {
        const s = item.saida;
        const t = new vscode.TreeItem(s.texto, sem);
        t.id = `saida:${item.bloco.id}:${s.tipo}:${s.indice}`;
        t.description = `→ ${s.destinoTitulo ?? (s.destinoId ? `${s.destinoId} (não existe)` : 'sem destino')}`;
        t.iconPath = new vscode.ThemeIcon(s.tipo === 'padrao' ? 'arrow-small-right' : 'git-compare');
        t.contextValue = 'saida';
        t.command = { command: 'blipflow.irPara', title: 'Ir para a saída', arguments: [item] };
        return t;
      }
      case 'variavel': {
        const v = item.variavel;
        const t = new vscode.TreeItem(v.nome, vscode.TreeItemCollapsibleState.Collapsed);
        t.id = `variavel:${v.nome}`;
        t.description = `${v.gravam} grava${v.gravam === 1 ? '' : 'm'} · ${v.leem} ${v.leem === 1 ? 'lê' : 'leem'}`;
        t.iconPath = new vscode.ThemeIcon('symbol-variable');
        t.tooltip = `{{${v.nome}}}\n${v.usos.length} uso(s) neste fluxo. Botão direito: renomear em todos os usos.`;
        t.contextValue = 'variavel';
        return t;
      }
      case 'usoVariavel': {
        const u = item.uso;
        const t = new vscode.TreeItem(u.onde, sem);
        t.id = `usoVariavel:${item.variavel.nome}:${item.indice}`;
        t.description = `${u.acesso === 'grava' ? 'grava' : 'lê'} · ${u.bloco ?? ''}`;
        t.iconPath = new vscode.ThemeIcon(u.acesso === 'grava' ? 'edit' : 'eye');
        t.tooltip = u.trecho;
        t.contextValue = 'usoVariavel';
        t.command = { command: 'blipflow.irPara', title: 'Ir para o uso', arguments: [item] };
        return t;
      }
      case 'recurso': {
        const r = item.recurso;
        const t = new vscode.TreeItem(r.nome, vscode.TreeItemCollapsibleState.Collapsed);
        t.id = `recurso:${r.nome}`;
        t.description = `${r.usos.length} uso(s)`;
        t.iconPath = new vscode.ThemeIcon('database');
        const arquivo = this.arquivoDoRecurso(r.nome);
        t.tooltip = arquivo ? `{{resource.${r.nome}}}\n${arquivo}` : `{{resource.${r.nome}}}\nNenhum arquivo recursos/${r.nome}.json ou .txt perto do fluxo.`;
        t.contextValue = 'recurso';
        if (arquivo) t.command = { command: 'vscode.open', title: 'Abrir Recurso', arguments: [vscode.Uri.file(arquivo)] };
        return t;
      }
      case 'uso': {
        const u = item.uso;
        const t = new vscode.TreeItem(u.acao ?? 'mensagens', sem);
        t.id = `uso:${item.recurso.nome}:${u.blocoId}:${u.acaoId ?? ''}`;
        t.description = u.bloco;
        t.iconPath = new vscode.ThemeIcon(u.acaoId ? 'symbol-method' : 'comment');
        t.command = { command: 'blipflow.irPara', title: 'Ir para o uso', arguments: [item] };
        return t;
      }
    }
  }

  // Arquivo do Recurso numa pasta recursos/ ao lado do fluxo ou uma acima (o formato do recursos pull).
  arquivoDoRecurso(nome: string): string | null {
    if (!this.uri || this.uri.scheme !== 'file') return null;
    const dir = path.dirname(this.uri.fsPath);
    for (const base of [dir, path.dirname(dir)]) {
      for (const ext of ['.json', '.txt']) {
        const f = path.join(base, 'recursos', nome + ext);
        if (fs.existsSync(f)) return f;
      }
    }
    return null;
  }
}

// O caminho JSON para onde cada item leva no arquivo do fluxo.
export function caminhoDoItem(item: Item, modelo: ModeloFluxo | null): Caminho | null {
  switch (item.tipo) {
    case 'bloco': return [...item.bloco.caminho, '$title'];
    case 'acao': return [...item.acao.caminho, '$title'];
    case 'saida': return item.saida.caminho;
    case 'usoVariavel': return item.uso.caminho;
    case 'uso': {
      const b = modelo && modelo.blocos.find((x) => x.id === item.uso.blocoId);
      if (!b) return null;
      const a = item.uso.acaoId ? b.acoes.find((x) => x.id === item.uso.acaoId) : null;
      return a ? [...a.caminho, 'settings'] : [...b.caminho, '$contentActions'];
    }
    default: return null;
  }
}
