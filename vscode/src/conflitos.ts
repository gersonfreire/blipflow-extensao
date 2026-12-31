// Painel dos conflitos do merge: o valor da base e o de cada cópia lado a lado, para a equipe escolher. Cada
// escolha refaz o fluxo juntado e fica no arquivo *.escolhas.json ao lado dele, que o merge do CLI também lê.
import * as vscode from 'vscode';
import * as path from 'path';
import { SessaoMerge, htmlDosConflitos, textoDaOpcao, extensaoDoConflito, EscolhaMerge } from './nucleo';
import { TextosDoDiff } from './revisao';
import { docAberto, irPara, caminhoDoBloco, entradaDe, paginaDoPainel } from './util';

const CORPO = `
<div class="barra">
  <button id="abrir">Abrir o fluxo juntado</button>
  <button id="atualizar" class="sec" title="Junta de novo (os editores abertos valem, salvos ou não)">Atualizar</button>
  <button id="escolhas" class="sec" title="O arquivo onde as escolhas ficam guardadas">Abrir as escolhas</button>
  <span id="todos"></span>
</div>
<div id="conteudo"></div>`;

export class PainelConflitos {
  readonly painel: vscode.WebviewPanel;
  private pronto: Promise<void>;
  private avisarPronto: () => void = () => undefined;

  static async abrir(extensao: vscode.Uri, textos: TextosDoDiff, sessao: SessaoMerge, mostrarFluxo: (uri: vscode.Uri) => Promise<void>): Promise<PainelConflitos> {
    const p = new PainelConflitos(extensao, textos, sessao, mostrarFluxo);
    await p.pronto;
    p.mostrar();
    return p;
  }

  private constructor(extensao: vscode.Uri, private readonly textos: TextosDoDiff, readonly sessao: SessaoMerge, private readonly mostrarFluxo: (uri: vscode.Uri) => Promise<void>) {
    this.painel = vscode.window.createWebviewPanel('blipflow.conflitos', `Conflitos: ${path.basename(sessao.arquivos.saida)}`, vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(extensao, 'media')],
    });
    this.painel.iconPath = vscode.Uri.joinPath(extensao, 'media', 'blipflow.svg');
    this.pronto = new Promise((r) => { this.avisarPronto = r; });
    this.painel.webview.onDidReceiveMessage((m) => this.receber(m).catch((e) => vscode.window.showErrorMessage(`Blipflow merge: ${(e as Error).message}`)));
    this.painel.webview.html = paginaDoPainel(this.painel.webview, extensao, { titulo: 'Conflitos do merge', script: 'conflitos.js', corpo: CORPO });
  }

  mostrar(): void {
    const { resultado, arquivos } = this.sessao;
    this.painel.webview.postMessage({ tipo: 'conteudo', html: htmlDosConflitos(resultado, vscode.workspace.asRelativePath(arquivos.saida)), todos: resultado.pendentes > 1 ? this.sessao.nomes() : [] });
  }

  // Grava o fluxo juntado e as escolhas. Se o fluxo juntado foi editado depois do último merge, pergunta antes
  // de gravar por cima; com alterações não salvas no editor, não grava.
  private async gravar(): Promise<boolean> {
    const saida = vscode.Uri.file(this.sessao.arquivos.saida);
    const nome = path.basename(saida.fsPath);
    const sujo = [saida, vscode.Uri.file(this.sessao.arquivos.escolhas)].map(docAberto).find((d) => d?.isDirty);
    if (sujo) { vscode.window.showWarningMessage(`Blipflow merge: ${path.basename(sujo.uri.fsPath)} tem alterações não salvas; salve ou descarte e escolha de novo. Nada foi gravado.`); return false; }
    if (this.sessao.saidaMudou()) {
      const b = await vscode.window.showWarningMessage(`Blipflow merge: ${nome} mudou depois do último merge. Gravar de novo apaga essa mudança.`, { modal: true }, 'Gravar por cima');
      if (b !== 'Gravar por cima') return false;
    }
    this.sessao.gravar();
    return true;
  }

  async escolher(n: number | 'todos', lado: EscolhaMerge): Promise<boolean> {
    const antes = this.sessao.resultado;
    try { this.sessao.escolher(n, lado); } catch (e) { this.mostrar(); throw e; }
    let gravou = false;
    try { gravou = await this.gravar(); } finally { if (!gravou) this.sessao.resultado = antes; }
    this.mostrar();
    if (gravou && !this.sessao.resultado.pendentes) {
      vscode.window.showInformationMessage(`Blipflow merge: todos os conflitos têm escolha. Confira o fluxo juntado com o validar antes do push.`, 'Abrir o fluxo juntado')
        .then((b) => { if (b) this.mostrarFluxo(vscode.Uri.file(this.sessao.arquivos.saida)); });
    }
    return gravou;
  }

  // Dois lados de um conflito no editor de diferenças. com: a posição do lado da esquerda (0 é a base).
  async ladoALado(n: number, opcao: number, com = 0): Promise<void> {
    const c = this.sessao.resultado.conflitos[n - 1];
    const [a, b] = [c?.opcoes[com], c?.opcoes[opcao]];
    if (!c || !a || !b) return;
    const ext = extensaoDoConflito(c);
    const uri = (o: typeof a) => this.textos.guardar(`${c.bloco} (${o.lado})`, textoDaOpcao(o, c) ?? '', ext);
    await vscode.commands.executeCommand('vscode.diff', uri(a), uri(b), `${c.bloco} → ${c.onde} (${a.lado} ↔ ${b.lado})`, { preview: true });
  }

  async receber(m: { tipo: string; n?: number; opcao?: number; com?: number; valor?: string; nome?: string; id?: string }): Promise<void> {
    const { arquivos } = this.sessao;
    switch (m.tipo) {
      case 'pronto': this.avisarPronto(); return;
      case 'atualizar': this.sessao.rodar(); await this.gravar(); this.mostrar(); return;
      case 'abrir': await this.mostrarFluxo(vscode.Uri.file(arquivos.saida)); return;
      case 'escolhas': await vscode.window.showTextDocument(vscode.Uri.file(arquivos.escolhas), { viewColumn: vscode.ViewColumn.Beside }); return;
      case 'lado': await this.ladoALado(m.n ?? 0, m.opcao ?? -1, m.com); return;
      case 'todos': if (m.nome) await this.escolher('todos', m.nome); return;
      case 'escrito': await this.escolher(m.n ?? 0, { valor: m.valor ?? '' }); return;
      case 'usar': {
        const o = this.sessao.resultado.conflitos[(m.n ?? 0) - 1]?.opcoes[m.opcao ?? -1];
        if (o) await this.escolher(m.n!, o.lado);
        return;
      }
      case 'bloco': {
        if (!m.id) return;
        const saida = vscode.Uri.file(arquivos.saida);
        // Um bloco removido no resultado ainda existe na base.
        const uri = this.sessao.resultado.fluxo[m.id] ? saida : vscode.Uri.file(arquivos.base);
        await irPara(uri, caminhoDoBloco(entradaDe(uri).texto, m.id), vscode.ViewColumn.Beside);
      }
    }
  }
}
