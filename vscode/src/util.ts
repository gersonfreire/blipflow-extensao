// Utilidades comuns aos comandos da extensão.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { api, Caminho, EntradaTexto, UsoVariavel, pareceFluxo } from './nucleo';

export const ehJson = (d: vscode.TextDocument) => d.languageId === 'json' || d.languageId === 'jsonc';
export const ehFluxo = (d: vscode.TextDocument) => ehJson(d) && pareceFluxo(d.getText());

// O documento aberto de um arquivo, se houver (para usar o texto ainda não salvo).
export const docAberto = (uri: vscode.Uri) => vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());

// Entrada para o blipflow: o texto do editor (salvo ou não) ou o arquivo do disco.
export function entradaDe(uri: vscode.Uri): EntradaTexto {
  const d = docAberto(uri);
  return { texto: d ? d.getText() : fs.readFileSync(uri.fsPath, 'utf8'), arquivo: uri.fsPath };
}

// Seleciona no editor o trecho de um caminho JSON (linhas e colunas do blipflow começam em 1).
export async function irPara(uri: vscode.Uri, caminho: Caminho, coluna = vscode.ViewColumn.Active): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument(uri);
  const ed = await vscode.window.showTextDocument(doc, { preview: false, preserveFocus: false, viewColumn: coluna });
  const p = api.localizar(doc.getText(), caminho);
  const faixa = new vscode.Range(p.linha - 1, p.coluna - 1, p.fimLinha - 1, p.fimColuna - 1);
  ed.selection = new vscode.Selection(faixa.start, faixa.end);
  ed.revealRange(faixa, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  return ed;
}

// Seleciona no editor só o nome da variável de um uso (o caminho leva ao valor inteiro, que pode ser um script).
export async function irParaUso(uri: vscode.Uri, uso: UsoVariavel): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument(uri);
  const u = api.variaveis([{ texto: doc.getText() }]).variaveis.flatMap((v) => v.usos)
    .find((x) => x.nome === uso.nome && x.inicio === uso.inicio && x.acesso === uso.acesso && x.naChave === uso.naChave && x.caminho.join('\u0000') === uso.caminho.join('\u0000'));
  if (!u) return irPara(uri, uso.caminho);
  const ed = await vscode.window.showTextDocument(doc, { preview: false, preserveFocus: false });
  const faixa = new vscode.Range(u.linha - 1, u.coluna - 1, u.fimLinha - 1, u.fimColuna - 1);
  ed.selection = new vscode.Selection(faixa.start, faixa.end);
  ed.revealRange(faixa, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  return ed;
}

// O mesmo arquivo? No Windows o VS Code põe a letra da unidade em minúscula (c:\), e um caminho pode vir com C:\.
export function mesmoArquivo(a: string, b: string): boolean {
  const chave = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return chave(a) === chave(b);
}

// Caminho do título de um bloco no arquivo (com ou sem o envelope do "Baixar fluxo").
export function caminhoDoBloco(texto: string, id: string): Caminho {
  const { envelope } = api.lerFluxo({ texto });
  return [...(envelope ? ['flow'] : []), id, '$title'];
}

const nonce = () => Array.from({ length: 24 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 62)]).join('');

// Página de um painel: CSS e script da pasta media/, com política de conteúdo restrita.
// script: um arquivo ou uma lista (carregados na ordem); classe: classe do <body> (ex.: tela-cheia).
export function paginaDoPainel(webview: vscode.Webview, extensao: vscode.Uri, { titulo, script, corpo, classe }: { titulo: string; script: string | string[]; corpo: string; classe?: string }): string {
  const n = nonce();
  const css = webview.asWebviewUri(vscode.Uri.joinPath(extensao, 'media', 'painel.css'));
  const js = ([] as string[]).concat(script).map((s) => `<script nonce="${n}" src="${webview.asWebviewUri(vscode.Uri.joinPath(extensao, 'media', s))}"></script>`).join('');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${n}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0"><link rel="stylesheet" href="${css}"><title>${titulo}</title></head>
<body${classe ? ` class="${classe}"` : ''}>${corpo}${js}</body></html>`;
}

// Fluxos, roteiros e demandas rodam scripts no sandbox: só em pasta (ou janela sem pasta) confiável.
export function exigirConfianca(oQue: string): boolean {
  if (vscode.workspace.isTrusted) return true;
  avisarModoRestrito(`${oQue} roda os scripts do fluxo no simulador`);
  return false;
}

// Há uma pasta aberta na janela? Sem nenhuma, a janela também pode estar no modo restrito.
export const temPasta = () => !!vscode.workspace.workspaceFolders?.length;

// O aviso do modo restrito, com o botão que abre a tela de confiança do VS Code. Quem decide confiar é a pessoa.
export function avisarModoRestrito(motivo: string): void {
  vscode.window.showWarningMessage(`Blipflow: ${motivo} e só funciona ${temPasta() ? 'numa pasta confiável' : 'numa janela confiável'} (o modo restrito do VS Code está ligado).`, 'Gerenciar confiança')
    .then((b) => { if (b) vscode.commands.executeCommand('workbench.trust.manage'); });
}

// O aviso do que só funciona com uma pasta aberta, com o botão para abrir uma.
export function avisarSemPasta(motivo: string): void {
  vscode.window.showWarningMessage(`Blipflow: ${motivo}. Abra uma pasta no VS Code para continuar.`, 'Abrir pasta…')
    .then((b) => { if (b) vscode.commands.executeCommand('vscode.openFolder'); });
}
