// Formatar ao salvar (ligado por padrão no Antigravity) reformata o que o Builder e a extensão escreveram.
// Não há como evitar por gravação: o formatador roda depois do onWillSaveTextDocument, e repor o texto no
// arquivo depois de salvar pode deixar a gravação seguinte presa para sempre (#6). Então a extensão avisa e
// oferece desligar só neste projeto.
import * as vscode from 'vscode';

const DESLIGAR = 'Desligar neste projeto';
const NUNCA = 'Não perguntar de novo';
const CHAVE = 'blipflow.formatarAoSalvar.naoPerguntar';
const LINGUAGENS = ['json', 'jsonc', 'javascript']; // fluxos e .subbot.json; scripts abertos

export class AvisoDeFormatar {
  private perguntou = false; // no máximo uma vez por janela

  constructor(private memoria: vscode.Memento) {}

  // Para um fluxo, um .subbot.json ou um script aberto.
  async conferir(doc: vscode.TextDocument): Promise<void> {
    if (this.perguntou || this.memoria.get(CHAVE) || !vscode.workspace.getConfiguration('editor', doc).get('formatOnSave')) return;
    this.perguntou = true;
    const texto = 'Blipflow: Formatar ao salvar está ligado. O editor vai reformatar o fluxo, o subbot e os scripts que você salvar.';
    // Sem pasta aberta não há configuração de projeto para mudar.
    const botoes = vscode.workspace.workspaceFolders ? [DESLIGAR, NUNCA] : [NUNCA];
    const r = await vscode.window.showWarningMessage(texto, ...botoes);
    if (r === NUNCA) await this.memoria.update(CHAVE, true);
    if (r !== DESLIGAR) return;
    for (const languageId of LINGUAGENS) {
      await vscode.workspace.getConfiguration('editor', { languageId }).update('formatOnSave', false, vscode.ConfigurationTarget.Workspace, true);
    }
  }
}
