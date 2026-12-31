// O indicador do rascunho na barra de status: mostra a qualquer hora se o rascunho do bot no Builder ainda
// é o do último push ou pull. Só lê, um bot por vez, e só com a janela em uso (nucleo/rascunho.ts decide
// quando). Durante a vigia de depois do push, quem mostra e lê é ela; o indicador aproveita as leituras.
import * as vscode from 'vscode';
import * as path from 'path';
import { api, Acompanhado, BotCadastro, EstadoDoRascunho, RascunhosAcompanhados, acoesDoRascunho, botDoIndicador, intervaloDoRascunho, quandoFoi, textoDoRascunho } from './nucleo';
import { Conexao, ItemBot } from './conexao';

const CONFIG = 'rascunho.conferirMinutos';
const ESCOLHA = 'blipflow.botDoRascunho';

export class IndicadorDoRascunho {
  private readonly item = vscode.window.createStatusBarItem('blipflow.rascunho', vscode.StatusBarAlignment.Left, 49);
  private readonly rascunhos = new RascunhosAcompanhados(() => this.intervalo());
  private readonly descartar: vscode.Disposable[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private vez = 0;
  private emCurso: Promise<void> = Promise.resolve();
  private foco = false;
  private ultimoErro = '';
  // O que está na barra (null: escondido), para os testes conferirem.
  mostrado: { nome: string | null; estado: EstadoDoRascunho | null; barra: string; frase: string; alerta: boolean } | null = null;

  constructor(private readonly ctx: vscode.ExtensionContext, private readonly conexao: Conexao, private readonly saida: vscode.OutputChannel) {
    this.item.name = 'Blipflow: rascunho no Builder';
    this.item.command = 'blipflow.rascunhoNoBuilder';
    const registros = vscode.workspace.createFileSystemWatcher('**/backups/*_ultimo-{push,pull}.json');
    const mudou = () => { void this.atualizar(); };
    this.descartar.push(
      this.item, registros, registros.onDidCreate(mudou), registros.onDidChange(mudou), registros.onDidDelete(mudou),
      conexao.onDidChangeTreeData(mudou),
      conexao.aoMexerNoRascunho(({ leitura }) => { if (leitura) this.rascunhos.aproveitar(leitura, leitura.c); mudou(); }),
      vscode.window.onDidChangeWindowState((e) => { if (e.focused) void this.atualizar(true); }),
      vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration(`blipflow.${CONFIG}`)) mudou(); }),
    );
    mudou();
  }

  dispose(): void { this.vez++; this.emCurso = Promise.resolve(); clearTimeout(this.timer); this.descartar.forEach((d) => d.dispose()); }

  private intervalo(): number { return intervaloDoRascunho(vscode.workspace.getConfiguration('blipflow').get(CONFIG)); }

  // O bot acompanhado e os do bots.json; null quando não há o que mostrar (sem bots.json ou janela não confiável).
  private async situacao(): Promise<{ a: Acompanhado | null; bots: Record<string, BotCadastro> } | null> {
    if (!vscode.workspace.isTrusted) return null;
    const { bots } = this.conexao.lerBots();
    if (!Object.keys(bots).length) return null;
    const pasta = path.join(this.conexao.raiz(), 'backups');
    const dataDe = (nome: string) => { try { return api.registroDaReferencia({ pasta, bot: bots[nome] })?.registro.data ?? null; } catch { return null; } };
    const nome = botDoIndicador(Object.keys(bots), dataDe, this.ctx.workspaceState.get(ESCOLHA));
    return { bots, a: nome === null ? null : { nome, bot: bots[nome], cred: await this.conexao.credencial(bots[nome]), pasta } };
  }

  // Redesenha, lê o rascunho se está na hora e marca a próxima leitura. foco: a pessoa voltou para a janela.
  // Se outra atualização começa no meio, é ela que termina o trabalho desta: quem pediu esta espera a mais
  // nova, para não seguir com a barra velha, e a volta do foco passa para ela.
  atualizar(foco = false): Promise<void> {
    const vez = ++this.vez;
    this.foco = this.foco || foco;
    this.emCurso = this.redesenhar(vez).then(() => (vez === this.vez ? undefined : this.emCurso));
    return this.emCurso;
  }

  private async redesenhar(vez: number): Promise<void> {
    clearTimeout(this.timer);
    const s = this.intervalo() ? await this.situacao() : null;
    if (vez !== this.vez) return;
    const foco = this.foco;
    this.foco = false;
    // Na vigia de depois do push, a barra já diz "vigiando o rascunho".
    if (!s || (s.a && this.conexao.vigiaDe(s.a.bot.id))) { this.esconder(); return; }
    if (s.a && vscode.window.state.focused && this.rascunhos.devida(s.a, foco)) {
      const leitura = this.ler(s.a);
      this.mostrar(s.a);
      await leitura;
      if (vez !== this.vez) return;
    }
    this.mostrar(s.a);
    const proxima = s.a ? this.rascunhos.estado(s.a).proxima : null;
    // Sem a janela em uso, não marca nada: a volta do foco confere.
    if (proxima !== null && vscode.window.state.focused) this.timer = setTimeout(() => { void this.atualizar(); }, Math.max(proxima - Date.now(), 1000));
  }

  private async ler(a: Acompanhado): Promise<void> {
    await this.rascunhos.ler(a, { limpar: (t) => this.conexao.semSegredos(t) });
    // Uma falha vai para o painel Saída uma vez, sem notificação; a barra já mostra que não houve resposta.
    const erro = this.rascunhos.estado(a).erro || '';
    if (erro && erro !== this.ultimoErro) this.saida.appendLine(`\n[${new Date().toLocaleTimeString()}] rascunho de ${a.nome}: não deu para ler\n  ✗ ${erro}`);
    this.ultimoErro = erro;
  }

  private esconder(): void { this.mostrado = null; this.item.hide(); }
  // O que se sabe do rascunho acompanhado, para o painel da conversa; aoMudar avisa a cada atualização da barra.
  visto: { nome: string | null; id: string; estado: EstadoDoRascunho | null } | null = null;
  aoMudar: () => void = () => undefined;
  private mostrar(a: Acompanhado | null): void {
    const estado = a ? this.rascunhos.estado(a) : null;
    this.visto = a ? { nome: a.nome, id: a.bot.id, estado } : null;
    this.aoMudar();
    const t = textoDoRascunho(a?.nome ?? null, estado);
    this.mostrado = { nome: a?.nome ?? null, estado, ...t };
    this.item.text = a && this.conexao.ehSimulado(a.bot.id) ? `${t.barra} · SIMULADO` : t.barra;
    this.item.tooltip = [t.frase, estado?.proxima ? `Próxima leitura às ${quandoFoi(estado.proxima)}, com esta janela em uso.` : '', 'Clique para ver as opções.'].filter(Boolean).join('\n');
    this.item.backgroundColor = t.alerta ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    this.item.show();
  }

  // Uma leitura agora, a pedido.
  async conferir(): Promise<EstadoDoRascunho | null> {
    const s = await this.situacao();
    if (!s?.a) return null;
    await this.ler(s.a);
    await this.atualizar();
    return this.rascunhos.estado(s.a);
  }

  // O clique na barra (e o comando da paleta): o que fazer agora.
  async opcoes(): Promise<void> {
    const s = await this.situacao();
    if (!s) { vscode.window.showWarningMessage('Blipflow: o indicador do rascunho precisa de uma janela confiável e de um bot no bots.json.'); return; }
    const { a, bots } = s;
    const e = a ? this.rascunhos.estado(a) : null;
    const op = await this.conexao.escolher(acoesDoRascunho(a, e, Object.keys(bots).length), { placeHolder: textoDoRascunho(a?.nome ?? null, e).frase });
    if (!op) return;
    const b: ItemBot | undefined = a ? { tipo: 'bot', nome: a.nome, bot: a.bot } : undefined;
    if (op.acao === 'intervalo') { await vscode.commands.executeCommand('workbench.action.openSettings', `blipflow.${CONFIG}`); return; }
    if (op.acao === 'trocar') {
      const novo = await this.conexao.escolher(Object.entries(bots).map(([nome, x]) => ({ label: nome, description: `${x.ambiente.toUpperCase()} · ${x.id}` })), { placeHolder: 'Bot para acompanhar na barra de status, até o próximo pull ou push' });
      if (!novo) return;
      await this.ctx.workspaceState.update(ESCOLHA, { nome: novo.label, data: new Date().toISOString() });
      await this.atualizar(true);
      return;
    }
    if (!b) return;
    if (op.acao === 'chave') await this.conexao.adicionarChave(b);
    else if (op.acao === 'pull') await this.conexao.pull(b, { tipo: 'rascunho', parte: 'fluxo' });
    else if (op.acao === 'diferencas' && e?.c) await this.conexao.verDiferencasDoPush(b, e.c);
    else if (op.acao === 'reenviar' && e?.c) await this.conexao.reenviarPush(b, e.c);
    else if (op.acao === 'conferir') { await this.conferir(); return; }
    await this.atualizar();
  }
}
