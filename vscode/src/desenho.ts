// Painel do desenho do fluxo: os blocos nas posições do Builder e as saídas como setas, atualizado a
// cada alteração do arquivo (salvo ou não). Clique seleciona e destaca as ligações; duplo clique (ou
// "Ir para o JSON") abre o bloco no arquivo e na árvore; "Conversar daqui" abre o painel de conversa
// começando no bloco selecionado. "Cobertura" roda os roteiros do fluxo no simulador e marca os blocos e
// as saídas que nenhum cenário percorre; mede de novo quando o fluxo ou um roteiro é salvo.
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { api, modeloDoDesenho, svgDoDesenho, resumoDoDesenho, achadosPorBloco, ModeloDesenho, ContagemAchados, CoberturaDosRoteiros, roteirosDoFluxo, resumoDaMedicao } from './nucleo';
import { entradaDe, irPara, caminhoDoBloco, paginaDoPainel, docAberto, avisarModoRestrito } from './util';
import { PADRAO, IGNORAR } from './roteiros';

const CORPO = `
<div class="barra">
  <input id="busca" type="search" placeholder="Procurar bloco (título ou texto)" title="Destaca os blocos que casam; Enter vai para o próximo">
  <button id="ajustar" class="sec" title="Mostra o fluxo inteiro">Ajustar</button>
  <button id="cem" class="sec" title="Tamanho real (100%)">100%</button>
  <button id="json" class="sec" disabled title="Abre o bloco selecionado no arquivo (também com duplo clique)">Ir para o JSON</button>
  <button id="conversar" class="sec" disabled title="Simula a conversa começando no bloco selecionado">Conversar daqui</button>
  <button id="cobertura" class="sec" aria-pressed="false" title="Roda os roteiros deste fluxo no simulador e marca os blocos e as saídas que nenhum cenário percorre">Cobertura</button>
  <span id="info" class="info nota"></span>
</div>
<div id="area" class="area-desenho"></div>`;

export interface AcoesDoDesenho {
  // Mostra o bloco na árvore (o fluxo precisa estar nela).
  revelarNaArvore: (fluxo: vscode.Uri, id: string) => Promise<void>;
  // Abre o painel de conversa começando no bloco.
  conversar: (fluxo: vscode.Uri, inicio: string) => Promise<unknown>;
}

export class PainelDesenho {
  private static abertos = new Map<string, PainelDesenho>();
  readonly painel: vscode.WebviewPanel;
  modelo: ModeloDesenho | null = null;
  selecionado: string | null = null;
  private pronto: Promise<void>;
  private avisarPronto: () => void = () => undefined;
  private relogio: ReturnType<typeof setTimeout> | undefined;
  // A última medição, com o texto do fluxo que ela usou (para avisar quando ele muda). null: desligada.
  medicao: (CoberturaDosRoteiros & { texto: string }) | null = null;
  private escolhidos: string[] = []; // roteiros que a pessoa escolheu, quando nenhum diz que é deste fluxo
  private vez = 0; // a medição mais nova: uma que termina atrasada não vale
  private readonly inscricoes: vscode.Disposable[] = [];

  static fechar(saiu: (arquivo: string) => boolean): void { [...PainelDesenho.abertos.values()].filter((p) => saiu(p.fluxo.fsPath)).forEach((p) => p.painel.dispose()); }
  static de(fluxo: vscode.Uri): PainelDesenho | null { return PainelDesenho.abertos.get(fluxo.toString()) ?? null; }

  // Abre (ou traz para a frente) o desenho de um fluxo; com "foco", seleciona e centraliza o bloco.
  static async abrir(extensao: vscode.Uri, fluxo: vscode.Uri, acoes: AcoesDoDesenho, foco?: string): Promise<PainelDesenho> {
    let p = PainelDesenho.abertos.get(fluxo.toString());
    if (p) p.painel.reveal(undefined, false);
    else p = new PainelDesenho(extensao, fluxo, acoes);
    await p.pronto;
    p.atualizar(foco);
    return p;
  }

  // A aba que estava aberta quando a IDE fechou.
  static async reabrir(extensao: vscode.Uri, painel: vscode.WebviewPanel, fluxo: vscode.Uri, acoes: AcoesDoDesenho): Promise<void> {
    if (PainelDesenho.de(fluxo)) { painel.dispose(); return; }
    const p = new PainelDesenho(extensao, fluxo, acoes, painel);
    await p.pronto;
    p.atualizar();
  }

  private constructor(extensao: vscode.Uri, readonly fluxo: vscode.Uri, private readonly acoes: AcoesDoDesenho, reaberto?: vscode.WebviewPanel) {
    const daPagina = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(extensao, 'media')] };
    this.painel = reaberto ?? vscode.window.createWebviewPanel('blipflow.desenho', `Desenho: ${path.basename(fluxo.fsPath)}`, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, { ...daPagina, retainContextWhenHidden: true });
    if (reaberto) reaberto.webview.options = daPagina;
    this.painel.iconPath = vscode.Uri.joinPath(extensao, 'media', 'blipflow.svg');
    this.pronto = new Promise((r) => { this.avisarPronto = r; });
    this.painel.webview.onDidReceiveMessage((m) => this.receber(m).catch((e) => vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}`)));
    this.painel.webview.html = paginaDoPainel(this.painel.webview, extensao, { titulo: 'Desenho do fluxo', script: ['zoom.js', 'desenho.js'], corpo: CORPO, classe: 'tela-cheia' });
    const mesmo = (d: vscode.TextDocument) => d.uri.toString() === fluxo.toString();
    this.inscricoes.push(
      vscode.workspace.onDidChangeTextDocument((ev) => { if (mesmo(ev.document) && ev.contentChanges.length) this.agendar(); }),
      vscode.workspace.onDidSaveTextDocument((d) => {
        if (mesmo(d)) this.agendar();
        if (this.medicao && (mesmo(d) || d.uri.fsPath.endsWith('.roteiro.json') || this.escolhidos.includes(d.uri.fsPath))) this.medir().catch(() => undefined);
      }),
      // Ao fechar o editor sem salvar, o desenho volta para o arquivo do disco.
      vscode.workspace.onDidCloseTextDocument((d) => { if (mesmo(d)) this.agendar(); }),
    );
    this.painel.onDidDispose(() => {
      clearTimeout(this.relogio);
      this.vez++;
      this.inscricoes.forEach((d) => d.dispose());
      PainelDesenho.abertos.delete(fluxo.toString());
    });
    PainelDesenho.abertos.set(fluxo.toString(), this);
  }

  private agendar(): void {
    clearTimeout(this.relogio);
    this.relogio = setTimeout(() => { try { this.atualizar(); } catch { /* fluxo no meio da edição: fica o último desenho */ } }, 300);
  }

  // Lê o fluxo (o texto do editor, salvo ou não) e manda o desenho para o painel.
  atualizar(foco?: string): ModeloDesenho | null {
    let modelo: ModeloDesenho;
    let velha = false;
    try {
      const entrada = entradaDe(this.fluxo);
      let achados: Record<string, ContagemAchados> = {};
      try { achados = achadosPorBloco(api.diagnosticos(entrada).achados); } catch { /* sem achados, só o desenho */ }
      velha = !!this.medicao && this.medicao.texto !== entrada.texto;
      modelo = modeloDoDesenho(entrada.texto, { achados, cobertura: this.medicao?.cobertura });
    } catch (e) {
      this.painel.webview.postMessage({ tipo: 'erro', texto: `Não consegui ler o fluxo: ${(e as Error).message}. O desenho mostra a última versão que deu para ler.` });
      return this.modelo;
    }
    this.modelo = modelo;
    if (foco) this.selecionado = foco;
    if (this.selecionado && !modelo.nos.some((n) => n.id === this.selecionado)) this.selecionado = null;
    this.painel.title = `Desenho: ${path.basename(this.fluxo.fsPath)}${docAberto(this.fluxo)?.isDirty ? ' ●' : ''}`;
    this.painel.webview.postMessage({
      guardar: { fluxo: this.fluxo.fsPath, respostas: [] },
      tipo: 'conteudo', svg: svgDoDesenho(modelo), info: this.medicao ? `${resumoDaMedicao(this.medicao)}${velha ? ' (de antes da última alteração; salve para medir de novo)' : ''}` : resumoDoDesenho(modelo),
      dica: this.medicao ? api.relatorioCobertura(this.medicao.cobertura) : '', cobertura: !!this.medicao, foco: foco ?? null, selecionado: this.selecionado,
      confiavel: vscode.workspace.isTrusted,
    });
    return modelo;
  }

  // Os roteiros deste fluxo: os da pasta aberta e os da pasta do fluxo (que serve sem pasta aberta), mais
  // os escolhidos à mão.
  private async roteiros(): Promise<string[]> {
    const doWorkspace = (await vscode.workspace.findFiles(PADRAO, IGNORAR)).map((u) => u.fsPath);
    const pasta = path.dirname(this.fluxo.fsPath);
    let vizinhos: string[] = [];
    try { vizinhos = fs.readdirSync(pasta).filter((f) => f.endsWith('.roteiro.json')).map((f) => path.join(pasta, f)); } catch { /* pasta sem leitura */ }
    const doFluxo = roteirosDoFluxo([...doWorkspace, ...vizinhos], this.fluxo.fsPath);
    return [...doFluxo, ...this.escolhidos.filter((e) => !doFluxo.includes(e))];
  }

  // Roda os roteiros com o texto do editor (salvo ou não) e marca o desenho. false: não há roteiro.
  async medir(): Promise<boolean> {
    const vez = ++this.vez;
    const roteiros = await this.roteiros();
    if (vez !== this.vez) return true;
    if (!roteiros.length) { this.medicao = null; this.atualizar(); return false; }
    const entrada = entradaDe(this.fluxo);
    const m = await api.cobertura(entrada, roteiros);
    if (vez !== this.vez) return true;
    this.medicao = { ...m, texto: entrada.texto };
    this.atualizar();
    return true;
  }

  private async ligarCobertura(): Promise<void> {
    if (!vscode.workspace.isTrusted) { avisarModoRestrito('a cobertura roda os scripts do fluxo no simulador'); return; }
    if (!await this.medir()) {
      const r = await vscode.window.showInformationMessage(`Blipflow: nenhum roteiro diz que é do fluxo ${path.basename(this.fluxo.fsPath)}. Ponha "fluxo" no roteiro ou escolha os roteiros que o testam.`, 'Escolher roteiros…');
      if (!r) return;
      const escolha = await vscode.window.showOpenDialog({ canSelectMany: true, defaultUri: vscode.Uri.file(path.dirname(this.fluxo.fsPath)), filters: { 'Roteiro de conversa': ['json'] }, openLabel: 'Medir com estes roteiros' });
      if (!escolha || !escolha.length) return;
      this.escolhidos = escolha.map((u) => u.fsPath);
      await this.medir();
    }
    const erros = (this.medicao?.roteiros || []).filter((r) => r.erro);
    if (erros.length) vscode.window.showWarningMessage(`Blipflow: ${erros.map((r) => `${path.basename(r.arquivo)} não rodou (${r.erro})`).join('; ')}.`);
  }

  // Abre o bloco no arquivo do fluxo, ao lado do desenho, e na árvore.
  async irParaBloco(id: string): Promise<void> {
    const doc = docAberto(this.fluxo);
    const coluna = vscode.window.visibleTextEditors.find((e) => e.document === doc)?.viewColumn ?? vscode.ViewColumn.One;
    await irPara(this.fluxo, caminhoDoBloco(entradaDe(this.fluxo).texto, id), coluna);
    await this.acoes.revelarNaArvore(this.fluxo, id);
  }

  // As ações do painel (também usadas pelos testes de integração).
  async receber(m: { tipo: string; id?: string }): Promise<void> {
    switch (m.tipo) {
      case 'pronto': this.avisarPronto(); return;
      case 'selecionar': this.selecionado = m.id || null; return;
      case 'bloco': if (m.id) { this.selecionado = m.id; await this.irParaBloco(m.id); } return;
      case 'cobertura':
        if (this.medicao) { this.vez++; this.medicao = null; this.atualizar(); } else await this.ligarCobertura();
        return;
      case 'conversar': {
        if (!m.id) return;
        if (!vscode.workspace.isTrusted) { avisarModoRestrito('a conversa roda os scripts do fluxo no simulador'); return; }
        await this.acoes.conversar(this.fluxo, m.id);
      }
    }
  }
}
