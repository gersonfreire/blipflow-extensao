// Painel "Textos do bot": tudo o que o contato lê (mensagens, menus, botões, respostas inválidas) numa tabela,
// para revisar sem abrir bloco por bloco. Aplicar muda só o texto, no editor do fluxo: Ctrl+Z desfaz, e quem
// salva é a pessoa. O que pode dar errado (limite do WhatsApp, variável que sumiu, opção usada numa condição)
// aparece enquanto ela escreve, e aplicar com aviso pede um segundo clique. Para quem revisa fora daqui, os textos
// vão numa planilha CSV; na volta, o painel mostra antes e depois e aplica só as linhas marcadas.
import * as vscode from 'vscode';
import * as path from 'path';
import { api, AvisoDeTexto, EdicaoDeTexto, PlanilhaLida, TextoDoBot, TextosTrocados, TrocaDeTexto, resumoDaExportacao, resumoDaPlanilha, resumoDosTextos } from './nucleo';
import { docAberto, entradaDe, irPara, caminhoDoBloco, paginaDoPainel } from './util';

const CORPO = `
<div class="barra">
  <span id="filtros"><input id="busca" type="search" placeholder="Procurar no texto ou no bloco" title="Mostra só as linhas que têm o que você digitar">
  <select id="bloco" title="Mostra só os textos de um bloco"></select>
  <label><input id="soAvisos" type="checkbox"> só com aviso</label></span>
  <button id="desfazer" class="sec" disabled title="Desfaz a última troca feita aqui. No editor do fluxo, Ctrl+Z faz o mesmo.">Desfazer a última troca</button>
  <button id="exportar" class="sec" title="Grava um CSV com os textos e uma coluna vazia para o texto novo, para quem revisa fora do editor">Exportar planilha</button>
  <button id="importar" class="sec" title="Lê a planilha revisada e mostra antes e depois. Nada muda até você aplicar.">Importar planilha</button>
  <span id="info" class="info nota"></span>
</div>
<section id="planilha" hidden>
  <h3 id="tituloDaPlanilha"></h3>
  <p id="resumoDaPlanilha" class="nota"></p>
  <ul id="problemas" class="avisos-texto"></ul>
  <table id="tabelaDaPlanilha" class="da-planilha"><thead><tr><th></th><th>Bloco</th><th>Antes</th><th>Depois</th></tr></thead><tbody id="mudancas"></tbody></table>
  <div class="botoes"><button id="aplicarPlanilha"></button> <button id="fecharPlanilha" class="sec">Fechar a planilha</button></div>
</section>
<div id="tabela"><table class="textos"><thead><tr><th>Bloco</th><th>Tipo</th><th>Texto</th><th>Tamanho</th></tr></thead><tbody id="linhas"></tbody></table>
<p id="vazio" class="vazio" hidden>Nenhum texto com esse filtro.</p></div>`;

export interface AcoesDosTextos {
  // Mostra o bloco na árvore (o fluxo precisa estar nela).
  revelarNaArvore: (fluxo: vscode.Uri, id: string) => Promise<void>;
  desenhar: (fluxo: vscode.Uri, id: string) => Promise<unknown>;
}

export interface MensagemDosTextos { tipo: string; id?: string; de?: string; para?: string; aceitar?: boolean; vez?: number; indice?: number; trocas?: TrocaDeTexto[] }

export class PainelTextos {
  private static abertos = new Map<string, PainelTextos>();
  readonly painel: vscode.WebviewPanel;
  itens: TextoDoBot[] = [];
  private pronto: Promise<void>;
  private avisarPronto: () => void = () => undefined;
  private relogio: ReturnType<typeof setTimeout> | undefined;
  // As trocas feitas aqui: o texto do arquivo logo depois, e como voltar.
  private trocas: { depois: string; volta: EdicaoDeTexto[] }[] = [];
  // A planilha aberta: os bytes ficam, para reler quando o fluxo muda.
  private arquivo: { nome: string; dados: Uint8Array } | null = null;
  planilha: PlanilhaLida | null = null;
  private readonly inscricoes: vscode.Disposable[] = [];

  static fechar(saiu: (arquivo: string) => boolean): void { [...PainelTextos.abertos.values()].filter((p) => saiu(p.fluxo.fsPath)).forEach((p) => p.painel.dispose()); }
  static de(fluxo: vscode.Uri): PainelTextos | null { return PainelTextos.abertos.get(fluxo.toString()) ?? null; }

  static async abrir(extensao: vscode.Uri, fluxo: vscode.Uri, acoes: AcoesDosTextos): Promise<PainelTextos> {
    let p = PainelTextos.abertos.get(fluxo.toString());
    if (p) p.painel.reveal(undefined, false);
    else p = new PainelTextos(extensao, fluxo, acoes);
    await p.pronto;
    p.atualizar();
    return p;
  }

  // A aba que estava aberta quando a IDE fechou.
  static async reabrir(extensao: vscode.Uri, painel: vscode.WebviewPanel, fluxo: vscode.Uri, acoes: AcoesDosTextos): Promise<void> {
    if (PainelTextos.de(fluxo)) { painel.dispose(); return; }
    const p = new PainelTextos(extensao, fluxo, acoes, painel);
    await p.pronto;
    p.atualizar();
  }

  private constructor(extensao: vscode.Uri, readonly fluxo: vscode.Uri, private readonly acoes: AcoesDosTextos, reaberto?: vscode.WebviewPanel) {
    const daPagina = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(extensao, 'media')] };
    this.painel = reaberto ?? vscode.window.createWebviewPanel('blipflow.textos', `Textos: ${path.basename(fluxo.fsPath)}`, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, { ...daPagina, retainContextWhenHidden: true });
    if (reaberto) reaberto.webview.options = daPagina;
    this.painel.iconPath = vscode.Uri.joinPath(extensao, 'media', 'blipflow.svg');
    this.pronto = new Promise((r) => { this.avisarPronto = r; });
    this.painel.webview.onDidReceiveMessage((m) => this.receber(m).catch((e) => vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}`)));
    this.painel.webview.html = paginaDoPainel(this.painel.webview, extensao, { titulo: 'Textos do bot', script: 'textos.js', corpo: CORPO });
    const mesmo = (d: vscode.TextDocument) => d.uri.toString() === fluxo.toString();
    this.inscricoes.push(
      vscode.workspace.onDidChangeTextDocument((ev) => { if (mesmo(ev.document) && ev.contentChanges.length) this.agendar(); }),
      vscode.workspace.onDidSaveTextDocument((d) => { if (mesmo(d)) this.agendar(); }),
      vscode.workspace.onDidCloseTextDocument((d) => { if (mesmo(d)) this.agendar(); }),
    );
    this.painel.onDidDispose(() => {
      clearTimeout(this.relogio);
      this.inscricoes.forEach((d) => d.dispose());
      PainelTextos.abertos.delete(fluxo.toString());
    });
    PainelTextos.abertos.set(fluxo.toString(), this);
  }

  private agendar(): void { clearTimeout(this.relogio); this.relogio = setTimeout(() => this.atualizar(), 300); }

  // Lê o fluxo (o texto do editor, salvo ou não) e manda a tabela. O que a pessoa está escrevendo fica.
  atualizar(): void {
    clearTimeout(this.relogio);
    try { this.itens = api.listarTextos(entradaDe(this.fluxo)); } catch (e) {
      this.painel.webview.postMessage({ tipo: 'erro', texto: `Não consegui ler o fluxo: ${(e as Error).message}. A tabela mostra a última versão que deu para ler.` });
      return;
    }
    const sujo = !!docAberto(this.fluxo)?.isDirty;
    this.painel.title = `Textos: ${path.basename(this.fluxo.fsPath)}${sujo ? ' ●' : ''}`;
    this.painel.webview.postMessage({ tipo: 'conteudo', guardar: { fluxo: this.fluxo.fsPath, respostas: [] }, itens: this.itens, info: `${resumoDosTextos(this.itens)}${sujo ? ' · alterações por salvar' : ''}`, desfazer: this.trocas.length > 0 });
    if (this.arquivo) this.mostrarPlanilha();
  }

  private mostrarPlanilha(): void {
    try { this.planilha = this.arquivo && api.lerPlanilhaDeTextos(entradaDe(this.fluxo), this.arquivo.dados); } catch (e) {
      this.fecharPlanilha();
      throw e;
    }
    this.painel.webview.postMessage({ tipo: 'planilha', nome: this.arquivo?.nome, lida: this.planilha, resumo: this.planilha && resumoDaPlanilha(this.planilha) });
  }

  private fecharPlanilha(): void { this.arquivo = null; this.planilha = null; this.painel.webview.postMessage({ tipo: 'planilha', lida: null }); }

  // Grava o CSV com o texto do editor, salvo ou não.
  async exportar(destino?: vscode.Uri): Promise<vscode.Uri | undefined> {
    const r = api.exportarTextos(entradaDe(this.fluxo));
    const onde = destino ?? await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(this.fluxo.fsPath.replace(/\.json$/i, '') + '.textos.csv'), filters: { 'Planilha CSV': ['csv'] }, saveLabel: 'Exportar' });
    if (!onde) return undefined;
    try { await vscode.workspace.fs.writeFile(onde, Buffer.from(r.csv, 'utf8')); } catch (e) {
      throw new Error(`não consegui gravar ${path.basename(onde.fsPath)}. Se a planilha estiver aberta no Excel, feche-a e tente de novo (${(e as Error).message})`);
    }
    const mostrar = 'Mostrar na pasta';
    vscode.window.showInformationMessage(`Blipflow: ${resumoDaExportacao(r)}. Ela leva os textos do bot: mande só a quem deve revisá-los.`, mostrar)
      .then((e) => { if (e === mostrar) vscode.commands.executeCommand('revealFileInOS', onde); });
    return onde;
  }

  async importar(origem?: vscode.Uri): Promise<PlanilhaLida | null> {
    const de = origem ?? (await vscode.window.showOpenDialog({ canSelectMany: false, defaultUri: vscode.Uri.file(path.dirname(this.fluxo.fsPath)), filters: { 'Planilha CSV': ['csv', 'txt'] }, openLabel: 'Importar' }))?.[0];
    if (!de) return null;
    this.arquivo = { nome: path.basename(de.fsPath), dados: await vscode.workspace.fs.readFile(de) };
    this.mostrarPlanilha();
    return this.planilha;
  }

  // As linhas aceitas entram de uma vez no editor, e um "Desfazer a última troca" volta todas.
  private async aplicarPlanilha(trocas: TrocaDeTexto[]): Promise<number> {
    if (!trocas.length) return 0;
    const doc = await vscode.workspace.openTextDocument(this.fluxo);
    await this.gravarNoEditor(api.trocarTextos({ texto: doc.getText(), arquivo: this.fluxo.fsPath }, trocas));
    this.atualizar();
    if (!this.planilha?.mudancas.length) this.fecharPlanilha();
    vscode.window.showInformationMessage(`Blipflow: ${trocas.length === 1 ? '1 texto trocado' : `${trocas.length} textos trocados`} no editor. Confira e salve o fluxo.`);
    return trocas.length;
  }

  private async gravarNoEditor(r: TextosTrocados): Promise<void> {
    if (!r.edicoes.length) return;
    await this.editar(r.edicoes);
    this.trocas.push({ depois: r.texto, volta: r.volta });
  }

  // Aplica as trocas no editor do fluxo, sem salvar. O fluxo precisa de um editor, para o Ctrl+Z valer.
  private async editar(edicoes: EdicaoDeTexto[]): Promise<vscode.TextDocument> {
    const doc = await vscode.workspace.openTextDocument(this.fluxo);
    if (!vscode.window.visibleTextEditors.some((e) => e.document === doc)) await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preview: false, preserveFocus: true });
    const ws = new vscode.WorkspaceEdit();
    for (const e of edicoes) ws.replace(this.fluxo, new vscode.Range(doc.positionAt(e.inicio), doc.positionAt(e.fim)), e.texto);
    if (!await vscode.workspace.applyEdit(ws)) throw new Error('o editor não aceitou a troca; nada mudou');
    return doc;
  }

  // Troca um texto. Com avisos e sem "aceitar", não troca: devolve os avisos, que o painel mostra com o segundo botão.
  async aplicar(m: MensagemDosTextos): Promise<{ trocou: boolean; avisos: AvisoDeTexto[] }> {
    const { id = '', de = '', para = '' } = m;
    const doc = await vscode.workspace.openTextDocument(this.fluxo);
    const entrada = { texto: doc.getText(), arquivo: this.fluxo.fsPath };
    const avisos = api.conferirTexto(entrada, id, para);
    if (avisos.length && !m.aceitar) { this.painel.webview.postMessage({ tipo: 'avisos', id, para, avisos, aplicar: true }); return { trocou: false, avisos }; }
    const r = api.trocarTexto(entrada, { id, de, para });
    await this.gravarNoEditor(r);
    this.painel.webview.postMessage({ tipo: 'aplicado', id });
    this.atualizar();
    return { trocou: r.edicoes.length > 0, avisos };
  }

  // Desfaz a última troca daqui. Se o arquivo mudou depois dela, não arrisca: o Ctrl+Z do editor sabe a ordem.
  async desfazer(): Promise<boolean> {
    const t = this.trocas.pop();
    if (!t) return false;
    const doc = await vscode.workspace.openTextDocument(this.fluxo);
    if (doc.getText() !== t.depois) {
      this.trocas = [];
      this.atualizar();
      vscode.window.showWarningMessage('Blipflow: o fluxo mudou depois da última troca feita na tabela. Use Ctrl+Z no editor do fluxo.');
      return false;
    }
    await this.editar(t.volta);
    this.atualizar();
    return true;
  }

  private coluna(): vscode.ViewColumn { const doc = docAberto(this.fluxo); return vscode.window.visibleTextEditors.find((e) => e.document === doc)?.viewColumn ?? vscode.ViewColumn.One; }

  // As ações do painel (também usadas pelos testes de integração).
  async receber(m: MensagemDosTextos): Promise<unknown> {
    const item = m.id ? this.itens.find((x) => x.id === m.id) : undefined;
    switch (m.tipo) {
      case 'pronto': this.avisarPronto(); return;
      case 'conferir': {
        let avisos: AvisoDeTexto[] = [];
        try { avisos = api.conferirTexto(entradaDe(this.fluxo), m.id ?? '', m.para ?? ''); } catch { return; /* o fluxo está no meio de uma edição */ }
        this.painel.webview.postMessage({ tipo: 'avisos', id: m.id, para: m.para, avisos });
        return avisos;
      }
      case 'aplicar': return this.aplicar(m);
      case 'desfazer': return this.desfazer();
      case 'exportar': return this.exportar();
      case 'importar': return this.importar();
      case 'aplicarPlanilha': return this.aplicarPlanilha(m.trocas ?? []);
      case 'fecharPlanilha': this.fecharPlanilha(); return;
      case 'texto': if (item) await irPara(this.fluxo, item.caminho, this.coluna()); return;
      case 'bloco':
        if (item) { await irPara(this.fluxo, caminhoDoBloco(entradaDe(this.fluxo).texto, item.blocoId), this.coluna()); await this.acoes.revelarNaArvore(this.fluxo, item.blocoId); }
        return;
      case 'desenho': if (item) await this.acoes.desenhar(this.fluxo, item.blocoId); return;
      // Quem usa a opção: a condição ou o script do aviso de número "indice".
      case 'uso': {
        const caminho = api.conferirTexto(entradaDe(this.fluxo), m.id ?? '', m.para ?? '')[m.indice ?? -1]?.caminho;
        if (caminho) await irPara(this.fluxo, caminho, this.coluna());
      }
    }
  }
}
