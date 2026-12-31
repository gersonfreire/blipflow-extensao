// Achados do validar, do lint-fluxo e do lint-script no painel Problemas: nos fluxos abertos (na linha
// do arquivo) e nos scripts abertos à parte (na linha do script).
import * as vscode from 'vscode';
import * as path from 'path';
import { diagnosticosDoFluxo, diagnosticosDoScript, pareceFluxo, Diagnostico, funcaoDoArquivo, diagnosticosDaFuncao, diagnosticosDoManifesto, ARQUIVO_BIBLIOTECA, arquivoInformado, diagnosticosDosInformados } from './nucleo';
import { Espelhos } from './scripts';

const ehJson = (d: vscode.TextDocument) => d.languageId === 'json' || d.languageId === 'jsonc';

export class Diagnosticos implements vscode.Disposable {
  readonly colecao = vscode.languages.createDiagnosticCollection('blipflow');
  private readonly esperas = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly espelhos: Espelhos) {}

  private get config() { return vscode.workspace.getConfiguration('blipflow.diagnosticos'); }

  agendar(doc: vscode.TextDocument): void {
    const chave = doc.uri.toString();
    const antes = this.esperas.get(chave);
    if (antes) clearTimeout(antes);
    this.esperas.set(chave, setTimeout(() => { this.esperas.delete(chave); this.conferir(doc); }, this.config.get<number>('atrasoMs', 300)));
  }

  conferir(doc: vscode.TextDocument): void {
    if (doc.isClosed) { this.colecao.delete(doc.uri); return; }
    if (!this.config.get<boolean>('ativos', true)) { this.colecao.delete(doc.uri); return; }
    let lista: Diagnostico[] | null = null;
    if (ehJson(doc)) {
      const texto = doc.getText();
      if (pareceFluxo(texto)) {
        const r = diagnosticosDoFluxo(texto, doc.uri.scheme === 'file' ? doc.uri.fsPath : undefined);
        if (r.invalido) return; // o editor de JSON já marca o erro de sintaxe; mantém os achados anteriores
        lista = r.diagnosticos;
      } else if (doc.uri.scheme === 'file' && path.basename(doc.uri.fsPath).toLowerCase() === ARQUIVO_BIBLIOTECA) {
        lista = diagnosticosDoManifesto(texto, doc.uri.fsPath);
      } else if (doc.uri.scheme === 'file') {
        const informado = arquivoInformado(doc.uri.fsPath);
        if (informado) lista = diagnosticosDosInformados(texto, informado);
      }
    } else {
      const m = this.espelhos.meta(doc.uri);
      if (m) lista = diagnosticosDoScript(doc.getText(), { funcao: m.funcao, v2: m.v2 });
      else if (doc.uri.scheme === 'file' && /\.js$/i.test(doc.uri.fsPath)) {
        // Uma função da Biblioteca de funções guardada no projeto.
        const b = funcaoDoArquivo(doc.uri.fsPath);
        if (b) lista = diagnosticosDaFuncao(doc.getText(), b.funcao, b.v2);
      }
    }
    if (!lista) { this.colecao.delete(doc.uri); return; }
    this.colecao.set(doc.uri, lista.map((d) => {
      const f = d.faixa;
      const x = new vscode.Diagnostic(new vscode.Range(f.linha, f.coluna, f.fimLinha, f.fimColuna), d.msg, d.nivel === 'erro' ? vscode.DiagnosticSeverity.Error : d.nivel === 'aviso' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information);
      x.source = d.origem;
      x.code = d.regra;
      return x;
    }));
  }

  esquecer(doc: vscode.TextDocument): void {
    const chave = doc.uri.toString();
    const antes = this.esperas.get(chave);
    if (antes) clearTimeout(antes);
    this.esperas.delete(chave);
    this.colecao.delete(doc.uri);
  }

  dispose(): void {
    for (const t of this.esperas.values()) clearTimeout(t);
    this.colecao.dispose();
  }
}
