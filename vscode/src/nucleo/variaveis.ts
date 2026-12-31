// Variáveis do Builder para o autocompletar de {{...}}: as do sistema (da ajuda do Blip, "Variáveis do
// Builder"), as de contexto que o próprio fluxo usa e os Recursos. Não depende do VS Code.

export interface Variavel { nome: string; descricao: string; tipo: 'sistema' | 'contexto' | 'recurso' | 'modelo' }

const sis = (grupo: string, itens: [string, string][]): Variavel[] => itens.map(([n, d]) => ({ nome: `${grupo}.${n}`, descricao: d, tipo: 'sistema' }));

// Fonte: https://help.blip.ai/hc/pt-br/articles/4474417686039 (consultada em 21/12/2026).
export const VARIAVEIS_SISTEMA: Variavel[] = [
  ...sis('contact', [
    ['name', 'Nome do contato'], ['address', 'Endereço do contato'], ['city', 'Cidade do contato'], ['email', 'E-mail do contato'],
    ['source', 'Nome do canal do contato'], ['phoneNumber', 'Telefone do contato'], ['photoUri', 'URI da foto pública do contato'],
    ['cellPhoneNumber', 'Celular do contato'], ['gender', 'Sexo do contato'], ['timezone', 'Fuso do contato em relação ao GMT'],
    ['culture', 'Cultura do contato (formato IETF)'], ['extras', 'JSON com pares de texto (chave e valor) do contato; um campo: {{contact.extras.campo}}'],
    ['identity', 'Identidade do contato (nome@domínio)'], ['group', 'Grupo ao qual o contato pertence'],
  ]),
  ...sis('application', [
    ['domain', "Domínio em que o bot roda (normalmente 'msging.net')"], ['identifier', 'Identificador único do bot'],
    ['identity', 'Identidade do bot (identifier@domain)'], ['instance', 'Instância do nodo do bot'], ['node', 'Nodo do bot (identifier@domain/instance)'],
  ]),
  ...sis('calendar', [
    ['datetime', 'Data e hora atuais em GMT-0 (MM/dd/yy HH:mm:ss)'], ['date', 'Data atual em GMT-0 (yyyy-MM-dd)'], ['day', 'Dia do mês'],
    ['month', 'Mês'], ['year', 'Ano'], ['time', 'Hora atual em GMT-0 (HH:mm)'], ['hour', 'Hora'], ['minute', 'Minuto'], ['second', 'Segundo'],
    ['unixTime', 'Data atual em unix timestamp'], ['unixTimeMilliseconds', 'Data atual em unix timestamp (milissegundos)'],
    ['dayOfWeek', 'Dia da semana (0 é domingo, 6 é sábado)'],
    ['tomorrow.date', 'Data de amanhã em GMT-0'], ['tomorrow.datetime', 'Data de amanhã e hora atual em GMT-0'], ['tomorrow.dayOfWeek', 'Dia da semana de amanhã'],
    ['yesterday.date', 'Data de ontem em GMT-0'], ['yesterday.datetime', 'Data de ontem e hora atual em GMT-0'], ['yesterday.dayOfWeek', 'Dia da semana de ontem'],
  ]),
  ...sis('input', [
    ['content', 'Conteúdo da mensagem enviada pela pessoa'], ['type', 'Tipo da mensagem enviada pela pessoa'], ['length', 'Quantidade de conteúdos da mensagem'],
    ['message', 'Envelope da mensagem recebida'], ['message.id', 'Id da mensagem recebida'], ['message.from', 'Nodo de quem enviou a mensagem'],
    ['message.fromidentity', 'Identidade de quem enviou a mensagem'], ['message.to', 'Nodo do destinatário (normalmente o bot)'],
    ['intent.id', 'Id da intenção reconhecida'], ['intent.name', 'Nome da intenção reconhecida'], ['intent.score', 'Confiança da intenção reconhecida'],
    ['intent.answer', 'Uma das respostas da intenção reconhecida'],
  ]),
  ...sis('state', [['id', 'Id do bloco atual'], ['name', 'Nome do bloco atual'], ['previous.id', 'Id do bloco anterior'], ['previous.name', 'Nome do bloco anterior']]),
  ...sis('random', [['guid', 'Identificador alfanumérico único'], ['string', 'Texto aleatório'], ['integer', 'Número inteiro aleatório']]),
  ...sis('tunnel', [
    ['identity', 'Identidade do túnel (só em mensagens de túnel, como as do roteador)'], ['owner', 'Identidade do dono do túnel (no roteador, o próprio roteador)'],
    ['originator', 'Nodo de quem originou o túnel'], ['destination', 'Destinatário do túnel (normalmente o bot)'],
  ]),
  ...sis('agent', [['identity', 'Identidade do atendente do Blip Desk'], ['fullName', 'Nome do atendente'], ['firstName', 'Primeiro nome do atendente'], ['email', 'E-mail do atendente'], ['phoneNumber', 'Telefone do atendente']]),
  ...sis('aiAgent', [['name', 'Nome da action cadastrada'], ['parameters', 'Parâmetros enviados pela IA'], ['message', 'Envelope da mensagem enviada pela IA'], ['redirect', 'Tipo de redirecionamento'], ['toolCall_id', 'Id da tool call pedida pela IA'], ['userMessage_id', 'Id da mensagem da pessoa']]),
  { nome: 'config.', descricao: 'Variável de configuração do bot: {{config.nome}}', tipo: 'modelo' },
  { nome: 'secret.', descricao: 'Variável sensível do bot: {{secret.nome}}', tipo: 'modelo' },
  { nome: 'resource.', descricao: 'Recurso do bot (ou do roteador): {{resource.nome}}', tipo: 'modelo' },
];

const CHAVES_VARIAVEL = new Set(['variable', 'outputVariable', 'responseStatusVariable', 'responseBodyVariable']);
const RE_USO = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)(?:@[^}]*)?\s*\}\}/g;
const PREFIXOS_SISTEMA = new Set(['contact', 'application', 'calendar', 'input', 'state', 'random', 'tunnel', 'agent', 'aiAgent', 'config', 'secret', 'resource', 'context']);

// Variáveis de contexto do fluxo: as que guardam entrada, as definidas por ações e as lidas em condições e textos.
export function variaveisDoFluxo(fluxo: Record<string, any>): string[] {
  const nomes = new Set<string>();
  const ok = (v: unknown) => typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_.]*$/.test(v) && !PREFIXOS_SISTEMA.has(v.split('.')[0]);
  const visitar = (no: any) => {
    if (Array.isArray(no)) { no.forEach(visitar); return; }
    if (!no || typeof no !== 'object') return;
    for (const [k, v] of Object.entries(no)) {
      if (CHAVES_VARIAVEL.has(k) && ok(v)) nomes.add(v as string);
      else if (k === 'inputVariables' && Array.isArray(v)) v.filter(ok).forEach((x) => nomes.add(x));
      else if (typeof v === 'string') for (const m of v.matchAll(RE_USO)) { if (ok(m[1])) nomes.add(m[1]); }
      else visitar(v);
    }
  };
  for (const b of Object.values(fluxo)) visitar(b);
  return [...nomes].sort((a, b) => a.localeCompare(b));
}

// Se o cursor está dentro de um {{ ainda aberto, devolve onde começa o nome e o que já foi digitado.
export function contextoDeVariavel(antesDoCursor: string): { inicio: number; prefixo: string } | null {
  const m = /\{\{\s*([A-Za-z0-9_.@-]*)$/.exec(antesDoCursor);
  if (!m) return null;
  return { inicio: antesDoCursor.length - m[1].length, prefixo: m[1] };
}

// No Script 2.0: nome de variável dentro de context.getVariableAsync('...'), setVariableAsync ou deleteVariableAsync.
export function contextoDeVariavelNoScript(antesDoCursor: string): { inicio: number; prefixo: string } | null {
  const m = /\b(?:get|set|delete)VariableAsync\s*\(\s*['"`]([A-Za-z0-9_.@-]*)$/.exec(antesDoCursor);
  if (!m) return null;
  return { inicio: antesDoCursor.length - m[1].length, prefixo: m[1] };
}

// Lista para o autocompletar: sistema, contexto do fluxo e Recursos, sem repetição.
export function variaveisParaCompletar(contexto: string[], recursos: string[]): Variavel[] {
  const lista: Variavel[] = [...VARIAVEIS_SISTEMA];
  for (const n of contexto) lista.push({ nome: n, descricao: 'Variável de contexto usada neste fluxo', tipo: 'contexto' });
  for (const r of recursos) lista.push({ nome: `resource.${r}`, descricao: 'Recurso usado neste fluxo', tipo: 'recurso' });
  const vistos = new Set<string>();
  return lista.filter((v) => (vistos.has(v.nome) ? false : (vistos.add(v.nome), true)));
}

// Descrição para o hover sobre {{nome}}.
export function descreverVariavel(nome: string, contexto: string[], recursos: string[]): string | null {
  const s = VARIAVEIS_SISTEMA.find((v) => v.nome === nome);
  if (s) return s.descricao;
  if (nome.startsWith('resource.')) return recursos.includes(nome.slice(9)) ? 'Recurso usado neste fluxo' : 'Recurso (não aparece em outro lugar deste fluxo)';
  if (nome.startsWith('config.')) return 'Variável de configuração do bot';
  if (nome.startsWith('secret.')) return 'Variável sensível do bot';
  if (nome.startsWith('contact.extras.')) return 'Campo dos extras do contato';
  const base = nome.split('@')[0].replace(/^context\./, '');
  if (contexto.includes(base)) return 'Variável de contexto usada neste fluxo';
  return null;
}
