'use strict';
// O que a conversa simulada usa e não se baixa do bot: as respostas das requisições HTTP, as variáveis que vêm de
// fora, os dados do contato, config.* e secret.*. O preparar-conversa monta dois arquivos a partir do fluxo, e a
// pessoa completa com valores fictícios:
//
//   respostas-http.json   [{ titulo, metodo, uri?, pendente, falhar?, status, corpo }], o formato do --http.
//                         "pendente": true: ainda não é resposta, e conta como falta. "falhar": true: a requisição
//                         falha na conversa, e o que está em status e corpo continua guardado.
//                         uri (o endereço como está no fluxo) só entra quando há duas requisições de mesmo título.
//   valores.json          { variaveis, contato: { name, identity, …, extras }, config, segredos }. Um texto vazio
//                         conta como falta; null é "vazio de propósito".
//
// O que já está nos arquivos nunca é trocado: montar de novo só acrescenta, no fim, o que o fluxo passou a usar. O
// que ele não usa mais é apontado, e fica. Nada aqui fala com o Blip nem lê dado de uma pessoa real.
const fs = require('fs');
const path = require('path');
const F = require('./flow');
const V = require('./variaveis');
const DEF = require('./definicoes');
const C = require('./conversa');
const S = require('./segredos');
const M = require('./migrar');
const { pessoaisNoTexto } = require('./cenario');
const { semTrecho } = require('./recursos');

const HTTP = 'respostas-http.json';
const VALORES = 'valores.json';
const SECOES = ['variaveis', 'contato', 'config', 'segredos'];
const MAX_ITENS = 50; // {{pedido@itens@0@nome}} vira uma lista; um número maior que este é nome de campo

// O contato fictício. O nome e a identidade entram sempre; os outros, se o fluxo os usa.
const CONTATO = { name: 'Pessoa Teste', identity: 'contato-teste' };
const DO_CONTATO = { email: 'pessoa@exemplo.com.br', phonenumber: '11900000001', cellphonenumber: '11900000001', city: 'Cidade Teste', address: 'Rua Exemplo, 100', culture: 'pt-BR', timezone: '-3', source: 'WhatsApp' };
const DESTINO = 'roteador-ficticio';

const tira = (s) => String(s == null ? '' : s).trim();
const ehObjeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const tem = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const acoesDo = (b) => ['$enteringCustomActions', '$leavingCustomActions'].flatMap((k) => (b && b[k]) || []).filter((a) => a && typeof a === 'object');
const blocosCom = (lido) => [...F.blocos(lido.fluxo).map(([, b]) => ({ b, onde: { bloco: tira(b.$title), blocoId: b.id } })), ...(lido.globais ? [{ b: lido.globais, onde: { bloco: 'Ações globais', blocoId: null } }] : [])];

// ---- o que o fluxo usa ----

// ['situacao', 'itens@0@nome'] → { situacao: '', itens: [{ nome: '' }] }
function esqueleto(campos) {
  const r = {};
  for (const c of campos) {
    const partes = c.split('@').map((x) => x.trim()).filter(Boolean);
    let no = r;
    partes.forEach((p, i) => {
      if (i === partes.length - 1) { if (!tem(no, p)) no[p] = ''; } else { if (!ehObjeto(no[p])) no[p] = {}; no = no[p]; }
    });
  }
  const listas = (v) => {
    if (!ehObjeto(v)) return v;
    const ks = Object.keys(v);
    if (ks.length && ks.every((k) => /^\d+$/.test(k) && Number(k) < MAX_ITENS)) return Array.from({ length: Math.max(...ks.map(Number)) + 1 }, (_, i) => (tem(v, String(i)) ? listas(v[i]) : ''));
    return Object.fromEntries(ks.map((k) => [k, listas(v[k])]));
  };
  return listas(r);
}

const nomesDe = (lido) => DEF.nomesDoFluxo(lido.fluxo, lido.globais, { comGlobais: true });
const usosDe = (nomes, v) => nomes.lidas.filter((u) => u.nome === v);
const camposDe = (usos) => [...new Set(usos.map((u) => u.campo).filter((c) => c && !c.includes('{{')))];
const semPrefixo = (v) => tira(v).replace(/^context\./i, '');

// As requisições do fluxo e das ações globais, uma por título, método e endereço:
// [{ titulo, metodo, uri (sem segredo), repetida (outra tem o mesmo título e método), usos, campos (os do corpo que
// o fluxo lê), scripts (os que recebem o corpo inteiro), semCorpo (não guarda o corpo) }].
function requisicoesDoFluxo(lido, nomes = nomesDe(lido)) {
  const m = new Map();
  for (const { b, onde } of blocosCom(lido)) {
    for (const a of acoesDo(b)) {
      if (a.type !== 'ProcessHttp') continue;
      const s = a.settings || {}; const titulo = a.$title || a.type; const metodo = s.method || 'GET'; const uri = C.modeloDaUri(s.uri);
      const chave = JSON.stringify([tira(titulo), metodo.toUpperCase(), uri]);
      if (!m.has(chave)) m.set(chave, { titulo, metodo, uri, bruta: String(s.uri || ''), usos: [], corpos: new Set() });
      const r = m.get(chave);
      if (!r.usos.some((u) => u.blocoId === onde.blocoId)) r.usos.push({ ...onde, acao: titulo });
      if (s.responseBodyVariable) r.corpos.add(semPrefixo(s.responseBodyVariable));
    }
  }
  const lista = [...m.values()];
  return lista.map(({ corpos, ...r }) => {
    const usos = [...corpos].flatMap((v) => usosDe(nomes, v));
    return {
      ...r, repetida: lista.some((x) => x.uri !== r.uri && tira(x.titulo) === tira(r.titulo) && x.metodo.toUpperCase() === r.metodo.toUpperCase()),
      campos: camposDe(usos), scripts: [...new Set(usos.filter((u) => !u.campo && u.acao && u.caminho.includes('inputVariables')).map((u) => u.acao))], semCorpo: !corpos.size,
    };
  });
}

// Tudo o que pede uma resposta informada, na ordem do fluxo: as requisições, os comandos, os conteúdos que vêm de uma
// requisição e os scripts que chamam request. [{ tipo: 'requisicao' | 'comando' | 'conteudo' | 'script', titulo, metodo, uri, blocos }].
function chamadasDoFluxo(lido) {
  const TIPOS = { ProcessHttp: 'requisicao', ProcessCommand: 'comando', SendMessageFromHttp: 'conteudo', ExecuteScript: 'script', ExecuteScriptV2: 'script' };
  const m = new Map();
  for (const { b, onde } of blocosCom(lido)) {
    for (const a of [...acoesDo(b), ...(b.$contentActions || []).map((c) => c && c.action).filter(Boolean)]) {
      const tipo = TIPOS[a.type]; const s = a.settings || {};
      if (!tipo || (tipo === 'script' && !(a.type === 'ExecuteScriptV2' && /(?<![.\w$])request\s*\./.test(s.source || '')))) continue;
      const r = { tipo, titulo: a.$title || a.type, metodo: tipo === 'conteudo' ? 'GET' : String(s.method || 'GET').toUpperCase(), uri: tipo === 'script' ? '' : C.modeloDaUri(s.uri) };
      const chave = JSON.stringify(r);
      if (!m.has(chave)) m.set(chave, { ...r, blocos: [] });
      if (!m.get(chave).blocos.includes(onde.bloco)) m.get(chave).blocos.push(onde.bloco);
    }
  }
  return [...m.values()];
}

const itemNovo = (r) => ({ titulo: r.titulo, metodo: r.metodo, ...(r.repetida ? { uri: r.uri } : {}), pendente: true, status: 200, ...(r.semCorpo ? {} : { corpo: esqueleto(r.campos) }) });

// As variáveis, os dados do contato, a configuração e os segredos que o fluxo lê, já no formato do valores.json.
// externas: os nomes de variaveis-externas.json.
function valoresDoFluxo(lido, externas = [], nomes = nomesDe(lido)) {
  const r = { variaveis: {}, contato: { ...CONTATO, extras: {} }, config: {}, segredos: {} };
  const valorDe = (usos, vazio = '') => { const c = camposDe(usos); return c.length ? esqueleto(c) : vazio; };
  for (const a of DEF.variaveisSemDefinicao(nomes, [])) {
    // Um nome quase igual ao de outra variável costuma ser erro de digitação: a lista pede para corrigir.
    if (!a.sugestao || externas.includes(a.nome)) r.variaveis[a.nome] = valorDe(usosDe(nomes, a.nome));
  }
  for (const nome of DEF.DO_ROTEADOR) {
    const usos = usosDe(nomes, nome);
    if (usos.length && !nomes.gravadas.has(nome)) r.variaveis[nome] = { ...valorDe(usos, {}), destination: DESTINO };
  }
  const gravados = contatoGravado(lido);
  for (const nome of new Set(nomes.outros.map((u) => u.nome))) {
    const usos = nomes.outros.filter((u) => u.nome === nome); const { origem } = usos[0];
    if (origem === 'config') r.config[nome] = valorDe(usos);
    else if (origem === 'secret') r.segredos[nome] = S.VALOR_FICTICIO;
    else {
      const extra = /^contact\.extras\.(.+)$/i.exec(nome); const dado = /^contact\.([^.]+)$/i.exec(nome);
      if (extra) { if (!gravados.has(`extras.${extra[1]}`)) r.contato.extras[extra[1]] = valorDe(usos); } else if (dado && !/^extras$/i.test(dado[1]) && !Object.keys(r.contato).some((k) => k.toLowerCase() === dado[1].toLowerCase()) && !gravados.has(dado[1].toLowerCase())) r.contato[dado[1]] = DO_CONTATO[dado[1].toLowerCase()] || '';
    }
  }
  return r;
}

// O que as ações "Definir contato" gravam: { 'extras.plano', 'email' }.
function contatoGravado(lido) {
  const l = new Set();
  for (const { b } of blocosCom(lido)) for (const a of acoesDo(b)) if (a.type === 'MergeContact') {
    Object.keys((a.settings || {}).extras || {}).forEach((k) => l.add(`extras.${k}`));
    Object.entries(a.settings || {}).forEach(([k, v]) => { if (k !== 'extras' && typeof v === 'string') l.add(k.toLowerCase()); });
  }
  return l;
}

// ---- escrever sem mudar o que já existe ----

const recuoEm = (texto, pos) => /^[ \t]*/.exec(texto.slice(texto.lastIndexOf('\n', pos - 1) + 1))[0];

// O texto com um item a mais no fim da lista, ou um membro a mais no fim do objeto, que está em caminho.
function acrescentar(texto, caminho, valor, chave = null) {
  const no = M.noEm(M.mapear(texto), caminho); const eol = M.eolDe(texto);
  const partes = no.tipo === 'lista' ? no.itens.map((x) => [x.inicio, x.fim]) : no.membros.map((x) => [x.inicioChave, x.no.fim]);
  const escrito = (recuo) => `${chave === null ? '' : `${JSON.stringify(chave)}: `}${JSON.stringify(valor, null, 2).replace(/\n/g, eol + recuo)}`;
  if (!partes.length) {
    const fora = recuoEm(texto, no.inicio); const dentro = `${fora}  `; const [abre, fecha] = no.tipo === 'lista' ? '[]' : '{}';
    return `${texto.slice(0, no.inicio)}${abre}${eol}${dentro}${escrito(dentro)}${eol}${fora}${fecha}${texto.slice(no.fim)}`;
  }
  const [inicio, fim] = partes[partes.length - 1]; const recuo = M.recuoDaLinha(texto, inicio);
  return `${texto.slice(0, fim)},${recuo === null ? ` ${escrito(recuoEm(texto, inicio))}` : `${eol}${recuo}${escrito(recuo)}`}${texto.slice(fim)}`;
}

// Lê um dos arquivos. { existe, texto, dados, problema }: com problema, dados é null e o arquivo não é tocado.
function lerArquivo(pasta, nome) {
  const arq = path.join(pasta, nome);
  let texto; try { texto = fs.readFileSync(arq, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { existe: false, texto: null, dados: null, problema: null } : { existe: true, texto: null, dados: null, problema: `${nome} não pôde ser lido: ${e.code || 'erro de leitura'}` }; }
  let dados;
  try { dados = JSON.parse(M.semBom(texto)); } catch (e) { return { existe: true, texto, dados: null, problema: `${nome} não é um JSON válido${semTrecho(e.message)}; ficou como está, e nada dele entrou na conversa` }; }
  const certo = nome === HTTP ? Array.isArray(dados) : ehObjeto(dados);
  return certo ? { existe: true, texto, dados, problema: null } : { existe: true, texto, dados: null, problema: `${nome} deve ter ${nome === HTTP ? 'uma lista [ … ]' : 'um objeto { … }'}; ficou como está, e nada dele entrou na conversa` };
}

// O endereço tem de casar antes do título sozinho: um item com os dois vem primeiro.
const ordenar = (lista) => { const comOsDois = (h) => h.titulo !== undefined && h.uri !== undefined; return [...lista.filter(comOsDois), ...lista.filter((h) => !comOsDois(h))]; };
const ehItem = (h) => ehObjeto(h) && (typeof h.titulo === 'string' || typeof h.uri === 'string');
const pedidoDe = (r) => ({ titulo: r.titulo, metodo: r.metodo, uri: r.bruta === undefined ? r.uri : r.bruta, modelo: r.uri });

// Os dois textos com o que falta acrescentado. Não grava. Devolve { http: { texto, novos }, valores: { texto, novos }, problemas };
// texto null: o arquivo não precisa existir, ou não dá para mexer nele.
function montar(lido, { pasta, externas = [] }) {
  const nomes = nomesDe(lido); const problemas = [];
  const h = lerArquivo(pasta, HTTP); const v = lerArquivo(pasta, VALORES);
  const requisicoes = requisicoesDoFluxo(lido, nomes);
  const r = { http: { texto: h.texto, novos: [] }, valores: { texto: v.texto, novos: [] }, problemas };
  if (h.problema) { problemas.push(h.problema); r.http.texto = null; } else if (h.existe || requisicoes.length) {
    let texto = h.existe ? h.texto : '[]\n'; const lista = h.existe ? h.dados.filter(ehItem) : [];
    // Um item sem endereço continua valendo para a primeira requisição do título; as outras ganham o seu.
    const donos = new Map();
    for (const q of requisicoes) {
      const achado = C.itemHttp(ordenar(lista), pedidoDe(q));
      const generico = achado && achado.uri === undefined && q.repetida;
      if (achado && !(generico && donos.has(achado))) { if (generico) donos.set(achado, q); continue; }
      const novo = itemNovo(q); lista.push(novo); texto = acrescentar(texto, [], novo); r.http.novos.push(tira(q.titulo));
    }
    r.http.texto = texto;
  }
  if (v.problema) { problemas.push(v.problema); r.valores.texto = null; } else {
    const quer = valoresDoFluxo(lido, externas, nomes);
    if (!v.existe) { r.valores.texto = `${JSON.stringify(quer, null, 2)}\n`; r.valores.novos = nomesDosValores(quer); } else {
      let texto = v.texto;
      const somar = (atual, novo, caminho) => {
        for (const [k, x] of Object.entries(novo)) {
          if (!tem(atual, k)) { texto = acrescentar(texto, caminho, x, k); r.valores.novos.push(...(caminho.length ? [nomeDoValor([...caminho, k])] : nomesDosValores({ [k]: x }))); } else if (ehObjeto(atual[k]) && ehObjeto(x)) somar(atual[k], x, [...caminho, k]);
        }
      };
      somar(v.dados, quer, []);
      r.valores.texto = texto;
    }
  }
  return r;
}

// Como a lista chama o que está num caminho do valores.json: ['contato', 'extras', 'plano'] → "contact.extras.plano".
const nomeDoValor = ([secao, ...resto]) => [...({ contato: ['contact'], config: ['config'], segredos: ['secret'] }[secao] || []), ...resto].join('.');
const nomesDosValores = (v) => SECOES.flatMap((s) => Object.keys(v[s] || {}).filter((k) => !(s === 'contato' && k === 'extras')).map((k) => nomeDoValor([s, k]))).concat(Object.keys((v.contato || {}).extras || {}).map((k) => nomeDoValor(['contato', 'extras', k])));

// Monta ou completa os dois arquivos numa pasta. destino: onde gravar (padrão: a própria pasta).
// Devolve { criados: [arquivo], acrescentados: { arquivo: [nome] }, problemas }.
function completarInformados(lido, { pasta, destino = pasta, externas } = {}) {
  const m = montar(lido, { pasta, externas }); const r = { criados: [], acrescentados: {}, problemas: m.problemas };
  for (const [nome, x] of [[HTTP, m.http], [VALORES, m.valores]]) {
    const existe = fs.existsSync(path.join(pasta, nome));
    if (x.texto === null || (existe && !x.novos.length)) continue;
    fs.writeFileSync(path.join(destino, nome), x.texto, 'utf8');
    if (!existe) r.criados.push(nome); else r.acrescentados[nome] = x.novos;
  }
  return r;
}

// ---- usar na conversa ----

// Os campos vazios de um valor: '' → [''], { a: '', b: 1 } → ['a']. null é vazio de propósito: não conta.
function vazios(v, caminho = '') {
  if (v === '') return [caminho];
  if (!v || typeof v !== 'object') return [];
  return Object.entries(v).flatMap(([k, x]) => vazios(x, caminho ? `${caminho}@${k}` : k));
}
// O valor sem os campos vazios; undefined quando não sobra nada.
function cheio(v) {
  if (v === '' || v === null || v === undefined) return undefined;
  if (typeof v !== 'object') return v;
  if (Array.isArray(v)) { const l = v.map(cheio); return l.some((x) => x !== undefined) ? l.map((x) => (x === undefined ? null : x)) : undefined; }
  const l = Object.entries(v).map(([k, x]) => [k, cheio(x)]).filter(([, x]) => x !== undefined);
  return l.length ? Object.fromEntries(l) : undefined;
}
const limpo = (o) => Object.fromEntries(Object.entries(ehObjeto(o) ? o : {}).map(([k, v]) => [k, cheio(v)]).filter(([, v]) => v !== undefined));

// O que os dois arquivos de uma pasta preparada dão à conversa: { http, variaveis, contato, config, segredos } (só o que
// está preenchido; http com os pendentes, que não valem como resposta), bruto (como está nos arquivos), existe e problemas.
function lerInformados(pasta) {
  const h = lerArquivo(pasta, HTTP); const v = lerArquivo(pasta, VALORES); const problemas = [h.problema, v.problema].filter(Boolean);
  const http = h.dados || []; const errados = http.map((x, i) => (ehItem(x) ? 0 : i + 1)).filter(Boolean);
  if (errados.length) problemas.push(`${HTTP}: ${errados.length === 1 ? 'o item' : 'os itens'} ${errados.join(', ')} não ${errados.length === 1 ? 'diz' : 'dizem'} o "titulo" da requisição e ${errados.length === 1 ? 'ficou' : 'ficaram'} de fora`);
  const valores = {};
  for (const s of SECOES) {
    const x = v.dados ? v.dados[s] : undefined;
    if (x !== undefined && !ehObjeto(x)) problemas.push(`${VALORES}: "${s}" deve ser um objeto { … } e ficou de fora`);
    valores[s] = ehObjeto(x) ? x : {};
  }
  const { extras, ...dados } = valores.contato;
  return {
    http: ordenar(http.filter(ehItem)), variaveis: limpo(valores.variaveis), contato: { ...limpo(dados), extras: limpo(extras) }, config: limpo(valores.config), segredos: limpo(valores.segredos),
    bruto: { http, valores }, existe: { http: h.existe, valores: v.existe }, problemas,
  };
}

// ---- conferir o que a pessoa escreveu ----

// O que não devia estar num valor fictício: ['CPF', 'senha ou token']. Só o tipo, nunca o valor.
function dadosReais(valor, nome = null) {
  const l = new Set();
  S.folhas(valor, nome, (s) => pessoaisNoTexto(s).forEach((a) => l.add(a.tipo)));
  if (S.segredosDe(valor, nome).length) l.add('o que parece senha ou token');
  return [...l];
}
const juntar = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}` : l[0] || '');
const AVISO_REAL = 'Use um valor fictício: estes arquivos são só para a simulação. Ao salvar um cenário, isso não vai para o roteiro';

// Os itens com problema de um dos arquivos (o texto do editor, salvo ou não): [{ nivel: 'erro' | 'aviso' | 'info', msg, caminho }].
function conferirTexto(texto, arquivo) {
  let d; try { d = JSON.parse(M.semBom(texto)); } catch { return []; } // o editor já mostra o erro do JSON
  const l = []; const add = (nivel, msg, caminho) => l.push({ nivel, msg, caminho });
  const reais = (v, nome, caminho) => { const x = dadosReais(v, nome); if (x.length) add('aviso', `Tem ${juntar(x)}. ${AVISO_REAL}.`, caminho); };
  if (arquivo === HTTP) {
    if (!Array.isArray(d)) return [{ nivel: 'erro', msg: 'O arquivo deve ter uma lista [ … ], com um item por requisição.', caminho: [] }];
    d.forEach((h, i) => {
      if (!ehItem(h)) { add('erro', 'O item precisa do "titulo" da requisição no fluxo.', [i]); return; }
      if (h.pendente === true && h.falhar !== true) add('info', 'Ainda não vale na conversa: complete o corpo e apague "pendente" (ou troque por false).', [i, 'pendente']);
      const repetido = d.findIndex((x) => ehItem(x) && x.titulo === h.titulo && x.uri === h.uri && String(x.metodo || '').toUpperCase() === String(h.metodo || '').toUpperCase());
      if (repetido < i) add('aviso', `Repete o item ${repetido + 1}; só o primeiro vale.`, [i, h.titulo === undefined ? 'uri' : 'titulo']);
      reais(h.corpo, null, [i, 'corpo']);
      if (Array.isArray(h.sequencia)) h.sequencia.forEach((x, n) => reais(x && x.corpo, null, [i, 'sequencia', n, 'corpo']));
    });
    return l;
  }
  if (!ehObjeto(d)) return [{ nivel: 'erro', msg: 'O arquivo deve ter um objeto { … }.', caminho: [] }];
  const andar = (o, caminho) => {
    if (!ehObjeto(o)) { if (o !== undefined) add('erro', `"${caminho[caminho.length - 1]}" deve ser um objeto { … }.`, caminho); return; }
    for (const [k, v] of Object.entries(o)) {
      const c = [...caminho, k];
      if (caminho[0] === 'contato' && caminho.length === 1 && k === 'extras') { andar(v, c); continue; }
      const falta = vazios(v);
      if (falta.length) add('info', falta[0] === '' ? 'Vazio: conta como falta. Se é para ficar vazio mesmo, use null.' : `Falta ${juntar(falta.map((x) => `"${x}"`))}.`, c);
      if (caminho[0] === 'segredos' && typeof v === 'string' && v && v !== S.VALOR_FICTICIO) add('info', 'A simulação só precisa de um valor qualquer aqui. Nunca ponha o segredo verdadeiro.', c);
      else reais(v, k, c);
    }
  };
  SECOES.forEach((s) => andar(d[s], [s]));
  return l;
}

// Itens que o fluxo não usa mais, e os que têm dado real: { semUso: [{ arquivo, nome }], reais: [{ arquivo, nome, tipos }] }.
function conferirUso(lido, informados, externas = []) {
  const nomes = nomesDe(lido); const requisicoes = requisicoesDoFluxo(lido, nomes); const semUso = []; const reais = [];
  const real = (arquivo, nome, valor, chave) => { const tipos = dadosReais(valor, chave); if (tipos.length) reais.push({ arquivo, nome, tipos }); };
  for (const h of informados.bruto.http.filter(ehItem)) {
    const doTitulo = requisicoes.filter((r) => h.titulo === undefined || (tira(r.titulo) === tira(h.titulo) && (!h.metodo || h.metodo.toUpperCase() === r.metodo.toUpperCase())));
    // Um endereço já com os valores (sem {{…}}) só se confere com a conversa rodando.
    const usado = doTitulo.some((r) => h.uri === undefined || h.uri === r.uri || !h.uri.includes('{{'));
    const nome = tira(h.titulo || h.uri);
    if (!usado) semUso.push({ arquivo: HTTP, nome }); real(HTTP, nome, h.corpo, null);
  }
  const lidos = new Set([...nomes.lidas.map((u) => u.nome), ...externas, ...nomes.outros.map((u) => ({ config: 'config.', secret: 'secret.' }[u.origem] || '') + u.nome).map((n) => (/^contact\./i.test(n) ? n.toLowerCase() : n))]);
  const conferir = (o, prefixo) => Object.entries(o || {}).forEach(([k, v]) => {
    if (prefixo === 'contato' && k === 'extras') { conferir(v, 'contato.extras'); return; }
    const nome = nomeDoValor([...prefixo.split('.'), k]); const usado = prefixo.startsWith('contato') ? lidos.has(nome.toLowerCase()) || lidos.has('contact.extras') || tem(CONTATO, k) : lidos.has(nome);
    if (!usado) semUso.push({ arquivo: VALORES, nome });
    if (prefixo !== 'segredos') real(VALORES, nome, v, k);
  });
  SECOES.forEach((s) => conferir(informados.bruto.valores[s], s));
  return { semUso, reais };
}

// ---- responder agora ----

// O que a pessoa digitou como corpo: um JSON vira objeto ou lista; o resto fica como texto.
function lerCorpo(texto) {
  const t = String(texto == null ? '' : texto);
  if (/^\s*[[{]/.test(t)) return JSON.parse(t);
  return t;
}

// A lista de respostas com a escolha para uma requisição. requisicao: a do evento da conversa ({ titulo, metodo, uri }).
// escolha: { status, corpo } ou { falhar: true | false }. Devolve { lista, indice, item, novo }, sem mudar a original.
function escolherResposta(lista, requisicao, escolha) {
  const validos = lista.filter(ehItem);
  const achado = C.itemHttp(ordenar(validos), pedidoDe(requisicao)); const indice = achado ? lista.indexOf(achado) : lista.length;
  const doTitulo = validos.some((h) => tira(h.titulo) === tira(requisicao.titulo));
  const { falhar, ...base } = achado || { titulo: requisicao.titulo, metodo: requisicao.metodo, ...(doTitulo ? { uri: requisicao.uri } : {}), ...('falhar' in escolha ? { pendente: true } : {}) };
  let item;
  if ('falhar' in escolha) item = { ...base, ...(escolha.falhar ? { falhar: true } : {}) };
  else { const { pendente, sequencia, ...resto } = base; item = { ...resto, status: escolha.status, corpo: escolha.corpo }; }
  const nova = [...lista]; nova[indice] = item;
  return { lista: nova, indice, item, novo: !achado };
}

// Guarda a escolha no respostas-http.json de uma pasta preparada, sem mexer no resto do arquivo.
// Devolve { arquivo, indice, item, avisos }.
function guardarResposta(pasta, requisicao, escolha) {
  const a = lerArquivo(pasta, HTTP); const arquivo = path.join(pasta, HTTP);
  if (a.problema) throw new Error(`${a.problema.split(';')[0]}; corrija o arquivo e tente de novo`);
  const antes = a.existe ? a.texto : '[]\n';
  const e = escolherResposta(a.dados || [], requisicao, escolha);
  let texto;
  if (e.novo) texto = acrescentar(antes, [], e.item);
  else {
    const no = M.noEm(M.mapear(antes), [e.indice]); const recuo = recuoEm(antes, no.inicio);
    texto = antes.slice(0, no.inicio) + JSON.stringify(e.item, null, 2).replace(/\n/g, M.eolDe(antes) + recuo) + antes.slice(no.fim);
  }
  if (!M.igual(JSON.parse(M.semBom(texto)), e.lista)) throw new Error(`${HTTP} não ficou como o esperado; nada foi mudado (avise quem mantém o blipflow)`);
  fs.writeFileSync(arquivo, texto, 'utf8');
  return { arquivo, indice: e.indice, item: e.item, avisos: avisosDaResposta(escolha) };
}
const avisosDaResposta = (escolha) => { const x = 'corpo' in escolha ? dadosReais(escolha.corpo) : []; return x.length ? [`a resposta tem ${juntar(x)}. ${AVISO_REAL}`] : []; };

module.exports = {
  chamadasDoFluxo,
  HTTP, VALORES, SECOES, DESTINO, acoesDo, blocosCom, juntar, requisicoesDoFluxo, valoresDoFluxo, contatoGravado, esqueleto, completarInformados, lerInformados, vazios, limpo,
  conferirTexto, conferirUso, nomeDoValor, lerCorpo, escolherResposta, guardarResposta, avisosDaResposta, itemNovo,
};
