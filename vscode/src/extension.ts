// Extensão Blipflow para VS Code, offline. Fase 1: árvore do bot, scripts como arquivos .js gravados no
// fluxo com o setScript, IntelliSense, achados no painel Problemas e esquemas JSON. Fase 2: painel de
// conversa passo a passo, roteiros no Test Explorer, diff visual e diff --md, apply, merge, subbot
// gerar, menu e demanda check pela paleta, e a correção rápida do .match(). Toda a lógica do fluxo vem
// do blipflow (../src/api.js). Fase 3 (conexao.ts): visão Bots, chaves no cofre do sistema, doctor, pull,
// backup, Recursos e push, sempre com simulação e confirmação antes de gravar; PRD nunca grava.
// Fase 4 (offline): desenho do fluxo pelas posições do Builder (desenho.ts) e editor do subbot com
// pré-visualização do fluxo gerado (editorSubbot.ts). Roteiro do bot DEV (roteiroDev.ts): o
// docs/teste-no-dev.md passo a passo, com os comandos num terminal e a tabela de resultados preenchida.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { api, pareceFluxo, configDoCenario, semSelecaoDoExplorer, arquivoInformado, lerGuardada, ConversaGuardada } from './nucleo';
import { Arvore, Item, caminhoDoItem } from './arvore';
import { Espelhos } from './scripts';
import { Diagnosticos } from './diagnosticos';
import { Variaveis } from './completar';
import { PainelConversa, opcoesDoCenario } from './conversa';
import { Roteiros } from './roteiros';
import { SalvarCenario } from './cenario';
import { PainelDiff, TextosDoDiff, ESQUEMA_TEXTO, gerarDiffMd } from './revisao';
import { PainelComparacao, gerarComparacaoMd, escolherRoteiros } from './comparacao';
import { Comandos } from './comandos';
import { PainelConflitos } from './conflitos';
import { CorrecoesDoScript } from './correcoes';
import { ehFluxo, irPara, irParaUso, exigirConfianca } from './util';
import { Conexao, ItemBot } from './conexao';
import { IndicadorDoRascunho } from './rascunho';
import { PainelDesenho, AcoesDoDesenho } from './desenho';
import { PainelTextos } from './textos';
import { EditorSubbot, TIPO_EDITOR_SUBBOT } from './editorSubbot';
import { Biblioteca, DadosFuncao } from './biblioteca';
import { PainelRoteiro } from './roteiroDev';
import { Release } from './release';
import { Simulador } from './simulador';
import { Abertos, NoAberto } from './abertos';
import { AvisoDeFormatar } from './formatar';
import { RenomearVariavel, OpcoesRenomear } from './renomear';

const FLUXO_DA_ARVORE = 'blipflow.fluxoDaArvore';

export interface ApiDaExtensao {
  arvore: Arvore; espelhos: Espelhos; diagnosticos: Diagnosticos; variaveis: Variaveis; versaoBlipflow: string;
  roteiros: Roteiros; salvarCenario: SalvarCenario; comandos: Comandos; conversa: () => PainelConversa | null; conexao: Conexao;
  abrirConversa: (fluxo: vscode.Uri, opcoes?: Parameters<typeof PainelConversa.abrir>[3]) => Promise<PainelConversa>;
  reabrirConversa: (painel: vscode.WebviewPanel, estado: unknown) => Promise<PainelConversa>;
  abrirDiff: (antes: vscode.Uri, depois: vscode.Uri) => Promise<PainelDiff>;
  gerarComparacaoMd: typeof gerarComparacaoMd;
  abrirDesenho: (fluxo: vscode.Uri, foco?: string) => Promise<PainelDesenho>;
  desenho: (fluxo: vscode.Uri) => PainelDesenho | null;
  abrirTextos: (fluxo: vscode.Uri) => Promise<PainelTextos>;
  rascunho: IndicadorDoRascunho;
  simulador: Simulador;
  abertos: Abertos;
  editorSubbot: EditorSubbot;
  biblioteca: Biblioteca;
  abrirRoteiroDev: (bot?: string) => Promise<PainelRoteiro | null>;
  roteiroDev: () => PainelRoteiro | null;
  usarInteracaoDoRoteiro: (i: Parameters<typeof PainelRoteiro.usarInteracao>[1]) => void;
}

export function activate(ctx: vscode.ExtensionContext): ApiDaExtensao {
  const saida = vscode.window.createOutputChannel('Blipflow');
  const arvore = new Arvore();
  const espelhos = new Espelhos(ctx, saida);
  espelhos.preparar();
  const diagnosticos = new Diagnosticos(espelhos);
  const variaveis = new Variaveis(espelhos, arvore);
  const view = vscode.window.createTreeView('blipflow.arvore', { treeDataProvider: arvore, showCollapseAll: true });
  arvore.view = view;
  saida.appendLine(`Blipflow ${ctx.extension.packageJSON.version} com o blipflow ${api.versao} (API ${api.VERSAO_API}). Scripts abertos em ${espelhos.raiz}`);

  const falha = (e: unknown) => vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}`);
  // Para os comandos do menu do Explorer que recebem mais que o arquivo clicado.
  const doExplorer = <A extends unknown[], R>(f: (...args: A) => R) => (...args: unknown[]): R => f(...(semSelecaoDoExplorer(args) as A));
  const aviso = new AvisoDeFormatar(ctx.workspaceState);
  const avisarSobreFormatar = (d: vscode.TextDocument) => { aviso.conferir(d).catch(falha); };
  // Os arquivos de uma aba: um no editor comum, até dois numa comparação lado a lado.
  const arquivosDaAba = (t: vscode.Tab): vscode.Uri[] => (t.input instanceof vscode.TabInputText ? [t.input.uri] : t.input instanceof vscode.TabInputTextDiff ? [t.input.original, t.input.modified] : []).filter((u) => u.scheme === 'file');
  const abas = () => vscode.window.tabGroups.all.flatMap((g) => [...g.tabs]);
  // Um arquivo que só está à vista numa comparação não é um fluxo que a pessoa abriu: não troca a árvore nem entra em Abertos.
  const soComparado = (uri: vscode.Uri) => {
    const dele = abas().filter((t) => arquivosDaAba(t).some((u) => u.toString() === uri.toString()));
    return dele.length > 0 && dele.every((t) => t.input instanceof vscode.TabInputTextDiff);
  };
  const mostrarNaArvore = (ed: vscode.TextEditor | undefined) => {
    if (ed && ehFluxo(ed.document) && ed.document.uri.toString() !== arvore.uri?.toString() && !soComparado(ed.document.uri)) arvore.mostrar(ed.document);
  };
  const seguirEditor = (ed: vscode.TextEditor | undefined) => {
    if (ed && ((ed.document.uri.scheme === 'file' && (ehFluxo(ed.document) || ed.document.fileName.endsWith('.subbot.json'))) || espelhos.meta(ed.document.uri))) avisarSobreFormatar(ed.document);
    vscode.commands.executeCommand('setContext', 'blipflow.scriptAberto', !!ed && !!espelhos.meta(ed.document.uri));
    vscode.commands.executeCommand('setContext', 'blipflow.fluxoAtivo', !!ed && ehFluxo(ed.document) && ed.document.uri.scheme === 'file');
    mostrarNaArvore(ed);
  };
  const recalcularArvore = new Map<string, ReturnType<typeof setTimeout>>();

  // Fase 2
  const textosDoDiff = new TextosDoDiff();
  const abrirDiff = (antes: vscode.Uri, depois: vscode.Uri) => PainelDiff.abrir(ctx.extensionUri, textosDoDiff, antes, depois);
  const mostrarFluxo = async (uri: vscode.Uri) => {
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc, { preview: false });
    arvore.mostrar(doc);
  };
  const comandos = new Comandos(saida, () => arvore.uri, mostrarFluxo, abrirDiff, (nome, texto, extensao) => textosDoDiff.guardar(nome, texto, extensao),
    (sessao) => PainelConflitos.abrir(ctx.extensionUri, textosDoDiff, sessao, mostrarFluxo));
  const roteiros = new Roteiros(() => (arvore.uri && arvore.uri.scheme === 'file' ? arvore.uri : null));
  const salvarCenario = new SalvarCenario(saida, (nome, texto, extensao) => textosDoDiff.guardar(nome, texto, extensao), roteiros, (fluxo) => {
    const desenho = PainelDesenho.de(fluxo);
    if (desenho?.medicao) desenho.medir().catch(() => undefined);
  });
  PainelConversa.aoSalvarCenario = (p) => salvarCenario.salvar(p);
  const abrirConversa = (fluxo: vscode.Uri, opcoes?: Parameters<typeof PainelConversa.abrir>[3]) => PainelConversa.abrir(ctx.extensionUri, saida, fluxo, opcoes);
  // O fluxo para um comando: o do argumento, o da árvore ou o do editor ativo.
  const fluxoAtual = (uri?: vscode.Uri): vscode.Uri | null => {
    if (uri instanceof vscode.Uri) return uri;
    if (arvore.uri) return arvore.uri;
    const ed = vscode.window.activeTextEditor;
    return ed && ehFluxo(ed.document) ? ed.document.uri : null;
  };
  const conexao = new Conexao(ctx, saida, mostrarFluxo, () => arvore.uri);
  PainelConversa.bots = () => conexao.lerBots().bots;
  PainelConversa.memoria = ctx.globalState;
  PainelConversa.aoBaixarRecursos = (bot) => conexao.recursosPull(bot);
  PainelConversa.aoPreparar = async (fluxo, o) => !!(await conexao.prepararConversa(o.bot, { fluxo, todos: o.todos }));
  const viewBots = vscode.window.createTreeView('blipflow.bots', { treeDataProvider: conexao });
  conexao.view = viewBots;
  const rascunho = new IndicadorDoRascunho(ctx, conexao, saida);
  PainelConversa.aoPrepararBot = async (bot, raiz) => (await conexao.prepararConversa(bot, { pasta: raiz }))?.arquivo;
  PainelConversa.aoConferir = (bot, o) => conexao.conferirPreparo(bot, o);
  PainelConversa.rascunho = () => rascunho.visto;
  rascunho.aoMudar = () => PainelConversa.aoVerRascunho();
  const vigiaBots = vscode.workspace.createFileSystemWatcher('**/bots.json');
  // Os roteadores, as pastas e os fluxos em uso. Fechar um fecha as abas e os painéis dele; o arquivo fica no disco.
  const abertos = new Abertos(ctx, conexao, {
    mostrarFluxo,
    emUso: () => arvore.uri,
    // A conversa abre sozinha, sem o JSON; a árvore passa a mostrar o fluxo dela.
    conversar: async (uri, titulo) => {
      if (!exigirConfianca('A conversa')) return undefined;
      await conexao.trazerOQueFalta(uri);
      arvore.mostrar(await vscode.workspace.openTextDocument(uri));
      return abrirConversa(uri, { titulo, recarregar: true, seguir: true });
    },
    fechar: async (saiu) => {
      const mantidos = new Set<string>();
      for (const aba of abas()) {
        const fluxos = arquivosDaAba(aba).map((u) => espelhos.meta(u)?.fluxo ?? u.fsPath).filter(saiu);
        if (fluxos.length && !(await vscode.window.tabGroups.close(aba))) fluxos.forEach((f) => mantidos.add(vscode.Uri.file(f).fsPath));
      }
      const fora = (arquivo: string) => saiu(arquivo) && !mantidos.has(vscode.Uri.file(arquivo).fsPath);
      PainelTextos.fechar(fora); PainelDesenho.fechar(fora); PainelConversa.fechar(fora);
      if (arvore.uri?.scheme === 'file' && fora(arvore.uri.fsPath)) {
        arvore.limpar();
        const ed = vscode.window.activeTextEditor;
        if (ed && ehFluxo(ed.document) && !soComparado(ed.document.uri) && !(ed.document.uri.scheme === 'file' && fora(ed.document.uri.fsPath))) arvore.mostrar(ed.document);
      }
      return [...mantidos];
    },
    levarAoSimulador: (nome, projeto) => simulador.levar(nome, projeto, saida),
  }, saida);
  // O fluxo da visão Fluxo volta com a IDE, até a pessoa fechar.
  const lembrarFluxo = (uri: vscode.Uri | null) => { ctx.workspaceState.update(FLUXO_DA_ARVORE, uri?.scheme === 'file' ? uri.fsPath : undefined); };
  arvore.aoMostrar = (uri) => { abertos.registrar(uri); lembrarFluxo(uri); };
  arvore.aoLimpar = () => lembrarFluxo(null);
  PainelConversa.aoTrocarDeBot = async (uri) => { arvore.mostrar(await vscode.workspace.openTextDocument(uri)); };
  const viewAbertos = vscode.window.createTreeView('blipflow.abertos', { treeDataProvider: abertos, showCollapseAll: true });
  const comAberto = (f: (no: NoAberto) => Promise<unknown>) => (no?: NoAberto) => (no ? f.call(abertos, no).catch(falha) : undefined);
  const comBot = (f: (alvo?: ItemBot | string, o?: any) => Promise<unknown>) => (alvo?: ItemBot | string, o?: any) => f.call(conexao, alvo, o).catch(falha);
  // Fase 4
  const acoesDoDesenho: AcoesDoDesenho = {
    revelarNaArvore: async (fluxo, id) => {
      if (arvore.uri?.toString() !== fluxo.toString()) arvore.mostrar(await vscode.workspace.openTextDocument(fluxo));
      const b = arvore.blocoPorId(id);
      if (b) await view.reveal({ tipo: 'bloco', bloco: b }, { select: true, focus: false, expand: false }).then(undefined, () => undefined);
    },
    conversar: (fluxo, inicio) => abrirConversa(fluxo, { inicio }),
  };
  const simulador = new Simulador(acoesDoDesenho.revelarNaArvore, falha);
  const abrirDesenho = (fluxo: vscode.Uri, foco?: string) => PainelDesenho.abrir(ctx.extensionUri, fluxo, acoesDoDesenho, foco);
  const abrirTextos = (fluxo: vscode.Uri) => PainelTextos.abrir(ctx.extensionUri, fluxo, { revelarNaArvore: acoesDoDesenho.revelarNaArvore, desenhar: abrirDesenho });
  // O arquivo (salvo ou não) é um fluxo? Se não for, avisa.
  const conferirFluxo = async (fluxo: vscode.Uri): Promise<boolean> => {
    if (pareceFluxo(new TextDecoder().decode(await vscode.workspace.fs.readFile(fluxo)))) return true;
    const aberto = vscode.workspace.textDocuments.find((d) => d.uri.toString() === fluxo.toString());
    if (aberto && pareceFluxo(aberto.getText())) return true;
    vscode.window.showWarningMessage('Blipflow: esse arquivo não parece um fluxo do Builder (nenhum bloco com $contentActions).');
    return false;
  };
  const { provedor: editorSubbot, registro: registroSubbot } = EditorSubbot.registrar(ctx.extensionUri, avisarSobreFormatar);
  const biblioteca = new Biblioteca(ctx.extensionUri, saida);
  const renomear = new RenomearVariavel(saida, arvore, espelhos, fluxoAtual, (nome, texto, extensao) => textosDoDiff.guardar(nome, texto, extensao));
  const release = new Release(saida, (nome, texto, extensao) => textosDoDiff.guardar(nome, texto, extensao));
  const abrirRoteiroDev = (bot?: string) => PainelRoteiro.abrir(ctx, conexao, bot);
  const escolherFluxo = async (rotulo: string) => (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Fluxo do Builder': ['json'] }, openLabel: rotulo }))?.[0];

  ctx.subscriptions.push(
    saida, view, diagnosticos,
    vscode.languages.registerCompletionItemProvider([{ language: 'json' }, { language: 'jsonc' }, { language: 'javascript', scheme: 'file' }], variaveis, '{', "'", '"', '`'),
    vscode.languages.registerHoverProvider([{ language: 'json' }, { language: 'jsonc' }, { language: 'javascript', scheme: 'file' }], variaveis),

    vscode.commands.registerCommand('blipflow.abrirFluxo', async () => {
      const ed = vscode.window.activeTextEditor;
      // O fluxo do editor já está na árvore: a pessoa quer abrir outro (sem pasta, não há Explorer para isso).
      if (ed && ehFluxo(ed.document) && ed.document.uri.toString() !== arvore.uri?.toString()) { arvore.mostrar(ed.document); return; }
      const escolha = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Fluxo do Builder': ['json'] }, openLabel: 'Abrir fluxo' });
      if (!escolha || !escolha.length) return;
      const doc = await vscode.workspace.openTextDocument(escolha[0]);
      if (!pareceFluxo(doc.getText())) { vscode.window.showWarningMessage('Blipflow: esse arquivo não parece um fluxo do Builder (nenhum bloco com $contentActions).'); return; }
      await vscode.window.showTextDocument(doc, { preview: false });
      arvore.mostrar(doc);
    }),
    vscode.commands.registerCommand('blipflow.atualizar', async () => {
      if (!arvore.uri) return;
      const doc = await vscode.workspace.openTextDocument(arvore.uri);
      arvore.mostrar(doc);
    }),
    vscode.commands.registerCommand('blipflow.abrirScript', async (item?: Item) => {
      if (!item || item.tipo !== 'acao' || !arvore.uri) return;
      try { await espelhos.abrir(arvore.uri, item.bloco.id, item.acao.id); } catch (e) { falha(e); }
    }),
    vscode.commands.registerCommand('blipflow.irPara', async (item?: Item) => {
      if (!item || !arvore.uri) return;
      if (item.tipo === 'usoVariavel') { await irParaUso(arvore.uri, item.uso).catch(falha); return; }
      const caminho = item.tipo === 'acao' && item.acao.script && !item.naLista ? [...item.acao.caminho, '$title'] : caminhoDoItem(item, arvore.modelo);
      if (caminho) await irPara(arvore.uri, caminho).catch(falha);
    }),
    vscode.commands.registerCommand('blipflow.irParaDestino', async (item?: Item) => {
      if (!item || item.tipo !== 'saida' || !arvore.uri) return;
      const b = arvore.blocoPorId(item.saida.destinoId);
      if (!b) { vscode.window.showWarningMessage(`Blipflow: o destino ${item.saida.destinoId ?? '(vazio)'} não é um bloco deste fluxo.`); return; }
      await view.reveal({ tipo: 'bloco', bloco: b }, { select: true, focus: false, expand: false }).then(undefined, () => undefined);
      await irPara(arvore.uri, [...b.caminho, '$title']).catch(falha);
    }),
    vscode.commands.registerCommand('blipflow.irParaAcaoDoScript', async () => {
      const ed = vscode.window.activeTextEditor;
      const m = ed && espelhos.meta(ed.document.uri);
      if (!m) return;
      const uri = vscode.Uri.file(m.fluxo);
      try {
        const doc = await vscode.workspace.openTextDocument(uri);
        const caminho = espelhos.caminhoDaAcao(m, doc.getText());
        if (!caminho) { vscode.window.showWarningMessage(`Blipflow: a ação "${m.acao}" não existe mais no fluxo.`); return; }
        await irPara(uri, caminho);
        arvore.mostrar(doc);
      } catch (e) { falha(e); }
    }),

    roteiros,
    vscode.workspace.registerTextDocumentContentProvider(ESQUEMA_TEXTO, textosDoDiff),
    vscode.languages.registerCodeActionsProvider({ language: 'javascript', scheme: 'file' }, new CorrecoesDoScript(), { providedCodeActionKinds: CorrecoesDoScript.tipos }),

    vscode.commands.registerCommand('blipflow.conversar', async (uri?: vscode.Uri) => {
      if (!exigirConfianca('A conversa')) return;
      const fluxo = fluxoAtual(uri) ?? await escolherFluxo('Conversar com este fluxo');
      if (!fluxo) return;
      if (fluxo.scheme !== 'file') { vscode.window.showWarningMessage('Blipflow: o fluxo precisa estar num arquivo do disco.'); return; }
      try { await conexao.trazerOQueFalta(fluxo); return await abrirConversa(fluxo, { seguir: true }); } catch (e) { falha(e); }
    }),
    vscode.commands.registerCommand('blipflow.cenarioNaConversa', async (item?: vscode.TestItem) => {
      if (!item || !exigirConfianca('A conversa')) return;
      const arquivo = Roteiros.arquivo(item);
      if (!arquivo) return;
      try {
        const c = configDoCenario(arquivo, Math.max(0, Roteiros.indice(item)));
        const fluxo = c.fluxo ? vscode.Uri.file(c.fluxo) : fluxoAtual();
        if (!fluxo) { vscode.window.showWarningMessage('Blipflow: o roteiro não diz qual é o fluxo; abra o fluxo na árvore antes.'); return; }
        // As respostas que o roteiro rodou: com "abertura" no roteiro, ou num roteiro de antes da 0.4.1,
        // a primeira mensagem ("oi") vem antes das respostas escritas.
        try {
          const rr = await api.rodarRoteiro(arquivo, c.fluxo ? {} : { fluxo: fluxo.fsPath });
          const rodado = rr.cenarios[Math.max(0, Roteiros.indice(item))];
          if (rodado) c.respostas = rodado.respostas;
        } catch { /* o painel mostra o problema ao rodar */ }
        return await abrirConversa(fluxo, opcoesDoCenario(c, arquivo));
      } catch (e) { falha(e); }
    }),
    vscode.commands.registerCommand('blipflow.compararFluxos', async (uri?: vscode.Uri, uris?: vscode.Uri[]) => {
      try {
        if (Array.isArray(uris) && uris.length === 2) return await abrirDiff(uris[0], uris[1]);
        const depois = fluxoAtual() ?? await escolherFluxo('Fluxo "depois"');
        if (!depois) return;
        const antes = uri instanceof vscode.Uri && uri.toString() !== depois.toString() ? uri : await escolherFluxo(`Comparar ${vscode.workspace.asRelativePath(depois)} com (antes)`);
        if (!antes) return;
        return await abrirDiff(antes, depois);
      } catch (e) { falha(e); }
    }),
    // Do Explorer chegam o arquivo clicado e a seleção; do painel de diff, os dois fluxos.
    vscode.commands.registerCommand('blipflow.compararConversas', async (a?: vscode.Uri, b?: vscode.Uri | vscode.Uri[], roteiros?: vscode.Uri[]) => {
      if (!exigirConfianca('Comparar as conversas')) return;
      try {
        let par: [vscode.Uri, vscode.Uri] | null = null;
        if (Array.isArray(b) && b.length === 2) par = [b[0], b[1]];
        else if (a instanceof vscode.Uri && b instanceof vscode.Uri) par = [a, b];
        else {
          const depois = fluxoAtual() ?? await escolherFluxo('Fluxo "depois"');
          if (!depois) return;
          const antes = a instanceof vscode.Uri && a.toString() !== depois.toString() ? a : await escolherFluxo(`Comparar as conversas de ${vscode.workspace.asRelativePath(depois)} com (antes)`);
          if (!antes) return;
          par = [antes, depois];
        }
        const quais = Array.isArray(roteiros) && roteiros.length ? roteiros : await escolherRoteiros(par[0], par[1]);
        if (!quais || !quais.length) return;
        return await PainelComparacao.abrir(ctx.extensionUri, par[0], par[1], quais);
      } catch (e) { falha(e); }
    }),
    vscode.commands.registerCommand('blipflow.gerarDiffMd', async (antes?: vscode.Uri, depois?: vscode.Uri, out?: vscode.Uri) => {
      try {
        depois = depois ?? fluxoAtual() ?? await escolherFluxo('Fluxo "depois"');
        if (!depois) return;
        antes = antes ?? await escolherFluxo(`Comparar ${vscode.workspace.asRelativePath(depois)} com (antes)`);
        if (!antes) return;
        return await gerarDiffMd(antes, depois, out);
      } catch (e) { falha(e); }
    }),
    vscode.commands.registerCommand('blipflow.aplicarOps', doExplorer((ops?: vscode.Uri, fluxo?: vscode.Uri, out?: vscode.Uri) => comandos.aplicarOps(ops instanceof vscode.Uri ? ops : undefined, fluxo, out).catch(falha))),
    vscode.commands.registerCommand('blipflow.mesclar', (base?: vscode.Uri, copias?: vscode.Uri[], out?: vscode.Uri) => comandos.mesclar(base instanceof vscode.Uri ? base : undefined, copias, out).catch(falha)),
    vscode.commands.registerCommand('blipflow.abrirConflitos', (escolhas?: vscode.Uri) => comandos.abrirConflitos(escolhas instanceof vscode.Uri ? escolhas : undefined).catch(falha)),
    vscode.commands.registerCommand('blipflow.gerarSubbot', doExplorer((spec?: vscode.Uri, out?: vscode.Uri, modelo?: vscode.Uri | null) => comandos.gerarSubbot(spec instanceof vscode.Uri ? spec : undefined, out, modelo).catch(falha))),
    vscode.commands.registerCommand('blipflow.migrar', (arquivo?: vscode.Uri, confirmar?: boolean) => comandos.migrar(arquivo instanceof vscode.Uri ? arquivo : undefined, typeof confirmar === 'boolean' ? confirmar : undefined).catch(falha)),
    vscode.commands.registerCommand('blipflow.gerarMenu', (arquivo?: vscode.Uri) => comandos.gerarMenu(arquivo instanceof vscode.Uri ? arquivo : undefined).catch(falha)),
    // Fase 4
    registroSubbot,
    vscode.commands.registerCommand('blipflow.desenharFluxo', async (uri?: vscode.Uri) => {
      const fluxo = fluxoAtual(uri) ?? await escolherFluxo('Desenhar este fluxo');
      if (!fluxo) return;
      try { if (await conferirFluxo(fluxo)) return await abrirDesenho(fluxo); } catch (e) { falha(e); }
    }),
    vscode.commands.registerCommand('blipflow.revisarTextos', async (uri?: vscode.Uri) => {
      const fluxo = fluxoAtual(uri) ?? await escolherFluxo('Revisar os textos deste fluxo');
      if (!fluxo) return;
      try { if (await conferirFluxo(fluxo)) return await abrirTextos(fluxo); } catch (e) { falha(e); }
    }),
    vscode.commands.registerCommand('blipflow.mostrarNoDesenho', async (item?: Item) => {
      if (!item || item.tipo !== 'bloco' || !arvore.uri) return;
      try { return await abrirDesenho(arvore.uri, item.bloco.id); } catch (e) { falha(e); }
    }),
    vscode.commands.registerCommand('blipflow.editarSubbot', async (uri?: vscode.Uri) => {
      let alvo = uri instanceof vscode.Uri ? uri : undefined;
      const ed = vscode.window.activeTextEditor;
      if (!alvo && ed && /\.subbot\.json$/i.test(ed.document.uri.fsPath)) alvo = ed.document.uri;
      if (!alvo) {
        const achados = await vscode.workspace.findFiles('**/*.subbot.json', '**/{node_modules,.git}/**', 200);
        const item = achados.length ? await vscode.window.showQuickPick(achados.map((u) => ({ label: vscode.workspace.asRelativePath(u), uri: u })), { placeHolder: 'Especificação do subbot (.subbot.json)' }) : undefined;
        alvo = item?.uri ?? (achados.length ? undefined : (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Especificação do subbot': ['json'] }, openLabel: 'Editar no formulário' }))?.[0]);
      }
      if (!alvo) return;
      return vscode.commands.executeCommand('vscode.openWith', alvo, TIPO_EDITOR_SUBBOT);
    }),
    vscode.commands.registerCommand('blipflow.novaFuncaoBiblioteca', doExplorer((uri?: vscode.Uri, dados?: DadosFuncao) => biblioteca.nova(uri instanceof vscode.Uri ? uri : undefined, dados).catch(falha))),
    vscode.commands.registerCommand('blipflow.conferirBiblioteca', (uri?: vscode.Uri) => biblioteca.conferir(uri instanceof vscode.Uri ? uri : undefined).catch(falha)),
    vscode.commands.registerCommand('blipflow.checarDemanda', (alvo?: vscode.Uri) => comandos.checarDemanda(alvo instanceof vscode.Uri ? alvo : undefined).catch(falha)),

    vscode.commands.registerCommand('blipflow.usosDaVariavel', (alvo?: Item | string) => renomear.usos(alvo).catch(falha)),
    vscode.commands.registerCommand('blipflow.renomearVariavel', (alvo?: Item | OpcoesRenomear) => renomear.renomear(alvo).catch(falha)),

    release,
    vscode.commands.registerCommand('blipflow.prepararRelease', (o?: Parameters<Release['preparar']>[0]) => release.preparar(o).catch(falha)),

    // Fase 3
    viewBots, vigiaBots,
    vigiaBots.onDidChange(() => conexao.atualizar()), vigiaBots.onDidCreate(() => conexao.atualizar()), vigiaBots.onDidDelete(() => conexao.atualizar()),
    ctx.secrets.onDidChange(() => conexao.atualizar()),
    viewAbertos, conexao.onDidChangeTreeData(() => { abertos.atualizar(); abertos.abrirConhecidos().catch(() => undefined); }),
    vscode.commands.registerCommand('blipflow.abrirRoteador', (alvo?: ItemBot | string, o?: Parameters<Abertos['abrirRoteador']>[1]) => abertos.abrirRoteador(alvo, o).catch(falha)),
    vscode.commands.registerCommand('blipflow.abrirPastaDeFluxos', (pasta?: vscode.Uri) => abertos.abrirPasta(pasta instanceof vscode.Uri ? pasta : undefined).catch(falha)),
    vscode.commands.registerCommand('blipflow.fecharFluxo', () => {
      if (arvore.uri?.scheme === 'file') return abertos.fecharFluxo(arvore.uri).catch(falha);
      arvore.limpar(); // um fluxo que nunca foi salvo não está na lista
    }),
    vscode.commands.registerCommand('blipflow.abertos.mostrar', comAberto(abertos.mostrar)),
    vscode.commands.registerCommand('blipflow.abertos.conversar', (no?: NoAberto) => abertos.conversar(no).catch(falha)),
    vscode.commands.registerCommand('blipflow.abertos.testar', comAberto(abertos.testar)),
    vscode.commands.registerCommand('blipflow.abertos.levar', comAberto(abertos.levar)),
    vscode.commands.registerCommand('blipflow.abertos.baixar', comAberto(abertos.baixarDeNovo)),
    vscode.commands.registerCommand('blipflow.abertos.fechar', comAberto(abertos.fechar)),
    vscode.commands.registerCommand('blipflow.abertos.fecharTodos', () => abertos.fecharTodos().catch(falha)),
    vscode.commands.registerCommand('blipflow.abertos.atualizar', () => abertos.atualizar()),
    vscode.workspace.onDidGrantWorkspaceTrust(() => conexao.atualizar()),
    vscode.commands.registerCommand('blipflow.bots.atualizar', () => conexao.atualizar()),
    vscode.commands.registerCommand('blipflow.criarBotsJson', () => conexao.criarBotsJson().catch(falha)),
    vscode.commands.registerCommand('blipflow.criarBotSimulado', () => conexao.criarBotSimulado().catch(falha)),
    simulador,
    vscode.commands.registerCommand('blipflow.ligarSimulador', () => simulador.ligar().catch(falha)),
    vscode.commands.registerCommand('blipflow.pararSimulador', () => simulador.parar().catch(falha)),
    vscode.commands.registerCommand('blipflow.reiniciarSimulador', () => simulador.reiniciar().catch(falha)),
    vscode.commands.registerCommand('blipflow.menuDoSimulador', () => simulador.menu().catch(falha)),
    vscode.commands.registerCommand('blipflow.abrirPaginaDoSimulador', () => simulador.abrirPagina().catch(falha)),
    vscode.commands.registerCommand('blipflow.adicionarChave', comBot(conexao.adicionarChave)),
    vscode.commands.registerCommand('blipflow.esquecerChave', comBot(conexao.esquecerChave)),
    vscode.commands.registerCommand('blipflow.importarChavesDoEnv', (uri?: vscode.Uri) => conexao.importarChavesDoEnv(uri instanceof vscode.Uri ? uri : undefined).catch(falha)),
    vscode.commands.registerCommand('blipflow.doctor', comBot(conexao.doctor)),
    vscode.commands.registerCommand('blipflow.pull', comBot(conexao.pull)),
    vscode.commands.registerCommand('blipflow.backup', comBot(conexao.backup)),
    vscode.commands.registerCommand('blipflow.compararBots', comBot(conexao.compararBots)),
    vscode.commands.registerCommand('blipflow.procurarNosBots', (o?: Parameters<typeof conexao.procurar>[0]) => conexao.procurar(o && typeof o === 'object' && 'termo' in o ? o : {}).catch(falha)),
    vscode.commands.registerCommand('blipflow.verificarBackup', (pasta?: vscode.Uri) => conexao.verificarBackup(pasta instanceof vscode.Uri ? pasta : undefined).catch(falha)),
    vscode.commands.registerCommand('blipflow.recursosPull', comBot(conexao.recursosPull)),
    // Do bot: baixa o rascunho e o que ele usa, e abre a conversa com a lista do que falta.
    vscode.commands.registerCommand('blipflow.prepararConversa', async (alvo?: ItemBot | string, o?: { pasta?: string }) => {
      try {
        const r = await conexao.prepararConversa(alvo, o?.pasta ? { pasta: o.pasta } : {});
        if (!r) return undefined;
        const fluxo = vscode.Uri.file(r.arquivo);
        await mostrarFluxo(fluxo);
        await abrirConversa(fluxo, { recarregar: true });
        return r;
      } catch (e) { falha(e); }
    }),
    vscode.commands.registerCommand('blipflow.push', comBot(conexao.push)),
    vscode.commands.registerCommand('blipflow.conferirPush', comBot(conexao.conferirPush)),
    vscode.commands.registerCommand('blipflow.desfazerPush', comBot(conexao.desfazerPush)),
    vscode.commands.registerCommand('blipflow.pararVigia', () => conexao.pararVigia()),
    vscode.commands.registerCommand('blipflow.rascunhoNoBuilder', () => rascunho.opcoes().catch(falha)),
    rascunho, conexao,
    vscode.commands.registerCommand('blipflow.recursosPush', comBot(conexao.recursosPush)),
    vscode.commands.registerCommand('blipflow.roteiroDev', (alvo?: ItemBot | string) => abrirRoteiroDev(typeof alvo === 'string' ? alvo : alvo?.nome).catch(falha)),

    vscode.window.onDidChangeActiveTextEditor(seguirEditor),
    // O editor pode ficar ativo antes de a aba dele constar: um fluxo que também está numa comparação é visto aqui.
    vscode.window.tabGroups.onDidChangeTabs((ev) => {
      const ed = vscode.window.activeTextEditor;
      if (ed && ev.opened.some((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === ed.document.uri.toString())) mostrarNaArvore(ed);
    }),
    vscode.workspace.onDidOpenTextDocument((d) => diagnosticos.agendar(d)),
    vscode.workspace.onDidCloseTextDocument((d) => diagnosticos.esquecer(d)),
    vscode.workspace.onDidChangeTextDocument((ev) => {
      if (!ev.contentChanges.length) return;
      const d = ev.document;
      diagnosticos.agendar(d);
      if (arvore.uri && d.uri.toString() === arvore.uri.toString()) {
        const chave = d.uri.toString();
        clearTimeout(recalcularArvore.get(chave));
        recalcularArvore.set(chave, setTimeout(() => arvore.recalcular(d.getText()), 300));
      }
    }),
    vscode.workspace.onDidSaveTextDocument((d) => {
      espelhos.aoSalvar(d).catch(falha);
      // As respostas de API e os valores da pasta preparada valem na conversa aberta assim que são salvos.
      if (d.uri.scheme === 'file' && arquivoInformado(d.uri.fsPath)) PainelConversa.aoSalvarInformado(d.uri.fsPath).catch(falha);
      // O bots.json das janelas sem pasta fica fora do workspace, onde o vigiaBots não chega.
      if (d.uri.scheme === 'file' && path.basename(d.uri.fsPath) === 'bots.json') conexao.atualizar();
      // Mudou o que conta como definição: os avisos de variável e Recurso dos fluxos abertos são refeitos.
      if (d.uri.scheme === 'file' && (path.basename(d.uri.fsPath) === 'variaveis-externas.json' || path.basename(path.dirname(d.uri.fsPath)) === 'recursos')) vscode.workspace.textDocuments.forEach((x) => diagnosticos.conferir(x));
    }),
    vscode.workspace.onDidChangeConfiguration((ev) => {
      if (ev.affectsConfiguration('blipflow.diagnosticos')) vscode.workspace.textDocuments.forEach((d) => diagnosticos.conferir(d));
    }),
    { dispose: () => recalcularArvore.forEach((t) => clearTimeout(t)) },
  );

  vscode.workspace.textDocuments.forEach((d) => diagnosticos.conferir(d));
  seguirEditor(vscode.window.activeTextEditor);
  roteiros.descobrir().catch(() => undefined);

  // O que estava aberto volta com a IDE: o fluxo da árvore, os roteadores e as abas da conversa, do desenho e dos textos.
  const reabrir = (tipo: string, f: (painel: vscode.WebviewPanel, g: ConversaGuardada) => Promise<unknown>) => vscode.window.registerWebviewPanelSerializer(tipo, {
    async deserializeWebviewPanel(painel: vscode.WebviewPanel, estado: unknown) {
      const g = lerGuardada(estado);
      if (!g || !vscode.workspace.isTrusted || !fs.existsSync(g.fluxo)) { painel.dispose(); return; }
      try { await f(painel, g); } catch (e) { painel.dispose(); falha(e); }
    },
  });
  ctx.subscriptions.push(
    reabrir('blipflow.conversa', (painel, g) => PainelConversa.reabrir(ctx.extensionUri, saida, painel, g)),
    reabrir('blipflow.desenho', (painel, g) => PainelDesenho.reabrir(ctx.extensionUri, painel, vscode.Uri.file(g.fluxo), acoesDoDesenho)),
    reabrir('blipflow.textos', (painel, g) => PainelTextos.reabrir(ctx.extensionUri, painel, vscode.Uri.file(g.fluxo), { revelarNaArvore: acoesDoDesenho.revelarNaArvore, desenhar: abrirDesenho })),
  );
  const deAntes = ctx.workspaceState.get<string>(FLUXO_DA_ARVORE);
  if (!arvore.uri && deAntes && fs.existsSync(deAntes)) vscode.workspace.openTextDocument(vscode.Uri.file(deAntes)).then((d) => { if (!arvore.uri && ehFluxo(d)) arvore.mostrar(d); }, () => undefined);
  abertos.abrirConhecidos().catch(() => undefined);

  return { simulador, arvore, espelhos, diagnosticos, variaveis, versaoBlipflow: api.versao, roteiros, comandos, gerarComparacaoMd, conversa: () => PainelConversa.aberto, abrirConversa, reabrirConversa: (painel, estado) => PainelConversa.reabrir(ctx.extensionUri, saida, painel, lerGuardada(estado)!), salvarCenario, abrirDiff, conexao, abertos, rascunho, abrirDesenho, desenho: (f: vscode.Uri) => PainelDesenho.de(f), abrirTextos, editorSubbot, biblioteca,
    abrirRoteiroDev, roteiroDev: () => PainelRoteiro.aberto, usarInteracaoDoRoteiro: (i) => PainelRoteiro.usarInteracao(ctx, i) };
}

export function deactivate(): void { /* nada a liberar além das subscriptions */ }
