// Visão Abertos: o que a pessoa está usando agora. Abre um roteador com o fluxo de cada bot que ele atende, uma pasta de
// fluxos ou um fluxo; vários ao mesmo tempo, e cada um se fecha sozinho. Fechar não apaga arquivo nenhum.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ListaDeAbertos, RoteadorAberto, BotDoRoteador, TesteDoFluxo, api, conteudoDaPasta, botDoArquivo, testarFluxo } from './nucleo';
import { entradaDe } from './util';
import { PADRAO, IGNORAR } from './roteiros';
import { Conexao, AcessoAoBot } from './conexao';

const GUARDADO = 'blipflow.abertos';
// Os roteadores que a pessoa fechou: não voltam sozinhos.
const FECHADOS = 'blipflow.roteadoresFechados';
const SEM_ACESSO = { 'sem-cadastro': 'não está no bots.json', 'sem-chave': 'sem chave no cofre', prd: 'PRD: não é baixado' } as const;

export type NoAberto =
  | { tipo: 'roteador'; r: RoteadorAberto }
  | { tipo: 'roteador-conhecido'; nome: string; id: string; ambiente: string }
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
  // Abre a conversa simulada com um fluxo. titulo: por onde ela começou.
  conversar(uri: vscode.Uri, titulo: string): Promise<unknown>;
  // Fecha as abas e os painéis dos fluxos que saíram; devolve os que a pessoa preferiu manter (alterações por salvar).
  fechar(saiu: (arquivo: string) => boolean): Promise<string[]>;
  levarAoSimulador(nome: string, projeto: string): Promise<string | undefined>;
}

export class Abertos implements vscode.TreeDataProvider<NoAberto> {
  private readonly emissor = new vscode.EventEmitter<NoAberto | undefined>();
  readonly onDidChangeTreeData = this.emissor.event;
  readonly lista: ListaDeAbertos;
  // Fechando várias abas, o editor passa por outras: elas não entram na lista de novo.
  private fechando = false;
  private readonly tentados = new Set<string>(); // os roteadores que esta sessão já tentou abrir sozinha
  // O último teste de cada fluxo, com a data do arquivo: depois de uma mudança, ele não vale mais.
  private readonly testes = new Map<string, TesteDoFluxo & { quando: number }>();

  constructor(private readonly ctx: vscode.ExtensionContext, private readonly conexao: Conexao, private readonly acoes: AcoesDosAbertos, private readonly saida: vscode.OutputChannel) {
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

  private fechados(): string[] { return this.ctx.workspaceState.get<string[]>(FECHADOS) ?? []; }
  private async lembrarFechados(ids: string[], fechou: boolean): Promise<void> {
    await this.ctx.workspaceState.update(FECHADOS, [...new Set([...this.fechados().filter((x) => fechou || !ids.includes(x)), ...(fechou ? ids : [])])]);
  }

  // Os roteadores do bots.json aparecem sozinhos, com os bots embaixo: lê do Blip só a lista de serviços, e não baixa fluxo nenhum.
  async abrirConhecidos(): Promise<void> {
    if (!vscode.workspace.isTrusted) return;
    for (const x of await this.conexao.roteadoresConhecidos()) {
      if (this.lista.ehRoteador(x.id) || this.tentados.has(x.id) || this.fechados().includes(x.id)) continue;
      this.tentados.add(x.id);
      const lido = await this.conexao.lerRoteador(x.nome, { quieto: true });
      if (!lido || this.lista.ehRoteador(x.id)) continue;
      this.jaBaixados(this.lista.abrirRoteador(lido));
      await this.guardar();
    }
  }
  // Os fluxos que já estão nesta pasta, de antes.
  private jaBaixados(r: RoteadorAberto): void {
    const { bots } = this.conexao.lerBots();
    for (const b of r.bots) if (!b.arquivo) { const p = api.preparadaDoBot(b.id, { raiz: r.raiz, bots }); if (p) this.lista.baixado(r.raiz, b.id, p.arquivo); }
  }

  // ---- árvore ----
  async getChildren(no?: NoAberto): Promise<NoAberto[]> {
    if (!no) {
      const conhecidos = (await this.conexao.roteadoresConhecidos()).filter((x) => !this.lista.ehRoteador(x.id) && !this.fechados().includes(x.id));
      return [
        ...this.lista.roteadores.map((r): NoAberto => ({ tipo: 'roteador', r })),
        ...conhecidos.map((x): NoAberto => ({ tipo: 'roteador-conhecido', ...x })),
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
    const icone = (nome: string, cor?: string) => new vscode.ThemeIcon(nome, cor ? new vscode.ThemeColor(cor) : undefined);
    const teste = (arquivo: string | null) => (arquivo ? this.teste(arquivo) : null);
    const doFluxo = (arquivo: string | null, senao: string) => { const t = teste(arquivo); return t ? icone(t.ok ? 'pass' : 'error', t.ok ? 'testing.iconPassed' : 'testing.iconFailed') : icone(emUso(arquivo) ? 'eye' : senao); };
    switch (no.tipo) {
      case 'roteador': {
        const vivos = no.r.bots.filter((b) => !b.fechado); const baixados = vivos.filter((b) => b.arquivo).length; const fechados = no.r.bots.length - vivos.length;
        return item(no.r.nome, Expanded, {
          id: `roteador:${no.r.raiz}:${no.r.id}`, contextValue: 'aberto.roteador', iconPath: icone('type-hierarchy-sub'),
          description: `roteador · ${baixados} de ${vivos.length} baixado${vivos.length === 1 ? '' : 's'}${fechados ? ` · ${fechados} fechado${fechados === 1 ? '' : 's'}` : ''}`,
          tooltip: `${no.r.nome} (${no.r.id})\nFluxos em ${path.join(no.r.raiz, 'fluxos-baixados')}`,
        });
      }
      case 'roteador-conhecido':
        return item(no.nome, None, {
          id: `conhecido:${no.id}`, contextValue: 'aberto.roteadorConhecido', iconPath: icone('type-hierarchy-sub'), description: `roteador ${no.ambiente} · clique para ver os bots`,
          tooltip: `${no.nome} (${no.id})\nLê do Blip quais bots este roteador atende e mostra os fluxos embaixo dele. Só leitura.`,
          command: { command: 'blipflow.abrirRoteador', title: 'Ver os bots', arguments: [no.nome, { baixar: 'nenhum' }] },
        });
      case 'bot': {
        const servicos = no.b.servicos.join(', ');
        const faltam = no.b.arquivo ? api.preparadaDoBot(no.b.id, { raiz: no.r.raiz })?.faltam ?? [] : [];
        return item(no.acesso.nome ?? no.b.titulo, None, {
          id: `bot:${no.r.raiz}:${no.r.id}:${no.b.id}`, contextValue: no.b.arquivo ? 'aberto.bot.baixado' : 'aberto.bot.pendente',
          description: [no.b.padrao ? 'a conversa começa aqui' : '', teste(no.b.arquivo)?.resumo ?? '', faltam.length ? `faltam ${faltam.length} Recurso(s)` : '', servicos, no.b.arquivo ? '' : 'não baixado'].filter(Boolean).join(' · '),
          iconPath: doFluxo(no.b.arquivo, no.b.arquivo ? 'file-code' : 'cloud-download'),
          tooltip: `${no.b.titulo} (${no.b.id})\n${no.b.servicos.length === 1 ? 'Serviço' : 'Serviços'}: ${servicos}\n${no.b.arquivo ?? 'Clique para baixar o fluxo e abrir.'}${faltam.length ? `\nRecursos que nem o bot nem o roteador têm: ${faltam.join(', ')}` : ''}`, command: mostrar,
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
          iconPath: doFluxo(no.arquivo, 'file-code'), description: [emUso(no.arquivo) ? 'na árvore' : '', teste(no.arquivo)?.resumo ?? ''].filter(Boolean).join(' · ') || undefined,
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
    this.jaBaixados(r);
    await this.lembrarFechados([r.id], false);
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

  // ---- conversar ----
  // Num roteador, a conversa começa no bot padrão dele, como no Blip. O fluxo que ainda não veio é baixado antes.
  async conversar(no?: NoAberto): Promise<unknown> {
    const alvo = no ?? await this.escolherParaConversar();
    if (!alvo) return undefined;
    if (alvo.tipo === 'roteador-conhecido') {
      const r = await this.abrirRoteador(alvo.nome, { baixar: 'nenhum' });
      return r ? this.conversar({ tipo: 'roteador', r }) : undefined;
    }
    if (alvo.tipo === 'arquivo' || alvo.tipo === 'fluxo') return this.acoes.conversar(vscode.Uri.file(alvo.arquivo), path.basename(alvo.arquivo));
    if (alvo.tipo !== 'roteador' && alvo.tipo !== 'bot') return undefined;
    const r = this.lista.roteadores.find((x) => x.id === alvo.r.id && x.raiz === alvo.r.raiz) ?? alvo.r;
    const b = alvo.tipo === 'bot' ? r.bots.find((x) => x.id === alvo.b.id) : r.bots.find((x) => x.padrao);
    if (!b) { vscode.window.showWarningMessage(`Blipflow: ${r.nome} não diz qual é o bot padrão. Escolha um bot dele, na visão Abertos, e clique em Conversar.`); return undefined; }
    const acesso = await this.conexao.acessoAoBot(b.id);
    if (!b.arquivo) {
      if (acesso.estado !== 'pronto') { vscode.window.showWarningMessage(`Blipflow: a conversa começa em ${b.titulo || b.id}, e a extensão não o lê: ${SEM_ACESSO[acesso.estado]}.`); return undefined; }
      await this.baixarDoRoteador(r, [b]);
    }
    if (!b.arquivo) return undefined; // o aviso do download já disse por quê
    return this.acoes.conversar(vscode.Uri.file(b.arquivo), `${r.nome} → ${acesso.nome ?? b.titulo}`);
  }
  private async escolherParaConversar(): Promise<NoAberto | undefined> {
    const nos = (await this.getChildren()).filter((x) => x.tipo === 'roteador' || x.tipo === 'roteador-conhecido');
    if (!nos.length) { vscode.window.showWarningMessage('Blipflow: não reconheci um roteador no bots.json. Use "Abrir pelo roteador" e escolha qual é; ou abra um fluxo e use "Simular conversa".'); return undefined; }
    if (nos.length === 1) return nos[0];
    return (await this.conexao.escolher(nos.map((x) => ({ label: x.tipo === 'roteador' ? x.r.nome : (x as { nome: string }).nome, description: x.tipo === 'roteador' ? 'aberto' : '', valor: x })), { placeHolder: 'Por qual roteador a conversa começa?' }))?.valor;
  }

  // ---- testar ----
  private teste(arquivo: string): TesteDoFluxo | null {
    const t = this.testes.get(arquivo); if (!t) return null;
    try { return fs.statSync(arquivo).mtimeMs === t.quando ? t : null; } catch { return null; }
  }
  // Um fluxo, ou todos os já baixados de um roteador ou de uma pasta. O resultado fica ao lado de cada um, e o detalhe no painel Saída.
  async testar(no: NoAberto): Promise<Record<string, TesteDoFluxo>> {
    const daPasta = (p: string, raiz: string): string[] => { const c = conteudoDaPasta(p, this.lista.pastas.find((x) => x.pasta === raiz)?.fechados); return [...c.fluxos, ...c.pastas.flatMap((x) => daPasta(x, raiz))]; };
    if (no.tipo === 'bot' && !no.b.arquivo) await this.baixarDoRoteador(no.r, [no.b]);
    const vivos = no.tipo === 'roteador' ? no.r.bots.filter((b) => !b.fechado) : [];
    const arquivos = no.tipo === 'roteador' ? vivos.flatMap((b) => (b.arquivo ? [b.arquivo] : [])) : no.tipo === 'bot' ? [no.b.arquivo ?? ''].filter(Boolean) : no.tipo === 'pasta' ? daPasta(no.pasta, no.raiz) : no.tipo === 'arquivo' || no.tipo === 'fluxo' ? [no.arquivo] : [];
    const fora = vivos.length - arquivos.length; const r: Record<string, TesteDoFluxo> = {};
    if (!arquivos.length) { if (no.tipo === 'roteador' || no.tipo === 'pasta') vscode.window.showWarningMessage('Blipflow: nenhum fluxo baixado para testar aqui. Use "Baixar de novo do bot" antes.'); return r; }
    const roteiros = (await vscode.workspace.findFiles(PADRAO, IGNORAR)).map((u) => u.fsPath); const { bots } = this.conexao.lerBots();
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Blipflow: testando', cancellable: arquivos.length > 1 }, async (progresso, sinal) => {
      for (const arquivo of arquivos) {
        if (sinal.isCancellationRequested) break;
        progresso.report({ increment: 100 / arquivos.length, message: path.basename(arquivo) });
        await new Promise((ok) => setTimeout(ok, 0)); // a IDE continua respondendo entre um fluxo e outro
        const uri = vscode.Uri.file(arquivo); let t: TesteDoFluxo;
        try { t = await testarFluxo({ ...entradaDe(uri), arquivo }, { raiz: vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath ?? path.dirname(arquivo), bots, roteiros }); } catch (e) { t = { ok: false, resumo: 'não foi testado', linhas: [`✗ ${(e as Error).message}`] }; }
        this.testes.set(arquivo, { ...t, quando: fs.statSync(arquivo).mtimeMs });
        r[arquivo] = t;
        this.saida.appendLine(`\nTeste de ${path.basename(arquivo)}\n  ${t.linhas.join('\n  ')}`);
      }
    });
    this.atualizar();
    const todos = Object.values(r); const ruins = todos.filter((t) => !t.ok).length;
    const texto = todos.length === 1 ? (ruins ? `${path.basename(Object.keys(r)[0])}: ${todos[0].resumo}.` : `${todos[0].resumo}.`) : `${todos.length - ruins} de ${todos.length} fluxos passaram.`;
    (ruins ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(`Blipflow: ${texto}${fora > 0 ? ` ${fora} bot(s) ainda não baixado(s) ficaram de fora.` : ''}`, 'Ver detalhes').then((b) => { if (b) this.saida.show(true); });
    return r;
  }

  // ---- simulador ----
  // Vão os bots já baixados; o bot onde a conversa começa é baixado antes, se faltar.
  async levar(no: NoAberto): Promise<string | undefined> {
    if (no.tipo !== 'roteador') return undefined;
    const padrao = no.r.bots.find((b) => b.padrao);
    if (padrao && !padrao.arquivo) await this.baixarDoRoteador(no.r, [padrao]);
    return this.acoes.levarAoSimulador(no.r.nome, no.r.raiz);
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
    if (no.tipo === 'roteador' || no.tipo === 'roteador-conhecido') await this.lembrarFechados([no.tipo === 'roteador' ? no.r.id : no.id], true);
    if (no.tipo === 'roteador') this.lista.fecharRoteador(no.r.id, no.r.raiz);
    else if (no.tipo === 'bot' || no.tipo === 'bot-sem-acesso') this.lista.fecharBot(no.r.id, no.r.raiz, no.b.id);
    else if (no.tipo === 'sem-acesso') no.itens.forEach((x) => this.lista.fecharBot(no.r.id, no.r.raiz, x.b.id));
    else if (no.tipo === 'pasta') { if (no.pasta === no.raiz) this.lista.fecharPasta(no.pasta); else this.lista.fecharNaPasta(no.raiz, no.pasta); } else if (no.tipo === 'arquivo') this.lista.fecharNaPasta(no.raiz, no.arquivo);
    else if (no.tipo === 'fluxo') this.lista.fecharFluxo(no.arquivo);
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
  async fecharTodos(): Promise<void> {
    const antes = this.copia();
    await this.lembrarFechados([...this.lista.roteadores.map((r) => r.id), ...(await this.conexao.roteadoresConhecidos()).map((x) => x.id)], true);
    this.lista.fecharTudo(); await this.tirar(antes, true);
  }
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
