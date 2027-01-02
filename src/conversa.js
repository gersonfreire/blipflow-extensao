'use strict';
// Simulador de conversa offline: percorre o fluxo do Builder com uma lista de respostas do usuário
// e mostra, passo a passo, os blocos visitados, as mensagens que o bot enviaria, as ações executadas
// e as variáveis. Não fala com o Blip e não precisa de chaves: serve para testar o roteiro inteiro
// antes de enviar ao rascunho.
//
// O modelo de execução segue o que se observa no Builder; o que não foi confirmado no Blip real está
// marcado "a confirmar" em docs/referencia/comandos.md#conversa. Em resumo, para cada bloco:
//   1. ações de entrada das ações globais, depois as do bloco;
//   2. mensagens do bloco, na ordem; se o bloco espera entrada, consome a próxima resposta da lista
//      (com a validação da entrada, quando houver) e guarda na variável da entrada;
//   3. ações de saída do bloco, depois as das ações globais;
//   4. a primeira saída condicional cujas condições valem todas; se nenhuma vale, a saída padrão.
// Scripts rodam no sandbox local (src/sandbox.js), com os Recursos informados. Chamadas HTTP não são
// feitas: usam as respostas de um arquivo (--http) ou ficam sem resultado, com aviso.
const F = require('./flow');
const { montarFonte, valorDoRecurso } = require('./sandbox');
const { comoNoExecutarScript } = require('./dialeto-script');

const ENVIA = new Set(['SendMessage', 'SendRawMessage']); // as ações de conteúdo que mostram uma mensagem
const { lintScript } = require('./lint-script');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const R = require('./recursos');
const { medirCobertura, resumoCobertura } = require('./cobertura');
const RA = require('./recurso-ausente');
const { validarLista, validarBotoes } = require('./limits');
const S2 = require('./script2');
const AG = require('./acoes-globais');
const { segredosDe, segredosNoTexto, ocultador, ocultarValor, VALOR_FICTICIO } = require('./segredos');
const VB = require('./valores-do-blip');
const { visualDe } = require('./mensagens');
const { lerRegras } = require('./regras');

// As ações que a simulação faz; as outras são puladas, com aviso.
const ACOES_SIMULADAS = new Set(['SetVariable', 'ExecuteScript', 'ExecuteScriptV2', 'ProcessHttp', 'TrackEvent', 'MergeContact', 'Redirect', 'ManageList']);

const MAX_PASSOS = 200;
const VERSAO_DO_ESTADO = 1; // o formato do estado de uma conversa parada (retomarConversa)
// Dica quando falta um Recurso: muda com o jeito de rodar (comando, painel, roteiro ou demanda check).
const DICA_RECURSOS_ROTEIRO = 'informe "recursos" no roteiro, com a pasta dos Recursos';
const MAX_SEM_ENTRADA = 50; // blocos seguidos sem consumir resposta: laço
const LIMITE_DE_BLOCOS_EM_2020 = 10; // o do código público do Builder, só para apontar a dúvida

const tira = (s) => String(s == null ? '' : s).trim();
const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// {{context.nome}} é outra forma de escrever {{nome}}: a variável é a mesma, ao ler e ao gravar.
const semContexto = (nome) => tira(nome).replace(/^context\./i, '');
const comoTexto = (v) => (v === undefined || v === null ? v : typeof v === 'string' ? v : JSON.stringify(v));
// O campo de um valor JSON, como em {{nome@campo@subcampo}}; undefined quando não há.
function campoDe(valor, campos) {
  let v = valor;
  for (const c of campos) {
    if (v === undefined) return undefined;
    let obj = v;
    if (typeof obj === 'string') { try { obj = JSON.parse(obj); } catch { return undefined; } }
    v = obj && typeof obj === 'object' ? comoTexto(obj[c]) : undefined;
  }
  return v;
}

// Acha um bloco pelo id ou pelo título (sem diferença de espaços nas pontas).
function acharBloco(fluxo, chave) {
  const lista = F.blocos(fluxo).map(([, b]) => b);
  return lista.find((b) => b.id === chave) || lista.find((b) => tira(b.$title) === tira(chave)) || null;
}

function distancia(a, b) {
  const m = a.length; const n = b.length;
  let ant = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const atual = [i];
    for (let j = 1; j <= n; j++) atual[j] = Math.min(ant[j] + 1, atual[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    ant = atual;
  }
  return ant[n];
}

const numero = (v) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n : NaN; };

// Comparações das condições do Builder. Vários valores numa condição: basta um casar
// (nas negativas, nenhum pode casar). A confirmar no Blip real: diferença de maiúsculas.
const COMPARACOES = {
  equals: (v, x) => v === x,
  notEquals: (v, x) => v !== x,
  contains: (v, x) => v.includes(x),
  notContains: (v, x) => !v.includes(x),
  startsWith: (v, x) => v.startsWith(x),
  endsWith: (v, x) => v.endsWith(x),
  greaterThan: (v, x) => numero(v) > numero(x),
  lessThan: (v, x) => numero(v) < numero(x),
  greaterThanOrEquals: (v, x) => numero(v) >= numero(x),
  lessThanOrEquals: (v, x) => numero(v) <= numero(x),
  matches: (v, x) => new RegExp(x).test(v),
  approximateTo: (v, x) => { const a = semAcento(v.trim()); const b = semAcento(x.trim()); return distancia(a, b) <= Math.max(1, Math.floor(Math.max(a.length, b.length) / 4)); },
};
const NEGATIVAS = new Set(['notEquals', 'notContains']);
// Como o código público do Builder, de 2020, compara: igualdade sem maiúsculas nem acentos; as outras, sem maiúsculas.
// Vale com a regra "comparar-texto"; sem ela, serve para apontar a condição que daria outra coisa (duvida).
const SOLTAS = { equals: semAcento, notEquals: semAcento, contains: (x) => x.toLowerCase(), notContains: (x) => x.toLowerCase(), startsWith: (x) => x.toLowerCase(), endsWith: (x) => x.toLowerCase() };

function comparacaoSolta(comp) {
  if (comp === 'approximateTo') return (v, x) => distancia(v.toLowerCase(), x.toLowerCase()) <= Math.ceil(v.length / 4);
  const solta = SOLTAS[comp];
  return solta && ((v, x) => COMPARACOES[comp](solta(v), solta(x)));
}

// O tempo de espera de uma entrada ("0:10", "1:30:00", "1.00:00:00") em milissegundos; null quando não há.
function tempoDeEspera(texto) {
  const m = /^(?:(\d+)\.)?(\d+):(\d+)(?::(\d+)(?:\.\d+)?)?$/.exec(tira(texto));
  if (!m) return null;
  const [d, h, min, s] = m.slice(1).map((x) => Number(x || 0));
  return (((d * 24 + h) * 60 + min) * 60 + s) * 1000 || null;
}

// Uma resposta que não é só um texto: { tipo, conteudo, doContato, intencao, entidades }.
//   doContato: foi a pessoa que mandou (uma foto, um áudio), e a validação do bloco vale; sem ela, é o que a
//   plataforma manda (o ticket que fecha, o tempo de espera que acabou).
//   intencao: o nome dela ou { id, name, score }; entidades: { nome: valor }. É o que a IA teria reconhecido.
function lerResposta(r) {
  if (!r || typeof r !== 'object' || typeof r.tipo !== 'string') return String(r);
  const { tipo, doContato, intencao, entidades } = r;
  return { tipo, conteudo: comoTexto(r.conteudo) || '', ...(doContato ? { doContato: true } : {}), ...(intencao ? { intencao: typeof intencao === 'string' ? { id: intencao, name: intencao, score: 1 } : intencao } : {}), ...(entidades ? { entidades } : {}) };
}

// O endereço de uma requisição como está no fluxo, com as {{…}} e sem o que parece senha ou token.
const modeloDaUri = (uri) => ocultarValor(String(uri || ''), null).valor;

// O item de uma requisição na lista de respostas simuladas: o primeiro com o título dela ou com o endereço (um
// trecho do endereço pronto, ou o inteiro como está no fluxo). Título e endereço têm de casar quando o endereço é o do
// fluxo, com {{…}}, ou há outro item do mesmo título com outro endereço: é o que separa duas requisições de mesmo título.
function itemHttp(http, { metodo = 'GET', titulo, uri, modelo = modeloDaUri(uri) }) {
  const meus = http.filter((h) => !h.metodo || String(h.metodo).toUpperCase() === metodo.toUpperCase());
  const enderecoDecide = (h) => h.titulo !== undefined && h.uri !== undefined && (String(h.uri).includes('{{') || meus.some((x) => x.uri !== undefined && x.uri !== h.uri && x.titulo !== undefined && tira(x.titulo) === tira(h.titulo)));
  return meus.find((h) => {
    const peloTitulo = h.titulo !== undefined && tira(h.titulo) === tira(titulo);
    const peloEndereco = h.uri !== undefined && (h.uri === modelo || String(uri || '').includes(h.uri));
    return enderecoDecide(h) ? peloTitulo && peloEndereco : peloTitulo || peloEndereco;
  });
}
// A resposta que vale: um item com "pendente": true ainda não é resposta; com "falhar": true, é a da falha.
const respostaHttp = (http, requisicao) => { const h = itemHttp(http, requisicao); return h && (h.falhar === true || h.pendente !== true) ? h : undefined; };
// O que uma falha simulada devolve. O que o Blip grava quando a requisição não se completa é a confirmar.
const FALHA_HTTP = { status: 500, corpo: '' };
// "sequencia": uma resposta por chamada, na ordem ([{ falhar: true }, { status, corpo }]); a última vale daí em diante.
const daVez = (h, vez) => (Array.isArray(h.sequencia) && h.sequencia.length ? h.sequencia[Math.min(vez, h.sequencia.length - 1)] : h);
const conteudoHttp = (h) => (h.falhar === true ? FALHA_HTTP : { status: h.status === undefined ? 200 : h.status, corpo: h.corpo === undefined ? '' : h.corpo });

// O bloco pede este tipo? O pedido pode ser o do conteúdo (application/vnd.lime.media-link+json) ou o do arquivo
// (image, image/*, image/png), que aqui se compara com o "type" da mídia.
function tipoAceito(pedido, tipo, resposta) {
  const p = tira(pedido).toLowerCase();
  if (!p || p === tipo) return true;
  const familia = p.replace(/\/\*?$/, '');
  const doArquivo = String(campoDe(resposta, ['type']) || '').toLowerCase();
  return tipo === 'application/vnd.lime.media-link+json' && (doArquivo === p || (!familia.includes('/') && doArquivo.startsWith(`${familia}/`)));
}

class Conversa {
  constructor(lido, { semOcultar = false, comDadosDoContato = false, respostas = [], variaveis = {}, recursos = {}, http = [], contato = {}, config = {}, segredos = {}, bot = null, agora, sorteio, maxPassos = MAX_PASSOS, inicio, dicaRecursos, origemRecursos = {}, aoPasso, aoCriarContexto, guardarEstado = false, estado = null, atendimento, conferirTipo = false, tunel = null, ticket = null, regras } = {}) {
    // regras: as trocadas pelas do código de 2020 do Builder (regras.js); sem escolha, nenhuma.
    this.regras = lerRegras(regras);
    this.aberta = false; // com as ações globais por mensagem: a de saída ainda deve rodar
    this.transicoes = 0; // blocos por onde a última mensagem passou
    this.falhou = false; // um erro que não acabou com a conversa
    this.lido = lido;
    this.fluxo = lido.fluxo;
    this.globais = lido.globais || null;
    // Uma resposta é um texto ou o que lerResposta aceita (outro tipo de conteúdo, ou texto com a intenção).
    this.respostas = respostas.map(lerResposta);
    this.tipoDaEntrada = undefined;
    this.inteligencia = null; // { intencao, entidades } da última entrada, quando informadas
    this.mensagemId = null;
    // conferirTipo: um bloco que pede uma foto recusa um texto. Sem ela, aceita, com aviso (roteiros antigos).
    this.conferirTipo = conferirTipo;
    // tunel: { owner, originator, destination }, com um roteador; ticket: o que está aberto. Para {{tunnel.*}} e {{ticket.*}}.
    this.tunel = tunel; this.ticket = ticket;
    this.agora = agora || (() => new Date());
    this.sorteio = sorteio;
    this.validades = {}; // variável -> quando vence, em milissegundos
    this.listas = new Set(); // as listas de distribuição em que o contato está
    this.usosHttp = {}; // quantas vezes cada resposta em sequência já valeu
    this.duvidas = new Set(); // comportamentos daqui que não foram conferidos no Blip e mudariam esta conversa
    // atendimento: 'ok' ou 'erro', para quem faz o papel do Desk (o simulador); sem ele, a transferência é pulada.
    this.atendimento = atendimento;
    this.usadas = 0;
    // Os valores que parecem senha ou token (segredos.js) e passaram pela conversa: saem "(oculto)" do resultado
    // e dos eventos. semOcultar: quem compara valores aqui dentro recebe tudo como é e oculta depois.
    this.segredos = new Set();
    this.comDadosDoContato = comDadosDoContato; // quem segue a conversa com o destino leva o contato inteiro
    this.semOcultar = semOcultar;
    this.idsDosBlocos = new Set(F.blocos(lido.fluxo).flatMap(([chave, b]) => [chave, b.id]));
    this.vars = {};
    for (const [k, v] of Object.entries(variaveis)) this.gravar(k, comoTexto(v));
    // Os extras do contato: os que já existiam e os gravados por "Definir contato" (MergeContact). Os outros dados
    // (name, identity, email…) ficam em dadosDoContato.
    const { extras, ...dados } = contato || {};
    this.contato = Object.fromEntries(Object.entries(extras || {}).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => { this.notar(segredosDe(v, k)); return [k, comoTexto(v)]; }));
    this.dadosDoContato = dados;
    this.config = config || {}; Object.entries(this.config).forEach(([k, v]) => this.notar(segredosDe(v, k)));
    this.segredosInformados = segredos || {}; Object.values(this.segredosInformados).forEach((v) => { if (v !== VALOR_FICTICIO && v !== null && v !== undefined) this.notar([comoTexto(v)]); });
    // bot: { id }, para application.*. agora e sorteio: o relógio e o sorteio de calendar.* e random.* (os dos scripts
    // vêm de aoCriarContexto).
    this.doBlip = VB.gerador({ bot, agora: this.agora, sorteio, conversa: this });
    this.anterior = null;
    this.recursos = {};
    for (const [k, v] of Object.entries(recursos)) { this.recursos[k] = comoTexto(v); this.notar(segredosDe(v, k, { comNomes: true })); }
    this.http = http;
    this.maxPassos = maxPassos;
    this.inicio = inicio;
    // origemRecursos: de onde vieram os Recursos e onde está o fluxo (recurso-ausente.js), para explicar um que
    // falta. dicaRecursos: como pôr o que faltou, conforme quem chamou; sem ela, a mensagem diz onde procurou.
    this.origemRecursos = origemRecursos;
    this.dicaRecursos = dicaRecursos || RA.dicaDaOrigem(origemRecursos);
    this.recursosProcurados = []; // os que faltaram: { nome, campo, bloco, blocoId, acao, parou }
    this.bloco = null; this.acaoAtual = null;
    this.passos = [];
    this.avisos = [];
    this.entradaAtual = undefined;
    // aoPasso(evento): chamado (e esperado, se devolver promessa) quando cada bloco termina e no fim da
    // conversa, para quem mostra a conversa passo a passo. Eventos:
    //   { tipo: 'passo', passo, variaveis, respostasUsadas, avisos }  um por bloco visitado, na ordem;
    //   { tipo: 'fim', fim, resultado }                                 depois do último passo.
    // Os objetos são cópias: mudar um evento não muda a simulação.
    this.aoPasso = typeof aoPasso === 'function' ? aoPasso : null;
    this.avisados = 0; // passos já entregues ao aoPasso
    // aoCriarContexto(contexto do vm): chamado antes de cada script (cenario.js adianta o relógio por aqui).
    this.aoCriarContexto = typeof aoCriarContexto === 'function' ? aoCriarContexto : null;
    // Parar e continuar: estado é o de uma conversa parada à espera de resposta; as variáveis e o contato dele
    // valem no lugar dos das opções. guardarEstado: o resultado traz o "estado" para continuar.
    this.guardarEstado = guardarEstado;
    this.parada = null;
    this.volta = null; // como voltar a esta conversa depois de um redirecionamento
    this.retomada = estado;
    this.passosAntes = 0;
    if (estado) {
      if (estado.versao !== VERSAO_DO_ESTADO) throw new Error(`o estado da conversa é de outra versão do blipflow (${estado.versao}); comece a conversa de novo`);
      this.vars = { ...estado.variaveis };
      this.contato = { ...estado.contato };
      this.dadosDoContato = { ...estado.dadosDoContato };
      this.entradaAtual = estado.entradaAtual === null ? undefined : estado.entradaAtual;
      this.tipoDaEntrada = estado.tipoDaEntrada;
      this.inteligencia = estado.inteligencia || null; this.mensagemId = estado.mensagemId || null;
      this.validades = { ...estado.validades }; this.usosHttp = { ...estado.usosHttp }; this.listas = new Set(estado.listas || []);
      this.passosAntes = estado.passos;
      this.notar(estado.segredos || []);
    }
  }

  notar(segredos) { for (const s of segredos) if (!this.idsDosBlocos.has(s)) this.segredos.add(s); }

  // validade: em segundos, como no Blip.
  gravar(nome, valor, validade) {
    const n = semContexto(nome);
    delete this.validades[n];
    if (Number(validade) > 0 && valor !== undefined && valor !== null) this.validades[n] = this.agora().getTime() + Number(validade) * 1000;
    if (valor === undefined || valor === null) { delete this.vars[n]; return; }
    this.vars[n] = valor;
    this.notar(segredosDe(valor, n));
  }

  // Uma cópia para fora da simulação, sem os segredos.
  mostrar(obj) {
    const copia = JSON.parse(JSON.stringify(obj));
    return this.semOcultar ? copia : ocultarNoResultado(copia, this.segredos);
  }

  async avisarPassos() {
    if (!this.aoPasso) return;
    while (this.avisados < this.passos.length) {
      const passo = this.passos[this.avisados++];
      await this.aoPasso(this.mostrar({ tipo: 'passo', passo, variaveis: this.vars, respostasUsadas: this.usadas, avisos: this.avisos }));
    }
  }

  faltouRecurso({ nome, campo }, parou = false) {
    const onde = { nome, campo: campo || null, bloco: this.bloco ? tira(this.bloco.$title) : null, blocoId: this.bloco ? this.bloco.id : null, acao: this.acaoAtual };
    const ja = this.recursosProcurados.find((x) => x.nome === nome && x.blocoId === onde.blocoId && x.acao === onde.acao);
    if (ja) ja.parou = ja.parou || parou; else this.recursosProcurados.push({ ...onde, parou });
  }

  // Este ponto da conversa segue uma regra daqui que não foi conferida no Blip e que lá daria outra coisa. Só aponta.
  duvida(id) {
    this.duvidas.add(id);
    const p = this.passoAtual;
    if (p && !(p.duvidas || []).includes(id)) (p.duvidas ||= []).push(id);
  }

  vencer() {
    const agora = this.agora().getTime();
    for (const [n, ate] of Object.entries(this.validades)) if (agora >= ate) { delete this.validades[n]; delete this.vars[n]; this.aviso(`a variável "${n}" venceu e ficou sem valor`); }
  }

  aviso(texto) { if (!this.avisos.includes(texto)) this.avisos.push(texto); }

  // Valor de uma variável: nome, input.content, resource.nome ou nome@campo@subcampo (JSON).
  valor(nome) {
    const n = tira(nome);
    if (n === 'input.content') return this.entradaAtual;
    if (n.startsWith('input.content@')) return campoDe(this.entradaAtual, n.slice('input.content@'.length).split('@'));
    const doBlip = /^(contact|config|secret|calendar|application|state|random|input|tunnel|ticket)\.([^@]+)(?:@(.*))?$/is.exec(n);
    if (/^calendar\.(?:.+\.)?datetime$/i.test(n)) {
      this.duvida('calendar-datetime');
      const ms = this.regras.has('calendar-datetime') && this.valorDoBlip('calendar', n.slice('calendar.'.length).replace(/datetime$/i, 'unixtimemilliseconds'));
      if (ms) return new Date(Number(ms)).toISOString().replace(/\.\d+Z$/, 'Z');
    }
    if (doBlip && this.vars[n.split('@')[0]] === undefined) return campoDe(this.valorDoBlip(doBlip[1].toLowerCase(), tira(doBlip[2])), doBlip[3] ? doBlip[3].split('@') : []);
    if (n.startsWith('resource.')) {
      const [r, ...c] = n.slice('resource.'.length).split('@'); const campo = c.join('@');
      const v = valorDoRecurso(this.recursos, r, campo);
      if (v !== undefined) return comoTexto(v);
      const tem = Object.prototype.hasOwnProperty.call(this.recursos, r);
      this.faltouRecurso({ nome: r, campo: tem ? campo : null });
      this.aviso(`${tem ? `o Recurso "${r}" não tem o campo "${campo}"` : `Recurso "${r}" não informado (${this.dicaRecursos})`}; ficou vazio${this.bloco ? ` em "${tira(this.bloco.$title)}"` : ''}`);
      return undefined;
    }
    const [base, ...campos] = semContexto(n).split('@');
    return campoDe(this.vars[base], campos);
  }

  // Dados do contato, da configuração do bot e do momento da conversa; undefined quando não há valor.
  valorDoBlip(origem, nome) {
    const doObjeto = (o) => { const k = Object.keys(o).find((x) => x === nome) || (origem === 'contact' && Object.keys(o).find((x) => x.toLowerCase() === nome.toLowerCase())); const v = k ? comoTexto(o[k]) : undefined; return v === null ? undefined : v; };
    if (origem === 'config') return doObjeto(this.config);
    if (origem === 'secret') return doObjeto(this.segredosInformados);
    if (origem !== 'contact') return this.doBlip(origem, nome);
    const extra = /^extras\.(.+)$/i.exec(nome);
    if (extra) return this.contato[extra[1]];
    if (/^serialized$/i.test(nome)) return JSON.stringify({ ...this.dadosDoContato, ...(Object.keys(this.contato).length ? { extras: this.contato } : {}) });
    if (/^extras$/i.test(nome)) return Object.keys(this.contato).length ? JSON.stringify(this.contato) : undefined;
    return doObjeto(this.dadosDoContato);
  }

  // No código de um script, o Blip troca as {{…}} antes de rodar. Aqui, além dos Recursos (sandbox.js), as do contato,
  // da configuração e do momento que têm valor; uma sem valor fica como está.
  trocarNoScript(fonte) {
    return fonte.replace(/\{\{\s*((?:contact|config|secret|calendar|application|state|random)\.[^{}]+?)\s*\}\}/gi, (ref, nome) => { if (this.comEspaco(ref)) return ref; const v = this.valor(nome); return v === undefined ? ref : v; });
  }

  // Uma {{ variavel }} com espaço junto das chaves, que a regra de 2020 não troca.
  comEspaco(ref) {
    if (!/^\{\{\s|\s\}\}$/.test(ref)) return false;
    this.duvida('chaves-com-espaco');
    return this.regras.has('chaves-com-espaco');
  }

  // Troca {{variavel}} pelo valor; uma variável sem valor vira texto vazio, como no Blip, com aviso.
  trocar(texto) {
    if (typeof texto !== 'string') return texto;
    const pronto = texto.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (inteiro, nome) => {
      if (this.comEspaco(inteiro)) return inteiro;
      const v = this.valor(nome);
      if (v === undefined) {
        if (!tira(nome).startsWith('resource.')) this.aviso(`variável "${tira(nome)}" usada sem valor; ficou vazia`);
        return '';
      }
      return v;
    });
    this.notar(segredosNoTexto(pronto)); // ?token=… escrito na própria URL
    return pronto;
  }

  condicao(c) {
    const fonte = c.source || 'context';
    if (fonte === 'intent' || fonte === 'entity') {
      if (!this.inteligencia) {
        this.aviso(`saída por ${fonte === 'intent' ? 'intenção' : 'entidade'}${this.bloco ? ` em "${tira(this.bloco.$title)}"` : ''} não simulada; tratada como falsa`);
        return false;
      }
    }
    const bruto = fonte === 'input' ? this.entradaAtual : fonte === 'intent' ? (this.inteligencia.intencao || {}).name : fonte === 'entity' ? this.entidade(c.entity) : this.valor(c.variable);
    const comp = c.comparison;
    if (comp === 'exists') return bruto !== undefined && bruto !== '';
    if (comp === 'notExists') return bruto === undefined || bruto === '';
    const f = COMPARACOES[comp];
    if (!f) { this.aviso(`comparação "${comp}" não simulada; tratada como falsa`); return false; }
    const v = bruto === undefined ? '' : String(bruto);
    const valores = (c.values || []).map((x) => this.trocar(String(x)));
    if (!valores.length) return false;
    try {
      const nega = NEGATIVAS.has(comp);
      const deTexto = this.regras.has('comparar-texto'); const umBasta = this.regras.has('diferente-de-varios');
      const casa = (soltas, um) => { const g = (soltas && comparacaoSolta(comp)) || f; return nega && !um ? valores.every((x) => g(v, x)) : valores.some((x) => g(v, x)); };
      const r = casa(deTexto, umBasta);
      if (nega && casa(deTexto, !umBasta) !== r) this.duvida('diferente-de-varios');
      if (casa(!deTexto, umBasta) !== r) this.duvida('comparar-texto');
      return r;
    } catch (e) { this.aviso(`condição com ${comp} inválida (${e.message}); tratada como falsa`); return false; }
  }

  entidade(nome) {
    const e = (this.inteligencia && this.inteligencia.entidades) || {};
    const k = Object.keys(e).find((x) => x.toLowerCase() === tira(nome).toLowerCase());
    return k === undefined ? undefined : comoTexto(e[k]);
  }

  condicoes(lista) { return (lista || []).every((c) => this.condicao(c)); }

  // Um menu interativo do WhatsApp fora dos limites do canal (limits.js): o Blip aceita o fluxo, o canal não entrega.
  conferirMenu(it) {
    const acao = it.action || {};
    const problemas = [
      ...(acao.buttons ? validarBotoes(acao.buttons.map((b) => (b.reply && b.reply.title) || b.title || '')) : []),
      ...(acao.sections ? validarLista({ botao: acao.button, linhas: acao.sections.flatMap((s) => (s.rows || []).map((r) => ({ titulo: r.title || '', descricao: r.description }))) }) : []),
    ];
    if (problemas.length) this.aviso(`menu em "${this.bloco ? tira(this.bloco.$title) : '?'}" fora do limite do WhatsApp: ${problemas.join('; ')}`);
  }

  // Texto que o bot enviaria, para mostrar na tela.
  mensagem(acao) {
    const s = acao.settings || {};
    return acao.type === 'SendRawMessage' ? this.conteudoDinamico(acao, s) : this.mostrarConteudo(s.type, s.content);
  }

  // Conteúdo dinâmico: o tipo e o conteúdo são textos, com variáveis, e o que não é text/… é um JSON.
  conteudoDinamico(acao, s) {
    const onde = `conteúdo dinâmico "${acao.$title || acao.type}"${this.bloco ? ` do bloco "${tira(this.bloco.$title)}"` : ''}`;
    const tipo = tira(this.trocar(s.type || '')); let conteudo = this.trocar(comoTexto(s.rawContent) || '');
    if (!tipo) this.aviso(`${onde} ficou sem tipo; aparece como texto, mas o Blip pode não enviar`);
    else if (!/^text\//.test(tipo)) {
      try { conteudo = JSON.parse(conteudo); } catch { this.aviso(`${onde} é ${tipo}, mas não é um JSON válido; aparece como está`); return { formato: tipo, texto: conteudo }; }
    }
    return this.desenharConteudo(tipo || 'text/plain', conteudo);
  }

  // Além do texto e das opções, "visual": o que serve para desenhar a mensagem (mensagens.js).
  mostrarConteudo(tipo, conteudo) {
    if (!tipo && conteudo && typeof conteudo === 'object' && conteudo.type) { tipo = conteudo.type; conteudo = conteudo.content; }
    tipo = tipo || 'text/plain';
    if (typeof conteudo === 'string') conteudo = this.trocar(conteudo);
    else if (conteudo && typeof conteudo === 'object') conteudo = JSON.parse(this.trocar(JSON.stringify(conteudo)));
    return this.desenharConteudo(tipo, conteudo);
  }

  // Com as variáveis já trocadas.
  desenharConteudo(tipo, conteudo) {
    if (tipo === 'text/plain') return { formato: tipo, texto: String(conteudo == null ? '' : conteudo) };
    if (tipo === 'application/vnd.lime.chatstate+json') return null; // "digitando…": não aparece como mensagem
    const visual = visualDe(tipo, conteudo);
    const m = this.textoDoConteudo(tipo, conteudo);
    return visual ? { ...m, visual } : m;
  }

  textoDoConteudo(tipo, conteudo) {
    if (tipo === 'application/vnd.lime.select+json' && conteudo) {
      return { formato: tipo, texto: conteudo.text || '', opcoes: (conteudo.options || []).map((o) => o.text || comoTexto(o.value)) };
    }
    if (tipo === 'application/vnd.lime.media-link+json' && conteudo) {
      return { formato: tipo, texto: [conteudo.title, conteudo.text, conteudo.uri].filter(Boolean).join(' · ') };
    }
    if (tipo === 'application/json' && conteudo && conteudo.interactive) {
      const it = conteudo.interactive; const acaoI = it.action || {};
      this.conferirMenu(it);
      const opcoes = [
        ...(acaoI.buttons || []).map((b) => (b.reply && b.reply.title) || b.title),
        ...(acaoI.sections || []).flatMap((sec) => (sec.rows || []).map((r) => r.title + (r.description ? ` (${r.description})` : ''))),
      ].filter(Boolean);
      return { formato: tipo, texto: (it.body && it.body.text) || '', opcoes };
    }
    return { formato: tipo, texto: comoTexto(conteudo) || '' };
  }

  async acao(a, eventos) {
    const s = a.settings || {};
    const titulo = a.$title || a.type;
    this.acaoAtual = titulo;
    if ((a.conditions || []).length && !this.condicoes(a.conditions)) {
      eventos.push({ tipo: 'acao', acao: a.type, titulo, pulada: true, detalhe: `condição falsa: ${F.descreverCondicoes(a.conditions)}` });
      return null;
    }
    if (this.atendimento && (a.type === 'ForwardToDesk' || a.type === 'LeavingFromDesk')) {
      const falhou = a.type === 'ForwardToDesk' && this.atendimento === 'erro';
      // O nome da variável é o que as saídas dos blocos de atendimento testam.
      if (a.type === 'ForwardToDesk') this.gravar('desk_forwardToDeskState_status', falhou ? 'Error' : 'Success');
      eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: a.type === 'LeavingFromDesk' ? 'saída do atendimento' : falhou ? 'a transferência falhou' : 'transferência para o atendimento humano' });
      return null;
    }
    switch (a.type) {
      case 'SetVariable': {
        const v = this.trocar(comoTexto(s.value) || '');
        this.gravar(s.variable, v, s.expiration);
        eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `${s.variable} = ${JSON.stringify(v)}${Number(s.expiration) > 0 ? ` (vale por ${Number(s.expiration)} s)` : ''}` });
        return null;
      }
      case 'ExecuteScript': case 'ExecuteScriptV2': {
        const lint = lintScript(s.source || '', { funcao: s.function || 'run', v2: a.type === 'ExecuteScriptV2' });
        if (lint.erros) this.aviso(`script "${titulo}": o Blip recusaria (${lint.achados.filter((x) => x.nivel === 'erro').map((x) => x.msg).join('; ')})`);
        const entradas = (s.inputVariables || []).map((v) => this.valor(v));
        // Um Recurso pode guardar token: nas entradas do script, vai o nome dele, não o valor.
        const mostradas = entradas.map((v, i) => (/^\s*resource\./.test(s.inputVariables[i]) ? `{{${tira(s.inputVariables[i])}}}` : v));
        let r;
        try {
          if (lint.erros && this.regras.has('script-recusado')) throw new Error(`o Blip recusaria: ${lint.achados.filter((x) => x.nivel === 'erro').map((x) => x.msg).join('; ')}`);
          const montada = montarFonte(this.trocarNoScript(s.source || ''), this.recursos, { ignorar: (ref) => this.comEspaco(ref) });
          const fonte = a.type === 'ExecuteScript' ? comoNoExecutarScript(montada) : montada;
          const ctx = vm.createContext(a.type === 'ExecuteScriptV2' ? S2.apis(this, (url, o) => this.buscarDoScript(titulo, url, o)) : {});
          if (this.aoCriarContexto) this.aoCriarContexto(ctx);
          vm.runInContext(fonte, ctx, { timeout: 1000 });
          ctx.__args = entradas;
          r = vm.runInContext(`${s.function || 'run'}.apply(null, __args)`, ctx, { timeout: 1000 });
          if (r && typeof r.then === 'function') r = await r;
        } catch (e) {
          (e.recursos || []).forEach((r) => this.faltouRecurso(r, true));
          const msg = (e.recursos || []).some((r) => !r.campo) ? `${e.message} (${this.dicaRecursos})` : e.message;
          this.duvida('script-com-erro');
          eventos.push({ tipo: 'acao', acao: a.type, titulo, erro: msg, detalhe: `entradas ${JSON.stringify(mostradas)}` });
          if (a.continueOnError === true && this.regras.has('script-com-erro')) { this.aviso(`o script "${titulo}" falhou, e a conversa seguiu (continueOnError): ${msg}`); return null; }
          return { fim: 'erro-script', texto: `o script "${titulo}"${this.bloco ? `, do bloco "${tira(this.bloco.$title)}",` : ''} falhou: ${msg}` };
        }
        const saida = comoTexto(r);
        if (s.outputVariable) this.gravar(s.outputVariable, saida);
        eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `${JSON.stringify(mostradas)} → ${s.outputVariable || '(sem variável)'} = ${saida === undefined ? '(nada)' : JSON.stringify(saida)}` });
        return null;
      }
      case 'ProcessHttp': {
        const metodo = s.method || 'GET';
        const uri = this.trocar(s.uri || '');
        const requisicao = { titulo, metodo, uri: modeloDaUri(s.uri) };
        const m = this.respostaInformada({ metodo, titulo, uri, modelo: requisicao.uri });
        // respostaHttp no evento: a posição, na lista http, da resposta que valeu (null: nenhuma). requisicao: o que a
        // identifica no fluxo, para guardar uma resposta dela (informados.js).
        if (!m) {
          this.aviso(`chamada HTTP "${titulo}" não foi feita (offline); informe a resposta em --http`);
          eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `[${metodo}] ${uri}: sem resposta simulada; ${[s.responseStatusVariable, s.responseBodyVariable].filter(Boolean).join(' e ') || 'nenhuma variável'} sem valor`, respostaHttp: null, requisicao });
          return null;
        }
        const resposta = conteudoHttp(m);
        if (m.falhar === true) this.duvida('http-nao-completou');
        else if (resposta.corpo === '' && s.responseBodyVariable) this.duvida('http-corpo-vazio');
        const status = String(resposta.status);
        const corpo = comoTexto(resposta.corpo);
        if (m.falhar === true && this.regras.has('http-nao-completou')) {
          eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `[${metodo}] ${uri} não se completou (falha simulada): nada foi gravado`, respostaHttp: this.http.indexOf(m.item), requisicao, falhaSimulada: true });
          return null;
        }
        if (s.responseStatusVariable) this.gravar(s.responseStatusVariable, status);
        if (s.responseBodyVariable && !(this.regras.has('http-corpo-vazio') && !tira(corpo))) this.gravar(s.responseBodyVariable, corpo);
        eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `[${metodo}] ${uri} → ${status}${s.responseBodyVariable ? `, ${s.responseBodyVariable} = ${corpo.length > 80 ? JSON.stringify(corpo.slice(0, 80)) + '…' : JSON.stringify(corpo)}` : ''}${m.falhar === true ? ' (falha simulada)' : ''}`, respostaHttp: this.http.indexOf(m.item), requisicao, ...(m.falhar === true ? { falhaSimulada: true } : {}) });
        return null;
      }
      case 'TrackEvent':
        eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `${this.trocar(s.category || '')} / ${this.trocar(s.action || '')}` });
        return null;
      case 'MergeContact': {
        const extras = (s && s.extras && typeof s.extras === 'object') ? s.extras : {};
        const feitos = Object.entries(extras).map(([k, v]) => { const x = this.trocar(comoTexto(v) || ''); this.contato[k] = x; this.notar(segredosDe(x, k)); return `${k} = ${JSON.stringify(x)}`; });
        for (const [k, v] of Object.entries(s)) if (k !== 'extras' && !k.startsWith('$') && typeof v === 'string') { this.dadosDoContato = { ...this.dadosDoContato, [k]: this.trocar(v) }; feitos.push(`${k} = ${JSON.stringify(this.dadosDoContato[k])}`); }
        eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `contato: ${feitos.join(', ') || '(nada)'}` });
        return null;
      }
      case 'Redirect': {
        const destino = this.trocar(comoTexto(s.address) || '');
        // O que chega ao outro bot, para quem segue a conversa com ele (destinos.js). Sem "context", nenhuma mensagem vai.
        const contexto = s.context && s.context.value !== undefined && s.context.value !== null ? this.trocar(comoTexto(s.context.value)) : null;
        this.redirecionamento = { endereco: destino, modelo: comoTexto(s.address) || '', contexto };
        eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `para ${destino || '(sem endereço)'}` });
        return { fim: 'redirect', destino, texto: `a conversa foi redirecionada para ${destino || 'outro bot'}; o simulador não segue para outros bots` };
      }
      case 'ManageList': {
        const nome = this.trocar(comoTexto(s.listName) || ''); const sai = /^(remove|1)$/i.test(String(s.action));
        if (sai) this.listas.delete(nome); else this.listas.add(nome);
        eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `o contato ${sai ? 'sai da' : 'entra na'} lista "${nome}"` });
        return null;
      }
      case 'ProcessCommand': {
        // Nada vai à plataforma: a resposta inteira do comando, em JSON, é a informada na lista http.
        const metodo = String(s.method || 'get').toUpperCase(); const uri = this.trocar(comoTexto(s.uri) || '');
        const requisicao = { titulo, metodo, uri: modeloDaUri(s.uri) };
        const m = this.respostaInformada({ metodo, titulo, uri, modelo: requisicao.uri });
        if (m) {
          const corpo = comoTexto(m.falhar === true ? { method: metodo.toLowerCase(), status: 'failure', reason: { code: 0, description: 'falha simulada' } } : conteudoHttp(m).corpo);
          if (s.variable) this.gravar(s.variable, corpo);
          eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `comando ${metodo} ${uri} → ${s.variable || '(sem variável)'} = ${JSON.stringify(corpo.length > 80 ? `${corpo.slice(0, 80)}…` : corpo)}`, respostaHttp: this.http.indexOf(m.item), requisicao });
          return null;
        }
        this.aviso(`ação do tipo ${a.type} não simulada: o comando "${titulo}" não tem resposta informada`);
        eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: `não simulada: comando ${metodo} ${uri} sem resposta informada`, respostaHttp: null, requisicao });
        return null;
      }
      default:
        this.aviso(`ação do tipo ${a.type} não simulada`);
        eventos.push({ tipo: 'acao', acao: a.type, titulo, detalhe: 'não simulada' });
        return null;
    }
  }

  // A resposta da lista http para uma requisição, já com a da vez quando ela tem "sequencia"; item: o da lista.
  respostaInformada(requisicao) {
    const item = respostaHttp(this.http, requisicao);
    if (!item) return null;
    if (!Array.isArray(item.sequencia)) return { ...item, item };
    const chave = JSON.stringify([tira(item.titulo), item.metodo || '', item.uri || '']);
    const vez = this.usosHttp[chave] || 0;
    this.usosHttp[chave] = vez + 1;
    return { ...daVez(item, vez), item };
  }

  // Um conteúdo que vem de uma requisição (SendMessageFromHttp): o corpo informado é a mensagem.
  conteudoDeHttp(acao, eventos) {
    const s = acao.settings || {}; const titulo = acao.$title || acao.type;
    const uri = this.trocar(comoTexto(s.uri) || ''); const requisicao = { titulo, metodo: 'GET', uri: modeloDaUri(s.uri) };
    const m = this.respostaInformada({ metodo: 'GET', titulo, uri, modelo: requisicao.uri });
    if (!m) return false;
    const { status, corpo } = conteudoHttp(m); const certo = m.falhar !== true && status >= 200 && status < 300;
    eventos.push({ tipo: 'acao', acao: acao.type, titulo, detalhe: `[GET] ${uri} → ${status}${certo ? '' : ': nada foi enviado'}`, respostaHttp: this.http.indexOf(m.item), requisicao });
    if (!certo) return true;
    let conteudo = corpo;
    if (typeof corpo === 'string' && /json$/.test(s.type || '')) { try { conteudo = JSON.parse(corpo); } catch { this.aviso(`a resposta de "${titulo}" não é o JSON que o tipo ${s.type} pede`); } }
    const v = this.mostrarConteudo(s.type, conteudo);
    if (v) eventos.push({ tipo: 'mensagem', ...v });
    return true;
  }

  // A resposta informada para um request.fetchAsync do Script 2.0, ou null.
  buscarDoScript(titulo, uri, { method = 'GET' } = {}) {
    const m = this.respostaInformada({ metodo: method, titulo, uri, modelo: modeloDaUri(uri) });
    if (!m) { this.aviso(`a requisição do script "${titulo}" não foi feita (offline); informe a resposta em --http`); return null; }
    const r = conteudoHttp(m);
    return { status: r.status, corpo: comoTexto(r.corpo) };
  }

  async rodarAcoes(lista, eventos) {
    for (const a of lista || []) {
      const r = await this.acao(a, eventos);
      if (r) return r;
    }
    this.acaoAtual = null;
    return null;
  }

  // Valida a entrada como o Builder (regra da entrada do bloco). A confirmar no Blip real.
  // tipo: o do conteúdo que a pessoa mandou.
  entradaValida(input, resposta, tipo = 'text/plain') {
    const v = input.validation;
    if (!v || !v.rule) return true;
    if (v.rule === 'text') return tipo === 'text/plain';
    if (v.rule === 'type' && (this.conferirTipo || tipo !== 'text/plain')) { this.duvida('validacao-tipo'); return tipoAceito(v.type, tipo, resposta); }
    if (v.rule === 'number') return /^-?\d+([.,]\d+)?$/.test(resposta.trim());
    if (v.rule === 'regex' && v.regex) { try { return new RegExp(v.regex).test(resposta); } catch (e) { this.aviso(`validação com regex inválida: ${v.regex}`); return true; } }
    if (v.rule === 'date') this.duvida('validacao-data');
    if (v.rule === 'date') return !Number.isNaN(Date.parse(resposta));
    this.aviso(`validação de entrada "${v.rule}" não simulada; aceita qualquer resposta`);
    return true;
  }

  async rodar() {
    const raizes = F.blocos(this.fluxo).filter(([, b]) => b.root).map(([, b]) => b);
    let bloco = this.inicio ? acharBloco(this.fluxo, this.inicio) : raizes[0];
    if (!bloco) {
      const msg = this.inicio ? `bloco "${this.inicio}" não existe no fluxo` : 'o fluxo não tem bloco inicial (root); use --inicio <título>';
      return this.fechar({ motivo: 'bloco-inexistente', texto: msg });
    }
    if (!this.inicio && raizes.length > 1) this.aviso(`o fluxo tem ${raizes.length} blocos iniciais; começou em "${tira(bloco.$title)}"`);
    const ge = (this.globais && this.globais.$enteringCustomActions) || [];
    const gs = (this.globais && this.globais.$leavingCustomActions) || [];
    // As ações globais: em todo bloco, ou uma vez por mensagem (regra de 2020).
    const porMensagem = this.regras.has('acoes-globais-por-bloco');
    const [geDoBloco, gsDoBloco] = porMensagem ? [[], []] : [ge, gs];
    let semEntrada = 0;

    let retomar = this.retomada;
    if (retomar) {
      this.anterior = retomar.anterior ? acharBloco(this.fluxo, retomar.anterior) : null;
      bloco = acharBloco(this.fluxo, retomar.bloco);
      if (!bloco) this.duvida('bloco-apagado');
      if (!bloco && raizes[0] && this.regras.has('bloco-apagado')) {
        bloco = raizes[0]; retomar = { reprocessa: true };
        this.aviso(`o bloco em que a conversa estava não existe mais; "${tira(bloco.$title)}" atendeu a mensagem`);
      }
      if (!bloco) return this.fechar({ motivo: 'bloco-inexistente', texto: 'o bloco em que a conversa estava não existe mais no fluxo; comece a conversa de novo' });
    }
    // O passo retomado tem o número do que parou; o limite de passos vale por mensagem.
    const primeiro = retomar ? this.passosAntes : 1;

    for (let n = primeiro; ; n++) {
      if (n - primeiro >= this.maxPassos) return this.fechar({ motivo: 'max-passos', bloco, texto: `parou depois de ${this.maxPassos} blocos (--max-passos)` });
      if (semEntrada >= MAX_SEM_ENTRADA) return this.fechar({ motivo: 'laco', bloco, texto: `${MAX_SEM_ENTRADA} blocos seguidos sem esperar resposta: o fluxo parece andar em círculo` });
      const passo = { n, id: bloco.id, titulo: tira(bloco.$title), eventos: [] };
      this.passos.push(passo); this.passoAtual = passo;
      this.vencer();
      if (n > primeiro && (ge.length || gs.length)) this.duvida('acoes-globais-por-bloco');
      if (semEntrada >= LIMITE_DE_BLOCOS_EM_2020) this.duvida('limite-de-blocos');
      this.bloco = bloco; this.acaoAtual = null;
      const ev = passo.eventos;
      // Voltando de um redirecionamento, o bloco já aconteceu: só restam as saídas (e as ações de saída, se o
      // redirecionamento foi ao entrar).
      const saindo = retomar && retomar.saindo;
      const redirecionou = (parar, falta) => { if (parar.fim === 'redirect') this.volta = { bloco: bloco.id, saindo: falta, anterior: this.anterior ? this.anterior.id : null, passos: n }; };
      // Uma ação parou a conversa. Com a regra de 2020, um erro só cala o bot: a mensagem seguinte é atendida por este
      // bloco. Devolve o resultado, ou null quando há outra resposta e o bloco deve recomeçar com ela.
      const parou = async (parar, falta) => {
        redirecionou(parar, falta);
        if (parar.fim === 'laco' || (parar.fim === 'erro-script' && this.regras.has('script-com-erro'))) {
          this.falhou = true; this.aberta = false;
          this.parada = { bloco: bloco.id, reprocessa: true, anterior: this.anterior ? this.anterior.id : null, passos: n };
          if (this.usadas < this.respostas.length) { this.aviso(parar.texto); retomar = this.parada; this.parada = null; semEntrada = 0; await this.avisarPassos(); return null; }
        }
        return this.fechar({ motivo: parar.fim, bloco, texto: parar.texto, destino: parar.destino });
      };
      const passouDoLimite = () => {
        if (this.transicoes <= LIMITE_DE_BLOCOS_EM_2020 || !this.regras.has('limite-de-blocos')) return null;
        const texto = `a mensagem passou por mais de ${LIMITE_DE_BLOCOS_EM_2020} blocos sem esperar resposta`;
        ev.push({ tipo: 'acao', acao: 'Limite', titulo: 'Limite de blocos', erro: texto, detalhe: '' });
        return { fim: 'laco', texto };
      };
      // A mensagem da pessoa entra na conversa: as ações globais de entrada veem o conteúdo dela.
      const chegou = async (resposta, tipo) => {
        this.transicoes = 0;
        if (!porMensagem) return null;
        this.aberta = true; this.entradaAtual = resposta; this.tipoDaEntrada = tipo;
        return this.rodarAcoes(ge, ev);
      };
      const terminouDeResponder = async () => { if (!porMensagem || !this.aberta) return null; this.aberta = false; return this.rodarAcoes(gs, ev); };
      // Retomando: as ações de entrada e o que vinha antes da entrada esperada já aconteceram. Se o bloco mudou e
      // não há mais entrada naquele ponto, ele roda desde o começo.
      const conteudo = bloco.$contentActions || [];
      const esperaEm = (i) => conteudo[i] && conteudo[i].input && conteudo[i].input.bypass === false;
      let desde = -1;
      const reprocessa = !!(retomar && retomar.reprocessa);
      if (saindo) desde = conteudo.length;
      else if (reprocessa) { desde = conteudo.findIndex((_, i) => esperaEm(i)); if (desde < 0) desde = conteudo.length; } else if (retomar) desde = esperaEm(retomar.item) ? retomar.item : conteudo.findIndex((_, i) => esperaEm(i));
      retomar = null;
      // Como no Blip: a um usuário novo, a mensagem do bloco inicial que espera resposta não é enviada.
      const calado = n === 1 && !this.inicio && bloco.root && (bloco.$contentActions || []).some((c) => c.input && c.input.bypass === false);
      let parar = null;
      // Começar num bloco que já responde, ou voltar de um redirecionamento, também é uma mensagem que chega.
      if (porMensagem && !this.aberta && n === primeiro && (saindo || (desde < 0 && !calado))) { this.aberta = true; parar = await this.rodarAcoes(ge, ev); }
      if (!parar && desde < 0) parar = await this.rodarAcoes([...geDoBloco, ...(bloco.$enteringCustomActions || [])], ev);
      if (parar) { const r = await parou(parar, 'tudo'); if (r) return r; continue; }

      let esperou = false;
      for (const [item, c] of conteudo.entries()) {
        if (item < desde) continue;
        if (item === desde) { /* a mensagem deste item já saiu */ } else if (c.action && ENVIA.has(c.action.type) && calado) {
          this.aviso(`a mensagem do bloco inicial "${passo.titulo}" não é enviada a um usuário novo (só quando a conversa volta a ele)`);
        } else if (c.action && ENVIA.has(c.action.type)) {
          const m = this.mensagem(c.action);
          if (m) ev.push({ tipo: 'mensagem', ...m });
          else ev.push({ tipo: 'acao', acao: c.action.type, titulo: 'Digitando', detalhe: 'mostra "digitando…"' });
        } else if (c.action && c.action.type === 'SendMessageFromHttp' && this.conteudoDeHttp(c.action, ev)) {
          /* a resposta informada virou a mensagem */
        } else if (c.action) {
          this.aviso(`conteúdo "${c.action.$title || c.action.type}" do bloco "${passo.titulo}" não simulado; nada foi enviado`);
          ev.push({ tipo: 'acao', acao: c.action.type, titulo: c.action.$title || c.action.type, detalhe: 'conteúdo não simulado', ...(c.action.type === 'SendMessageFromHttp' ? { respostaHttp: null, requisicao: { titulo: c.action.$title || c.action.type, metodo: 'GET', uri: modeloDaUri((c.action.settings || {}).uri) } } : {}) });
        }
        if (c.input && c.input.bypass === false) {
          for (;;) {
            parar = (item === desde ? null : passouDoLimite()) || await terminouDeResponder();
            if (parar) break;
            if (this.usadas >= this.respostas.length) {
              passo.aguardando = true;
              const espera = tempoDeEspera(c.input.expiration); if (espera) passo.tempoDeEspera = espera;
              this.parada = { bloco: bloco.id, item, anterior: this.anterior ? this.anterior.id : null, passos: n };
              return this.fechar({ motivo: 'aguardando', bloco, texto: `a conversa espera uma resposta em "${passo.titulo}" e as respostas acabaram` });
            }
            const dada = this.respostas[this.usadas++];
            const comTipo = typeof dada === 'object';
            const resposta = comTipo ? dada.conteudo : dada;
            ev.push({ tipo: 'entrada', resposta, variavel: c.input.variable || null, ...(comTipo && !(dada.doContato && dada.tipo === 'text/plain') ? { entradaTipo: dada.tipo } : {}), ...(comTipo && dada.intencao ? { intencao: dada.intencao.name } : {}) });
            this.inteligencia = comTipo && (dada.intencao || dada.entidades) ? { intencao: dada.intencao || null, entidades: dada.entidades || {} } : null;
            this.mensagemId = null;
            parar = await chegou(resposta, comTipo ? dada.tipo : 'text/plain');
            if (parar) break;
            // A validação do bloco é para o que a pessoa manda.
            if ((comTipo && !dada.doContato) || this.entradaValida(c.input, resposta, comTipo ? dada.tipo : 'text/plain')) { this.entradaAtual = resposta; this.tipoDaEntrada = comTipo ? dada.tipo : 'text/plain'; if (c.input.variable) this.gravar(c.input.variable, resposta); break; }
            const erro = (c.input.validation && c.input.validation.error) || 'resposta inválida';
            ev.push({ tipo: 'mensagem', formato: 'validacao', texto: this.trocar(erro) });
          }
          if (parar) break;
          esperou = true;
        }
      }
      if (!parar && reprocessa && !esperou) {
        // O bloco não espera resposta, mas foi nele que o erro deixou a conversa: a mensagem segue pelas saídas dele.
        if (this.usadas >= this.respostas.length) {
          passo.aguardando = true;
          this.parada = { bloco: bloco.id, reprocessa: true, anterior: this.anterior ? this.anterior.id : null, passos: n };
          return this.fechar({ motivo: 'aguardando', bloco, texto: `a conversa espera uma resposta em "${passo.titulo}", depois de um erro` });
        }
        const dada = this.respostas[this.usadas++]; const comTipo = typeof dada === 'object';
        const resposta = comTipo ? dada.conteudo : dada;
        ev.push({ tipo: 'entrada', resposta, variavel: null, ...(comTipo && dada.tipo !== 'text/plain' ? { entradaTipo: dada.tipo } : {}) });
        this.inteligencia = comTipo && (dada.intencao || dada.entidades) ? { intencao: dada.intencao || null, entidades: dada.entidades || {} } : null;
        this.mensagemId = null; this.entradaAtual = resposta; this.tipoDaEntrada = comTipo ? dada.tipo : 'text/plain';
        parar = await chegou(resposta, this.tipoDaEntrada);
        esperou = true;
      }
      if (!parar && !esperou && !saindo) parar = passouDoLimite();
      if (parar) { const r = await parou(parar, 'tudo'); if (r) return r; continue; }
      semEntrada = esperou ? 0 : semEntrada + 1;

      parar = saindo === 'saidas' ? null : await this.rodarAcoes([...(bloco.$leavingCustomActions || []), ...gsDoBloco], ev);
      if (parar) { const r = await parou(parar, 'saidas'); if (r) return r; continue; }

      let destino = null; let como = null; let indice = -1; // -1: a saída padrão
      const testadas = []; // as saídas olhadas que não casaram: "por que não foi para o outro bloco?"
      for (const [i, o] of (bloco.$conditionOutputs || []).entries()) {
        if (this.condicoes(o.conditions)) { destino = this.trocar(String(o.stateId)); indice = i; como = `condição: ${F.descreverCondicoes(o.conditions) || '(sem condições)'}`; break; }
        testadas.push({ indice: i, como: F.descreverCondicoes(o.conditions) });
      }
      if (!destino) {
        destino = bloco.$defaultOutput && bloco.$defaultOutput.stateId ? this.trocar(String(bloco.$defaultOutput.stateId)) : null;
        como = 'saída padrão'; indice = -1;
      }
      const recusadas = testadas.length ? { testadas } : {};
      const prox = destino ? acharBloco(this.fluxo, destino) : null;
      if (!prox) {
        const fallback = !destino || destino === 'fallback';
        ev.push({ tipo: 'saida', para: destino, como, indice, ...recusadas });
        parar = await terminouDeResponder();
        if (parar) { const r = await parou(parar, 'saidas'); if (r) return r; continue; }
        return this.fechar({
          motivo: fallback ? 'fallback' : 'bloco-inexistente', bloco,
          texto: fallback ? 'nenhuma saída levou a outro bloco e a saída padrão não tem destino (no Blip, a conversa iria para o tratamento de exceções)' : `a saída leva a um bloco que não existe (${destino})`,
        });
      }
      ev.push({ tipo: 'saida', para: prox.id, titulo: tira(prox.$title), como, indice, ...recusadas });
      await this.avisarPassos();
      this.anterior = bloco;
      this.transicoes++;
      bloco = prox;
    }
  }

  async fechar({ motivo, bloco, texto, destino }) {
    this.fim = { motivo, bloco: bloco ? tira(bloco.$title) : null, id: bloco ? bloco.id : null, texto };
    if (motivo !== 'aguardando' && !(this.parada && this.parada.reprocessa)) this.parada = null;
    if (destino !== undefined) this.fim.destino = destino; // endereço do redirecionamento
    const sobrando = this.respostas.slice(this.usadas);
    if (sobrando.length) this.aviso(`${sobrando.length} resposta(s) não foram usadas: ${sobrando.map((r) => JSON.stringify(r)).join(', ')}`);
    const inteiro = this.resultado();
    const r = this.semOcultar ? inteiro : ocultarNoResultado(inteiro, this.segredos);
    // O estado vai sem ocultar: é com ele que a conversa continua. Quem o guarda, guarda dado sensível.
    if (this.guardarEstado) r.estado = this.estado(this.parada);
    if (this.guardarEstado && this.volta) r.volta = this.estado(this.volta);
    SEGREDOS.set(r, [...this.segredos]);
    if (this.aoPasso) {
      await this.avisarPassos();
      await this.aoPasso(this.mostrar({ tipo: 'fim', fim: r.fim, resultado: r }));
    }
    return r;
  }

  estado(onde) {
    if (!onde) return null;
    return JSON.parse(JSON.stringify({
      versao: VERSAO_DO_ESTADO, ...onde, entradaAtual: this.entradaAtual === undefined ? null : this.entradaAtual, tipoDaEntrada: this.tipoDaEntrada,
      ...(this.inteligencia ? { inteligencia: this.inteligencia } : {}), ...(this.mensagemId ? { mensagemId: this.mensagemId } : {}),
      ...(Object.keys(this.validades).length ? { validades: this.validades } : {}), ...(Object.keys(this.usosHttp).length ? { usosHttp: this.usosHttp } : {}), ...(this.listas.size ? { listas: [...this.listas] } : {}),
      variaveis: this.vars, contato: this.contato, dadosDoContato: this.dadosDoContato, segredos: [...this.segredos],
    }));
  }

  // Por que faltaram Recursos; explicar nunca impede de mostrar a conversa.
  explicarRecursos() {
    try { return RA.explicarAusentes({ lido: this.lido, achados: this.recursosProcurados, nomes: Object.keys(this.recursos), origem: this.origemRecursos }); } catch { return undefined; }
  }

  resultado() {
    return {
      passos: this.passos, fim: this.fim, variaveis: { ...this.vars }, contato: { ...this.contato },
      respostasUsadas: this.usadas, respostasSobrando: this.respostas.slice(this.usadas), avisos: this.avisos,
      ok: !MOTIVOS_DE_ERRO.has(this.fim.motivo) && !this.falhou,
      ...(this.regras.size ? { regras: [...this.regras] } : {}),
      ...(this.duvidas.size ? { duvidas: [...this.duvidas] } : {}), ...(this.listas.size ? { listas: [...this.listas] } : {}),
      ...(this.redirecionamento ? { redirecionamento: this.redirecionamento, ...(this.comDadosDoContato ? { dadosDoContato: { ...this.dadosDoContato } } : {}) } : {}),
      ...(this.recursosProcurados.length ? { recursosAusentes: this.explicarRecursos() } : {}),
    };
  }
}

// Os segredos que passaram por cada conversa, para quem monta um texto a partir do resultado.
const SEGREDOS = new WeakMap();
const segredosDaConversa = (r) => SEGREDOS.get(r) || [];

// Troca os segredos em todos os textos de um resultado ou evento, menos nos que dizem onde a conversa está
// (ids, títulos de bloco, nomes de variável) e na explicação dos Recursos que faltam, que só tem nomes.
const NAO_MUDAM = new Set(['id', 'titulo', 'bloco', 'para', 'motivo', 'tipo', 'acao', 'formato', 'variavel', 'recursosAusentes', 'duvidas', 'regras']);
function ocultarNoResultado(obj, segredos) {
  const trocar = ocultador(segredos);
  const andar = (v) => (typeof v === 'string' ? trocar(v) : Array.isArray(v) ? v.map(andar)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, NAO_MUDAM.has(k) ? x : k === 'variaveis' || k === 'contato' ? Object.fromEntries(Object.entries(x).map(([n, y]) => [n, andar(y)])) : andar(x)])) : v);
  return andar(obj);
}

// Fins que indicam problema no fluxo (código de saída 1).
const MOTIVOS_DE_ERRO = new Set(['erro-script', 'bloco-inexistente', 'laco', 'max-passos']);

// As ações globais de uma simulação: as do envelope do "Baixar fluxo" (acoesGlobais ausente), as de um arquivo
// (caminho a partir de base) ou objeto, ou nenhuma (false).
function comAcoesGlobais(lido, acoesGlobais, base = '.') {
  if (acoesGlobais === undefined || acoesGlobais === null) return lido;
  if (acoesGlobais === false) return { ...lido, globais: null };
  if (typeof acoesGlobais === 'string') return { ...lido, globais: AG.lerAcoesGlobais(path.resolve(base, acoesGlobais)).valor };
  if (typeof acoesGlobais !== 'object' || Array.isArray(acoesGlobais)) throw new Error('"acoesGlobais" deve ser o caminho do arquivo, o objeto das ações globais ou false');
  return { ...lido, globais: acoesGlobais };
}

async function simularConversa(lido, { acoesGlobais, ...opcoes } = {}) {
  return new Conversa(comAcoesGlobais(lido, acoesGlobais), opcoes).rodar();
}

// Confere o resultado contra o "esperado" de um cenário do roteiro. Cada item: { ok, texto }.
// abertura: o título do bloco inicial quando a abertura ("oi") foi acrescentada a um roteiro antigo;
// a passagem por ele no começo não entra no "caminho", que foi escrito sem ela.
function conferir(r, esperado = {}, { abertura = null } = {}) {
  const itens = [];
  const add = (ok, texto) => itens.push({ ok: !!ok, texto });
  const passos = abertura && r.passos.length && r.passos[0].titulo === abertura ? r.passos.slice(1) : r.passos;
  const visitados = passos.map((p) => p.titulo);
  const temBloco = (t) => r.passos.some((p) => p.titulo === tira(t) || p.id === t);
  const mensagens = r.passos.flatMap((p) => p.eventos.filter((e) => e.tipo === 'mensagem').map((e) => [e.texto, ...(e.opcoes || [])].join('\n')));
  for (const t of esperado.passaPor || []) add(temBloco(t), `passa por "${t}"`);
  for (const t of esperado.naoPassaPor || []) add(!temBloco(t), `não passa por "${t}"`);
  if (esperado.caminho) {
    const c = esperado.caminho.map(tira);
    add(c.length === visitados.length && c.every((t, i) => t === visitados[i]), `caminho ${c.join(' → ')}${c.join('|') === visitados.join('|') ? '' : ` (veio ${visitados.join(' → ')})`}`);
  }
  if (esperado.terminaEm !== undefined) add(r.fim.bloco === tira(esperado.terminaEm) || r.fim.id === esperado.terminaEm, `termina em "${esperado.terminaEm}"${r.fim.bloco === tira(esperado.terminaEm) || r.fim.id === esperado.terminaEm ? '' : ` (terminou ${r.fim.bloco ? `em "${r.fim.bloco}"` : "sem bloco"})`}`);
  if (esperado.fim !== undefined) add(r.fim.motivo === esperado.fim, `fim "${esperado.fim}"${r.fim.motivo === esperado.fim ? '' : ` (veio "${r.fim.motivo}")`}`);
  if (esperado.redirecionaPara !== undefined) {
    const ok = r.fim.motivo === 'redirect' && r.fim.destino === String(esperado.redirecionaPara);
    add(ok, `redireciona para "${esperado.redirecionaPara}"${ok ? '' : r.fim.motivo === 'redirect' ? ` (foi para "${r.fim.destino}")` : ` (não redirecionou; fim "${r.fim.motivo}")`}`);
  }
  for (const [k, v] of Object.entries(esperado.variaveis || {})) {
    const veio = r.variaveis[semContexto(k)];
    const ok = v === null ? veio === undefined : veio === comoTexto(v);
    add(ok, v === null ? `variável ${k} sem valor${ok ? '' : ` (veio ${JSON.stringify(veio)})`}` : `${k} = ${JSON.stringify(comoTexto(v))}${ok ? '' : ` (veio ${veio === undefined ? 'sem valor' : JSON.stringify(veio)})`}`);
  }
  for (const [k, v] of Object.entries(esperado.contato || {})) {
    const veio = (r.contato || {})[k];
    const ok = v === null ? veio === undefined : veio === comoTexto(v);
    add(ok, v === null ? `contato sem ${k}${ok ? '' : ` (veio ${JSON.stringify(veio)})`}` : `contato: ${k} = ${JSON.stringify(comoTexto(v))}${ok ? '' : ` (veio ${veio === undefined ? 'sem valor' : JSON.stringify(veio)})`}`);
  }
  for (const t of esperado.mensagens || []) add(mensagens.some((m) => m.includes(t)), `o bot envia uma mensagem com "${t}"`);
  for (const t of esperado.semMensagens || []) add(!mensagens.some((m) => m.includes(t)), `o bot não envia mensagem com "${t}"`);
  if (esperado.semAvisos) add(!r.avisos.length, `sem avisos${r.avisos.length ? ` (${r.avisos.length})` : ''}`);
  return itens;
}

function relatorioConversa(r, { cabecalho, raiz, resolver } = {}) {
  const l = [];
  if (cabecalho) l.push(cabecalho, '');
  for (const p of r.passos) {
    l.push(`${p.n}. ${p.titulo}`);
    for (const e of p.eventos) {
      if (e.tipo === 'mensagem') {
        const linhas = String(e.texto).split('\n');
        l.push(`   bot: ${linhas[0]}`, ...linhas.slice(1).map((x) => `        ${x}`));
        (e.opcoes || []).forEach((o) => l.push(`        [${o}]`));
      } else if (e.tipo === 'entrada') l.push(`   você: ${JSON.stringify(e.resposta)}${e.variavel ? `  → ${e.variavel}` : ''}`);
      else if (e.tipo === 'acao') l.push(`   ${e.erro ? '✗' : e.pulada ? '·' : '⚙'} ${e.titulo} (${e.acao})${e.pulada ? ' pulada' : ''}: ${e.erro ? `ERRO ${e.erro}; ` : ''}${e.detalhe}`);
      else if (e.tipo === 'saida') l.push(`   → ${e.titulo || e.para || '(sem destino)'}  (${e.como})`);
    }
  }
  l.push('', `Fim (${r.fim.motivo}): ${r.fim.texto}.`);
  const ausentes = RA.relatorioAusentes(r.recursosAusentes, { raiz, resolver });
  if (ausentes.length) l.push('', ...ausentes);
  const vars = Object.entries(r.variaveis);
  if (vars.length) { l.push('', 'Variáveis no fim:'); vars.forEach(([k, v]) => l.push(`  ${k} = ${JSON.stringify(v).length > 120 ? JSON.stringify(v).slice(0, 120) + '…' : JSON.stringify(v)}`)); }
  const contato = Object.entries(r.contato || {});
  if (contato.length) { l.push('', 'Contato (extras) no fim:'); contato.forEach(([k, v]) => l.push(`  ${k} = ${JSON.stringify(v)}`)); }
  if (r.avisos.length) { l.push('', 'Avisos:'); r.avisos.forEach((a) => l.push(`  ! ${a}`)); }
  return l.join('\n');
}

// Recursos para a simulação: pasta (formato do "recursos pull"), objeto { nome: valor } ou uma lista deles
// (vale o primeiro que tem o nome; num subbot, a pasta do bot e a do roteador).
function carregarRecursos(fonte, base = '.') {
  if (!fonte) return {};
  if (Array.isArray(fonte)) return Object.assign({}, ...fonte.map((f) => carregarRecursos(f, base)).reverse());
  if (typeof fonte === 'object') return { ...fonte };
  const r = {};
  for (const x of R.lerPasta(path.resolve(base, fonte)).locais) r[x.nome] = x.valor;
  return r;
}

const lerJson = (arq) => JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, ''));

// Respostas HTTP simuladas: arquivo com uma lista [{ titulo | uri, metodo?, status?, corpo? }] ou a própria lista.
function carregarHttp(fonte, base = '.') {
  if (!fonte) return [];
  const lista = Array.isArray(fonte) ? fonte : lerJson(path.resolve(base, fonte));
  if (!Array.isArray(lista)) throw new Error('o arquivo de respostas HTTP deve ter uma lista [{ "titulo" ou "uri", "status", "corpo" }]');
  lista.forEach((h, i) => { if (!h || typeof h !== 'object' || (h.titulo === undefined && h.uri === undefined)) throw new Error(`resposta HTTP ${i + 1} sem "titulo" nem "uri"`); });
  return lista;
}

// Os dados do contato, da configuração e os segredos fictícios de dois lugares; b vale mais que a.
const somarInformados = (a = {}, b = {}) => ({
  contato: { ...(a.contato || {}), ...(b.contato || {}), extras: { ...((a.contato || {}).extras || {}), ...((b.contato || {}).extras || {}) } },
  config: { ...(a.config || {}), ...(b.config || {}) }, segredos: { ...(a.segredos || {}), ...(b.segredos || {}) },
});

// Roteiros de antes da 0.4.1: a primeira resposta ia para a mensagem do bloco inicial. No Blip, o bloco
// inicial só espera a primeira mensagem do usuário (e o subbot gerar cria esse bloco, a "Abertura").
// Num fluxo assim, um roteiro antigo precisa de uma resposta a mais no começo: a abertura.
const ABERTURA = 'oi';

// O bloco inicial que só espera a primeira mensagem: sem mensagem, com entrada e sem saídas por condição
// (a resposta não muda o caminho). Devolve o título, ou null.
function raizQueSoEspera(fluxo) {
  const raiz = F.blocos(fluxo).map(([, b]) => b).find((b) => b.root);
  if (!raiz) return null;
  const acoes = raiz.$contentActions || [];
  if (acoes.some((c) => c.action && c.action.type === 'SendMessage')) return null;
  if (!acoes.some((c) => c.input && c.input.bypass === false)) return null;
  if ((raiz.$conditionOutputs || []).length) return null;
  return raiz.$title || raiz.id;
}

// Roteiro: um ou vários cenários de conversa, com o que se espera de cada um.
// Caminhos (fluxo, recursos, http, acoesGlobais) são relativos à pasta do roteiro. As ações globais valem se o
// roteiro (ou o cenário) as declara em "acoesGlobais" ou se o fluxo as traz no envelope; um arquivo ao lado do
// fluxo ou uma pasta preparada não entra sozinho aqui, porque o roteiro tem de dar o mesmo em qualquer máquina. recursosPadrao (pasta) vale quando o
// roteiro não tem "recursos" (o demanda check passa a pasta recursos/ da demanda); origemDoFluxo muda a
// dica da mensagem de erro quando nenhum fluxo foi informado; dicaRecursos, a dica quando falta um Recurso.
// texto: o conteúdo do roteiro, quando ainda não está no arquivo (o migrar confere a versão nova antes de
// gravar); os caminhos continuam relativos à pasta do arquivo.
function carregarRoteiro(arquivo, texto = null) {
  const r = texto === null ? lerJson(arquivo) : JSON.parse(String(texto).replace(/^\uFEFF/, ''));
  const base = path.dirname(path.resolve(arquivo));
  const cenarios = Array.isArray(r.cenarios) ? r.cenarios : [r];
  if (!cenarios.length) throw new Error(`${arquivo}: "cenarios" está vazio`);
  cenarios.forEach((c, i) => {
    if (c.respostas !== undefined && !Array.isArray(c.respostas)) throw new Error(`${arquivo}: cenário ${i + 1} tem "respostas" que não é lista`);
  });
  return { roteiro: r, base, cenarios };
}

// "abertura" no roteiro ou no cenário: um texto acrescenta essa resposta no começo; false nunca acrescenta.
// Sem ela, num fluxo cujo bloco inicial só espera a primeira mensagem, o cenário roda como está e com "oi"
// no começo, e vale o que passar (preferirAbertura: tenta primeiro com "oi"; o subbot gerar pede isso quando
// a especificação era de antes da 0.4.1). O cenário conta qual valeu em "abertura".
// texto: o roteiro como texto (ver carregarRoteiro); lido: o fluxo já aberto (F.abrir), no lugar do arquivo.
// aberturas: uma por cenário (um texto ou null, sem abertura), no lugar da escolha automática; aoCriarContexto:
// o da Conversa. O comparar-conversas usa os dois para rodar o mesmo roteiro igual em dois fluxos.
function relogioDoRoteiro(texto, padrao) {
  if (texto === undefined) return padrao;
  const base = Date.parse(texto);
  if (Number.isNaN(base)) throw new Error(`"agora" deve ser uma data e hora como 2026-01-31T22:00:00Z (veio ${JSON.stringify(texto)})`);
  const agora = () => new Date(base);
  return { agora, aoCriarContexto: relogioDosScripts(agora) };
}

// O aoCriarContexto que faz o Date dos scripts seguir o mesmo relógio.
function relogioDosScripts(agora) {
  return (ctx) => {
    ctx.__agora = () => agora().getTime();
    vm.runInContext(`(function (agora) {
      delete globalThis.__agora;
      var D = Date;
      Date = new Proxy(D, {
        construct: function (t, a, n) { return a.length ? Reflect.construct(t, a, n) : new D(agora()); },
        apply: function () { return new D(agora()).toString(); },
        get: function (t, k) { return k === 'now' ? function () { return agora(); } : t[k]; },
      });
    })(__agora);`, ctx);
  };
}

async function rodarRoteiro(arquivo, { fluxo: arqFluxo, maxPassos, recursosPadrao, origemDoFluxo = 'o fluxo no comando', dicaRecursos = DICA_RECURSOS_ROTEIRO, preferirAbertura = false, texto = null, lido: lidoPronto = null, aberturas = null, aoCriarContexto, agora, sorteio, semOcultar = false, regras } = {}) {
  const { roteiro, base, cenarios } = carregarRoteiro(arquivo, texto);
  const caminhoFluxo = lidoPronto ? arqFluxo || null : arqFluxo || (roteiro.fluxo && path.resolve(base, roteiro.fluxo));
  if (!caminhoFluxo && !lidoPronto) throw new Error(`${arquivo} não diz qual é o fluxo ("fluxo": "caminho.json"); informe ${origemDoFluxo}`);
  const lido = comAcoesGlobais(lidoPronto || F.lerFluxo(caminhoFluxo), roteiro.acoesGlobais, base);
  const fonteComum = roteiro.recursos !== undefined ? roteiro.recursos : recursosPadrao;
  const recursosComuns = carregarRecursos(fonteComum, base);
  // Com "recursos" no roteiro, a dica aponta para lá (vale para o comando e para o demanda check).
  const dica = typeof roteiro.recursos === 'string' && roteiro.recursos
    ? `ponha o Recurso em ${path.resolve(base, roteiro.recursos)}${path.sep}, a pasta de "recursos" do roteiro`
    : roteiro.recursos !== undefined ? 'informe o Recurso em "recursos" no roteiro' : dicaRecursos;
  const httpComum = carregarHttp(roteiro.http, base);
  const raiz = raizQueSoEspera(lido.fluxo);
  const saida = [];
  for (const [i, c] of cenarios.entries()) {
    const inicio = c.inicio || roteiro.inicio;
    const opcoes = {
      variaveis: { ...(roteiro.variaveis || {}), ...(c === roteiro ? {} : c.variaveis || {}) },
      recursos: { ...recursosComuns, ...(c === roteiro ? {} : carregarRecursos(c.recursos, base)) },
      http: [...(c === roteiro ? [] : carregarHttp(c.http, base)), ...httpComum],
      ...somarInformados(roteiro, c === roteiro ? {} : c),
      inicio,
      maxPassos: maxPassos || c.maxPassos || roteiro.maxPassos || MAX_PASSOS,
      dicaRecursos: dica,
      origemRecursos: { ...RA.origemDe([fonteComum, c === roteiro ? null : c.recursos], base), arquivo: caminhoFluxo, dica },
      aoCriarContexto, sorteio,
      // "agora": a data e a hora da conversa, em ISO, para um roteiro de "fora do horário" dar o mesmo todo dia.
      ...relogioDoRoteiro(c.agora || roteiro.agora, { agora, aoCriarContexto }),
      regras: c.regras ?? roteiro.regras ?? regras, // as do roteiro valem mais que as de quem chamou
      atendimento: c.atendimento || roteiro.atendimento, conferirTipo: !!(c.conferirTipo ?? roteiro.conferirTipo),
    };
    const doCenario = c === roteiro ? lido : comAcoesGlobais(lido, c.acoesGlobais, base);
    const respostas = (c.respostas || []).map(lerResposta);
    const rodar = async (abertura) => {
      const r = await simularConversa(doCenario, { ...opcoes, semOcultar: true, respostas: abertura === null ? respostas : [abertura, ...respostas] });
      const verificacoes = conferir(r, c.esperado || {}, { abertura: abertura === null ? null : raiz });
      return { abertura, resultado: r, verificacoes, ok: r.ok && verificacoes.every((v) => v.ok) };
    };
    const pedida = c !== roteiro && c.abertura !== undefined ? c.abertura : roteiro.abertura;
    let t;
    if (pedida !== undefined && pedida !== false && (typeof pedida !== 'string' || !pedida)) throw new Error(`${arquivo}: "abertura" deve ser um texto (a primeira mensagem do usuário) ou false`);
    if (typeof pedida === 'string') t = await rodar(pedida);
    else if (pedida === false || inicio || !raiz) t = await rodar(null);
    else if (aberturas) t = await rodar(aberturas[i]);
    else {
      const como = await rodar(null);
      const com = await rodar(ABERTURA);
      const ordem = preferirAbertura ? [com, como] : [como, com];
      // Se nenhum passa, fica o que falhou menos (o empate fica com o primeiro da ordem).
      const falhas = (x) => x.verificacoes.filter((v) => !v.ok).length + (x.resultado.ok ? 0 : 1);
      t = ordem.find((x) => x.ok) || (falhas(ordem[1]) < falhas(ordem[0]) ? ordem[1] : ordem[0]);
    }
    // A conferência usa os valores como são; o que sai daqui, não.
    if (!semOcultar) {
      const segredos = segredosDaConversa(t.resultado); const trocar = ocultador(segredos);
      t.resultado = ocultarNoResultado(t.resultado, segredos);
      SEGREDOS.set(t.resultado, segredos);
      t.verificacoes = t.verificacoes.map((v) => ({ ...v, texto: trocar(v.texto) }));
    }
    saida.push({
      nome: c.nome || `cenário ${i + 1}`, respostas: t.abertura === null ? respostas : [t.abertura, ...respostas],
      abertura: t.abertura, aberturaAutomatica: t.abertura !== null && typeof pedida !== 'string',
      resultado: t.resultado, verificacoes: t.verificacoes, ok: t.ok,
    });
  }
  return { fluxo: caminhoFluxo, cenarios: saida, ok: saida.every((x) => x.ok), cobertura: medirCobertura(lido, saida) };
}

// As respostas de um cenário rodado sem a que for senha ou token. O campo "respostas" fica como está no roteiro:
// a extensão o usa para repetir a conversa.
function respostasParaMostrar(c) { return c.respostas.map((r) => (typeof r === 'string' ? r : r.conteudo)).map(ocultador(segredosDaConversa(c.resultado))); }

// cobertura: false tira a linha da cobertura (quem mostra o relatório inteiro dela depois).
function relatorioRoteiro(rr, { resumo = false, cobertura = true } = {}) {
  const l = [];
  for (const c of rr.cenarios) {
    l.push(`${c.ok ? '✓' : '✗'} ${c.nome}  (respostas: ${respostasParaMostrar(c).map((x) => JSON.stringify(x)).join(', ') || 'nenhuma'})`);
    if (c.aberturaAutomatica) l.push(`    ! ${JSON.stringify(c.abertura)} acrescentado no começo (roteiro de antes da 0.4.1)`);
    if (!resumo) l.push('', ...relatorioConversa(c.resultado).split('\n').map((x) => (x ? `    ${x}` : x)), '');
    if (!c.resultado.ok) l.push(`    ✗ fim com problema (${c.resultado.fim.motivo}): ${c.resultado.fim.texto}`);
    c.verificacoes.forEach((v) => l.push(`    ${v.ok ? '✓' : '✗'} ${v.texto}`));
    if (resumo && c.resultado.avisos.length) l.push(`    ! ${c.resultado.avisos.length} aviso(s); rode sem --resumo para ver`);
    if (!resumo) l.push('');
  }
  const ok = rr.cenarios.filter((c) => c.ok).length;
  const comAbertura = rr.cenarios.filter((c) => c.aberturaAutomatica).length;
  l.push(`${resumo ? '\n' : ''}${ok} de ${rr.cenarios.length} cenário(s) ok · ${rr.cenarios.length - ok} com falha`);
  if (cobertura && rr.cobertura) l.push(resumoCobertura(rr.cobertura));
  if (comAbertura) l.push(`! ${comAbertura} cenário(s) escritos antes da 0.4.1: o bloco inicial só espera a primeira mensagem, e acrescentei "${ABERTURA}" no começo. Para tirar o aviso, ponha "${ABERTURA}" no começo de "respostas" ou "abertura": "${ABERTURA}" no roteiro.`);
  return l.join('\n');
}

module.exports = { COMPARACOES, ENVIA, relogioDosScripts, tempoDeEspera, ACOES_SIMULADAS, respostaHttp, itemHttp, conteudoHttp, modeloDaUri, somarInformados, simularConversa, comAcoesGlobais, segredosDaConversa, respostasParaMostrar, conferir, raizQueSoEspera, ABERTURA, relatorioConversa, acharBloco, carregarRecursos, carregarHttp, carregarRoteiro, rodarRoteiro, relatorioRoteiro, MOTIVOS_DE_ERRO, MAX_PASSOS };
