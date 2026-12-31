// Conversas antes e depois: os mesmos roteiros nos dois fluxos, com as duas conversas de cada cenário lado
// a lado num painel, e o relatório em Markdown para o card. A comparação é do blipflow (comparar-conversas.js).
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { api, ComparacaoDeConversas, htmlDaComparacao, roteirosDosDois, arquivoAoLado } from './nucleo';
import { docAberto, entradaDe, exigirConfianca, irPara, caminhoDoBloco, paginaDoPainel } from './util';

const CORPO = `
<div class="barra">
  <button id="md" title="Grava o resultado em Markdown, para colar no card">Gerar Markdown</button>
  <button id="roteiros" class="sec" title="Escolhe os roteiros que rodam nos dois fluxos">Roteiros…</button>
  <button id="inverter" class="sec">Inverter</button>
  <button id="atualizar" class="sec" title="Compara de novo (o texto dos fluxos abertos vale, salvo ou não)">Atualizar</button>
  <label><input type="checkbox" id="soMudou"> só o que mudou</label>
  <span id="info" class="info nota"></span>
</div>
<div id="conteudo"></div>`;

const relativo = (u: vscode.Uri) => vscode.workspace.asRelativePath(u);
const comparar = (antes: vscode.Uri, depois: vscode.Uri, roteiros: vscode.Uri[]) => api.compararConversas(entradaDe(antes), entradaDe(depois), roteiros.map((r) => r.fsPath), { nomeAntes: relativo(antes), nomeDepois: relativo(depois) });

// Os roteiros dos dois fluxos; sem nenhum (ou com escolher), a pessoa marca numa lista. undefined: desistiu.
export async function escolherRoteiros(antes: vscode.Uri, depois: vscode.Uri, escolher = false): Promise<vscode.Uri[] | undefined> {
  const arquivos = new Set((await vscode.workspace.findFiles('**/*.roteiro.json', '**/{node_modules,.git,.vscode-test}/**', 500)).map((u) => u.fsPath));
  // Os da pasta dos fluxos também, para uma janela sem pasta aberta.
  for (const pasta of new Set([antes, depois].map((u) => path.dirname(u.fsPath)))) {
    try { fs.readdirSync(pasta).filter((f) => f.endsWith('.roteiro.json')).forEach((f) => arquivos.add(path.join(pasta, f))); } catch { /* pasta sem leitura */ }
  }
  const todos = [...arquivos].sort();
  const deles = roteirosDosDois(todos, antes.fsPath, depois.fsPath);
  if (deles.length && !escolher) return deles.map((f) => vscode.Uri.file(f));
  if (todos.length) {
    const itens = todos.map((f) => ({ label: vscode.workspace.asRelativePath(f), picked: deles.includes(f), arquivo: f }));
    const escolha = await vscode.window.showQuickPick(itens, { canPickMany: true, title: 'Comparar conversas', placeHolder: 'Roteiros que rodam nos dois fluxos', ignoreFocusOut: true });
    return escolha?.map((x) => vscode.Uri.file(x.arquivo));
  }
  return vscode.window.showOpenDialog({ canSelectMany: true, filters: { 'Roteiro de conversa': ['json'] }, openLabel: 'Rodar nos dois fluxos', title: 'Nenhum roteiro (*.roteiro.json) aqui: escolha um' });
}

export class PainelComparacao {
  readonly painel: vscode.WebviewPanel;
  resultado: ComparacaoDeConversas | null = null;
  private pronto: Promise<void>;
  private avisarPronto: () => void = () => undefined;
  private rodada = 0;

  static async abrir(extensao: vscode.Uri, antes: vscode.Uri, depois: vscode.Uri, roteiros: vscode.Uri[]): Promise<PainelComparacao> {
    const p = new PainelComparacao(extensao, antes, depois, roteiros);
    await p.pronto;
    await p.atualizar();
    return p;
  }

  private constructor(extensao: vscode.Uri, public antes: vscode.Uri, public depois: vscode.Uri, public roteiros: vscode.Uri[]) {
    this.painel = vscode.window.createWebviewPanel('blipflow.comparacao', this.titulo(), vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(extensao, 'media')],
    });
    this.painel.iconPath = vscode.Uri.joinPath(extensao, 'media', 'blipflow.svg');
    this.pronto = new Promise((r) => { this.avisarPronto = r; });
    this.painel.webview.onDidReceiveMessage((m) => this.receber(m).catch((e) => vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}`)));
    this.painel.webview.html = paginaDoPainel(this.painel.webview, extensao, { titulo: 'Conversas', script: 'comparacao.js', corpo: CORPO });
  }

  private titulo() { return `Conversas: ${path.basename(this.antes.fsPath)} ↔ ${path.basename(this.depois.fsPath)}`; }

  async atualizar(): Promise<ComparacaoDeConversas | null> {
    if (!exigirConfianca('Comparar as conversas')) return null;
    const vez = ++this.rodada;
    this.painel.title = this.titulo();
    const r = await comparar(this.antes, this.depois, this.roteiros);
    if (vez !== this.rodada) return r; // outra comparação começou depois desta
    this.resultado = r;
    // O roteiro é lido do disco (os fluxos valem como estão no editor).
    const avisos = this.roteiros.filter((u) => docAberto(u)?.isDirty).map((u) => `${relativo(u)} tem alterações não salvas; rodou a versão do disco.`);
    await this.painel.webview.postMessage({ tipo: 'conteudo', html: htmlDaComparacao(r, avisos), info: `${this.roteiros.length} roteiro(s): ${this.roteiros.map((u) => path.basename(u.fsPath)).join(', ')}` });
    return r;
  }

  async receber(m: { tipo: string; id?: string; lado?: string }): Promise<void> {
    switch (m.tipo) {
      case 'pronto': this.avisarPronto(); return;
      case 'atualizar': await this.atualizar(); return;
      case 'inverter': [this.antes, this.depois] = [this.depois, this.antes]; await this.atualizar(); return;
      case 'roteiros': {
        const quais = await escolherRoteiros(this.antes, this.depois, true);
        if (quais && quais.length) { this.roteiros = quais; await this.atualizar(); }
        return;
      }
      case 'md': await gerarComparacaoMd(this.antes, this.depois, this.roteiros); return;
      case 'bloco': {
        if (!m.id) return;
        const uri = m.lado === 'antes' ? this.antes : this.depois;
        await irPara(uri, caminhoDoBloco(entradaDe(uri).texto, m.id), vscode.ViewColumn.Beside);
      }
    }
  }
}

// Grava a comparação em Markdown (pergunta onde, a menos que "destino" venha) e abre.
export async function gerarComparacaoMd(antes: vscode.Uri, depois: vscode.Uri, roteiros: vscode.Uri[], destino?: vscode.Uri, titulo?: string): Promise<vscode.Uri | undefined> {
  const out = destino ?? await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(arquivoAoLado(depois.fsPath, 'conversas', '.md')), filters: { Markdown: ['md'] }, saveLabel: 'Gravar o que muda na conversa' });
  if (!out) return undefined;
  const r = await comparar(antes, depois, roteiros);
  const md = api.relatorioComparacaoMd({ ...r, roteiros: roteiros.map(relativo) }, { titulo });
  fs.mkdirSync(path.dirname(out.fsPath), { recursive: true });
  fs.writeFileSync(out.fsPath, md, 'utf8');
  if (!destino) await vscode.window.showTextDocument(out, { preview: false, viewColumn: vscode.ViewColumn.Beside });
  return out;
}
