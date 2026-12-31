// Painel "Roteiro do bot DEV": segue o docs/teste-no-dev.md passo a passo, num bot "dev" do bots.json.
// Os comandos vão para um terminal PowerShell com $repo, $bot e o bf já definidos. Leituras rodam com um
// clique; comandos que gravam no bot (--confirmar) passam por uma confirmação e são escritos no terminal
// sem Enter, para a pessoa conferir e apertar. Cada passo e cada linha da tabela de resultados recebe
// ok, falhou ou não feito, com observação; no fim, o painel monta a tabela preenchida.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import {
  Roteiro, Passo, Trecho, Comando, EstadoRoteiro, Marca, Estado, lerRoteiro, conferirRoteiro, preambulo, tabelaDeResultados,
  estadoVazio, contar,
} from './nucleo';
import { paginaDoPainel, avisarModoRestrito, avisarSemPasta } from './util';
import { Conexao } from './conexao';

const ARQ_ROTEIRO = path.join('docs', 'teste-no-dev.md');
const ARQ_CLI = path.join('bin', 'blipflow.js');
const CHAVE_REPO = 'blipflow.roteiroDev.repo';
const chaveEstado = (bot: string) => `blipflow.roteiroDev.estado.${bot}`;
const NOME_TERMINAL = 'Blipflow: roteiro DEV';

// O terminal e as perguntas. Nos testes de integração (e só neles) a extensão aceita outra implementação.
export interface TerminalDoRoteiro { sendText(texto: string, executar?: boolean): void; show(preservarFoco?: boolean): void; dispose(): void }
export interface InteracaoDoRoteiro {
  escolherBot(nomes: string[]): Thenable<string | undefined>;
  escolherRepositorio(sugestao?: string): Thenable<string | undefined>;
  confirmar(mensagem: string, detalhe: string, botao: string): Thenable<boolean>;
  criarTerminal(cwd: string | undefined): TerminalDoRoteiro;
  avisar(texto: string): void;
}
const interacaoPadrao: InteracaoDoRoteiro = {
  escolherBot: (nomes) => vscode.window.showQuickPick(nomes, { placeHolder: 'Bot DEV do roteiro (bots.json)' }),
  escolherRepositorio: async (sugestao) => (await vscode.window.showOpenDialog({
    canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Usar este repositório',
    title: 'Pasta do repositório blipflow (com docs/teste-no-dev.md e bin/blipflow.js)', defaultUri: sugestao ? vscode.Uri.file(sugestao) : undefined,
  }))?.[0]?.fsPath,
  confirmar: async (mensagem, detalhe, botao) => (await vscode.window.showWarningMessage(mensagem, { modal: true, detail: detalhe }, botao)) === botao,
  criarTerminal: (cwd) => vscode.window.createTerminal({ name: NOME_TERMINAL, cwd, shellPath: process.platform === 'win32' ? 'powershell.exe' : 'pwsh' }),
  avisar: (texto) => { vscode.window.showInformationMessage(texto); },
};

export const repositorioValido = (p: string | undefined): p is string => !!p && fs.existsSync(path.join(p, ARQ_ROTEIRO)) && fs.existsSync(path.join(p, ARQ_CLI));

// Uma sugestão de repositório: a pasta aberta ou uma pasta acima dela que tenha o roteiro e o CLI.
function sugerirRepositorio(raiz: string | null): string | undefined {
  for (let p = raiz; p; ) {
    if (repositorioValido(p)) return p;
    const acima = path.dirname(p);
    if (acima === p) break;
    p = acima;
  }
  return undefined;
}

// Texto em Markdown do roteiro para HTML: o renderizador do próprio VS Code; sem ele, parágrafos simples.
async function html(md: string): Promise<string> {
  try {
    const r = await vscode.commands.executeCommand<string>('markdown.api.render', md);
    if (typeof r === 'string' && r.trim()) return r;
  } catch { /* sem a extensão de Markdown do VS Code */ }
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return md.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}</p>`).join('');
}

export class PainelRoteiro {
  static aberto: PainelRoteiro | null = null;
  private static interacao: InteracaoDoRoteiro = interacaoPadrao;
  readonly painel: vscode.WebviewPanel;
  roteiro: Roteiro;
  estado: EstadoRoteiro;
  problemas: string[];
  private terminal: TerminalDoRoteiro | null = null;
  private pronto: Promise<void>;
  private avisarPronto: () => void = () => undefined;
  private readonly inscricoes: vscode.Disposable[] = [];
  // Os comandos mandados ao terminal (texto e se apertou Enter), para os testes conferirem.
  readonly enviados: Array<{ texto: string; executar: boolean }> = [];

  static usarInteracao(ctx: vscode.ExtensionContext, i: InteracaoDoRoteiro): void {
    if (ctx.extensionMode !== vscode.ExtensionMode.Test) throw new Error('só nos testes');
    PainelRoteiro.interacao = i;
  }

  // Abre o painel (ou traz para a frente). bot: o nome no bots.json; sem ele, pergunta entre os bots "dev".
  static async abrir(ctx: vscode.ExtensionContext, conexao: Conexao, bot?: string): Promise<PainelRoteiro | null> {
    const i = PainelRoteiro.interacao;
    if (!vscode.workspace.isTrusted) { avisarModoRestrito('o roteiro manda comandos ao terminal'); return null; }
    if (!conexao.pastaAberta()) { avisarSemPasta('o roteiro usa o bots.json e o .env da pasta e guarda os resultados nela'); return null; }
    const { bots, existe } = conexao.lerBots();
    const devs = Object.keys(bots).filter((n) => bots[n].ambiente === 'dev');
    if (!existe || !devs.length) { vscode.window.showWarningMessage('Blipflow: o roteiro precisa de um bot com "ambiente": "dev" no bots.json desta pasta.'); return null; }
    if (bot && bots[bot] && bots[bot].ambiente !== 'dev') { vscode.window.showWarningMessage(`Blipflow: o roteiro só roda em bot DEV; "${bot}" é ${bots[bot].ambiente.toUpperCase()}.`); return null; }
    const nome = bot && bots[bot] ? bot : devs.length === 1 ? devs[0] : await i.escolherBot(devs);
    if (!nome) return null;
    let repo = ctx.workspaceState.get<string>(CHAVE_REPO);
    if (!repositorioValido(repo)) {
      repo = await i.escolherRepositorio(sugerirRepositorio(conexao.pastaAberta()));
      if (!repo) return null;
      if (!repositorioValido(repo)) { vscode.window.showWarningMessage(`Blipflow: ${repo} não tem ${ARQ_ROTEIRO} e ${ARQ_CLI}.`); return null; }
      await ctx.workspaceState.update(CHAVE_REPO, repo);
    }
    const atual = PainelRoteiro.aberto;
    if (atual && atual.bot === nome && atual.repo === repo) { atual.painel.reveal(undefined, false); await atual.pronto; return atual; }
    atual?.painel.dispose();
    const p = new PainelRoteiro(ctx, conexao, nome, repo);
    await p.pronto;
    await p.mandarTudo();
    return p;
  }

  private constructor(private readonly ctx: vscode.ExtensionContext, private readonly conexao: Conexao, readonly bot: string, readonly repo: string) {
    this.roteiro = lerRoteiro(fs.readFileSync(path.join(repo, ARQ_ROTEIRO), 'utf8'));
    this.problemas = conferirRoteiro(this.roteiro);
    this.estado = { ...estadoVazio(), ...ctx.workspaceState.get<EstadoRoteiro>(chaveEstado(bot), estadoVazio()) };
    this.painel = vscode.window.createWebviewPanel('blipflow.roteiroDev', `Roteiro DEV: ${bot}`, vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'media')],
    });
    this.painel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'blipflow.svg');
    this.pronto = new Promise((r) => { this.avisarPronto = r; });
    this.painel.webview.onDidReceiveMessage((m) => this.receber(m).catch((e) => vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}`)));
    this.painel.webview.html = paginaDoPainel(this.painel.webview, ctx.extensionUri, {
      titulo: 'Roteiro do bot DEV', script: 'roteiro.js', classe: 'tela-cheia',
      corpo: `<div class="barra"><strong id="bot"></strong><span id="contagem" class="info nota"></span>
<button id="terminal" class="sec" title="Mostra o terminal do roteiro, com $repo, $bot e o bf definidos">Terminal</button>
<button id="tabela" title="Monta a tabela de resultados com o que você marcou">Tabela de resultados</button>
<button id="recarregar" class="sec" title="Lê de novo o docs/teste-no-dev.md do repositório">Recarregar roteiro</button></div>
<div id="avisos" class="avisos-roteiro"></div>
<div class="roteiro"><nav id="indice" class="indice"></nav><main id="passo" class="conteudo-passo"></main></div>`,
    });
    this.inscricoes.push(vscode.window.onDidCloseTerminal((t) => { if (t === this.terminal) this.terminal = null; }));
    this.painel.onDidDispose(() => {
      this.inscricoes.forEach((d) => d.dispose());
      if (PainelRoteiro.aberto === this) PainelRoteiro.aberto = null;
    });
    PainelRoteiro.aberto = this;
  }

  // ---- terminal ----
  private terminalPronto(): TerminalDoRoteiro {
    if (this.terminal) return this.terminal;
    const t = PainelRoteiro.interacao.criarTerminal(this.conexao.pastaAberta() ?? undefined);
    this.terminal = t;
    for (const l of preambulo(this.repo, this.bot)) this.enviar(l, true);
    return t;
  }
  private enviar(texto: string, executar: boolean): void {
    this.enviados.push({ texto, executar });
    this.terminal!.sendText(texto, executar);
  }

  private comando(passoId: string, trecho: number, indice: number): { passo: Passo; c: Comando } {
    const passo = this.roteiro.passos.find((p) => p.id === passoId);
    const t: Trecho | undefined = passo?.trechos[trecho];
    const c = t && t.tipo === 'comandos' ? t.comandos[indice] : undefined;
    if (!passo || !c) throw new Error('comando não encontrado no roteiro (recarregue o painel)');
    return { passo, c };
  }

  // Manda um comando ao terminal. Leitura: com Enter. Editar: sem Enter. Gravação: confirma antes, sem Enter.
  async rodar(passoId: string, trecho: number, indice: number): Promise<boolean> {
    const { c } = this.comando(passoId, trecho, indice);
    const i = PainelRoteiro.interacao;
    if (c.tipo === 'preparo') { i.avisar('Blipflow: o painel já fez esse preparo no terminal dele ($repo, $bot, bf e a pasta teste-dev).'); return false; }
    if (c.tipo === 'gravacao') {
      const cad = this.conexao.lerBots().bots[this.bot];
      if (!cad || cad.ambiente !== 'dev') { vscode.window.showWarningMessage(`Blipflow: "${this.bot}" não está mais como "dev" no bots.json; o painel não manda gravações.`); return false; }
      const outro = /\$vazio\b/.test(c.linha) ? ' Este comando usa o bot do $vazio (o segundo bot DEV, vazio), não o $bot.' : '';
      const ok = await i.confirmar(`Gravar no bot ${this.bot} (DEV)?`,
        `${c.linha}\n\nO painel escreve o comando no terminal sem apertar Enter. Confira a simulação do passo anterior e aperte Enter no terminal para gravar.${outro}`, 'Escrever no terminal');
      if (!ok) return false;
    }
    const t = this.terminalPronto();
    t.show(c.tipo === 'leitura');
    this.enviar(c.linha, c.tipo === 'leitura');
    if (c.tipo === 'editar') i.avisar('Blipflow: troque o texto em maiúsculas (ou o nome do bot) no terminal e aperte Enter.');
    if (c.tipo === 'gravacao') i.avisar('Blipflow: o comando está no terminal, sem Enter. Aperte Enter lá para gravar.');
    return true;
  }

  // Roda os comandos de leitura de um bloco, em ordem. Bloco com gravação ou com algo a editar vai linha a linha.
  async rodarBloco(passoId: string, trecho: number): Promise<number> {
    const passo = this.roteiro.passos.find((p) => p.id === passoId);
    const t = passo?.trechos[trecho];
    if (!t || t.tipo !== 'comandos') throw new Error('bloco não encontrado no roteiro (recarregue o painel)');
    if (t.comandos.some((c) => c.tipo === 'gravacao' || c.tipo === 'editar')) throw new Error('este bloco grava no bot ou tem texto a trocar: use os botões de cada linha');
    const term = this.terminalPronto();
    term.show(true);
    let n = 0;
    for (const c of t.comandos) if (c.tipo === 'leitura') { this.enviar(c.linha, true); n++; }
    return n;
  }

  // ---- marcas ----
  async marcar(tipo: 'passo' | 'resultado', id: string, marca: Marca): Promise<void> {
    const alvo = tipo === 'passo' ? this.estado.passos : this.estado.resultados;
    const limpa: Marca = { estado: (['pendente', 'ok', 'falhou', 'nao-feito'] as Estado[]).includes(marca.estado) ? marca.estado : 'pendente' };
    if (marca.obs && String(marca.obs).trim()) limpa.obs = String(marca.obs).slice(0, 2000);
    if (limpa.estado === 'pendente' && !limpa.obs) delete alvo[id]; else alvo[id] = limpa;
    await this.ctx.workspaceState.update(chaveEstado(this.bot), this.estado);
    this.mandarContagem();
  }

  tabela(): string {
    return tabelaDeResultados(this.roteiro, this.estado, { bot: this.bot, data: new Date().toISOString().slice(0, 10) });
  }

  // Grava a tabela em teste-dev/resultados.md, na pasta do bots.json, e abre o arquivo.
  async salvarTabela(): Promise<vscode.Uri> {
    const raiz = this.conexao.pastaAberta();
    if (!raiz) throw new Error('abra a pasta do .env e do bots.json no VS Code');
    const pasta = path.join(raiz, 'teste-dev');
    fs.mkdirSync(pasta, { recursive: true });
    const uri = vscode.Uri.file(path.join(pasta, 'resultados.md'));
    fs.writeFileSync(uri.fsPath, this.tabela());
    await vscode.window.showTextDocument(uri, { preview: false, viewColumn: vscode.ViewColumn.Beside });
    return uri;
  }

  async recarregar(): Promise<void> {
    this.roteiro = lerRoteiro(fs.readFileSync(path.join(this.repo, ARQ_ROTEIRO), 'utf8'));
    this.problemas = conferirRoteiro(this.roteiro);
    await this.mandarTudo();
  }

  // ---- painel ----
  private mandarContagem(): void {
    const c = contar(this.roteiro.resultados.map((r) => this.estado.resultados[String(r.n)]));
    this.painel.webview.postMessage({ tipo: 'contagem', contagem: c, estado: this.estado });
  }

  async mandarTudo(): Promise<void> {
    const trechosHtml = async (ts: Trecho[]) => Promise.all(ts.map(async (t) => (t.tipo === 'texto' ? { tipo: 'texto', html: await html(t.md) } : t)));
    const partes = await Promise.all(this.roteiro.partes.map(async (p) => ({
      id: p.id, titulo: p.titulo, intro: await trechosHtml(p.intro),
      passos: await Promise.all(p.passos.map(async (s) => ({ id: s.id, titulo: s.titulo, resultados: s.resultados, trechos: await trechosHtml(s.trechos) }))),
    })));
    this.painel.webview.postMessage({
      tipo: 'roteiro', bot: this.bot, repo: this.repo, partes, resultados: this.roteiro.resultados, estado: this.estado,
      problemas: this.problemas, contagem: contar(this.roteiro.resultados.map((r) => this.estado.resultados[String(r.n)])),
    });
  }

  // As ações do painel (também usadas pelos testes de integração).
  async receber(m: { tipo: string; passo?: string; trecho?: number; indice?: number; id?: string; alvo?: 'passo' | 'resultado'; estado?: Estado; obs?: string }): Promise<unknown> {
    switch (m.tipo) {
      case 'pronto': this.avisarPronto(); return;
      case 'rodar': return this.rodar(String(m.passo), Number(m.trecho), Number(m.indice));
      case 'rodarBloco': return this.rodarBloco(String(m.passo), Number(m.trecho));
      case 'marcar': return this.marcar(m.alvo === 'resultado' ? 'resultado' : 'passo', String(m.id), { estado: m.estado ?? 'pendente', obs: m.obs });
      case 'terminal': this.terminalPronto().show(false); return;
      case 'tabela': { const md = this.tabela(); this.painel.webview.postMessage({ tipo: 'tabela', md }); return md; }
      case 'copiar': await vscode.env.clipboard.writeText(this.tabela()); PainelRoteiro.interacao.avisar('Blipflow: tabela de resultados copiada.'); return;
      case 'salvar': return this.salvarTabela();
      case 'recarregar': return this.recarregar();
    }
  }
}
