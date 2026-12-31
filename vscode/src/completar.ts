// Autocompletar e hover das variáveis do Builder ({{...}}) nos fluxos, nas especificações JSON e nos
// scripts abertos à parte; no Script 2.0, também os nomes em context.getVariableAsync('...').
import * as vscode from 'vscode';
import * as fs from 'fs';
import {
  api, pareceFluxo, modeloDoFluxo, variaveisDoFluxo, variaveisParaCompletar, contextoDeVariavel,
  contextoDeVariavelNoScript, descreverVariavel, Variavel,
} from './nucleo';
import { Espelhos } from './scripts';
import { Arvore } from './arvore';

interface DoFluxo { contexto: string[]; recursos: string[] }

export class Variaveis implements vscode.CompletionItemProvider, vscode.HoverProvider {
  private cache: { chave: string; dados: DoFluxo } | null = null;

  constructor(private readonly espelhos: Espelhos, private readonly arvore: Arvore) {}

  // O fluxo de onde vêm as variáveis de contexto e os Recursos: o próprio documento, o fluxo do script
  // aberto à parte ou o fluxo mostrado na árvore.
  private textoDoFluxo(doc: vscode.TextDocument): { chave: string; texto: string } | null {
    if (doc.languageId !== 'javascript' && pareceFluxo(doc.getText())) return { chave: `${doc.uri}@${doc.version}`, texto: doc.getText() };
    const m = this.espelhos.meta(doc.uri);
    const uri = m ? vscode.Uri.file(m.fluxo) : this.arvore.uri;
    if (!uri) return null;
    const aberto = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (aberto) return { chave: `${aberto.uri}@${aberto.version}`, texto: aberto.getText() };
    try {
      const st = fs.statSync(uri.fsPath);
      return { chave: `${uri}@${st.mtimeMs}`, texto: fs.readFileSync(uri.fsPath, 'utf8') };
    } catch { return null; }
  }

  private dados(doc: vscode.TextDocument): DoFluxo {
    const t = this.textoDoFluxo(doc);
    if (!t) return { contexto: [], recursos: [] };
    if (this.cache && this.cache.chave === t.chave) return this.cache.dados;
    let dados: DoFluxo = { contexto: [], recursos: [] };
    try { dados = { contexto: variaveisDoFluxo(api.lerFluxo({ texto: t.texto }).fluxo), recursos: modeloDoFluxo(t.texto).recursos.map((r) => r.nome) }; } catch { /* JSON inválido */ }
    this.cache = { chave: t.chave, dados };
    return dados;
  }

  provideCompletionItems(doc: vscode.TextDocument, pos: vscode.Position): vscode.CompletionItem[] | undefined {
    const antes = doc.lineAt(pos.line).text.slice(0, pos.character);
    const ehScript = doc.languageId === 'javascript';
    if (ehScript && !this.espelhos.ehEspelho(doc.uri)) return undefined;
    const chaves = contextoDeVariavel(antes);
    const noScript = !chaves && ehScript ? contextoDeVariavelNoScript(antes) : null;
    const ctx = chaves || noScript;
    if (!ctx) return undefined;
    const d = this.dados(doc);
    const lista: Variavel[] = noScript
      ? d.contexto.map((nome) => ({ nome, descricao: 'Variável de contexto usada neste fluxo', tipo: 'contexto' as const }))
      : variaveisParaCompletar(d.contexto, d.recursos);
    const depois = doc.lineAt(pos.line).text.slice(pos.character);
    const fecha = chaves && !/^\s*\}\}/.test(depois);
    const faixa = new vscode.Range(pos.line, ctx.inicio, pos.line, pos.character);
    return lista.map((v, i) => {
      const item = new vscode.CompletionItem(v.nome, v.tipo === 'recurso' ? vscode.CompletionItemKind.Module : v.tipo === 'contexto' ? vscode.CompletionItemKind.Variable : vscode.CompletionItemKind.Constant);
      item.detail = v.tipo === 'sistema' ? 'variável do Blip' : v.tipo === 'recurso' ? 'Recurso' : v.tipo === 'contexto' ? 'variável de contexto' : 'modelo';
      item.documentation = v.descricao;
      item.range = faixa;
      item.insertText = v.tipo !== 'modelo' && fecha ? `${v.nome}}}` : v.nome;
      item.sortText = `${v.tipo === 'contexto' ? 0 : v.tipo === 'recurso' ? 1 : 2}${String(i).padStart(4, '0')}`;
      if (v.tipo === 'modelo') item.command = { command: 'editor.action.triggerSuggest', title: '' };
      return item;
    });
  }

  provideHover(doc: vscode.TextDocument, pos: vscode.Position): vscode.Hover | undefined {
    const linha = doc.lineAt(pos.line).text;
    const re = /\{\{\s*([^{}\s]+)\s*\}\}/g;
    for (const m of linha.matchAll(re)) {
      const ini = m.index ?? 0;
      if (pos.character < ini || pos.character > ini + m[0].length) continue;
      const d = this.dados(doc);
      const desc = descreverVariavel(m[1], d.contexto, d.recursos);
      if (!desc) return undefined;
      return new vscode.Hover(new vscode.MarkdownString().appendCodeblock(`{{${m[1]}}}`, 'text').appendText(desc), new vscode.Range(pos.line, ini, pos.line, ini + m[0].length));
    }
    return undefined;
  }
}
