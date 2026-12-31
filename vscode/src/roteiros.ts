// Roteiros de conversa (*.roteiro.json) no Test Explorer: cada arquivo é um grupo e cada cenário um
// teste. Rodar usa o rodarRoteiro do blipflow (o mesmo do "conversa --roteiro"); a falha mostra o fim e
// as verificações que não passaram, na linha do cenário.
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { api, cenariosDoRoteiro, falhasDoCenario, relatorioDoCenario, ResultadoRoteiro } from './nucleo';
import { docAberto } from './util';

export const PADRAO = '**/*.roteiro.json';
export const IGNORAR = '**/{node_modules,.git,.vscode-test}/**';
const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n');

export class Roteiros implements vscode.Disposable {
  readonly controlador = vscode.tests.createTestController('blipflow.roteiros', 'Roteiros do Blipflow');
  private readonly descartar: vscode.Disposable[] = [];
  ultimo: Map<string, ResultadoRoteiro> = new Map();
  // Como terminou cada teste na última execução (também para os testes de integração).
  readonly estados = new Map<string, 'passou' | 'falhou' | 'erro' | 'pulado'>();

  // fluxoPadrao: o fluxo da árvore, para um roteiro que não diz qual é o dele.
  constructor(private readonly fluxoPadrao: () => vscode.Uri | null) {
    const c = this.controlador;
    c.resolveHandler = async (item) => { if (!item) await this.descobrir(); else this.lerArquivo(item); };
    c.refreshHandler = async () => { await this.descobrir(); };
    c.createRunProfile('Rodar', vscode.TestRunProfileKind.Run, (pedido, cancelar) => this.executar(pedido, cancelar), true);
    const vigia = vscode.workspace.createFileSystemWatcher(PADRAO);
    vigia.onDidCreate((u) => this.lerArquivo(this.itemDoArquivo(u)));
    vigia.onDidChange((u) => { const i = c.items.get(u.toString()); if (i) this.lerArquivo(i); });
    vigia.onDidDelete((u) => c.items.delete(u.toString()));
    this.descartar.push(c, vigia,
      vscode.workspace.onDidChangeTextDocument((ev) => { if (ev.document.uri.fsPath.endsWith('.roteiro.json')) { const i = c.items.get(ev.document.uri.toString()); if (i) this.lerArquivo(i); } }),
      vscode.workspace.onDidOpenTextDocument((d) => { if (d.uri.scheme === 'file' && d.uri.fsPath.endsWith('.roteiro.json')) this.lerArquivo(this.itemDoArquivo(d.uri)); }),
    );
  }

  async descobrir(): Promise<void> {
    const arquivos = await vscode.workspace.findFiles(PADRAO, IGNORAR);
    const vistos = new Set(arquivos.map((u) => u.toString()));
    this.controlador.items.forEach((i) => { if (!vistos.has(i.id)) this.controlador.items.delete(i.id); });
    for (const u of arquivos) this.lerArquivo(this.itemDoArquivo(u));
  }

  private itemDoArquivo(uri: vscode.Uri): vscode.TestItem {
    const existente = this.controlador.items.get(uri.toString());
    if (existente) return existente;
    const item = this.controlador.createTestItem(uri.toString(), vscode.workspace.asRelativePath(uri), uri);
    item.canResolveChildren = true;
    this.controlador.items.add(item);
    return item;
  }

  // Lê os cenários de um arquivo (o texto do editor, se estiver aberto) e refaz os filhos.
  lerArquivo(item: vscode.TestItem): void {
    if (!item.uri) return;
    let texto: string;
    try { texto = docAberto(item.uri)?.getText() ?? fs.readFileSync(item.uri.fsPath, 'utf8'); } catch { return; }
    try {
      const r = cenariosDoRoteiro(texto);
      item.error = undefined;
      item.description = r.fluxo ? `fluxo ${r.fluxo}` : 'sem "fluxo": usa o fluxo aberto na árvore';
      item.children.replace(r.cenarios.map((c) => {
        const t = this.controlador.createTestItem(`${item.id}#${c.indice}`, c.nome, item.uri);
        t.range = new vscode.Range(c.linha, 0, c.fimLinha, 0);
        return t;
      }));
    } catch (e) {
      item.error = `roteiro inválido: ${(e as Error).message}`;
      item.children.replace([]);
    }
    item.canResolveChildren = false;
  }

  async executar(pedido: vscode.TestRunRequest, cancelar: vscode.CancellationToken = new vscode.CancellationTokenSource().token): Promise<void> {
    const real = this.controlador.createTestRun(pedido);
    const marca = (i: vscode.TestItem, e: 'passou' | 'falhou' | 'erro' | 'pulado') => this.estados.set(i.id, e);
    const run = {
      started: (i: vscode.TestItem) => real.started(i),
      skipped: (i: vscode.TestItem) => { marca(i, 'pulado'); real.skipped(i); },
      passed: (i: vscode.TestItem) => { marca(i, 'passou'); real.passed(i); },
      failed: (i: vscode.TestItem, m: vscode.TestMessage) => { marca(i, 'falhou'); real.failed(i, m); },
      errored: (i: vscode.TestItem, m: vscode.TestMessage) => { marca(i, 'erro'); real.errored(i, m); },
      appendOutput: (t: string, l?: vscode.Location, i?: vscode.TestItem) => real.appendOutput(t, l, i),
      end: () => real.end(),
    };
    const excluidos = new Set((pedido.exclude || []).map((i) => i.id));
    // Agrupa o que foi pedido por arquivo: { arquivo → cenários (índices) ou todos }.
    const porArquivo = new Map<string, { item: vscode.TestItem; cenarios: vscode.TestItem[] }>();
    const incluir = (i: vscode.TestItem) => {
      if (excluidos.has(i.id)) return;
      const arq = i.parent ?? i;
      if (!arq.children.size && !i.parent) this.lerArquivo(arq);
      const g = porArquivo.get(arq.id) ?? { item: arq, cenarios: [] };
      if (i.parent) g.cenarios.push(i); else arq.children.forEach((c) => { if (!excluidos.has(c.id)) g.cenarios.push(c); });
      porArquivo.set(arq.id, g);
    };
    if (pedido.include) pedido.include.forEach(incluir);
    else { if (!this.controlador.items.size) await this.descobrir(); this.controlador.items.forEach(incluir); }

    for (const { item, cenarios } of porArquivo.values()) {
      if (cancelar.isCancellationRequested) { cenarios.forEach((c) => run.skipped(c)); continue; }
      cenarios.forEach((c) => run.started(c));
      const erro = (msg: string) => cenarios.forEach((c) => run.errored(c, new vscode.TestMessage(msg)));
      if (!vscode.workspace.isTrusted) { erro('Os roteiros rodam os scripts do fluxo no simulador: só numa pasta confiável (modo restrito do VS Code ligado).'); continue; }
      const arquivo = item.uri!.fsPath;
      let fluxo: string | undefined;
      let doRoteiro: string | null = null;
      try { doRoteiro = cenariosDoRoteiro(fs.readFileSync(arquivo, 'utf8')).fluxo; if (!doRoteiro) fluxo = this.fluxoPadrao()?.fsPath; } catch { /* o rodarRoteiro dá a mensagem */ }
      // O rodarRoteiro lê os arquivos do disco: avisa se o editor tem alterações por salvar.
      const arqFluxo = fluxo ?? (doRoteiro ? path.resolve(path.dirname(arquivo), doRoteiro) : null);
      const sujos = [arquivo, arqFluxo].filter((f): f is string => !!f && !!docAberto(vscode.Uri.file(f))?.isDirty);
      if (sujos.length) run.appendOutput(crlf(`Atenção: ${sujos.map((f) => vscode.workspace.asRelativePath(f)).join(' e ')} tem alterações não salvas; o roteiro rodou com a versão do disco.\n\n`));
      let rr: ResultadoRoteiro;
      try { rr = await api.rodarRoteiro(arquivo, fluxo ? { fluxo } : {}); } catch (e) {
        const msg = (e as Error).message;
        erro(/não diz qual é o fluxo/.test(msg) ? `${msg}: ponha "fluxo" no roteiro ou abra o fluxo na árvore do Blipflow.` : msg);
        continue;
      }
      this.ultimo.set(item.id, rr);
      for (const t of cenarios) {
        const indice = Number(t.id.slice(t.id.lastIndexOf('#') + 1));
        const c = rr.cenarios[indice];
        if (!c) { run.errored(t, new vscode.TestMessage('o cenário não está mais no roteiro; atualize a lista de testes')); continue; }
        const onde = t.uri && t.range ? new vscode.Location(t.uri, t.range) : undefined;
        run.appendOutput(crlf(relatorioDoCenario(c)) + '\r\n\r\n', onde, t);
        if (c.ok) run.passed(t);
        else {
          const m = new vscode.TestMessage(falhasDoCenario(c).join('\n') + (c.resultado.avisos.length ? `\n\nAvisos do simulador:\n${c.resultado.avisos.join('\n')}` : ''));
          m.location = onde;
          run.failed(t, m);
        }
      }
    }
    run.end();
  }

  // Roda um cenário recém-gravado, sem esperar o vigia de arquivos. Devolve como terminou.
  async rodarCenario(uri: vscode.Uri, indice: number): Promise<'passou' | 'falhou' | 'erro' | 'pulado' | undefined> {
    const arq = this.itemDoArquivo(uri);
    this.lerArquivo(arq);
    const t = arq.children.get(`${arq.id}#${indice}`);
    if (!t) throw new Error(`${path.basename(uri.fsPath)} não tem o cenário ${indice + 1}`);
    await this.executar(new vscode.TestRunRequest([t]));
    return this.estados.get(t.id);
  }

  // Índice do cenário de um item (-1 se for o arquivo).
  static indice(item: vscode.TestItem): number {
    const i = item.id.lastIndexOf('#');
    return i < 0 ? -1 : Number(item.id.slice(i + 1));
  }

  static arquivo(item: vscode.TestItem): string | null { return (item.parent ?? item).uri?.fsPath ?? null; }

  dispose(): void { this.descartar.forEach((d) => d.dispose()); }
}
