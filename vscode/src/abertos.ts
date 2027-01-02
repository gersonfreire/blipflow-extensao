// Visão Abertos: o que a pessoa está usando agora. Abre um roteador com o fluxo de cada bot que ele atende, uma pasta de
// fluxos ou um fluxo; vários ao mesmo tempo, e cada um se fecha sozinho. Fechar não apaga arquivo nenhum.
import * as vscode from 'vscode';
import * as path from 'path';
import { ListaDeAbertos, RoteadorAberto, BotDoRoteador, conteudoDaPasta, botDoArquivo } from './nucleo';
import { Conexao, AcessoAoBot } from './conexao';

const GUARDADO = 'blipflow.abertos';
const SEM_ACESSO = { 'sem-cadastro': 'não está no bots.json', 'sem-chave': 'sem chave no cofre', prd: 'PRD: não é baixado' } as const;

export type NoAberto =
  | { tipo: 'roteador'; r: RoteadorAberto }
  | { tipo: 'bot'; r: RoteadorAberto; b: BotDoRoteador; acesso: AcessoAoBot }
  | { tipo: 'sem-acesso'; r: RoteadorAberto; itens: { b: BotDoRoteador; acesso: AcessoAoBot }[] }
  | { tipo: 'bot-sem-acesso'; r: RoteadorAberto; b: BotDoRoteador; acesso: AcessoAoBot }
  | { tipo: 'pasta'; raiz: string; pasta: string }
  | { tipo: 'arquivo'; raiz: string; arquivo: string }
  | { tipo: 'fluxo'; arquivo: string };

// O que só a extensão sabe fazer: mostrar um fluxo, e fechar as abas e os painéis dos que saíram da lista.
export interface AcoesDosAbertos {
  mostrarFluxo(uri: vscode.Uri): Promise<void>;
  emUso(): vscode.Uri | null;
  // Fecha as abas e os painéis dos fluxos que saíram; devolve os que a pessoa preferiu manter (alterações por salvar).
  fechar(saiu: (arquivo: string) => boolean): Promise<string[]>;
}

export class Abertos implements vscode.TreeDataProvider<NoAberto> {
  private readonly emissor = new vscode.EventEmitter<NoAberto | undefined>();
  readonly onDidChangeTreeData = this.emissor.event;
  readonly lista: ListaDeAbertos;
  // Fechando várias abas, o editor passa por outras: elas não entram na lista de novo.
  private fechando = false;

  constructor(private readonly ctx: vscode.ExtensionContext, private readonly conexao: Conexao, private readonly acoes: AcoesDosAbertos) {
    this.lista = new ListaDeAbertos(ctx.workspaceState.get(GUARDADO));
    conexao.roteadorAberto = (id) => this.lista.roteadorDoBot(id);
    conexao.foiAbertoComoRoteador = (id) => this.lista.ehRoteador(id);
    this.marcar();
  }

  private marcar(): void { vscode.commands.executeCommand('setContext', 'blipflow.temAbertos', !this.lista.vazia); }
  atualizar(): void { this.emissor.fire(undefined); }
  private async guardar(): Promise<void> {
    this.marcar();
    this.atualizar();
    await this.ctx.workspaceState.update(GUARDADO, this.lista.estado());
  }

  // ---- árvore ----
  async getChildren(no?: NoAberto): Promise<NoAberto[]> {
    if (!no) {
      return [
        ...this.lista.roteadores.map((r): NoAberto => ({ tipo: 'roteador', r })),
        ...this.lista.pastas.map((p): NoAberto => ({ tipo: 'pasta', raiz: p.pasta, pasta: p.pasta })),
        ...this.lista.fluxos.map((arquivo): NoAberto => ({ tipo: 'fluxo', arquivo })),
      ];
    }
    if (no.tipo === 'roteador') {
      const com: NoAberto[] = []; const sem: { b: BotDoRoteador; acesso: AcessoAoBot }[] = [];
      for (const b of no.r.bots.filter((x) => !x.fechado)) {
        const acesso = await this.conexao.acessoAoBot(b.id);
        if (acesso.estado === 'pronto' || b.arquivo) com.push({ tipo: 'bot', r: no.r, b, acesso }); else sem.push({ b, acesso });
      }
      return sem.length ? [...com, { tipo: 'sem-acesso', r: no.r, itens: sem }] : com;
    }
    if (no.tipo === 'sem-acesso') return no.itens.map((x): NoAberto => ({ tipo: 'bot-sem-acesso', r: no.r, ...x }));
    if (no.tipo === 'pasta') {
      const c = conteudoDaPasta(no.pasta, this.lista.pastas.find((p) => p.pasta === no.raiz)?.fechados);
      return [...c.pastas.map((pasta): NoAberto => ({ tipo: 'pasta', raiz: no.raiz, pasta })), ...c.fluxos.map((arquivo): NoAberto => ({ tipo: 'arquivo', raiz: no.raiz, arquivo }))];
    }
    return [];
  }

  getTreeItem(no: NoAberto): vscode.TreeItem {
    const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState;
    const mostrar = { command: 'blipflow.abertos.mostrar', title: 'Mostrar o fluxo', arguments: [no] };
    const emUso = (arquivo: string | null) => !!arquivo && this.acoes.emUso()?.fsPath.toLowerCase() === vscode.Uri.file(arquivo).fsPath.toLowerCase();
    const item = (rotulo: string, estado: vscode.TreeItemCollapsibleState, o: Partial<vscode.TreeItem>) => Object.assign(new vscode.TreeItem(rotulo, estado), o);
    const icone = (nome: string) => new vscode.ThemeIcon(nome);
    switch (no.tipo) {
      case 'roteador': {
        const vivos = no.r.bots.filter((b) => !b.fechado); const baixados = vivos.filter((b) => b.arquivo).length; const fechados = no.r.bots.length - vivos.length;
        return item(no.r.nome, Expanded, {
          id: `roteador:${no.r.raiz}:${no.r.id}`, contextValue: 'aberto.roteador', iconPath: icone('type-hierarchy-sub'),
          description: `roteador · ${baixados} de ${vivos.length} baixado${vivos.length === 1 ? '' : 's'}${fechados ? ` · ${fechados} fechado${fechados === 1 ? '' : 's'}` : ''}`,
          tooltip: `${no.r.nome} (${no.r.id})\nFluxos em ${path.join(no.r.raiz, 'fluxos-baixados')}`,
        });
      }
      case 'bot': {
        const servicos = no.b.servicos.join(', ');
        return item(no.acesso.nome ?? no.b.titulo, None, {
          id: `bot:${no.r.raiz}:${no.r.id}:${no.b.id}`, contextValue: no.b.arquivo ? 'aberto.bot.baixado' : 'aberto.bot.pendente',
          description: [no.b.padrao ? 'padrão' : '', servicos, no.b.arquivo ? '' : 'não baixado'].filter(Boolean).join(' · '),
          iconPath: icone(emUso(no.b.arquivo) ? 'eye' : no.b.arquivo ? 'file-code' : 'cloud-download'),
          tooltip: `${no.b.titulo} (${no.b.id})\n${no.b.servicos.length === 1 ? 'Serviço' : 'Serviços'}: ${servicos}\n${no.b.arquivo ?? 'Clique para baixar o fluxo e abrir.'}`, command: mostrar,
        });
      }
      case 'sem-acesso':
        return item(`Sem acesso (${no.itens.length})`, Collapsed, { id: `sem-acesso:${no.r.raiz}:${no.r.id}`, contextValue: 'aberto.semAcesso', iconPath: icone('circle-slash'), tooltip: 'Bots que o roteador atende e a extensão não pode baixar: faltam no bots.json, não têm chave no cofre ou são PRD.' });
      case 'bot-sem-acesso':
        return item(no.acesso.nome ?? no.b.titulo, None, {
          id: `bot:${no.r.raiz}:${no.r.id}:${no.b.id}`, contextValue: 'aberto.botSemAcesso', iconPath: icone('circle-slash'),
          description: `${no.b.servicos.join(', ')} · ${no.acesso.estado === 'pronto' ? '' : SEM_ACESSO[no.acesso.estado]}`, tooltip: `${no.b.titulo}\nid: ${no.b.id}`,
        });
      case 'pasta': {
        const topo = no.pasta === no.raiz;
        return item(path.basename(no.pasta), topo ? Expanded : Collapsed, { id: `pasta:${no.raiz}:${no.pasta}`, contextValue: topo ? 'aberto.pasta' : 'aberto.subpasta', iconPath: vscode.ThemeIcon.Folder, description: topo ? 'pasta' : undefined, tooltip: no.pasta });
      }
      default:
        return item(path.basename(no.arquivo), None, {
          id: `${no.tipo}:${no.tipo === 'arquivo' ? no.raiz : ''}:${no.arquivo}`, contextValue: `aberto.${no.tipo}`, tooltip: no.arquivo, command: mostrar,
          iconPath: icone(emUso(no.arquivo) ? 'eye' : 'file-code'), description: emUso(no.arquivo) ? 'na árvore' : undefined,
        });
    }
  }

  // ---- abrir ----
  // Um fluxo que passou a ser o da árvore, por qualquer caminho (Explorador, Baixar do bot, Abrir fluxo).
  registrar(uri: vscode.Uri): void {
    if (uri.scheme !== 'file' || this.fechando) return;
    if (this.lista.registrar(uri.fsPath)) this.guardar(); else this.atualizar();
  }

  // Lê os serviços do roteador e baixa o fluxo de cada bot que a pessoa pode ler. baixar: 'todos' ou 'nenhum', sem perguntar.
  async abrirRoteador(alvo?: Parameters<Conexao['lerRoteador']>[0], o: { pasta?: string; baixar?: 'todos' | 'nenhum' } = {}): Promise<RoteadorAberto | undefined> {
    const lido = await this.conexao.lerRoteador(alvo, { pasta: o.pasta });
    if (!lido) return undefined;
    const r = this.lista.abrirRoteador(lido);
    await this.guardar();
    const prontos = await this.comAcesso(r);
    if (!prontos.length) {
      vscode.window.showWarningMessage(`Blipflow: ${r.nome} atende ${r.bots.length} bot(s), mas nenhum está no bots.json com chave no cofre. Eles estão em "Sem acesso", na visão Abertos.`);
      return r;
    }
    const quais = o.baixar ?? (await this.conexao.escolher([
      { label: `Baixar os ${prontos.length} fluxos agora`, description: 'com os Recursos que cada um usa', detail: prontos.length < r.bots.length ? `Os outros ${r.bots.length - prontos.length} ficam em "Sem acesso": não estão no bots.json ou não têm chave.` : undefined, valor: 'todos' as const },
      { label: 'Só listar', description: 'cada fluxo é baixado quando você clicar nele', detail: undefined, valor: 'nenhum' as const },
    ], { placeHolder: `${r.nome} atende ${r.bots.length} bots` }))?.valor ?? 'nenhum';
    if (quais === 'todos') await this.baixarDoRoteador(r, prontos);
    const padrao = r.bots.find((b) => b.padrao && b.arquivo);
    if (padrao) await this.acoes.mostrarFluxo(vscode.Uri.file(padrao.arquivo!));
    return r;
  }

  private async comAcesso(r: RoteadorAberto): Promise<BotDoRoteador[]> {
    const l: BotDoRoteador[] = [];
    for (const b of r.bots) if (!b.fechado && (await this.conexao.acessoAoBot(b.id)).estado === 'pronto') l.push(b);
    return l;
  }
  private async baixarDoRoteador(r: RoteadorAberto, bots: BotDoRoteador[]): Promise<void> {
    const antes = this.copia();
    await this.conexao.baixarDoRoteador(r, bots.map((b) => b.id), (id, arquivo) => { this.lista.baixado(r.raiz, id, arquivo); this.atualizar(); });
    await this.tirar(antes); // a aba do arquivo anterior de cada bot
  }

  async abrirPasta(pasta?: vscode.Uri): Promise<void> {
    const p = pasta ?? (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, title: 'Pasta com os fluxos', openLabel: 'Abrir pasta de fluxos' }))?.[0];
    if (!p) return;
    this.lista.abrirPasta(p.fsPath);
    await this.guardar();
    const c = conteudoDaPasta(p.fsPath);
    if (!c.fluxos.length && !c.pastas.length) vscode.window.showWarningMessage(`Blipflow: não achei fluxo do Builder (.json) em ${path.basename(p.fsPath)}.`);
  }

  async mostrar(no: NoAberto): Promise<void> {
    if (no.tipo === 'bot') {
      if (!no.b.arquivo) await this.baixarDoRoteador(no.r, [no.b]);
      const arquivo = this.lista.roteadores.find((r) => r.id === no.r.id && r.raiz === no.r.raiz)?.bots.find((b) => b.id === no.b.id)?.arquivo;
      if (arquivo) await this.acoes.mostrarFluxo(vscode.Uri.file(arquivo));
    } else if (no.tipo === 'arquivo' || no.tipo === 'fluxo') await this.acoes.mostrarFluxo(vscode.Uri.file(no.arquivo));
  }

  // ---- baixar de novo ----
  // O fluxo novo vai para um arquivo novo quando mudou: o anterior, com o que a pessoa editou, continua no disco.
  async baixarDeNovo(no: NoAberto): Promise<void> {
    if (no.tipo === 'roteador') {
      const lido = await this.conexao.lerRoteador(no.r.nome, { pasta: no.r.raiz });
      if (!lido) return;
      const r = this.lista.abrirRoteador(lido, false);
      await this.baixarDoRoteador(r, await this.comAcesso(r));
      return;
    }
    if (no.tipo === 'bot') { await this.baixarDoRoteador(no.r, [no.b]); await this.mostrar(no); return; }
    if (no.tipo !== 'arquivo' && no.tipo !== 'fluxo') return;
    const r = await this.conexao.prepararConversa(botDoArquivo(no.arquivo, this.conexao.lerBots().bots) ?? undefined);
    if (!r) return;
    const mudou = path.resolve(r.arquivo).toLowerCase() !== path.resolve(no.arquivo).toLowerCase();
    if (no.tipo === 'fluxo' && mudou) { const antes = this.copia(); this.lista.trocar(no.arquivo, r.arquivo); await this.tirar(antes); }
    await this.acoes.mostrarFluxo(vscode.Uri.file(r.arquivo));
    vscode.window.showInformationMessage(mudou ? `Blipflow: baixado em ${path.basename(r.arquivo)}. O arquivo anterior continua na pasta.` : 'Blipflow: o fluxo já era igual ao do bot.');
  }

  // ---- fechar ----
  async fechar(no: NoAberto): Promise<void> {
    const antes = this.copia();
    if (no.tipo === 'roteador') this.lista.fecharRoteador(no.r.id, no.r.raiz);
    else if (no.tipo === 'bot' || no.tipo === 'bot-sem-acesso') this.lista.fecharBot(no.r.id, no.r.raiz, no.b.id);
    else if (no.tipo === 'sem-acesso') no.itens.forEach((x) => this.lista.fecharBot(no.r.id, no.r.raiz, x.b.id));
    else if (no.tipo === 'pasta') { if (no.pasta === no.raiz) this.lista.fecharPasta(no.pasta); else this.lista.fecharNaPasta(no.raiz, no.pasta); } else if (no.tipo === 'arquivo') this.lista.fecharNaPasta(no.raiz, no.arquivo);
    else this.lista.fecharFluxo(no.arquivo);
    await this.tirar(antes, true);
  }
  // O fluxo que está na árvore, de onde quer que ele tenha vindo.
  async fecharFluxo(uri: vscode.Uri): Promise<void> {
    const antes = this.copia();
    this.lista.registrar(uri.fsPath);
    antes.registrar(uri.fsPath);
    this.lista.fecharArquivo(uri.fsPath);
    await this.tirar(antes, true);
  }
  async fecharTodos(): Promise<void> { const antes = this.copia(); this.lista.fecharTudo(); await this.tirar(antes, true); }
  private copia(): ListaDeAbertos { return new ListaDeAbertos(this.lista.estado(), () => true); }
  // Fecha o que estava na lista e não está mais. Um fluxo que a pessoa não quis fechar volta para ela.
  private async tirar(antes: ListaDeAbertos, avisar = false): Promise<void> {
    this.fechando = true;
    try { (await this.acoes.fechar((f) => antes.contem(f) && !this.lista.contem(f))).forEach((f) => this.lista.registrar(f)); } finally { this.fechando = false; }
    await this.guardar();
    this.conexao.atualizar();
    if (avisar) vscode.window.setStatusBarMessage('Blipflow: fechado. Nenhum arquivo foi apagado.', 4000);
  }
}
