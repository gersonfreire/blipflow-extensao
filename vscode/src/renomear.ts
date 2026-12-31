// Usos de uma variável (na árvore) e a troca do nome em todos eles: no fluxo, nos roteiros que apontam para
// ele e, numa especificação de subbot, nos scripts e menus que ela cita. A lógica é a do blipflow
// (src/variaveis.js e src/renomear.js); aqui, a escolha dos nomes, o diff no editor e a confirmação.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { api, PlanoRenomeacao, GrupoDeUsos } from './nucleo';
import { Arvore, Item } from './arvore';
import { Espelhos } from './scripts';
import { exigirConfianca, mesmoArquivo } from './util';

// Nos testes, respondem pela pessoa (confirmar: true grava, false não grava; juntar: aceita um nome que já existe).
export interface OpcoesRenomear { arquivo?: vscode.Uri; de?: string; para?: string; confirmar?: boolean; juntar?: boolean }

const ehEspecificacao = (uri: vscode.Uri) => uri.scheme === 'file' && /\.subbot\.json$/i.test(uri.fsPath);

export class RenomearVariavel {
  constructor(
    private readonly saida: vscode.OutputChannel,
    private readonly arvore: Arvore,
    private readonly espelhos: Espelhos,
    private readonly fluxoAtual: () => vscode.Uri | null,
    private readonly textoSoLeitura: (nome: string, texto: string, extensao: string) => vscode.Uri,
  ) {}

  private relatar(texto: string): void {
    this.saida.appendLine(`\n[${new Date().toLocaleTimeString()}] ${texto}`);
  }

  // A palavra sob o cursor, se for uma das variáveis.
  private noCursor(nomes: string[]): string | null {
    const ed = vscode.window.activeTextEditor;
    const faixa = ed && ed.document.getWordRangeAtPosition(ed.selection.active, /[\p{L}\p{N}_]+/u);
    const palavra = faixa ? ed!.document.getText(faixa) : '';
    return nomes.includes(palavra) ? palavra : null;
  }

  private async escolher(grupos: GrupoDeUsos[], titulo: string): Promise<string | undefined> {
    if (!grupos.length) { vscode.window.showInformationMessage('Blipflow: nenhuma variável de contexto neste arquivo.'); return undefined; }
    const cursor = this.noCursor(grupos.map((g) => g.nome));
    const opcoes = [...grupos].sort((a, b) => Number(b.nome === cursor) - Number(a.nome === cursor))
      .map((g) => ({ label: g.nome, description: `${g.gravam} grava${g.gravam === 1 ? '' : 'm'} · ${g.leem} ${g.leem === 1 ? 'lê' : 'leem'}${g.nome === cursor ? ' · no cursor' : ''}` }));
    return (await vscode.window.showQuickPick(opcoes, { placeHolder: titulo }))?.label;
  }

  // Abre a variável na árvore, com os usos dela à vista.
  async usos(alvo?: Item | string): Promise<Item | undefined> {
    const fluxo = this.fluxoAtual();
    if (!fluxo) { vscode.window.showWarningMessage('Blipflow: abra um fluxo do Builder primeiro.'); return undefined; }
    if (this.arvore.uri?.toString() !== fluxo.toString()) this.arvore.mostrar(await vscode.workspace.openTextDocument(fluxo));
    const grupos = this.arvore.modelo?.variaveis ?? [];
    const nome = typeof alvo === 'string' ? alvo : alvo && alvo.tipo === 'variavel' ? alvo.variavel.nome : await this.escolher(grupos, 'Variável: mostrar quem grava e quem lê');
    const variavel = grupos.find((g) => g.nome === nome);
    if (!variavel) return undefined;
    const item: Item = { tipo: 'variavel', variavel };
    await this.arvore.view?.reveal(item, { select: true, focus: true, expand: true });
    return item;
  }

  // Os roteiros do workspace que apontam para o fluxo, também os de fora da pasta dele.
  private async roteiros(fluxo: string): Promise<string[]> {
    const achados = await vscode.workspace.findFiles('**/*roteiro.json', '**/{node_modules,.git,backups}/**', 500);
    return achados.map((u) => u.fsPath).sort().filter((a) => {
      try {
        const r = JSON.parse(fs.readFileSync(a, 'utf8').replace(/^\uFEFF/, ''));
        return typeof r.fluxo === 'string' && !!r.fluxo && mesmoArquivo(path.resolve(path.dirname(a), r.fluxo), fluxo);
      } catch { return false; }
    });
  }

  // A prévia e a gravação valem para o disco: nada pode estar por salvar.
  private avisarNaoSalvo(arquivos: string[], fluxo: string): boolean {
    const sujo = vscode.workspace.textDocuments.find((d) => d.isDirty && d.uri.scheme === 'file' && arquivos.some((a) => mesmoArquivo(a, d.uri.fsPath)));
    const script = this.espelhos.naoSalvos(fluxo)[0];
    const nome = sujo ? path.basename(sujo.uri.fsPath) : script ? `o script "${script.acao}"` : null;
    if (nome) vscode.window.showWarningMessage(`Blipflow: ${nome} tem alterações não salvas; salve ou descarte e rode de novo. Nada foi gravado.`);
    return !!nome;
  }

  // Troca o nome. O arquivo é o fluxo da árvore ou a especificação de subbot do editor ativo.
  async renomear(alvo?: Item | OpcoesRenomear): Promise<{ plano: PlanoRenomeacao; gravados: string[] } | undefined> {
    if (!exigirConfianca('Renomear uma variável')) return undefined;
    const item = alvo && 'tipo' in alvo ? alvo : null; const o: OpcoesRenomear = alvo && !('tipo' in alvo) ? alvo : {};
    const ativo = vscode.window.activeTextEditor?.document.uri;
    const uri = o.arquivo ?? (!item && ativo && ehEspecificacao(ativo) ? ativo : this.fluxoAtual());
    if (!uri) { vscode.window.showWarningMessage('Blipflow: abra um fluxo do Builder ou uma especificação de subbot primeiro.'); return undefined; }
    if (uri.scheme !== 'file') { vscode.window.showWarningMessage('Blipflow: salve o fluxo num arquivo antes de renomear uma variável.'); return undefined; }
    const arquivo = uri.fsPath; const relativo = (a: string) => vscode.workspace.asRelativePath(a);
    const arquivos = [arquivo, ...(ehEspecificacao(uri) ? [] : await this.roteiros(arquivo))];
    if (this.avisarNaoSalvo(arquivos, arquivo)) return undefined;

    const grupos = api.variaveis(arquivos).variaveis;
    const de = o.de ?? (item && item.tipo === 'variavel' ? item.variavel.nome : await this.escolher(grupos, 'Variável a renomear'));
    if (!de) return undefined;
    const existe = (n: string) => n !== de && grupos.some((g) => g.nome === n);
    const para = o.para ?? await vscode.window.showInputBox({
      title: `Renomear "${de}" em todos os usos`, prompt: 'Nome novo da variável', value: de, valueSelection: [0, de.length],
      validateInput: (v) => {
        try { api.conferirNomesDeVariavel(de, v.trim()); } catch (e) { return (e as Error).message; }
        return existe(v.trim()) ? { message: `"${v.trim()}" já existe: com a troca, as duas viram uma só`, severity: vscode.InputBoxValidationSeverity.Warning } : undefined;
      },
    });
    if (!para) return undefined;

    let plano: PlanoRenomeacao;
    try { plano = await api.renomearVariavel({ arquivos, de, para: para.trim() }); } catch (e) {
      vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}. Nada foi gravado.`);
      return undefined;
    }
    this.relatar(api.relatorioRenomeacao(plano, { relativo, rodape: false }));
    if (!plano.ok) {
      if (o.confirmar === undefined) this.saida.show(true);
      vscode.window.showWarningMessage(`Blipflow: não dá para renomear assim. ${plano.problemas[0]}. Nada foi gravado.`);
      return { plano, gravados: [] };
    }
    const mudaram = plano.arquivos.filter((a) => a.mudou && a.arquivo);
    if (o.confirmar === undefined) {
      for (const a of mudaram) {
        const { name, ext, base } = path.parse(a.arquivo!);
        await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(a.arquivo!), this.textoSoLeitura(name, a.depois, ext), `${base} (${de} ↔ ${plano.para})`, { preview: false });
      }
    }
    if (!(o.confirmar ?? await this.confirmar(plano, mudaram.length))) { this.relatar('renomear variável: nada foi gravado.'); return { plano, gravados: [] }; }
    if (this.avisarNaoSalvo(mudaram.map((a) => a.arquivo!), arquivo)) return { plano, gravados: [] };
    let gravados: string[];
    try { gravados = api.gravarRenomeacao(plano, { aceitarExistente: o.confirmar === undefined || !!o.juntar }); } catch (e) {
      vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}.`);
      return { plano, gravados: [] };
    }
    if (!ehEspecificacao(uri)) this.espelhos.atualizarDoDisco(arquivo);
    this.relatar(`renomear variável: gravado ${gravados.map(relativo).join(', ')}.`);
    if (o.confirmar === undefined) vscode.window.showInformationMessage(`Blipflow: "${de}" agora é "${plano.para}" em ${gravados.map((g) => path.basename(g)).join(', ')}.${ehEspecificacao(uri) ? ' Gere o fluxo de novo com o subbot gerar.' : ''}`);
    return { plano, gravados };
  }

  // A pergunta antes de gravar. "Ver avisos" abre o painel Saída e pergunta de novo.
  private async confirmar(plano: PlanoRenomeacao, arquivos: number): Promise<boolean> {
    const avisos = api.avisosDaRenomeacao(plano).length; const n = plano.gravam + plano.leem;
    if (plano.existentes.length) {
      const r = await vscode.window.showWarningMessage(`"${plano.para}" já existe neste fluxo.`, { modal: true, detail: `Com a troca, "${plano.de}" e "${plano.para}" viram uma variável só, e uma passa a apagar o valor da outra.` }, 'Juntar as duas');
      if (r !== 'Juntar as duas') return false;
    }
    for (;;) {
      const texto = `Blipflow: ${plano.de} → ${plano.para}, ${n} uso${n === 1 ? '' : 's'} em ${arquivos} arquivo${arquivos === 1 ? '' : 's'}${avisos ? `, com ${avisos} aviso${avisos === 1 ? '' : 's'}` : ''}. Gravar?`;
      const r = avisos ? await vscode.window.showWarningMessage(texto, 'Gravar', 'Ver avisos') : await vscode.window.showInformationMessage(texto, 'Gravar');
      if (r === 'Ver avisos') { this.saida.show(true); continue; }
      return r === 'Gravar';
    }
  }
}
