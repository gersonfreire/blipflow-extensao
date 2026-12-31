// Salvar cenário: a conversa do painel vira um cenário de um roteiro (*.roteiro.json), novo ou que já
// existe. O blipflow monta e confere o plano (src/cenario.js); aqui ficam as perguntas, a prévia no editor
// de diferenças e a gravação, só com "Gravar".
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { api, PlanoCenario, roteirosPossiveis, roteiroAoLado, comFinalDeRoteiro, dadosAchados, resumoDoPlano } from './nucleo';
import { PainelConversa } from './conversa';
import { Roteiros } from './roteiros';
import { docAberto, entradaDe, exigirConfianca } from './util';

// Respostas prontas para as perguntas (testes): com "confirmar", nenhuma pergunta aparece.
export interface PedidoDeCenario { roteiro?: vscode.Uri; nome?: string; dadosPessoais?: 'trocar' | 'manter'; copiar?: boolean; confirmar?: boolean }

const TROCAR = 'Trocar por fictícios';
const MANTER = 'Manter como digitei';
const COPIAR = 'Copiar para junto do roteiro';
const SO_AQUI = 'Só nesta máquina';

export class SalvarCenario {
  private ocupado = false;

  constructor(
    private readonly saida: vscode.OutputChannel,
    private readonly textoSoLeitura: (nome: string, texto: string, extensao: string) => vscode.Uri,
    private readonly roteiros: Roteiros,
    // Chamado depois de gravar (o desenho aberto mede a cobertura de novo).
    private readonly aoGravar: (fluxo: vscode.Uri) => void = () => undefined,
  ) {}

  async salvar(painel: PainelConversa, pedido: PedidoDeCenario = {}): Promise<{ plano: PlanoCenario; gravado: boolean } | undefined> {
    if (this.ocupado || !exigirConfianca('Gravar um cenário')) return undefined;
    this.ocupado = true;
    try { return await this.passos(painel, pedido); } finally { this.ocupado = false; }
  }

  private relatar(texto: string): void { this.saida.appendLine(`\n[${new Date().toLocaleTimeString()}] ${texto}`); }

  private async passos(painel: PainelConversa, pedido: PedidoDeCenario): Promise<{ plano: PlanoCenario; gravado: boolean } | undefined> {
    const perguntar = pedido.confirmar === undefined;
    const fluxo = painel.fluxo;
    const conversa = painel.opcoesDaConversa();
    const relativo = (a: string) => vscode.workspace.asRelativePath(a);
    const recusar = (motivo: string) => { vscode.window.showWarningMessage(`Blipflow: ${motivo}. Nada foi gravado.`); return undefined; };

    const roteiro = pedido.roteiro ?? await this.escolherRoteiro(fluxo, painel.roteiro);
    if (!roteiro) return undefined;
    const sujo = () => docAberto(roteiro)?.isDirty;
    if (sujo()) return recusar(`${path.basename(roteiro.fsPath)} tem alterações não salvas; salve ou descarte e tente de novo`);
    const usados = fs.existsSync(roteiro.fsPath) ? roteirosPossiveis([{ arquivo: roteiro.fsPath, texto: fs.readFileSync(roteiro.fsPath, 'utf8') }], fluxo.fsPath)[0]?.nomes ?? [] : [];
    const nome = pedido.nome ?? (perguntar ? await vscode.window.showInputBox({
      title: 'Salvar conversa como cenário', prompt: 'Nome do cenário, como vai aparecer no Test Explorer',
      value: api.sugerirNomeDoCenario(painel.ultimo?.fim ?? null, usados), ignoreFocusOut: true,
      validateInput: (v) => (!v.trim() ? 'Dê um nome ao cenário.' : usados.includes(v.trim()) ? 'O roteiro já tem um cenário com esse nome.' : undefined),
    }) : undefined);
    if (perguntar && nome === undefined) return undefined;

    let copiarRecursos = !!pedido.copiar;
    const planejar = (dadosPessoais: 'trocar' | 'manter') => api.planejarCenario({ fluxo: entradaDe(fluxo), conversa, roteiro: roteiro.fsPath, nome, dadosPessoais, copiarRecursos });
    let plano: PlanoCenario;
    try {
      plano = await planejar(pedido.dadosPessoais ?? 'trocar');
      if (perguntar && pedido.copiar === undefined && plano.usaPreparada) {
        const escolha = await vscode.window.showInformationMessage('O cenário usa a pasta conversa-preparada, que fica fora do Git. Copiar os Recursos e as ações globais que ele usa para junto do roteiro?', {
          modal: true, detail: 'Com a cópia, o cenário roda no CI e na máquina dos colegas. Senhas e tokens não vão. Sem ela, ele só roda onde a conversa foi preparada.',
        }, COPIAR, SO_AQUI);
        if (!escolha) return undefined;
        if (escolha === COPIAR) { copiarRecursos = true; plano = await planejar(pedido.dadosPessoais ?? 'trocar'); }
      }
      if (perguntar && !pedido.dadosPessoais && plano.pessoais.length) {
        const escolha = await vscode.window.showWarningMessage(`A conversa tem dado pessoal: ${dadosAchados(plano)}. Como gravar no roteiro?`, {
          modal: true,
          detail: plano.ok
            ? 'Com os fictícios, a conversa passa pelos mesmos blocos. O que parece senha ou token é sempre trocado. Nomes e endereços no meio de uma frase não são reconhecidos: confira na prévia.'
            : 'Com dados fictícios a conversa seria outra, então só dá para gravar como você digitou. Se forem dados de uma pessoa de verdade, cancele e refaça a conversa com dados de teste.',
        }, ...(plano.ok ? [TROCAR, MANTER] : [MANTER]));
        if (!escolha) return undefined;
        if (escolha === MANTER) plano = await planejar('manter');
      }
    } catch (e) { return recusar((e as Error).message.replace(/\.$/, '')); }

    this.relatar(api.relatorioCenario(plano, { relativo }));
    if (!plano.ok) {
      this.saida.show(true);
      vscode.window.showWarningMessage(`Blipflow: ${plano.problemas[0].replace(/\.$/, '')}. Nada foi gravado.`);
      return { plano, gravado: false };
    }
    if (perguntar) {
      const base = path.basename(roteiro.fsPath, '.json');
      const antes = plano.novo ? this.textoSoLeitura(`${base} (vazio)`, '', '.json') : roteiro;
      await vscode.commands.executeCommand('vscode.diff', antes, this.textoSoLeitura(base, plano.depois, '.json'), `${path.basename(roteiro.fsPath)} (${plano.novo ? 'roteiro novo' : 'atual ↔ com o cenário'})`, { preview: true });
    }
    const sim = pedido.confirmar ?? (await vscode.window.showInformationMessage(`Blipflow: gravar o cenário "${plano.nome}" em ${path.basename(roteiro.fsPath)}? ${resumoDoPlano(plano)}.`, 'Gravar', 'Não gravar')) === 'Gravar';
    if (!sim) return { plano, gravado: false };
    if (sujo()) return recusar(`${path.basename(roteiro.fsPath)} tem alterações não salvas; salve ou descarte e tente de novo`);
    try { api.gravarCenario(plano); } catch (e) { return recusar((e as Error).message.replace(/\.? Nada foi gravado\.?$/, '').replace(/; nada foi gravado$/, '')); }
    this.relatar(`cenário "${plano.nome}" gravado em ${relativo(roteiro.fsPath)}.`);
    this.aoGravar(fluxo);
    if (perguntar) {
      const aviso = docAberto(fluxo)?.isDirty ? ' O fluxo tem alterações não salvas, e o teste usa o arquivo do disco: salve antes de rodar.' : '';
      vscode.window.showInformationMessage(`Blipflow: cenário "${plano.nome}" gravado em ${path.basename(roteiro.fsPath)}.${aviso}`, 'Rodar agora', 'Abrir roteiro').then(async (b) => {
        if (b === 'Rodar agora') { await this.roteiros.rodarCenario(roteiro, plano.indice); await vscode.commands.executeCommand('workbench.view.testing.focus'); }
        if (b === 'Abrir roteiro') await this.abrir(roteiro, plano.indice);
      }).then(undefined, (e) => vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}`));
    }
    return { plano, gravado: true };
  }

  // Um roteiro deste fluxo ou um novo, ao lado do fluxo por padrão.
  private async escolherRoteiro(fluxo: vscode.Uri, primeiro?: string): Promise<vscode.Uri | undefined> {
    const achados = await vscode.workspace.findFiles('**/*.roteiro.json', '**/{node_modules,.git,.vscode-test}/**', 500);
    const arquivos = new Set<string>(achados.map((u) => u.fsPath));
    if (primeiro) arquivos.add(primeiro);
    // Os da pasta do fluxo também, para uma janela sem pasta aberta.
    const pasta = path.dirname(fluxo.fsPath);
    try { fs.readdirSync(pasta).filter((f) => f.endsWith('.roteiro.json')).forEach((f) => arquivos.add(path.join(pasta, f))); } catch { /* pasta sem leitura */ }
    const lidos: { arquivo: string; texto: string }[] = [];
    for (const arquivo of arquivos) { try { lidos.push({ arquivo, texto: fs.readFileSync(arquivo, 'utf8') }); } catch { /* sumiu ou não dá para ler: fica fora da lista */ } }
    const possiveis = roteirosPossiveis(lidos, fluxo.fsPath, primeiro);
    if (possiveis.length) {
      const novo = '$(new-file) Roteiro novo…';
      const item = await vscode.window.showQuickPick([
        ...possiveis.map((r) => ({ label: vscode.workspace.asRelativePath(r.arquivo), description: `${r.nomes.length} cenário(s)${r.semFluxo ? ', não diz qual é o fluxo' : ''}`, arquivo: r.arquivo as string | null })),
        { label: novo, description: 'um arquivo .roteiro.json', arquivo: null },
      ], { title: 'Salvar conversa como cenário', placeHolder: 'Em qual roteiro?', ignoreFocusOut: true });
      if (!item) return undefined;
      if (item.arquivo) return vscode.Uri.file(item.arquivo);
    }
    let sugestao = roteiroAoLado(fluxo.fsPath);
    for (let i = 2; fs.existsSync(sugestao); i++) sugestao = roteiroAoLado(fluxo.fsPath).replace(/\.roteiro\.json$/, `-${i}.roteiro.json`);
    const escolha = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(sugestao), filters: { 'Roteiro de conversa': ['roteiro.json', 'json'] }, saveLabel: 'Usar este roteiro', title: 'Roteiro novo (num que já existe, o cenário entra no fim)' });
    return escolha && vscode.Uri.file(comFinalDeRoteiro(escolha.fsPath));
  }

  private async abrir(roteiro: vscode.Uri, indice: number): Promise<void> {
    const doc = await vscode.workspace.openTextDocument(roteiro);
    const ed = await vscode.window.showTextDocument(doc, { preview: false });
    const p = api.localizar(doc.getText(), ['cenarios', indice]);
    const pos = new vscode.Position(p.linha - 1, p.coluna - 1);
    ed.selection = new vscode.Selection(pos, pos);
    ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.AtTop);
  }
}
