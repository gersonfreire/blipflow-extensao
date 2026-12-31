// Editor do subbot: um formulário sobre o .subbot.json, com a pré-visualização do fluxo que o
// "subbot gerar" monta a partir dele (sem gravar o fluxo nem rodar o roteiro). É um editor
// personalizado do VS Code sobre o próprio documento de texto: salvar, desfazer e refazer são os do
// arquivo, e o arquivo continua sendo a fonte da verdade (edite o JSON ao lado e o formulário acompanha).
import * as vscode from 'vscode';
import * as path from 'path';
import { aplicarEdicao, Edicao, esc, formatarSpec, htmlDoFormulario, lerSpecDoTexto, previaDoSubbot, Previa } from './nucleo';
import { paginaDoPainel } from './util';

export const TIPO_EDITOR_SUBBOT = 'blipflow.subbot';

const CORPO = `
<div class="barra">
  <button id="gerar" title="Grava o fluxo do subbot num arquivo (subbot gerar), com a conferência e o roteiro">Gerar fluxo…</button>
  <button id="texto" class="sec" title="Abre o .subbot.json como texto ao lado">Abrir como texto</button>
  <span id="info" class="info nota"></span>
</div>
<div class="editor-subbot">
  <div id="formulario" class="formulario"></div>
  <div id="previa" class="previa">
    <div class="barra"><b>Pré-visualização</b> <button id="ajustar" class="sec">Ajustar</button> <span id="resumo" class="nota"></span></div>
    <div id="area" class="area-desenho"></div>
    <ul id="problemas" class="problemas"></ul>
  </div>
</div>`;

export interface Sessao { doc: vscode.TextDocument; painel: vscode.WebviewPanel; abertos: Set<number>; previa: Previa | null; nota: string | null; enviar: () => void }

export class EditorSubbot implements vscode.CustomTextEditorProvider {
  private readonly sessoes = new Map<string, Sessao>();

  constructor(private readonly extensao: vscode.Uri, private readonly aoAbrir: (doc: vscode.TextDocument) => void) {}

  static registrar(extensao: vscode.Uri, aoAbrir: (doc: vscode.TextDocument) => void): { provedor: EditorSubbot; registro: vscode.Disposable } {
    const provedor = new EditorSubbot(extensao, aoAbrir);
    const registro = vscode.window.registerCustomEditorProvider(TIPO_EDITOR_SUBBOT, provedor, { webviewOptions: { retainContextWhenHidden: true } });
    return { provedor, registro };
  }

  // Para os testes de integração: a sessão aberta de um arquivo.
  sessao(uri: vscode.Uri): Sessao | undefined { return this.sessoes.get(uri.toString()); }

  resolveCustomTextEditor(doc: vscode.TextDocument, painel: vscode.WebviewPanel): void {
    painel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensao, 'media')] };
    painel.webview.html = paginaDoPainel(painel.webview, this.extensao, { titulo: 'Subbot', script: ['zoom.js', 'subbot.js'], corpo: CORPO, classe: 'tela-cheia' });
    const base = path.dirname(doc.uri.fsPath);
    this.aoAbrir(doc);
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const s: Sessao = {
      doc, painel, abertos: new Set(), previa: null, nota: null,
      enviar: () => {
        const texto = doc.getText();
        const { spec, erro } = lerSpecDoTexto(texto);
        const previa = previaDoSubbot(texto, base);
        s.previa = previa;
        const problemas = [...previa.erros.map((t) => `<li class="erro">✗ ${esc(t)}</li>`), ...previa.avisos.map((t) => `<li class="aviso">! ${esc(t)}</li>`)].join('');
        painel.webview.postMessage({
          tipo: 'estado',
          formulario: spec ? htmlDoFormulario(spec, base, [...s.abertos]) : `<p class="nota erro">${esc(erro)}</p><p>Corrija o JSON no editor de texto (botão "Abrir como texto"); o formulário volta quando o arquivo for lido.</p>`,
          svg: previa.svg, ok: previa.ok,
          resumo: previa.ok ? `${previa.resumo} · início "${previa.inicio}"` : `${previa.erros.length} problema(s): o fluxo não seria gravado`,
          problemas, nota: s.nota, info: `${path.basename(doc.uri.fsPath)}${doc.isDirty ? ' (não salvo)' : ''}`,
        });
        s.nota = null;
      },
    };
    this.sessoes.set(doc.uri.toString(), s);
    const inscricoes = [
      vscode.workspace.onDidChangeTextDocument((ev) => {
        if (ev.document.uri.toString() !== doc.uri.toString()) return;
        clearTimeout(relogio);
        relogio = setTimeout(() => s.enviar(), 250);
      }),
      vscode.workspace.onDidSaveTextDocument((d) => { if (d.uri.toString() === doc.uri.toString()) s.enviar(); }),
      painel.webview.onDidReceiveMessage((m) => this.receber(s, m).catch((e) => {
        painel.webview.postMessage({ tipo: 'falha', texto: (e as Error).message });
        vscode.window.showErrorMessage(`Blipflow subbot: ${(e as Error).message}`);
      })),
    ];
    painel.onDidDispose(() => {
      clearTimeout(relogio);
      inscricoes.forEach((d) => d.dispose());
      if (this.sessoes.get(doc.uri.toString()) === s) this.sessoes.delete(doc.uri.toString());
    });
  }

  // Aplica uma edição do formulário no documento (como uma edição de texto: dá para desfazer).
  async editar(s: Sessao, edicao: Edicao): Promise<boolean> {
    const texto = s.doc.getText();
    const { spec, erro } = lerSpecDoTexto(texto);
    if (!spec) throw new Error(`${erro}; corrija o JSON no editor de texto antes de usar o formulário`);
    const r = aplicarEdicao(spec, edicao);
    if (r.abrir !== null) s.abertos.add(r.abrir);
    if (edicao.op === 'removerBloco') s.abertos = new Set([...s.abertos].filter((i) => i < edicao.indice).concat([...s.abertos].filter((i) => i > edicao.indice).map((i) => i - 1)));
    if (edicao.op === 'moverBloco') s.abertos.delete(edicao.indice);
    if (edicao.op === 'moverBloco' && r.abrir !== null) s.abertos.add(r.abrir);
    s.nota = r.nota;
    const novo = formatarSpec(r.spec, texto);
    if (novo === texto) { s.enviar(); return false; }
    const ws = new vscode.WorkspaceEdit();
    ws.replace(s.doc.uri, new vscode.Range(s.doc.positionAt(0), s.doc.positionAt(texto.length)), novo);
    const ok = await vscode.workspace.applyEdit(ws);
    if (!ok) throw new Error('o VS Code não aceitou a alteração do arquivo');
    s.enviar();
    return true;
  }

  // As mensagens do formulário (também usadas pelos testes de integração).
  async receber(s: Sessao, m: { tipo: string; edicao?: Edicao; abertos?: number[] }): Promise<unknown> {
    switch (m.tipo) {
      case 'pronto': s.enviar(); return;
      case 'abertos': s.abertos = new Set((m.abertos || []).filter((i) => Number.isInteger(i))); return;
      case 'edicao': if (m.edicao) return this.editar(s, m.edicao); return;
      case 'texto': return vscode.window.showTextDocument(s.doc, { viewColumn: vscode.ViewColumn.Beside, preview: false });
      case 'gerar': {
        if (s.doc.isDirty && !(await s.doc.save())) throw new Error('não consegui salvar o .subbot.json antes de gerar');
        return vscode.commands.executeCommand('blipflow.gerarSubbot', s.doc.uri);
      }
    }
  }
}
