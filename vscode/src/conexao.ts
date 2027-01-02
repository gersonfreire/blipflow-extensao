// Fase 3: conexão com o Blip. Visão "Bots" (o bots.json da pasta, com o ambiente de cada bot e se a
// chave está no cofre), chaves no cofre de senhas do sistema (SecretStorage), doctor, pull, backup,
// Recursos e push. Toda gravação passa por simulação, relatório no painel Saída e confirmação na tela
// (em hmg, ou sem DEV nem HMG no nome e no id, digitando o nome do bot); PRD nunca grava. A lógica é a
// do blipflow (nucleo/conexao.ts).
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  api, BotCadastro, Credencial, CofreDaJanela, chaveDoCofre, lerBots, conferirUrl, montarCredencial, lerCredencial, guardarCredencial,
  semSegredos, podeGravar, basesDoPull, arquivoDoPull, pastaDoBackup, pastaDosRecursos, ambienteDeProxy, doctorDosBots,
  pullDoBot, resumoDosRecursosDoFluxo, backupDoBot, compararDoisBots, procurarNosBots, textoDaVerificacao, recursosPullDoBot, prepararDoBot, conferirPreparoDoBot, roteadorDoPreparo, ConferenciaComBot, ConversaPreparada, RoteadorDoBot, simularPush, gravarPush, resumoDoPush,
  conferirPushDoBot, avisoDoPush, gravarRascunhoRelido, ConferenciaPush,
  EstadoDesfazer, ResultadoDesfazer, simularDesfazer, gravarDesfazer, avisoDoDesfazer, resumoDoDesfazer,
  pedidoDoNome, simularRecursos, gravarRecursos, resumoDosRecursos, Ambiente, BotDoEnv, botsDoEnv, botsJsonDoEnv,
  mudancasDoCadastro, textoDaMudanca, comoOutroBot, variaveisRepetidas,
  criarBotNoSimulador, conferirNomeDeBotNovo,
  servicosDoBot, aosPoucos, roteadoresDoCadastro, roteadoresReconhecidos, ServicoDoRoteador, RoteadorAberto,
  ehAcoesGlobais, simularPushGlobais, gravarPushGlobais, resumoDoPushGlobais, partesComPush, ParteDoPush,
  ListaDeFaltas, botParaPreparar, botDoArquivo,
} from './nucleo';
import { ehFluxo, docAberto, entradaDe, avisarModoRestrito, avisarSemPasta } from './util';

declare const BLIPFLOW_COMMIT: string | undefined;
const COMMIT = typeof BLIPFLOW_COMMIT === 'string' ? BLIPFLOW_COMMIT : 'desconhecido';
const COM_CHAVE = 'blipflow.botsComChave';
const ULTIMA_URL = 'blipflow.ultimaUrl';

export interface ItemBot { tipo: 'bot'; nome: string; bot: BotCadastro }
type Alvo = ItemBot | string | undefined;
// O que dá para fazer com um bot que um roteador atende. nome: o do bots.json.
export interface AcessoAoBot { estado: 'pronto' | 'sem-cadastro' | 'sem-chave' | 'prd'; nome?: string }

// Perguntas e confirmações. Nos testes de integração (e só neles) a extensão aceita outra implementação.
export interface Interacao {
  escolher<T extends vscode.QuickPickItem>(itens: T[], opcoes: vscode.QuickPickOptions): Thenable<T | undefined>;
  escrever(opcoes: vscode.InputBoxOptions): Thenable<string | undefined>;
  confirmar(mensagem: string, detalhe: string, ...botoes: string[]): Thenable<string | undefined>;
}
const interacaoPadrao: Interacao = {
  escolher: (itens, opcoes) => vscode.window.showQuickPick(itens, opcoes),
  escrever: (opcoes) => vscode.window.showInputBox(opcoes),
  confirmar: (mensagem, detalhe, ...botoes) => vscode.window.showWarningMessage(mensagem, { modal: true, detail: detalhe }, ...botoes),
};

const AMBIENTE_TEXTO = { dev: 'DEV', hmg: 'HMG', prd: 'PRD' };

// As ações globais têm a vigia delas, à parte da do fluxo do mesmo bot.
const chaveDaVigia = (id: string, parte: ParteDoPush) => (parte === 'fluxo' ? id : `${id}:${parte}`);

export class Conexao implements vscode.TreeDataProvider<ItemBot> {
  private readonly emissor = new vscode.EventEmitter<ItemBot | undefined>();
  readonly onDidChangeTreeData = this.emissor.event;
  private interacao: Interacao = interacaoPadrao;
  private readonly cofre: CofreDaJanela;
  private readonly segredos = new Map<string, Credencial>();
  private get conhecidas(): Credencial[] { return [...this.segredos.values()]; }
  view: vscode.TreeView<ItemBot> | null = null;
  // Da visão Abertos (abertos.ts): o roteador aberto que atende um bot, e se um bot já foi aberto como roteador.
  roteadorAberto: (id: string) => string | null = () => null;
  foiAbertoComoRoteador: (id: string) => boolean = () => false;
  // Os últimos relatórios mostrados no painel Saída (já sem segredos), para os testes conferirem.
  readonly relatorios: string[] = [];
  // Vigia depois do push, por id do bot: relê o rascunho até ele deixar de ser o enviado ou o prazo acabar.
  private readonly vigias = new Map<string, { nome: string; ate: Date; parar: () => void; fim: Promise<ConferenciaPush | undefined> }>();
  private barra: vscode.StatusBarItem | null = null;
  // Para o indicador do rascunho: cada leitura da vigia e do "Conferir o último push" (com leitura) e, sem
  // ela, um pull, um push ou o começo e o fim de uma vigia.
  private readonly emissorDoRascunho = new vscode.EventEmitter<{ leitura?: { bot: BotCadastro; pasta: string; c: ConferenciaPush } }>();
  readonly aoMexerNoRascunho = this.emissorDoRascunho.event;
  // Intervalo entre as leituras da vigia; os testes de integração encurtam.
  intervaloDaVigiaMs = 30000;

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly saida: vscode.OutputChannel,
    private readonly mostrarFluxo: (uri: vscode.Uri) => Promise<void>,
    private readonly fluxoDaArvore: () => vscode.Uri | null,
  ) { this.cofre = new CofreDaJanela(ctx.secrets); }

  dispose(): void {
    [...this.vigias.values()].forEach((v) => v.parar());
    this.barra?.dispose();
    this.emissorDoRascunho.dispose();
  }

  // Para o indicador do rascunho: a mesma lista de escolha, e o texto de um erro sem segredos.
  escolher: Interacao['escolher'] = (itens, opcoes) => this.interacao.escolher(itens, opcoes);
  semSegredos(texto: string): string { return semSegredos(texto, this.conhecidas); }

  usarInteracao(i: Interacao): void {
    if (this.ctx.extensionMode !== vscode.ExtensionMode.Test) throw new Error('só nos testes');
    this.interacao = i;
  }

  // A pasta aberta que vale para os bots: a primeira do workspace que tem um bots.json; sem nenhum, a primeira.
  pastaAberta(): string | null {
    const pastas = (vscode.workspace.workspaceFolders || []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
    return pastas.find((p) => fs.existsSync(path.join(p, 'bots.json'))) || pastas[0] || null;
  }

  // Onde fica o bots.json: na pasta aberta ou, sem nenhuma, na pasta de dados da extensão. Nela só entram
  // o id e o ambiente dos bots; o que grava no Blip (push) e o que guarda backups continua pedindo uma pasta.
  raiz(): string { return this.pastaAberta() ?? this.pastaSemWorkspace(); }
  private pastaSemWorkspace(): string { return path.join(this.ctx.globalStorageUri.fsPath, 'sem-pasta'); }

  lerBots(): { bots: Record<string, BotCadastro>; problemas: string[]; existe: boolean } {
    const raiz = this.raiz();
    const arq = path.join(raiz, 'bots.json');
    if (!fs.existsSync(arq)) return { bots: {}, problemas: [], existe: false };
    const texto = docAberto(vscode.Uri.file(arq))?.getText() ?? fs.readFileSync(arq, 'utf8');
    return { ...lerBots(texto), existe: true };
  }

  atualizar(): void { this.emissor.fire(undefined); }

  // Ids cuja chave no cofre é do blipflow-simulador: aparecem como SIMULADO na lista, na barra e nas confirmações.
  private simulados = new Set<string>();
  ehSimulado(id: string): boolean { return this.simulados.has(id); }
  private amb(bot: BotCadastro): string { return AMBIENTE_TEXTO[bot.ambiente] + (this.simulados.has(bot.id) ? ' · SIMULADO' : ''); }
  private marcar(id: string, c: Credencial | null): void { if (c && api.chaveSimulada(c.auth)) this.simulados.add(id); else this.simulados.delete(id); }

  // ---- cofre ----
  async credencial(bot: BotCadastro): Promise<Credencial | null> {
    const c = lerCredencial(await this.cofre.get(chaveDoCofre(bot.id)));
    if (c) this.segredos.set(c.auth, c);
    this.marcar(bot.id, c);
    return c;
  }
  private async guardar(bot: BotCadastro, c: Credencial): Promise<void> {
    await this.cofre.store(chaveDoCofre(bot.id), guardarCredencial(c));
    const ids = new Set(this.ctx.globalState.get<string[]>(COM_CHAVE, []));
    ids.add(bot.id);
    await this.ctx.globalState.update(COM_CHAVE, [...ids]);
    await this.ctx.globalState.update(ULTIMA_URL, c.url);
    this.segredos.set(c.auth, c);
    this.marcar(bot.id, c);
  }
  private async esquecer(id: string): Promise<void> {
    await this.cofre.delete(chaveDoCofre(id));
    await this.ctx.globalState.update(COM_CHAVE, this.ctx.globalState.get<string[]>(COM_CHAVE, []).filter((x) => x !== id));
  }

  // ---- árvore ----
  async getChildren(item?: ItemBot): Promise<ItemBot[]> {
    if (item) return [];
    const { bots, problemas, existe } = this.lerBots();
    if (this.view) {
      this.view.message = !existe ? undefined
        : problemas.length ? `bots.json: ${problemas.join('; ')}` : undefined;
    }
    vscode.commands.executeCommand('setContext', 'blipflow.temBots', Object.keys(bots).length > 0);
    vscode.commands.executeCommand('setContext', 'blipflow.semBotsJson', !existe);
    return Object.entries(bots).map(([nome, bot]) => ({ tipo: 'bot', nome, bot }));
  }

  async getTreeItem(item: ItemBot): Promise<vscode.TreeItem> {
    const c = await this.credencial(item.bot);
    const t = new vscode.TreeItem(item.nome, vscode.TreeItemCollapsibleState.None);
    const amb = item.bot.ambiente;
    const roteador = roteadoresDoCadastro(this.lerBots().bots).has(item.nome) || this.foiAbertoComoRoteador(item.bot.id);
    t.description = `${this.amb(item.bot)}${roteador ? ' · roteador' : ''} · ${item.bot.id}${c ? '' : ' · sem chave'}`;
    const cor = amb === 'prd' ? new vscode.ThemeColor('charts.red') : amb === 'hmg' ? new vscode.ThemeColor('charts.yellow') : new vscode.ThemeColor('charts.green');
    t.iconPath = new vscode.ThemeIcon(amb === 'prd' ? 'lock' : c ? 'key' : 'circle-slash', cor);
    // Um roteador não tem fluxo do Builder: os comandos de fluxo dão lugar ao "Abrir pelo roteador".
    t.contextValue = `bot.${amb}.${c ? 'com' : 'sem'}${roteador ? '.roteador' : ''}`;
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${item.nome}** (\`${item.bot.id}\`)\n\nAmbiente: **${this.amb(item.bot)}**${amb === 'prd' ? ' (somente leitura: nada é gravado)' : ''}\n\n`);
    md.appendMarkdown(c ? `Chave no cofre do sistema, para ${new URL(c.url).host}` : 'Sem chave no cofre: use "Adicionar chave do bot".');
    t.tooltip = md;
    return t;
  }

  // ---- utilidades ----
  private relatar(texto: string): void {
    const limpo = semSegredos(texto, this.conhecidas);
    this.relatorios.push(limpo);
    if (this.relatorios.length > 30) this.relatorios.shift();
    this.saida.appendLine(`\n[${new Date().toLocaleTimeString()}] ${limpo}`);
  }
  private falha(oQue: string, e: unknown): void {
    const msg = semSegredos((e as Error)?.message ?? String(e), this.conhecidas);
    this.relatar(`${oQue}\n  ✗ ${msg}`);
    vscode.window.showErrorMessage(`Blipflow ${oQue}: ${msg.split('\n')[0]}`, 'Ver relatório').then((b) => { if (b) this.saida.show(true); });
  }
  private confiavel(): boolean {
    if (vscode.workspace.isTrusted) return true;
    avisarModoRestrito('a conexão com o Blip usa as chaves do cofre');
    return false;
  }
  // Fora da pasta aberta, o Explorer do VS Code não mostra o arquivo: abre o do sistema.
  private mostrarPasta(arquivo: string): void {
    const uri = vscode.Uri.file(arquivo);
    vscode.commands.executeCommand(vscode.workspace.getWorkspaceFolder(uri) ? 'revealInExplorer' : 'revealFileInOS', uri);
  }
  // A pasta onde um comando de leitura guarda vários arquivos (backup, Recursos): a aberta ou uma escolhida.
  private async pastaParaGuardar(titulo: string): Promise<string | null> {
    return this.pastaAberta() ?? (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, title: titulo, openLabel: 'Guardar nesta pasta' }))?.[0]?.fsPath ?? null;
  }
  private comProgresso<T>(titulo: string, f: () => Promise<T>): Thenable<T> {
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Blipflow: ${titulo}` }, f);
  }

  // O bot do comando: o item da árvore, o nome por parâmetro ou uma escolha. soGravaveis: só dev e hmg.
  private async bot(alvo: Alvo, titulo: string, { soGravaveis = false, soComChave = false } = {}): Promise<ItemBot | undefined> {
    if (alvo && typeof alvo === 'object') return alvo;
    const { bots, existe } = this.lerBots();
    if (!existe && !this.pastaAberta()) {
      vscode.window.showWarningMessage('Blipflow: nenhum bot cadastrado para usar sem pasta aberta.', 'Importar de um .env', 'Criar bots.json')
        .then((b) => { if (b) vscode.commands.executeCommand(b === 'Criar bots.json' ? 'blipflow.criarBotsJson' : 'blipflow.importarChavesDoEnv'); });
      return undefined;
    }
    if (!existe) {
      vscode.window.showWarningMessage('Blipflow: esta pasta não tem bots.json (com o id e o ambiente de cada bot).', 'Criar bots.json').then((b) => { if (b) vscode.commands.executeCommand('blipflow.criarBotsJson'); });
      return undefined;
    }
    if (typeof alvo === 'string') {
      if (!bots[alvo]) { vscode.window.showErrorMessage(`Blipflow: o bot "${alvo}" não está no bots.json.`); return undefined; }
      return { tipo: 'bot', nome: alvo, bot: bots[alvo] };
    }
    const itens = [];
    for (const [nome, bot] of Object.entries(bots)) {
      if (soGravaveis && !podeGravar(bot)) continue;
      const c = await this.credencial(bot);
      if (soComChave && !c) continue;
      itens.push({ label: nome, description: `${this.amb(bot)} · ${bot.id}${c ? '' : ' · sem chave'}`, item: { tipo: 'bot' as const, nome, bot } });
    }
    if (!itens.length) {
      vscode.window.showWarningMessage(soGravaveis ? 'Blipflow: nenhum bot DEV ou HMG com chave no cofre.' : soComChave ? 'Blipflow: nenhum bot com chave no cofre. Use "Adicionar chave do bot".' : 'Blipflow: o bots.json não tem bots válidos.');
      return undefined;
    }
    const e = await this.interacao.escolher(itens, { placeHolder: titulo });
    return e?.item;
  }

  // A credencial de um bot, ou um aviso com o caminho para cadastrá-la.
  private async exigirCredencial(b: ItemBot): Promise<Credencial | null> {
    const c = await this.credencial(b.bot);
    if (c) return c;
    vscode.window.showWarningMessage(`Blipflow: o bot ${b.nome} não tem chave no cofre.`, 'Adicionar chave').then((x) => { if (x) vscode.commands.executeCommand('blipflow.adicionarChave', b); });
    return null;
  }

  // Em HMG, e em bot que pode ser de produção (sem DEV nem HMG no nome e no id), a pessoa digita o nome do bot.
  private async confirmarNome(b: ItemBot): Promise<boolean> {
    const p = pedidoDoNome(b.nome, b.bot);
    if (!p) return true;
    const v = await this.interacao.escrever({
      title: p.titulo, prompt: p.texto, ignoreFocusOut: true,
      validateInput: (x) => (x === b.nome ? null : `digite exatamente ${b.nome}`),
    });
    return v === b.nome;
  }

  // ---- comandos ----
  async criarBotsJson(): Promise<vscode.Uri | undefined> {
    const arq = path.join(this.raiz(), 'bots.json');
    if (!fs.existsSync(arq)) {
      fs.mkdirSync(path.dirname(arq), { recursive: true });
      fs.writeFileSync(arq, JSON.stringify({ bots: { 'meu-bot-dev': { id: 'identificadordobotdev', ambiente: 'dev', authEnv: 'BLIP_AUTH_MEU_BOT_DEV' } } }, null, 2) + '\n', 'utf8');
    }
    const uri = vscode.Uri.file(arq);
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: false });
    this.atualizar();
    return uri;
  }

  // Só o blipflow-simulador cria bots por aqui: a chave de um bot simulado autoriza o pedido, e a do novo vai
  // para o cofre. O bots.json recebe o cadastro (quando a pasta é a do simulador, ele já o gravou).
  async criarBotSimulado(): Promise<string | undefined> {
    if (!this.confiavel()) return undefined;
    const arq = path.join(this.raiz(), 'bots.json');
    if (docAberto(vscode.Uri.file(arq))?.isDirty) { this.falha('criar bot no simulador', new Error('o bots.json tem alterações não salvas; salve ou descarte antes')); return undefined; }
    const { bots } = this.lerBots();
    let portal: { bot: BotCadastro; credencial: Credencial } | undefined;
    for (const bot of Object.values(bots)) {
      const c = await this.credencial(bot);
      if (c && api.chaveSimulada(c.auth) && api.enderecoLocal(c.url)) { portal = { bot, credencial: c }; break; }
    }
    if (!portal) {
      vscode.window.showWarningMessage('Blipflow: criar bot só existe no blipflow-simulador. Importe antes o .env da pasta do simulador.', 'Importar de um .env')
        .then((b) => { if (b) vscode.commands.executeCommand('blipflow.importarChavesDoEnv'); });
      return undefined;
    }
    const nome = await this.interacao.escrever({
      title: 'Criar bot no simulador', prompt: 'Nome do bot: letras minúsculas, números e hífen (por exemplo, sac-dev).', ignoreFocusOut: true,
      validateInput: (v) => conferirNomeDeBotNovo(v, bots),
    });
    if (!nome) return undefined;
    const escolha = await this.interacao.escolher([
      { label: 'DEV', description: 'pode gravar o rascunho', valor: 'dev' as Ambiente },
      { label: 'HMG', description: 'pode gravar, confirmando com o nome do bot', valor: 'hmg' as Ambiente },
      { label: 'PRD', description: 'somente leitura', valor: 'prd' as Ambiente },
    ], { placeHolder: `Ambiente do bot ${nome}` });
    if (!escolha) return undefined;
    try {
      const r = await criarBotNoSimulador({ ...portal, nome, ambiente: escolha.valor });
      const antes = fs.existsSync(arq) ? fs.readFileSync(arq, 'utf8') : null;
      if (!lerBots(antes ?? '{"bots":{}}').cadastros[r.novo.nome]) {
        fs.mkdirSync(path.dirname(arq), { recursive: true });
        fs.writeFileSync(arq, botsJsonDoEnv(antes, [r.novo]), 'utf8');
      }
      await this.guardar({ id: r.novo.id, ambiente: r.novo.ambiente }, r.credencial);
      this.relatar(`Bot ${r.novo.nome} (${r.novo.id}, ${AMBIENTE_TEXTO[r.novo.ambiente]} · SIMULADO) criado no simulador, com a chave no cofre do sistema.`);
    } catch (e) { this.falha('criar bot no simulador', e); return undefined; }
    this.atualizar();
    vscode.window.showInformationMessage(`Blipflow: bot ${nome} criado no simulador.`);
    return nome;
  }

  async adicionarChave(alvo?: Alvo): Promise<boolean> {
    if (!this.confiavel()) return false;
    const b = await this.bot(alvo, 'Bot para guardar a chave');
    if (!b) return false;
    const atual = await this.credencial(b.bot);
    const colado = await this.interacao.escrever({
      title: `Chave do bot ${b.nome} (${b.bot.id}, ${this.amb(b.bot)})`,
      prompt: 'Cole a chave de acesso do bot (no portal: Configurações > Informações de conexão) ou o cabeçalho Authorization inteiro, que começa com "Key ". Ela vai para o cofre de senhas do sistema.',
      password: true, ignoreFocusOut: true,
      validateInput: (v) => { try { montarCredencial(b.bot, v, 'http://localhost/commands'); return null; } catch (e) { return (e as Error).message; } },
    });
    if (!colado) return false;
    const url = await this.interacao.escrever({
      title: `Endereço da API de comandos para ${b.nome}`,
      prompt: 'O endereço de comandos do contrato. Ele fica no cofre junto com a chave: a chave só vai para este endereço.',
      placeHolder: 'https://CONTRATO.http.msging.net/commands', ignoreFocusOut: true,
      value: atual?.url ?? this.ctx.globalState.get<string>(ULTIMA_URL, ''),
      validateInput: (v) => {
        const r = conferirUrl(v);
        if (r.erro) return r.erro;
        return r.aviso ? { message: r.aviso, severity: vscode.InputBoxValidationSeverity.Warning } : null;
      },
    });
    if (!url) return false;
    let cred: Credencial;
    try { cred = montarCredencial(b.bot, colado, url); } catch (e) { this.falha(`chave de ${b.nome}`, e); return false; }
    // Uma chave do Blip apontada para a própria máquina: só com o sim da pessoa (um programa local a receberia).
    if (api.enderecoLocal(cred.url) && !api.chaveSimulada(cred.auth)) {
      const GUARDAR = 'Guardar assim mesmo';
      const resp = await this.interacao.confirmar(`Guardar a chave de ${b.nome} para um endereço desta máquina?`, `A chave não é do blipflow-simulador, e o endereço é ${new URL(cred.url).host}. O programa que atender ali recebe a chave.`, GUARDAR);
      if (resp !== GUARDAR) return false;
    }
    await this.guardar(b.bot, cred);
    this.relatar(`Chave do bot ${b.nome} (${b.bot.id}) guardada no cofre do sistema, para ${new URL(cred.url).host}.`);
    this.atualizar();
    vscode.window.showInformationMessage(`Blipflow: chave de ${b.nome} guardada no cofre do sistema.`, 'Conferir agora (doctor)').then((x) => { if (x) vscode.commands.executeCommand('blipflow.doctor', b); });
    return true;
  }

  // Importar bots de um arquivo .env (o do CLI): cada chave vira um bot, e o bots.json fica em dia com ele
  // (id, ambiente e o nome da variável, nunca a chave). As chaves vão só para o cofre do sistema, junto com
  // o BLIP_COMMANDS_URL; o .env não é alterado. Os bots que já existem só mudam com confirmação: juntos ou
  // um a um quando é o mesmo bot, sempre um a um quando o .env traz outro bot com a variável ou o nome dele.
  // Quem fica como estava não perde nem o cadastro nem a chave, e os novos entram do mesmo jeito. Sem pasta
  // aberta, a pessoa escolhe o .env e o bots.json é o da pasta de dados da extensão.
  async importarChavesDoEnv(arquivo?: vscode.Uri | string): Promise<number> {
    if (!this.confiavel()) return 0;
    const aberta = this.pastaAberta();
    const raiz = this.raiz();
    let env = arquivo instanceof vscode.Uri ? arquivo.fsPath : typeof arquivo === 'string' ? arquivo : undefined;
    if (!env) {
      const daPasta = aberta && path.join(aberta, '.env');
      const escolha = !aberta ? { label: '', valor: '' } : await this.interacao.escolher([
        ...(daPasta && fs.existsSync(daPasta) ? [{ label: '.env', description: 'o .env da pasta do bots.json', valor: daPasta }] : []),
        { label: 'Escolher um arquivo…', description: 'outro .env, de outro projeto ou de um colega', valor: '' },
      ], { placeHolder: 'Arquivo .env com as chaves dos bots' });
      if (!escolha) return 0;
      if (escolha.valor) env = escolha.valor;
      else {
        const e = await vscode.window.showOpenDialog({ canSelectMany: false, defaultUri: aberta ? vscode.Uri.file(aberta) : undefined, openLabel: 'Importar este .env', title: 'Arquivo .env com as chaves dos bots' });
        if (!e) return 0;
        env = e[0].fsPath;
      }
    }
    if (!fs.existsSync(env)) { vscode.window.showWarningMessage(`Blipflow: ${env} não existe.`); return 0; }
    const arq = path.join(raiz, 'bots.json');
    if (docAberto(vscode.Uri.file(arq))?.isDirty) { this.falha('importar do .env', new Error('o bots.json tem alterações não salvas; salve ou descarte antes de importar')); return 0; }
    const noDisco = () => (fs.existsSync(arq) ? fs.readFileSync(arq, 'utf8') : null);
    const antes = noDisco();
    const lidos = lerBots(antes ?? '{"bots":{}}');
    if (lidos.problemas.some((p) => /não é um JSON válido|objeto "bots"/.test(p))) { this.falha('importar do .env', new Error(`bots.json: ${lidos.problemas.join('; ')}`)); return 0; }
    const r = botsDoEnv(fs.readFileSync(env, 'utf8'), lidos.cadastros);
    r.bots.forEach((b) => this.segredos.set(b.auth, { auth: b.auth, url: r.url || '' }));
    const linhas = [`Importar bots do ${env}`];
    r.problemas.forEach((p) => linhas.push(`  ✗ ${p}`));
    r.avisos.forEach((a) => linhas.push(`  ! ${a}`));
    if (!r.url) { this.relatar(linhas.join('\n')); this.falha('importar do .env', new Error('o .env não tem BLIP_COMMANDS_URL (o endereço da API de comandos do contrato)')); return 0; }
    const u = conferirUrl(r.url);
    if (u.erro) { this.relatar(linhas.join('\n')); this.falha('importar do .env', new Error(`BLIP_COMMANDS_URL: ${u.erro}`)); return 0; }
    if (!r.bots.length) { this.relatar(linhas.join('\n')); this.saida.show(true); vscode.window.showWarningMessage('Blipflow: nenhum bot do .env pôde ser lido. Veja o painel Saída.'); return 0; }
    const url = r.url;
    const doArquivo = path.basename(env);
    const local = api.enderecoLocal(url);
    if (!local && r.bots.some((b) => api.chaveSimulada(b.auth))) { this.relatar(linhas.join('\n')); this.falha('importar do .env', new Error('o arquivo tem chave simulada (do blipflow-simulador) e um endereço de fora da máquina: nada foi importado')); return 0; }
    const reais = local ? r.bots.filter((b) => !api.chaveSimulada(b.auth)).length : 0;
    const cancelado = () => { this.relatar([...linhas, 'Cancelado: nada foi gravado.'].join('\n')); return 0; };
    // Ambiente que o nome e o id não dizem (ou em que discordam): pergunta (PRD é só leitura).
    const prontos: BotDoEnv[] = [];
    for (const b of r.bots) {
      if (b.ambiente) { prontos.push(b); continue; }
      const a = await this.interacao.escolher([
        { label: 'DEV', description: 'pode gravar o rascunho', valor: 'dev' as Ambiente },
        { label: 'HMG', description: 'pode gravar, confirmando com o nome do bot', valor: 'hmg' as Ambiente },
        { label: 'PRD', description: 'somente leitura', valor: 'prd' as Ambiente },
        { label: 'Deixar de fora', description: b.cadastrado ? 'o bot fica como está' : 'não importa este bot', valor: null },
      ], { placeHolder: `Ambiente do bot ${b.nome} (${b.id})` });
      if (!a) return cancelado();
      if (!a.valor) { linhas.push(`  · ${b.nome} (${b.id}) deixado de fora`); continue; }
      const escolhido = { ...b, ambiente: a.valor };
      prontos.push(b.cadastrado ? { ...escolhido, mudancas: mudancasDoCadastro(escolhido, lidos.cadastros[b.nome]) } : escolhido);
    }
    // O que muda em cada bot que já existe: no cadastro e no cofre. Sem nada a mudar, não há o que confirmar.
    const muda = new Map<BotDoEnv, string[]>();
    for (const b of prontos.filter((x) => x.cadastrado)) {
      const m = b.mudancas.map(textoDaMudanca);
      const c = await this.credencial({ id: b.id, ambiente: b.ambiente as Ambiente });
      if (!c) m.push('põe a chave no cofre');
      else {
        if (c.auth !== b.auth) m.push('troca a chave do cofre');
        if (c.url !== url) m.push(`endereço da API: ${new URL(c.url).host} → ${new URL(url).host}`);
      }
      muda.set(b, m);
    }
    const amb = (b: BotDoEnv) => AMBIENTE_TEXTO[b.ambiente as Ambiente] + (api.chaveSimulada(b.auth) ? ' · SIMULADO' : '');
    const linha = (b: BotDoEnv) => `• ${b.nome} (${b.id}, ${amb(b)})${b.cadastrado ? `: ${(muda.get(b) as string[]).join('; ')}` : ''}`;
    const novos = prontos.filter((b) => !b.cadastrado);
    const emDia = prontos.filter((b) => b.cadastrado && !(muda.get(b) as string[]).length);
    const mesmos = prontos.filter((b) => b.por === 'id' && !emDia.includes(b));
    const outros = prontos.filter((b) => b.cadastrado && b.por !== 'id');
    emDia.forEach((b) => linhas.push(`  · ${b.nome} (${b.id}, ${amb(b)}): já estava em dia`));
    const rodape = [
      `Endereço da API: ${new URL(url).host}${u.aviso ? ` (${u.aviso})` : ''}`,
      ...(reais ? [`ATENÇÃO: o endereço é desta máquina e ${reais} chave(s) não são do blipflow-simulador. O programa que atender ali as recebe.`] : []),
      `As chaves vão só para o cofre do sistema. O bots.json recebe o id, o ambiente e o nome da variável, sem a chave. ${aberta ? '' : 'Sem pasta aberta, ele fica na pasta de dados da extensão e vale para as janelas sem pasta. '}O .env não é alterado.`,
    ];
    if (!novos.length && !mesmos.length && !outros.length) {
      this.relatar([...linhas, 'Nada a mudar.'].join('\n'));
      if (emDia.length) vscode.window.showInformationMessage(`Blipflow: o bots.json e o cofre já estão em dia com o ${doArquivo}.`);
      return 0;
    }

    const aceitos: BotDoEnv[] = [];
    const manter = (b: BotDoEnv) => linhas.push(`  · ${b.nome}: ficou como estava, sem importar a chave`);
    if (novos.length || mesmos.length) {
      const ATUALIZAR = novos.length ? 'Importar e atualizar' : 'Atualizar';
      const UM_A_UM = 'Escolher um a um';
      const SO_NOVOS = 'Só os novos';
      const queExistem = mesmos.length > 1 ? `${mesmos.length} que já existem` : `${mesmos[0]?.nome}, que já existe`;
      const botoes = !mesmos.length ? ['Importar'] : [ATUALIZAR, ...(mesmos.length > 1 ? [UM_A_UM] : []), ...(novos.length ? [SO_NOVOS] : [])];
      const resp = await this.interacao.confirmar(
        novos.length ? `Importar ${novos.length} bot(s) do ${doArquivo}${mesmos.length ? ` e atualizar ${queExistem}` : ''}?` : `Atualizar ${queExistem} no bots.json com o ${doArquivo}?`, [
          ...(novos.length ? ['Novos no bots.json:', ...novos.map(linha)] : []),
          ...(mesmos.length ? ['Já existem no bots.json e mudam:', ...mesmos.map(linha)] : []),
          ...(emDia.length ? [`Já em dia: ${emDia.map((b) => b.nome).join(', ')}.`] : []),
          ...(outros.length ? [`Com outro bot no .env (pergunto um a um a seguir): ${outros.map((b) => b.nome).join(', ')}.`] : []),
          ...r.avisos.map((a) => `Atenção: ${a}`), ...(r.problemas.length ? [`${r.problemas.length} linha(s) com problema ficaram de fora (veja o painel Saída).`] : []),
          ...rodape,
        ].join('\n'), ...botoes);
      if (!resp || !botoes.includes(resp)) return cancelado();
      aceitos.push(...novos);
      for (const b of mesmos) {
        const sim = resp === ATUALIZAR || (resp === UM_A_UM
          && await this.interacao.confirmar(`Atualizar ${b.nome}, que já existe?`, [`Bot ${b.id}, ${amb(b)}.`, ...(muda.get(b) as string[]).map((m) => `• ${m}`)].join('\n'), 'Atualizar', 'Manter como está') === 'Atualizar');
        if (sim) aceitos.push(b); else manter(b);
      }
    }
    // Outro bot com a variável ou o nome de um cadastro: trocar aponta o cadastro para outro bot do Blip.
    for (const b of outros) {
      const COMO_OUTRO = b.nomeLivre ? `Cadastrar como ${b.nomeLivre}` : '';
      const resp = await this.interacao.confirmar(`No ${doArquivo}, ${b.nome} é outro bot. Trocar?`, [
        `O bots.json já tem ${b.nome}${b.idAtual ? ` com o bot ${b.idAtual}` : ', sem id'}. No .env, BLIP_AUTH_${b.sufixo} é do bot ${b.id}.`,
        'Trocar muda este cadastro:', ...(muda.get(b) as string[]).map((m) => `• ${m}`),
        ...(b.idAtual ? [`A chave de ${b.idAtual}, se houver, continua no cofre.`] : []),
        ...rodape,
      ].join('\n'), 'Trocar', ...(COMO_OUTRO ? [COMO_OUTRO] : []), 'Manter como está');
      if (resp === 'Trocar') aceitos.push(b);
      else if (COMO_OUTRO && resp === COMO_OUTRO) aceitos.push(comoOutroBot(b));
      else manter(b);
    }
    if (!aceitos.length) { this.relatar([...linhas, 'Nada foi gravado.'].join('\n')); return 0; }

    // O bots.json antes do cofre: se ele não puder ser gravado, nenhuma chave muda.
    let gravou = false;
    try {
      if (docAberto(vscode.Uri.file(arq))?.isDirty || noDisco() !== antes) throw new Error('o bots.json mudou enquanto você respondia; nada foi gravado, importe de novo');
      const texto = botsJsonDoEnv(antes, aceitos);
      if (texto !== antes) {
        fs.mkdirSync(raiz, { recursive: true });
        fs.writeFileSync(arq, texto, 'utf8');
        gravou = true;
      }
      const jaRepetidas = antes === null ? [] : variaveisRepetidas(antes);
      variaveisRepetidas(texto).filter((v) => !jaRepetidas.includes(v)).forEach((v) => linhas.push(`  ! ${v}`));
    } catch (e) { this.falha('importar do .env', e); return 0; }
    for (const b of aceitos) await this.guardar({ id: b.id, ambiente: b.ambiente as Ambiente }, { auth: b.auth, url });
    for (const b of aceitos) linhas.push(`  ✓ ${b.nome} (${b.id}, ${amb(b)}): ${b.cadastrado ? `atualizado (${(muda.get(b) as string[]).join('; ')})` : 'novo no bots.json, chave no cofre'}`);
    const nNovos = aceitos.filter((b) => !b.cadastrado).length;
    const nAtual = aceitos.length - nNovos;
    const resumo = [...(nNovos ? [`${nNovos} bot(s) novo(s)`] : []), ...(nAtual ? [`${nAtual} ${nNovos ? '' : 'bot(s) '}atualizado(s)`] : [])].join(' e ');
    linhas.push(gravou ? `bots.json atualizado: ${arq}` : 'O bots.json já estava em dia: só o cofre mudou.');
    linhas.push(`${resumo}, para ${new URL(url).host}. O ${doArquivo} não foi alterado; confira que ele está no .gitignore.`);
    this.relatar(linhas.join('\n'));
    await vscode.commands.executeCommand('setContext', 'blipflow.temBots', true);
    this.atualizar();
    vscode.window.showInformationMessage(`Blipflow: ${resumo} do ${doArquivo}. ${gravou ? 'O bots.json foi atualizado.' : 'O bots.json já estava em dia.'}`, 'Conferir agora (doctor)').then((x) => { if (x) vscode.commands.executeCommand('blipflow.doctor'); });
    return aceitos.length;
  }

  async esquecerChave(alvo?: Alvo): Promise<number> {
    let ids: string[];
    let nomeTexto: string;
    if (alvo) {
      const b = await this.bot(alvo, '');
      if (!b) return 0;
      ids = [b.bot.id]; nomeTexto = `do bot ${b.nome}`;
    } else {
      const guardados = this.ctx.globalState.get<string[]>(COM_CHAVE, []);
      if (!guardados.length) { vscode.window.showInformationMessage('Blipflow: não há chaves no cofre.'); return 0; }
      const todas = { label: 'Todas as chaves', ids: guardados };
      const e = await this.interacao.escolher([...guardados.map((id) => ({ label: id, ids: [id] })), todas], { placeHolder: 'Chave para esquecer' });
      if (!e) return 0;
      ids = e.ids; nomeTexto = e === todas ? `de ${ids.length} bot(s)` : `do bot ${ids[0]}`;
    }
    const ok = 'Esquecer';
    if (await this.interacao.confirmar(`Apagar do cofre do sistema a chave ${nomeTexto}?`, 'Para usar o bot de novo pela extensão, será preciso colar a chave outra vez.', ok) !== ok) return 0;
    for (const id of ids) await this.esquecer(id);
    this.relatar(`Chave(s) apagada(s) do cofre: ${ids.join(', ')}`);
    this.atualizar();
    return ids.length;
  }

  async doctor(alvo?: Alvo): Promise<{ erros: number; avisos: number } | undefined> {
    if (!this.confiavel()) return undefined;
    const raiz = this.raiz();
    const { bots, existe, problemas } = this.lerBots();
    if (!existe) { await this.bot(undefined, ''); return undefined; }
    const nomes = alvo ? [typeof alvo === 'string' ? alvo : alvo.nome] : Object.keys(bots);
    const credenciais: Record<string, Credencial | null> = {};
    for (const n of nomes) credenciais[n] = bots[n] ? await this.credencial(bots[n]) : null;
    const versao = this.ctx.extension.packageJSON.version;
    try {
      const r = await this.comProgresso('conferindo a conexão (doctor)', () => doctorDosBots({
        raiz, bots, credenciais, nomes, ambiente: ambienteDeProxy(process.env),
        cabecalho: `doctor: extensão Blipflow ${versao} com o blipflow ${api.versao} (commit ${COMMIT}, API ${api.VERSAO_API})${problemas.length ? `\n  ! bots.json: ${problemas.join('; ')}` : ''}`,
      }));
      this.relatar(r.texto);
      this.saida.show(true);
      const msg = `Blipflow doctor: ${r.ok} ok · ${r.erros} erro(s) · ${r.avisos} aviso(s).`;
      (r.erros ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(msg);
      return { erros: r.erros, avisos: r.avisos };
    } catch (e) { this.falha('doctor', e); return undefined; }
  }

  async pull(alvo?: Alvo, o: { tipo?: 'rascunho' | 'publicado'; parte?: 'fluxo' | 'acoes-globais' | 'configuracao'; arquivo?: string; recursos?: boolean } = {}): Promise<string | undefined> {
    if (!this.confiavel()) return undefined;
    const b = await this.bot(alvo, 'Bot para baixar', { soComChave: true });
    if (!b) return undefined;
    const cred = await this.exigirCredencial(b);
    if (!cred) return undefined;
    const tipo = o.tipo ?? (await this.interacao.escolher([
      { label: 'Rascunho', description: 'o que está no Builder agora; é a base do push', valor: 'rascunho' as const },
      { label: 'Publicado', description: 'o que está no ar', valor: 'publicado' as const },
    ], { placeHolder: `Baixar de ${b.nome}` }))?.valor;
    if (!tipo) return undefined;
    const parte = o.parte ?? (await this.interacao.escolher([
      { label: 'Fluxo', valor: 'fluxo' as const }, { label: 'Ações globais', valor: 'acoes-globais' as const }, { label: 'Configuração', valor: 'configuracao' as const },
    ], { placeHolder: 'Parte do Builder' }))?.valor;
    if (!parte) return undefined;
    // Sem pasta aberta, a sugestão é a pasta do fluxo da árvore ou a pasta da pessoa.
    const aberta = this.pastaAberta();
    const daArvore = this.fluxoDaArvore();
    const sugestao = arquivoDoPull(aberta ?? '', b.bot, parte, tipo);
    const padrao = aberta ? sugestao : path.join(daArvore?.scheme === 'file' ? path.dirname(daArvore.fsPath) : os.homedir(), path.basename(sugestao));
    const arquivo = o.arquivo ?? (await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(padrao), filters: { JSON: ['json'] }, saveLabel: 'Salvar o que foi baixado' }))?.fsPath;
    if (!arquivo) return undefined;
    try {
      const r = await this.comProgresso(`baixando de ${b.nome}`, () => pullDoBot({ bot: b.bot, cred, tipo, parte, arquivo, registroEm: path.join(this.raiz(), 'backups') }));
      this.emissorDoRascunho.fire({});
      this.relatar(r.texto);
      if (parte === 'fluxo') await this.mostrarFluxo(vscode.Uri.file(arquivo));
      const salvo = `Blipflow: ${parte} (${tipo}) de ${b.nome} salvo em ${path.basename(arquivo)}.${parte === 'fluxo' && tipo === 'rascunho' ? ' Use este arquivo como base do push.' : ''}`;
      const comRecursos = parte === 'fluxo' && (o.recursos ?? vscode.workspace.getConfiguration('blipflow').get<boolean>('pull.recursos', true));
      if (comRecursos && podeGravar(b.bot)) await this.recursosDoFluxoBaixado(b, arquivo, tipo, salvo);
      else if (!o.arquivo) vscode.window.showInformationMessage(`${salvo}${comRecursos ? ' Os Recursos não vieram: de um bot PRD, só o fluxo é baixado.' : ''}`);
      return arquivo;
    } catch (e) {
      const semFluxo = parte === 'fluxo' && (e as { blipCodigo?: number })?.blipCodigo === 67;
      this.falha(`pull de ${b.nome}`, semFluxo ? new Error(api.textoSemFluxo({ nome: b.nome, tipo, bots: this.lerBots().bots })) : e);
      return undefined;
    }
  }

  // O fluxo baixado traz junto os Recursos e as ações globais que ele usa (a pasta do Preparar conversa). Não pergunta
  // nada: se houver dúvida sobre o roteador, o aviso diz o que não veio e dá o botão para escolher.
  private async recursosDoFluxoBaixado(b: ItemBot, arquivo: string, tipo: 'rascunho' | 'publicado', salvo: string): Promise<void> {
    const fluxo = vscode.Uri.file(arquivo);
    const p = await this.prepararConversa(b, { fluxo, tipo, semPerguntar: true });
    if (!p) { vscode.window.showWarningMessage(`${salvo} Os Recursos não vieram; veja o painel Saída.`); return; }
    const { texto, faltam } = resumoDosRecursosDoFluxo(p);
    const ESCOLHER = 'Escolher o roteador'; const RELATORIO = 'Ver relatório'; const FIXAR = 'Gravar o roteador no bots.json';
    const botoes = [...(faltam.length && p.procura?.achados.length && !p.procura.escolhido ? [ESCOLHER] : []), ...(p.procura?.trocou ? [FIXAR] : []), ...(faltam.length ? [RELATORIO] : [])];
    (faltam.length ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(`${salvo} ${texto}`, ...botoes).then((x) => {
      if (x === ESCOLHER) this.prepararConversa(b, { fluxo, tipo });
      else if (x === FIXAR) this.fixarRoteador(b.nome, p.procura!.escolhido!);
      else if (x === RELATORIO) this.saida.show(true);
    });
  }

  // Grava no bots.json o roteador de um bot: o push e os próximos preparos usam. Só esse campo muda.
  async fixarRoteador(nome: string, roteador: string): Promise<boolean> {
    const arq = path.join(this.raiz(), 'bots.json');
    try {
      if (docAberto(vscode.Uri.file(arq))?.isDirty) throw new Error('o bots.json tem alterações não salvas; salve ou descarte antes');
      fs.writeFileSync(arq, api.comRoteador(fs.readFileSync(arq, 'utf8'), nome, roteador), 'utf8');
      this.atualizar();
      vscode.window.showInformationMessage(`Blipflow: o bots.json agora diz que o roteador de ${nome} é ${roteador}.`);
      return true;
    } catch (e) { this.falha('gravar o roteador no bots.json', e); return false; }
  }

  async backup(alvo?: Alvo, o: { pasta?: string; semRecursos?: boolean } = {}): Promise<string | undefined> {
    if (!this.confiavel()) return undefined;
    const b = await this.bot(alvo, 'Bot para o backup', { soComChave: true });
    if (!b) return undefined;
    const cred = await this.exigirCredencial(b);
    if (!cred) return undefined;
    const raiz = o.pasta ? null : await this.pastaParaGuardar('Onde guardar o backup');
    const pasta = o.pasta ?? (raiz ? pastaDoBackup(raiz, b.bot) : null);
    if (!pasta) return undefined;
    try {
      const r = await this.comProgresso(`backup de ${b.nome}`, () => backupDoBot({ bot: b.bot, nome: b.nome, cred, pasta, semRecursos: o.semRecursos }));
      this.relatar(r.texto);
      if (!o.pasta) {
        vscode.window.showInformationMessage(`Blipflow: backup de ${b.nome} em ${vscode.workspace.asRelativePath(r.pasta)}.`, 'Ver relatório', 'Mostrar a pasta').then((x) => {
          if (x === 'Ver relatório') this.saida.show(true);
          else if (x) this.mostrarPasta(path.join(r.pasta, 'manifesto.json'));
        });
      }
      return r.pasta;
    } catch (e) { this.falha(`backup de ${b.nome}`, e); return undefined; }
  }

  // Comparar com outro bot: o escolhido na árvore é a origem. Só lê; o Markdown abre num editor, para o card.
  async compararBots(alvo?: Alvo, o: { destino?: string; tipo?: 'rascunho' | 'publicado' } = {}): Promise<boolean | undefined> {
    if (!this.confiavel()) return undefined;
    const origem = await this.bot(alvo, 'Bot de origem (o que tem a mudança)', { soComChave: true });
    if (!origem) return undefined;
    const outros = [];
    for (const [nome, bot] of Object.entries(this.lerBots().bots)) if (nome !== origem.nome && await this.credencial(bot)) outros.push({ label: nome, description: `${this.amb(bot)} · ${bot.id}`, item: { tipo: 'bot' as const, nome, bot } });
    if (!o.destino && !outros.length) { vscode.window.showWarningMessage('Blipflow: nenhum outro bot com chave no cofre para comparar.'); return undefined; }
    const destino = o.destino ? await this.bot(o.destino, 'Bot de destino', { soComChave: true }) : (await this.interacao.escolher(outros, { placeHolder: `Comparar ${origem.nome} com` }))?.item;
    if (!destino) return undefined;
    const tipo = o.tipo ?? (await this.interacao.escolher([
      { label: 'Publicado', description: 'o que está no ar', valor: 'publicado' as const },
      { label: 'Rascunho', description: 'o que está no Builder agora', valor: 'rascunho' as const },
    ], { placeHolder: 'O que comparar nos dois bots' }))?.valor;
    if (!tipo) return undefined;
    const lado = async (b: ItemBot) => {
      const cred = await this.exigirCredencial(b);
      return cred ? { nome: b.nome, bot: b.bot, cred, roteador: await this.roteadorDe(b.bot) } : null;
    };
    const de = await lado(origem); const para = de && await lado(destino);
    if (!de || !para) return undefined;
    try {
      const r = await this.comProgresso(`comparando ${origem.nome} com ${destino.nome}`, () => compararDoisBots({ origem: de, destino: para, tipo, raiz: this.raiz() }));
      this.relatar(r.texto);
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'markdown', content: r.markdown }), { preview: true });
      return r.r.iguais;
    } catch (e) { this.falha(`comparar ${origem.nome} com ${destino.nome}`, e); return undefined; }
  }

  // Procurar em todos os bots: o que uma mudança afeta. Só lê.
  async procurar(o: { termo?: string; tipo?: 'rascunho' | 'publicado'; offline?: boolean } = {}): Promise<number | undefined> {
    if (!this.confiavel()) return undefined;
    const cadastro = Object.entries(this.lerBots().bots);
    if (!cadastro.length) { vscode.window.showWarningMessage('Blipflow: nenhum bot no bots.json para procurar.'); return undefined; }
    const termo = o.termo ?? (await this.interacao.escrever({ title: 'Procurar em todos os bots', prompt: 'Nome de Recurso, variável, URL, serviço ou qualquer texto', ignoreFocusOut: true }));
    if (!termo) return undefined;
    const onde = o.tipo ? { tipo: o.tipo, offline: !!o.offline } : (await this.interacao.escolher([
      { label: 'Publicado', description: 'baixa o que está no ar', valor: { tipo: 'publicado' as const, offline: false } },
      { label: 'Rascunho', description: 'baixa o que está no Builder agora', valor: { tipo: 'rascunho' as const, offline: false } },
      { label: 'Cópia local do publicado', description: 'repete sem baixar', valor: { tipo: 'publicado' as const, offline: true } },
      { label: 'Cópia local do rascunho', description: 'repete sem baixar', valor: { tipo: 'rascunho' as const, offline: true } },
    ], { placeHolder: 'Onde procurar' }))?.valor;
    if (!onde) return undefined;
    try {
      const bots: { nome: string; bot: BotCadastro; cred: Credencial | null }[] = [];
      for (const [nome, bot] of cadastro) bots.push({ nome, bot, cred: onde.offline ? null : await this.credencial(bot) });
      // Na cópia local não se usa chave: o bot sem cópia é informado pela própria busca.
      const r = await this.comProgresso(`procurando em ${bots.length} bot(s)`, () => procurarNosBots({ bots, termo, ...onde, raiz: this.raiz() }));
      this.relatar(r.texto);
      this.saida.show(true);
      return r.r.total;
    } catch (e) { this.falha('procurar em todos os bots', e); return undefined; }
  }

  async verificarBackup(pasta?: vscode.Uri): Promise<number | undefined> {
    const alvo = pasta?.fsPath ?? (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Conferir este backup' }))?.[0]?.fsPath;
    if (!alvo) return undefined;
    try {
      const r = api.verificarBackup(alvo);
      this.relatar(textoDaVerificacao(alvo, r));
      (r.erros ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(`Blipflow: backup com ${r.erros} erro(s).`, 'Ver relatório').then((x) => { if (x) this.saida.show(true); });
      return r.erros;
    } catch (e) { this.falha('verificar backup', e); return undefined; }
  }

  async recursosPull(alvo?: Alvo, o: { pasta?: string } = {}): Promise<string | undefined> {
    if (!this.confiavel()) return undefined;
    const b = await this.bot(alvo, 'Bot para baixar os Recursos', { soComChave: true });
    if (!b) return undefined;
    const cred = await this.exigirCredencial(b);
    if (!cred) return undefined;
    const raiz = o.pasta ? null : await this.pastaParaGuardar('Onde guardar os Recursos');
    const pasta = o.pasta ?? (raiz ? pastaDosRecursos(raiz, b.bot) : null);
    if (!pasta) return undefined;
    try {
      const r = await this.comProgresso(`baixando os Recursos de ${b.nome}`, () => recursosPullDoBot({ bot: b.bot, nome: b.nome, cred, pasta }));
      this.relatar(r.texto);
      if (!o.pasta) {
        vscode.window.showInformationMessage(`Blipflow: ${r.manifesto.recursos.length} Recurso(s) de ${b.nome} em ${vscode.workspace.asRelativePath(r.pasta)}.`, 'Mostrar a pasta').then((x) => {
          if (x) this.mostrarPasta(path.join(r.pasta, '_manifesto.json'));
        });
      }
      return r.pasta;
    } catch (e) { this.falha(`recursos pull de ${b.nome}`, e); return undefined; }
  }

  // Preparar conversa: baixa do bot, e do roteador dele, só o que o fluxo usa. fluxo: o que já está aberto, sem
  // baixar outro; sem ele, o rascunho do bot. O roteador vem do bots.json; sem ele, é achado entre os outros bots
  // pelos Recursos que faltam e, na dúvida, perguntado. Só lê do Blip; PRD é recusado.
  async prepararConversa(alvo?: Alvo, o: { fluxo?: vscode.Uri; todos?: boolean; pasta?: string; tipo?: 'rascunho' | 'publicado'; semPerguntar?: boolean } = {}): Promise<ConversaPreparada | undefined> {
    if (!this.confiavel()) return undefined;
    const b = await this.bot(alvo, o.fluxo ? `De que bot é ${path.basename(o.fluxo.fsPath)}?` : 'Bot para preparar a conversa (DEV ou HMG)', { soGravaveis: true, soComChave: true });
    if (!b) return undefined;
    if (!podeGravar(b.bot)) { vscode.window.showErrorMessage(`Blipflow: ${b.nome} é PRD, e preparar a conversa a partir de um bot de produção não é permitido.`); return undefined; }
    const cred = await this.exigirCredencial(b);
    if (!cred) return undefined;
    const raiz = o.pasta ?? (o.fluxo ? vscode.workspace.getWorkspaceFolder(o.fluxo)?.uri.fsPath ?? path.dirname(o.fluxo.fsPath) : await this.pastaParaGuardar('Onde guardar o fluxo e a pasta da conversa'));
    if (!raiz) return undefined;
    const { bots } = this.lerBots(); const comNome = (nome: string) => this.roteadorChamado(nome);
    // Os outros DEV e HMG: simulado só com simulado, real só com real.
    const outros = async () => {
      const l: RoteadorDoBot[] = []; const simulado = api.chaveSimulada(cred.auth);
      for (const [nome, bot] of Object.entries(bots)) {
        if (nome === b.nome || !podeGravar(bot)) continue;
        const c = await this.credencial(bot);
        if (!c || api.chaveSimulada(c.auth) === simulado) l.push({ nome, bot, cred: c });
      }
      return l;
    };
    const preparar = (roteador: RoteadorDoBot | null, roteadorFixo: boolean) => this.comProgresso(`preparando a conversa com ${b.nome}`, () => prepararDoBot({
      bot: b.bot, nome: b.nome, cred, roteador, raiz, bots, tipo: o.tipo, todos: o.todos, fluxo: o.fluxo ? entradaDe(o.fluxo) : undefined, outros, roteadorFixo,
    }));
    try {
      const anterior = roteadorDoPreparo(raiz, b.bot);
      const declarado = await this.roteadorDe(b.bot);
      let r = await preparar(declarado ?? (anterior ? await comNome(anterior) : null), !!declarado);
      const q = r.procura;
      if (q && q.achados.length && !q.escolhido && !o.semPerguntar) {
        const e = await this.interacao.escolher([
          ...q.achados.map((x) => ({ label: x.nome, description: `${this.amb(bots[x.nome])} · tem ${x.tem.length} de ${q.nomes.length}`, detail: x.tem.join(', '), nome: x.nome })),
          { label: 'Nenhum destes, seguir sem os Recursos', description: '', detail: '', nome: '' },
        ], { placeHolder: `${q.nomes.length === 1 ? 'Um Recurso não existe' : `${q.nomes.length} Recursos não existem`} em ${b.nome}. Qual é o roteador dele?` });
        if (e?.nome) r = await preparar(await comNome(e.nome), true);
      }
      this.emissorDoRascunho.fire({});
      this.relatar(r.texto);
      return r;
    } catch (e) { this.falha(`preparar conversa ${b.nome}`, e); return undefined; }
  }

  // ---- abrir pelo roteador (a lista fica em abertos.ts) ----
  async acessoAoBot(id: string): Promise<AcessoAoBot> {
    const achado = Object.entries(this.lerBots().bots).find(([, b]) => b.id === id);
    if (!achado) return { estado: 'sem-cadastro' };
    const [nome, bot] = achado;
    if (!podeGravar(bot)) return { estado: 'prd', nome };
    return { estado: (await this.credencial(bot)) ? 'pronto' : 'sem-chave', nome };
  }

  // Antes de conversar: se o fluxo usa Recurso ou ação global que ainda não veio, baixa do bot dele e do roteador, sem perguntar.
  // Uma vez por versão do arquivo: o que nem o bot nem o roteador têm não se resolve baixando de novo. Não mexe no fluxo.
  private readonly jaTrouxe = new Set<string>();
  async trazerOQueFalta(fluxo: vscode.Uri): Promise<void> {
    if (fluxo.scheme !== 'file' || !vscode.workspace.isTrusted) return;
    const { bots } = this.lerBots(); const raiz = vscode.workspace.getWorkspaceFolder(fluxo)?.uri.fsPath ?? path.dirname(fluxo.fsPath);
    let lista: ListaDeFaltas; try { lista = api.conferirConversa(entradaDe(fluxo), { raiz, bots, automatico: true }); } catch { return; }
    const falta = lista.itens.filter((i) => i.resolver === 'baixar' || i.resolver === 'baixar-todos'); const nome = botParaPreparar(lista) ?? botDoArquivo(fluxo.fsPath, bots) ?? undefined; const bot = nome ? bots[nome] : undefined;
    if (!falta.length || !nome || !bot || !podeGravar(bot) || !(await this.credencial(bot))) return;
    const vez = `${fluxo.fsPath}|${falta.map((i) => i.nome ?? i.tipo).join()}`;
    if (this.jaTrouxe.has(vez)) return;
    this.jaTrouxe.add(vez);
    await this.prepararConversa(nome, { fluxo, semPerguntar: true, todos: falta.some((i) => i.resolver === 'baixar-todos') || undefined });
  }

  // Os roteadores DEV e HMG com chave no cofre, pelo bots.json. Não lê nada do Blip.
  async roteadoresConhecidos(): Promise<{ nome: string; id: string; ambiente: string }[]> {
    const l: { nome: string; id: string; ambiente: string }[] = [];
    for (const { nome, bot } of roteadoresReconhecidos(this.lerBots().bots)) if (podeGravar(bot) && (await this.credencial(bot))) l.push({ nome, id: bot.id, ambiente: this.amb(bot) });
    return l;
  }

  // Os bots DEV e HMG com chave, com os que são roteadores (pelo bots.json) ou parecem ser (pelo nome) primeiro.
  private async escolherRoteador(): Promise<ItemBot | undefined> {
    const { bots } = this.lerBots(); const declarados = roteadoresDoCadastro(bots);
    const itens: { label: string; description: string; item: ItemBot; peso: number }[] = [];
    for (const [nome, bot] of Object.entries(bots)) {
      if (!podeGravar(bot) || !(await this.credencial(bot))) continue;
      const peso = declarados.has(nome) ? 2 : api.pareceRoteador(nome, bot) ? 1 : 0;
      itens.push({ label: nome, description: `${this.amb(bot)}${peso ? ' · roteador' : ''} · ${bot.id}`, item: { tipo: 'bot', nome, bot }, peso });
    }
    if (!itens.length) return this.bot(undefined, 'Roteador', { soGravaveis: true, soComChave: true }); // diz o que falta
    return (await this.interacao.escolher(itens.sort((a, b) => b.peso - a.peso), { placeHolder: 'Qual é o roteador? (DEV ou HMG)' }))?.item;
  }

  // Lê do Blip os serviços de um roteador e o bot de cada um. Só lê; PRD é recusado.
  // quieto: aberto pela extensão, e não pela pessoa; não pergunta, e uma falha só vai para o painel Saída.
  async lerRoteador(alvo?: Alvo, o: { pasta?: string; quieto?: boolean } = {}): Promise<{ nome: string; id: string; raiz: string; servicos: ServicoDoRoteador[] } | undefined> {
    if (!this.confiavel()) return undefined;
    const b = alvo ? await this.bot(alvo, 'Roteador') : await this.escolherRoteador();
    if (!b) return undefined;
    if (!podeGravar(b.bot)) { vscode.window.showErrorMessage(`Blipflow: ${b.nome} é PRD, e abrir um roteador de produção não é permitido.`); return undefined; }
    const cred = o.quieto ? await this.credencial(b.bot) : await this.exigirCredencial(b);
    if (!cred) return undefined;
    const raiz = o.pasta ?? (o.quieto ? this.pastaAberta() : await this.pastaParaGuardar('Onde guardar os fluxos do roteador'));
    if (!raiz) return undefined;
    try {
      const ler = () => servicosDoBot({ bot: b.bot, nome: b.nome, cred, raiz, bots: this.lerBots().bots });
      const { servicos } = await (o.quieto ? ler() : this.comProgresso(`lendo os serviços de ${b.nome}`, ler));
      this.relatar(`abrir pelo roteador ${b.nome}\n${servicos.map((s) => `  ${s.servico}: ${s.titulo || s.id} (${s.id})${s.padrao ? ', padrão' : ''}`).join('\n')}`);
      return { nome: b.nome, id: b.bot.id, raiz, servicos };
    } catch (e) { if (o.quieto) this.relatar(`abrir pelo roteador ${b.nome}\n  ✗ ${(e as Error)?.message ?? e}`); else this.falha(`abrir pelo roteador ${b.nome}`, e); return undefined; }
  }

  // Baixa o rascunho de cada bot, com os Recursos do bot e do roteador. Três por vez; dá para cancelar. Um que falha
  // não para os outros: o painel Saída diz por quê.
  async baixarDoRoteador(r: RoteadorAberto, ids: string[], aoBaixar: (id: string, arquivo: string) => void): Promise<{ baixados: number; falhas: string[] }> {
    const { bots } = this.lerBots(); const roteador = await this.roteadorChamado(r.nome);
    const alvos = Object.entries(bots).filter(([, b], i, l) => ids.includes(b.id) && podeGravar(b) && l.findIndex(([, x]) => x.id === b.id) === i);
    const falhas: string[] = []; let baixados = 0; let cancelou = false;
    const titulo = alvos.length === 1 ? `baixando o fluxo de ${alvos[0][0]}` : `baixando ${alvos.length} fluxos de ${r.nome}`;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Blipflow: ${titulo}`, cancellable: alvos.length > 1 }, async (progresso, sinal) => {
      await aosPoucos(alvos, 3, async ([nome, bot]) => {
        try {
          const cred = await this.credencial(bot);
          if (!cred) throw new Error('sem chave no cofre');
          const p = await prepararDoBot({ bot, nome, cred, roteador, raiz: r.raiz, bots, roteadorFixo: true });
          this.relatar(p.texto);
          aoBaixar(bot.id, p.arquivo);
          baixados++;
        } catch (e) { falhas.push(nome); this.relatar(`baixar ${nome}\n  ✗ ${(e as Error)?.message ?? e}`); }
        progresso.report({ increment: 100 / alvos.length, message: `${baixados + falhas.length} de ${alvos.length}` });
      }, () => (cancelou = sinal.isCancellationRequested));
    });
    this.emissorDoRascunho.fire({});
    const partes = [`${baixados} fluxo${baixados === 1 ? '' : 's'} de ${r.nome} baixado${baixados === 1 ? '' : 's'}`, ...(falhas.length ? [`${falhas.length} não: ${falhas.slice(0, 3).join(', ')}${falhas.length > 3 ? ' e outros' : ''}`] : []), ...(cancelou ? ['o resto foi cancelado'] : [])];
    if (falhas.length) vscode.window.showWarningMessage(`Blipflow: ${partes.join('; ')}.`, 'Ver relatório').then((x) => { if (x) this.saida.show(true); });
    else if (alvos.length > 1) vscode.window.showInformationMessage(`Blipflow: ${partes.join('; ')}.`);
    return { baixados, falhas };
  }

  private async roteadorChamado(nome: string): Promise<RoteadorDoBot> {
    const { bots } = this.lerBots();
    return { nome, bot: bots[nome], cred: bots[nome] ? await this.credencial(bots[nome]) : null };
  }

  // Conferir com o bot: relê o que a pasta preparada de um fluxo tem e diz o que mudou. atualizar: troca só isso.
  // raiz: a pasta do projeto, onde fica conversa-preparada/. Só lê do Blip.
  async conferirPreparo(alvo: string | undefined, o: { raiz: string; atualizar?: boolean }): Promise<ConferenciaComBot | undefined> {
    if (!this.confiavel()) return undefined;
    const b = await this.bot(alvo, 'Bot para conferir a conversa preparada', { soGravaveis: true, soComChave: true });
    if (!b) return undefined;
    const cred = await this.exigirCredencial(b);
    if (!cred) return undefined;
    const { bots } = this.lerBots(); const { raiz, atualizar } = o;
    try {
      const anterior = roteadorDoPreparo(raiz, b.bot);
      const roteador = await this.roteadorDe(b.bot) ?? (anterior ? await this.roteadorChamado(anterior) : null);
      const r = await this.comProgresso(`${atualizar ? 'atualizando' : 'conferindo'} a conversa com ${b.nome}`, () => conferirPreparoDoBot({ bot: b.bot, nome: b.nome, cred, roteador, raiz, bots, atualizar }));
      if (r.fluxoNovo) this.emissorDoRascunho.fire({});
      this.relatar(r.texto);
      return r;
    } catch (e) { this.falha(`conferir conversa ${b.nome}`, e); return undefined; }
  }

  // O fluxo a enviar: sempre numa lista, para a pessoa ver o caminho antes de seguir.
  private async fluxoParaEnviar(): Promise<string | undefined> {
    const opcoes: { label: string; description?: string; caminho?: string }[] = [];
    const daArvore = this.fluxoDaArvore();
    if (daArvore && daArvore.scheme === 'file') opcoes.push({ label: vscode.workspace.asRelativePath(daArvore), description: 'aberto na árvore', caminho: daArvore.fsPath });
    vscode.window.visibleTextEditors.filter((e) => e.document.uri.scheme === 'file' && e.document.uri.toString() !== daArvore?.toString() && (ehFluxo(e.document) || ehAcoesGlobais(e.document.uri.fsPath)))
      .forEach((e) => opcoes.push({ label: vscode.workspace.asRelativePath(e.document.uri), description: 'aberto no editor', caminho: e.document.uri.fsPath }));
    opcoes.push({ label: 'Escolher arquivo…' });
    const e = await this.interacao.escolher(opcoes, { placeHolder: 'Fluxo ou ações globais para gravar no rascunho do bot' });
    if (!e) return undefined;
    return e.caminho ?? (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Fluxo ou ações globais': ['json'] }, openLabel: 'Enviar este arquivo' }))?.[0]?.fsPath;
  }

  // Arquivo aberto com alterações por salvar: o envio usa o que está no disco, então salva antes (perguntando).
  private async salvo(arquivo: string): Promise<boolean> {
    const d = docAberto(vscode.Uri.file(arquivo));
    if (!d || !d.isDirty) return true;
    const ok = 'Salvar e seguir';
    if (await this.interacao.confirmar(`${path.basename(arquivo)} tem alterações por salvar.`, 'O envio usa o arquivo do disco.', ok) !== ok) return false;
    return d.save();
  }

  // O roteador do subbot: o do campo "roteador" do bots.json ou, sem ele, o que está em Abertos e atende este bot. A
  // simulação do push só lê os nomes dos Recursos dele.
  private async roteadorDe(bot: BotCadastro): Promise<RoteadorDoBot | null> {
    const nome = typeof bot.roteador === 'string' && bot.roteador ? bot.roteador : this.roteadorAberto(bot.id);
    if (!nome) return null;
    const r = this.lerBots().bots[nome];
    return { nome, bot: r, cred: r ? await this.credencial(r) : null };
  }

  async push(alvo?: Alvo, o: { fluxo?: string; base?: string } = {}): Promise<{ gravado: boolean; backup?: string } | undefined> {
    if (!this.confiavel()) return undefined;
    const raiz = this.pastaAberta();
    if (!raiz) { avisarSemPasta('gravar no bot usa a pasta aberta para a base do pull e para o backup'); return undefined; }
    const b = await this.bot(alvo, 'Bot onde gravar o rascunho (DEV ou HMG)', { soGravaveis: true, soComChave: true });
    if (!b) return undefined;
    if (!podeGravar(b.bot)) { vscode.window.showErrorMessage(`Blipflow: ${b.nome} é PRD, somente leitura. Nada é gravado em PRD.`); return undefined; }
    const cred = await this.exigirCredencial(b);
    if (!cred) return undefined;
    const fluxo = o.fluxo ?? await this.fluxoParaEnviar();
    if (!fluxo || !(await this.salvo(fluxo))) return undefined;
    if (ehAcoesGlobais(fluxo)) return this.pushGlobais(b, cred, raiz, fluxo, o.base);
    let base = o.base;
    if (!base) {
      const bases = basesDoPull(path.join(raiz, 'fluxos-baixados'), b.bot);
      const e = await this.interacao.escolher([
        ...bases.map((f, i) => ({ label: path.basename(f), description: i === 0 ? 'o pull mais recente deste bot' : undefined, caminho: f as string | undefined })),
        { label: 'Escolher arquivo…', description: 'o arquivo do pull do rascunho sobre o qual o fluxo foi editado', caminho: undefined },
      ], { placeHolder: 'Base: o pull do rascunho sobre o qual o fluxo foi editado (--base)' });
      if (!e) return undefined;
      base = e.caminho ?? (await vscode.window.showOpenDialog({ canSelectMany: false, defaultUri: vscode.Uri.file(path.join(raiz, 'fluxos-baixados')), filters: { 'Fluxo do Builder': ['json'] }, openLabel: 'Usar como base' }))?.[0]?.fsPath;
      if (!base) return undefined;
    }
    if (path.resolve(base) === path.resolve(fluxo)) { vscode.window.showErrorMessage('Blipflow push: a base e o fluxo são o mesmo arquivo. A base é o pull sem as suas alterações.'); return undefined; }
    const dados = { bot: b.bot, nome: b.nome, cred, fluxo, base, roteador: await this.roteadorDe(b.bot), aceitarRascunho: false };
    let sim;
    try {
      try { sim = await this.comProgresso(`simulando o push em ${b.nome}`, () => simularPush(dados)); } catch (e) {
        if ((e as { codigo?: string }).codigo !== 'rascunho-nao-publicado') throw e;
        const ok = 'Seguir mesmo assim';
        const resp = await this.interacao.confirmar(`O rascunho de ${b.nome} tem alterações não publicadas.`,
          'Podem ser de outra pessoa ou suas. Se você gravar, o rascunho passa a ser o seu fluxo e essas alterações só ficam no backup. Combine com a equipe antes.', ok);
        if (resp !== ok) { this.relatar(`push ${b.nome}: cancelado (rascunho com alterações não publicadas). Nada foi gravado.`); return { gravado: false }; }
        dados.aceitarRascunho = true;
        sim = await this.comProgresso(`simulando o push em ${b.nome}`, () => simularPush(dados));
      }
    } catch (e) { this.falha(`push em ${b.nome}`, e); return undefined; }
    this.relatar(sim.texto);
    this.saida.show(true);
    if (sim.r.plano.iguais) { vscode.window.showInformationMessage(`Blipflow: nada a enviar; o fluxo é igual ao rascunho de ${b.nome}.`); return { gravado: false }; }
    const erros = sim.r.conferencia.novos.length;
    const botao = erros ? `Gravar mesmo com ${erros} erro(s) novo(s)` : 'Gravar no rascunho';
    const minutos = this.minutosDeVigia();
    const resp = await this.interacao.confirmar(`Gravar ${path.basename(fluxo)} no rascunho de ${b.nome} (${this.amb(b.bot)})?`, resumoDoPush(b.nome, b.bot, sim.r, minutos), botao);
    if (resp !== botao || !(await this.confirmarNome(b))) { this.relatar(`push ${b.nome}: cancelado. Nada foi gravado.`); return { gravado: false }; }
    try {
      const backupDir = path.join(raiz, 'backups');
      const g = await this.comProgresso(`gravando o rascunho de ${b.nome}`, () => gravarPush({ ...dados, aceitarErros: erros > 0, backupDir }));
      this.relatar(g.texto);
      if (minutos > 0) void this.vigiar(b, cred, backupDir, minutos);
      this.emissorDoRascunho.fire({});
      const vigia = minutos > 0 ? ` O rascunho vai ser relido por ${minutos} min, para avisar se uma aba antiga do Builder gravar por cima.` : '';
      vscode.window.showInformationMessage(`Blipflow: rascunho de ${b.nome} gravado e conferido. Nada foi publicado: recarregue (F5) as abas do Builder deste bot antes de mexer nelas e publique por lá.${vigia}`, 'Ver relatório').then((x) => { if (x) this.saida.show(true); });
      return { gravado: true, backup: g.r.backup };
    } catch (e) { this.falha(`push em ${b.nome}`, e); return { gravado: false }; }
  }

  // push das ações globais: o mesmo caminho do fluxo, com uma confirmação para cada permissão do CLI.
  private async pushGlobais(b: ItemBot, cred: Credencial, raiz: string, arquivo: string, baseDada?: string): Promise<{ gravado: boolean; backup?: string } | undefined> {
    let base = baseDada;
    if (!base) {
      const bases = basesDoPull(path.join(raiz, 'fluxos-baixados'), b.bot, 'acoes-globais').filter((f) => path.resolve(f) !== path.resolve(arquivo));
      if (!bases.length) {
        vscode.window.showWarningMessage(`Blipflow: falta a base. Baixe as ações globais de ${b.nome} (Pull → Ações globais), edite uma cópia do arquivo e envie a cópia. Nada foi gravado.`);
        return { gravado: false };
      }
      const e = await this.interacao.escolher([
        ...bases.map((f, i) => ({ label: path.basename(f), description: i === 0 ? 'o pull mais recente deste bot' : undefined, caminho: f as string | undefined })),
        { label: 'Escolher arquivo…', description: 'o arquivo do pull sobre o qual as ações globais foram editadas', caminho: undefined },
      ], { placeHolder: 'Base: o pull das ações globais sobre o qual o arquivo foi editado (--base)' });
      if (!e) return undefined;
      base = e.caminho ?? (await vscode.window.showOpenDialog({ canSelectMany: false, defaultUri: vscode.Uri.file(path.join(raiz, 'fluxos-baixados')), filters: { 'Ações globais': ['json'] }, openLabel: 'Usar como base' }))?.[0]?.fsPath;
      if (!base) return undefined;
    }
    if (path.resolve(base) === path.resolve(arquivo)) { vscode.window.showErrorMessage('Blipflow push: a base e o arquivo são o mesmo. A base é o pull sem as suas alterações.'); return undefined; }
    const dados = { bot: b.bot, nome: b.nome, cred, arquivo, base };
    let sim;
    try { sim = await this.comProgresso(`simulando o push das ações globais em ${b.nome}`, () => simularPushGlobais(dados)); } catch (e) { this.falha(`push das ações globais em ${b.nome}`, e); return undefined; }
    this.relatar(sim.texto);
    this.saida.show(true);
    const plano = sim.r.plano;
    if (plano.igual) { vscode.window.showInformationMessage(`Blipflow: nada a enviar; as ações globais são iguais às do rascunho de ${b.nome}.`); return { gravado: false }; }
    const cancelar = (motivo: string) => { this.relatar(`push das ações globais em ${b.nome}: cancelado${motivo}. Nada foi gravado.`); return { gravado: false }; };
    if (plano.semConferencia) {
      const ok = 'Sobrescrever';
      const resp = await this.interacao.confirmar(`Não dá para conferir a base das ações globais de ${b.nome}.`,
        `${plano.semConferencia[0].toUpperCase()}${plano.semConferencia.slice(1)}. Se você gravar, o que está lá agora só fica no backup. O mais seguro é baixar de novo e refazer.`, ok);
      if (resp !== ok) return cancelar(' (a base não confere com o rascunho)');
    }
    if (plano.rascunhoNaoPublicado) {
      const ok = 'Seguir mesmo assim';
      const resp = await this.interacao.confirmar(`As ações globais do rascunho de ${b.nome} têm alterações não publicadas.`,
        'Podem ser de outra pessoa ou suas. Se você gravar, o rascunho passa a ser o seu arquivo e essas alterações só ficam no backup. Combine com a equipe antes.', ok);
      if (resp !== ok) return cancelar(' (alterações não publicadas)');
    }
    const segredos = (plano.segredosNovos || []).length;
    const botao = segredos ? `Gravar mesmo com ${segredos} segredo(s) novo(s)` : 'Gravar no rascunho';
    const minutos = this.minutosDeVigia();
    const resp = await this.interacao.confirmar(`Gravar ${path.basename(arquivo)} nas ações globais de ${b.nome} (${this.amb(b.bot)})?`, resumoDoPushGlobais(b.nome, b.bot, plano, minutos), botao);
    if (resp !== botao || !(await this.confirmarNome(b))) return cancelar('');
    try {
      const backupDir = path.join(raiz, 'backups');
      const g = await this.comProgresso(`gravando as ações globais de ${b.nome}`, () => gravarPushGlobais({ ...dados, sobrescrever: !!plano.semConferencia, aceitarRascunho: plano.rascunhoNaoPublicado, aceitarErros: segredos > 0, backupDir }));
      this.relatar(g.texto);
      if (!g.r.gravado) return { gravado: false };
      if (minutos > 0) void this.vigiar(b, cred, backupDir, minutos, 'acoes-globais');
      vscode.window.showInformationMessage(`Blipflow: ações globais de ${b.nome} gravadas no rascunho e conferidas. Nada foi publicado: recarregue (F5) as abas do Builder deste bot antes de mexer nelas e publique por lá.`, 'Conferir', 'Desfazer', 'Ver relatório').then((x) => {
        if (x === 'Conferir') void this.conferirPush(b, { parte: 'acoes-globais' });
        else if (x === 'Desfazer') void this.desfazerPush(b, { parte: 'acoes-globais' });
        else if (x) this.saida.show(true);
      });
      return { gravado: true, backup: g.r.backup ?? undefined };
    } catch (e) { this.falha(`push das ações globais em ${b.nome}`, e); return { gravado: false }; }
  }

  // Qual push conferir ou desfazer: se só uma parte tem registro, ela; com as duas, a pessoa escolhe.
  private async escolherParte(pasta: string, bot: BotCadastro, pedida?: ParteDoPush): Promise<ParteDoPush | undefined> {
    if (pedida) return pedida;
    const partes = partesComPush(pasta, bot);
    if (partes.length < 2) return partes[0] ?? 'fluxo';
    const e = await this.interacao.escolher(partes.map((p, i) => ({ label: p === 'fluxo' ? 'Fluxo' : 'Ações globais', description: i === 0 ? 'o push mais recente' : undefined, valor: p })), { placeHolder: 'De qual push' });
    return e?.valor;
  }

  // ---- depois do push ----
  // Uma aba do Builder aberta antes do push não sabe do envio e, ao salvar, grava o fluxo antigo por cima.
  // A vigia relê o rascunho de tempos em tempos e avisa assim que ele deixa de ser o que foi enviado.
  private minutosDeVigia(): number {
    const v = vscode.workspace.getConfiguration('blipflow').get<number>('push.vigiarMinutos', 10);
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, 120) : 0;
  }

  // A vigia em andamento de um bot (pelo id), para os testes esperarem o fim; undefined se não há.
  vigiaDe(id: string, parte: ParteDoPush = 'fluxo'): Promise<ConferenciaPush | undefined> | undefined { return this.vigias.get(chaveDaVigia(id, parte))?.fim; }

  vigiar(b: ItemBot, cred: Credencial, pasta: string, minutos: number, parte: ParteDoPush = 'fluxo'): Promise<ConferenciaPush | undefined> {
    const chave = chaveDaVigia(b.bot.id, parte);
    const rotulo = parte === 'fluxo' ? b.nome : `${b.nome} (ações globais)`;
    this.vigias.get(chave)?.parar();
    const ate = new Date(Date.now() + minutos * 60000);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ativa = true; let falhas = 0;
    let terminar!: (c?: ConferenciaPush) => void;
    const fim = new Promise<ConferenciaPush | undefined>((r) => { terminar = r; });
    const encerrar = (c?: ConferenciaPush) => {
      if (!ativa) return;
      ativa = false; clearTimeout(timer);
      if (this.vigias.get(chave)?.fim === fim) this.vigias.delete(chave);
      this.atualizarBarra();
      terminar(c);
    };
    const rodada = async () => {
      if (!ativa) return;
      let c: ConferenciaPush | undefined;
      try { c = (await conferirPushDoBot({ bot: b.bot, nome: b.nome, cred, pasta, parte })).c; falhas = 0; } catch (e) {
        if (++falhas >= 3) { this.falha(`vigia do rascunho de ${rotulo} (parada depois de 3 falhas seguidas)`, e); encerrar(); return; }
      }
      if (!ativa) return;
      // O indicador da barra é o do fluxo.
      if (c && parte === 'fluxo') this.emissorDoRascunho.fire({ leitura: { bot: b.bot, pasta, c } });
      if (c && c.estado !== 'confere') {
        encerrar(c);
        if (c.estado !== 'sem-registro') this.avisarPush(b, c);
        return;
      }
      if (Date.now() + this.intervaloDaVigiaMs > ate.getTime()) {
        this.relatar(`vigia do rascunho de ${rotulo}: terminou em ${minutos} min; o rascunho continua igual ao que foi enviado.`);
        encerrar(c);
        return;
      }
      timer = setTimeout(rodada, this.intervaloDaVigiaMs);
    };
    this.vigias.set(chave, { nome: rotulo, ate, parar: () => encerrar(), fim });
    this.atualizarBarra();
    timer = setTimeout(rodada, this.intervaloDaVigiaMs);
    return fim;
  }

  pararVigia(): number {
    const n = this.vigias.size;
    [...this.vigias.values()].forEach((v) => v.parar());
    if (n) this.relatar(`vigia do rascunho parada (${n} bot(s)).`);
    return n;
  }

  private atualizarBarra(): void {
    const v = [...this.vigias.values()];
    vscode.commands.executeCommand('setContext', 'blipflow.vigiando', v.length > 0);
    this.emissorDoRascunho.fire({});
    if (!v.length) { this.barra?.hide(); return; }
    if (!this.barra) {
      this.barra = vscode.window.createStatusBarItem('blipflow.vigia', vscode.StatusBarAlignment.Left, 50);
      this.barra.name = 'Blipflow: vigia do rascunho';
      this.barra.command = 'blipflow.pararVigia';
    }
    this.barra.text = `$(eye) Blipflow: vigiando ${v.length === 1 ? `o rascunho de ${v[0].nome}` : `${v.length} rascunhos`}`;
    this.barra.tooltip = `Relê o rascunho a cada ${Math.round(this.intervaloDaVigiaMs / 1000)} s e avisa se uma aba antiga do Builder gravar por cima do push.\n${v.map((x) => `${x.nome}: até ${x.ate.toLocaleTimeString()}`).join('\n')}\nClique para parar.`;
    this.barra.show();
  }

  // O aviso quando o rascunho deixou de ser o enviado, com o caminho para ver e para reenviar.
  private avisarPush(b: ItemBot, c: ConferenciaPush): void {
    this.relatar(`conferir-push ${b.nome}\n${api.relatorioUltimoPush(c, { nome: b.nome })}`);
    const msg = avisoDoPush(b.nome, c);
    if (!msg) return;
    const botoes = c.estado === 'desfeito' && c.parte === 'fluxo' ? ['Ver diferenças', 'Reenviar', 'Ver relatório'] : ['Ver diferenças', 'Ver relatório'];
    vscode.window.showWarningMessage(msg, ...botoes).then(async (x) => {
      try {
        if (x === 'Ver relatório') this.saida.show(true);
        else if (x === 'Ver diferenças') await this.verDiferencasDoPush(b, c);
        else if (x === 'Reenviar') await this.reenviarPush(b, c);
      } catch (e) { this.falha(`push de ${b.nome}`, e); }
    });
  }

  // O mesmo push de novo, com simulação e confirmação, tendo o rascunho relido como base.
  reenviarPush(b: ItemBot, c: ConferenciaPush): Promise<{ gravado: boolean; backup?: string } | undefined> {
    return this.push(b, { fluxo: c.caminhoEnviado, base: gravarRascunhoRelido(c) });
  }

  async verDiferencasDoPush(b: ItemBot, c: ConferenciaPush): Promise<string | undefined> {
    if (!c.caminhoEnviado || c.atual === undefined) return undefined;
    const relido = gravarRascunhoRelido(c);
    await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(c.caminhoEnviado), vscode.Uri.file(relido), `${b.nome}: ${c.referencia === 'pull' ? 'último pull' : 'enviado'} ↔ rascunho agora`);
    return relido;
  }

  // Comando "Conferir o último push": uma leitura agora, com o mesmo relatório do conferir-push do CLI.
  async conferirPush(alvo?: Alvo, o: { parte?: ParteDoPush } = {}): Promise<ConferenciaPush | undefined> {
    if (!this.confiavel()) return undefined;
    const raiz = this.pastaAberta();
    if (!raiz) { avisarSemPasta('o registro do último push fica em backups/, na pasta aberta'); return undefined; }
    const b = await this.bot(alvo, 'Bot para conferir o último push', { soComChave: true });
    if (!b) return undefined;
    const cred = await this.exigirCredencial(b);
    if (!cred) return undefined;
    const pasta = path.join(raiz, 'backups');
    const parte = await this.escolherParte(pasta, b.bot, o.parte);
    if (!parte) return undefined;
    const oQue = parte === 'fluxo' ? 'o rascunho' : 'o rascunho das ações globais';
    try {
      const r = await this.comProgresso(`conferindo ${oQue} de ${b.nome}`, () => conferirPushDoBot({ bot: b.bot, nome: b.nome, cred, pasta, parte }));
      // A barra de status mostra o mesmo que o aviso, sem esperar a próxima leitura dela.
      if (parte === 'fluxo') this.emissorDoRascunho.fire({ leitura: { bot: b.bot, pasta, c: r.c } });
      if (r.c.estado === 'confere' || r.c.estado === 'sem-registro') {
        this.relatar(`conferir-push ${b.nome}\n${r.texto}`);
        vscode.window.showInformationMessage(r.c.estado === 'confere'
          ? `Blipflow: ${oQue} de ${b.nome} continua igual ao último push (${r.c.registro?.data}).`
          : `Blipflow: nenhum push registrado em backups/ para ${b.nome}.`);
      } else this.avisarPush(b, r.c);
      return r.c;
    } catch (e) { this.falha(`conferir o push de ${b.nome}`, e); return undefined; }
  }

  // Comando "Desfazer o último push": o rascunho do fluxo volta à cópia de antes do último push registrado em
  // backups/, com simulação, confirmação e a vigia de sempre. Recusa se alguém mexeu no rascunho depois.
  async desfazerPush(alvo?: Alvo, o: { parte?: ParteDoPush } = {}): Promise<{ estado: EstadoDesfazer; gravado: boolean; backup?: string } | undefined> {
    if (!this.confiavel()) return undefined;
    const raiz = this.pastaAberta();
    if (!raiz) { avisarSemPasta('a cópia de antes do último push fica em backups/, na pasta aberta'); return undefined; }
    const b = await this.bot(alvo, 'Bot para desfazer o último push (DEV ou HMG)', { soGravaveis: true, soComChave: true });
    if (!b) return undefined;
    if (!podeGravar(b.bot)) { vscode.window.showErrorMessage(`Blipflow: ${b.nome} é PRD, somente leitura. Nada é gravado em PRD.`); return undefined; }
    const cred = await this.exigirCredencial(b);
    if (!cred) return undefined;
    const pasta = path.join(raiz, 'backups');
    const parte = await this.escolherParte(pasta, b.bot, o.parte);
    if (!parte) return undefined;
    const dados = { bot: b.bot, nome: b.nome, cred, pasta, parte };
    const oQue = `desfazer o push em ${b.nome}`;
    const recusar = (r: ResultadoDesfazer, texto: string) => {
      this.relatar(texto);
      const grave = r.estado === 'mudou-depois' || r.estado === 'sem-antes';
      (grave ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(avisoDoDesfazer(b.nome, r) as string, 'Ver relatório').then((x) => { if (x) this.saida.show(true); });
      return { estado: r.estado, gravado: false };
    };
    try {
      const sim = await this.comProgresso(`simulando a volta do push em ${b.nome}`, () => simularDesfazer(dados));
      if (sim.r.estado !== 'pronto') return recusar(sim.r, sim.texto);
      this.relatar(sim.texto);
      this.saida.show(true);
      const minutos = this.minutosDeVigia();
      const botao = 'Desfazer o push';
      const resp = await this.interacao.confirmar(`Desfazer o último push ${parte === 'fluxo' ? 'no rascunho' : 'nas ações globais'} de ${b.nome} (${this.amb(b.bot)})?`, resumoDoDesfazer(b.nome, b.bot, sim.r, minutos), botao);
      if (resp !== botao || !(await this.confirmarNome(b))) { this.relatar(`desfazer-push ${b.nome}: cancelado. Nada foi gravado.`); return { estado: sim.r.estado, gravado: false }; }
      const g = await this.comProgresso(`desfazendo o push em ${b.nome}`, () => gravarDesfazer(dados));
      // Alguém pode ter mexido enquanto a pergunta estava na tela.
      if (!g.r.gravado) return recusar(g.r, g.texto);
      this.relatar(g.texto);
      if (minutos > 0) void this.vigiar(b, cred, pasta, minutos, parte);
      this.emissorDoRascunho.fire({});
      vscode.window.showInformationMessage(`Blipflow: push desfeito; o rascunho de ${b.nome} voltou ao que era antes dele. Nada foi publicado: recarregue (F5) as abas do Builder deste bot antes de mexer nelas.`, 'Ver relatório').then((x) => { if (x) this.saida.show(true); });
      return { estado: g.r.estado, gravado: true, backup: g.r.backup };
    } catch (e) { this.falha(oQue, e); return undefined; }
  }

  async recursosPush(alvo?: Alvo, o: { pasta?: string } = {}): Promise<{ gravado: boolean; backup?: string | null } | undefined> {
    if (!this.confiavel()) return undefined;
    const raiz = this.pastaAberta();
    if (!raiz) { avisarSemPasta('gravar no bot usa a pasta aberta para o backup'); return undefined; }
    const b = await this.bot(alvo, 'Bot onde gravar os Recursos (DEV ou HMG)', { soGravaveis: true, soComChave: true });
    if (!b) return undefined;
    if (!podeGravar(b.bot)) { vscode.window.showErrorMessage(`Blipflow: ${b.nome} é PRD, somente leitura. Nada é gravado em PRD.`); return undefined; }
    const cred = await this.exigirCredencial(b);
    if (!cred) return undefined;
    let pasta = o.pasta;
    if (!pasta) {
      const dir = path.join(raiz, 'recursos-baixados');
      const doBot = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith(`${b.bot.id}_`)).sort().reverse().map((f) => path.join(dir, f)) : [];
      const e = await this.interacao.escolher([
        ...doBot.map((f) => ({ label: path.basename(f), description: 'de um recursos pull deste bot', caminho: f as string | undefined })),
        { label: 'Escolher pasta…', description: 'uma pasta com <nome>.txt e <nome>.json', caminho: undefined },
      ], { placeHolder: 'Pasta de Recursos para enviar' });
      if (!e) return undefined;
      pasta = e.caminho ?? (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Enviar esta pasta' }))?.[0]?.fsPath;
      if (!pasta) return undefined;
    }
    const dados = { bot: b.bot, nome: b.nome, cred, pasta };
    let sim;
    try { sim = await this.comProgresso(`simulando o envio de Recursos para ${b.nome}`, () => simularRecursos(dados)); } catch (e) { this.falha(`recursos push em ${b.nome}`, e); return undefined; }
    this.relatar(sim.texto);
    this.saida.show(true);
    if (!sim.r.plano.aGravar.length) { vscode.window.showInformationMessage(`Blipflow: nada a enviar; a pasta é igual aos Recursos de ${b.nome}.`); return { gravado: false }; }
    const semConf = sim.r.plano.semConferencia.length;
    const botao = semConf ? `Gravar e sobrescrever ${semConf} não conferido(s)` : 'Gravar os Recursos';
    const resp = await this.interacao.confirmar(`Gravar ${sim.r.plano.aGravar.length} Recurso(s) em ${b.nome} (${this.amb(b.bot)})?`, resumoDosRecursos(b.nome, b.bot, sim.r.plano), botao);
    if (resp !== botao || !(await this.confirmarNome(b))) { this.relatar(`recursos push ${b.nome}: cancelado. Nada foi gravado.`); return { gravado: false }; }
    try {
      const g = await this.comProgresso(`gravando os Recursos de ${b.nome}`, () => gravarRecursos({ ...dados, sobrescrever: semConf > 0, backupDir: path.join(raiz, 'backups') }));
      this.relatar(g.texto);
      vscode.window.showInformationMessage(`Blipflow: ${g.r.plano.aGravar.length} Recurso(s) gravados em ${b.nome} e conferidos.`, 'Ver relatório').then((x) => { if (x) this.saida.show(true); });
      return { gravado: true, backup: g.r.backup };
    } catch (e) { this.falha(`recursos push em ${b.nome}`, e); return { gravado: false }; }
  }
}
