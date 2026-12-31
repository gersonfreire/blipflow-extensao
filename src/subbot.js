'use strict';
// Gerador de subbot: monta um fluxo novo do Builder a partir de uma especificação (subbot.json)
// que descreve os blocos pelo título, sem ids. Tudo offline; nada é enviado ao Blip.
//
// ATENÇÃO: blocos montados do zero ainda não foram abertos no Builder (ver docs/teste-no-dev.md).
// Com --modelo, as mensagens, entradas e ações copiam o formato de um fluxo real baixado com
// "pull"; sem modelo, usam os construtores de src/blocos.js. O relatório diz qual foi usado.
//
// Os ids saem do nome do subbot e do título de cada bloco, então gerar de novo a partir da mesma
// especificação dá o mesmo arquivo, e o diff entre duas gerações mostra só o que mudou.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const F = require('./flow');
const B = require('./blocos');
const { gerarMenu, semAcento } = require('./menu');
const { lintScript, JSON_PARSE } = require('./lint-script');
const S = require('./servicos');

const CHAVES_BLOCO = new Set(['titulo', 'mensagens', 'entrada', 'menu', 'opcoes', 'saidas', 'proximo', 'definir', 'registro', 'antes', 'depois', 'redirecionar']);
const CHAVES_SPEC = new Set(['nome', 'descricao', 'inicio', 'roteador', 'destinos', 'roteiro', 'blocos']);
// Destinos de saída do subbot (chave "destinos" e "redirecionar" de um bloco). "roteador" é o destino embutido.
const TIPOS_DESTINO = new Set(['servico', 'atendimento']);
const CHAVES_DESTINO = { servico: new Set(['tipo', 'servico', 'contexto', 'titulo']), atendimento: new Set(['tipo', 'fila', 'campo', 'servico', 'contexto', 'titulo']) };
const ROTEADOR = 'roteador';
const CHAVES_MENU = new Set(['nome', 'botao', 'opcoes', 'formato', 'secao', 'saida', 'arquivo']);
const FORMATOS = new Set(['texto', 'lista']);
const CHAVES_HTTP = new Set(['metodo', 'url', 'cabecalhos', 'corpo', 'status', 'resposta', 'titulo']);
const CHAVES_SCRIPT = new Set(['arquivo', 'codigo', 'entradas', 'saida', 'funcao', 'v2', 'titulo', 'protegido', 'seErro']);
// Valor que a saída de um script protegido recebe quando ele falha (ex.: resposta HTTP em HTML).
const SE_ERRO = 'erro';
const METODOS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
// Cabeçalhos que costumam levar segredo: com valor escrito direto, o segredo fica gravado no fluxo.
const CABECALHOS_SEGREDO = /^(authorization|x-api-key|api-key|apikey|x-access-token)$/i;
const SEM_VALOR = new Set(['exists', 'notExists']);
const tira = (s) => String(s == null ? '' : s).trim();
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const dinamico = (d) => /\{\{/.test(String(d));

// Id estável no formato de UUID (versão 4), derivado de um texto.
function idDe(texto) {
  const h = crypto.createHash('sha256').update(texto).digest('hex').split('');
  h[12] = '4';
  h[16] = '89ab'[parseInt(h[16], 16) % 4];
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

// O conteúdo das mensagens (ex.: o id de cada linha da lista) e os extras de eventos não são ids do Builder.
const NAO_RENOMEAR = new Set(['content', 'extras']);

// Troca todos os ids de um bloco por ids estáveis. Ids iguais continuam iguais entre si
// (a mensagem repete o id em settings.id e em $cardContent.document.id).
function idsEstaveis(no, semente, mapa = new Map(), cont = { n: 0 }) {
  if (Array.isArray(no)) return no.map((x) => idsEstaveis(x, semente, mapa, cont));
  if (!no || typeof no !== 'object') return no;
  const o = {};
  for (const k of Object.keys(no)) {
    if (NAO_RENOMEAR.has(k)) o[k] = no[k] && typeof no[k] === 'object' ? F.clonar(no[k]) : no[k];
    else if ((k === 'id' || k === '$id') && typeof no[k] === 'string') {
      if (!mapa.has(no[k])) mapa.set(no[k], idDe(`${semente}#${cont.n++}`));
      o[k] = mapa.get(no[k]);
    } else o[k] = idsEstaveis(no[k], semente, mapa, cont);
  }
  return o;
}

function lerSpec(caminho) {
  const bruto = fs.readFileSync(caminho, 'utf8').replace(/^\uFEFF/, '');
  let spec;
  try { spec = JSON.parse(bruto); } catch (e) { throw new Error(`${caminho} não é um JSON válido: ${e.message}`); }
  return { spec, base: path.dirname(path.resolve(caminho)) };
}

// ---------- moldes: de um fluxo real (--modelo) ou embutidos (src/blocos.js) ----------

function moldesDoModelo(fluxoModelo) {
  const achar = { texto: null, entrada: null, semEntrada: null, lista: null, acoes: {}, bloco: null };
  for (const [, b] of F.blocos(fluxoModelo || {})) {
    if (!achar.bloco && !b.root) achar.bloco = b;
    for (const c of b.$contentActions || []) {
      const s = c.action && c.action.settings;
      if (c.action && c.action.type === 'SendMessage' && s) {
        if (!achar.texto && s.type === 'text/plain' && typeof s.content === 'string') achar.texto = c;
        if (!achar.lista && s.type === 'application/json' && s.content && s.content.interactive && s.content.interactive.type === 'list') achar.lista = c;
      }
      if (c.input && c.input.bypass === false && !achar.entrada) achar.entrada = c;
      if (c.input && c.input.bypass === true && !achar.semEntrada) achar.semEntrada = c;
    }
    for (const a of F.acoes(b)) if (a.type && !achar.acoes[a.type]) achar.acoes[a.type] = a;
  }
  return achar;
}

function criarMoldes(fluxoModelo) {
  const m = moldesDoModelo(fluxoModelo);
  const origem = {};
  const marca = (nome, doModelo) => { origem[nome] = doModelo ? 'modelo' : 'embutido'; };

  const texto = (conteudo) => {
    marca('mensagem de texto', !!m.texto);
    if (!m.texto) return B.conteudo.texto(conteudo);
    const c = F.clonar(m.texto);
    c.action.settings.content = conteudo;
    if (c.action.$cardContent && c.action.$cardContent.document) c.action.$cardContent.document.content = conteudo;
    return c;
  };

  const lista = (corpo, menu) => {
    marca('lista do WhatsApp', !!m.lista);
    const interativo = {
      recipient_type: 'individual', type: 'interactive',
      interactive: { type: 'list', body: { text: corpo }, action: { button: menu.botao || 'Ver opções', sections: [{ title: menu.secao || 'Opções', rows: menu.linhas.map((l) => ({ id: l.id, title: l.titulo, description: l.descricao })) }] } },
    };
    if (m.lista) {
      const c = F.clonar(m.lista);
      c.action.settings.content = interativo;
      if (c.action.$cardContent && c.action.$cardContent.document) c.action.$cardContent.document.content = interativo;
      return c;
    }
    // Formato do Blip para lista do WhatsApp em SendMessage, a confirmar no Builder de um bot [DEV].
    const id = F.novoId();
    return { action: { $id: F.novoId(), $typeOfContent: 'json', type: 'SendMessage', settings: { id, type: 'application/json', content: interativo, metadata: {} }, $cardContent: { document: { id, type: 'application/json', content: interativo }, editable: true, deletable: true, position: 'left' } }, $invalid: false };
  };

  const entrada = (variavel) => {
    marca('entrada do usuário', !!m.entrada);
    if (!m.entrada) return B.conteudo.entrada({ variavel });
    const c = F.clonar(m.entrada);
    if (variavel) c.input.variable = variavel; else delete c.input.variable;
    delete c.input.validation;
    if (c.input.$cardContent && c.input.$cardContent.document) c.input.$cardContent.document.content = variavel || 'entrada';
    return c;
  };

  const semEntrada = () => {
    marca('bloco sem entrada', !!m.semEntrada);
    return m.semEntrada ? F.clonar(m.semEntrada) : B.conteudo.semEntrada();
  };

  // A ação embutida é a referência dos campos; do modelo vem o envelope (as chaves fora de settings).
  const acao = (embutida) => {
    const t = m.acoes[embutida.type];
    marca(`ação ${embutida.type}`, !!t);
    if (!t) return embutida;
    const c = F.clonar(t);
    for (const k of Object.keys(embutida)) c[k] = embutida[k];
    c.conditions = [];
    return c;
  };

  // Chaves do bloco que o gerador não preenche (ex.: $tags) vêm do modelo, com valor vazio.
  const completarBloco = (novo) => {
    if (!m.bloco) return novo;
    const o = {};
    for (const k of Object.keys(m.bloco)) {
      if (k in novo) o[k] = novo[k];
      else if (Array.isArray(m.bloco[k])) o[k] = [];
      else if (typeof m.bloco[k] === 'boolean') o[k] = false;
    }
    for (const k of Object.keys(novo)) if (!(k in o)) o[k] = novo[k];
    return o;
  };

  return { texto, lista, entrada, semEntrada, acao, completarBloco, origem };
}

// ---------- conferência da especificação ----------

// O menu pode ser o caminho de um menu.json, o próprio objeto, ou { "arquivo": caminho, ...chaves que
// valem por cima do arquivo } (por exemplo, para usar um menu.json existente no formato lista).
function carregarMenu(def, base, erro) {
  let menu = def.menu;
  const extra = menu && typeof menu === 'object' && !Array.isArray(menu) && typeof menu.arquivo === 'string' ? menu : null;
  const caminho = typeof menu === 'string' ? menu : extra ? extra.arquivo : null;
  if (caminho) {
    const arq = path.resolve(base, caminho);
    if (!fs.existsSync(arq)) { erro(`menu ${caminho} não existe (procurado em ${arq})`); return null; }
    try { menu = { ...JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, '')), ...(extra || {}), arquivo: caminho }; } catch (e) { erro(`menu ${caminho} não é um JSON válido: ${e.message}`); return null; }
  }
  if (!menu || typeof menu !== 'object' || !Array.isArray(menu.opcoes) || !menu.opcoes.length) { erro('"menu" precisa de "opcoes" (ou do caminho de um menu.json)'); return null; }
  for (const k of Object.keys(menu)) if (!CHAVES_MENU.has(k)) erro(`menu: chave desconhecida "${k}" (válidas: ${[...CHAVES_MENU].join(', ')})`);
  const formato = menu.formato || 'texto';
  if (!FORMATOS.has(formato)) erro(`menu: formato "${formato}" desconhecido (use texto ou lista)`);
  const montado = gerarMenu(menu);
  montado.problemas.forEach((p) => erro(`menu: ${p}`));
  return { ...menu, formato, ...montado };
}

function condicoesDe(quando, erro) {
  const lista = Array.isArray(quando) ? quando : [quando];
  if (!quando || !lista.length) { erro('saída sem "quando"'); return []; }
  return lista.map((q) => {
    if (!q || typeof q !== 'object') { erro('condição de saída precisa ser um objeto'); return null; }
    const comparacao = q.comparacao || 'equals';
    const valores = q.valores === undefined ? (q.valor === undefined ? [] : [q.valor]) : [].concat(q.valores);
    if (q.origem !== 'entrada' && !q.variavel) erro('condição sem "variavel" (ou use "origem": "entrada")');
    if (!SEM_VALOR.has(comparacao) && !valores.length) erro(`condição ${q.variavel || 'entrada'} ${comparacao} sem "valores"`);
    const c = { source: q.origem === 'entrada' ? 'input' : 'context', comparison: comparacao, values: valores.map(String) };
    if (q.variavel) c.variable = q.variavel;
    return c;
  }).filter(Boolean);
}

// Ações "antes" (ao entrar no bloco) e "depois" (ao sair): chamadas HTTP e scripts.
// Cada item é { "http": {...} } ou { "script": {...} }.
function acoesDe(lista, onde, { base, erro, aviso, moldes, respostasHttp, protegidos }) {
  if (lista === undefined) return [];
  if (!Array.isArray(lista)) { erro(`"${onde}" precisa ser uma lista de ações ({ "http": … } ou { "script": … })`); return []; }
  const saida = [];
  lista.forEach((item, i) => {
    const qual = `${onde} ${i + 1}`;
    const tipos = item && typeof item === 'object' && !Array.isArray(item) ? Object.keys(item) : [];
    if (tipos.length !== 1 || !['http', 'script'].includes(tipos[0])) { erro(`${qual}: cada ação é { "http": … } ou { "script": … }`); return; }
    const def = item[tipos[0]];
    if (!def || typeof def !== 'object' || Array.isArray(def)) { erro(`${qual}: "${tipos[0]}" precisa ser um objeto`); return; }
    const a = tipos[0] === 'http' ? acaoHttp(def, qual, erro, aviso) : acaoScript(def, qual, base, erro, aviso, { respostasHttp, protegidos });
    if (a) saida.push(moldes.acao(a));
  });
  return saida;
}

function acaoHttp(def, qual, erro, aviso) {
  let ok = true;
  const falha = (m) => { erro(`${qual}: ${m}`); ok = false; };
  for (const k of Object.keys(def)) if (!CHAVES_HTTP.has(k)) falha(`http: chave desconhecida "${k}" (válidas: ${[...CHAVES_HTTP].join(', ')})`);
  const metodo = String(def.metodo || 'GET').toUpperCase();
  if (!METODOS.has(metodo)) falha(`http: método "${def.metodo}" desconhecido (use ${[...METODOS].join(', ')})`);
  if (!tira(def.url)) falha('http: falta "url"');
  else if (!/^https?:\/\//i.test(tira(def.url)) && !/^\{\{/.test(tira(def.url))) falha(`http: "url" precisa começar com http:// ou https:// (ou com uma variável): "${tira(def.url)}"`);
  if (!def.status && !def.resposta) falha('http: informe "status" e/ou "resposta" (as variáveis que guardam o código e o corpo da resposta)');
  const cab = def.cabecalhos === undefined ? {} : def.cabecalhos;
  if (!cab || typeof cab !== 'object' || Array.isArray(cab)) falha('http: "cabecalhos" precisa ser um objeto { "Nome": "valor" }');
  const headers = {};
  for (const [k, v] of Object.entries(cab || {})) {
    headers[k] = String(v);
    if (CABECALHOS_SEGREDO.test(k) && !dinamico(v)) aviso(`${qual}: o cabeçalho "${k}" tem valor escrito direto e fica gravado no fluxo; prefira um Recurso, como {{resource.tokenApi}}`);
  }
  let body;
  if (def.corpo !== undefined) {
    if (metodo === 'GET') falha('http: GET não leva "corpo"');
    if (typeof def.corpo === 'string') body = def.corpo;
    else {
      body = JSON.stringify(def.corpo);
      if (!Object.keys(headers).some((k) => /^content-type$/i.test(k))) headers['Content-Type'] = 'application/json';
    }
  }
  if (!ok) return null;
  const titulo = tira(def.titulo) || `[${metodo}] ${def.resposta || def.status}`;
  return B.acoes.http({ metodo, uri: tira(def.url), headers, body, statusVar: def.status || undefined, bodyVar: def.resposta || undefined }, titulo);
}

// Variáveis que guardam o corpo de alguma resposta HTTP da especificação ("resposta" das ações http).
function respostasHttpDe(spec) {
  const nomes = new Set();
  for (const d of spec.blocos || []) {
    for (const lista of [d && d.antes, d && d.depois]) {
      if (!Array.isArray(lista)) continue;
      for (const item of lista) if (item && item.http && typeof item.http === 'object' && tira(item.http.resposta)) nomes.add(tira(item.http.resposta));
    }
  }
  return nomes;
}

// Valores que alguma saída da especificação compara com cada variável: { variavel: Set(valores) }.
function valoresComparados(spec) {
  const mapa = new Map();
  for (const d of spec.blocos || []) {
    for (const s of [].concat((d && d.saidas) || [])) {
      for (const q of [].concat((s && s.quando) || [])) {
        if (!q || !q.variavel) continue;
        const v = tira(q.variavel);
        if (!mapa.has(v)) mapa.set(v, new Set());
        [].concat(q.valores || []).forEach((x) => mapa.get(v).add(String(x)));
      }
    }
  }
  return mapa;
}

// Envolve o script num try/catch: se ele falhar (por exemplo, no JSON.parse de uma resposta de erro
// em HTML), a saída recebe seErro e a conversa segue. O código original fica intacto dentro de uma
// função anônima, e a função de entrada continua com o mesmo nome (o Builder chama "run").
function protegerScript(fonte, { funcao, entradas, v2, seErro }) {
  let interna = `${funcao}Original`;
  for (let n = 2; new RegExp(`\\b${interna.replace(/[$]/g, '\\$')}\\b`).test(fonte); n++) interna = `${funcao}Original${n}`;
  const params = entradas.map((_, i) => `p${i + 1}`).join(', ');
  return [
    `// Leitura protegida: o código abaixo roda dentro de um try/catch. Se ele falhar (por exemplo,`,
    `// com uma resposta de erro em HTML), a variável de saída recebe ${JSON.stringify(seErro)} e a conversa segue.`,
    `var ${interna} = (function () {`,
    fonte.replace(/\s+$/, ''),
    `return ${funcao};`,
    '})();',
    '',
    `${v2 ? 'async ' : ''}function ${funcao}(${params}) {`,
    '  try {',
    `    return ${v2 ? 'await ' : ''}${interna}(${params});`,
    '  } catch (e) {',
    `    return ${JSON.stringify(seErro)};`,
    '  }',
    '}',
    '',
  ].join('\n');
}

function acaoScript(def, qual, base, erro, aviso, { respostasHttp = new Set(), protegidos = [] } = {}) {
  let ok = true;
  const falha = (m) => { erro(`${qual}: ${m}`); ok = false; };
  for (const k of Object.keys(def)) if (!CHAVES_SCRIPT.has(k)) falha(`script: chave desconhecida "${k}" (válidas: ${[...CHAVES_SCRIPT].join(', ')})`);
  let fonte = null;
  if ((def.arquivo === undefined) === (def.codigo === undefined)) falha('script: use "arquivo" ou "codigo" (um dos dois)');
  else if (def.arquivo !== undefined) {
    const arq = path.resolve(base, String(def.arquivo));
    if (!fs.existsSync(arq)) falha(`script: ${def.arquivo} não existe (procurado em ${arq})`);
    else fonte = fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, '');
  } else fonte = [].concat(def.codigo).map(String).join('\n');
  const entradas = def.entradas === undefined ? [] : def.entradas;
  if (!Array.isArray(entradas) || entradas.some((e) => typeof e !== 'string' || !e.trim())) falha('script: "entradas" precisa ser uma lista de nomes de variável');
  if (!tira(def.saida)) falha('script: falta "saida" (a variável que recebe o retorno)');
  const funcao = tira(def.funcao) || 'run';
  const v2 = def.v2 === true;
  if (def.protegido !== undefined && typeof def.protegido !== 'boolean') falha('script: "protegido" precisa ser true ou false');
  if (def.seErro !== undefined && (typeof def.seErro !== 'string' || !def.seErro.trim())) falha('script: "seErro" precisa ser um texto (o valor da saída quando o script falha)');
  const seErro = typeof def.seErro === 'string' && def.seErro.trim() ? def.seErro.trim() : SE_ERRO;
  let protegido = false;
  if (fonte !== null && ok) {
    // Protege quando pedido ("protegido": true) ou, sem a chave, quando o script lê a resposta de
    // uma chamada HTTP da especificação e faz JSON.parse fora de try/catch.
    const leResposta = entradas.some((e) => respostasHttp.has(tira(e)));
    const original = lintScript(fonte, { funcao, v2 }).achados;
    const parseSemTry = original.some((x) => x.regra === JSON_PARSE.id);
    // Sem a função de entrada não há o que proteger: o lint abaixo acusa o erro.
    const semFuncao = original.some((x) => x.regra === 'funcao');
    protegido = !semFuncao && (def.protegido === true || (def.protegido === undefined && leResposta && parseSemTry));
    if (def.seErro !== undefined && !protegido) aviso(`${qual}: "seErro" sem efeito, o script não foi protegido (use "protegido": true)`);
  }
  if (fonte !== null) {
    // As linhas acusadas são as do arquivo do script; o aviso de JSON.parse sai quando a leitura é protegida.
    const lint = lintScript(fonte, { funcao, v2 });
    if (protegido) lint.achados = lint.achados.filter((x) => x.regra !== JSON_PARSE.id);
    lint.achados.filter((x) => x.nivel === 'erro').forEach((x) => falha(`script${def.arquivo ? ` ${def.arquivo}` : ''}, linha ${x.linha}: ${x.msg}`));
    lint.achados.filter((x) => x.nivel === 'aviso').forEach((x) => aviso(`${qual}: script${def.arquivo ? ` ${def.arquivo}` : ''}, linha ${x.linha}: ${x.msg}`));
  }
  if (!ok) return null;
  const titulo = tira(def.titulo) || `Calcular ${tira(def.saida)}`;
  if (protegido) fonte = protegerScript(fonte, { funcao, entradas, v2, seErro });
  const a = B.acoes.script({ fonte, entradas, saida: tira(def.saida), funcao }, titulo);
  if (v2) a.type = 'ExecuteScriptV2';
  if (protegido) protegidos.push({ qual, acao: titulo, saida: tira(def.saida), seErro });
  return a;
}

// ---------- destinos de saída ----------

// Confere um destino ({ "tipo": "servico" | "atendimento", … }) e devolve a forma normalizada, ou null.
function conferirDestino(def, onde, erro) {
  if (!def || typeof def !== 'object' || Array.isArray(def)) { erro(`${onde}: o destino precisa ser um objeto { "tipo": "servico" | "atendimento", … }`); return null; }
  const tipo = tira(def.tipo);
  if (!TIPOS_DESTINO.has(tipo)) { erro(`${onde}: "tipo" ${def.tipo === undefined ? 'faltando' : `"${def.tipo}" desconhecido`} (use ${[...TIPOS_DESTINO].join(' ou ')}; para voltar ao roteador, use "redirecionar": true)`); return null; }
  let ok = true;
  const falha = (m) => { erro(`${onde}: ${m}`); ok = false; };
  for (const k of Object.keys(def)) if (!CHAVES_DESTINO[tipo].has(k)) falha(`chave desconhecida "${k}" num destino ${tipo} (válidas: ${[...CHAVES_DESTINO[tipo]].join(', ')})`);
  for (const k of ['servico', 'contexto', 'titulo', 'fila', 'campo']) if (def[k] !== undefined && (typeof def[k] !== 'string' || !def[k].trim())) falha(`"${k}" precisa ser um texto`);
  if (tipo === 'servico' && def.servico === undefined) falha('falta "servico" (o nome do serviço no roteador, como aparece em Serviços)');
  if (tipo === 'atendimento' && def.fila === undefined) falha('falta "fila" (a fila de atendimento humano)');
  if (def.campo !== undefined && typeof def.campo === 'string' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(def.campo.trim())) falha(`"campo" precisa ser um nome de variável (letras, números e _): "${def.campo}"`);
  if (!ok) return null;
  const d = { tipo };
  for (const k of ['servico', 'contexto', 'titulo', 'fila', 'campo']) if (def[k] !== undefined) d[k] = def[k].trim();
  return d;
}

// Os destinos declarados no topo da especificação: Map(nome → destino normalizado).
function destinosDe(spec, erro) {
  const mapa = new Map();
  if (spec.destinos === undefined) return mapa;
  if (!spec.destinos || typeof spec.destinos !== 'object' || Array.isArray(spec.destinos)) { erro('"destinos" precisa ser um objeto { "nome": { "tipo": … } }'); return mapa; }
  for (const [nome, def] of Object.entries(spec.destinos)) {
    if (!tira(nome)) { erro('"destinos": nome vazio'); continue; }
    if (tira(nome) === ROTEADOR) { erro(`"destinos": "${ROTEADOR}" é o destino embutido (a chave "roteador" do topo); dê outro nome`); continue; }
    const d = conferirDestino(def, `destino "${nome}"`, erro);
    if (d) mapa.set(tira(nome), { ...d, nome: tira(nome) });
  }
  return mapa;
}

// Ações de saída de um destino: Redirect (roteador e serviço); no atendimento, antes do Redirect,
// a fila vai para uma variável do contexto e para os extras do contato (as regras do Desk leem o contato).
function acoesDoDestino(d, roteador, moldes) {
  if (d.tipo === ROTEADOR) return [moldes.acao(B.acoes.redirect(roteador.endereco || undefined, roteador.contexto || undefined, roteador.titulo || 'Voltar ao roteador'))];
  const acoes = [];
  let endereco = d.servico; let contexto = d.contexto;
  if (d.tipo === 'atendimento') {
    const campo = d.campo || 'fila';
    acoes.push(moldes.acao(B.acoes.setVariable(campo, d.fila, `Fila: ${d.fila}`)));
    acoes.push(moldes.acao(B.acoes.definirContato({ [campo]: d.fila }, `Contato: ${campo} = ${d.fila}`)));
    // Sem "servico", o atendimento é feito pelo roteador: volta para lá, com o contexto do roteador.
    if (!endereco) { endereco = roteador.endereco || undefined; if (contexto === undefined) contexto = roteador.contexto || undefined; }
  }
  const titulo = d.titulo || (d.tipo === 'atendimento' ? `Atendimento humano: ${d.fila}` : `Ir para ${d.servico}`);
  acoes.push(moldes.acao(d.tipo === 'servico' || d.servico ? B.acoes.redirectServico(endereco, contexto, titulo) : B.acoes.redirect(endereco, contexto, titulo)));
  return acoes;
}

function descreverDestino(d) {
  if (d.tipo === ROTEADOR) return 'volta ao roteador';
  if (d.tipo === 'servico') return `vai para o serviço "${d.servico}"`;
  return `vai para o atendimento humano, fila "${d.fila}"${d.servico ? `, pelo serviço "${d.servico}"` : ', pelo roteador'}`;
}

// ---------- bloco inicial com mensagens (especificações de antes da 0.4.1) ----------

// O Blip não envia a mensagem do bloco inicial a um usuário novo e o Builder recusa publicar um bloco
// inicial que não espera entrada. Uma especificação antiga, com "mensagens" ou "menu" no bloco inicial,
// ganha um bloco inicial novo, que só espera a primeira mensagem e segue para o bloco antigo, que
// continua com o mesmo título (e o mesmo id): quem volta a ele recebe as mensagens e o menu de sempre.
// Devolve a especificação (cópia, se mudou) e { bloco, abertura } quando migrou.
const ABERTURA = 'Abertura';
function migrarInicio(spec) {
  if (!spec || !Array.isArray(spec.blocos) || !spec.blocos.length) return { spec, migracao: null };
  const inicio = tira(spec.inicio) || tira(spec.blocos[0] && spec.blocos[0].titulo);
  const def = spec.blocos.find((d) => d && tira(d.titulo) === inicio);
  if (!def) return { spec, migracao: null };
  const temMensagens = [].concat(def.mensagens || []).length > 0;
  if (!temMensagens && def.menu === undefined) return { spec, migracao: null };
  const usados = new Set(spec.blocos.map((d) => tira(d && d.titulo)));
  let abertura = ABERTURA;
  for (let n = 2; usados.has(abertura) || abertura === 'Exceções'; n++) abertura = `${ABERTURA} (${n})`;
  const nova = { ...spec, inicio: abertura, blocos: [{ titulo: abertura, proximo: inicio }, ...spec.blocos] };
  return { spec: nova, migracao: { bloco: inicio, abertura } };
}

// ---------- geração ----------

// servicos: lista dos serviços do roteador para conferir os destinos (caminho de arquivo, lista de nomes,
// ou false para não conferir). Sem ela, usa servicos-roteador.json da pasta base, se existir.
function gerarSubbot(spec, { base = process.cwd(), modelo = null, servicos } = {}) {
  const erros = [];
  const avisos = [];
  if (!spec || typeof spec !== 'object' || !Array.isArray(spec.blocos) || !spec.blocos.length) {
    return { erros: ['a especificação precisa de "blocos", uma lista com pelo menos um bloco'], avisos, fluxo: null, origem: {}, protegidos: [], destinos: [] };
  }
  for (const k of Object.keys(spec)) if (!CHAVES_SPEC.has(k)) erros.push(`chave desconhecida "${k}" na especificação (válidas: ${[...CHAVES_SPEC].join(', ')})`);
  // Antes de tudo: bloco inicial com mensagens ou menu (especificação de antes da 0.4.1) ganha a abertura.
  const migrado = migrarInicio(spec);
  const migracao = migrado.migracao;
  if (migracao) {
    spec = migrado.spec;
    avisos.push(`"${migracao.bloco}": o bloco inicial tem mensagens ou menu, que o Blip não envia a um usuário novo; criei o bloco inicial "${migracao.abertura}", que espera a primeira mensagem (por exemplo "oi") e segue para "${migracao.bloco}". Para não ver este aviso, ponha esse bloco na especificação e aponte "inicio" para ele`);
  }
  const semente = tira(spec.nome) || 'subbot';
  const titulos = new Map();
  spec.blocos.forEach((d, i) => {
    const t = tira(d && d.titulo);
    if (!t) erros.push(`bloco ${i + 1}: sem "titulo"`);
    else if (titulos.has(t)) erros.push(`título repetido: "${t}"`);
    else titulos.set(t, idDe(`${semente}|bloco|${t}`));
  });
  const inicio = tira(spec.inicio) || tira(spec.blocos[0] && spec.blocos[0].titulo);
  if (spec.inicio !== undefined && !titulos.has(inicio)) erros.push(`"inicio" aponta para um bloco que não existe ("${inicio}")`);

  const destino = (para, onde, erro) => {
    if (para === undefined || para === null) return null;
    const t = tira(para);
    if (t === 'fallback' || dinamico(t)) return t;
    if (!titulos.has(t)) { erro(`${onde} aponta para um bloco que não existe ("${t}")`); return null; }
    return titulos.get(t);
  };

  const moldes = criarMoldes(modelo);
  const respostasHttp = respostasHttpDe(spec);
  const comparados = valoresComparados(spec);
  const protegidos = [];
  const roteador = spec.roteador || {};
  const destinos = destinosDe(spec, (m) => erros.push(m));
  let lista = null;
  try { lista = S.servicosPara({ servicos, base }); } catch (e) { erros.push(e.message); }
  const origemLista = lista && lista.arquivo ? path.basename(lista.arquivo) : null;
  const usados = new Set();
  const saidasDoSubbot = []; // { bloco, destino } para o relatório
  const fluxo = {};
  const ligacoes = new Map(); // título → títulos de destino (para posicionar)
  let conn = 0;

  for (const def of spec.blocos) {
    const titulo = tira(def && def.titulo);
    if (!titulo) continue;
    const erro = (m) => erros.push(`"${titulo}": ${m}`);
    for (const k of Object.keys(def)) if (!CHAVES_BLOCO.has(k)) erro(`chave desconhecida "${k}" (válidas: ${[...CHAVES_BLOCO].join(', ')})`);
    const mensagens = [].concat(def.mensagens || []).map(String);
    const menu = def.menu !== undefined ? carregarMenu(def, base, erro) : null;
    if (def.menu !== undefined && !def.entrada) erro('bloco com "menu" precisa de "entrada" (a variável que guarda a resposta)');
    if (def.opcoes !== undefined && def.menu === undefined) erro('"opcoes" só vale junto com "menu"');
    if (def.redirecionar && def.proximo !== undefined) erro('"redirecionar" e "proximo" juntos: depois do redirecionamento a conversa sai do subbot');
    // "redirecionar": true (roteador), o nome de um destino de "destinos", ou um destino escrito no próprio bloco.
    let saiPara = null;
    if (def.redirecionar !== undefined && def.redirecionar !== false) {
      const r = def.redirecionar;
      if (r === true || tira(r) === ROTEADOR) saiPara = { tipo: ROTEADOR };
      else if (typeof r === 'string') {
        if (destinos.has(tira(r))) { saiPara = destinos.get(tira(r)); usados.add(tira(r)); } else erro(`"redirecionar" aponta para um destino que não existe ("${tira(r)}"; declarados: ${[ROTEADOR, ...destinos.keys()].join(', ')})`);
      } else if (r && typeof r === 'object' && !Array.isArray(r)) saiPara = conferirDestino(r, '"redirecionar"', erro);
      else erro('"redirecionar" precisa ser true, o nome de um destino de "destinos" ou um destino { "tipo": … }');
    }
    const vai = [];

    // O Blip não envia a mensagem do bloco inicial a um usuário novo: ele só espera a primeira resposta
    // (mensagens e menu no bloco inicial já foram para um bloco depois dele, em migrarInicio).
    const ehInicio = titulo === inicio;

    // Conteúdo: mensagens, menu (texto numerado ou lista) e entrada.
    const conteudo = [];
    let textos = mensagens;
    if (menu && menu.formato === 'texto') textos = textos.length ? [...textos.slice(0, -1), `${textos[textos.length - 1]}\n${menu.textMenu}`] : [menu.textMenu];
    if (menu && menu.formato === 'lista') {
      const corpo = textos.length ? textos[textos.length - 1] : 'Escolha uma opção';
      textos.slice(0, -1).forEach((t) => conteudo.push(moldes.texto(t)));
      conteudo.push(moldes.lista(corpo, menu));
    } else textos.forEach((t) => conteudo.push(moldes.texto(t)));
    // Um bloco sem mensagem que faz uma chamada ou um script em "antes" é um passo de decisão, não um esquecimento.
    if (!ehInicio && !conteudo.length && !def.entrada && !(Array.isArray(def.antes) && def.antes.length)) avisos.push(`"${titulo}": bloco sem mensagem e sem entrada`);
    // O bloco inicial sempre espera entrada: o Builder recusa publicar sem isso.
    conteudo.push(def.entrada || ehInicio ? moldes.entrada(def.entrada ? String(def.entrada) : undefined) : moldes.semEntrada());

    // Ações de entrada: definir variáveis, registrar evento e as ações de "antes" (HTTP e scripts).
    const aoEntrar = [];
    if (def.definir !== undefined) {
      if (!def.definir || typeof def.definir !== 'object' || Array.isArray(def.definir)) erro('"definir" precisa ser um objeto { "variavel": "valor" }');
      else for (const [k, v] of Object.entries(def.definir)) aoEntrar.push(moldes.acao(B.acoes.setVariable(k, typeof v === 'string' ? v : JSON.stringify(v))));
    }
    if (def.registro !== undefined) {
      const r = def.registro || {};
      if (!r.categoria || !r.acao) erro('"registro" precisa de "categoria" e "acao"');
      else aoEntrar.push(moldes.acao(B.acoes.trackEvent(r.categoria, r.acao, r.extras || {})));
    }
    const doBloco = [];
    const ctxAcoes = { base, erro, aviso: (m) => avisos.push(`"${titulo}": ${m}`), moldes, respostasHttp, protegidos: doBloco };
    aoEntrar.push(...acoesDe(def.antes, 'antes', ctxAcoes));

    // Ações de saída: normalizar a resposta do menu, as ações de "depois" e redirecionar ao roteador.
    const aoSair = [];
    const saidas = [];
    if (menu) {
      const varOpcao = menu.saida || `${def.entrada}Opcao`;
      const regras = menu.regex.map((r, i) => (menu.formato === 'lista'
        ? { ...r, pattern: r.pattern.replace(/^\^\(/, `^(${escapar(semAcento(menu.linhas[i].id))}|`) } : r));
      const fonte = [
        `// Normaliza a resposta de "${titulo}".`,
        `// Entrada: ${def.entrada}. Saída: ${menu.opcoes.map((o) => o.valor).join(' | ')} | invalida.`,
        'function run(resposta) {',
        `  var regras = ${JSON.stringify(regras)};`,
        "  var texto = String(resposta || '').trim().toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');",
        '  var achada = regras.filter(function (r) { return new RegExp(r.pattern, r.flags).test(texto); })[0];',
        "  return achada ? achada.value : 'invalida';",
        '}',
        '',
      ].join('\n');
      aoSair.push(moldes.acao(B.acoes.script({ fonte, entradas: [String(def.entrada)], saida: varOpcao }, 'Normalizar opção')));
      const opcoes = def.opcoes || {};
      if (typeof opcoes !== 'object' || Array.isArray(opcoes)) erro('"opcoes" precisa ser um objeto { "valor": "título do bloco" }');
      const valores = menu.opcoes.map((o) => o.valor);
      for (const k of Object.keys(opcoes)) if (!valores.includes(k)) erro(`"opcoes" tem "${k}", que não é valor do menu (valores: ${valores.join(', ')})`);
      for (const v of valores) {
        if (!(v in opcoes)) { erro(`a opção "${v}" do menu não tem destino em "opcoes"`); continue; }
        const para = destino(opcoes[v], `a opção "${v}"`, erro);
        if (para) { saidas.push({ para, condicoes: [{ variable: varOpcao, comparison: 'equals', values: [v] }] }); vai.push(tira(opcoes[v])); }
      }
      if (def.proximo === undefined) avisos.push(`"${titulo}": menu sem "proximo"; uma opção inválida vai para o tratamento de exceções`);
    }
    for (const [i, s] of [].concat(def.saidas || []).entries()) {
      const para = destino(s && s.para, `a saída ${i + 1}`, erro);
      const condicoes = condicoesDe(s && s.quando, (m) => erro(`saída ${i + 1}: ${m}`));
      if (para) { saidas.push({ para, condicoes }); vai.push(tira(s.para)); }
    }
    aoSair.push(...acoesDe(def.depois, 'depois', ctxAcoes));
    for (const p of doBloco) {
      protegidos.push({ bloco: titulo, acao: p.acao, saida: p.saida, seErro: p.seErro });
      const vals = comparados.get(p.saida);
      if (!vals || !vals.has(p.seErro)) avisos.push(`"${titulo}": ${p.qual}: o script protegido grava "${p.seErro}" em ${p.saida} quando falha, mas nenhuma saída compara ${p.saida} com "${p.seErro}"`);
    }
    if (saiPara) {
      aoSair.push(...acoesDoDestino(saiPara, roteador, moldes));
      const saida = { bloco: titulo, destino: saiPara.nome || null, tipo: saiPara.tipo, servico: saiPara.servico || null, descricao: descreverDestino(saiPara) };
      // Com a lista de serviços do roteador, o nome do serviço é conferido nela (e não pede conferência no DEV).
      const conferido = Boolean(lista && saiPara.servico);
      if (conferido) {
        const c = S.conferirServico(saiPara.servico, lista.servicos);
        saida.noRoteador = c.ok;
        if (!c.ok) { if (c.sugestao) saida.sugestao = c.sugestao; avisos.push(S.mensagemServico(titulo, saiPara.servico, c, origemLista)); }
      }
      saidasDoSubbot.push(saida);
      if (!saidas.length) {
        if (saiPara.tipo === ROTEADOR) avisos.push(`"${titulo}": redireciona ao roteador; confira no roteiro do DEV para onde a conversa volta`);
        else if (saiPara.tipo === 'servico') { if (!conferido) avisos.push(`"${titulo}": confira no roteador do DEV que o serviço "${saiPara.servico}" existe e recebe a conversa`); }
        else avisos.push(`"${titulo}": confira no DEV que ${saiPara.servico ? `o serviço "${saiPara.servico}"` : 'o roteador'} leva a conversa ao atendimento humano e que a regra do Desk lê o extra "${saiPara.campo || 'fila'}" do contato`);
      }
    }
    const padrao = def.proximo === undefined ? 'fallback' : destino(def.proximo, '"proximo"', erro) || 'fallback';
    if (def.proximo !== undefined) vai.push(tira(def.proximo));
    if (!saiPara && !saidas.length && def.proximo === undefined && !def.entrada) avisos.push(`"${titulo}": sem saída; a conversa termina no tratamento de exceções`);

    const id = titulos.get(titulo);
    let bloco = B.novoBloco({ titulo, id, aoEntrar, aoSair, saidas, padrao });
    bloco.$contentActions = conteudo;
    bloco = idsEstaveis(bloco, `${semente}|${titulo}`);
    bloco.id = id;
    (bloco.$conditionOutputs || []).forEach((o) => { o.$connId = `con_${++conn}`; });
    if (titulo === inicio) bloco.root = true;
    fluxo[id] = moldes.completarBloco(bloco);
    ligacoes.set(titulo, vai);
  }

  for (const nome of destinos.keys()) if (!usados.has(nome)) avisos.push(`destino "${nome}" declarado e não usado em nenhum "redirecionar"`);
  if (erros.length) return { erros, avisos, fluxo: null, origem: moldes.origem, protegidos: [], destinos: [], migracao };
  posicionar(fluxo, inicio, ligacoes, titulos);
  // "fallback" é o id do bloco "Exceções" do Blip: com saída para ele, o bloco precisa existir.
  if (titulos.has(inicio) && F.blocos(fluxo).some(([, b]) => b.$defaultOutput.stateId === 'fallback' || b.$conditionOutputs.some((o) => o.stateId === 'fallback'))) {
    const titulo = titulos.has('Exceções') ? 'Exceções (padrão)' : 'Exceções';
    let bloco = B.novoBloco({ titulo, id: 'fallback', padrao: titulos.get(inicio), posicao: { left: '40px', top: '280px' } /* embaixo do início, na primeira coluna */ });
    bloco.$contentActions = [moldes.semEntrada()];
    bloco = idsEstaveis(bloco, `${semente}|fallback`);
    bloco.id = 'fallback';
    fluxo.fallback = moldes.completarBloco(bloco);
  }
  const servicosRoteador = lista ? { arquivo: lista.arquivo, roteador: lista.roteador, data: lista.data, total: lista.servicos.length } : null;
  return { erros, avisos, fluxo, origem: moldes.origem, inicio, protegidos, destinos: saidasDoSubbot, servicosRoteador, migracao };
}

// Colunas pela distância a partir do início; blocos não alcançados ficam numa coluna à direita.
function posicionar(fluxo, inicio, ligacoes, titulos) {
  const coluna = new Map([[inicio, 0]]);
  const fila = [inicio];
  while (fila.length) {
    const t = fila.shift();
    for (const d of ligacoes.get(t) || []) if (titulos.has(d) && !coluna.has(d)) { coluna.set(d, coluna.get(t) + 1); fila.push(d); }
  }
  const ultima = Math.max(0, ...coluna.values()) + 1;
  const linhas = new Map();
  for (const t of titulos.keys()) {
    const c = coluna.has(t) ? coluna.get(t) : ultima;
    const l = linhas.get(c) || 0; linhas.set(c, l + 1);
    fluxo[titulos.get(t)].$position = { left: `${40 + c * 360}px`, top: `${40 + l * 240}px` };
  }
}

module.exports = { gerarSubbot, lerSpec, idDe, migrarInicio };
