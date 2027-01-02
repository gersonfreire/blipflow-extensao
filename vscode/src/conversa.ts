// Painel de conversa: o simulador do blipflow num painel tipo chat, um bloco por vez, com as mensagens,
// as ações, as variáveis, os avisos e os pontos que o simulador decidiu e que são "a confirmar" no Blip.
import * as vscode from 'vscode';
import * as path from 'path';
import { SessaoConversa, EstadoConversa, OpcoesConversa, podeVirarCenario, htmlDaConversa, htmlDoLado, htmlDoPreparo, botParaPreparar, pastaDeRecursos, lugaresDeRecursos, somarRecursos, ConfigCenario, FonteDeGlobais, FonteDeRecursos, FontesDaConversa, ListaDeFaltas, BotCadastro, podeGravar, ItemHttp, EscolhaHttp, ConferenciaComBot, DestinoDoFluxo, EstadoDoRascunho, avisoDoRascunho, api } from './nucleo';
import { docAberto, entradaDe, irPara, mesmoArquivo, caminhoDoBloco, paginaDoPainel } from './util';

// recarregar: um painel já aberto deste fluxo recomeça com o que há agora no disco (depois de preparar a conversa).
export interface OpcoesPainel { respostas?: string[]; recursos?: FonteDeRecursos; acoesGlobais?: FonteDeGlobais; recarregar?: boolean; http?: unknown[]; variaveis?: Record<string, unknown>; contato?: Record<string, unknown>; config?: Record<string, unknown>; segredos?: Record<string, unknown>; inicio?: string; maxPassos?: number; titulo?: string; ateAPergunta?: boolean; roteiro?: string; vindoDe?: string }
// vindoDe: a frase que diz de que conversa esta é a continuação (Conversar com o destino).

const CORPO = `
<div class="barra">
  <button id="proximo" title="Mostra o próximo bloco">Próximo passo</button>
  <button id="pergunta" title="Anda até a conversa esperar uma resposta ou terminar">Até a próxima pergunta</button>
  <button id="reiniciar" class="sec" title="Recomeça com as mesmas respostas">Reiniciar</button>
  <button id="desfazer" class="sec" title="Tira a última resposta">Desfazer resposta</button>
  <button id="recursos" class="sec" title="Escolhe a pasta de Recursos (formato do recursos pull)">Recursos…</button>
  <button id="relatorio" class="sec" title="Mostra a conversa em texto no painel Saída">Texto</button>
  <button id="cenario" class="sec" title="Grava esta conversa como cenário de um roteiro, para rodar no Test Explorer (com prévia)">Salvar cenário…</button>
  <label><input type="checkbox" id="passoAPasso"> passo a passo</label>
  <label><input type="checkbox" id="acoes" checked> ações</label>
  <span id="info" class="info nota"></span>
</div>
<div id="preparo"></div>
<div class="grade"><div><div id="conversa"></div>
<div class="entrada"><input id="resposta" type="text" placeholder="Sua resposta (Enter envia)"><button id="enviar">Enviar</button></div></div>
<div id="lado" class="lado"></div></div>`;

export class PainelConversa {
  private static atual: PainelConversa | null = null;
  // Quem grava a conversa como cenário (cenario.ts), ligado na ativação.
  static aoSalvarCenario: ((p: PainelConversa) => Promise<unknown>) | null = null;
  // Os bots cadastrados e o "Baixar Recursos" (conexao.ts), para um Recurso que falta; ligados na ativação.
  static bots: () => Record<string, BotCadastro> = () => ({});
  static aoBaixarRecursos: ((bot?: string) => Promise<string | undefined>) | null = null;
  // O "Preparar conversa" (conexao.ts): baixa o que o fluxo usa e devolve true quando a pasta foi gravada.
  static aoPreparar: ((fluxo: vscode.Uri, o: { bot?: string; todos?: boolean }) => Promise<boolean>) | null = null;
  // Baixa o rascunho de um bot e o que ele usa (conexao.ts), para conversar com um destino. Devolve o arquivo do fluxo.
  static aoPrepararBot: ((bot: string, raiz: string) => Promise<string | undefined>) | null = null;
  private destino: DestinoDoFluxo | null = null;
  // O "Conferir com o bot" (conexao.ts) e o que a barra de status sabe do rascunho (rascunho.ts).
  static aoConferir: ((bot: string | undefined, o: { raiz: string; atualizar?: boolean }) => Promise<ConferenciaComBot | undefined>) | null = null;
  static rascunho: () => { nome: string | null; id: string; estado: EstadoDoRascunho | null } | null = () => null;
  private avisoMostrado: string | null = null;
  readonly painel: vscode.WebviewPanel;
  // De onde vêm os Recursos e as ações globais, e o que falta; null quando o fluxo não pôde ser lido.
  lista: (ListaDeFaltas & { fontes: FontesDaConversa }) | null = null;
  // As ações globais foram desligadas no painel, só nesta conversa.
  semGlobais = false;
  // Algo faz a conversa parar: a lista vem antes, e a conversa só começa com um clique.
  private esperando = false;
  sessao: SessaoConversa;
  ultimo: EstadoConversa | null = null;
  private mostrarAcoes = true;
  private baixando = false;
  private novo = true;
  private pronto: Promise<void>;
  private avisarPronto: () => void = () => undefined;

  static fechar(saiu: (arquivo: string) => boolean): void { const p = PainelConversa.atual; if (p && saiu(p.fluxo.fsPath)) p.painel.dispose(); }
  static get aberto(): PainelConversa | null { return PainelConversa.atual; }

  // Abre (ou reaproveita) o painel para um fluxo. Com "respostas", começa com elas (um cenário de roteiro).
  static async abrir(extensao: vscode.Uri, saida: vscode.OutputChannel, fluxo: vscode.Uri, opcoes: OpcoesPainel = {}): Promise<PainelConversa> {
    const p = PainelConversa.atual && PainelConversa.atual.fluxo.toString() === fluxo.toString() && !opcoes.respostas
      ? PainelConversa.atual
      : (PainelConversa.atual?.painel.dispose(), new PainelConversa(extensao, saida, fluxo, opcoes));
    p.painel.reveal(vscode.ViewColumn.Beside);
    await p.pronto;
    if (opcoes.recarregar && !p.novo) { await p.recomecar(); return p; }
    p.novo = false;
    if (p.esperando) await p.mostrar(Promise.resolve(p.sessao.estado()));
    else await p.mostrar(opcoes.ateAPergunta === false ? p.sessao.reiniciar() : p.sessao.ateAPergunta());
    return p;
  }

  private constructor(private readonly extensao: vscode.Uri, private readonly saida: vscode.OutputChannel, readonly fluxo: vscode.Uri, private opcoes: OpcoesPainel) {
    const nome = path.basename(fluxo.fsPath);
    this.painel = vscode.window.createWebviewPanel('blipflow.conversa', `Conversa: ${opcoes.titulo || nome}`, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(extensao, 'media')],
    });
    this.painel.iconPath = vscode.Uri.joinPath(extensao, 'media', 'blipflow.svg');
    const recursos = opcoes.recursos !== undefined ? opcoes.recursos : pastaDeRecursos(fluxo.fsPath) ?? undefined;
    this.opcoes = { ...opcoes, recursos };
    this.sessao = this.novaSessao(opcoes.respostas || []);
    this.esperando = this.segurar(opcoes.respostas || []);
    this.pronto = new Promise((r) => { this.avisarPronto = r; });
    this.painel.webview.onDidReceiveMessage((m) => this.receber(m).catch((e) => vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}`)));
    this.painel.onDidDispose(() => { this.sessao.fechar(); if (PainelConversa.atual === this) PainelConversa.atual = null; });
    this.painel.webview.html = paginaDoPainel(this.painel.webview, extensao, { titulo: 'Conversa', script: 'conversa.js', corpo: CORPO });
    PainelConversa.atual = this;
  }

  // O roteiro de onde a conversa veio, quando ela abriu um cenário.
  get roteiro(): string | undefined { return this.opcoes.roteiro; }

  // O que a simulação recebeu, para repetir a mesma conversa.
  opcoesDaConversa(): OpcoesConversa {
    return { ...this.doFluxo(), respostas: [...this.sessao.respostas] };
  }

  // Recursos, ações globais, respostas de API, variáveis e contato: o que foi escolhido e o que a pasta preparada tem.
  private doFluxo(): Omit<OpcoesConversa, 'respostas'> {
    const { recursos, acoesGlobais, http, variaveis, contato, config, segredos, inicio, maxPassos } = this.opcoes;
    return { ...(this.lista ? api.opcoesDasFontes(this.lista.fontes) : { recursos, acoesGlobais, http, variaveis, contato, config, segredos }), inicio, maxPassos };
  }

  // Um roteiro diz tudo o que usa; fora dele, a pasta preparada e o arquivo ao lado do fluxo entram sozinhos.
  private conferir(): void {
    const { recursos, acoesGlobais, http, variaveis, contato, config, segredos } = this.opcoes;
    try {
      this.lista = api.conferirConversa(entradaDe(this.fluxo), { recursos, acoesGlobais: this.semGlobais ? false : acoesGlobais, raiz: this.raiz, bots: PainelConversa.bots(), automatico: !this.opcoes.roteiro, variaveis, contato, config, segredos, http });
    } catch { this.lista = null; } // a conversa mostra o problema ao começar
  }
  private segurar(respostas: string[]): boolean { return !this.opcoes.roteiro && !respostas.length && !!this.lista?.param; }

  private novaSessao(respostas: string[]): SessaoConversa {
    this.conferir();
    const opcoes = this.doFluxo(); const { recursos } = opcoes;
    const origemRecursos = { procuradas: recursos === undefined ? lugaresDeRecursos(this.fluxo.fsPath) : [], raiz: this.raiz, bots: PainelConversa.bots() };
    return new SessaoConversa(() => entradaDe(this.fluxo), { ...opcoes, origemRecursos }, respostas);
  }

  // A pasta do projeto, para mostrar caminhos curtos: a aberta que tem o fluxo ou, sem ela, a do fluxo.
  private get raiz(): string { return vscode.workspace.getWorkspaceFolder(this.fluxo)?.uri.fsPath ?? path.dirname(this.fluxo.fsPath); }

  private textoDosRecursos(): string {
    const { recursos: r } = this.lista?.fontes ?? this.opcoes;
    if (r === undefined) return 'sem Recursos';
    return `Recursos: ${(Array.isArray(r) ? r : [r]).map((x) => (typeof x === 'string' ? vscode.workspace.asRelativePath(x) : `${Object.keys(x).length} do roteiro`)).join(' + ')}`;
  }

  async mostrar(p: Promise<EstadoConversa>, rolar = true): Promise<EstadoConversa> {
    const s = await p;
    this.ultimo = s;
    if (s.passos.length || s.terminou) this.esperando = false;
    // Uma mudança no fluxo ou na pasta entra na lista a cada resposta.
    if (!this.esperando) this.conferir();
    const bot = this.lista?.bots.find((b) => b.papel === 'bot');
    this.destino = null;
    if (s.redirecionamento) { try { this.destino = api.destinoDoRedirecionamento(entradaDe(this.fluxo), s.redirecionamento, { raiz: this.raiz, bots: PainelConversa.bots() }); } catch { /* sem o destino, a conversa só termina */ } }
    const rascunho = this.avisoMostrado = this.avisoDoRascunho();
    await this.painel.webview.postMessage({
      tipo: 'estado', conversa: htmlDaConversa(s, { mostrarAcoes: this.mostrarAcoes, raiz: this.raiz, destino: this.destino, respostaAtual: (r) => { const lista = this.httpDaConversa(); const e = api.escolherRespostaHttp(lista, r, { falhar: false }); return e.novo ? null : e.item; }, podePreparar: !this.opcoes.roteiro && !this.lista?.preparada && !!bot && (bot.ambiente === 'dev' || bot.ambiente === 'hmg') }), lado: htmlDoLado(s),
      preparo: this.lista ? htmlDoPreparo(this.lista, { raiz: this.raiz, esperando: this.esperando, roteiro: !!this.opcoes.roteiro, semGlobais: this.semGlobais, rascunho }) : '',
      aguardando: s.aguardando, terminou: s.terminou, podeSalvar: podeVirarCenario(s), respostas: s.respostas.length, rolar,
      info: `${this.opcoes.vindoDe ? `${this.opcoes.vindoDe} · ` : ''}${path.basename(this.fluxo.fsPath)} · ${this.textoDosRecursos()} · ${s.passos.length} bloco(s)`,
    });
    return s;
  }

  // As ações do painel (também usadas pelos testes de integração).
  async receber(m: { tipo: string; texto?: string; passoAPasso?: boolean; id?: string; mostrar?: boolean; indice?: number; bot?: string; todos?: boolean; arquivo?: string; onde?: string; status?: number; corpo?: string; falhar?: boolean }): Promise<EstadoConversa | void> {
    switch (m.tipo) {
      case 'pronto': this.avisarPronto(); return;
      case 'passo': return this.mostrar(this.sessao.proximoPasso());
      case 'assimMesmo':
      case 'pergunta': return this.mostrar(this.sessao.ateAPergunta());
      case 'reiniciar': return this.mostrar(this.sessao.reiniciar(this.ultimo ? this.ultimo.passos.length : 0));
      case 'desfazer': return this.mostrar(this.sessao.desfazer());
      case 'enviar': return this.mostrar(this.sessao.responder(String(m.texto ?? ''), { passoAPasso: !!m.passoAPasso }));
      case 'acoes': this.mostrarAcoes = !!m.mostrar; if (this.ultimo) return this.mostrar(Promise.resolve(this.ultimo), false); return;
      // Liga ou desliga as ações globais nesta conversa, que recomeça com as mesmas respostas.
      case 'globais': this.semGlobais = !m.mostrar; return this.recomecar();
      case 'preparar': {
        if (this.baixando || !PainelConversa.aoPreparar) return;
        this.baixando = true;
        try {
          const nome = botParaPreparar(this.lista); const bot = nome ? PainelConversa.bots()[nome] : undefined;
          const ok = await PainelConversa.aoPreparar(this.fluxo, { bot: bot && podeGravar(bot) ? nome : undefined, todos: !!m.todos });
          return ok && PainelConversa.atual === this ? this.recomecar() : undefined;
        } finally { this.baixando = false; }
      }
      case 'preencher': return this.preencher(m.indice ?? -1);
      case 'abrir': {
        const pasta = this.lista?.preparada?.pasta;
        if (pasta && (m.arquivo === api.ARQUIVO_RESPOSTAS_HTTP || m.arquivo === api.ARQUIVO_VALORES)) await this.abrirArquivo(path.join(pasta, m.arquivo), []);
        return;
      }
      // Responder uma requisição ali mesmo, fazê-la falhar ou voltar à resposta que ela tinha.
      case 'responderHttp': {
        let corpo: unknown;
        try { corpo = api.lerCorpoHttp(m.corpo ?? ''); } catch { vscode.window.showErrorMessage('Blipflow: o corpo começa como um JSON, mas não é um JSON válido. Corrija e tente de novo.'); return; }
        const status = Number(m.status);
        if (!Number.isInteger(status) || status < 100 || status > 599) { vscode.window.showErrorMessage('Blipflow: o status vai de 100 a 599.'); return; }
        return this.escolherHttp(m.onde ?? '', { status, corpo });
      }
      case 'falharHttp': return this.escolherHttp(m.onde ?? '', { falhar: !!m.falhar });
      case 'prepararDestinos': {
        const nomes = [...new Set((this.lista?.destinos ?? []).filter((d) => d.estado === 'sem-preparo').map((d) => d.bot!.nome))];
        if (this.baixando || !PainelConversa.aoPrepararBot || !nomes.length) return;
        this.baixando = true;
        try { for (const n of nomes) await PainelConversa.aoPrepararBot(n, this.raizDoPreparo); } finally { this.baixando = false; }
        if (PainelConversa.atual !== this) return;
        this.conferir();
        return this.ultimo ? this.mostrar(Promise.resolve(this.ultimo), false) : undefined;
      }
      // A conversa foi para outro bot: abre a conversa com ele, preparando antes se for preciso.
      case 'destino': return this.conversarComDestino();
      // Relê do bot o que a pasta preparada tem; com atualizar, troca só o que mudou e a conversa recomeça.
      case 'conferirBot':
      case 'atualizarPreparo': {
        const pasta = this.lista?.preparada?.pasta;
        if (this.baixando || !PainelConversa.aoConferir || !pasta) return;
        const atualizar = m.tipo === 'atualizarPreparo';
        if (atualizar && [api.ARQUIVO_RESPOSTAS_HTTP, api.ARQUIVO_VALORES].some((a) => this.avisarNaoSalvo(path.join(pasta, a)))) return;
        this.baixando = true;
        try {
          const r = await PainelConversa.aoConferir(botParaPreparar(this.lista), { raiz: path.dirname(path.dirname(pasta)), atualizar });
          if (!r || PainelConversa.atual !== this) return;
          if (r.fluxoNovo) {
            const novo = vscode.Uri.file(r.fluxoNovo);
            vscode.window.showInformationMessage(`Blipflow: o fluxo mudou no bot e o novo está em ${vscode.workspace.asRelativePath(novo)}. Esta conversa segue com ${path.basename(this.fluxo.fsPath)}.`, 'Conversar com o novo')
              .then((b) => (b ? PainelConversa.abrir(this.extensao, this.saida, novo) : undefined)).then(undefined, (e) => vscode.window.showErrorMessage(`Blipflow: ${(e as Error).message}`));
          }
          if (r.atualizado) return this.recomecar();
          if (!r.mudancas.length) vscode.window.showInformationMessage('Blipflow: nada mudou no bot desde o preparo.');
          this.conferir();
          return this.ultimo ? this.mostrar(Promise.resolve(this.ultimo), false) : undefined;
        } finally { this.baixando = false; }
      }
      case 'bloco': {
        if (!m.id) return;
        await irPara(this.fluxo, caminhoDoBloco(entradaDe(this.fluxo).texto, m.id), vscode.ViewColumn.One);
        return;
      }
      // Com a conversa no meio (passo a passo), anda antes até a pergunta: é até lá que o cenário vai.
      case 'cenario': {
        const s = await this.mostrar(this.sessao.ateAPergunta());
        if (podeVirarCenario(s)) await PainelConversa.aoSalvarCenario?.(this);
        else vscode.window.showWarningMessage('Blipflow: a conversa parou com um problema; um cenário assim nunca passaria. Corrija o fluxo e tente de novo.');
        return s;
      }
      case 'relatorio': {
        if (!this.ultimo) return;
        const s = this.ultimo;
        if (s.fim) this.saida.appendLine(api.relatorioConversa({ passos: s.passos, fim: s.fim, variaveis: s.variaveis, avisos: s.avisos, respostasUsadas: s.respostasUsadas, respostasSobrando: s.respostasMostradas.slice(s.respostasUsadas), ok: true, recursosAusentes: s.recursosAusentes ?? undefined }, { raiz: this.raiz, resolver: false, cabecalho: `conversa ${this.fluxo.fsPath} ${s.respostasMostradas.map((r) => JSON.stringify(r)).join(' ')}` }));
        else this.saida.appendLine(`A conversa ainda não terminou (${s.passos.length} bloco(s)); use "Até a próxima pergunta" antes.`);
        this.saida.show(true);
        return;
      }
      // Os botões de um Recurso que falta: usar uma pasta por perto ou baixar do bot (ou do roteador) e seguir.
      case 'usarPasta': {
        const pasta = this.ultimo?.recursosAusentes?.outras[m.indice ?? -1]?.pasta;
        return pasta ? this.trocarRecursos(somarRecursos(this.opcoes.recursos, pasta, this.ultimo!.recursosAusentes)) : undefined;
      }
      case 'baixarRecursos': {
        if (this.baixando || !PainelConversa.aoBaixarRecursos) return;
        this.baixando = true;
        try {
          const ausentes = this.ultimo?.recursosAusentes ?? null;
          const pasta = await PainelConversa.aoBaixarRecursos(m.bot || undefined);
          // O que acabou de vir do bot do fluxo vale mais que a pasta de antes; o do roteador só completa.
          const doFluxo = !!m.bot && !!ausentes?.bots.some((b) => b.nome === m.bot && b.papel === 'bot');
          return pasta && PainelConversa.atual === this ? this.trocarRecursos(somarRecursos(this.opcoes.recursos, pasta, ausentes, { naFrente: doFluxo })) : undefined;
        } finally { this.baixando = false; }
      }
      case 'recursos': {
        const escolha = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, defaultUri: vscode.Uri.file(path.dirname(this.fluxo.fsPath)), openLabel: 'Usar estes Recursos' });
        if (!escolha || !escolha.length) return;
        return this.trocarRecursos(escolha[0].fsPath);
      }
    }
  }

  // As respostas de API desta conversa: as do roteiro ou do painel e, depois, as do arquivo da pasta preparada.
  private httpDaConversa(): ItemHttp[] { return this.lista?.fontes.http ?? (this.opcoes.http as ItemHttp[] | undefined) ?? []; }

  private avisarNaoSalvo(arquivo: string): boolean {
    if (!docAberto(vscode.Uri.file(arquivo))?.isDirty) return false;
    vscode.window.showWarningMessage(`Blipflow: ${path.basename(arquivo)} tem alterações não salvas; salve ou descarte e tente de novo. Nada foi gravado.`);
    return true;
  }

  // Põe a resposta (ou a falha) de uma requisição na conversa, que recomeça com as mesmas respostas. Com a pasta
  // preparada, fica no respostas-http.json dela; num cenário de roteiro ou sem a pasta, vale só nesta conversa.
  private async escolherHttp(onde: string, escolha: EscolhaHttp): Promise<EstadoConversa | void> {
    const [i, j] = onde.split('.').map(Number); const e = this.ultimo?.passos[i]?.eventos[j];
    if (!e || e.tipo !== 'acao' || !e.requisicao) return;
    const pasta = this.opcoes.roteiro ? null : this.lista?.preparada?.pasta;
    if (pasta) {
      if (this.avisarNaoSalvo(path.join(pasta, api.ARQUIVO_RESPOSTAS_HTTP))) return;
      api.guardarRespostaHttp(pasta, e.requisicao, escolha);
    } else this.opcoes.http = api.escolherRespostaHttp(this.httpDaConversa(), e.requisicao, escolha).lista;
    api.avisosDaRespostaHttp(escolha).forEach((a) => vscode.window.showWarningMessage(`Blipflow: ${a}.`));
    return this.recomecar();
  }

  private async abrirArquivo(arquivo: string, caminho: (string | number)[]): Promise<void> {
    const uri = vscode.Uri.file(arquivo);
    try { await irPara(uri, caminho, vscode.ViewColumn.One); } catch { await vscode.window.showTextDocument(uri, { preview: false, viewColumn: vscode.ViewColumn.One }); } // um JSON inválido abre do começo
  }

  // Abre o arquivo no item que falta. Se ele ainda não está lá (o fluxo mudou depois do preparo), põe antes.
  private async preencher(indice: number): Promise<void> {
    const item = this.lista?.itens[indice]; const pasta = this.lista?.preparada?.pasta;
    if (!item?.preencher || !pasta) return;
    const arquivo = path.join(pasta, item.preencher.arquivo); let { caminho } = item.preencher;
    if (!caminho) {
      if ([api.ARQUIVO_RESPOSTAS_HTTP, api.ARQUIVO_VALORES].some((a) => this.avisarNaoSalvo(path.join(pasta, a)))) return;
      const r = api.completarInformados(entradaDe(this.fluxo), { pasta, acoesGlobais: this.lista!.fontes.acoesGlobais });
      r.problemas.forEach((p) => vscode.window.showWarningMessage(`Blipflow: ${p}.`));
      this.conferir();
      caminho = this.lista?.itens.find((x) => x.tipo === item.tipo && x.nome === item.nome && x.texto.split(':')[0] === item.texto.split(':')[0])?.preencher?.caminho ?? null;
      if (this.ultimo) await this.mostrar(Promise.resolve(this.ultimo), false);
    }
    await this.abrirArquivo(arquivo, caminho ?? []);
  }

  // Onde fica conversa-preparada/: a do preparo deste fluxo ou, sem ele, a pasta do projeto.
  private get raizDoPreparo(): string { const p = this.lista?.preparada?.pasta; return p ? path.dirname(path.dirname(p)) : this.raiz; }

  // Uma conversa nova com o bot para onde esta foi: a mensagem de contexto a abre e, com o contexto do roteador ligado, vão as
  // variáveis e o contato. O blipflow refaz a simulação para isso; nada disso é mostrado aqui.
  private async conversarComDestino(): Promise<EstadoConversa | void> {
    if (!this.destino?.bot || this.baixando) return;
    const { nome } = this.destino.bot;
    if (this.destino.estado === 'sem-preparo') {
      if (!PainelConversa.aoPrepararBot) return;
      this.baixando = true;
      try { if (!(await PainelConversa.aoPrepararBot(nome, this.raizDoPreparo)) || PainelConversa.atual !== this) return; } finally { this.baixando = false; }
    } else if (this.destino.estado !== 'preparado') return;
    const c = await api.conversaDoDestino(entradaDe(this.fluxo), this.sessao.opcoesDeAgora(), { raiz: this.raiz, bots: PainelConversa.bots() });
    if (!c?.destino.arquivo) { vscode.window.showWarningMessage(`Blipflow: não achei o fluxo de ${nome} para conversar. Prepare a conversa com ele e tente de novo.`); return; }
    const de = this.lista?.preparada?.bot.nome ?? this.lista?.bots.find((b) => b.papel === 'bot')?.nome ?? path.basename(this.fluxo.fsPath);
    const p = await PainelConversa.abrir(this.extensao, this.saida, vscode.Uri.file(c.destino.arquivo), { ...c.opcoes, titulo: nome, vindoDe: `Veio de ${de}, ${c.leva ? 'com as variáveis e o contato' : 'sem as variáveis (o contexto do roteador está desligado)'}` });
    if (c.leva && c.suposto) vscode.window.showInformationMessage('Blipflow: supus que o contexto do roteador está ligado nos dois bots, e por isso as variáveis e o contato foram junto. Se não estiver, ponha "contextoDoRoteador": false no cadastro do bot, no bots.json.');
    return p.ultimo ?? undefined;
  }

  private avisoDoRascunho(): string | null {
    const p = this.lista?.preparada;
    return p && !this.opcoes.roteiro ? avisoDoRascunho(PainelConversa.rascunho(), { id: p.bot.id, data: p.data, conferido: this.lista?.conferido?.data }) : null;
  }

  // A barra de status leu o rascunho de novo. A conversa só é redesenhada quando o aviso muda.
  static aoVerRascunho(): void {
    const p = PainelConversa.atual;
    if (p?.ultimo && !p.baixando && p.avisoDoRascunho() !== p.avisoMostrado) p.mostrar(Promise.resolve(p.ultimo), false).then(undefined, () => undefined);
  }

  // Um dos dois arquivos foi salvo no editor: a conversa aberta com essa pasta recomeça com o que ele tem agora.
  static async aoSalvarInformado(arquivo: string): Promise<void> {
    const p = PainelConversa.atual; const pasta = p?.lista?.preparada?.pasta;
    if (p && pasta && !p.opcoes.roteiro && mesmoArquivo(path.dirname(arquivo), pasta)) await p.recomecar();
  }

  async trocarRecursos(recursos: FonteDeRecursos): Promise<EstadoConversa> {
    this.opcoes.recursos = recursos;
    return this.recomecar();
  }

  // Outra sessão com as mesmas respostas, relendo de onde vêm os Recursos e as ações globais.
  async recomecar(): Promise<EstadoConversa> {
    const respostas = this.sessao.respostas;
    await this.sessao.fechar();
    this.sessao = this.novaSessao(respostas);
    // Uma conversa que já tinha começado segue; a que esperava só começa se nada mais a faz parar.
    this.esperando = this.esperando && this.segurar(respostas);
    return this.mostrar(this.esperando ? Promise.resolve(this.sessao.estado()) : this.sessao.ateAPergunta());
  }
}

// Opções do painel a partir de um cenário de roteiro.
export const opcoesDoCenario = (c: ConfigCenario, roteiro?: string): OpcoesPainel => ({ respostas: c.respostas, recursos: c.recursos, acoesGlobais: c.acoesGlobais, http: c.http, variaveis: c.variaveis, contato: c.contato, config: c.config, segredos: c.segredos, inicio: c.inicio, maxPassos: c.maxPassos, titulo: c.nome, roteiro });
