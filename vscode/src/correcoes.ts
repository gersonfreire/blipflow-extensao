// Correção rápida (lâmpada) para o achado "match" do lint-script nos scripts abertos à parte: troca
// x.match(/re/) por /re/.exec(x) ou /re/.test(x). A lógica está em nucleo/correcoes.ts.
import * as vscode from 'vscode';
import { correcoesDeMatch } from './nucleo';

export class CorrecoesDoScript implements vscode.CodeActionProvider {
  static readonly tipos = [vscode.CodeActionKind.QuickFix];

  provideCodeActions(doc: vscode.TextDocument, _faixa: vscode.Range, ctx: vscode.CodeActionContext): vscode.CodeAction[] {
    const acoes: vscode.CodeAction[] = [];
    for (const d of ctx.diagnostics) {
      if (d.code !== 'match' || !String(d.source).startsWith('blipflow')) continue;
      const linha = doc.lineAt(d.range.start.line);
      for (const c of correcoesDeMatch(linha.text, d.range.start.character)) {
        const a = new vscode.CodeAction(c.titulo, vscode.CodeActionKind.QuickFix);
        a.edit = new vscode.WorkspaceEdit();
        a.edit.replace(doc.uri, new vscode.Range(linha.lineNumber, c.inicio, linha.lineNumber, c.fim), c.texto);
        a.diagnostics = [d];
        a.isPreferred = c.preferida;
        acoes.push(a);
      }
    }
    return acoes;
  }
}
