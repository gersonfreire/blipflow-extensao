// Diff visual de dois fluxos (o diff do blipflow num painel), com cada texto longo (script, mensagem)
// comparado lado a lado no editor de diferenças do VS Code, e o diff --md para colar no card.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { api, modeloDoDiff, htmlDoDiff, ModeloDiff, arquivoAoLado } from './nucleo';
import { entradaDe, irPara, caminhoDoBloco, paginaDoPainel } from './util';

export const ESQUEMA_TEXTO = 'blipflow-texto';

// Os dois lados de um "lado a lado", servidos como documentos só de leitura.
export class TextosDoDiff implements vscode.TextDocumentContentProvider {
  private readonly textos = new Map<string, string>();
  private n = 0;
  provideTextDocumentContent(uri: vscode.Uri): string { return this.textos.get(uri.path) ?? ''; }
  guardar(nome: string, texto: string, extensao: string): vscode.Uri {
    const chave = `/${++this.n}/${nome.replace(/[\\/:*?"<>|]/g, '_')}${extensao}`;
    this.textos.set(chave, texto);
    return vscode.Uri.from({ scheme: ESQUEMA_TEXTO, path: chave });
  }
}

const CORPO = `
<div class="barra">
  <button id="md" title="Grava o diff --md (Markdown para o card)">Gerar diff --md</button>
  <button id="conversas" title="Roda os mesmos roteiros nos dois fluxos e mostra, em cada cenário, o que muda na conversa">Comparar conversas</button>
  <button id="inverter" class="sec">Inverter</button>
  <button id="atualizar" class="sec" title="Compara de novo (os editores abertos valem, salvos ou não)">Atualizar</button>
</div>
<div id="conteudo"></div>`;

export class PainelDiff {
  readonly painel: vscode.WebviewPanel;
  modelo: ModeloDiff | null = null;
  private pronto: Promise<void>;
  private avisarPronto: () => void = () => undefined;

  static async abrir(extensao: vscode.Uri, textos: TextosDoDiff, antes: vscode.Uri, depois: vscode.Uri): Promise<PainelDiff> {
    const p = new PainelDiff(extensao, textos, antes, depois);
    await p.pronto;
    p.atualizar();
    return p;
  }

  private constructor(extensao: vscode.Uri, private readonly textos: TextosDoDiff, public antes: vscode.Uri, public depois: vscode.Uri) {
    this.painel = vscode.window.createWebviewPanel('blipflow.diff', this.titulo(), vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(extensao, 'media')],
    });
    this.painel.iconPath = vscode.Uri.joinPath(extensao, 'media', 'blipflow.svg');
    this.pronto = new Promise((r) => { this.avisarPronto = r; });
    this.painel.webview.onDidReceiveMessage((m) => this.receber(m).catch((e) => vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}`)));
    this.painel.webview.html = paginaDoPainel(this.painel.webview, extensao, { titulo: 'Diff', script: 'diff.js', corpo: CORPO });
  }

  private titulo() { return `Diff: ${path.basename(this.antes.fsPath)} ↔ ${path.basename(this.depois.fsPath)}`; }

  atualizar(): ModeloDiff {
    this.modelo = modeloDoDiff(entradaDe(this.antes), entradaDe(this.depois));
    this.painel.title = this.titulo();
    this.painel.webview.postMessage({ tipo: 'conteudo', html: htmlDoDiff(this.modelo, { antes: vscode.workspace.asRelativePath(this.antes), depois: vscode.workspace.asRelativePath(this.depois) }) });
    return this.modelo;
  }

  // Abre os dois lados de uma linha da tabela no editor de diferenças.
  async ladoALado(alterado: number, linha: number): Promise<void> {
    const b = this.modelo?.alterados[alterado];
    const x = b?.linhas[linha];
    if (!b || !x) return;
    const ext = x.linguagem === 'javascript' ? '.js' : x.linguagem === 'json' ? '.json' : '.txt';
    const nome = `${b.titulo} ${x.campo}`;
    const a = this.textos.guardar(`${nome} (antes)`, x.antes ?? '', ext);
    const d = this.textos.guardar(`${nome} (depois)`, x.depois ?? '', ext);
    await vscode.commands.executeCommand('vscode.diff', a, d, `${b.titulo}: ${x.campo} (antes ↔ depois)`, { preview: true });
  }

  async receber(m: { tipo: string; id?: string; lado?: string; alterado?: number; linha?: number }): Promise<void> {
    switch (m.tipo) {
      case 'pronto': this.avisarPronto(); return;
      case 'atualizar': this.atualizar(); return;
      case 'inverter': [this.antes, this.depois] = [this.depois, this.antes]; this.atualizar(); return;
      case 'lado': await this.ladoALado(m.alterado ?? -1, m.linha ?? -1); return;
      case 'conversas': await vscode.commands.executeCommand('blipflow.compararConversas', this.antes, this.depois); return;
      case 'md': await gerarDiffMd(this.antes, this.depois); return;
      case 'bloco': {
        if (!m.id) return;
        const uri = m.lado === 'antes' ? this.antes : this.depois;
        await irPara(uri, caminhoDoBloco(entradaDe(uri).texto, m.id), vscode.ViewColumn.Beside);
      }
    }
  }
}

// Grava o diff --md num arquivo (pergunta onde, a menos que "destino" venha) e abre.
export async function gerarDiffMd(antes: vscode.Uri, depois: vscode.Uri, destino?: vscode.Uri, titulo?: string): Promise<vscode.Uri | undefined> {
  const out = destino ?? await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(arquivoAoLado(depois.fsPath, 'diff', '.md')), filters: { Markdown: ['md'] }, saveLabel: 'Gravar diff --md' });
  if (!out) return undefined;
  const md = api.diffMd(entradaDe(antes), entradaDe(depois), { titulo, nomeAntes: vscode.workspace.asRelativePath(antes), nomeDepois: vscode.workspace.asRelativePath(depois) });
  fs.mkdirSync(path.dirname(out.fsPath), { recursive: true });
  fs.writeFileSync(out.fsPath, md, 'utf8');
  if (!destino) await vscode.window.showTextDocument(out, { preview: false, viewColumn: vscode.ViewColumn.Beside });
  return out;
}
