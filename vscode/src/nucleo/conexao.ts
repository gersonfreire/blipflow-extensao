// Conexão com o Blip (fase 3), sem depender do VS Code: o bots.json, o que fica no cofre de senhas,
// o doctor de vários bots, pull, backup, Recursos e push. A lógica é a do blipflow (src/api.js), com as
// mesmas guardas do CLI (PRD recusado, --base, backup, releitura, erro novo recusado). A extensão só
// escolhe os arquivos, pergunta e confirma; estas funções recebem tudo por parâmetro.
import * as fs from 'fs';
import * as path from 'path';
import { ConversaPreparada, api, Ambiente, BotCadastro, Cliente, ConferenciaPush, EntradaTexto, ItemDoctor, Leitura, ParteDoPush, PlanoGlobais, PlanoRecursos, ResultadoDesfazer, ResultadoGlobais, ResultadoDiff, ResultadoPush, Roteador, ServicoDoRoteador } from './api';

// O que o cofre guarda para um bot (por id): o cabeçalho "Key ..." e o endereço da API de comandos.
// O endereço fica junto da chave, e não no workspace, para que um bots.json ou um .vscode/settings.json
// de terceiros não consiga mandar a chave para outro servidor.
export interface Credencial { auth: string; url: string }
export const chaveDoCofre = (id: string) => `blipflow.bot.${id}`;

const AMBIENTES: Ambiente[] = ['dev', 'hmg', 'prd'];
const LOCAIS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
export const podeGravar = (bot: BotCadastro) => bot.ambiente === 'dev' || bot.ambiente === 'hmg';

// Antes de gravar, a pessoa digita o nome do bot? Em hmg, sempre; e também quando nem o nome nem o id têm
// DEV ou HMG, ou um deles parece de produção: o cadastro no bots.json pode estar errado. null: não pede.
export function pedidoDoNome(nome: string, bot: BotCadastro): { titulo: string; texto: string } | null {
  const { pedir, motivo } = api.conferirAmbiente({ nome, bot });
  if (pedir) return { titulo: `Conferir o bot antes de gravar: ${nome}`, texto: `Atenção: ${motivo} Digite ${nome} para gravar mesmo assim` };
  if (bot.ambiente === 'hmg') return { titulo: `Gravar em HMG: ${nome}`, texto: `Digite ${nome} para confirmar a gravação no bot de homologação` };
  return null;
}
// A linha da caixa de confirmação para esses bots; nada nos outros.
function avisoDeAmbiente(nome: string, bot: BotCadastro): string[] {
  const { motivo } = api.conferirAmbiente({ nome, bot });
  return motivo ? [`ATENÇÃO: ${motivo} No próximo passo, você digita o nome do bot para confirmar.`] : [];
}

// bots.json: só id e ambiente interessam à extensão (authEnv é do CLI). Bot com cadastro inválido fica de fora.
// cadastros: todos, como estão no arquivo (a importação do .env não pode tomar um deles por bot novo).
export function lerBots(texto: string): { bots: Record<string, BotCadastro>; problemas: string[]; cadastros: Record<string, any> } {
  let dados: any;
  try { dados = JSON.parse(texto.replace(/^\uFEFF/, '')); } catch (e) { return { bots: {}, cadastros: {}, problemas: [`bots.json não é um JSON válido: ${(e as Error).message}`] }; }
  if (!dados || typeof dados.bots !== 'object' || dados.bots === null || Array.isArray(dados.bots)) return { bots: {}, cadastros: {}, problemas: ['bots.json não tem o objeto "bots" (veja bots.example.json)'] };
  const bots: Record<string, BotCadastro> = {};
  const problemas: string[] = [];
  for (const [nome, b] of Object.entries<any>(dados.bots)) {
    if (!b || typeof b !== 'object') { problemas.push(`${nome}: o cadastro deve ser um objeto com id e ambiente`); continue; }
    if (typeof b.id !== 'string' || !b.id.trim()) { problemas.push(`${nome}: sem "id" (o identificador do bot no Blip)`); continue; }
    if (!AMBIENTES.includes(b.ambiente)) { problemas.push(`${nome}: "ambiente" deve ser dev, hmg ou prd (veio ${JSON.stringify(b.ambiente)})`); continue; }
    bots[nome] = { ...b, id: b.id.trim(), ambiente: b.ambiente };
  }
  return { bots, problemas, cadastros: dados.bots };
}

// Endereço da API: https, ou http só na máquina local (o simulador dos tutoriais).
export function conferirUrl(url: string): { erro?: string; aviso?: string } {
  let u: URL;
  try { u = new URL(String(url).trim()); } catch { return { erro: 'não é um endereço válido (exemplo: https://CONTRATO.http.msging.net/commands)' }; }
  const local = LOCAIS.has(u.hostname);
  if (u.protocol === 'http:' && !local) return { erro: 'use https:// (com http a chave iria sem criptografia)' };
  if (!['http:', 'https:'].includes(u.protocol)) return { erro: `o endereço deve começar com https:// (veio ${u.protocol})` };
  if (/CONTRATO/.test(String(url))) return { erro: 'troque CONTRATO pelo endereço do seu contrato' };
  if (u.username || u.password) return { erro: 'o endereço não pode ter usuário ou senha' };
  if (!/\/commands\/?$/.test(u.pathname)) return { aviso: `normalmente termina em /commands (veio ${u.pathname})` };
  if (!local && !/\.msging\.net$/i.test(u.hostname)) return { aviso: `${u.hostname} não é um endereço do Blip (*.msging.net): confira antes de mandar a chave para lá` };
  return {};
}

// O id embutido num cabeçalho "Key <base64(id:chave)>", ou null se o formato não bate.
export function idDoCabecalho(auth: string): string | null {
  const b64 = auth.replace(/^Key\s+/, '').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  const texto = Buffer.from(b64, 'base64').toString('utf8');
  const i = texto.indexOf(':');
  return i > 0 && i < texto.length - 1 ? texto.slice(0, i) : null;
}

// A credencial de um bot a partir do que a pessoa colou: a chave de acesso do portal (o id é o do bot)
// ou o cabeçalho Authorization inteiro ("Key ..."), que precisa ser do mesmo bot. Erros sem a chave.
export function montarCredencial(bot: BotCadastro, colado: string, url: string): Credencial {
  const valor = String(colado || '').trim();
  if (!valor) throw new Error('informe a chave de acesso do bot');
  let auth: string;
  if (/^Key\s+/i.test(valor)) {
    auth = 'Key ' + valor.replace(/^Key\s+/i, '').trim();
    const id = idDoCabecalho(auth);
    if (!id) throw new Error('o cabeçalho não tem o formato esperado (Key seguido do base64 de "id:chave")');
    if (id !== bot.id) throw new Error(`a chave é do bot "${id}", mas o cadastro pede "${bot.id}"`);
  } else {
    if (/\s/.test(valor)) throw new Error('a chave de acesso não tem espaços: cole só a chave, ou o cabeçalho que começa com "Key "');
    auth = 'Key ' + Buffer.from(`${bot.id}:${valor}`, 'utf8').toString('base64');
  }
  const u = conferirUrl(url);
  if (u.erro) throw new Error(`endereço da API: ${u.erro}`);
  if (api.chaveSimulada(auth) && !api.enderecoLocal(String(url).trim())) throw new Error('a chave é simulada (do blipflow-simulador) e só vale com um endereço da própria máquina');
  return { auth, url: String(url).trim() };
}

// ---- importar bots de um arquivo .env ----
// Um .env no formato do CLI (veja .env.example): BLIP_COMMANDS_URL e, por bot, BLIP_AUTH_<NOME> com o
// cabeçalho "Key ..." ou BLIP_ID_<NOME> + BLIP_ACCESSKEY_<NOME>. Cada <NOME> vira um bot: o id sai da
// própria chave, o nome do cadastro sai do <NOME> (BLIP_AUTH_LOJA_DEV vira "loja-dev") e o ambiente sai do
// nome ou do id (DEV, HMG/HOM, PRD/PROD). Os erros e avisos nunca trazem a chave.
// Um bot já existe no bots.json quando um cadastro tem o mesmo id, a mesma variável (authEnv) ou o mesmo
// nome, nessa ordem. Com o id igual, é o mesmo bot; pela variável ou pelo nome, o .env traz outro bot.
export interface MudancaDoCadastro { campo: 'id' | 'ambiente' | 'authEnv'; de: string | null; para: string | null }
export interface BotDoEnv {
  nome: string; sufixo: string; id: string; ambiente: Ambiente | null; authEnv: string; auth: string;
  cadastrado: boolean;
  // Só nos cadastrados: por onde bateu, o id que está no bots.json e o que muda no cadastro (vazio: nada).
  por?: 'id' | 'variavel' | 'nome'; idAtual?: string | null; mudancas: MudancaDoCadastro[];
  // Bateu só pelo nome: o nome que o bot teria se entrasse como outro.
  nomeLivre?: string;
}
export interface ResultadoDoEnv { url: string | null; bots: BotDoEnv[]; avisos: string[]; problemas: string[] }

// Linhas NOME=valor, como o CLI lê, aceitando também "export " na frente e aspas em volta do valor.
export function lerTextoEnv(texto: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const linha of String(texto).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (/^\s*#/.test(linha) || !linha.includes('=')) continue;
    const i = linha.indexOf('=');
    const nome = linha.slice(0, i).trim().replace(/^export\s+/, '');
    let valor = linha.slice(i + 1).trim();
    if (valor.length >= 2 && (valor[0] === '"' || valor[0] === "'") && valor[valor.length - 1] === valor[0]) valor = valor.slice(1, -1);
    if (nome) env[nome] = valor;
  }
  return env;
}

// null quando nem o nome nem o id dizem, ou quando um diz uma coisa e o outro diz outra: a pessoa escolhe.
export function ambienteDoNome(sufixo: string, id: string): Ambiente | null {
  const noNome = api.ambienteNoNome(sufixo); const noId = api.ambienteNoId(id);
  return noNome && noId && noNome !== noId ? null : noNome ?? noId;
}

const textoOuNada = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

// cadastrados: os cadastros como estão no arquivo (lerBots(...).cadastros), inclusive os incompletos.
export function botsDoEnv(texto: string, cadastrados: Record<string, any> = {}): ResultadoDoEnv {
  const env = lerTextoEnv(texto);
  const avisos: string[] = [];
  const problemas: string[] = [];
  const sufixos: string[] = [];
  for (const k of Object.keys(env)) {
    const m = /^BLIP_(?:AUTH|ID|ACCESSKEY)_(.+)$/.exec(k);
    if (m && !sufixos.includes(m[1])) sufixos.push(m[1]);
  }
  const existentes = Object.entries(cadastrados).map(([nome, b]) => ({ nome, id: textoOuNada(b?.id), authEnv: textoOuNada(b?.authEnv), ambiente: (AMBIENTES.includes(b?.ambiente) ? b.ambiente : null) as Ambiente | null }));

  type Lido = { sufixo: string; authEnv: string; id: string; auth: string };
  const lidos: Lido[] = [];
  for (const sufixo of sufixos) {
    const authEnv = `BLIP_AUTH_${sufixo}`;
    const direto = env[authEnv] || '';
    const idEnv = env[`BLIP_ID_${sufixo}`] || '';
    const chave = env[`BLIP_ACCESSKEY_${sufixo}`] || '';
    let auth: string; let id: string | null;
    if (direto) {
      if (!/^Key\s+\S+/i.test(direto)) { problemas.push(`${authEnv}: o valor deve começar com "Key " (o cabeçalho Authorization inteiro)`); continue; }
      auth = 'Key ' + direto.replace(/^Key\s+/i, '').trim();
      id = idDoCabecalho(auth);
      if (!id) { problemas.push(`${authEnv}: o cabeçalho não tem o formato esperado (Key seguido do base64 de "id:chave")`); continue; }
    } else if (idEnv || chave) {
      if (!idEnv || !chave) { problemas.push(`${sufixo}: falta ${idEnv ? `BLIP_ACCESSKEY_${sufixo}` : `BLIP_ID_${sufixo}`} (as duas vão juntas)`); continue; }
      if (/\s/.test(chave)) { problemas.push(`BLIP_ACCESSKEY_${sufixo}: a chave de acesso não tem espaços`); continue; }
      id = idEnv.trim();
      auth = 'Key ' + Buffer.from(`${id}:${chave}`, 'utf8').toString('base64');
    } else { avisos.push(`${sufixo}: sem valor no arquivo; ficou de fora`); continue; }
    const lido = { sufixo, authEnv, id, auth };
    const i = lidos.findIndex((x) => x.id === id);
    if (i < 0) { lidos.push(lido); continue; }
    // O mesmo bot em duas variáveis: vale a que o bots.json já usa; sem isso, a primeira.
    if (existentes.some((e) => e.id === id && e.authEnv === authEnv)) {
      avisos.push(`${lidos[i].sufixo}: é o mesmo bot (${id}) de ${sufixo}; vale ${sufixo}, que é a variável do bots.json`);
      lidos[i] = lido;
    } else avisos.push(`${sufixo}: é o mesmo bot (${id}) de ${lidos[i].sufixo}; vale ${lidos[i].sufixo}`);
  }

  // Qual cadastro é o de cada bot: primeiro todos os ids, depois as variáveis, depois os nomes.
  const nomeDe = (sufixo: string) => sufixo.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'bot';
  const achados = new Map<Lido, { e: (typeof existentes)[number]; por: 'id' | 'variavel' | 'nome' }>();
  const tomados = new Set<string>();
  const procurar = (por: 'id' | 'variavel' | 'nome', bate: (e: (typeof existentes)[number], l: Lido) => boolean) => {
    for (const l of lidos) {
      if (achados.has(l)) continue;
      const cand = existentes.filter((e) => !tomados.has(e.nome) && bate(e, l));
      const e = cand.find((x) => x.authEnv === l.authEnv) || cand[0];
      if (e) { achados.set(l, { e, por }); tomados.add(e.nome); }
    }
  };
  procurar('id', (e, l) => e.id === l.id);
  procurar('variavel', (e, l) => e.authEnv === l.authEnv);
  procurar('nome', (e, l) => nomeDe(e.nome) === nomeDe(l.sufixo));

  const nomesUsados = new Set(Object.keys(cadastrados).map((n) => n.toLowerCase()));
  const nomeLivre = (base: string) => { let nome = base; for (let n = 2; nomesUsados.has(nome); n++) nome = `${base}-${n}`; nomesUsados.add(nome); return nome; };
  const bots: BotDoEnv[] = lidos.map((l) => {
    const { sufixo, authEnv, id, auth } = l;
    const doNome = ambienteDoNome(sufixo, id);
    if (!doNome && api.ambienteNoNome(sufixo) && api.ambienteNoId(id)) avisos.push(`${sufixo}: o nome diz ${api.ambienteNoNome(sufixo)!.toUpperCase()} e o id (${id}) diz ${api.ambienteNoId(id)!.toUpperCase()}`);
    const achado = achados.get(l);
    if (!achado) {
      const base = nomeDe(sufixo);
      const nome = nomeLivre(base);
      if (nome !== base) avisos.push(`${sufixo}: o nome "${base}" já é de outro bot; este fica como "${nome}"`);
      return { nome, sufixo, id, ambiente: doNome, authEnv, auth, cadastrado: false, mudancas: [] };
    }
    const { e, por } = achado;
    // O mesmo bot fica com o ambiente que a pessoa escreveu; o nome no .env é só uma pista.
    const ambiente = por === 'id' && e.ambiente ? e.ambiente : doNome;
    if (por === 'id' && e.ambiente && doNome && doNome !== e.ambiente) avisos.push(`${e.nome}: pelo nome no .env ou pelo id parece ${doNome.toUpperCase()}, mas o bots.json diz ${e.ambiente.toUpperCase()}; o ambiente não muda na importação, corrija no bots.json se for o caso`);
    // Uma variável não pode servir a dois cadastros.
    const donoDaVariavel = existentes.find((x) => x !== e && x.authEnv === authEnv);
    if (donoDaVariavel) avisos.push(`${e.nome}: ${authEnv} já é a variável de ${donoDaVariavel.nome} no bots.json; a de ${e.nome} não muda`);
    const b: BotDoEnv = { nome: e.nome, sufixo, id, ambiente, authEnv: donoDaVariavel ? e.authEnv ?? '' : authEnv, auth, cadastrado: true, por, idAtual: e.id, mudancas: [] };
    if (por === 'nome') b.nomeLivre = nomeLivre(nomeDe(sufixo));
    b.mudancas = mudancasDoCadastro(b, cadastrados[e.nome]);
    return b;
  });
  if (!sufixos.length) problemas.push('o arquivo não tem nenhuma chave de bot (BLIP_AUTH_<NOME>, ou BLIP_ID_<NOME> e BLIP_ACCESSKEY_<NOME>)');
  return { url: env.BLIP_COMMANDS_URL ? env.BLIP_COMMANDS_URL.trim() : null, bots, avisos, problemas };
}

// O que a importação muda no cadastro de um bot que já existe. ambiente null: ainda falta a pessoa escolher.
export function mudancasDoCadastro(b: BotDoEnv, atual: any): MudancaDoCadastro[] {
  const m: MudancaDoCadastro[] = [];
  const ve = (campo: MudancaDoCadastro['campo'], para: string | null) => { const de = textoOuNada(atual?.[campo]); if (de !== (para || null)) m.push({ campo, de, para }); };
  ve('id', b.id); ve('ambiente', b.ambiente); ve('authEnv', b.authEnv);
  return m;
}
const CAMPO = { id: 'id', ambiente: 'ambiente', authEnv: 'variável' };
export const textoDaMudanca = (m: MudancaDoCadastro): string => {
  const v = (x: string | null) => (!x ? '(vazio)' : m.campo !== 'ambiente' ? x : AMBIENTES.includes(x as Ambiente) ? x.toUpperCase() : `"${x}" (não vale)`);
  return `${CAMPO[m.campo]}: ${v(m.de)} → ${v(m.para)}`;
};

// Bateu só pelo nome e a pessoa preferiu ficar com os dois: entra como outro bot, com o nome livre.
export const comoOutroBot = (b: BotDoEnv): BotDoEnv => ({ ...b, nome: b.nomeLivre as string, authEnv: `BLIP_AUTH_${b.sufixo}`, cadastrado: false, por: undefined, idAtual: undefined, nomeLivre: undefined, mudancas: [] });

// Variáveis que ficaram em mais de um cadastro: no CLI, a mesma chave serviria aos dois.
export function variaveisRepetidas(texto: string): string[] {
  const por = new Map<string, string[]>();
  for (const [nome, b] of Object.entries(lerBots(texto).cadastros)) { const v = textoOuNada(b?.authEnv); if (v) por.set(v, [...(por.get(v) || []), nome]); }
  return [...por].filter(([, nomes]) => nomes.length > 1).map(([v, nomes]) => `${v} está em ${nomes.join(' e ')} no bots.json: deixe cada bot com a sua variável`);
}

// O bots.json com os bots do .env: os novos entram e os cadastrados têm só id, ambiente e authEnv
// trocados (nunca a chave). Os outros campos, os outros bots e a ordem ficam como estavam. Sem nada a
// mudar, devolve o próprio texto.
export function botsJsonDoEnv(texto: string | null, doEnv: Array<BotDoEnv | NovoBot>): string {
  const dados = texto ? JSON.parse(texto.replace(/^\uFEFF/, '')) : { bots: {} };
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new Error('bots.json não é um objeto');
  if (!dados.bots || typeof dados.bots !== 'object' || Array.isArray(dados.bots)) dados.bots = {};
  let mudou = false;
  for (const b of doEnv) {
    if (!b.ambiente) throw new Error(`${b.nome}: falta o ambiente`);
    const atual = Object.prototype.hasOwnProperty.call(dados.bots, b.nome) ? dados.bots[b.nome] : undefined;
    if (!b.cadastrado && atual !== undefined) throw new Error(`${b.nome}: já existe no bots.json`);
    if (b.cadastrado && !mudancasDoCadastro(b as BotDoEnv, atual).length) continue;
    dados.bots[b.nome] = { ...(atual && typeof atual === 'object' && !Array.isArray(atual) ? atual : {}), id: b.id, ambiente: b.ambiente, ...(b.authEnv ? { authEnv: b.authEnv } : {}) };
    mudou = true;
  }
  return texto && !mudou ? texto : JSON.stringify(dados, null, 2) + '\n';
}

// Criar bot, que só o blipflow-simulador faz por aqui. O nome segue a regra dele e não pode repetir um do bots.json.
export interface NovoBot { nome: string; id: string; ambiente: Ambiente; authEnv?: string; cadastrado: false }
export function conferirNomeDeBotNovo(nome: string, bots: Record<string, unknown>): string | null {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(nome)) return 'use só letras minúsculas, números e hífen';
  return Object.prototype.hasOwnProperty.call(bots, nome) ? `já existe um bot "${nome}" no bots.json` : null;
}
// bot e credencial: de um bot simulado qualquer, que autoriza o pedido. Devolve o cadastro e a chave do novo.
export async function criarBotNoSimulador(o: { bot: BotCadastro; credencial: Credencial; nome: string; ambiente: Ambiente; fetchImpl?: typeof fetch }): Promise<{ novo: NovoBot; credencial: Credencial }> {
  const client = api.criarCliente({ bot: o.bot, auth: o.credencial.auth, url: o.credencial.url, fetchImpl: o.fetchImpl });
  const r = await client.criarBotSimulado({ nome: o.nome, ambiente: o.ambiente });
  if (!r || typeof r.id !== 'string' || !api.chaveSimulada(r.chave)) throw new Error('a resposta não traz uma chave simulada: nada foi guardado');
  return {
    novo: { nome: r.nome, id: r.id, ambiente: r.ambiente, ...(r.authEnv ? { authEnv: r.authEnv } : {}), cadastrado: false },
    credencial: { auth: r.chave, url: o.credencial.url },
  };
}

// O texto guardado no cofre volta a ser credencial (null se faltar ou estiver estragado).
export function lerCredencial(guardado: string | undefined | null): Credencial | null {
  if (!guardado) return null;
  try {
    const c = JSON.parse(guardado);
    return c && typeof c.auth === 'string' && /^Key\s+\S+/.test(c.auth) && typeof c.url === 'string' && c.url ? { auth: c.auth, url: c.url } : null;
  } catch { return null; }
}
export const guardarCredencial = (c: Credencial) => JSON.stringify({ auth: c.auth, url: c.url });

// Última barreira antes de qualquer texto ir para a tela: tira o cabeçalho, o base64, o "id:chave" e a
// chave de cada credencial conhecida, se por acaso aparecerem numa mensagem de erro.
export function semSegredos(texto: string, creds: (Credencial | null | undefined)[]): string {
  let t = String(texto);
  for (const c of creds) {
    if (!c) continue;
    const b64 = c.auth.replace(/^Key\s+/, '').trim();
    const claro = Buffer.from(b64, 'base64').toString('utf8');
    const chave = claro.slice(claro.indexOf(':') + 1);
    for (const s of [c.auth, b64, claro, chave].filter((x) => x && x.length >= 4).sort((a, b) => b.length - a.length)) t = t.split(s).join('•••');
  }
  return t;
}

const carimbo = (d: Date) => d.toISOString().replace(/[:.]/g, '-');
export const pastaDoBackup = (raiz: string, bot: BotCadastro, agora = new Date()) => path.join(raiz, 'backups', `${bot.id}_completo_${carimbo(agora)}`);
export const pastaDosRecursos = (raiz: string, bot: BotCadastro, agora = new Date()) => path.join(raiz, 'recursos-baixados', `${bot.id}_${carimbo(agora)}`);
export const arquivoDoPull = (raiz: string, bot: BotCadastro, parte = 'fluxo', tipo = 'rascunho', data = new Date()) => path.join(raiz, 'fluxos-baixados', api.nomeDoPull({ bot, parte, tipo, data }));

// Arquivos de pull do rascunho do fluxo de um bot numa pasta, do mais novo para o mais velho: as bases do push.
export function basesDoPull(pasta: string, bot: BotCadastro, parte: ParteDoPush = 'fluxo'): string[] {
  if (!fs.existsSync(pasta)) return [];
  const prefixo = `${bot.id}_${parte}_rascunho_`;
  return fs.readdirSync(pasta).filter((f) => f.startsWith(prefixo) && f.endsWith('.json'))
    .map((f) => path.join(pasta, f)).map((f) => ({ f, t: fs.statSync(f).mtimeMs })).sort((a, b) => b.t - a.t).map((x) => x.f);
}

export interface Opcoes { fetchImpl?: typeof fetch; leitura?: Leitura }
export const cliente = (bot: BotCadastro, cred: Credencial, escrita = false, o: Opcoes = {}): Cliente =>
  api.criarCliente({ bot, auth: cred.auth, url: cred.url, permitirEscrita: escrita, fetchImpl: o.fetchImpl });

// Proxy do sistema, para o doctor explicar uma falha de rede; nada mais do ambiente entra.
export function ambienteDeProxy(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const r: Record<string, string | undefined> = {};
  for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NODE_USE_ENV_PROXY']) if (env[k] !== undefined) r[k] = env[k];
  return r;
}

// doctor de vários bots, cada um com a chave e o endereço que estão no cofre. Bot sem chave aparece como erro.
export async function doctorDosBots(o: Opcoes & {
  raiz: string; bots: Record<string, BotCadastro>; credenciais: Record<string, Credencial | null>; nomes?: string[];
  cabecalho?: string; ambiente?: Record<string, string | undefined>; prazoMs?: number; offline?: boolean;
}): Promise<{ texto: string; erros: number; avisos: number; ok: number; itens: ItemDoctor[] }> {
  const nomes = o.nomes && o.nomes.length ? o.nomes : Object.keys(o.bots);
  const itens: ItemDoctor[] = [];
  const vistos = new Set<string>();
  const add = (i: ItemDoctor) => { const k = `${i.secao}\u0000${i.texto}`; if (!vistos.has(k)) { vistos.add(k); itens.push(i); } };
  add({ secao: 'Arquivos', nivel: 'ok', texto: `bots.json com ${Object.keys(o.bots).length} bot(s): ${Object.keys(o.bots).join(', ')}` });
  for (const nome of nomes) {
    const bot = o.bots[nome];
    if (!bot) { add({ secao: `Bot ${nome}`, nivel: 'erro', texto: `bot "${nome}" não está no bots.json` }); continue; }
    const cred = o.credenciais[nome];
    if (!cred) {
      add({ secao: `Bot ${nome}`, nivel: 'ok', texto: `ambiente ${bot.ambiente}${bot.ambiente === 'prd' ? ': somente leitura' : ''}` });
      add({ secao: `Bot ${nome}`, nivel: 'erro', texto: 'sem chave no cofre do VS Code: use "Blipflow: Adicionar chave do bot"' });
      continue;
    }
    const r = await api.diagnosticar({
      raiz: o.raiz, ambiente: o.ambiente || {}, nome, bots: { [nome]: bot }, credenciais: { [nome]: cred.auth }, url: cred.url,
      offline: o.offline, fetchImpl: o.fetchImpl, leitura: o.leitura, prazoMs: o.prazoMs,
    });
    for (const i of r.itens) {
      if (/informados por parâmetro/.test(i.texto)) continue;
      add({ ...i, texto: i.texto.replace(/chave informada por parâmetro/g, 'chave no cofre do VS Code').replace(/o push vai pedir --aceitar-rascunho/, 'o push vai perguntar antes de seguir') });
    }
  }
  const conta = (nv: ItemDoctor['nivel']) => itens.filter((i) => i.nivel === nv).length;
  const r = { itens, ok: conta('ok'), erros: conta('erro'), avisos: conta('aviso') };
  const texto = (o.cabecalho ? o.cabecalho + '\n\n' : '') + api.relatorioDoctor(r);
  return { texto, ...r };
}

// pull: grava a parte lida do bot num arquivo, no formato do CLI (JSON com 2 espaços). Com registroEm (a
// pasta backups/), o pull do rascunho do fluxo deixa o registro que o indicador da barra de status usa.
export async function pullDoBot(o: Opcoes & { bot: BotCadastro; cred: Credencial; tipo?: 'rascunho' | 'publicado'; parte?: 'fluxo' | 'acoes-globais' | 'configuracao'; arquivo: string; registroEm?: string }) {
  const r = await api.baixarParte({ client: cliente(o.bot, o.cred, false, o), tipo: o.tipo, parte: o.parte, leitura: o.leitura });
  fs.mkdirSync(path.dirname(o.arquivo), { recursive: true });
  fs.writeFileSync(o.arquivo, JSON.stringify(r.dados, null, 2), 'utf8');
  // Sem o registro, o pull vale do mesmo jeito.
  let semRegistro = '';
  if (o.registroEm && r.tipo === 'rascunho' && r.parte === 'fluxo') {
    try { api.registrarPull({ pasta: o.registroEm, bot: o.bot, dados: r.dados }); } catch (e) { semRegistro = `\n  ! o registro do pull não foi gravado em ${o.registroEm}: ${(e as Error).message}`; }
  }
  const conteudo = r.blocos !== null ? `${r.blocos} blocos` : `${r.itens} itens no primeiro nível`;
  return { arquivo: o.arquivo, tipo: r.tipo, parte: r.parte, itens: r.itens, blocos: r.blocos, texto: `pull ${o.bot.id} --tipo ${r.tipo} --parte ${r.parte}\n  ✓ ${r.bucket}: ${conteudo}\nSalvo em ${o.arquivo}${semRegistro}` };
}

export async function backupDoBot(o: Opcoes & { bot: BotCadastro; nome: string; cred: Credencial; pasta: string; semRecursos?: boolean }) {
  const r = await api.fazerBackup({ client: cliente(o.bot, o.cred, false, o), bot: o.bot, nome: o.nome, pasta: o.pasta, semRecursos: o.semRecursos, leitura: o.leitura });
  return { ...r, texto: api.relatorioBackup(r) };
}

export function textoDaVerificacao(pasta: string, r: ReturnType<typeof api.verificarBackup>): string {
  const sim = { ok: '✓', erro: '✗', info: '·' };
  return [`backup --verificar ${pasta}`, `Backup de ${r.manifesto.bot || r.manifesto.id} (${r.manifesto.id}) de ${r.manifesto.data}`, ...r.itens.map((i) => `  ${sim[i.nivel]} ${i.texto}`),
    '', `${r.itens.filter((i) => i.nivel === 'ok').length} arquivo(s) conferem · ${r.erros} erro(s)`].join('\n');
}

export async function recursosPullDoBot(o: Opcoes & { bot: BotCadastro; nome: string; cred: Credencial; pasta: string; nomes?: string[] }) {
  const r = await api.baixarRecursos({ client: cliente(o.bot, o.cred, false, o), bot: o.bot, nome: o.nome, nomes: o.nomes, pasta: o.pasta, leitura: o.leitura });
  const m = r.manifesto;
  const l = [`recursos pull ${o.nome}`, ...m.recursos.map((x) => `  ✓ ${x.arquivo}  ${x.tipo}, ${x.bytes} bytes`), ...m.pulados.map((x) => `  ! ${x.nome} não foi baixado: ${x.motivo}`),
    `${m.recursos.length} Recurso(s) salvos em ${r.pasta}${o.nomes && o.nomes.length ? '' : ` (o bot tem ${m.totalNoBot})`}.`];
  return { ...r, texto: l.join('\n') };
}

// Um bot para ler (o roteador, ou os outros do bots.json) com o cliente dele, ou por que não dá para ler.
function botParaLer(r: RoteadorDoBot, o: Opcoes) {
  return !r.bot ? { nome: r.nome, erro: 'ele não está no bots.json' } : !r.cred ? { nome: r.nome, bot: r.bot, erro: 'sem chave no cofre' } : { nome: r.nome, bot: r.bot, client: cliente(r.bot, r.cred, false, o) };
}

const roteadorParaLer = (o: Opcoes & { roteador: RoteadorDoBot | null }) => (o.roteador ? botParaLer(o.roteador, o) : null);

// Preparar conversa: baixa o que o fluxo usa do bot e do roteador (só leitura) para raiz/conversa-preparada/<id>/.
// outros: os outros bots do bots.json, para achar de onde vêm os Recursos que faltam; roteadorFixo: o do bots.json não se troca.
// fluxo: o já editado, sem baixar outro. O roteador é o do cadastro ou o que a pessoa escolheu.
export async function prepararDoBot(o: Opcoes & { bot: BotCadastro; nome: string; cred: Credencial; roteador: RoteadorDoBot | null; raiz: string; fluxo?: EntradaTexto; tipo?: 'rascunho' | 'publicado'; todos?: boolean; bots?: Record<string, BotCadastro>; outros?: () => Promise<RoteadorDoBot[]>; roteadorFixo?: boolean }) {
  const { outros } = o;
  const p = await api.prepararConversa({ client: cliente(o.bot, o.cred, false, o), bot: o.bot, nome: o.nome, roteador: roteadorParaLer(o), fluxo: o.fluxo, tipo: o.tipo, todos: o.todos, raiz: o.raiz, bots: o.bots, leitura: o.leitura, roteadorFixo: o.roteadorFixo, outrosBots: outros && (async () => (await outros()).map((r) => botParaLer(r, o))) });
  return { ...p, texto: `preparar conversa ${o.nome}\n${api.relatorioPreparo(p, { raiz: o.raiz, comando: false })}` };
}

// Conferir com o bot: relê o que a pasta preparada tem e diz o que mudou; com atualizar, troca só isso. Só lê do Blip.
export async function conferirPreparoDoBot(o: Opcoes & { bot: BotCadastro; nome: string; cred: Credencial; roteador: RoteadorDoBot | null; raiz: string; bots?: Record<string, BotCadastro>; atualizar?: boolean }) {
  const c = await api.conferirComBot({ client: cliente(o.bot, o.cred, false, o), bot: o.bot, nome: o.nome, roteador: roteadorParaLer(o), raiz: o.raiz, bots: o.bots, atualizar: o.atualizar, leitura: o.leitura });
  return { ...c, texto: `${o.atualizar ? 'atualizar' : 'conferir'} conversa ${o.nome}\n${api.relatorioDaConferenciaComBot(c, { raiz: o.raiz, comando: false })}` };
}

// O que dizer dos Recursos depois de baixar um fluxo: veio tudo, o que não veio, e de que roteador.
export function resumoDosRecursosDoFluxo(p: ConversaPreparada): { texto: string; faltam: string[] } {
  const usados = (p.preparo.usados as string[] | undefined) ?? []; const faltam = p.preparo.ausentes.map((x) => x.nome);
  if (!usados.length) return { texto: 'O fluxo não usa Recursos.', faltam };
  const de = p.preparo.roteador?.lido ? `, do bot e de ${p.preparo.roteador.nome}` : '';
  if (!faltam.length) return { texto: usados.length === 1 ? `O Recurso que ele usa veio junto${de}.` : `Os ${usados.length} Recursos que ele usa vieram junto${de}.`, faltam };
  return { texto: `${faltam.length === 1 ? 'Não veio 1 Recurso' : `Não vieram ${faltam.length} Recursos`} dos ${usados.length} que ele usa: ${faltam.slice(0, 4).join(', ')}${faltam.length > 4 ? ` e mais ${faltam.length - 4}` : ''}.`, faltam };
}

// Os serviços de um roteador, com a lista guardada na pasta do projeto (a conversa usa para achar os destinos). Só lê do Blip.
export async function servicosDoBot(o: Opcoes & { bot: BotCadastro; nome: string; cred: Credencial; raiz: string; bots?: Record<string, BotCadastro> }): Promise<{ servicos: ServicoDoRoteador[]; arquivo: string }> {
  const servicos = await api.lerServicosDoRoteador({ client: cliente(o.bot, o.cred, false, o), nome: o.nome, leitura: o.leitura });
  return { servicos, arquivo: api.gravarServicosDoRoteador({ raiz: o.raiz, bot: o.bot, nome: o.nome, servicos, bots: o.bots }) };
}

// Uma tarefa por item, poucas ao mesmo tempo. parar: não começa as que faltam.
export async function aosPoucos<T>(itens: T[], quantas: number, tarefa: (item: T) => Promise<void>, parar: () => boolean = () => false): Promise<void> {
  const fila = [...itens];
  await Promise.all(Array.from({ length: Math.min(quantas, fila.length) }, async () => { while (fila.length && !parar()) await tarefa(fila.shift()!); }));
}

// O roteador do último preparo deste bot, para não perguntar de novo quando o bots.json não diz qual é.
export function roteadorDoPreparo(raiz: string, bot: BotCadastro): string | null {
  try { const p = JSON.parse(fs.readFileSync(path.join(raiz, 'conversa-preparada', bot.id, 'preparo.json'), 'utf8')); return typeof p.roteador?.nome === 'string' ? p.roteador.nome : null; } catch { return null; }
}

// push do fluxo, em dois tempos. A simulação só lê (cliente sem escrita); a gravação refaz todas as
// conferências do blipflow no momento de gravar (rascunho igual à base, erros novos, backup e releitura).
// roteador: o do bot (campo "roteador" do bots.json), com a chave do cofre, ou o motivo de não dar para ler.
export interface RoteadorDoBot { nome: string; bot?: BotCadastro; cred?: Credencial | null }
type Push = Opcoes & { bot: BotCadastro; nome: string; cred: Credencial; fluxo: string; base: string; roteador?: RoteadorDoBot | null; aceitarRascunho?: boolean; aceitarErros?: boolean };
function roteadorDoPush(o: Push): Roteador | null {
  const r = o.roteador;
  if (!r) return null;
  if (!r.bot) return { nome: r.nome, erro: 'ele não está no bots.json' };
  if (!r.cred) return { nome: r.nome, erro: 'sem chave no cofre' };
  return { nome: r.nome, client: cliente(r.bot, r.cred, false, o) };
}
function lerFluxos(o: Push) {
  return { novo: api.lerFluxo(o.fluxo).fluxo, base: api.lerFluxo(o.base).fluxo };
}
export function textoDoPush(o: Push, r: ResultadoPush): string {
  const l = [`push ${o.nome} ${o.fluxo} --base ${o.base}`, api.relatorioDiff(r.plano), '', api.relatorioConferencia(r.conferencia)];
  const nomes = api.relatorioNomes(r.nomes);
  if (nomes) l.push('', nomes);
  if (r.gravado) l.push('', `Rascunho gravado e conferido. Backup: ${r.backup}`, 'Nada foi publicado: publique pelo Builder, depois de conferir.', AVISO_ABA);
  else if (r.plano.iguais) l.push('', 'Nada a enviar: o fluxo é igual ao rascunho do bot.');
  else l.push('', 'Simulação: nada foi gravado.');
  return l.join('\n');
}
export async function simularPush(o: Push): Promise<{ r: ResultadoPush; texto: string }> {
  if (o.bot.ambiente === 'prd') throw new Error('PRD é somente leitura: envio recusado');
  const { novo, base } = lerFluxos(o);
  const r = await api.enviarRascunho({ client: cliente(o.bot, o.cred, false, o), bot: o.bot, novo, base, contexto: api.contextoDoFluxo(o.fluxo), roteador: roteadorDoPush(o), aceitarRascunho: o.aceitarRascunho, aceitarErros: o.aceitarErros, confirmar: false });
  return { r, texto: textoDoPush(o, r) };
}
export async function gravarPush(o: Push & { backupDir: string }): Promise<{ r: ResultadoPush; texto: string }> {
  if (!podeGravar(o.bot)) throw new Error('PRD é somente leitura: envio recusado');
  const { novo, base } = lerFluxos(o);
  const r = await api.enviarRascunho({ client: cliente(o.bot, o.cred, true, o), bot: o.bot, novo, base, contexto: api.contextoDoFluxo(o.fluxo), aceitarRascunho: o.aceitarRascunho, aceitarErros: o.aceitarErros, confirmar: true, backupDir: o.backupDir });
  return { r, texto: textoDoPush(o, r) };
}

// Uma aba do Builder aberta antes do push não sabe do envio: ao salvar (basta arrastar um bloco), grava o
// fluxo antigo por cima, sem aviso (visto no Blip real em 22/12). A releitura logo depois do push não pega.
export const AVISO_ABA = 'Recarregue (F5) as abas do Builder deste bot que estavam abertas antes do push: ao salvar, uma aba antiga grava por cima o que foi enviado.';

// O resumo da caixa de confirmação do push. vigiarMinutos: quanto tempo a extensão relê o rascunho depois.
export function resumoDoPush(nome: string, bot: BotCadastro, r: ResultadoPush, vigiarMinutos = 0): string {
  const p = r.plano; const n = r.conferencia.novos.length;
  const nomes = r.nomes ? r.nomes.novos.map((x) => x.nome) : [];
  return [
    `Bot ${nome} (${bot.id}), ambiente ${bot.ambiente}.`,
    ...avisoDeAmbiente(nome, bot),
    `Blocos: ${p.adicionados.length} novo(s), ${p.removidos.length} removido(s), ${p.alterados.length} alterado(s).`,
    n ? `${n} erro(s) novo(s) do validar e do lint-fluxo em relação à base (veja o painel Saída).` : 'Nenhum erro novo do validar e do lint-fluxo em relação à base.',
    ...(nomes.length ? [`Sem definição (variável ou Recurso): ${nomes.slice(0, 3).join(', ')}${nomes.length > 3 ? ` e mais ${nomes.length - 3}` : ''} (veja o painel Saída).`] : []),
    'Antes de gravar, o rascunho atual vai para backups/. Só o rascunho muda: nada é publicado.',
    `Feche ou recarregue (F5) as abas do Builder de ${nome} abertas antes de agora: ao salvar, uma aba antiga desfaz este envio.${vigiarMinutos > 0 ? ` Depois de gravar, o rascunho é relido por ${vigiarMinutos} min e você é avisado se isso acontecer.` : ''}`,
  ].join('\n');
}

// O arquivo é de ações globais, e não um fluxo? Pelo nome que o pull dá, ou por ter as listas de ações
// de um bloco sem ser um fluxo. O JSON do "Baixar fluxo" ({ flow, globalActions }) segue como fluxo.
export function ehAcoesGlobais(arquivo: string): boolean {
  let d: any;
  try { d = JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, '')); } catch { return false; }
  if (/_acoes-globais_/.test(path.basename(arquivo))) return true;
  return !!d && typeof d === 'object' && (Array.isArray(d.$enteringCustomActions) || Array.isArray(d.$leavingCustomActions));
}

// push das ações globais, em dois tempos como o push do fluxo. As conferências são as do CLI
// (push --parte acoes-globais): cada permissão só vai quando a pessoa a deu.
type PushGlobais = Opcoes & { bot: BotCadastro; nome: string; cred: Credencial; arquivo: string; base: string; sobrescrever?: boolean; aceitarRascunho?: boolean; aceitarErros?: boolean };
async function enviarGlobais(o: PushGlobais, confirmar: boolean, backupDir?: string): Promise<{ r: ResultadoGlobais; texto: string }> {
  if (!podeGravar(o.bot)) throw new Error('PRD é somente leitura: envio recusado');
  const novo = api.lerAcoesGlobais(o.arquivo).valor; const base = api.lerAcoesGlobais(o.base).valor;
  const r = await api.enviarAcoesGlobais({ client: cliente(o.bot, o.cred, confirmar, o), bot: o.bot, novo, base, confirmar, sobrescrever: o.sobrescrever, aceitarRascunho: o.aceitarRascunho, aceitarErros: o.aceitarErros, backupDir, leitura: o.leitura });
  const l = [`push ${o.nome} ${o.arquivo} --parte acoes-globais --base ${o.base}`, api.relatorioAcoesGlobais(r.plano)];
  if (r.gravado) l.push('', `Ações globais gravadas no rascunho e conferidas.${r.backup ? ` Valores anteriores em ${r.backup}` : ''}`, 'Nada foi publicado: publique pelo Builder, depois de conferir.', AVISO_ABA);
  else if (r.plano.igual) l.push('', 'Nada a enviar: as ações globais são iguais às do rascunho do bot.');
  else l.push('', 'Simulação: nada foi gravado.');
  return { r, texto: l.join('\n') };
}
export const simularPushGlobais = (o: PushGlobais) => enviarGlobais(o, false);
export const gravarPushGlobais = (o: PushGlobais & { backupDir: string }) => enviarGlobais(o, true, o.backupDir);

// "n nova(s), …" das ações; sem a forma de um bloco, os campos diferentes.
function contagemDeAcoes(p: PlanoGlobais, verbos: [string, string, string]): string {
  return p.acoes ? `Ações globais: ${p.acoes.adicionadas.length} ${verbos[0]}, ${p.acoes.removidas.length} ${verbos[1]}, ${p.acoes.alteradas.length} ${verbos[2]}.`
    : `Ações globais: ${p.campos.length} campo(s) diferente(s).`;
}

export function resumoDoPushGlobais(nome: string, bot: BotCadastro, p: PlanoGlobais, vigiarMinutos = 0): string {
  const n = (p.segredosNovos || []).length;
  return [
    `Bot ${nome} (${bot.id}), ambiente ${bot.ambiente}.`,
    ...avisoDeAmbiente(nome, bot),
    contagemDeAcoes(p, ['nova(s)', 'removida(s)', 'alterada(s)']),
    ...(n ? [`${n} segredo(s) novo(s) escrito(s) nas ações globais (veja o painel Saída).`] : []),
    'Antes de gravar, as ações globais atuais vão para backups/. Só o rascunho muda: nada é publicado.',
    `Feche ou recarregue (F5) as abas do Builder de ${nome} abertas antes de agora: ao salvar, uma aba antiga desfaz este envio.${vigiarMinutos > 0 ? ` Depois de gravar, o rascunho é relido por ${vigiarMinutos} min e você é avisado se isso acontecer.` : ''}`,
  ].join('\n');
}

// As partes com um push registrado em backups/, a mais recente primeiro. Um registro ilegível também conta:
// quem pede a conferência ou o desfazer recebe o erro dele.
export function partesComPush(pasta: string, bot: BotCadastro): ParteDoPush[] {
  return (['fluxo', 'acoes-globais'] as ParteDoPush[]).map((parte) => {
    try { const u = api.lerUltimoPush({ pasta, bot, parte }); return u ? { parte, data: String(u.registro.data) } : null; } catch { return { parte, data: '' }; }
  }).filter((x): x is { parte: ParteDoPush; data: string } => !!x).sort((a, b) => b.data.localeCompare(a.data)).map((x) => x.parte);
}

// conferir-push: relê o rascunho e compara com o último push registrado em pasta (backups/). Só lê.
export async function conferirPushDoBot(o: Opcoes & { bot: BotCadastro; nome: string; cred: Credencial; pasta: string; parte?: ParteDoPush }): Promise<{ c: ConferenciaPush; texto: string }> {
  const c = await api.conferirUltimoPush({ client: cliente(o.bot, o.cred, false, o), bot: o.bot, parte: o.parte ?? 'fluxo', pasta: o.pasta, leitura: o.leitura });
  return { c, texto: api.relatorioUltimoPush(c, { nome: o.nome }) };
}

// desfazer-push (fluxo ou ações globais), em dois tempos como o push: a simulação só lê (cliente sem escrita); a gravação
// refaz as conferências (o rascunho ainda é o enviado?) e segue as guardas do envio. pasta: backups/.
type Desfazer = Opcoes & { bot: BotCadastro; nome: string; cred: Credencial; pasta: string; parte?: ParteDoPush };
async function desfazer(o: Desfazer, confirmar: boolean): Promise<{ r: ResultadoDesfazer; texto: string }> {
  if (!podeGravar(o.bot)) throw new Error('PRD é somente leitura: envio recusado');
  const r = await api.desfazerPush({ client: cliente(o.bot, o.cred, confirmar, o), bot: o.bot, parte: o.parte ?? 'fluxo', pasta: o.pasta, confirmar, leitura: o.leitura });
  return { r, texto: `desfazer-push ${o.nome}\n${api.relatorioDesfazer(r, { nome: o.nome })}${r.gravado ? `\nNada foi publicado: publique pelo Builder, depois de conferir.\n${AVISO_ABA}` : ''}` };
}
export const simularDesfazer = (o: Desfazer) => desfazer(o, false);
export const gravarDesfazer = (o: Desfazer) => desfazer(o, true);

// Por que não dá para desfazer, numa linha; null quando dá.
export function avisoDoDesfazer(nome: string, r: ResultadoDesfazer): string | null {
  switch (r.estado) {
    case 'pronto': return null;
    case 'sem-registro': return `Blipflow: nada a desfazer; nenhum push ${r.parte === 'acoes-globais' ? 'das ações globais' : 'do fluxo'} em ${nome} está registrado em backups/.`;
    case 'ja-e-volta': return `Blipflow: nada a desfazer; o último push em ${nome} já foi a volta do anterior.`;
    case 'ja-desfeito': return `Blipflow: nada a desfazer; o rascunho de ${nome} já é igual ao de antes do último push.`;
    case 'sem-antes': return `Blipflow: não dá para desfazer o push em ${nome}: a cópia do rascunho de antes dele não está mais em backups/.`;
    case 'mudou-depois': return `Blipflow: o push em ${nome} não foi desfeito: alguém mexeu no rascunho depois dele, e a volta apagaria esse trabalho.`;
  }
}

// O resumo da caixa de confirmação do desfazer.
export function resumoDoDesfazer(nome: string, bot: BotCadastro, r: ResultadoDesfazer, vigiarMinutos = 0): string {
  const n = r.conferencia?.novos.length ?? 0;
  const oQueMuda = () => {
    if (r.parte === 'acoes-globais') return contagemDeAcoes(r.plano as PlanoGlobais, ['volta(m)', 'sai(em)', 'alterada(s)']);
    const p = r.plano as ResultadoDiff;
    return `Blocos: ${p.adicionados.length} volta(m), ${p.removidos.length} sai(em), ${p.alterados.length} alterado(s).`;
  };
  return [
    `Bot ${nome} (${bot.id}), ambiente ${bot.ambiente}.`,
    ...avisoDeAmbiente(nome, bot),
    `${r.parte === 'acoes-globais' ? 'O rascunho das ações globais' : 'O rascunho'} volta à cópia de antes do push de ${r.registro?.data}.`,
    oQueMuda(),
    ...(n ? [`Voltam também ${n} erro(s) que o push tinha corrigido (veja o painel Saída).`] : []),
    ...(r.publicado ? ['O push já foi publicado: o bot continua no ar com ele até alguém publicar de novo pelo Builder.'] : []),
    'Antes de gravar, o rascunho atual vai para backups/. Só o rascunho muda: nada é publicado.',
    `Feche ou recarregue (F5) as abas do Builder de ${nome} abertas antes de agora: ao salvar, uma aba antiga desfaz esta volta.${vigiarMinutos > 0 ? ` Depois de gravar, o rascunho é relido por ${vigiarMinutos} min e você é avisado se isso acontecer.` : ''}`,
  ].join('\n');
}

// A notificação quando o rascunho deixou de ser o enviado; null enquanto confere (ou sem registro).
export function avisoDoPush(nomeDoBot: string, c: ConferenciaPush): string | null {
  const nome = c.parte === 'acoes-globais' ? `${nomeDoBot} (ações globais)` : nomeDoBot;
  if (c.estado === 'desfeito') {
    const n = (c.desfeitas || []).length;
    return `Blipflow: ${n} mudança(s) do push em ${nome} voltaram ao que eram antes dele. Uma aba do Builder aberta antes do push provavelmente salvou por cima.`;
  }
  if (c.estado === 'mudou') return `Blipflow: o rascunho de ${nome} mudou depois do push, sem desfazer o que foi enviado (alguém editou no Builder?).`;
  return null;
}

// Para "Ver diferenças": grava o rascunho relido ao lado do enviado (ou do baixado), em backups/.
export function gravarRascunhoRelido(c: ConferenciaPush, agora = new Date()): string {
  const arq = path.join(c.pasta, `${c.bot}_${c.parte}_rascunho-depois-do-${c.referencia ?? 'push'}_${agora.toISOString().replace(/[:.]/g, '-')}.json`);
  fs.mkdirSync(c.pasta, { recursive: true });
  fs.writeFileSync(arq, JSON.stringify(c.atual, null, 2), 'utf8');
  return arq;
}

// Recursos: a mesma ideia, com a pasta de Recursos (de um "recursos pull" ou escrita à mão).
type Recursos = Opcoes & { bot: BotCadastro; nome: string; cred: Credencial; pasta: string; nomes?: string[]; sobrescrever?: boolean };
export function textoDosRecursos(o: Recursos, r: { gravado: boolean; plano: PlanoRecursos; backup?: string | null }): string {
  const l = [`recursos push ${o.nome} ${o.pasta}`, api.relatorioEnvioRecursos(r.plano)];
  if (r.gravado) l.push('', `Recursos gravados e conferidos.${r.backup ? ` Valores anteriores em ${r.backup}` : ''}`);
  else if (!r.plano.aGravar.length) l.push('', 'Nada a enviar: a pasta é igual ao bot.');
  else l.push('', 'Simulação: nada foi gravado.');
  return l.join('\n');
}
export async function simularRecursos(o: Recursos) {
  if (o.bot.ambiente === 'prd') throw new Error('PRD é somente leitura: envio recusado');
  const r = await api.enviarRecursos({ client: cliente(o.bot, o.cred, false, o), bot: o.bot, nome: o.nome, pasta: o.pasta, nomes: o.nomes, confirmar: false, leitura: o.leitura });
  return { r, texto: textoDosRecursos(o, r) };
}
export async function gravarRecursos(o: Recursos & { backupDir: string }) {
  if (!podeGravar(o.bot)) throw new Error('PRD é somente leitura: envio recusado');
  const r = await api.enviarRecursos({ client: cliente(o.bot, o.cred, true, o), bot: o.bot, nome: o.nome, pasta: o.pasta, nomes: o.nomes, confirmar: true, sobrescrever: o.sobrescrever, backupDir: o.backupDir, leitura: o.leitura });
  return { r, texto: textoDosRecursos(o, r) };
}
export function resumoDosRecursos(nome: string, bot: BotCadastro, plano: PlanoRecursos): string {
  const n = (a: string) => plano.itens.filter((i) => i.acao === a).length;
  const l = [`Bot ${nome} (${bot.id}), ambiente ${bot.ambiente}.`, ...avisoDeAmbiente(nome, bot), `Recursos: ${n('novo')} novo(s), ${n('alterado')} alterado(s), ${n('igual')} igual(is).`];
  if (plano.semConferencia.length) l.push(`${plano.semConferencia.length} Recurso(s) gravariam por cima de um valor não conferido: ${plano.semConferencia.map((i) => `${i.nome} (${i.semConferencia})`).join('; ')}.`);
  l.push('Os valores substituídos vão para backups/. Recursos do bot que não estão na pasta não são tocados.');
  return l.join('\n');
}

// Um lado da comparação de bots. roteador: como no preparo, o bot e a chave dele (para os Recursos).
export interface BotAComparar { nome: string; bot: BotCadastro; cred: Credencial; roteador: { nome: string; bot?: BotCadastro; cred?: Credencial | null } | null }

// comparar-bots: só lê dos dois bots. raiz: a pasta do projeto, onde fica o equivalencias.json.
export async function compararDoisBots(o: Opcoes & { origem: BotAComparar; destino: BotAComparar; tipo: 'rascunho' | 'publicado'; raiz: string }) {
  const lado = (x: BotAComparar) => ({
    nome: x.nome, bot: x.bot, client: cliente(x.bot, x.cred, false, o),
    roteador: !x.roteador ? null : x.roteador.bot && x.roteador.cred
      ? { nome: x.roteador.nome, client: cliente(x.roteador.bot, x.roteador.cred, false, o) }
      : { nome: x.roteador.nome, erro: 'sem cadastro ou sem chave no cofre' },
  });
  const arquivo = path.join(o.raiz, api.ARQUIVO_EQUIVALENCIAS);
  const temArquivo = fs.existsSync(arquivo);
  const r = await api.compararBots({ origem: lado(o.origem), destino: lado(o.destino), tipo: o.tipo, equivalencias: temArquivo ? api.lerEquivalencias(arquivo) : [], leitura: o.leitura });
  const texto = api.relatorioComparacaoDeBots(r) + (temArquivo ? `\nEquivalências: ${arquivo}` : '');
  return { r, texto, markdown: api.relatorioComparacaoDeBotsMd(r) };
}

// procurar em todos os bots: só lê. cred null: o bot entra na lista com o motivo, e os outros seguem.
// raiz: a pasta do projeto, onde fica a cópia local (busca-local/, que o git ignora).
export async function procurarNosBots(o: Opcoes & { bots: { nome: string; bot: BotCadastro; cred: Credencial | null }[]; termo: string; regex?: boolean; tipo: 'rascunho' | 'publicado'; offline?: boolean; raiz: string }) {
  const bots = o.bots.map((b) => (b.cred ? { nome: b.nome, bot: b.bot, client: cliente(b.bot, b.cred, false, o) } : { nome: b.nome, bot: b.bot, erro: 'sem chave no cofre' }));
  const r = await api.procurarNosBots(o.termo, { bots, regex: o.regex, tipo: o.tipo, offline: o.offline, pasta: path.join(o.raiz, 'busca-local'), leitura: o.leitura });
  return { r, texto: api.relatorioProcura(r) };
}
