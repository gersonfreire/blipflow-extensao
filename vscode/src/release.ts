// Preparar release: a versão nova da própria extensão no package.json, no package-lock.json e no CHANGELOG.md
// dela, antes da tag. Só aparece com o repositório do blipflow aberto. A lógica é a do preparar-release do
// CLI (src/release.js); aqui se escolhe a versão, se vê o diff no editor e se grava com "Gravar".
import * as vscode from 'vscode';
import * as path from 'path';
import { api, PlanoRelease } from './nucleo';

export class Release implements vscode.Disposable {
  private readonly ouvintes: vscode.Disposable[];

  constructor(
    private readonly saida: vscode.OutputChannel,
    private readonly textoSoLeitura: (nome: string, texto: string, extensao: string) => vscode.Uri,
  ) {
    this.ouvintes = [vscode.workspace.onDidChangeWorkspaceFolders(() => this.atualizarContexto())];
    this.atualizarContexto();
  }

  dispose(): void { this.ouvintes.forEach((d) => d.dispose()); }

  private atualizarContexto(): void {
    vscode.commands.executeCommand('setContext', 'blipflow.temExtensao', !!this.pastaDaExtensao());
  }

  // vscode/ do repositório aberto, ou a própria pasta vscode/ aberta.
  private pastaDaExtensao(): string | undefined {
    return (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file')
      .flatMap((f) => [path.join(f.uri.fsPath, 'vscode'), f.uri.fsPath]).find((p) => api.ehPastaDaExtensao(p));
  }

  private relatar(texto: string): void {
    this.saida.appendLine(`\n[${new Date().toLocaleTimeString()}] ${texto}`);
  }

  private async escolherVersao(pasta: string): Promise<string | undefined> {
    const p = api.proximasVersoes(pasta);
    const opcoes = [
      ...(p.escrita ? [{ label: p.escrita, description: 'a que o CHANGELOG já diz' }] : []),
      ...([[p.patch, 'patch: só correções'], [p.minor, 'minor: novidades'], [p.major, 'major: quebra de compatibilidade']] as const)
        .filter(([v]) => v !== p.escrita).map(([label, description]) => ({ label, description })),
      { label: 'Outra versão…', description: '' },
    ];
    const item = await vscode.window.showQuickPick(opcoes, { title: 'Preparar release da extensão', placeHolder: `Versão nova (a última é a ${p.ultima})` });
    if (!item) return undefined;
    if (item.label !== 'Outra versão…') return item.label;
    return vscode.window.showInputBox({
      title: 'Preparar release da extensão', prompt: `Versão nova, no formato X.Y.Z (a última é a ${p.ultima})`, value: p.minor,
      validateInput: (v) => (/^\d+\.\d+\.\d+$/.test(v.trim()) ? undefined : 'Use o formato X.Y.Z'),
    });
  }

  // Um dos três arquivos com alterações não salvas no editor: a prévia e a gravação valem para o disco.
  private avisarNaoSalvo(pasta: string, nomes: string[]): boolean {
    // No Windows o VS Code põe a letra da unidade em minúscula (c:\), e a pasta pode vir com C:\.
    const chave = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
    const alvos = new Set(nomes.map((n) => chave(path.join(pasta, n))));
    const sujo = vscode.workspace.textDocuments.find((d) => d.isDirty && d.uri.scheme === 'file' && alvos.has(chave(d.uri.fsPath)));
    if (sujo) vscode.window.showWarningMessage(`Blipflow release: ${path.basename(sujo.uri.fsPath)} tem alterações não salvas; salve ou descarte e rode de novo. Nada foi gravado.`);
    return !!sujo;
  }

  // Sem argumentos, pergunta a versão e a confirmação. Nos testes, opcoes responde pela pessoa
  // (confirmar: true grava, false não grava).
  async preparar(opcoes: { pasta?: string; versao?: string; data?: string; confirmar?: boolean } = {}): Promise<{ plano: PlanoRelease; gravados: string[] } | undefined> {
    if (!vscode.workspace.isTrusted) {
      vscode.window.showWarningMessage('Blipflow: preparar a release grava arquivos e só funciona numa pasta confiável (modo restrito do VS Code ligado).');
      return undefined;
    }
    const { confirmar } = opcoes;
    const pasta = opcoes.pasta ?? this.pastaDaExtensao();
    if (!pasta) {
      vscode.window.showWarningMessage('Blipflow release: abra o repositório do blipflow (a pasta com vscode/package.json e vscode/CHANGELOG.md).');
      return undefined;
    }
    const nomes = ['package.json', 'package-lock.json', 'CHANGELOG.md'];
    if (this.avisarNaoSalvo(pasta, nomes)) return undefined;
    const versao = opcoes.versao ?? await this.escolherVersao(pasta);
    if (!versao) return undefined;
    const plano = api.prepararRelease({ versao, pasta, data: opcoes.data });
    const relativo = (a: string) => vscode.workspace.asRelativePath(a);
    if (!plano.ok || !plano.mudou) {
      this.relatar(api.relatorioRelease(plano, { relativo }));
      if (confirmar === undefined) {
        this.saida.show(true);
        if (!plano.ok) vscode.window.showWarningMessage(`Blipflow release: ${plano.problemas[0]} Nada foi gravado.`);
        else vscode.window.showInformationMessage(`Blipflow release: os arquivos já estão prontos para a ${plano.versao}. O que falta está no painel Saída.`);
      }
      return { plano, gravados: [] };
    }
    if (confirmar === undefined) {
      for (const a of plano.arquivos.filter((x) => x.mudou)) {
        const nome = path.basename(a.arquivo);
        const depois = this.textoSoLeitura(path.parse(nome).name, a.depois, path.extname(nome));
        await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(a.arquivo), depois, `${nome} (atual ↔ ${plano.versao})`, { preview: false });
      }
    }
    const sim = confirmar ?? (await vscode.window.showInformationMessage(
      `Blipflow release: ${plano.anterior} → ${plano.versao}, com a data ${plano.data} no CHANGELOG. Gravar? Commit, push e tag continuam com você.`, 'Gravar')) === 'Gravar';
    if (!sim) { this.relatar(`preparar release ${plano.versao}: nada foi gravado.`); return { plano, gravados: [] }; }
    if (this.avisarNaoSalvo(pasta, nomes)) return { plano, gravados: [] };
    const gravados = api.gravarRelease(plano);
    this.relatar(api.relatorioRelease(plano, { relativo, diff: false, gravados }));
    if (confirmar === undefined) {
      this.saida.show(true);
      vscode.window.showInformationMessage(`Blipflow release: arquivos prontos para a ${plano.versao}. Falta o commit, o push e a tag ${plano.tag}; os comandos estão no painel Saída.`);
    }
    return { plano, gravados };
  }
}
