// Scripts das ações Executar script abertos como arquivos .js (o "espelho", veja nucleo/espelho.ts) e
// gravados de volta no fluxo com o setScript do blipflow quando o arquivo é salvo.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import {
  api, modeloDoFluxo, acharScript, fonteDoScript, localDoEspelho, jsconfig, conferirAntesDeGravar, menorTroca,
  MetaEspelho, ARQUIVO_META, TIPOS_V2, Caminho,
} from './nucleo';
import { mesmoArquivo } from './util';

const normal = (s: string) => s.replace(/\r\n/g, '\n');

export class Espelhos {
  readonly raiz: string;
  readonly pastaTipos: string;
  private readonly metas = new Map<string, MetaEspelho>();

  constructor(private readonly ctx: vscode.ExtensionContext, private readonly saida: vscode.OutputChannel) {
    this.raiz = (ctx.storageUri ?? ctx.globalStorageUri).fsPath;
    this.pastaTipos = path.join(this.raiz, 'tipos');
  }

  // Copia os tipos do Script 2.0 para a pasta de armazenamento (os jsconfig.json apontam para lá).
  preparar(): void {
    fs.mkdirSync(this.pastaTipos, { recursive: true });
    fs.copyFileSync(path.join(this.ctx.extensionPath, 'tipos', TIPOS_V2), path.join(this.pastaTipos, TIPOS_V2));
  }

  ehEspelho(uri: vscode.Uri): boolean {
    if (uri.scheme !== 'file') return false;
    const rel = path.relative(path.join(this.raiz, 'scripts'), uri.fsPath);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel) && uri.fsPath.endsWith('.js');
  }

  // Os dados da ação de um arquivo espelho (lidos do blipflow-acao.json da pasta dele).
  meta(uri: vscode.Uri): MetaEspelho | null {
    if (!this.ehEspelho(uri)) return null;
    const pasta = path.dirname(uri.fsPath);
    const guardada = this.metas.get(pasta);
    if (guardada) return guardada;
    try {
      const m = JSON.parse(fs.readFileSync(path.join(pasta, ARQUIVO_META), 'utf8')) as MetaEspelho;
      this.metas.set(pasta, m);
      return m;
    } catch { return null; }
  }

  private gravarMeta(pasta: string, m: MetaEspelho): void {
    fs.writeFileSync(path.join(pasta, ARQUIVO_META), JSON.stringify(m, null, 2), 'utf8');
    this.metas.set(pasta, m);
  }

  // Abre o script de uma ação num editor .js. O arquivo é reescrito com o código atual do fluxo, a menos
  // que já esteja aberto com alterações não salvas (aí só é mostrado).
  async abrir(fluxoUri: vscode.Uri, blocoId: string, acaoId: string): Promise<vscode.TextEditor> {
    if (fluxoUri.scheme !== 'file') throw new Error('o fluxo precisa estar num arquivo do disco para abrir os scripts');
    const fluxoDoc = await vscode.workspace.openTextDocument(fluxoUri);
    const texto = fluxoDoc.getText();
    const s = acharScript(modeloDoFluxo(texto), blocoId, acaoId);
    const fonte = fonteDoScript(texto, blocoId, acaoId);
    if (!s || fonte === null) throw new Error('a ação de script não existe mais no fluxo');
    const { pasta, arquivo } = localDoEspelho(this.raiz, fluxoUri.fsPath, blocoId, acaoId, s.bloco.titulo, s.acao.titulo);
    const uri = vscode.Uri.file(arquivo);
    const aberto = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === uri.fsPath);
    if (aberto && aberto.isDirty) return vscode.window.showTextDocument(aberto, { preview: false });
    fs.mkdirSync(pasta, { recursive: true });
    const info = s.acao.script!;
    fs.writeFileSync(path.join(pasta, 'jsconfig.json'), JSON.stringify(jsconfig(info.v2, arquivo, this.pastaTipos), null, 2), 'utf8');
    this.gravarMeta(pasta, {
      fluxo: fluxoUri.fsPath, blocoId, acaoId, bloco: s.bloco.titulo, acao: s.acao.titulo,
      v2: info.v2, funcao: info.funcao, entradas: info.entradas, saida: info.saida, fonteAoAbrir: fonte,
    });
    if (aberto) {
      if (aberto.getText() !== fonte) {
        const e = new vscode.WorkspaceEdit();
        e.replace(uri, new vscode.Range(aberto.positionAt(0), aberto.positionAt(aberto.getText().length)), fonte);
        await vscode.workspace.applyEdit(e);
        await aberto.save();
      }
    } else {
      fs.writeFileSync(arquivo, fonte, 'utf8');
    }
    const doc = await vscode.workspace.openTextDocument(uri);
    return vscode.window.showTextDocument(doc, { preview: false });
  }

  // Chamado quando um arquivo é salvo: se for um espelho, grava o código no fluxo.
  async aoSalvar(doc: vscode.TextDocument): Promise<'gravado' | 'igual' | 'cancelado' | 'erro' | null> {
    const m = this.meta(doc.uri);
    if (!m) return null;
    const novo = normal(doc.getText());
    const fluxoUri = vscode.Uri.file(m.fluxo);
    let fluxoDoc: vscode.TextDocument;
    try { fluxoDoc = await vscode.workspace.openTextDocument(fluxoUri); } catch {
      vscode.window.showErrorMessage(`Blipflow: não achei o fluxo ${m.fluxo}; o script "${m.acao}" não foi gravado nele.`);
      return 'erro';
    }
    const texto = fluxoDoc.getText();
    let atual: string | null;
    try { atual = fonteDoScript(texto, m.blocoId, m.acaoId); } catch (e) {
      vscode.window.showErrorMessage(`Blipflow: o JSON do fluxo ${path.basename(m.fluxo)} está inválido; corrija o fluxo e salve o script de novo. (${(e as Error).message})`);
      return 'erro';
    }
    const decisao = conferirAntesDeGravar(atual, m, novo);
    if (decisao === 'acao-sumiu') {
      vscode.window.showErrorMessage(`Blipflow: a ação "${m.acao}" do bloco "${m.bloco}" não existe mais em ${path.basename(m.fluxo)}; o script não foi gravado.`);
      return 'erro';
    }
    if (decisao === 'igual') { this.gravarMeta(path.dirname(doc.uri.fsPath), { ...m, fonteAoAbrir: novo }); return 'igual'; }
    if (decisao === 'mudou-por-fora') {
      const escolha = await vscode.window.showWarningMessage(
        `O script "${m.acao}" mudou em ${path.basename(m.fluxo)} depois que foi aberto aqui. Gravar esta versão por cima da que está no fluxo?`,
        { modal: true }, 'Gravar por cima',
      );
      if (escolha !== 'Gravar por cima') return 'cancelado';
    }
    const r = api.gravarScript({ texto, arquivo: m.fluxo }, { blocoId: m.blocoId, acaoId: m.acaoId, fonte: novo });
    const estavaSujo = fluxoDoc.isDirty;
    const troca = menorTroca(texto, r.texto);
    const e = new vscode.WorkspaceEdit();
    e.replace(fluxoUri, new vscode.Range(fluxoDoc.positionAt(troca.inicio), fluxoDoc.positionAt(troca.fim)), troca.texto);
    if (!(await vscode.workspace.applyEdit(e))) {
      vscode.window.showErrorMessage(`Blipflow: o VS Code recusou a alteração em ${path.basename(m.fluxo)}; o script não foi gravado.`);
      return 'erro';
    }
    if (!estavaSujo) await fluxoDoc.save();
    this.gravarMeta(path.dirname(doc.uri.fsPath), { ...m, fonteAoAbrir: novo });
    this.saida.appendLine(`${new Date().toISOString()} ${path.basename(m.fluxo)}: ${r.relatorio.join('; ')}${r.minimo ? '' : ' (arquivo regravado inteiro)'}`);
    if (estavaSujo) {
      vscode.window.showWarningMessage(`Blipflow: o script entrou em ${path.basename(m.fluxo)}, que tinha alterações não salvas. Salve o fluxo para gravar no disco.`);
    } else {
      vscode.window.setStatusBarMessage(`$(check) Blipflow: script "${m.acao}" gravado em ${path.basename(m.fluxo)}`, 5000);
    }
    return 'gravado';
  }

  // Os scripts deste fluxo abertos com alterações por salvar.
  naoSalvos(fluxo: string): MetaEspelho[] {
    return vscode.workspace.textDocuments.filter((d) => d.isDirty).map((d) => this.meta(d.uri)).filter((m): m is MetaEspelho => !!m && mesmoArquivo(m.fluxo, fluxo));
  }

  // O fluxo mudou no disco por um comando (renomear variável): os scripts abertos dele passam a mostrar o código
  // novo. Escreve só a cópia de trabalho, que o VS Code recarrega; não salva nada pelo editor.
  atualizarDoDisco(fluxo: string): void {
    const texto = fs.readFileSync(fluxo, 'utf8');
    const modelo = modeloDoFluxo(texto);
    for (const d of vscode.workspace.textDocuments) {
      const m = this.meta(d.uri);
      if (!m || d.isDirty || !mesmoArquivo(m.fluxo, fluxo)) continue;
      const s = acharScript(modelo, m.blocoId, m.acaoId); const fonte = fonteDoScript(texto, m.blocoId, m.acaoId);
      if (!s || fonte === null) continue;
      if (normal(d.getText()) !== fonte) fs.writeFileSync(d.uri.fsPath, fonte, 'utf8');
      this.gravarMeta(path.dirname(d.uri.fsPath), { ...m, entradas: s.acao.script!.entradas, saida: s.acao.script!.saida, fonteAoAbrir: fonte });
    }
  }

  // Caminho JSON da ação de um espelho no fluxo atual (para ir até ela).
  caminhoDaAcao(m: MetaEspelho, texto: string): Caminho | null {
    const s = acharScript(modeloDoFluxo(texto), m.blocoId, m.acaoId);
    return s ? [...s.acao.caminho, '$title'] : null;
  }
}
