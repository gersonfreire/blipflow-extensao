// APIs da ação "Executar script 2.0" (ExecuteScriptV2) do Builder do Blip, para o autocompletar do VS Code.
// Fonte: ajuda do Blip, "Ação Executar script" (consultada em 21/12/2026). O que a ajuda não detalha
// (opções de fetchAsync e de dateToString, retorno exato das funções de contexto) está marcado como
// "a confirmar"; a documentação completa estaria no PR 210 do repositório blip-sdk-csharp.
// Este arquivo só descreve tipos: nada aqui roda no Blip.

/** Intervalo de tempo, usado na expiração de `context.setVariableAsync`. */
declare class TimeSpan {
  static fromMilliseconds(ms: number): TimeSpan;
  static fromSeconds(s: number): TimeSpan;
  static fromMinutes(m: number): TimeSpan;
  static fromHours(h: number): TimeSpan;
  static fromDays(d: number): TimeSpan;
}

interface BlipOpcoesParseDate {
  /** Formato da data, no padrão do .NET. Ex.: `'dd/MM/yyyy'`, `'yyyy-MM-dd HH:mm:ss'`. */
  format?: string;
  /** Fuso da data lida. Ex.: `'America/Sao_Paulo'`. */
  timeZone?: string;
  /** Cultura da data. Ex.: `'pt-BR'`. */
  culture?: string;
}

interface BlipOpcoesDateToString {
  /** Formato da data (a confirmar: a ajuda não lista as opções). */
  format?: string;
  /** Fuso (a confirmar). Sem ele, vale o fuso do bot ou America/Sao_Paulo. */
  timeZone?: string;
  /** Cultura (a confirmar). */
  culture?: string;
}

/** Datas no Script 2.0. O `new Date(...)` não usa o fuso do bot: prefira `time.parseDate`. */
declare const time: {
  /**
   * Converte texto em data.
   * @example const data = time.parseDate('01/02/2021', { format: 'MM/dd/yyyy' });
   */
  parseDate(data: string, opcoes?: BlipOpcoesParseDate): Date;
  /** Converte uma data em texto, no fuso do bot (ou America/Sao_Paulo se o bot não tiver fuso). */
  dateToString(data: Date, opcoes?: BlipOpcoesDateToString): string;
  /** Pausa a execução pelo número de milissegundos. @example time.sleep(50); */
  sleep(milissegundos: number): void;
};

/** Variáveis de contexto da conversa. Use dentro de `async function run()`. */
declare const context: {
  /**
   * Grava uma variável de contexto. Valor que não é texto é gravado como texto
   * (`100` vira `'100'`, um objeto vira JSON).
   * @example await context.setVariableAsync('pedido', { numero: 1 }, TimeSpan.fromMinutes(5));
   */
  setVariableAsync(nome: string, valor: unknown, expiracao?: TimeSpan): Promise<void>;
  /** Lê uma variável de contexto (texto; vazio se não existe). */
  getVariableAsync(nome: string): Promise<string>;
  /** Apaga uma variável de contexto. */
  deleteVariableAsync(nome: string): Promise<void>;
};

interface BlipOpcoesFetch {
  /** Método HTTP (a confirmar: a ajuda não lista as opções). Ex.: `'POST'`. */
  method?: string;
  /** Cabeçalhos (a confirmar). */
  headers?: Record<string, string | string[]>;
  /** Corpo da requisição (a confirmar). */
  body?: string;
}

interface BlipRespostaFetch {
  /** Código HTTP da resposta. */
  status: number;
  /** Se a requisição deu certo. */
  success: boolean;
  /** Cabeçalhos da resposta: cada nome com a lista de valores. */
  headers: Record<string, string[]>;
  /** Corpo da resposta, como texto. */
  body: string;
  /** Lê o corpo como JSON. @example const json = await resposta.jsonAsync(); */
  jsonAsync(): Promise<any>;
}

/** Requisições HTTP no Script 2.0. */
declare const request: {
  /**
   * Faz uma requisição HTTP.
   * @example const resposta = await request.fetchAsync('https://api.exemplo.com/pedidos/1');
   */
  fetchAsync(url: string, opcoes?: BlipOpcoesFetch): Promise<BlipRespostaFetch>;
};
