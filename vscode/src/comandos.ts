// Comandos offline pela paleta e pelo menu do Explorer: apply, merge, subbot gerar, migrar, menu e demanda check.
// A lógica é a do blipflow (src/api.js); a extensão escolhe os arquivos, grava o resultado num arquivo
// novo (nunca por cima da entrada sem a pessoa escolher) e mostra o relatório no painel Saída.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { api, arquivoAoLado, textoDoApply, textoDoMerge, textoDoSubbot, textoDaDemanda, textoDoMenu, contarDemanda, ItemDemanda, ResultadoDiff, ConflitoMerge, PlanoMigracao, SessaoMerge, arquivoDasEscolhas, arquivosDasEscolhas } from './nucleo';
import { entradaDe, ehFluxo, exigirConfianca } from './util';

type Escolha = vscode.Uri | undefined;

export class Comandos {
  // fluxoDaArvore: o fluxo aberto na árvore; mostrarFluxo: abre um fluxo no editor e na árvore;
  // comparar: abre o diff visual entre dois arquivos; textoSoLeitura: um texto como documento só de leitura
  // (o lado "depois" do diff do migrar); abrirConflitos: o painel para escolher nos conflitos do merge.
  constructor(
    private readonly saida: vscode.OutputChannel,
    private readonly fluxoDaArvore: () => vscode.Uri | null,
    private readonly mostrarFluxo: (uri: vscode.Uri) => Promise<void>,
    private readonly comparar: (antes: vscode.Uri, depois: vscode.Uri) => Promise<unknown>,
    private readonly textoSoLeitura: ((nome: string, texto: string, extensao: string) => vscode.Uri) | null = null,
    private readonly abrirPainelDeConflitos: ((sessao: SessaoMerge) => Promise<unknown>) | null = null,
  ) {}

  private relatar(texto: string): void {
    this.saida.appendLine(`\n[${new Date().toLocaleTimeString()}] ${texto}`);
  }

  // Arquivo do editor ativo que termina com o sufixo, ou escolhido numa lista dos do workspace.
  private async arquivoDoTipo(sufixo: string, rotulo: string): Promise<Escolha> {
    const ed = vscode.window.activeTextEditor;
    if (ed && ed.document.uri.scheme === 'file' && ed.document.uri.fsPath.endsWith(sufixo)) return ed.document.uri;
    const achados = await vscode.workspace.findFiles(`**/*${sufixo}`, '**/{node_modules,.git}/**', 200);
    if (!achados.length) {
      const e = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { [rotulo]: ['json'] }, openLabel: `Usar ${rotulo}` });
      return e && e[0];
    }
    const item = await vscode.window.showQuickPick(achados.map((u) => ({ label: vscode.workspace.asRelativePath(u), uri: u })), { placeHolder: rotulo });
    return item && item.uri;
  }

  private async fluxo(titulo: string): Promise<Escolha> {
    const opcoes: { label: string; description?: string; uri?: vscode.Uri }[] = [];
    const daArvore = this.fluxoDaArvore();
    if (daArvore) opcoes.push({ label: vscode.workspace.asRelativePath(daArvore), description: 'aberto na árvore', uri: daArvore });
    vscode.window.visibleTextEditors.filter((e) => ehFluxo(e.document) && e.document.uri.scheme === 'file' && e.document.uri.toString() !== daArvore?.toString())
      .forEach((e) => opcoes.push({ label: vscode.workspace.asRelativePath(e.document.uri), description: 'aberto no editor', uri: e.document.uri }));
    opcoes.push({ label: 'Escolher arquivo…' });
    const item = opcoes.length === 1 ? opcoes[0] : await vscode.window.showQuickPick(opcoes, { placeHolder: titulo });
    if (!item) return undefined;
    if (item.uri) return item.uri;
    const e = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Fluxo do Builder': ['json'] }, openLabel: titulo });
    return e && e[0];
  }

  private async destino(sugestao: string, rotulo: string): Promise<Escolha> {
    return vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(sugestao), filters: { 'Fluxo do Builder': ['json'] }, saveLabel: rotulo });
  }

  private gravar(uri: vscode.Uri, texto: string): void {
    fs.mkdirSync(path.dirname(uri.fsPath), { recursive: true });
    fs.writeFileSync(uri.fsPath, texto, 'utf8');
  }

  // apply: aplica um arquivo de operações num fluxo e grava num arquivo novo.
  async aplicarOps(ops?: vscode.Uri, fluxo?: vscode.Uri, out?: vscode.Uri): Promise<{ out: vscode.Uri; relatorio: string[]; diff: ResultadoDiff } | undefined> {
    ops = ops ?? await this.arquivoDoTipo('.ops.json', 'Operações (.ops.json)');
    if (!ops) return undefined;
    fluxo = fluxo ?? await this.fluxo('Fluxo onde aplicar as operações');
    if (!fluxo) return undefined;
    const entrada = entradaDe(fluxo);
    let r;
    try { r = api.aplicarOps(entrada, ops.fsPath); } catch (e) {
      this.relatar(`apply ${fluxo.fsPath} ${ops.fsPath}\n  ✗ ${(e as Error).message}\nNada foi gravado.`);
      vscode.window.showErrorMessage(`Blipflow apply: ${(e as Error).message}. Nada foi gravado.`);
      return undefined;
    }
    const alvo = out ?? await this.destino(arquivoAoLado(fluxo.fsPath, 'aplicado'), 'Gravar fluxo com as operações');
    if (!alvo) return undefined;
    this.gravar(alvo, api.serializarFluxo(entrada, r.fluxo));
    this.relatar(textoDoApply(vscode.workspace.asRelativePath(fluxo), vscode.workspace.asRelativePath(ops), r.relatorio, r.diff) + `\nGravado em ${alvo.fsPath}`);
    if (!out) {
      vscode.window.showInformationMessage(`Blipflow: ${r.relatorio.length} operação(ões) aplicadas; gravado em ${path.basename(alvo.fsPath)}.`, 'Ver diferenças', 'Abrir', 'Ver relatório').then((b) => {
        if (b === 'Ver diferenças') this.comparar(fluxo!, alvo);
        else if (b === 'Abrir') this.mostrarFluxo(alvo);
        else if (b === 'Ver relatório') this.saida.show(true);
      });
    }
    return { out: alvo, relatorio: r.relatorio, diff: r.diff };
  }

  // merge: junta cópias do mesmo fluxo a partir da base. As escolhas já guardadas ao lado do destino valem de
  // novo; com conflito sem escolha, abre o painel para escolher.
  async mesclar(base?: vscode.Uri, copias?: vscode.Uri[], out?: vscode.Uri): Promise<{ out: vscode.Uri; escolhas: vscode.Uri; conflitos: ConflitoMerge[]; pendentes: number } | undefined> {
    base = base ?? (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Fluxo do Builder': ['json'] }, openLabel: 'Usar como base' }))?.[0];
    if (!base) return undefined;
    copias = copias ?? await vscode.window.showOpenDialog({ canSelectMany: true, defaultUri: vscode.Uri.file(path.dirname(base.fsPath)), filters: { 'Fluxo do Builder': ['json'] }, openLabel: 'Juntar estas cópias' });
    if (!copias || copias.length < 2) { if (copias) vscode.window.showWarningMessage('Blipflow merge: escolha pelo menos duas cópias.'); return undefined; }
    const alvo = out ?? await this.destino(arquivoAoLado(base.fsPath, 'mesclado'), 'Gravar fluxo mesclado');
    if (!alvo) return undefined;
    const sessao = new SessaoMerge({ base: base.fsPath, copias: copias.map((c) => c.fsPath), saida: alvo.fsPath, escolhas: arquivoDasEscolhas(alvo.fsPath) }, (a) => entradaDe(vscode.Uri.file(a)));
    sessao.gravar();
    const r = sessao.resultado;
    this.relatar(textoDoMerge(vscode.workspace.asRelativePath(base), copias.map((c) => vscode.workspace.asRelativePath(c)), api.lerFluxo(r.fluxo).blocos, r)
      + `\nGravado em ${alvo.fsPath}${r.conflitos.length ? `; escolhas em ${sessao.arquivos.escolhas}` : ''}`);
    if (!out) {
      if (r.pendentes && this.abrirPainelDeConflitos) await this.abrirPainelDeConflitos(sessao);
      else {
        const msg = r.conflitos.length ? `Blipflow merge: ${r.conflitos.length} conflito(s), todos com a escolha já guardada.` : 'Blipflow merge: sem conflitos.';
        const botoes = [...(r.conflitos.length ? ['Ver os conflitos'] : []), 'Ver relatório', 'Abrir'];
        (r.avisos.length ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(r.avisos.length ? `${msg} Há ordem de itens novos a conferir no relatório.` : msg, ...botoes).then((b) => {
          if (b === 'Ver relatório') this.saida.show(true); else if (b === 'Abrir') this.mostrarFluxo(alvo); else if (b) this.abrirPainelDeConflitos?.(sessao);
        });
      }
    }
    return { out: alvo, escolhas: vscode.Uri.file(sessao.arquivos.escolhas), conflitos: r.conflitos, pendentes: r.pendentes };
  }

  // Reabre os conflitos de um merge pelo arquivo de escolhas, que diz a base, as cópias e a saída.
  async abrirConflitos(escolhas?: vscode.Uri): Promise<unknown> {
    escolhas = escolhas ?? await this.arquivoDoTipo('.escolhas.json', 'Escolhas do merge (.escolhas.json)');
    if (!escolhas || !this.abrirPainelDeConflitos) return undefined;
    return this.abrirPainelDeConflitos(new SessaoMerge(arquivosDasEscolhas(escolhas.fsPath), (a) => entradaDe(vscode.Uri.file(a))));
  }

  // subbot gerar: monta o fluxo a partir da especificação, confere (validar, lint-fluxo, roteiro) e abre.
  // modelo: undefined pergunta; null é sem modelo.
  async gerarSubbot(spec?: vscode.Uri, out?: vscode.Uri, modelo?: vscode.Uri | null): Promise<{ out: vscode.Uri; erros: number; roteiroOk: boolean | null } | undefined> {
    spec = spec ?? await this.arquivoDoTipo('.subbot.json', 'Especificação do subbot (.subbot.json)');
    if (!spec) return undefined;
    if (modelo === undefined) {
      const daArvore = this.fluxoDaArvore();
      const opcoes = [{ label: 'Sem modelo', description: 'monta os blocos do zero', valor: null as vscode.Uri | null | 'escolher' },
        ...(daArvore ? [{ label: vscode.workspace.asRelativePath(daArvore), description: 'o fluxo aberto na árvore', valor: daArvore }] : []),
        { label: 'Escolher um fluxo do pull…', description: 'copia o formato das ações dele', valor: 'escolher' as const }];
      const item = await vscode.window.showQuickPick(opcoes, { placeHolder: 'Fluxo modelo (--modelo)' });
      if (!item) return undefined;
      if (item.valor === 'escolher') {
        const e = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Fluxo do Builder': ['json'] }, openLabel: 'Usar como modelo' });
        if (!e) return undefined;
        modelo = e[0];
      } else modelo = item.valor;
    }
    let r;
    try { r = api.subbot(spec.fsPath, { modelo: modelo ? entradaDe(modelo) : undefined }); } catch (e) {
      vscode.window.showErrorMessage(`Blipflow subbot: ${(e as Error).message}`);
      return undefined;
    }
    if (r.erros.length) {
      this.relatar([`subbot gerar ${spec.fsPath}`, `A especificação tem ${r.erros.length} problema(s):`, ...r.erros.map((e) => `  ✗ ${e}`), 'Nada foi gravado.'].join('\n'));
      this.saida.show(true);
      vscode.window.showErrorMessage(`Blipflow subbot: a especificação tem ${r.erros.length} problema(s); nada foi gravado. Veja o painel Saída.`);
      return undefined;
    }
    const alvo = out ?? await this.destino(arquivoAoLado(spec.fsPath, 'fluxo'), 'Gravar fluxo do subbot');
    if (!alvo) return undefined;
    this.gravar(alvo, JSON.stringify(r.fluxo, null, 2));
    const l = [textoDoSubbot(vscode.workspace.asRelativePath(spec), alvo.fsPath, r, api.lerFluxo(r.fluxo).blocos, modelo ? vscode.workspace.asRelativePath(modelo) : null)];
    const v = api.validar(alvo.fsPath, { pasta: path.dirname(spec.fsPath) }); const lint = api.lintFluxo(alvo.fsPath);
    l.push('', `validar: ${v.erros} erro(s), ${v.avisos} aviso(s)`, ...v.achados.filter((a) => /-sem-definicao$/.test(a.regra)).map((a) => `  ! ${a.bloco}: ${a.msg}`), `lint-fluxo: ${lint.erros} erro(s), ${lint.avisos} aviso(s)`);
    let roteiroOk: boolean | null = null;
    const dados = JSON.parse(fs.readFileSync(spec.fsPath, 'utf8').replace(/^\uFEFF/, ''));
    if (typeof dados.roteiro === 'string' && dados.roteiro) {
      const roteiro = path.resolve(path.dirname(spec.fsPath), dados.roteiro);
      if (vscode.workspace.isTrusted) {
        try {
          const rr = await api.rodarRoteiro(roteiro, { fluxo: alvo.fsPath, preferirAbertura: !!r.migracao });
          roteiroOk = rr.ok;
          l.push('', `roteiro ${vscode.workspace.asRelativePath(roteiro)}:`, api.relatorioRoteiro(rr, { resumo: true }));
        } catch (e) { roteiroOk = false; l.push('', `roteiro ${roteiro}: ${(e as Error).message}`); }
      } else l.push('', `roteiro ${vscode.workspace.asRelativePath(roteiro)}: não rodou (pasta não confiável).`);
    }
    l.push('', 'Nada foi enviado ao Blip.');
    this.relatar(l.join('\n'));
    const erros = v.erros + lint.erros;
    if (!out) {
      await this.mostrarFluxo(alvo);
      const msg = `Blipflow subbot: ${path.basename(alvo.fsPath)} gravado; validar e lint com ${erros} erro(s)${roteiroOk === null ? '' : roteiroOk ? '; roteiro ok' : '; roteiro com falha'}.`;
      (erros || roteiroOk === false ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(msg, 'Ver relatório').then((b) => { if (b) this.saida.show(true); });
    }
    return { out: alvo, erros, roteiroOk };
  }

  // migrar: especificação de subbot (com o roteiro dela) ou roteiro de antes da 0.4.1 no formato novo.
  // Mostra o diff de cada arquivo no editor e só grava quando a pessoa aperta "Gravar" (confirmar, nos
  // testes, responde por ela: true grava, false não grava).
  async migrar(arquivo?: vscode.Uri, confirmar?: boolean): Promise<{ plano: PlanoMigracao; gravados: string[] } | undefined> {
    if (!exigirConfianca('O migrar')) return undefined;
    arquivo = arquivo ?? await this.arquivoParaMigrar();
    if (!arquivo) return undefined;
    let dados: any;
    try { dados = JSON.parse(fs.readFileSync(arquivo.fsPath, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
      vscode.window.showErrorMessage(`Blipflow migrar: ${vscode.workspace.asRelativePath(arquivo)} não é um JSON válido.`);
      return undefined;
    }
    // Um roteiro sem "fluxo": o fluxo vem da árvore ou de uma escolha.
    let fluxo: vscode.Uri | undefined;
    if (dados && !Array.isArray(dados.blocos) && !(typeof dados.fluxo === 'string' && dados.fluxo)) {
      fluxo = await this.fluxo('Fluxo em que o roteiro roda');
      if (!fluxo) return undefined;
    }
    let plano: PlanoMigracao;
    try { plano = await api.migrar(arquivo.fsPath, fluxo ? { fluxo: fluxo.fsPath } : {}); } catch (e) {
      this.relatar(`migrar ${vscode.workspace.asRelativePath(arquivo)}\n  ✗ ${(e as Error).message}\nNada foi gravado.`);
      vscode.window.showErrorMessage(`Blipflow migrar: ${(e as Error).message.split('\n')[0]} Nada foi gravado.`);
      return undefined;
    }
    const relativo = (a: string) => vscode.workspace.asRelativePath(a);
    if (!plano.mudou) {
      this.relatar(api.relatorioMigracao(plano, { relativo }));
      if (confirmar === undefined) vscode.window.showInformationMessage(`Blipflow migrar: ${plano.arquivos.map((a) => path.basename(a.arquivo)).join(' e ')} já está no formato novo.`);
      return { plano, gravados: [] };
    }
    this.relatar(api.relatorioMigracao(plano, { relativo, diff: false }));
    if (!plano.ok) {
      this.saida.show(true);
      vscode.window.showWarningMessage('Blipflow migrar: a migração mudaria o resultado do fluxo ou do roteiro; nada foi gravado. Veja o painel Saída.');
      return { plano, gravados: [] };
    }
    const mudaram = plano.arquivos.filter((a) => a.mudou);
    if (this.textoSoLeitura && confirmar === undefined) {
      for (const a of mudaram) {
        const depois = this.textoSoLeitura(path.basename(a.arquivo, '.json'), a.depois, '.json');
        await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(a.arquivo), depois, `${path.basename(a.arquivo)} (atual ↔ formato novo)`, { preview: false });
      }
    }
    const resumo = mudaram.map((a) => path.basename(a.arquivo)).join(' e ');
    const sim = confirmar ?? (await vscode.window.showInformationMessage(
      `Blipflow migrar: ${resumo} no formato novo, com o mesmo fluxo e o mesmo resultado do roteiro. Gravar?`, 'Gravar', 'Ver relatório')) === 'Gravar';
    if (!sim) { this.relatar('migrar: nada foi gravado.'); return { plano, gravados: [] }; }
    const sujo = vscode.workspace.textDocuments.find((d) => d.isDirty && mudaram.some((a) => path.resolve(a.arquivo) === path.resolve(d.uri.fsPath)));
    if (sujo) {
      vscode.window.showWarningMessage(`Blipflow migrar: ${path.basename(sujo.uri.fsPath)} tem alterações não salvas; salve ou descarte e rode de novo. Nada foi gravado.`);
      return { plano, gravados: [] };
    }
    let gravados: string[];
    try { gravados = api.gravarMigracao(plano); } catch (e) {
      vscode.window.showErrorMessage(`Blipflow migrar: ${(e as Error).message}.`);
      return { plano, gravados: [] };
    }
    this.relatar(`migrar: gravado ${gravados.map(relativo).join(', ')}.`);
    if (confirmar === undefined) vscode.window.showInformationMessage(`Blipflow migrar: ${resumo} gravado(s) no formato novo.`);
    return { plano, gravados };
  }

  // O arquivo para o migrar: o do editor ativo, se for especificação ou roteiro, ou um da lista.
  private async arquivoParaMigrar(): Promise<Escolha> {
    const ed = vscode.window.activeTextEditor;
    if (ed && ed.document.uri.scheme === 'file' && /\.(subbot|roteiro)\.json$/.test(ed.document.uri.fsPath)) return ed.document.uri;
    const achados = await vscode.workspace.findFiles('**/*.{subbot,roteiro}.json', '**/{node_modules,.git}/**', 200);
    if (!achados.length) {
      const e = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Especificação ou roteiro': ['json'] }, openLabel: 'Migrar' });
      return e && e[0];
    }
    const item = await vscode.window.showQuickPick(achados.map((u) => ({ label: vscode.workspace.asRelativePath(u), uri: u })), { placeHolder: 'Especificação do subbot ou roteiro a migrar' });
    return item && item.uri;
  }

  // menu: as três representações de um menu (lista do WhatsApp, lista numerada e regex), no painel Saída.
  async gerarMenu(arquivo?: vscode.Uri): Promise<ReturnType<typeof api.menu> | undefined> {
    arquivo = arquivo ?? await this.arquivoDoTipo('.json', 'Definição do menu (menu.json)');
    if (!arquivo) return undefined;
    let m;
    try { m = api.menu(JSON.parse(entradaDe(arquivo).texto.replace(/^\uFEFF/, ''))); } catch (e) {
      vscode.window.showErrorMessage(`Blipflow menu: ${(e as Error).message}`);
      return undefined;
    }
    this.relatar(textoDoMenu(vscode.workspace.asRelativePath(arquivo), m));
    this.saida.show(true);
    if (m.problemas.length) vscode.window.showWarningMessage(`Blipflow menu: ${m.problemas.length} problema(s). Veja o painel Saída.`);
    return m;
  }

  // demanda check: as conferências do demanda.json da pasta.
  async checarDemanda(alvo?: vscode.Uri): Promise<ItemDemanda[] | undefined> {
    if (!exigirConfianca('O demanda check')) return undefined;
    let pasta = alvo?.fsPath;
    if (pasta && fs.existsSync(pasta) && fs.statSync(pasta).isFile()) pasta = path.dirname(pasta);
    if (!pasta) {
      const ed = vscode.window.activeTextEditor;
      if (ed && ed.document.uri.scheme === 'file' && path.basename(ed.document.uri.fsPath) === 'demanda.json') pasta = path.dirname(ed.document.uri.fsPath);
    }
    if (!pasta) {
      const achados = await vscode.workspace.findFiles('**/demanda.json', '**/{node_modules,.git}/**', 200);
      const opcoes = achados.map((u) => ({ label: vscode.workspace.asRelativePath(path.dirname(u.fsPath)), pasta: path.dirname(u.fsPath) }));
      const item = opcoes.length ? await vscode.window.showQuickPick([...opcoes, { label: 'Escolher pasta…', pasta: '' }], { placeHolder: 'Pasta da demanda' }) : { label: '', pasta: '' };
      if (!item) return undefined;
      pasta = item.pasta || (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Conferir esta demanda' }))?.[0]?.fsPath;
      if (!pasta) return undefined;
    }
    const itens = await api.checarDemanda(pasta);
    this.relatar(textoDaDemanda(vscode.workspace.asRelativePath(pasta), itens));
    const c = contarDemanda(itens);
    const msg = `Blipflow demanda check: ${c.ok} ok · ${c.erros} erro(s) · ${c.pendencias} pendência(s).`;
    (c.erros ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(msg, 'Ver relatório').then((b) => { if (b) this.saida.show(true); });
    return itens;
  }
}
