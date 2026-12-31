// Biblioteca de funções guardada no projeto: criar uma função (o .js, a entrada no biblioteca.json e o
// jsconfig.json da pasta, para o IntelliSense) e conferir a pasta. Offline: nada lê nem grava a
// Biblioteca do contrato, porque a API dela não é documentada; o conteúdo vai para o portal à mão.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { api, ARQUIVO_BIBLIOTECA, jsconfigDaBiblioteca, jsconfigDeAntes, textoDoJsconfig, textoDaBiblioteca, TIPOS_V2_BIBLIOTECA } from './nucleo';

const RE_CHAVE = /^[A-Za-z0-9]+$/;
const RE_VARIAVEL = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export interface DadosFuncao { chave: string; descricao?: string; entradas?: string[]; v2?: boolean }

export class Biblioteca {
  constructor(private readonly extensao: vscode.Uri, private readonly saida: vscode.OutputChannel) {}

  // A pasta: a do argumento (uma pasta, ou a de um biblioteca.json ou .js clicado no Explorer), a de
  // biblioteca.json do workspace, ou "biblioteca" na primeira pasta do workspace. Sem pasta aberta, a que a pessoa escolher.
  async pasta(uri?: vscode.Uri): Promise<string | undefined> {
    if (uri instanceof vscode.Uri && uri.scheme === 'file') {
      // Uma pasta que ainda não existe também vale (a Biblioteca nasce nela).
      if (!fs.existsSync(uri.fsPath)) return /\.(json|js)$/i.test(uri.fsPath) ? path.dirname(uri.fsPath) : uri.fsPath;
      return fs.statSync(uri.fsPath).isDirectory() ? uri.fsPath : path.dirname(uri.fsPath);
    }
    const achados = await vscode.workspace.findFiles(`**/${ARQUIVO_BIBLIOTECA}`, '**/{node_modules,.git}/**', 20);
    if (achados.length === 1) return path.dirname(achados[0].fsPath);
    if (achados.length > 1) {
      const item = await vscode.window.showQuickPick(achados.map((u) => ({ label: vscode.workspace.asRelativePath(path.dirname(u.fsPath)), pasta: path.dirname(u.fsPath) })), { placeHolder: 'Qual Biblioteca de funções?' });
      return item?.pasta;
    }
    const raiz = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (raiz) return path.join(raiz, 'biblioteca');
    // Sem pasta aberta, a pessoa escolhe a pasta da Biblioteca.
    return (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, title: 'Pasta da Biblioteca de funções', openLabel: 'Usar esta pasta' }))?.[0]?.fsPath;
  }

  // Grava o jsconfig.json (e, no Script 2.0, os tipos) se a pasta ainda não tem; nunca por cima, a não ser
  // do que a própria extensão gravou até a 0.7.0 e ninguém mudou.
  prepararIntelliSense(pasta: string, v2: boolean): string[] {
    const criados: string[] = [];
    const jsconfig = path.join(pasta, 'jsconfig.json');
    if (!fs.existsSync(jsconfig) || jsconfigDeAntes(fs.readFileSync(jsconfig, 'utf8'))) { fs.writeFileSync(jsconfig, textoDoJsconfig(jsconfigDaBiblioteca(v2)), 'utf8'); criados.push('jsconfig.json'); }
    const tipos = path.join(pasta, TIPOS_V2_BIBLIOTECA);
    if (v2 && !fs.existsSync(tipos)) {
      fs.mkdirSync(path.dirname(tipos), { recursive: true });
      fs.copyFileSync(path.join(this.extensao.fsPath, 'tipos', 'blip-script-v2.d.ts'), tipos);
      criados.push(TIPOS_V2_BIBLIOTECA.split(path.sep).join('/'));
    }
    return criados;
  }

  // Cria uma função. Sem "dados", pergunta a chave, as entradas e a descrição.
  async nova(uri?: vscode.Uri, dados?: DadosFuncao): Promise<vscode.Uri | undefined> {
    const pasta = await this.pasta(uri);
    if (!pasta) return undefined;
    const existe = fs.existsSync(path.join(pasta, ARQUIVO_BIBLIOTECA));
    let d = dados;
    if (!d) {
      const chave = await vscode.window.showInputBox({
        title: 'Nova função da Biblioteca', prompt: 'Chave (o nome da função no portal): letras, sem espaços nem caracteres especiais',
        validateInput: (v) => (RE_CHAVE.test(v.trim()) ? undefined : 'Só letras (e números), sem espaços nem caracteres especiais'),
      });
      if (!chave) return undefined;
      const ents = await vscode.window.showInputBox({
        title: `Nova função ${chave.trim()}`, prompt: 'Variáveis de entrada, separadas por vírgula (pode ficar vazio)',
        validateInput: (v) => (v.split(',').map((s) => s.trim()).filter(Boolean).every((s) => RE_VARIAVEL.test(s)) ? undefined : 'Cada entrada precisa ser um nome de variável'),
      });
      if (ents === undefined) return undefined;
      const descricao = await vscode.window.showInputBox({ title: `Nova função ${chave.trim()}`, prompt: 'Descrição (opcional)' });
      if (descricao === undefined) return undefined;
      let v2: boolean | undefined;
      if (!existe) {
        const versao = await vscode.window.showQuickPick([{ label: 'ES5', description: 'como o Executar script (padrão)', v2: false }, { label: 'Script 2.0', description: 'como o Executar script 2.0', v2: true }], { placeHolder: 'Que JavaScript as funções desta Biblioteca usam? (a ajuda do Blip não diz; confira no portal)' });
        if (!versao) return undefined;
        v2 = versao.v2;
      }
      d = { chave: chave.trim(), descricao: descricao.trim() || undefined, entradas: ents.split(',').map((s) => s.trim()).filter(Boolean), v2 };
    }
    const r = api.novaFuncaoBiblioteca(pasta, d);
    const v2 = api.lerBiblioteca(pasta).v2;
    const criados = this.prepararIntelliSense(pasta, v2);
    this.saida.appendLine(`\n[${new Date().toLocaleTimeString()}] biblioteca nova ${d.chave}\n  ${r.arquivo}${existe ? '' : `\n  ${r.manifesto}`}${criados.map((c) => `\n  ${path.join(pasta, c)}`).join('')}`);
    const arquivo = vscode.Uri.file(r.arquivo);
    if (!dados) await vscode.window.showTextDocument(arquivo, { preview: false });
    return arquivo;
  }

  // Confere a pasta e põe o relatório no painel Saída.
  async conferir(uri?: vscode.Uri, mostrar = true): Promise<{ erros: number; avisos: number } | undefined> {
    const pasta = await this.pasta(uri);
    if (!pasta) return undefined;
    const r = textoDaBiblioteca(pasta);
    this.saida.appendLine(`\n[${new Date().toLocaleTimeString()}] biblioteca conferir ${pasta}\n${r.texto}`);
    if (mostrar) {
      this.saida.show(true);
      (r.erros ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(`Blipflow: Biblioteca com ${r.erros} erro(s) e ${r.avisos} aviso(s); veja o painel Saída.`);
    }
    return { erros: r.erros, avisos: r.avisos };
  }
}
