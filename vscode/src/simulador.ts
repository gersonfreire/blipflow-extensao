// Os comandos Ligar o simulador e Abrir a página do simulador, e o bloco que a página pede para mostrar.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { api, blocoPedido, comoLigar, ehPastaDoSimulador, levarRoteador, paginaDoBot, paginaNoAr, pastasDoSimulador } from './nucleo';
import { avisarModoRestrito, caminhoDoBloco, ehFluxo, entradaDe, irPara } from './util';

const NOME = 'Blipflow simulador';
const ESPERA_MS = 15000;

export class Simulador implements vscode.Disposable {
  private readonly vigia = vscode.workspace.createFileSystemWatcher('**/mostrar.json');

  constructor(private readonly revelarNaArvore: (fluxo: vscode.Uri, id: string) => Promise<void>, falha: (e: unknown) => void) {
    const mostrar = (uri: vscode.Uri) => { this.mostrarBloco(uri).catch(falha); };
    this.vigia.onDidChange(mostrar); this.vigia.onDidCreate(mostrar);
  }
  dispose(): void { this.vigia.dispose(); }

  // A pasta do simulador que está aberta; sem ela, diz o que fazer.
  // Num workspace com várias pastas, pode ser qualquer uma delas, não só a do projeto.
  private async pasta(): Promise<string | null> {
    if (!vscode.workspace.isTrusted) { avisarModoRestrito('ligar o simulador roda um programa'); return null; }
    const pastas = await pastasDoSimulador((vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath));
    if (pastas.length === 1) return pastas[0];
    if (pastas.length) return (await vscode.window.showQuickPick(pastas.map((p) => ({ label: path.basename(p), description: p, p })), { placeHolder: 'Qual pasta do simulador?' }))?.p ?? null;
    vscode.window.showWarningMessage('Blipflow: abra a pasta de trabalho do simulador, a que "blipflow-simulador criar <pasta>" montou.');
    return null;
  }

  async ligar(oferecer = true): Promise<void> {
    const raiz = await this.pasta();
    if (!raiz) return;
    if (await paginaNoAr(raiz)) return this.oferecerPagina('O simulador já está ligado.');
    const como = comoLigar(raiz, vscode.workspace.getConfiguration('blipflow').get<string>('simulador.caminho', '').trim());
    const terminal = 'arquivo' in como
      ? vscode.window.createTerminal({ name: NOME, cwd: raiz, shellPath: 'node', shellArgs: [como.arquivo, 'iniciar', '.'] })
      : vscode.window.createTerminal({ name: NOME, cwd: raiz });
    terminal.show(true);
    if ('comando' in como) terminal.sendText(como.comando);
    for (const fim = Date.now() + ESPERA_MS; Date.now() < fim && terminal.exitStatus === undefined;) {
      if (await paginaNoAr(raiz)) { if (oferecer) this.oferecerPagina('Simulador ligado. Para desligar, feche o terminal dele.'); return; }
      await new Promise((ok) => setTimeout(ok, 300));
    }
    vscode.window.showWarningMessage(`Blipflow: o simulador não ligou. Veja o motivo no terminal "${NOME}". Se ele não está instalado, ponha a pasta blipflow-simulador ao lado desta ou preencha blipflow.simulador.caminho.`);
  }

  private oferecerPagina(texto: string): void {
    vscode.window.showInformationMessage(`Blipflow: ${texto}`, 'Abrir a página').then((b) => { if (b) vscode.commands.executeCommand('blipflow.abrirPaginaDoSimulador'); });
  }

  // Numa aba da IDE; se o editor não tem o navegador simples, no navegador do sistema.
  async abrirPagina(bot?: string): Promise<void> {
    const raiz = await this.pasta();
    if (!raiz) return;
    const noAr = await paginaNoAr(raiz); const pagina = noAr && bot ? paginaDoBot(noAr, bot) : noAr;
    if (!pagina) {
      const b = await vscode.window.showWarningMessage('Blipflow: o simulador desta pasta está desligado.', 'Ligar o simulador');
      if (b) await this.ligar();
      return;
    }
    try { await vscode.commands.executeCommand('simpleBrowser.show', pagina); } catch { await vscode.env.openExternal(vscode.Uri.parse(pagina, true)); }
  }

  // O roteador e os bots já baixados, na página do simulador. Liga o simulador se for preciso.
  async levar(nome: string, projeto: string, saida: vscode.OutputChannel): Promise<string | undefined> {
    const raiz = await this.pasta();
    if (!raiz) return undefined;
    const como = comoLigar(raiz, vscode.workspace.getConfiguration('blipflow').get<string>('simulador.caminho', '').trim());
    if (!('arquivo' in como)) { vscode.window.showWarningMessage('Blipflow: para levar o roteador, preencha blipflow.simulador.caminho com a pasta do blipflow-simulador.'); return undefined; }
    const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Blipflow: levando ${nome} para o simulador` }, () => levarRoteador({ arquivo: como.arquivo, simulador: raiz, nome, projeto }));
    saida.appendLine(`\nLevar ${nome} para o simulador\n  ${r.texto.replace(/\n/g, '\n  ')}`);
    if (!(await paginaNoAr(raiz))) await this.ligar(false);
    if (await paginaNoAr(raiz)) await this.abrirPagina(r.roteador);
    return r.roteador;
  }

  // Clicaram em "na IDE" num bloco do depurador. O fluxo aberto que tem o bloco vale antes do rascunho do simulador.
  async mostrarBloco(pedido: vscode.Uri): Promise<void> {
    const pasta = path.dirname(pedido.fsPath);
    if (!ehPastaDoSimulador(pasta)) return;
    const p = blocoPedido(fs.readFileSync(pedido.fsPath, 'utf8'));
    if (!p) return;
    const tem = (uri: vscode.Uri) => { try { return !!api.lerFluxo(entradaDe(uri)).fluxo[p.id]; } catch { return false; } };
    const abertos = [vscode.window.activeTextEditor?.document, ...vscode.window.visibleTextEditors.map((e) => e.document)].filter((d): d is vscode.TextDocument => !!d && d.uri.scheme === 'file' && ehFluxo(d)).map((d) => d.uri);
    const doSimulador = ['rascunho', 'publicado'].map((e) => vscode.Uri.file(path.join(pasta, 'bots', p.bot, e, 'fluxo.json'))).filter((u) => fs.existsSync(u.fsPath));
    const fluxo = [...abertos, ...doSimulador].find(tem);
    if (!fluxo) { vscode.window.showWarningMessage(`Blipflow: o bloco que a página pediu não está no fluxo de ${p.bot}.`); return; }
    // Ao lado da página, quando ela está numa aba da IDE.
    const coluna = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === fluxo.toString())?.viewColumn ?? vscode.ViewColumn.Beside;
    await irPara(fluxo, caminhoDoBloco(entradaDe(fluxo).texto, p.id), coluna);
    await this.revelarNaArvore(fluxo, p.id);
  }
}
