// O blipflow (../src/api.js do repositório) com os tipos das partes que a extensão usa.
// O contrato está em docs/referencia/api.md; esta é a única porta de entrada para a lógica do blipflow.

export type Caminho = (string | number)[];
export type Nivel = 'erro' | 'aviso';

export interface Posicao { linha: number | null; coluna: number | null; fimLinha: number | null; fimColuna: number | null }

export interface Achado extends Posicao {
  origem: 'validar' | 'lint-fluxo';
  nivel: Nivel;
  regra: string;
  msg: string;
  bloco: string | null;
  blocoId: string | null;
  caminho: Caminho;
  acao?: string | null;
  acaoId?: string | null;
  tipo?: string;
  script?: { linha: number; coluna: number; comprimento: number };
}

export interface AchadoScript { regra: string; nivel: Nivel; linha: number; coluna: number; comprimento: number; msg: string }

export interface EntradaTexto { texto: string; arquivo?: string }
export type EntradaFluxo = string | EntradaTexto;

// Simulação de conversa (src/conversa.js). Os eventos de um passo:
export type EventoConversa =
  | { tipo: 'mensagem'; formato: string; texto: string; opcoes?: string[]; visual?: Record<string, unknown> }
  | { tipo: 'entrada'; resposta: string; variavel: string | null; entradaTipo?: string; intencao?: string }
  | { tipo: 'acao'; acao: string; titulo: string; detalhe?: string; erro?: string; pulada?: boolean; respostaHttp?: number | null; requisicao?: RequisicaoHttp; falhaSimulada?: boolean }
  | { tipo: 'saida'; para: string | null; titulo?: string; como: string; indice: number };
// A requisição de uma ação ProcessHttp; uri é a do fluxo, com as {{variáveis}} e sem segredo.
export interface RequisicaoHttp { titulo: string; metodo: string; uri: string }
export interface PassoConversa { n: number; id: string; titulo: string; eventos: EventoConversa[]; aguardando?: boolean; tempoDeEspera?: number; duvidas?: string[] }
export interface FimConversa { motivo: string; bloco: string | null; id: string | null; texto: string }
export interface ResultadoConversa { passos: PassoConversa[]; fim: FimConversa; variaveis: Record<string, string>; respostasUsadas: number; respostasSobrando: string[]; avisos: string[]; ok: boolean; duvidas?: string[]; listas?: string[]; recursosAusentes?: RecursosAusentes; redirecionamento?: Redirecionamento }
// Para onde a conversa foi. modelo: o endereço como está no fluxo; contexto: a mensagem que vai junto, ou null.
export interface Redirecionamento { endereco: string; modelo: string; contexto: string | null }
// Quem está do outro lado (src/destinos.js). arquivo: o fluxo do preparo dele.
export interface DestinoDoFluxo {
  endereco: string; papel: 'servico' | 'roteador'; estado: 'preparado' | 'sem-preparo' | 'sem-bot' | 'bot-desconhecido' | 'nao-existe' | 'sem-lista' | 'dinamico';
  bot: { nome: string; id: string | null; ambiente: Ambiente | null } | null; sugestao: string | null; arquivo: string | null; pasta: string | null;
}
// opcoes serve para abrir a conversa com o destino; senha e token vão como "(oculto)".
// volta: como continuar o bot de onde a conversa saiu. Tem os valores como são: só fica na memória.
export type VoltaAoBot = Record<string, unknown>;
export interface ConversaDoDestino { destino: DestinoDoFluxo; contexto: string | null; leva: boolean; suposto: boolean; volta: VoltaAoBot | null; opcoes: Pick<OpcoesConversa, 'respostas' | 'variaveis' | 'contato' | 'estado'> }
// Por que faltou um Recurso na conversa (src/recurso-ausente.js). Só nomes: nenhum valor de Recurso vem aqui.
export interface RecursoAusente {
  nome: string; causa: 'sem-pasta' | 'grafia' | 'arquivo' | 'parecido' | 'campo' | 'ausente'; sugestao: string | null; arquivo: string | null; campo: string | null;
  procurado: boolean; parou: boolean; externo: boolean; usos: { bloco: string; blocoId: string | null; acao: string | null }[];
}
export interface PastaComRecursos { pasta: string; bot: string | null; id: string | null; data: string | null; tem: string[] }
export interface BotDoFluxo { nome: string; id: string; ambiente: Ambiente | null; papel: 'bot' | 'roteador' }
export interface RecursosAusentes {
  faltam: RecursoAusente[]; usados: number; tinha: { total: number; doFluxo: number }; pastas: string[]; procuradas: string[]; escritos: number;
  outras: PastaComRecursos[]; bots: BotDoFluxo[]; dica: string | null;
}
// Pasta, Recursos escritos no roteiro, ou uma lista deles (vale o primeiro que tem o nome).
export type FonteDeRecursos = string | Record<string, unknown> | (string | Record<string, unknown>)[];
export interface OrigemRecursos { procuradas?: string[]; raiz?: string; bots?: Record<string, unknown> }
export type EventoPasso =
  | { tipo: 'passo'; passo: PassoConversa; variaveis: Record<string, string>; respostasUsadas: number; avisos: string[] }
  | { tipo: 'fim'; fim: FimConversa; resultado: ResultadoConversa };
export interface OpcoesConversa {
  // Continua uma conversa parada, ou um bot a que a conversa voltou.
  estado?: VoltaAoBot;
  respostas?: string[]; variaveis?: Record<string, unknown>; recursos?: FonteDeRecursos; origemRecursos?: OrigemRecursos;
  http?: string | unknown[]; inicio?: string; maxPassos?: number;
  // O arquivo das ações globais, elas mesmas ou false (desligadas); sem o campo, as do envelope do fluxo.
  acoesGlobais?: FonteDeGlobais;
  // O que a conversa lê e não se baixa do bot: dados do contato, config.* e secret.* fictícios. bot: para application.*.
  contato?: Record<string, unknown>; config?: Record<string, unknown>; segredos?: Record<string, unknown>; bot?: { id: string } | null;
  // O relógio e o sorteio de calendar.* e random.*.
  agora?: () => Date; sorteio?: () => number;
}
export type FonteDeGlobais = string | false | Record<string, unknown>;
// O que o fluxo precisa para a conversa (src/preparar-conversa.js). Só nomes: nenhum valor vem aqui.
export interface ItemQueFalta {
  tipo: string; marca: 'para' | 'vazio' | 'nao-faz'; nome: string | null; texto: string; resolver: 'baixar' | 'baixar-todos' | 'informar' | 'corrigir' | null;
  usos: { bloco: string; blocoId: string | null; acao: string | null }[];
  // Onde preencher, na pasta preparada. caminho null: o item ainda não está no arquivo (completarInformados o põe lá).
  preencher: { arquivo: string; caminho: Caminho | null } | null;
}
// Os dois arquivos que a pessoa preenche (src/informados.js). reais: itens com cara de dado de verdade, só o tipo.
export interface UsoDosInformados { existe: { http: boolean; valores: boolean }; semUso: { arquivo: string; nome: string }[]; reais: { arquivo: string; nome: string; tipos: string[] }[] }
export interface AchadoInformado { nivel: 'erro' | 'aviso' | 'info'; msg: string; caminho: Caminho; linha: number; coluna: number; fimLinha: number; fimColuna: number }
export interface ItemHttp { titulo?: string; uri?: string; metodo?: string; pendente?: boolean; falhar?: boolean; status?: number | string; corpo?: unknown; sequencia?: { falhar?: boolean; status?: number | string; corpo?: unknown }[] }
export type EscolhaHttp = { status: number; corpo: unknown } | { falhar: boolean };
export interface GlobaisDaConversa { estado: 'escolhidas' | 'envelope' | 'ao-lado' | 'preparada' | 'nenhuma' | 'ausentes' | 'desconhecidas' | 'desligadas'; arquivo: string | null; acoes: number }
// Um serviço de um roteador e o bot que o atende (src/servicos-do-roteador.js).
export interface ServicoDoRoteador { servico: string; id: string; titulo: string; padrao: boolean }
export interface RoteadorPreparado { nome: string; id: string | null; ambiente: Ambiente | null; contexto: boolean; suposto: boolean; lido: boolean }
export interface ListaDeFaltas {
  itens: ItemQueFalta[]; param: number; vazios: number; naoFaz: number; recursos: { usados: number; tem: number; ocultos: string[] }; diferentes: string[];
  globais: GlobaisDaConversa; bots: BotDoFluxo[]; problemas: string[];
  preparada: { pasta: string; bot: { nome: string | null; id: string; ambiente: Ambiente }; roteador: RoteadorPreparado | null; data: string; falhas: string[] } | null;
  informados: UsoDosInformados | null;
  // A última conferência com o bot (conferirComBot): quando, e o que estava diferente do que há na pasta.
  conferido: { data: string; mudancas: MudancaNoBot[] } | null;
  destinos: (DestinoDoFluxo & { titulo: string })[];
}
// O que mudou, surgiu ou saiu no bot ou no roteador desde o preparo. desde: o fluxo é o da pessoa, comparado com o último pull ou push.
export interface MudancaNoBot { parte: 'fluxo' | 'acoes-globais' | 'configuracao' | 'recurso'; nome: string | null; de: 'bot' | 'roteador'; situacao: 'mudou' | 'surgiu' | 'saiu'; soSegredo: boolean; desde?: { referencia: 'push' | 'pull'; data: string } }
export interface ConferenciaComBot { pasta: string; arquivo: string | null; mudancas: MudancaNoBot[]; atualizado: boolean; fluxoNovo: string | null; falhas: string[]; avisos: string[]; mantidos: string[]; lista: ListaDeFaltas; [k: string]: unknown }
// Com valores: não é para mostrar. opcoesDasFontes tira daqui o que simularConversa recebe.
export interface FontesDaConversa extends Pick<OpcoesConversa, 'recursos' | 'acoesGlobais' | 'variaveis' | 'contato' | 'config' | 'segredos' | 'bot'> { http: ItemHttp[]; globais: GlobaisDaConversa; bots: BotDoFluxo[]; problemas: string[]; informados: { bruto: { http: ItemHttp[] } } | null }
export interface OpcoesDasFontes { recursos?: FonteDeRecursos; acoesGlobais?: FonteDeGlobais; raiz?: string; bots?: Record<string, BotCadastro>; bot?: string; automatico?: boolean; variaveis?: Record<string, unknown>; contato?: Record<string, unknown>; config?: Record<string, unknown>; segredos?: Record<string, unknown>; http?: string | unknown[] }
// De onde vêm os Recursos que o bot não tem (src/achar-roteador.js). Só nomes.
export interface OutroBot { nome: string; bot?: BotCadastro; client?: Cliente; erro?: string }
export interface ProcuraDeRecursos { nomes: string[]; semDono: string[]; lidos: number; naoLidos: { nome: string; motivo: string }[]; achados: { nome: string; id: string; ambiente: Ambiente; tem: string[] }[]; escolhido: string | null; trocou: boolean }
export interface ConversaPreparada {
  procura?: ProcuraDeRecursos | null;
  pasta: string; arquivo: string; fluxoBaixado: boolean; lista: ListaDeFaltas; mantidos: string[]; avisos: string[];
  preparo: { ausentes: { nome: string; motivo: string; baixar: boolean }[]; roteador: RoteadorPreparado | null; [k: string]: unknown };
}
export interface Verificacao { ok: boolean; texto: string }
// respostas: as que rodaram, com a abertura ("oi") no começo quando ela foi acrescentada.
export interface CenarioRodado { nome: string; respostas: string[]; abertura: string | null; aberturaAutomatica: boolean; resultado: ResultadoConversa; verificacoes: Verificacao[]; ok: boolean }
export interface ResultadoRoteiro { fluxo: string; cenarios: CenarioRodado[]; ok: boolean; cobertura: Cobertura }
// Cobertura dos roteiros (src/cobertura.js). fora: por que não conta (null: conta); cenarios: os nomes dos que passaram ali.
export type ForaDaCobertura = 'redireciona' | 'sem-caminho' | null;
export interface SaidaCoberta { tipo: 'condicao' | 'padrao'; indice: number; condicao: string | null; destinoId: string | null; destino: string | null; coberta: boolean; fora: ForaDaCobertura; cenarios: string[] }
export interface BlocoCoberto { id: string; titulo: string; coberto: boolean; fora: ForaDaCobertura; cenarios: string[]; saidas: SaidaCoberta[] }
export interface Cobertura {
  blocos: BlocoCoberto[]; cenarios: number;
  totais: { blocos: number; blocosCobertos: number; saidas: number; saidasCobertas: number };
  porcentagem: { blocos: number; saidas: number };
}
export interface CoberturaDosRoteiros { cobertura: Cobertura; roteiros: { arquivo: string; resultado?: ResultadoRoteiro; erro?: string }[] }
// A conversa simulada como cenário de um roteiro (src/cenario.js).
export interface CenarioNovo { nome: string; respostas: string[]; esperado: { caminho: string[]; fim: string; variaveis?: Record<string, string>; [k: string]: unknown }; [k: string]: unknown }
export interface PlanoCenario {
  arquivo: string; novo: boolean; antes: string | null; depois: string; cenario: CenarioNovo; indice: number; nome: string;
  pessoais: { onde: string; tipo: string; troca: string | null }[]; segredos: string[]; fora: { nome: string; motivo: string }[];
  avisos: string[]; verificacoes: Verificacao[]; problemas: string[]; ok: boolean;
  // usaPreparada: o cenário aponta para conversa-preparada/, que fica fora do Git; copias: o que vai para junto do roteiro.
  usaPreparada: boolean; copias: { arquivo: string; recursos: string[] | null; gravar: boolean }[];
}

// Comparação (src/diff.js).
export interface Mudanca { partes: (string | number)[]; antes: unknown; depois: unknown }
export interface BlocoAlterado { id: string; titulo: string; tituloAntes: string; campos: string[]; mudancas: Mudanca[]; maisCampos: boolean }
export interface ResultadoDiff { adicionados: { id: string; titulo: string }[]; removidos: { id: string; titulo: string }[]; alterados: BlocoAlterado[]; iguais: boolean }
// Conflitos do merge e as escolhas da equipe (src/merge.js e src/escolhas-merge.js).
export interface OpcaoMerge { lado: string; valor?: unknown; existe?: false }
export type EscolhaMerge = string | { valor: unknown };
export interface Conflito { caminho: string; bloco: string; base: unknown; ours: unknown; theirs: unknown }
export interface ConflitoMerge extends Conflito {
  n: number; blocoId: string; onde: string; partes: string[]; caminhos: string[]; itens?: Record<string, string>; opcoes: OpcaoMerge[]; semMudanca: string[];
  escolha: EscolhaMerge | null; vale: string | null; vencida?: boolean; escolhaAnterior?: EscolhaMerge;
}
export interface DocumentoEscolhas { base?: string | null; copias?: string[]; saida?: string | null; conflitos: { n: number; bloco: string; onde: string; caminho: string; opcoes: OpcaoMerge[]; escolha: EscolhaMerge | null }[] }
export interface ResultadoMerge {
  fluxo: Record<string, any>; conflitos: ConflitoMerge[]; pendentes: number; documento: DocumentoEscolhas;
  avisos: { bloco: string; blocoId: string; onde: string; caminho: string; itens: { item: string; copia: string | null }[] }[];
}

// A conversa de cada cenário antes e depois da mudança (src/comparar-conversas.js).
export interface Fala { de: 'bot' | 'pessoa'; texto: string; opcoes: string[]; formato: string; bloco: string; id: string }
export interface LinhaComparada { sinal: '=' | '~' | '-' | '+'; antes: Fala | null; depois: Fala | null }
export interface MensagemMudada { tipo: 'trocada' | 'saiu' | 'entrou'; bloco: string; id: string; antes: Fala | null; depois: Fala | null }
export interface ValorMudado { nome: string; antes: string | null; depois: string | null }
export interface LadoComparado { ok: boolean; respostas: string[]; abertura: string | null; fim: FimConversa; falhas: string[] }
export interface CenarioComparado {
  roteiro: string; nome: string; mudou: boolean; mensagens: MensagemMudada[]; caminho: { antes: string[]; depois: string[] } | null;
  variaveis: ValorMudado[]; contato: ValorMudado[]; fim: { antes: FimConversa; depois: FimConversa } | null; avisos: { novos: string[]; sumiram: string[] };
  roteiroDiz: 'passa-nos-dois' | 'passou-a-falhar' | 'passou-a-passar' | 'falha-nos-dois'; antes: LadoComparado; depois: LadoComparado; linhas: LinhaComparada[];
}
export interface ComparacaoDeConversas {
  antes: string; depois: string; roteiros: string[]; cenarios: CenarioComparado[]; mensagens: (MensagemMudada & { cenarios: number[] })[];
  blocosSemCenario: { tipo: 'alterado' | 'novo' | 'removido' | 'recriado'; id: string; titulo: string }[]; notas: string[]; erros: { arquivo: string; erro: string }[];
  totais: { cenarios: number; mudaram: number; semAviso: number; passaramAFalhar: number }; iguais: boolean;
}

// Biblioteca de funções guardada no projeto (src/biblioteca.js).
export interface FuncaoBiblioteca { chave: string; descricao: string; entradas: string[]; funcao: string | null; arquivo: string; caminho: string; indice: number }
export interface ProblemaBiblioteca { nivel: Nivel; msg: string; caminho: Caminho | null; chave: string | null; arquivo: string | null }
export interface LadoDaComparacao { nome: string; bot: BotCadastro; client: Cliente; roteador: Roteador | null }
export interface ComparacaoDeBots { iguais: boolean; falhas: string[] }
export interface ResultadoProcura { total: number; falhas: number }
export interface ResultadoBiblioteca { pasta: string; descricao: string; v2: boolean; funcoes: (FuncaoBiblioteca & { linhas: number; achados: AchadoScript[]; erros: number; avisos: number })[]; problemas: ProblemaBiblioteca[]; erros: number; avisos: number }

// Conexão com o Blip (src/client.js, doctor.js, push.js, backup.js, recursos.js).
export type Ambiente = 'dev' | 'hmg' | 'prd';
export interface BotCadastro { id: string; ambiente: Ambiente; authEnv?: string; [k: string]: unknown }
export interface Cliente {
  url: string; bot: BotCadastro; permitirEscrita: boolean;
  criarBotSimulado(o: { nome: string; ambiente: Ambiente }): Promise<{ nome: string; id: string; ambiente: Ambiente; authEnv?: string; chave: string }>;
}
export interface ItemDoctor { secao: string; nivel: 'ok' | 'erro' | 'aviso' | 'info'; texto: string }
export interface ResultadoDoctor { itens: ItemDoctor[]; ok: number; erros: number; avisos: number }
export interface ErroDoFluxo { origem: string; regra: string; chave: string; texto: string }
export interface Conferencia { novos: ErroDoFluxo[]; existentes: number; corrigidos: number }
// Variáveis e Recursos que o fluxo usa e ninguém define (src/definicoes.js); no push, só na simulação.
export interface OpcoesNomes { recursos?: string; pasta?: string }
export interface NomeSemDefinicao { regra: string; nome: string; sugestao: string | null; bloco: string; blocoId: string; texto: string }
export interface ConferenciaNomes { novos: NomeSemDefinicao[]; existentes: number; falhas: string[] }
export interface Roteador { nome: string; client?: Cliente; erro?: string }
export interface ResultadoPush { gravado: boolean; plano: ResultadoDiff; conferencia: Conferencia; nomes?: ConferenciaNomes; backup?: string; registro?: string }
// push --parte acoes-globais (src/acoes-globais.js)
export interface AcaoGlobal { onde: string; chave: string; titulo: string }
export interface PlanoGlobais {
  igual: boolean; ausente: string | null; campos: string[]; semConferencia: string | null; rascunhoNaoPublicado: boolean; segredosNovos?: string[];
  acoes: { adicionadas: AcaoGlobal[]; removidas: AcaoGlobal[]; alteradas: AcaoGlobal[] } | null;
}
export interface ResultadoGlobais { gravado: boolean; plano: PlanoGlobais; backup?: string | null; registro?: string }
// Depois do push (src/ultimo-push.js): o rascunho ainda é o que foi enviado?
export type ParteDoPush = 'fluxo' | 'acoes-globais';
export interface RegistroPush { bot: string; parte: ParteDoPush; data: string; hash: string; enviado: string; backup: string | null; desfaz?: string }
export interface RegistroPull { bot: string; parte: ParteDoPush; data: string; hash: string; baixado: string }
export interface Referencia { referencia: 'push' | 'pull'; registro: RegistroPush | RegistroPull; arquivo: string }
export interface ItemPush { partes: (string | number)[]; bloco: string | null; campo: string }
export type EstadoPush = 'sem-registro' | 'confere' | 'desfeito' | 'mudou';
export interface ConferenciaPush {
  estado: EstadoPush; bot: string; parte: ParteDoPush; pasta: string;
  desfeitas?: ItemPush[]; alteradas?: ItemPush[]; outras?: ItemPush[]; mantidas?: number; semAntes?: boolean;
  // referencia: com o que o rascunho foi comparado, o último push ou o último pull (conferirReferencia).
  referencia?: 'push' | 'pull';
  registro?: RegistroPush | RegistroPull; arquivo?: string; caminhoEnviado?: string; caminhoBackup?: string | null; atual?: unknown;
}
// A volta do último push (src/desfazer-push.js). Só "pronto" grava; plano e conferencia vêm com ele.
export type EstadoDesfazer = 'sem-registro' | 'ja-e-volta' | 'sem-antes' | 'ja-desfeito' | 'mudou-depois' | 'pronto';
export interface ResultadoDesfazer {
  estado: EstadoDesfazer; gravado: boolean; bot: string; parte: ParteDoPush; pasta: string;
  registro?: RegistroPush; caminhoEnviado?: string; caminhoBackup?: string | null; motivo?: 'sumiu' | 'nao-havia';
  desfeitas?: ItemPush[]; alteradas?: ItemPush[]; outras?: ItemPush[]; mantidas?: number;
  publicado?: boolean | null; plano?: ResultadoDiff | PlanoGlobais; conferencia?: Conferencia; backup?: string; registroDaVolta?: string;
}
export interface ItemRecurso { nome: string; arquivo: string; tipo: string; acao: 'novo' | 'alterado' | 'igual'; semConferencia?: string; bytesAntes?: number; bytesDepois: number }
export interface PlanoRecursos { itens: ItemRecurso[]; baseUsada: boolean; baseDeOutroBot: string | null; aGravar: ItemRecurso[]; semConferencia: ItemRecurso[] }
export interface ManifestoBackup { bot: string | null; id: string; ambiente: string; data: string; partes: { parte: string; tipo: string; arquivo?: string; ausente?: string }[]; recursos: { salvos?: unknown[]; ausente?: string; pulados?: unknown[] } }
export interface ManifestoRecursos { recursos: { nome: string; tipo: string; arquivo: string; bytes: number }[]; pulados: { nome: string; motivo: string }[]; totalNoBot: number }
export type Leitura = { tentativas?: number; espera?: number };

export interface ArquivoMigracao { arquivo: string; tipo: 'especificacao' | 'roteiro'; antes: string; depois: string; mudou: boolean; mudancas: string[] }
export interface PlanoMigracao { arquivos: ArquivoMigracao[]; conferencia: string[]; problemas: string[]; mudou: boolean; ok: boolean }

// Versão nova da extensão nos arquivos dela, antes da tag (src/release.js).
export interface ArquivoRelease { arquivo: string; antes: string; depois: string; mudou: boolean; mudancas: string[] }
export interface PlanoRelease { pasta: string; versao: string; tag: string; anterior: string; data: string; arquivos: ArquivoRelease[]; problemas: string[]; mudou: boolean; ok: boolean }

// Usos de variáveis e a troca do nome (src/variaveis.js e src/renomear.js).
export interface UsoVariavel {
  nome: string; origem: 'contexto' | 'recurso' | 'config' | 'secret' | 'sistema'; campo: string | null; acesso: 'le' | 'grava';
  tipo: string; onde: string; trecho: string; bloco: string | null; blocoId: string | null; acao: string | null; acaoId: string | null;
  caminho: Caminho; naChave: boolean; inicio: number; fim: number; copia?: boolean; implicito?: boolean;
}
// Com a posição no arquivo (variaveis, renomearVariavel).
export interface UsoSituado extends UsoVariavel { arquivo: string | null; linha: number; coluna: number; fimLinha: number; fimColuna: number }
export interface GrupoDeUsos<U = UsoVariavel> { nome: string; origem: UsoVariavel['origem']; gravam: number; leem: number; usos: U[] }
export interface NomeMontado { prefixo: string; sufixo: string; inteiro: boolean; trecho: string; onde: string; bloco: string | null; arquivo?: string | null; linha?: number; coluna?: number }
export interface ResultadoVariaveis { arquivos: { arquivo: string | null; tipo: string }[]; variaveis: GrupoDeUsos<UsoSituado>[]; recursos: GrupoDeUsos<UsoSituado>[]; montados: NomeMontado[]; faltando: string[] }
export interface ArquivoRenomeado { arquivo: string | null; tipo: string; antes: string; depois: string; mudou: boolean; usos: UsoSituado[]; copias: number; diff: { linha: number; onde: string; antes: string; depois: string }[] }
export interface PlanoRenomeacao {
  de: string; para: string; arquivos: ArquivoRenomeado[]; gravam: number; leem: number; existentes: UsoSituado[]; montados: NomeMontado[];
  citacoes: { tipo: string; onde: string; linhas?: number[] }[]; avisos: string[]; problemas: string[]; conferencia: string[]; mudou: boolean; ok: boolean;
}

// Os textos que o contato lê (src/textos.js). id serve para conferir e trocar; dentro: o caminho num conteúdo bruto.
export interface AvisoDeTexto { tipo: 'vazio' | 'limite' | 'variavel' | 'condicao' | 'script' | 'cartao' | 'caracteres'; texto: string; caminho?: Caminho }
export interface TextoDoBot {
  id: string; blocoId: string; bloco: string; semCaminho: boolean; tipo: string; texto: string; tamanho: number; limite: number | null;
  caminho: Caminho; dentro: Caminho | null; copias: Caminho[]; editavel: boolean; motivo: string | null; avisos: AvisoDeTexto[];
}
// Um trecho do arquivo (deslocamentos, fim exclusivo) e o que entra no lugar.
export interface EdicaoDeTexto { inicio: number; fim: number; texto: string }
export interface TrocaDeTexto { id: string; de: string; para: string }
export interface TextosTrocados { texto: string; edicoes: EdicaoDeTexto[]; volta: EdicaoDeTexto[] }
// O que voltou na planilha (src/planilha-textos.js). Em conflito, "de" é o texto do fluxo agora e "naPlanilha", o que quem revisou viu.
export interface MudancaDaPlanilha extends TrocaDeTexto { linha: number; blocoId: string; bloco: string; tipo: string; conflito: boolean; naPlanilha: string | null; avisos: AvisoDeTexto[] }
export interface PlanilhaLida { mudancas: MudancaDaPlanilha[]; problemas: { linha: number; texto: string }[]; iguais: number; vazias: number; avisos: string[] }

export interface BlipflowApi {
  listarTextos(entrada: EntradaFluxo): TextoDoBot[];
  conferirTexto(entrada: EntradaFluxo, id: string, novo: string): AvisoDeTexto[];
  trocarTexto(entrada: EntradaFluxo, troca: TrocaDeTexto): TextosTrocados;
  trocarTextos(entrada: EntradaFluxo, trocas: TrocaDeTexto[]): TextosTrocados;
  exportarTextos(entrada: EntradaFluxo): { csv: string; linhas: number; ocultos: number; porScript: number };
  lerPlanilhaDeTextos(entrada: EntradaFluxo, dados: string | Uint8Array): PlanilhaLida;
  ocultarValor(valor: unknown, nome: string | null): { valor: any; ocultos: number };
  preparadaDoBot(id: string, projeto: { raiz: string; bots?: Record<string, BotCadastro> }): { arquivo: string; faltam: string[] } | null;
  VERSAO_API: number;
  versao: string;
  lerFluxo(entrada: string | EntradaTexto | object): { fluxo: Record<string, any>; globais: unknown; envelope: boolean; crlf: boolean; blocos: number };
  diagnosticos(entrada: string | EntradaTexto, opcoes?: OpcoesNomes): { arquivo: string | null; achados: Achado[]; erros: number; avisos: number };
  lintScript(fonte: string, opcoes?: { funcao?: string; v2?: boolean }): { achados: AchadoScript[]; erros: number; avisos: number; recursos: string[] };
  localizar(texto: string, caminho: Caminho): { linha: number; coluna: number; fimLinha: number; fimColuna: number; exato: boolean };
  simularConversa(entrada: EntradaFluxo, opcoes?: OpcoesConversa): Promise<ResultadoConversa>;
  passosDaConversa(entrada: EntradaFluxo, opcoes?: OpcoesConversa): AsyncGenerator<EventoPasso>;
  rodarRoteiro(arquivo: string, opcoes?: { fluxo?: string; maxPassos?: number; preferirAbertura?: boolean }): Promise<ResultadoRoteiro>;
  relatorioConversa(r: ResultadoConversa, opcoes?: { cabecalho?: string; raiz?: string; resolver?: boolean }): string;
  porQueFaltamRecursos(x: RecursosAusentes, opcoes?: { raiz?: string }): string;
  textoDoRecursoAusente(f: RecursoAusente): string;
  textoDaPastaComRecursos(o: PastaComRecursos, x: RecursosAusentes): string;
  respostasParaMostrar(c: { respostas: string[]; resultado: ResultadoConversa }): string[];
  conferirConversa(entrada: EntradaFluxo, opcoes?: OpcoesDasFontes): ListaDeFaltas & { fontes: FontesDaConversa };
  prepararConversa(o: { client: Cliente; bot: BotCadastro; nome: string; roteador?: { nome: string; bot?: BotCadastro; client?: Cliente; erro?: string } | null; fluxo?: EntradaFluxo; tipo?: 'rascunho' | 'publicado'; todos?: boolean; raiz: string; bots?: Record<string, BotCadastro>; leitura?: Leitura; outrosBots?: () => OutroBot[] | Promise<OutroBot[]>; roteadorFixo?: boolean }): Promise<ConversaPreparada>;
  comRoteador(texto: string, nome: string, roteador: string): string;
  pareceRoteador(nome: string, bot?: BotCadastro): boolean;
  lerServicosDoRoteador(o: { client: Cliente; nome: string; leitura?: Leitura }): Promise<ServicoDoRoteador[]>;
  gravarServicosDoRoteador(o: { raiz: string; bot: BotCadastro; nome: string; servicos: ServicoDoRoteador[]; bots?: Record<string, BotCadastro> }): string;
  textoSemFluxo(o: { nome: string; tipo?: 'rascunho' | 'publicado'; bots?: Record<string, BotCadastro> }): string;
  conferirComBot(o: { client: Cliente; bot: BotCadastro; nome: string; roteador?: { nome: string; bot?: BotCadastro; client?: Cliente; erro?: string } | null; raiz: string; bots?: Record<string, BotCadastro>; atualizar?: boolean; leitura?: Leitura }): Promise<ConferenciaComBot>;
  conversaDoDestino(entrada: EntradaFluxo, opcoes: OpcoesConversa, projeto: { raiz?: string; bots?: Record<string, BotCadastro>; voltas?: Record<string, VoltaAoBot> }): Promise<ConversaDoDestino | null>;
  destinoDoRedirecionamento(entrada: EntradaFluxo, r: Pick<Redirecionamento, 'endereco' | 'modelo'>, projeto: { raiz?: string; bots?: Record<string, BotCadastro> }): DestinoDoFluxo;
  relatorioDaConferenciaComBot(r: ConferenciaComBot, opcoes?: { raiz?: string; comando?: boolean }): string;
  textoDaMudancaNoBot(m: MudancaNoBot): string;
  relatorioPreparo(r: ConversaPreparada, opcoes?: { raiz?: string; comando?: boolean }): string;
  notasDoPreparo(lista: ListaDeFaltas): string[];
  textoDasGlobais(g: GlobaisDaConversa, opcoes?: { raiz?: string }): string | null;
  AVISO_GLOBAIS: string;
  opcoesDasFontes(f: FontesDaConversa): OpcoesConversa;
  completarInformados(entrada: EntradaFluxo, opcoes: { pasta: string; acoesGlobais?: FonteDeGlobais }): { criados: string[]; acrescentados: Record<string, string[]>; problemas: string[] };
  conferirInformados(texto: string, arquivo: string): AchadoInformado[];
  escolherRespostaHttp(lista: ItemHttp[], requisicao: RequisicaoHttp, escolha: EscolhaHttp): { lista: ItemHttp[]; indice: number; item: ItemHttp; novo: boolean };
  guardarRespostaHttp(pasta: string, requisicao: RequisicaoHttp, escolha: EscolhaHttp): { arquivo: string; indice: number; item: ItemHttp; avisos: string[] };
  avisosDaRespostaHttp(escolha: EscolhaHttp): string[];
  lerCorpoHttp(texto: string): unknown;
  ARQUIVO_RESPOSTAS_HTTP: string;
  ARQUIVO_VALORES: string;
  relatorioRoteiro(r: ResultadoRoteiro, opcoes?: { resumo?: boolean; cobertura?: boolean }): string;
  cobertura(entrada: EntradaFluxo, roteiros: string[]): Promise<CoberturaDosRoteiros>;
  resumoCobertura(c: Cobertura): string;
  relatorioCobertura(c: Cobertura): string;
  compararConversas(antes: EntradaFluxo, depois: EntradaFluxo, roteiros: string[], opcoes?: { nomeAntes?: string; nomeDepois?: string; maxPassos?: number }): Promise<ComparacaoDeConversas>;
  relatorioComparacao(r: ComparacaoDeConversas): string;
  relatorioComparacaoMd(r: ComparacaoDeConversas, opcoes?: { titulo?: string }): string;
  ARQUIVO_EQUIVALENCIAS: string;
  procurarNosBots(termo: string, o: { bots: { nome: string; bot: BotCadastro; client?: Cliente; erro?: string }[]; regex?: boolean; tipo?: 'rascunho' | 'publicado'; offline?: boolean; pasta?: string; leitura?: Leitura }): Promise<ResultadoProcura>;
  relatorioProcura(r: ResultadoProcura): string;
  lerEquivalencias(arquivo: string): { origem: string; destino: string }[];
  compararBots(o: { origem: LadoDaComparacao; destino: LadoDaComparacao; tipo?: 'rascunho' | 'publicado'; equivalencias?: { origem: string; destino: string }[]; leitura?: Leitura }): Promise<ComparacaoDeBots>;
  relatorioComparacaoDeBots(r: ComparacaoDeBots): string;
  relatorioComparacaoDeBotsMd(r: ComparacaoDeBots, opcoes?: { titulo?: string }): string;
  resumoDaComparacao(r: ComparacaoDeConversas): string;
  resumoDoCenario(c: CenarioComparado): string;
  situacaoNoRoteiro(c: CenarioComparado): string;
  trechoDoCaminho(c: { antes: string[]; depois: string[] }): string[];
  descreverFim(f: FimConversa): string;
  diff(antes: EntradaFluxo, depois: EntradaFluxo): ResultadoDiff;
  diffMd(antes: EntradaFluxo, depois: EntradaFluxo, opcoes?: { titulo?: string; nomeAntes?: string; nomeDepois?: string }): string;
  merge(base: EntradaFluxo, copias: EntradaFluxo[], opcoes?: { nomes?: string[]; escolhas?: DocumentoEscolhas | null }): ResultadoMerge;
  lerEscolhasDoMerge(arquivo: string): DocumentoEscolhas | null;
  gravarEscolhasDoMerge(arquivo: string, documento: DocumentoEscolhas, arquivos?: { base?: string; copias?: string[]; saida?: string }): DocumentoEscolhas;
  escolherNoMerge(documento: DocumentoEscolhas, n: number | 'todos', lado: EscolhaMerge, opcoes?: { nomes?: string[] }): DocumentoEscolhas;
  relatorioMerge(resultado: ResultadoMerge): string;
  aplicarOps(entrada: EntradaFluxo, ops: string | unknown[] | { ops: unknown[]; base?: string }): { fluxo: Record<string, any>; relatorio: string[]; diff: ResultadoDiff };
  serializarFluxo(entrada: EntradaFluxo, fluxo: Record<string, any>): string;
  menu(definicao: unknown): { linhas: { id: string; titulo: string; descricao: string }[]; textMenu: string; regex: { pattern: string; flags: string; value: string }[]; problemas: string[] };
  subbot(spec: string | object, opcoes?: { base?: string; modelo?: EntradaFluxo; servicos?: string | string[] | false }): { fluxo: Record<string, any>; inicio: string; origem: Record<string, string>; avisos: string[]; erros: string[]; migracao?: { bloco: string; abertura: string } | null };
  planejarCenario(opcoes: { fluxo: EntradaFluxo; conversa: OpcoesConversa; roteiro: string; nome?: string; dadosPessoais?: 'trocar' | 'manter'; copiarRecursos?: boolean }): Promise<PlanoCenario>;
  gravarCenario(plano: PlanoCenario): string;
  relatorioCenario(plano: PlanoCenario, opcoes?: { relativo?: (arquivo: string) => string; gravado?: boolean }): string;
  sugerirNomeDoCenario(fim: FimConversa | null, usados?: string[]): string;
  migrar(arquivo: string, opcoes?: { roteiro?: string; fluxo?: string; modelo?: string; servicos?: string }): Promise<PlanoMigracao>;
  gravarMigracao(plano: PlanoMigracao): string[];
  relatorioMigracao(plano: PlanoMigracao, opcoes?: { relativo?: (arquivo: string) => string; diff?: boolean; gravados?: string[] | null }): string;
  diffMigracao(antes: string, depois: string, opcoes?: { nome?: string; contexto?: number }): string;
  variaveis(arquivos: EntradaFluxo | EntradaFluxo[]): ResultadoVariaveis;
  usosDoFluxo(fluxo: Record<string, any>, opcoes?: { globais?: unknown; prefixo?: Caminho }): { usos: UsoVariavel[]; montados: NomeMontado[] };
  agruparUsos<U extends UsoVariavel>(usos: U[], opcoes?: { origem?: UsoVariavel['origem'] }): GrupoDeUsos<U>[];
  relatorioVariaveis(r: ResultadoVariaveis, opcoes?: { nome?: string | null; relativo?: (arquivo: string) => string }): string;
  roteirosDoFluxo(arquivo: string): { doFluxo: string[]; semFluxo: string[] };
  renomearVariavel(o: { arquivos: EntradaFluxo[]; de: string; para: string; roteiros?: boolean; simular?: boolean }): Promise<PlanoRenomeacao>;
  gravarRenomeacao(plano: PlanoRenomeacao, opcoes?: { aceitarExistente?: boolean }): string[];
  relatorioRenomeacao(plano: PlanoRenomeacao, opcoes?: { relativo?: (arquivo: string) => string; diff?: boolean; gravados?: string[] | null; aceitarExistente?: boolean; rodape?: boolean }): string;
  avisosDaRenomeacao(plano: PlanoRenomeacao, opcoes?: { relativo?: (arquivo: string) => string }): string[];
  conferirNomesDeVariavel(de: string, para: string): void;
  prepararRelease(opcoes: { versao: string; data?: string; pasta?: string }): PlanoRelease;
  gravarRelease(plano: PlanoRelease): string[];
  relatorioRelease(plano: PlanoRelease, opcoes?: { relativo?: (arquivo: string) => string; diff?: boolean; gravados?: string[] | null }): string;
  proximasVersoes(pasta?: string): { ultima: string; escrita: string | null; patch: string; minor: string; major: string };
  ehPastaDaExtensao(pasta: string): boolean;
  checarDemanda(pasta: string): Promise<{ nivel: 'ok' | 'erro' | 'pendente'; texto: string }[]>;
  biblioteca(pasta: string, opcoes?: { manifesto?: string }): ResultadoBiblioteca;
  lerBiblioteca(pasta: string, opcoes?: { manifesto?: string }): { pasta: string; descricao: string; v2: boolean; funcoes: (FuncaoBiblioteca & { codigo: string | null })[]; problemas: ProblemaBiblioteca[]; avulsos: string[] };
  lintFuncaoBiblioteca(fonte: string, opcoes?: { funcao?: string | null; entradas?: string[]; v2?: boolean }): { achados: AchadoScript[]; erros: number; avisos: number };
  novaFuncaoBiblioteca(pasta: string, opcoes: { chave: string; descricao?: string; entradas?: string[]; v2?: boolean }): { pasta: string; arquivo: string; manifesto: string; funcao: { chave: string; descricao?: string; entradas: string[] } };
  relatorioBiblioteca(r: ResultadoBiblioteca): string;
  validar(entrada: EntradaFluxo, opcoes?: OpcoesNomes): { achados: Achado[]; erros: number; avisos: number };
  lintFluxo(entrada: EntradaFluxo): { achados: Achado[]; erros: number; avisos: number; scripts: number };
  gravarScript(entrada: string | EntradaTexto, alvo: { blocoId: string; acaoId: string; fonte: string }): { texto: string; mudou: boolean; minimo: boolean; relatorio: string[]; caminho: Caminho };

  criarCliente(o: { bot: BotCadastro; auth: string | { id: string; chave: string }; url: string; permitirEscrita?: boolean; fetchImpl?: typeof fetch }): Cliente;
  diagnosticar(o: { raiz?: string; ambiente?: Record<string, string | undefined>; nome?: string | null; offline?: boolean; bots?: Record<string, BotCadastro>; credenciais?: Record<string, string>; url?: string; prazoMs?: number; leitura?: Leitura; fetchImpl?: typeof fetch }): Promise<ResultadoDoctor>;
  relatorioDoctor(r: ResultadoDoctor): string;
  baixarParte(o: { client: Cliente; tipo?: 'rascunho' | 'publicado'; parte?: 'fluxo' | 'acoes-globais' | 'configuracao'; leitura?: Leitura }): Promise<{ dados: unknown; tipo: string; parte: string; bucket: string; itens: number; blocos: number | null }>;
  nomeDoPull(o: { bot: BotCadastro; parte?: string; tipo?: string; data?: Date }): string;
  credenciaisDoEnv(arquivoEnv: string, bots: Record<string, BotCadastro>): { url: string | null; bots: Record<string, { auth?: string; erro?: string }> };
  enviarRascunho(o: { client: Cliente; bot: BotCadastro; novo: Record<string, any>; base: Record<string, any>; contexto?: object; roteador?: Roteador | null; aceitarRascunho?: boolean; aceitarErros?: boolean; confirmar?: boolean; backupDir?: string }): Promise<ResultadoPush>;
  relatorioDiff(d: ResultadoDiff, max?: number): string;
  conferirAmbiente(o: { nome: string; bot: BotCadastro }): { pedir: boolean; motivo: string | null };
  chaveSimulada(auth: string): boolean;
  enderecoLocal(url: string): boolean;
  ambienteNoNome(nome: string): Ambiente | null;
  ambienteNoId(id: string): Ambiente | null;
  conferirUltimoPush(o: { client: Cliente; bot: BotCadastro; parte?: ParteDoPush; pasta?: string; leitura?: Leitura }): Promise<ConferenciaPush>;
  desfazerPush(o: { client: Cliente; bot: BotCadastro; parte?: ParteDoPush; pasta?: string; confirmar?: boolean; leitura?: Leitura }): Promise<ResultadoDesfazer>;
  relatorioDesfazer(r: ResultadoDesfazer, opcoes?: { nome?: string; max?: number }): string;
  lerAcoesGlobais(caminho: string): { valor: unknown; doEnvelope: boolean };
  enviarAcoesGlobais(o: { client: Cliente; bot: BotCadastro; novo: unknown; base: unknown; confirmar?: boolean; sobrescrever?: boolean; aceitarRascunho?: boolean; aceitarErros?: boolean; backupDir?: string; leitura?: Leitura }): Promise<ResultadoGlobais>;
  relatorioAcoesGlobais(plano: PlanoGlobais): string;
  lerUltimoPush(o: { pasta: string; bot: BotCadastro; parte?: ParteDoPush }): { registro: RegistroPush } | null;
  registrarPull(o: { pasta?: string; bot: BotCadastro; parte?: ParteDoPush; dados: unknown; agora?: Date }): { arquivo: string; registro: RegistroPull };
  registroDaReferencia(o: { pasta?: string; bot: BotCadastro; parte?: ParteDoPush }): Referencia | null;
  conferirReferencia(o: { client: Cliente; bot: BotCadastro; parte?: ParteDoPush; pasta?: string; leitura?: Leitura }): Promise<ConferenciaPush>;
  relatorioUltimoPush(c: ConferenciaPush, opcoes?: { nome?: string; max?: number }): string;
  relatorioConferencia(c: Conferencia): string;
  contextoDoFluxo(entrada: EntradaFluxo, opcoes?: OpcoesNomes): object;
  relatorioNomes(n: ConferenciaNomes | undefined): string | null;
  fazerBackup(o: { client: Cliente; bot: BotCadastro; nome?: string; pasta: string; agora?: Date; leitura?: Leitura; semRecursos?: boolean }): Promise<{ pasta: string; manifesto: ManifestoBackup }>;
  relatorioBackup(r: { pasta: string; manifesto: ManifestoBackup }): string;
  verificarBackup(pasta: string): { manifesto: ManifestoBackup; itens: { nivel: 'ok' | 'erro' | 'info'; texto: string }[]; erros: number };
  baixarRecursos(o: { client: Cliente; bot: BotCadastro; nome?: string; nomes?: string[]; pasta: string; agora?: Date; leitura?: Leitura }): Promise<{ pasta: string; manifesto: ManifestoRecursos }>;
  enviarRecursos(o: { client: Cliente; bot: BotCadastro; nome?: string; pasta: string; nomes?: string[]; confirmar?: boolean; sobrescrever?: boolean; backupDir?: string; agora?: Date; leitura?: Leitura }): Promise<{ gravado: boolean; plano: PlanoRecursos; backup?: string | null }>;
  relatorioEnvioRecursos(plano: PlanoRecursos): string;
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
export const api: BlipflowApi = require('../../../src/api');
