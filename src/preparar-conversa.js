'use strict';
// Preparar conversa: baixa de um bot DEV ou HMG, e do roteador dele, tudo de que um fluxo precisa para a conversa
// simulada, e diz antes da conversa o que ainda falta. Só lê do Blip; bot de produção é recusado.
//
//   conversa-preparada/
//     .gitignore               "*": nada daqui vai para o Git, em projeto nenhum
//     <id do bot>/
//       preparo.json           de que bot e roteador, quando, os fluxos e o SHA-256 de cada parte
//       acoes-globais.json
//       configuracao.json
//       recursos/              os do bot que o fluxo e as ações globais usam (formato do recursos pull)
//       recursos-do-roteador/  os do roteador
//       respostas-http.json    o que não se baixa, já montado a partir do fluxo, para a pessoa completar com
//       valores.json           valores fictícios (informados.js); preparar de novo nunca troca o que ela pôs
//
// O que parece senha ou token (segredos.js) é gravado como "(oculto)". A conversa acha a pasta sozinha, pelo nome
// que o pull dá ao arquivo do fluxo ou pela lista de fluxos do preparo.json (fontesDaConversa); um roteiro, não.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const F = require('./flow');
const V = require('./variaveis');
const DEF = require('./definicoes');
const R = require('./recursos');
const RA = require('./recurso-ausente');
const AR = require('./achar-roteador');
const AG = require('./acoes-globais');
const C = require('./conversa');
const S = require('./segredos');
const UP = require('./ultimo-push');
const I = require('./informados');

// No Windows, o antivírus ou o próprio editor pode segurar por instantes uma pasta que acabou de ser gravada, e
// trocar o nome dela ou apagá-la dá EPERM. Tenta de novo por até 2 segundos; qualquer outro erro sai na hora. A
// espera é síncrona de propósito: ninguém vê a pasta entre a saída da anterior e a entrada da nova.
const PRESO = ['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'];
const ESPERAS = [25, 50, 100, 200, 400, 500, 700];
function dormir(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { const fim = Date.now() + ms; while (Date.now() < fim); }
}
function insistir(fn) {
  for (const ms of ESPERAS) { try { return fn(); } catch (e) { if (!PRESO.includes(e.code)) throw e; dormir(ms); } }
  return fn();
}
const renomear = (de, para) => insistir(() => fs.renameSync(de, para));
const apagar = (pasta) => insistir(() => fs.rmSync(pasta, { recursive: true, force: true }));
const VB = require('./valores-do-blip');
const D = require('./destinos');
const { nomeBucket } = require('./client');
const { ambienteNoNome, ambienteNoId } = require('./ambiente');
const { semComentarios } = require('./lint-script');
const { valorDoRecurso } = require('./sandbox');

const PASTA = 'conversa-preparada';
const PREPARO = 'preparo.json';
const FORMATO = 1; // muda quando quem lê a pasta (a conversa, a extensão ou outro programa) precisa mudar
const GLOBAIS = 'acoes-globais.json';
const CONFIGURACAO = 'configuracao.json';
const DO_BOT = 'recursos';
const DO_ROTEADOR = 'recursos-do-roteador';
const VERSAO = require('../package.json').version;
const AVISO_GLOBAIS = 'a conversa simulada roda as ações globais em todo bloco; pela ajuda do Blip, a de entrada roda quando chega uma mensagem e a de saída antes de esperar a próxima (a confirmar num bot DEV). Uma que conta, sorteia ou faz requisição pode dar outro resultado aqui';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const jsonDe = (v) => Buffer.from(JSON.stringify(v, null, 2) + '\n', 'utf8');
const lerJson = (arq) => JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, ''));
const tira = (s) => String(s == null ? '' : s).trim();
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const ehPasta = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const comBarra = (p) => p.split(path.sep).join('/');
const mesmoCaminho = (a, b) => { const n = (x) => (process.platform === 'win32' ? path.resolve(x).toLowerCase() : path.resolve(x)); return n(a) === n(b); };
const listaDe = (nomes, max = 8) => `${nomes.slice(0, max).map((n) => `"${n}"`).join(', ')}${nomes.length > max ? ` e mais ${nomes.length - max}` : ''}`;

// ---- de que o fluxo precisa ----

const { acoesDo, blocosCom } = I;

// Um item por nome, com os lugares em que aparece (sem repetir o bloco e a ação).
function porNome(usos) {
  const m = new Map();
  for (const u of usos) {
    if (!m.has(u.nome)) m.set(u.nome, []);
    const l = m.get(u.nome);
    if (!l.some((x) => x.blocoId === u.blocoId && x.acao === (u.acao || null))) l.push({ bloco: tira(u.bloco), blocoId: u.blocoId, acao: u.acao || null });
  }
  return m;
}

// Os nomes de Recurso que o fluxo e as ações globais usam, e as ações que montam o nome na hora.
function recursosDoFluxo(lido) {
  const n = DEF.nomesDoFluxo(lido.fluxo, lido.globais, { comGlobais: true });
  return { nomes: [...new Set(n.recursos.map((u) => u.nome))].sort((a, b) => a.localeCompare(b)), montados: n.recursosMontados };
}

// ---- a pasta preparada ----

// Lê o preparo.json de uma pasta. null: não há; { problema }: há, mas não serve.
function lerPreparo(pasta) {
  const arq = path.join(pasta, PREPARO);
  if (!fs.existsSync(arq)) return null;
  let p;
  try { p = lerJson(arq); } catch { return { problema: `${arq} não é um JSON válido; prepare a conversa de novo` }; }
  if (!p || typeof p !== 'object' || !p.bot || typeof p.bot.id !== 'string') return { problema: `${arq} não diz de que bot é; prepare a conversa de novo` };
  if (p.formato !== FORMATO) return { problema: `${arq} é do formato ${JSON.stringify(p.formato)}, e este blipflow lê o ${FORMATO}; prepare a conversa de novo` };
  return { pasta, ...p };
}

// A pasta preparada de um fluxo. bot: o id do bot que a pessoa indicou. Sem ele, vale o preparo feito com este
// mesmo arquivo (o mais novo) e, depois, o do bot que o nome do arquivo diz (o pull começa pelo id dele; o backup,
// a pasta). A de outro bot só entra se a pessoa preparou este arquivo com ele. raiz: outra pasta onde procurar (a de quem chamou).
function acharPreparada({ arquivo = null, bot = null, raiz = null, bots } = {}) {
  const bases = [...new Set([...(arquivo ? RA.basesDoFluxo(arquivo) : []), ...(raiz ? [path.resolve(raiz)] : [])])];
  const nome = arquivo ? path.basename(arquivo) : ''; const pastaDoFluxo = arquivo ? path.basename(path.dirname(path.resolve(arquivo))) : '';
  // Pelo cadastro, um fluxo de um bot sem pasta não cai na de outro com id parecido.
  const cadastrado = arquivo ? RA.botsDoFluxo(arquivo, bots).find((b) => b.papel === 'bot') : null;
  for (const base of bases) {
    const dir = path.join(base, PASTA);
    if (!ehPasta(dir)) continue;
    const ids = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name).sort((a, b) => b.length - a.length);
    const doNome = ids.find((id) => (cadastrado ? id === cadastrado.id : nome.startsWith(`${id}_`) || pastaDoFluxo.startsWith(`${id}_completo_`)));
    const comEste = bot || !arquivo ? [] : ids.map((x) => ({ x, p: lerPreparo(path.join(dir, x)) }))
      .filter(({ p }) => p && Array.isArray(p.fluxos) && p.fluxos.some((f) => mesmoCaminho(path.resolve(base, f), arquivo)))
      .sort((a, b) => String(b.p.data).localeCompare(String(a.p.data)));
    const id = bot ? ids.find((x) => x === bot) : comEste.length ? comEste[0].x : doNome;
    if (!id) continue;
    const p = lerPreparo(path.join(dir, id));
    if (p) return { base, ...p };
  }
  return null;
}

// ---- de onde a conversa tira os Recursos e as ações globais ----

// As pastas de Recursos de uma pasta preparada, na ordem em que valem (com o contexto do roteador ligado, o do
// roteador vem primeiro; desligado, os dele não entram).
function pastasDoPreparo(p) {
  const bot = path.join(p.pasta, DO_BOT); const roteador = path.join(p.pasta, DO_ROTEADOR);
  const ligado = p.roteador && p.roteador.contexto !== false;
  return (ligado ? [roteador, bot] : [bot]).filter(ehPasta);
}

const contarAcoes = (g) => (g ? acoesDo(g).length : 0);

// arquivo: o do fluxo; lido: ele aberto. recursos e acoesGlobais: o que a pessoa escolheu (acoesGlobais false
// desliga). automatico: false não procura nada (um roteiro). bot: o nome ou o id do bot indicado. http, variaveis,
// contato, config e segredos: os informados por quem chamou, que valem mais que os dos arquivos da pasta preparada.
// Devolve { recursos (para simularConversa), acoesGlobais (idem), globais: { estado, arquivo, acoes },
// preparada (o preparo.json, com a pasta) ou null, bots (o do fluxo e o roteador), problemas, http, variaveis, contato,
// config e segredos (para simularConversa), bot ({ id }, para application.*) e informados (os arquivos, ou null) }.
// Estados das ações globais: escolhidas, envelope, ao-lado, preparada, nenhuma, ausentes (o bot é conhecido e elas
// não foram baixadas), desconhecidas e desligadas.
function fontesDaConversa({ arquivo = null, lido, recursos, acoesGlobais, raiz = process.cwd(), bots, bot = null, automatico = true, http = [], variaveis = {}, contato = {}, config = {}, segredos = {} } = {}) {
  const problemas = [];
  const cadastros = bots || {};
  const id = bot ? (cadastros[bot] && cadastros[bot].id) || bot : null;
  let preparada = automatico ? acharPreparada({ arquivo, bot: id, raiz, bots }) : null;
  if (preparada && preparada.problema) { problemas.push(preparada.problema); preparada = null; }
  const doFluxo = RA.botsDoFluxo(arquivo, bots);

  const escolhidos = recursos === undefined || recursos === null ? [] : Array.isArray(recursos) ? recursos : [recursos];
  const juntos = [...escolhidos, ...(preparada ? pastasDoPreparo(preparada) : [])];
  const informados = preparada ? I.lerInformados(preparada.pasta) : null;
  if (informados) problemas.push(...informados.problemas);
  const dono = doFluxo.find((b) => b.papel === 'bot');
  const r = {
    recursos: juntos.length > 1 ? juntos : juntos[0], acoesGlobais: undefined, globais: null, preparada, bots: doFluxo, problemas, informados,
    http: [...http, ...(informados ? informados.http : [])], variaveis: { ...(informados ? informados.variaveis : {}), ...variaveis },
    ...C.somarInformados(informados || {}, { contato, config, segredos }),
    bot: preparada ? { id: preparada.bot.id } : dono ? { id: dono.id } : null,
    projeto: D.projetoDe({ arquivo, raiz, bots, acharPreparada }), // para saber quem são os destinos dos redirecionamentos
  };
  if (r.projeto.problema) problemas.push(`${r.projeto.problema}; os destinos não foram conferidos`);

  const usar = (estado, arq, valor) => { r.acoesGlobais = arq; r.globais = { estado, arquivo: arq, acoes: contarAcoes(valor) }; return true; };
  const tentar = (estado, arq) => {
    if (!arq || !fs.existsSync(arq)) return false;
    try { return usar(estado, arq, AG.lerAcoesGlobais(arq).valor); } catch (e) { problemas.push(`${e.message}; as ações globais desse arquivo ficaram de fora`); return false; }
  };
  const daPreparada = () => preparada && preparada.acoesGlobais && preparada.acoesGlobais.arquivo && tentar('preparada', path.join(preparada.pasta, preparada.acoesGlobais.arquivo));
  // O preparo que leu este mesmo arquivo de fluxo tem as ações globais do mesmo momento que ele.
  const doMesmoMomento = preparada && preparada.fluxo && preparada.fluxo.arquivo && arquivo && mesmoCaminho(path.resolve(preparada.base, preparada.fluxo.arquivo), arquivo);
  if (acoesGlobais === false) { r.acoesGlobais = false; r.globais = { estado: 'desligadas', arquivo: null, acoes: 0 }; }
  else if (typeof acoesGlobais === 'string') usar('escolhidas', acoesGlobais, AG.lerAcoesGlobais(acoesGlobais).valor);
  else if (acoesGlobais) { r.acoesGlobais = acoesGlobais; r.globais = { estado: 'escolhidas', arquivo: null, acoes: contarAcoes(acoesGlobais) }; }
  else if (lido && lido.globais) r.globais = { estado: 'envelope', arquivo: null, acoes: contarAcoes(lido.globais) };
  else if (automatico && ((doMesmoMomento && daPreparada()) || tentar('ao-lado', arquivo && DEF.acoesGlobaisAoLado(arquivo)) || daPreparada())) { /* achou */ }
  else {
    const semNenhuma = (lido && lido.envelope) || (preparada && preparada.acoesGlobais);
    r.globais = { estado: semNenhuma ? 'nenhuma' : doFluxo.length ? 'ausentes' : 'desconhecidas', arquivo: null, acoes: 0 };
  }
  return r;
}

// O que simularConversa recebe das fontes.
const opcoesDasFontes = ({ recursos, acoesGlobais, http, variaveis, contato, config, segredos, bot }) => ({ recursos, acoesGlobais, http, variaveis, contato, config, segredos, bot });

// ---- a lista do que falta ----

const O_QUE_E = {
  ForwardToDesk: 'transferência para o Desk', LeavingFromDesk: 'saída do Desk', ProcessCommand: 'comando do Blip',
  ExecuteBlipFunction: 'função da Biblioteca', ExecuteTemplate: 'modelo (template)', CreateLead: 'cadastro de contato',
};
const PARA = 'para'; const VAZIO = 'vazio'; const NAO_FAZ = 'nao-faz';
const ORDEM = { [PARA]: 0, [VAZIO]: 1, [NAO_FAZ]: 2 };

// O script do Script 2.0 faz requisição? Só a resposta dela precisa ser informada; context e time a simulação tem.
function usaRequest(fonte) {
  const t = semComentarios(String(fonte || ''));
  return /(?<![.\w$])request\s*\./.test(t) && !/\b(?:var|let|const)\s+request\b|\([^()]*\brequest\b[^()]*\)\s*(?:=>|\{)/.test(t);
}

// O que falta para a conversa, sem rodá-la. lido: o fluxo com as ações globais que a conversa vai usar. fontes: o
// de fontesDaConversa. variaveis e http: os informados fora delas. externas: os nomes de variaveis-externas.json. Só nomes, nunca valores.
// Cada item: { tipo, marca: 'para' | 'vazio' | 'nao-faz', nome, texto, resolver: 'baixar' | 'baixar-todos' |
// 'informar' | 'corrigir' | null, usos: [{ bloco, blocoId, acao }], preencher }. "para": a conversa para se chegar ali.
// preencher: { arquivo, caminho } do item na pasta preparada (caminho null: ele ainda não está no arquivo), ou null.
function listarFaltas({ lido, fontes, variaveis: outras = {}, http: outrosHttp = [], externas = [] }) {
  const itens = [];
  const add = (tipo, marca, nome, texto, usos, resolver = null, preencher = null) => itens.push({ tipo, marca, nome, texto, resolver, usos, preencher });
  const http = [...outrosHttp, ...(fontes.http || [])]; const variaveis = { ...(fontes.variaveis || {}), ...outras };
  const nomes = DEF.nomesDoFluxo(lido.fluxo, lido.globais, { comGlobais: true });
  const p = fontes.preparada; const inf = fontes.informados;
  // Um valor do valores.json: o que dizer quando ele falta. secao e chave: onde ele fica no arquivo.
  const noArquivo = (nome) => `${PASTA}/${path.basename(p.pasta)}/${nome}`;
  const preencherValor = (secao, chave) => {
    if (!p) return { falta: true, campos: [], preencher: null, como: null };
    const caminho = [...secao.split('.'), chave]; const dono = secao.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), inf.bruto.valores);
    const existe = !!dono && Object.prototype.hasOwnProperty.call(dono, chave); const campos = existe ? I.vazios(dono[chave]) : [];
    return { falta: !existe || campos.length > 0, campos: campos.filter(Boolean), preencher: { arquivo: I.VALORES, caminho: existe ? caminho : null }, como: existe ? `preencha em ${noArquivo(I.VALORES)}` : null };
  };
  const faltaCampos = (v) => (v.campos.length ? `falta ${I.juntar(v.campos.slice(0, 5).map((c) => `"${c}"`))}; ` : '');

  // Recursos.
  const recursos = C.carregarRecursos(fontes.recursos);
  const tem = new Set(Object.keys(recursos));
  const noPreparo = new Map(((p && p.ausentes) || []).map((x) => [x.nome, x]));
  for (const [nome, usos] of porNome(nomes.recursos)) {
    const meus = nomes.recursos.filter((u) => u.nome === nome);
    const marca = meus.some((u) => u.forma === 'script' && (!tem.has(nome) || valorDoRecurso(recursos, nome, u.campo || '') === undefined)) ? PARA : VAZIO;
    if (!tem.has(nome)) {
      const x = noPreparo.get(nome);
      const perto = (x && x.sugestao) || DEF.parecido(nome, tem);
      const motivo = !p ? 'ainda não foi baixado' : x ? x.motivo : 'não estava no fluxo quando a conversa foi preparada; prepare de novo';
      add('recurso', marca, nome, `Recurso "${nome}": ${motivo}${perto ? `; o mais parecido é "${perto}"` : ''}`, usos, !p || !x || x.baixar ? 'baixar' : 'corrigir');
      continue;
    }
    for (const campo of new Set(meus.filter((u) => u.campo && valorDoRecurso(recursos, nome, u.campo) === undefined).map((u) => u.campo))) {
      add('recurso', meus.some((u) => u.campo === campo && u.forma === 'script') ? PARA : VAZIO, nome, `Recurso "${nome}": existe, mas não tem o campo "${campo}"`, porNome(meus.filter((u) => u.campo === campo)).get(nome), 'corrigir');
    }
  }
  if (nomes.recursosMontados.length && !(p && p.todos)) {
    const l = nomes.recursosMontados.map((m) => ({ ...m, nome: 'montado' }));
    add('recurso-montado', VAZIO, null, 'Recurso com o nome montado na hora: não dá para saber qual é; baixe todos os Recursos', porNome(l).get('montado'), 'baixar-todos');
  }

  // Ações globais.
  if (fontes.globais.estado === 'ausentes') add('acoes-globais', VAZIO, null, 'Ações globais: ainda não foram baixadas; o que elas gravam fica vazio', [], 'baixar');

  // Variáveis que ninguém grava, com as de variaveis-externas.json (elas vêm mesmo de fora).
  const pelaPessoa = new Set(Object.keys(outras).map((v) => v.replace(/^context\./i, '')));
  const doArquivo = (nome) => { const v = preencherValor('variaveis', nome); return v.preencher && v.preencher.caminho && !v.falta; };
  // Informada por fora (--var, um roteiro) ou completa no arquivo.
  const informada = (nome) => pelaPessoa.has(nome) || (Object.prototype.hasOwnProperty.call(variaveis, nome) && !(inf && Object.prototype.hasOwnProperty.call(inf.variaveis, nome))) || doArquivo(nome);
  for (const a of DEF.variaveisSemDefinicao(nomes, [])) {
    if (informada(a.nome)) continue;
    const v = preencherValor('variaveis', a.nome); const externa = externas.includes(a.nome);
    const sugestao = externa || (v.preencher && v.preencher.caminho) ? null : a.sugestao;
    add('variavel', VAZIO, a.nome, `Variável "${a.nome}": ${v.campos.length ? faltaCampos(v) : v.como ? 'vem de fora; ' : ''}${v.como || `nada no fluxo a grava; ${sugestao ? `a mais parecida é "${sugestao}"` : 'vem de fora'}`}`, porNome(nomes.lidas.filter((u) => u.nome === a.nome)).get(a.nome), sugestao ? 'corrigir' : 'informar', sugestao ? null : v.preencher);
  }
  for (const nome of DEF.DO_ROTEADOR) {
    const usos = nomes.lidas.filter((u) => u.nome === nome);
    if (!usos.length || informada(nome) || nomes.gravadas.has(nome)) continue;
    const v = preencherValor('variaveis', nome);
    add('variavel', VAZIO, nome, `Variável "${nome}": quem entrega é o roteador; ${faltaCampos(v)}${v.como || 'sem ela, o redirecionamento sai sem endereço'}`, porNome(usos).get(nome), 'informar', v.preencher);
  }

  // Requisições HTTP sem resposta simulada, scripts que o sandbox não roda e ações que a simulação não faz.
  const gravados = I.contatoGravado(lido); const naoFaz = [];
  for (const { b, onde } of blocosCom(lido)) {
    for (const a of acoesDo(b)) {
      const s = a.settings || {}; const titulo = a.$title || a.type; const uso = { ...onde, acao: titulo };
      if (a.type === 'ExecuteScriptV2' && !http.length && usaRequest(s.source)) add('script', VAZIO, titulo, `Script "${titulo}": faz requisição (request.fetchAsync) e não há resposta informada`, [uso]);
      if (!C.ACOES_SIMULADAS.has(a.type)) naoFaz.push({ nome: titulo, tipo: a.type, uso });
    }
    for (const c of b.$contentActions || []) if (c && c.action && !C.ENVIA.has(c.action.type)) naoFaz.push({ nome: c.action.$title || c.action.type, tipo: c.action.type, uso: { ...onde, acao: c.action.$title || c.action.type } });
  }
  for (const q of I.requisicoesDoFluxo(lido, nomes)) {
    const requisicao = { metodo: q.metodo, titulo: q.titulo, uri: q.bruta, modelo: q.uri };
    if (C.respostaHttp(http, requisicao)) continue;
    const item = C.itemHttp(inf ? inf.http : [], requisicao); const noDisco = !!item;
    const inteiro = q.scripts.length ? `; ${q.scripts.length === 1 ? 'o script' : 'os scripts'} ${I.juntar(q.scripts.slice(0, 3).map((x) => `"${x}"`))} ${q.scripts.length === 1 ? 'recebe' : 'recebem'} o corpo inteiro: confira os campos que ${q.scripts.length === 1 ? 'ele lê' : 'eles leem'}` : '';
    add('http', VAZIO, q.titulo, `Resposta de API "${q.titulo}"${q.repetida ? ` (${q.metodo} ${q.uri})` : ''}: ${noDisco ? `preencha em ${noArquivo(I.HTTP)}${inteiro}` : 'não há resposta simulada; status e corpo ficam sem valor'}`, q.usos, 'informar',
      p ? { arquivo: I.HTTP, caminho: noDisco ? [inf.bruto.http.indexOf(item)] : null } : null);
  }
  for (const x of naoFaz) add('acao', NAO_FAZ, x.nome, `"${x.nome}": ${O_QUE_E[x.tipo] || `ação do tipo ${x.tipo}`}`, [x.uso]);
  const destinos = fontes.projeto ? D.destinosDoFluxo(lido, fontes.projeto) : [];
  for (const d of destinos) add('redirecionamento', NAO_FAZ, d.titulo, `"${d.titulo}": passa a conversa para ${d.endereco || 'outro bot'}${D.textoDoEstado(d)}, e a simulação termina ali`, d.usos, d.estado === 'nao-existe' ? 'corrigir' : null);

  // Dados do contato, da configuração e do momento da conversa.
  const valorDe = (o, k) => { const x = Object.keys(o || {}).find((y) => y === k || y.toLowerCase() === k.toLowerCase()); return x === undefined ? undefined : o[x]; };
  for (const [nome, usos] of porNome(nomes.outros.filter((u) => u.nome !== 'input.content'))) {
    const { origem } = nomes.outros.find((u) => u.nome === nome);
    const inteiro = origem === 'config' || origem === 'secret' ? `${origem}.${nome}` : nome;
    if (pelaPessoa.has(inteiro) || VB.ehGerado(nome, { comBot: !!fontes.bot })) continue;
    const extra = /^contact\.extras\.(.+)$/i.exec(nome); const dado = /^contact\.(.+)$/i.exec(nome);
    if ((extra && gravados.has(`extras.${extra[1]}`)) || (dado && gravados.has(dado[1].toLowerCase())) || /^contact\.extras$/i.test(nome)) continue;
    const [secao, chave, lista] = origem === 'config' ? ['config', nome, fontes.config] : origem === 'secret' ? ['segredos', nome, fontes.segredos]
      : extra ? ['contato.extras', extra[1], (fontes.contato || {}).extras] : dado ? ['contato', dado[1], fontes.contato] : [];
    if (!secao) { add('do-blip', VAZIO, nome, `{{${nome}}}: valor que o Blip gera na conversa; fica vazio`, usos); continue; }
    const v = preencherValor(secao, chave);
    if (v.preencher && v.preencher.caminho ? !v.falta : valorDe(lista, chave) !== undefined) continue;
    const oQue = origem === 'secret' ? 'o Blip não mostra o valor depois de criado' : origem === 'config' ? 'variável da configuração do bot' : 'dado do contato';
    add(origem === 'config' || origem === 'secret' ? origem : 'contato', VAZIO, inteiro, `{{${inteiro}}}: ${oQue}; ${v.como ? `${faltaCampos(v)}${v.como}` : origem === 'contato' ? 'fica vazio' : 'fica vazia'}`, usos, 'informar', v.preencher);
  }
  itens.sort((a, b) => ORDEM[a.marca] - ORDEM[b.marca]);

  const usados = recursosDoFluxo(lido).nomes;
  const ocultos = new Set(((p && p.recursos) || []).filter((x) => x.oculto).map((x) => x.nome));
  const conta = (m) => itens.filter((x) => x.marca === m).length;
  return {
    itens, param: conta(PARA), vazios: conta(VAZIO), naoFaz: conta(NAO_FAZ),
    recursos: { usados: usados.length, tem: usados.filter((n) => tem.has(n)).length, ocultos: usados.filter((n) => ocultos.has(n)) },
    diferentes: (p && p.diferentes) || [],
    globais: fontes.globais,
    preparada: p ? { pasta: p.pasta, bot: p.bot, roteador: p.roteador, data: p.data, falhas: p.falhas || [] } : null,
    bots: fontes.bots, problemas: fontes.problemas,
    informados: inf ? { existe: inf.existe, ...I.conferirUso(lido, inf, externas) } : null,
    conferido: p && p.conferido ? p.conferido : null,
    destinos: destinos.map(({ usos, ...d }) => d),
  };
}

// ---- segredos das ações globais ----

// As ações globais sem o que parece senha ou token: em valores, cabeçalhos, corpo, URL e no código dos scripts.
// Nomes de variável, tipos, ids e condições ficam como estão.
function ocultarAcoesGlobais(globais) {
  let ocultos = 0;
  const texto = (v, nome) => { const r = S.ocultarValor(v, nome); ocultos += r.ocultos; return r.valor; };
  const andar = (no) => Object.fromEntries(Object.entries(no).map(([k, v]) => {
    if (/^\$|^(id|type|function|method)$|Variables?$|^variable$/i.test(k)) return [k, v];
    if (k === 'source' && typeof v === 'string') { const l = S.segredosNoTexto(v, { codigo: true }); ocultos += l.length; return [k, S.ocultador(l)(v)]; }
    return [k, texto(v, k === 'value' && typeof no.variable === 'string' ? no.variable : k)];
  }));
  const valor = JSON.parse(JSON.stringify(globais));
  for (const a of acoesDo(valor)) if (a.settings && typeof a.settings === 'object') a.settings = andar(a.settings);
  return { valor, ocultos };
}

// ---- preparar ----

// O motivo de não ler deste bot, ou null: produção, pelo cadastro, pelo nome ou pelo id.
function motivoDeRecusa(nome, bot) {
  if (bot.ambiente === 'prd') return `${nome} é PRD, e preparar a partir de um bot de produção não é permitido`;
  if (bot.ambiente !== 'dev' && bot.ambiente !== 'hmg') return `diga o "ambiente" de ${nome} no bots.json (dev ou hmg); preparar a partir de um bot de produção não é permitido`;
  if (ambienteNoNome(nome) === 'prd' || ambienteNoId(nome) === 'prd' || ambienteNoId(bot.id) === 'prd') return `${nome} (${bot.id}) parece de produção, mas o bots.json diz ${bot.ambiente}; preparar a partir de um bot de produção não é permitido`;
  return null;
}

async function lerParte(client, tipo, parte, leitura) {
  try { return { dados: (await client.comando({ method: 'get', uri: `/buckets/${nomeBucket(tipo === 'publicado' ? 'published' : 'working', parte)}` }, leitura)).resource }; } catch (e) {
    if (!e.recusado || e.transitorio) throw e;
    return { ausente: e.message, semFluxo: e.blipCodigo === 67 };
  }
}

// O Blip não tem o fluxo que foi pedido. Um roteador nunca tem: quem conversa são os bots que ele atende.
function textoSemFluxo({ nome, tipo = 'rascunho', bots }) {
  const atende = Object.entries(bots || {}).filter(([, b]) => b && b.roteador === nome).map(([n]) => n);
  const qual = atende.length ? `: ${atende.slice(0, 3).join(', ')}${atende.length > 3 ? ` e mais ${atende.length - 3}` : ''}` : '';
  return atende.length || AR.pareceRoteador(nome)
    ? `${nome} é um roteador: ele distribui a conversa entre os bots e não tem fluxo do Builder. Use um dos bots que ele atende${qual}.`
    : `${nome} não tem fluxo do Builder (${tipo}). Se ele é um roteador, use um dos bots que ele atende.`;
}

// O arquivo onde o fluxo baixado vai ficar: o nome do pull de hoje. Se ele já existe com outro conteúdo (um fluxo
// em edição), outro nome; nada é escrito por cima.
function arquivoDoFluxo(raiz, bot, tipo, texto, agora) {
  const nome = `${bot.id}_fluxo_${tipo}_${agora.toISOString().slice(0, 10)}`;
  for (let i = 1; ; i++) {
    const arq = path.join(raiz, 'fluxos-baixados', `${nome}${i > 1 ? `_${i}` : ''}.json`);
    if (!fs.existsSync(arq)) return { arq, gravar: true };
    if (fs.readFileSync(arq, 'utf8').replace(/\r\n/g, '\n') === texto) return { arq, gravar: false };
  }
}

// Os nomes do variaveis-externas.json mais perto do fluxo.
const externasDe = (arquivo) => { const e = arquivo ? DEF.contextoDoArquivo(arquivo).externas : null; return e ? e.variaveis : []; };

// Uma pasta de Recursos do preparo anterior: os arquivos que a pessoa pôs ou mudou à mão continuam.
function feitosAMao(pasta) {
  if (!ehPasta(pasta)) return [];
  let m = null; try { m = lerJson(path.join(pasta, R.MANIFESTO)); } catch { /* sem manifesto: tudo é da pessoa */ }
  const baixados = new Map(((m && m.recursos) || []).map((r) => [r.arquivo, r.sha256]));
  return fs.readdirSync(pasta).filter((f) => /\.(txt|json)$/.test(f) && f !== R.MANIFESTO)
    .filter((f) => baixados.get(f) !== sha256(fs.readFileSync(path.join(pasta, f))));
}

// O que barra o preparo antes de qualquer leitura.
function exigirBot(nome, bot) {
  const recusa = motivoDeRecusa(nome || bot.id, bot);
  if (recusa) throw new Error(`${recusa}. Nada foi lido nem gravado.`);
  if (!/^[A-Za-z0-9_.-]+$/.test(bot.id) || /^\.+$/.test(bot.id)) throw new Error(`o id "${bot.id}" não serve como nome de pasta`);
}

// Lê do bot e do roteador o que os fluxos usam e tira os segredos, tudo na memória. lido: o fluxo da conversa; outros:
// mais fluxos cujos Recursos também entram. todos: todos os Recursos, para nomes montados na hora.
async function lerDoBot({ client, bot, roteador, lido, outros = [], tipo, todos, leitura }) {
  const falhas = [];
  const g = await lerParte(client, tipo, 'acoes-globais', leitura);
  const cfg = await lerParte(client, tipo, 'configuracao', leitura);
  const temGlobais = !!g.dados && typeof g.dados === 'object' && !Array.isArray(g.dados);
  const completo = { ...lido, globais: temGlobais ? g.dados : lido.globais };

  // Os Recursos: só os usados, ou todos. O roteador só entra com o contexto dele ligado.
  const usados = [...new Set([completo, ...outros].flatMap((x) => recursosDoFluxo(x).nomes))].sort((a, b) => a.localeCompare(b));
  const { contexto, suposto } = RA.contextoDoRoteador(bot);
  const ondeEsta = { bot: usados.length || todos ? await R.listarNomes(client, leitura) : [], roteador: [] };
  let semRoteador = null; // por que não se leu o roteador
  if (roteador && (usados.length || todos)) {
    const naoLer = roteador.erro || motivoDeRecusa(roteador.nome, roteador.bot);
    if (naoLer) semRoteador = naoLer;
    else {
      try { ondeEsta.roteador = await R.listarNomes(roteador.client, leitura); } catch (e) {
        if (!e.recusado || e.transitorio) throw new Error(`a leitura do roteador ${roteador.nome} falhou: ${e.message}. Nada foi gravado.`);
        semRoteador = e.message;
      }
    }
    if (semRoteador) falhas.push(`roteador ${roteador.nome}: ${semRoteador}`);
  }
  const ler = async (c, nomes, noBot) => (nomes.length ? R.lerRecursos(c, { nomes, noBot, leitura }) : { recursos: [], pulados: [], total: noBot.length });
  const escolher = (l) => (todos ? l : l.filter((n) => usados.includes(n)));
  const doBot = await ler(client, escolher(ondeEsta.bot), ondeEsta.bot);
  const doRoteador = roteador && contexto && !semRoteador ? await ler(roteador.client, escolher(ondeEsta.roteador), ondeEsta.roteador) : { recursos: [], pulados: [] };
  const pulados = new Map([...doBot.pulados, ...doRoteador.pulados].map((x) => [x.nome, x.motivo]));
  const lidos = new Set([...doBot.recursos, ...doRoteador.recursos].map((r) => r.nome));
  const ausentes = usados.filter((n) => !lidos.has(n)).map((n) => {
    const base = { nome: n, sugestao: DEF.parecido(n, [...ondeEsta.bot, ...(contexto ? ondeEsta.roteador : [])]), baixar: false };
    if (pulados.has(n)) return { ...base, sugestao: null, motivo: `não foi baixado: ${pulados.get(n)}` };
    if (!contexto && ondeEsta.roteador.includes(n)) return { ...base, sugestao: null, motivo: `só existe no roteador ${roteador.nome}, e o bots.json diz "contextoDoRoteador": false` };
    if (semRoteador) return { ...base, baixar: true, motivo: `não existe no bot, e o roteador ${roteador.nome} não foi lido (${semRoteador})` };
    if (!roteador) return { ...base, baixar: true, motivo: 'não existe no bot; se ele fica no roteador, diga qual é' };
    return { ...base, motivo: contexto ? `não existe no bot nem no roteador (${roteador.nome})` : 'não existe no bot' };
  });
  // Os que o bot não tem, para procurar de onde vêm (achar-roteador.js). Com o contexto do roteador desligado, não há onde.
  const foraDoBot = contexto ? usados.filter((n) => !ondeEsta.bot.includes(n)) : [];
  const semDono = foraDoBot.filter((n) => !ondeEsta.roteador.includes(n));
  const porNomeNoBot = new Map(doBot.recursos.map((r) => [r.nome, r]));
  const diferentes = doRoteador.recursos.filter((r) => porNomeNoBot.has(r.nome) && !R.igualValor(r.valor, porNomeNoBot.get(r.nome).valor)).map((r) => r.nome);

  // Sem segredos. O id de um bloco num Recurso não é segredo, mesmo com cara de código.
  const exceto = new Set(F.blocos(lido.fluxo).flatMap(([chave, b]) => [chave, b.id]));
  const registro = [];
  const limpar = (lista, de) => lista.map((r) => {
    const { valor, ocultos } = S.ocultarValor(r.valor, r.nome, { exceto });
    registro.push({ nome: r.nome, de, oculto: ocultos > 0, valorSha256Original: R.hashValor(r.valor) });
    return { ...r, valor };
  });
  const limposDoBot = limpar(doBot.recursos, 'bot'); const limposDoRoteador = limpar(doRoteador.recursos, 'roteador');
  // O SHA-256 do original serve para o conferirComBot acusar uma senha trocada, sem guardar nenhuma das duas.
  const parte = (r, arquivo) => { const buf = jsonDe(r.valor); return { arquivo, buf, sha256: sha256(buf), ocultos: r.ocultos }; };
  const globais = temGlobais ? { ...parte(ocultarAcoesGlobais(g.dados), GLOBAIS), acoes: contarAcoes(g.dados), sha256Original: R.hashValor(g.dados) } : null;
  const configuracao = cfg.dados !== undefined ? { ...parte(S.ocultarValor(cfg.dados, null), CONFIGURACAO), sha256Original: R.hashValor(cfg.dados) } : null;
  return {
    lido, completo, usados, ausentes, foraDoBot, semDono, diferentes, falhas, registro, contexto, suposto, semRoteador, limposDoBot, limposDoRoteador, globais, configuracao,
    semGlobais: g.ausente || 'o bot não tem ações globais', semConfiguracao: cfg.ausente,
  };
}

// Grava o que foi lido numa pasta provisória e só então troca a anterior. fluxo: a parte "fluxo" do preparo.json.
// Devolve { preparo, mantidos, informados, avisos }.
function gravarPasta({ raiz, bot, nome, roteador, tipo, todos, dados, arquivo, fluxo, agora, conferido = null }) {
  const dir = path.join(raiz, PASTA); const destino = path.join(dir, bot.id); const avisos = [];
  const anterior = lerPreparo(destino);
  const relativo = (a) => comBarra(path.relative(raiz, a) || '.');
  const meta = (b, n) => ({ preparada: true, bot: n || null, id: b.id, ambiente: b.ambiente, data: agora.toISOString() });
  const { globais, configuracao } = dados; const partes = [globais, configuracao].filter(Boolean);
  const antigos = (anterior && Array.isArray(anterior.fluxos) ? anterior.fluxos : []).filter((f) => typeof f === 'string' && fs.existsSync(path.resolve(raiz, f)));
  const preparo = {
    formato: FORMATO, ferramenta: `blipflow ${VERSAO}`, data: agora.toISOString(), tipo,
    bot: { nome: nome || null, id: bot.id, ambiente: bot.ambiente },
    roteador: roteador ? { nome: roteador.nome, id: roteador.bot ? roteador.bot.id : null, ambiente: roteador.bot ? roteador.bot.ambiente : null, contexto: dados.contexto, suposto: dados.suposto, lido: !dados.semRoteador } : null,
    fluxo: { arquivo: relativo(arquivo), ...fluxo },
    fluxos: [...new Set([relativo(arquivo), ...antigos])],
    acoesGlobais: globais ? { arquivo: GLOBAIS, acoes: globais.acoes, sha256: globais.sha256, sha256Original: globais.sha256Original, ocultos: globais.ocultos } : { ausente: dados.semGlobais },
    configuracao: configuracao ? { arquivo: CONFIGURACAO, sha256: configuracao.sha256, sha256Original: configuracao.sha256Original, ocultos: configuracao.ocultos } : { ausente: dados.semConfiguracao },
    informados: { http: I.HTTP, valores: I.VALORES }, todos, usados: dados.usados, recursos: dados.registro, ausentes: dados.ausentes, diferentes: dados.diferentes, falhas: dados.falhas, conferido,
  };

  fs.mkdirSync(dir, { recursive: true });
  const ignorar = path.join(dir, '.gitignore');
  const jaIgnora = fs.existsSync(ignorar) && fs.readFileSync(ignorar, 'utf8').split(/\r?\n/).some((l) => l.trim() === '*');
  if (!jaIgnora) fs.appendFileSync(ignorar, `${fs.existsSync(ignorar) ? '\n' : ''}# Dados baixados do bot para a conversa simulada: não vão para o Git.\n*\n`, 'utf8');

  const novo = path.join(dir, `.${bot.id}.novo-${process.pid}`); const velho = path.join(dir, `.${bot.id}.anterior-${process.pid}-${Date.now()}`);
  const mantidos = []; let informados;
  const informar = () => I.completarInformados(dados.completo, { pasta: novo, externas: externasDe(arquivo) });
  try {
    fs.mkdirSync(novo);
    for (const x of partes) fs.writeFileSync(path.join(novo, x.arquivo), x.buf);
    for (const [sub, lista, b, n] of [[DO_BOT, dados.limposDoBot, bot, nome], [DO_ROTEADOR, dados.limposDoRoteador, roteador && roteador.bot, roteador && roteador.nome]]) {
      if (lista.length) R.gravarPasta(path.join(novo, sub), lista, meta(b, n));
      for (const f of feitosAMao(path.join(destino, sub))) {
        fs.mkdirSync(path.join(novo, sub), { recursive: true });
        // O mesmo Recurso com a outra extensão não pode ficar ao lado (a leitura da pasta recusaria os dois).
        const base = f.replace(/\.(txt|json)$/, '');
        for (const ext of ['txt', 'json']) fs.rmSync(path.join(novo, sub, `${base}.${ext}`), { force: true });
        fs.copyFileSync(path.join(destino, sub, f), path.join(novo, sub, f));
        mantidos.push(`${sub}/${f}`);
      }
    }
    fs.writeFileSync(path.join(novo, PREPARO), jsonDe(preparo));
    if (fs.existsSync(destino)) {
      // O que não é do preparo é da pessoa: vai junto, também o respostas-http.json e o valores.json.
      const meus = new Set([PREPARO, GLOBAIS, CONFIGURACAO, DO_BOT, DO_ROTEADOR]);
      for (const f of fs.readdirSync(destino)) if (!meus.has(f)) fs.cpSync(path.join(destino, f), path.join(novo, f), { recursive: true });
      informados = informar();
      renomear(destino, velho);
      try { renomear(novo, destino); } catch (e) { renomear(velho, destino); throw e; }
    } else { informados = informar(); renomear(novo, destino); }
  } catch (e) {
    try { apagar(novo); } catch { /* a sobra fica fora do Git, e o erro que importa é o de cima */ }
    throw new Error(`a pasta ${relativo(destino)} não pôde ser gravada (${e.message}); ${fs.existsSync(destino) ? 'a anterior ficou como estava' : 'nada foi gravado'}${PRESO.includes(e.code) ? '. Outro programa está usando a pasta: feche-o ou tente de novo' : ''}`);
  }
  // A nova já está no lugar: se a antiga não sai (no Windows, um arquivo dela aberto), é só sobra. A do preparo de antes também sai agora.
  for (const f of fs.readdirSync(dir).filter((x) => x.startsWith(`.${bot.id}.anterior-`))) {
    try { apagar(path.join(dir, f)); } catch (e) { avisos.push(`a pasta foi atualizada, mas a cópia antiga não pôde ser apagada (${e.code || e.message}): apague ${relativo(path.join(dir, f))} quando nenhum programa a estiver usando`); }
  }
  return { pasta: destino, preparo, mantidos, informados, avisos };
}

// O fluxo sem a posição dos blocos no desenho e sem as marcas do editor, que não mudam a conversa.
const semPosicao = (v) => (Array.isArray(v) ? v.map(semPosicao) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== '$position').map(([k, x]) => [k, semPosicao(x)])) : v);
const somaDoFluxo = (dados) => UP.hashDe(semPosicao(dados));
const parteDoFluxo = (dados, texto) => ({ blocos: F.blocos(F.abrir(dados).fluxo).length, sha256: sha256(Buffer.from(texto, 'utf8')), sha256SemPosicao: somaDoFluxo(dados) });

// O fluxo baixado, como o pull guarda, com o registro que a extensão usa para dizer se o rascunho mudou.
function guardarFluxo({ raiz, bot, tipo, noDisco, texto, lido }) {
  if (noDisco.gravar) {
    fs.mkdirSync(path.dirname(noDisco.arq), { recursive: true });
    fs.writeFileSync(noDisco.arq, texto, { encoding: 'utf8', flag: 'wx' });
  }
  if (tipo !== 'rascunho') return [];
  try { UP.registrarPull({ pasta: path.join(raiz, 'backups'), bot, parte: 'fluxo', dados: lido.envelope || lido.fluxo }); return []; } catch (e) { return [`o registro do pull não foi gravado em backups/: ${e.message}`]; }
}

// A lista do que falta para a conversa com este fluxo, depois de gravar a pasta.
function listaDepois({ arquivo, lido, raiz, bots, bot }) {
  const fontes = fontesDaConversa({ arquivo, lido, raiz, bots, bot: bot.id });
  return listarFaltas({ lido: C.comAcoesGlobais(lido, fontes.acoesGlobais), fontes, externas: externasDe(arquivo) });
}

// comDestinos: prepara também os bots para onde o fluxo redireciona (os de servicos-roteador.json com "bot", e o roteador), só
// os diretos. clienteDe(nome) dá { bot, client } ou { erro } de cada um. O resultado traz destinos: [{ nome, enderecos, pasta,
// arquivo, param, vazios } ou { nome, enderecos, erro }]; um que falha não atrapalha os outros. O resto das opções e o resultado
// são os do prepararUm, abaixo.
async function prepararConversa({ comDestinos = false, clienteDe, ...o } = {}) {
  const r = await prepararUm(o);
  if (!comDestinos) return r;
  const { raiz = process.cwd(), bots, tipo, todos, agora, leitura } = o; const destinos = []; const vistos = new Map();
  const achado = r.procura && r.procura.trocou ? clienteDe(r.procura.escolhido) : null;
  const roteador = achado ? { nome: r.procura.escolhido, ...achado } : o.roteador || null;
  for (const d of r.lista.destinos) {
    if (!d.bot || !d.bot.id || d.bot.id === o.bot.id) continue;
    if (vistos.has(d.bot.nome)) { vistos.get(d.bot.nome).enderecos.push(d.endereco); continue; }
    const x = { nome: d.bot.nome, enderecos: [d.endereco] }; vistos.set(d.bot.nome, x); destinos.push(x);
    try {
      const c = clienteDe(d.bot.nome); if (c.erro) throw new Error(c.erro);
      // O roteador dele é o do cadastro ou, sem o campo, o mesmo deste fluxo; o próprio roteador não tem outro acima.
      const nomeR = c.bot.roteador || (roteador && roteador.nome); let rot = null;
      if (d.papel !== 'roteador' && nomeR) { const y = roteador && roteador.nome === nomeR ? roteador : clienteDe(nomeR); rot = y.erro ? { nome: nomeR, bot: y.bot, erro: y.erro } : { nome: nomeR, bot: y.bot, client: y.client }; }
      const p = await prepararUm({ client: c.client, bot: c.bot, nome: d.bot.nome, roteador: rot, tipo, todos, raiz, bots, agora, leitura });
      Object.assign(x, { pasta: p.pasta, arquivo: p.arquivo, param: p.lista.param, vazios: p.lista.vazios });
    } catch (e) { x.erro = e.message; }
  }
  const lido = F.lerFluxo(r.arquivo);
  return { ...r, destinos, lista: destinos.length ? listaDepois({ arquivo: r.arquivo, lido, raiz, bots, bot: o.bot }) : r.lista };
}

// client, bot, nome: o do fluxo. roteador: { nome, bot, client } ou { nome, erro }, ou null. fluxo: { lido, arquivo }
// de um fluxo já editado; sem ele, o do bot é baixado para fluxos-baixados/. tipo: rascunho ou publicado (o fluxo, as
// ações globais e a configuração são da mesma versão). todos: baixa todos os Recursos, para nomes montados na hora.
// outrosBots: função que dá os outros bots do bots.json ([{ nome, bot, client } ou { nome, bot, erro }]), para achar de onde
// vêm os Recursos que nem o bot nem o roteador têm (procura, no resultado). roteadorFixo: o roteador é o que a pessoa
// disse (bots.json ou opção), e não se troca por outro.
// raiz: a pasta do projeto. Tudo é lido antes de gravar: se uma leitura falha, o preparo anterior fica como estava.
// Devolve { pasta, arquivo (o do fluxo), fluxoBaixado, preparo, lista (listarFaltas), procura, mantidos, informados (o que entrou
// no respostas-http.json e no valores.json), avisos }.
async function prepararUm({ client, bot, nome, roteador = null, fluxo = null, tipo = 'rascunho', todos = false, raiz = process.cwd(), bots, agora = new Date(), leitura, outrosBots = null, roteadorFixo = false } = {}) {
  if (!['rascunho', 'publicado'].includes(tipo)) throw new Error(`o tipo deve ser rascunho ou publicado (veio ${JSON.stringify(tipo)})`);
  exigirBot(nome, bot);
  const avisos = [];
  let lido; let texto = null; let noDisco = null; let arquivo = fluxo ? path.resolve(fluxo.arquivo) : null; let parte = null;
  if (fluxo) {
    lido = fluxo.lido; parte = { blocos: F.blocos(lido.fluxo).length, sha256: null };
    const dono = RA.botsDoFluxo(arquivo, bots).find((b) => b.papel === 'bot');
    if (dono && dono.id !== bot.id) avisos.push(`pelo nome, ${path.basename(arquivo)} é de ${dono.nome}, não de ${nome || bot.id}: a conversa com ele vai usar os Recursos e as ações globais de ${nome || bot.id}, como você pediu`);
  } else {
    const f = await lerParte(client, tipo, 'fluxo', leitura);
    if (f.ausente) throw new Error(f.semFluxo ? `${textoSemFluxo({ nome: nome || bot.id, tipo, bots })} Nada foi gravado.` : `o fluxo (${tipo}) de ${nome || bot.id} não foi lido: ${f.ausente}. Nada foi gravado.`);
    texto = JSON.stringify(f.dados, null, 2); lido = F.abrir(f.dados); parte = parteDoFluxo(f.dados, texto);
  }
  let dados = await lerDoBot({ client, bot, roteador, lido, tipo, todos, leitura });
  let procura = null;
  if (outrosBots && !roteadorFixo && dados.semDono.length) {
    const outros = await outrosBots();
    procura = { ...await AR.procurarRecursos({ nomes: dados.foraDoBot, bot, candidatos: outros, leitura }), trocou: false };
    if (procura.escolhido && (!roteador || procura.escolhido !== roteador.nome)) {
      roteador = outros.find((c) => c.nome === procura.escolhido); procura.trocou = true;
      dados = await lerDoBot({ client, bot, roteador, lido, tipo, todos, leitura });
    }
    procura.semDono = dados.semDono;
  }
  if (!fluxo) { noDisco = arquivoDoFluxo(raiz, bot, tipo, texto, agora); arquivo = noDisco.arq; }
  const g = gravarPasta({ raiz, bot, nome, roteador, tipo, todos, dados, arquivo, fluxo: parte, agora });
  avisos.push(...g.avisos);
  if (noDisco) avisos.push(...guardarFluxo({ raiz, bot, tipo, noDisco, texto, lido }));
  return { pasta: g.pasta, arquivo, fluxoBaixado: !fluxo, preparo: g.preparo, lista: listaDepois({ arquivo, lido, raiz, bots, bot }), mantidos: g.mantidos, informados: g.informados, procura, avisos };
}

// ---- conferir com o bot ----

// Uma parte (ações globais ou configuração) do preparo e a de agora: { situacao, soSegredo } ou null (igual).
function compararParte(antes, agora) {
  const tinha = antes && !antes.ausente;
  if (!tinha) return agora ? { situacao: 'surgiu' } : null;
  if (!agora) return { situacao: 'saiu' };
  // Um preparo da 0.8.0 não tem o SHA-256 do original: só dá para comparar o que ficou à mostra.
  if (antes.sha256Original ? antes.sha256Original === agora.sha256Original : antes.sha256 === agora.sha256) return null;
  return { situacao: 'mudou', soSegredo: antes.sha256 === agora.sha256 };
}

// Os Recursos do preparo e os de agora, um por nome e lugar.
function compararRecursos(p, dados) {
  const l = []; const chave = (x) => `${x.de} ${x.nome}`;
  const antes = new Map((p.recursos || []).map((x) => [chave(x), x])); const depois = new Map(dados.registro.map((x) => [chave(x), x]));
  // O valor como está no disco, já sem segredo: se é o mesmo, o que mudou foi só a senha ou o token.
  const noDisco = new Map([[DO_BOT, 'bot'], [DO_ROTEADOR, 'roteador']].flatMap(([sub, de]) => {
    try { return lerJson(path.join(p.pasta, sub, R.MANIFESTO)).recursos.map((r) => [chave({ de, nome: r.nome }), r.valorSha256]); } catch { return []; }
  }));
  const limpos = new Map([...dados.limposDoBot.map((r) => ['bot', r]), ...dados.limposDoRoteador.map((r) => ['roteador', r])].map(([de, r]) => [chave({ de, nome: r.nome }), R.hashValor(r.valor)]));
  for (const k of new Set([...antes.keys(), ...depois.keys()])) {
    const a = antes.get(k); const b = depois.get(k); const { nome, de } = a || b;
    if (a && b) { if (a.valorSha256Original !== b.valorSha256Original) l.push({ parte: 'recurso', nome, de, situacao: 'mudou', soSegredo: noDisco.get(k) === limpos.get(k) }); } else if (b) l.push({ parte: 'recurso', nome, de, situacao: 'surgiu', soSegredo: false });
    // Um roteador que não deu para ler não diz que o Recurso saiu; um Recurso que o fluxo não usa mais não interessa.
    else if (!(de === 'roteador' && dados.semRoteador) && (p.todos || dados.usados.includes(nome))) l.push({ parte: 'recurso', nome, de, situacao: 'saiu', soSegredo: false });
  }
  return l.sort((x, y) => x.nome.localeCompare(y.nome));
}

// Relê do bot e do roteador o que a pasta preparada tem e diz o que mudou, surgiu e saiu desde o preparo. atualizar: troca
// na pasta só o que mudou; um fluxo novo ganha outro arquivo, e o que a pessoa editou não é tocado. Tipo de versão e "todos"
// são os do último preparo. Sem atualizar, só anota no preparo.json o que achou. Só lê do Blip.
// Devolve { pasta, preparo, arquivo, mudancas: [{ parte, nome, de, situacao, soSegredo }], atualizado, fluxoNovo (caminho ou
// null), falhas, avisos, mantidos, informados, lista }.
async function conferirComBot({ client, bot, nome, roteador = null, raiz = process.cwd(), bots, agora = new Date(), leitura, atualizar = false } = {}) {
  exigirBot(nome, bot);
  const quem = nome || bot.id; const p = lerPreparo(path.join(raiz, PASTA, bot.id));
  if (!p) throw new Error(`a conversa com ${quem} ainda não foi preparada nesta pasta; prepare antes de conferir`);
  if (p.problema) throw new Error(p.problema);
  const { tipo = 'rascunho' } = p; const todos = !!p.todos; const avisos = [];

  // O fluxo: o baixado é comparado com o do preparo; o que é da pessoa, com o do último pull ou push.
  const f = await lerParte(client, tipo, 'fluxo', leitura);
  if (f.ausente) throw new Error(`o fluxo (${tipo}) de ${quem} não foi lido: ${f.ausente}. Nada foi mudado.`);
  const doBot = F.abrir(f.dados); const texto = JSON.stringify(f.dados, null, 2); const deAgora = parteDoFluxo(f.dados, texto);
  const local = p.fluxo && p.fluxo.arquivo ? path.resolve(raiz, p.fluxo.arquivo) : null;
  const daPessoa = !p.fluxo || !p.fluxo.sha256; let mudouFluxo = null;
  if (!daPessoa) {
    let antes = p.fluxo.sha256SemPosicao;
    if (!antes) { try { const t = fs.readFileSync(local, 'utf8'); if (sha256(Buffer.from(t, 'utf8')) === p.fluxo.sha256) antes = somaDoFluxo(JSON.parse(t)); } catch { /* preparo da 0.8.0 com o arquivo mudado: vale o texto */ } }
    if (p.fluxo.sha256 !== deAgora.sha256 && antes !== deAgora.sha256SemPosicao) mudouFluxo = { parte: 'fluxo', nome: null, de: 'bot', situacao: 'mudou', soSegredo: false };
  } else {
    let ref = null; try { ref = tipo === 'rascunho' ? UP.lerReferencia({ pasta: path.join(raiz, 'backups'), bot, parte: 'fluxo' }) : null; } catch { /* registro ilegível: como se não houvesse */ }
    if (!ref) avisos.push(`o fluxo é o seu (${p.fluxo ? p.fluxo.arquivo : 'sem arquivo'}), e não há pull nem push de ${quem} nesta pasta para dizer se o do bot mudou`);
    else if (somaDoFluxo(F.abrir(ref.enviado).fluxo) !== somaDoFluxo(doBot.fluxo)) mudouFluxo = { parte: 'fluxo', nome: null, de: 'bot', situacao: 'mudou', soSegredo: false, desde: { referencia: ref.referencia, data: ref.registro.data } };
  }
  // Um fluxo novo entra quando a pasta é atualizada; o que a pessoa tem continua com os Recursos dele.
  const troca = !!mudouFluxo && !daPessoa;
  let meu = null; if (local && fs.existsSync(local)) { try { meu = F.lerFluxo(local); } catch (e) { avisos.push(`${p.fluxo.arquivo} não pôde ser lido (${e.message}); valeu o fluxo do bot`); } }
  const lido = troca || !meu ? doBot : meu;
  const dados = await lerDoBot({ client, bot, roteador, lido, outros: meu && lido !== meu ? [meu] : [], tipo, todos, leitura });
  const parte = (qual, a, b) => { const x = compararParte(a, b); return x ? [{ parte: qual, nome: null, de: 'bot', soSegredo: false, ...x }] : []; };
  const mudancas = [...(mudouFluxo ? [mudouFluxo] : []), ...parte('acoes-globais', p.acoesGlobais, dados.globais), ...parte('configuracao', p.configuracao, dados.configuracao), ...compararRecursos(p, dados)];

  const r = { pasta: p.pasta, preparo: p, arquivo: local, mudancas, atualizado: false, fluxoNovo: null, falhas: dados.falhas, avisos, mantidos: [], informados: null };
  const trocar = mudancas.filter((m) => !(m.parte === 'fluxo' && daPessoa));
  if (atualizar && (trocar.length || !meu)) {
    const noDisco = troca || !meu ? arquivoDoFluxo(raiz, bot, tipo, texto, agora) : null;
    const g = gravarPasta({
      raiz, bot, nome, roteador, tipo, todos, dados, arquivo: noDisco ? noDisco.arq : local, fluxo: noDisco ? deAgora : { sha256: (p.fluxo || {}).sha256 || null, ...((p.fluxo || {}).sha256 ? { sha256SemPosicao: deAgora.sha256SemPosicao } : {}), blocos: F.blocos(lido.fluxo).length }, agora,
      conferido: { data: agora.toISOString(), mudancas: noDisco ? [] : mudancas.filter((m) => !trocar.includes(m)) },
    });
    if (noDisco) { avisos.push(...guardarFluxo({ raiz, bot, tipo, noDisco, texto, lido })); r.fluxoNovo = noDisco.arq; r.arquivo = noDisco.arq; }
    avisos.push(...g.avisos);
    // Dos arquivos mudados à mão, só interessam os que o bot também mudou.
    const mexidos = new Set(mudancas.filter((m) => m.parte === 'recurso').map((m) => `${m.de === 'bot' ? DO_BOT : DO_ROTEADOR}/${m.nome}`));
    Object.assign(r, { atualizado: true, preparo: g.preparo, informados: g.informados, mantidos: g.mantidos.filter((x) => mexidos.has(x.replace(/\.(txt|json)$/, ''))) });
  } else {
    const { pasta, ...guardado } = p;
    r.preparo = { ...guardado, conferido: { data: agora.toISOString(), mudancas } };
    const arq = path.join(pasta, PREPARO); fs.writeFileSync(`${arq}.novo`, jsonDe(r.preparo)); renomear(`${arq}.novo`, arq);
  }
  const alvo = r.arquivo && fs.existsSync(r.arquivo) ? { arquivo: r.arquivo, lido: r.fluxoNovo ? doBot : meu || doBot } : { arquivo: null, lido: doBot };
  r.lista = listaDepois({ ...alvo, raiz, bots, bot });
  return r;
}

// ---- os textos ----

const SINAIS = { [PARA]: '✗', [VAZIO]: '!', [NAO_FAZ]: '·' };
// Onde um item é usado: até dois lugares, e quantos mais.
function ondeUsa(usos, max = 2) {
  const nomes = [...new Set((usos || []).map((u) => (u.blocoId === null ? 'ações globais' : `"${u.bloco}"`)))];
  return nomes.length ? `${nomes.slice(0, max).join(', ')}${nomes.length > max ? ` e mais ${nomes.length - max}` : ''}` : '';
}
const textoDoItem = (i) => { const onde = ondeUsa(i.usos); return `${i.texto}${onde ? ` (${i.tipo === 'recurso' || i.tipo === 'variavel' ? 'usado em' : 'em'} ${onde})` : ''}`; };

const COMO_GLOBAIS = {
  escolhidas: (g, m) => (g.arquivo ? `as de ${m(g.arquivo)}` : 'as escolhidas'), envelope: () => 'as que vêm no arquivo do fluxo',
  'ao-lado': (g, m) => `as de ${m(g.arquivo)}, ao lado do fluxo`, preparada: () => 'as da pasta preparada',
};
// Uma frase sobre as ações globais desta conversa, ou null quando não há o que dizer.
function textoDasGlobais(g, { raiz = process.cwd() } = {}) {
  if (g.estado === 'desligadas') return 'Ações globais: desligadas nesta conversa.';
  if (!g.acoes || !COMO_GLOBAIS[g.estado]) return null;
  return `Ações globais: ${plural(g.acoes, 'ação', 'ações')}, ${COMO_GLOBAIS[g.estado](g, (p) => RA.mostrar(p, raiz))}.`;
}

const quando = (data) => { const d = new Date(data); return Number.isNaN(d.getTime()) ? 'sem data' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
// De onde saiu a pasta preparada que a conversa usa, ou null.
function textoDaPreparada(p, { raiz = process.cwd() } = {}) {
  return p ? `Pasta preparada: ${RA.mostrar(p.pasta, raiz)} (${p.bot.nome || p.bot.id}${p.roteador && p.roteador.lido !== false ? ` e roteador ${p.roteador.nome}` : ''}, baixada em ${quando(p.data)}${p.conferido ? ` e conferida em ${quando(p.conferido.data)}` : ''}).` : null;
}

// Quantas respostas e valores dos arquivos da pasta preparada a conversa usa, ou null.
function textoDosInformados(inf) {
  if (!inf) return null;
  const prontas = inf.http.filter((h) => h.falhar === true || h.pendente !== true).length; const falham = inf.http.filter((h) => h.falhar === true).length;
  const l = [];
  if (inf.http.length) l.push(`${prontas} de ${inf.http.length} ${inf.http.length === 1 ? 'resposta de API' : 'respostas de API'} (${I.HTTP}${falham ? `; ${plural(falham, 'simula', 'simulam')} falha` : ''})`);
  const n = Object.keys(inf.variaveis).length;
  if (inf.existe.valores) l.push(`${n ? `${plural(n, 'variável', 'variáveis')} e o` : 'o'} contato fictício (${I.VALORES})`);
  return l.length ? `Informado por você: ${l.join('; ')}.` : null;
}

const NOME_DA_PARTE = { fluxo: 'Fluxo', 'acoes-globais': 'Ações globais', configuracao: 'Configuração do bot' };
// Uma mudança do conferirComBot, em uma frase. Só nomes, nunca valores.
function textoDaMudanca(m) {
  const onde = m.de === 'roteador' ? 'no roteador' : 'no bot'; const plural2 = m.parte === 'acoes-globais';
  if (m.parte === 'fluxo') return m.desde ? `Fluxo: mudou no Builder depois do último ${m.desde.referencia} (${quando(m.desde.data)}); o seu arquivo não é tocado` : 'Fluxo: mudou no bot';
  const o = m.parte === 'recurso' ? `Recurso "${m.nome}"` : NOME_DA_PARTE[m.parte];
  if (m.situacao === 'surgiu') return `${o}: agora ${plural2 ? 'existem' : 'existe'} ${onde}`;
  if (m.situacao === 'saiu') return `${o}: não ${plural2 ? 'existem' : 'existe'} mais ${onde}`;
  return `${o}: ${plural2 ? 'mudaram' : 'mudou'} ${onde}${m.soSegredo ? ', só no que parece senha ou token (aqui continua oculto)' : ''}`;
}

// Os itens da lista, em linhas. Vazio: nada falta.
// comando: false tira as dicas da linha de comando (na extensão, quem resolve é o painel).
function relatorioFaltas(lista, { comando = true } = {}) {
  const l = []; const { conferido } = lista;
  if (conferido && conferido.mudancas.length) l.push(`Mudou depois do preparo (${conferido.mudancas.length}), conferido em ${quando(conferido.data)}:`, ...conferido.mudancas.map((m) => `  ⟳ ${textoDaMudanca(m)}`), ...(comando && conferido.mudancas.some((m) => !m.desde) ? ['  Para trocar só isso: preparar-conversa <bot> --atualizar'] : []), '');
  const falta = lista.itens.filter((i) => i.marca !== NAO_FAZ); const nao = lista.itens.filter((i) => i.marca === NAO_FAZ);
  l.push(falta.length ? `Falta para a conversa (${falta.length}):` : 'Nada falta para a conversa.');
  l.push(...falta.map((i) => `  ${SINAIS[i.marca]} ${textoDoItem(i)}`));
  if (falta.length) l.push(`  (✗ para a conversa se ela chegar ali; ! a conversa segue com o valor vazio)`);
  if (comando && falta.some((i) => i.resolver === 'informar')) l.push(falta.some((i) => i.preencher && i.preencher.caminho) ? '  Para informar: complete os arquivos da pasta preparada, ou use --var nome=valor, --http <arq.json> ou um roteiro.' : '  Para informar: --var nome=valor, --http <arq.json> ou um roteiro.');
  if (nao.length) l.push('', `A simulação não faz (${nao.length}):`, ...nao.map((i) => `  ${SINAIS[NAO_FAZ]} ${textoDoItem(i)}`));
  return l;
}

// Suposições e diferenças entre o bot e o roteador que mudam o resultado.
function notasDoPreparo(lista) {
  const l = []; const rot = lista.preparada && lista.preparada.roteador;
  if (rot && rot.suposto && rot.lido !== false) l.push(`supus que o contexto do roteador ${rot.nome} está ligado: vale o Recurso dele quando os dois têm o mesmo nome. Se estiver desligado no Blip, ponha "contextoDoRoteador": false no cadastro do bot, no bots.json`);
  if (lista.diferentes.length) l.push(`com valor diferente no bot e no roteador (vale o do roteador): ${listaDe(lista.diferentes)}`);
  if (lista.informados) {
    for (const arq of [I.HTTP, I.VALORES]) {
      const nomes = lista.informados.semUso.filter((x) => x.arquivo === arq).map((x) => x.nome);
      if (nomes.length) l.push(`${arq}: o fluxo não usa mais ${listaDe(nomes)}. Ficou no arquivo; apague se não precisar`);
    }
    for (const x of lista.informados.reais) l.push(`${x.arquivo}: "${x.nome}" tem ${I.juntar(x.tipos)}. Use um valor fictício; isso não vai para um roteiro ao salvar o cenário`);
  }
  if (lista.recursos.ocultos.length) l.push(`com senha ou token oculto: ${listaDe(lista.recursos.ocultos)}. O script recebe "${S.OCULTO}" no lugar do valor`);
  return l;
}

// De onde vieram os Recursos que o bot não tem, ou onde eles estão. Só nomes de bots e de Recursos.
function textoDaProcura({ procura: q, preparo: p }, { comando = true } = {}) {
  if (!q) return [];
  const l = []; const achado = q.achados.find((x) => x.nome === q.escolhido); const outros = plural(q.lidos, 'outro bot', 'outros bots');
  if (q.trocou) l.push(`  ✓ roteador: ${q.escolhido}, achado pelos Recursos (tem ${achado.tem.length} dos ${q.nomes.length} que o bot não tem). Para fixar, ponha "roteador": "${q.escolhido}" em "${p.bot.nome}" no bots.json`);
  else if (q.achados.length && !q.escolhido) l.push(`  ! Recursos que faltam estão em: ${q.achados.slice(0, 5).map((x) => `${x.nome} (${x.tem.length} de ${q.nomes.length})`).join(', ')}${q.achados.length > 5 ? ` e mais ${q.achados.length - 5}` : ''}. Diga qual é o roteador${comando ? ' com --roteador' : ''} ou no campo "roteador" do bots.json`);
  else if (q.semDono.length) l.push(`  ! ${listaDe(q.semDono)}: procurei ${q.lidos === 1 ? 'em' : 'nos'} ${outros} do bots.json, e nenhum tem`);
  if (q.trocou && q.semDono.length) l.push(`  ! ${listaDe(q.semDono)}: nem o bot nem ${q.escolhido} têm`);
  if (q.semDono.length && q.naoLidos.length) l.push(`  ! não deu para procurar em ${listaDe(q.naoLidos.map((x) => x.nome), 5)} (${q.naoLidos[0].motivo})`);
  return l;
}

function relatorioPreparo(r, { raiz = process.cwd(), comando = true, relativo = (a) => path.relative(raiz, a) || a } = {}) {
  const { preparo: p, lista } = r; const amb = (x) => String(x.ambiente || '').toUpperCase();
  const l = [`Lido de ${p.bot.nome || p.bot.id} (${amb(p.bot)})${p.roteador && p.roteador.lido ? ` e do roteador ${p.roteador.nome} (${amb(p.roteador)})` : ''}. Nada foi gravado no Blip.`];
  l.push(`  ✓ fluxo: ${relativo(r.arquivo)}${r.fluxoBaixado ? '' : ' (o seu, sem baixar outro)'}`);
  l.push(p.acoesGlobais.ausente ? '  · ações globais: o bot não tem' : `  ✓ ações globais: ${plural(p.acoesGlobais.acoes, 'ação', 'ações')}`);
  const de = (q) => p.recursos.filter((x) => x.de === q && p.usados.includes(x.nome)).length;
  const { usados, tem, ocultos } = lista.recursos;
  if (usados) l.push(`  ${tem === usados ? '✓' : '!'} Recursos: ${tem} dos ${usados} que o fluxo usa (${de('bot')} do bot${p.roteador ? `, ${de('roteador')} do roteador` : ''}${ocultos.length ? `; ${ocultos.length} com segredo oculto` : ''})`);
  else l.push('  · Recursos: o fluxo não usa nenhum');
  if (r.informados) {
    const { criados, acrescentados } = r.informados;
    if (criados.length) l.push(`  ✓ para você completar com valores fictícios: ${criados.join(' e ')}`);
    for (const [arq, nomes] of Object.entries(acrescentados)) l.push(`  ✓ ${arq}: entrou no fim ${listaDe(nomes)}; o que você já preencheu não mudou`);
  }
  l.push(...textoDaProcura(r, { comando }));
  if (p.todos) l.push(`  ✓ todos os Recursos baixados: ${p.recursos.length}`);
  l.push(`  pasta: ${relativo(r.pasta)} (fora do Git)`);
  r.mantidos.forEach((f) => l.push(`  · ${f}: mantido como você deixou; apague o arquivo para baixar de novo`));
  for (const d of r.destinos || []) l.push(d.erro ? `  ! destino ${d.nome} (${d.enderecos.join(', ')}): ${d.erro}` : `  ✓ destino ${d.nome} (${d.enderecos.join(', ')}): ${relativo(d.arquivo)}${d.param || d.vazios ? `; faltam ${d.param + d.vazios} itens para a conversa com ele${d.param ? `, ${d.param} que param` : ''}` : '; nada falta'}`);
  if (r.destinos && !r.destinos.length) l.push('  · destinos: nenhum redirecionamento leva a um bot conhecido (diga o "bot" de cada serviço em servicos-roteador.json)');
  [...p.falhas, ...r.avisos, ...notasDoPreparo(lista), ...lista.problemas].forEach((x) => l.push(`  ! ${x}`));
  l.push('', ...relatorioFaltas(lista, { comando }));
  if (lista.globais.acoes) l.push('', `Atenção: ${AVISO_GLOBAIS}. ${comando ? 'Para rodar sem elas: --sem-acoes-globais' : 'Para rodar sem elas, desmarque no painel da conversa'}.`);
  return l.join('\n');
}

// O texto do conferirComBot.
function relatorioDaConferenciaComBot(r, { raiz = process.cwd(), comando = true, relativo = (a) => path.relative(raiz, a) || a } = {}) {
  const { preparo: p } = r; const n = r.mudancas.length; const amb = (x) => String(x.ambiente || '').toUpperCase();
  const l = [`Conferido com ${p.bot.nome || p.bot.id} (${amb(p.bot)})${p.roteador && !r.falhas.length ? ` e com o roteador ${p.roteador.nome}` : ''}. Nada foi gravado no Blip.`];
  if (!n) l.push('  ✓ Nada mudou desde o preparo.');
  else l.push(r.atualizado ? `  Mudou desde o preparo e foi trocado na pasta (${n}); o resto ficou como estava:` : `  Mudou desde o preparo (${n}):`, ...r.mudancas.map((m) => `  ⟳ ${textoDaMudanca(m)}`));
  if (r.fluxoNovo) l.push(`  ✓ fluxo novo: ${relativo(r.fluxoNovo)}. O de antes não foi tocado`);
  if (r.informados) for (const [arq, nomes] of Object.entries(r.informados.acrescentados)) l.push(`  ✓ ${arq}: entrou no fim ${listaDe(nomes)}; o que você já preencheu não mudou`);
  r.mantidos.forEach((f) => l.push(`  · ${f}: mudou no bot, mas ficou como você deixou; apague o arquivo e prepare de novo para usar o do bot`));
  [...r.falhas, ...r.avisos].forEach((x) => l.push(`  ! ${x}`));
  if (r.atualizado) l.push('', ...relatorioFaltas({ ...r.lista, conferido: null }, { comando }));
  else if (n && comando && r.mudancas.some((m) => !m.desde)) l.push('  Para trocar só isso: preparar-conversa <bot> --atualizar');
  return l.join('\n');
}

module.exports = {
  conferirComBot, relatorioDaConferenciaComBot, textoDaMudanca, PASTA, PREPARO, FORMATO, AVISO_GLOBAIS, recursosDoFluxo, lerPreparo, acharPreparada, fontesDaConversa, opcoesDasFontes, externasDe, textoDosInformados, listarFaltas, ocultarAcoesGlobais,
  prepararConversa, textoSemFluxo, relatorioPreparo, relatorioFaltas, notasDoPreparo, textoDoItem, textoDasGlobais, textoDaPreparada,
};
