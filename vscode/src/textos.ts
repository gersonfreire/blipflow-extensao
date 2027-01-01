// Painel "Textos do bot": tudo o que o contato lê (mensagens, menus, botões, respostas inválidas) numa tabela,
// para revisar sem abrir bloco por bloco. Aplicar muda só o texto, no editor do fluxo: Ctrl+Z desfaz, e quem
// salva é a pessoa. O que pode dar errado (limite do WhatsApp, variável que sumiu, opção usada numa condição)
// aparece enquanto ela escreve, e aplicar com aviso pede um segundo clique.
import * as vscode from 'vscode';
import * as path from 'path';
import { api, AvisoDeTexto, EdicaoDeTexto, TextoDoBot, resumoDosTextos } from './nucleo';
import { docAberto, entradaDe, irPara, caminhoDoBloco, paginaDoPainel } from './util';

const CORPO = `
<div class="barra">
  <input id="busca" type="search" placeholder="Procurar no texto ou no bloco" title="Mostra só as linhas que têm o que você digitar">
  <select id="bloco" title="Mostra só os textos de um bloco"></select>
  <label><input id="soAvisos" type="checkbox"> só com aviso</label>
  <button id="desfazer" class="sec" disabled title="Desfaz a última troca feita aqui. No editor do fluxo, Ctrl+Z faz o mesmo.">Desfazer a última troca</button>
  <span id="info" class="info nota"></span>
</div>
<table class="textos"><thead><tr><th>Bloco</th><th>Tipo</th><th>Texto</th><th>Tamanho</th></tr></thead><tbody id="linhas"></tbody></table>
<p id="vazio" class="vazio" hidden>Nenhum texto com esse filtro.</p>`;

export interface AcoesDosTextos {
  // Mostra o bloco na árvore (o fluxo precisa estar nela).
  revelarNaArvore: (fluxo: vscode.Uri, id: string) => Promise<void>;
  desenhar: (fluxo: vscode.Uri, id: string) => Promise<unknown>;
}

export interface MensagemDosTextos { tipo: string; id?: string; de?: string; para?: string; aceitar?: boolean; vez?: number; indice?: number }

export class PainelTextos {
  private static abertos = new Map<string, PainelTextos>();
  readonly painel: vscode.WebviewPanel;
  itens: TextoDoBot[] = [];
  private pronto: Promise<void>;
  private avisarPronto: () => void = () => undefined;
  private relogio: ReturnType<typeof setTimeout> | undefined;
  // As trocas feitas aqui: o texto do arquivo logo depois, e como voltar.
  private trocas: { depois: string; volta: EdicaoDeTexto[] }[] = [];
  private readonly inscricoes: vscode.Disposable[] = [];

  static de(fluxo: vscode.Uri): PainelTextos | null { return PainelTextos.abertos.get(fluxo.toString()) ?? null; }

  static async abrir(extensao: vscode.Uri, fluxo: vscode.Uri, acoes: AcoesDosTextos): Promise<PainelTextos> {
    let p = PainelTextos.abertos.get(fluxo.toString());
    if (p) p.painel.reveal(undefined, false);
    else p = new PainelTextos(extensao, fluxo, acoes);
    await p.pronto;
    p.atualizar();
    return p;
  }

  private constructor(extensao: vscode.Uri, readonly fluxo: vscode.Uri, private readonly acoes: AcoesDosTextos) {
    this.painel = vscode.window.createWebviewPanel('blipflow.textos', `Textos: ${path.basename(fluxo.fsPath)}`, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(extensao, 'media')],
    });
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
    this.painel.webview.postMessage({ tipo: 'conteudo', itens: this.itens, info: `${resumoDosTextos(this.itens)}${sujo ? ' · alterações por salvar' : ''}`, desfazer: this.trocas.length > 0 });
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
    if (r.edicoes.length) {
      await this.editar(r.edicoes);
      this.trocas.push({ depois: r.texto, volta: r.volta });
    }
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
