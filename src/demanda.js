'use strict';
// Verificador de uma demanda: confere os artefatos (Recursos, scripts, menus) contra os requisitos
// escritos a partir da especificação. O que conferir fica no demanda.json da pasta (declarativo);
// os valores esperados ficam no requisitos.json, separados dos Recursos.
// Formato: docs/referencia/demanda-json.md. Modelo: examples/demanda-modelo/.
// Os roteiros de conversa ("conversas") rodam no simulador offline (src/conversa.js), que é assíncrono:
// por isso checarDemanda devolve uma promessa.
const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');
const { gerarMenu } = require('./menu');
const { lintScript } = require('./lint-script');
const { executar } = require('./sandbox');
const { rodarRoteiro } = require('./conversa');
const { indexar, localizar, linhaColuna, iniciosDeLinha } = require('./posicao');

const ARQUIVO = 'demanda.json';
const lerJson = (c) => JSON.parse(fs.readFileSync(c, 'utf8'));
const mostrar = (v) => { const s = v === undefined ? 'undefined' : JSON.stringify(v); return s.length > 120 ? `${s.slice(0, 117)}...` : s; };

const CHAVES = {
  topo: ['demanda', 'titulo', 'requisitos', 'recursos', 'scripts', 'menus', 'conversas', 'lint', 'pendencias'],
  recurso: ['descricao', 'valor', 'esperado', 'comparar', 'nivel'],
  script: ['arquivo', 'funcao', 'v2', 'saida', 'casos'],
  caso: ['descricao', 'args', 'esperado', 'confere', 'saida', 'pendente', 'paraCada'],
  menu: ['arquivo', 'ordem', 'respostas'],
  conversa: ['roteiro', 'fluxo', 'nivel'],
};
const COMPARAR = ['igual', 'conjunto', 'contem', 'chaves'];

// Caminho com pontos: "a.b.0.c". Também lê propriedades como "lista.length".
function noCaminho(obj, caminho, onde) {
  if (caminho === undefined || caminho === '') return obj;
  let atual = obj;
  for (const parte of String(caminho).split('.')) {
    if (atual === null || atual === undefined || !(parte in Object(atual))) throw new Error(`${onde}: caminho "${caminho}" não existe`);
    atual = atual[parte];
  }
  return atual;
}

// Onde está cada achado: { arquivo, linha, coluna }, com o arquivo relativo à pasta da demanda e sempre com "/".
// onde: o arquivo e, num JSON, o caminho do valor ou, em outro arquivo, a linha. Sem onde, o demanda.json.
// Num JSON quebrado, a posição é a do erro de sintaxe.
function localizador(dir) {
  const lidos = {};
  const abrir = (arquivo) => {
    if (arquivo in lidos) return lidos[arquivo];
    let texto; let r = null;
    try { texto = fs.readFileSync(path.resolve(dir, arquivo), 'utf8'); } catch { return (lidos[arquivo] = null); }
    try { r = { indice: indexar(texto) }; } catch (e) {
      const m = /posição (\d+)/.exec(e.message);
      r = { quebrado: linhaColuna({ linhas: iniciosDeLinha(texto) }, m ? Number(m[1]) : 0) };
    }
    return (lidos[arquivo] = r);
  };
  return ({ arquivo = ARQUIVO, caminho = [], linha, coluna } = {}) => {
    const nome = arquivo.split(path.sep).join('/');
    if (linha) return { arquivo: nome, linha, coluna: coluna || 1 };
    const lido = /\.json$/i.test(arquivo) ? abrir(arquivo) : null;
    if (!lido) return { arquivo: nome, linha: 1, coluna: 1 };
    const p = lido.quebrado || localizar(lido.indice, caminho);
    return { arquivo: nome, linha: p.linha, coluna: p.coluna };
  };
}
const jsonQuebrado = (arq) => { try { lerJson(arq); return false; } catch { return fs.existsSync(arq); } };
// Linha (a partir de 1) da primeira ocorrência de um trecho num texto; 1 se não aparece.
const linhaDe = (texto, re) => { const i = texto.search(re); return i < 0 ? 1 : texto.slice(0, i).split('\n').length; };

function chavesDesconhecidas(obj, permitidas, onde, erro, caminho = []) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
  Object.keys(obj).filter((k) => !k.startsWith('_') && !permitidas.includes(k))
    .forEach((k) => erro(`demanda.json: chave desconhecida "${k}" em ${onde}`, { caminho: [...caminho, k] }));
}

// Devolve null quando confere, ou o motivo quando não confere.
function comparar(modo, valor, esperado) {
  const exigeLista = (v, n) => { if (!Array.isArray(v)) throw new Error(`"${modo}" precisa de lista em ${n} (veio ${mostrar(v)})`); };
  switch (modo) {
    case 'igual':
      return isDeepStrictEqual(valor, esperado) ? null : `esperado ${mostrar(esperado)}, veio ${mostrar(valor)}`;
    case 'conjunto': {
      exigeLista(valor, 'valor'); exigeLista(esperado, 'esperado');
      const chave = (x) => JSON.stringify(x);
      const a = valor.map(chave).sort(); const b = esperado.map(chave).sort();
      if (isDeepStrictEqual(a, b)) return null;
      const sobra = valor.filter((x) => !b.includes(chave(x))); const falta = esperado.filter((x) => !a.includes(chave(x)));
      return [falta.length && `faltam ${mostrar(falta)}`, sobra.length && `sobram ${mostrar(sobra)}`].filter(Boolean).join('; ') || 'mesmos itens, em quantidades diferentes';
    }
    case 'contem': {
      exigeLista(valor, 'valor'); exigeLista(esperado, 'esperado');
      const falta = esperado.filter((e) => !valor.some((v) => isDeepStrictEqual(v, e)));
      return falta.length ? `faltam ${mostrar(falta)}` : null;
    }
    case 'chaves': {
      if (!valor || typeof valor !== 'object' || Array.isArray(valor)) throw new Error(`"chaves" precisa de objeto em valor (veio ${mostrar(valor)})`);
      const nomes = Array.isArray(esperado) ? esperado : Object.keys(esperado || {});
      const falta = nomes.filter((n) => !Object.prototype.hasOwnProperty.call(valor, n));
      return falta.length ? `faltam as chaves ${falta.join(', ')}` : null;
    }
    default: throw new Error(`comparar "${modo}" desconhecido (use ${COMPARAR.join(', ')})`);
  }
}

async function checarDemanda(dir) {
  const itens = []; // { nivel: ok|erro|pendente, texto }; erro e pendente têm também { arquivo, linha, coluna }
  const local = localizador(dir);
  const ok = (t) => itens.push({ nivel: 'ok', texto: t });
  const erro = (t, onde) => itens.push({ nivel: 'erro', texto: t, ...local(onde) });
  const pend = (t, onde) => itens.push({ nivel: 'pendente', texto: t, ...local(onde) });
  const tentar = (rotulo, onde, fn) => { try { fn(); } catch (e) { erro(`${rotulo}: ${e.message}`, onde); } };

  const arqDemanda = path.join(dir, ARQUIVO);
  if (!fs.existsSync(arqDemanda)) {
    erro(`${arqDemanda} não existe: crie a pasta com "demanda novo <número>" ou copie examples/demanda-modelo/${ARQUIVO}`);
    return itens;
  }
  let dem;
  try { dem = lerJson(arqDemanda); } catch (e) { erro(`${ARQUIVO} não é um JSON válido: ${e.message}`); return itens; }
  chavesDesconhecidas(dem, CHAVES.topo, 'o primeiro nível', erro);

  const rdir = path.join(dir, 'recursos');
  const sdir = path.join(dir, 'scripts');
  const arqReq = path.join(dir, dem.requisitos || 'requisitos.json');
  let requisitos = null;
  const lerRequisitos = () => {
    if (requisitos === null) {
      if (!fs.existsSync(arqReq)) throw new Error(`${path.basename(arqReq)} não existe na pasta da demanda`);
      requisitos = lerJson(arqReq);
    }
    return requisitos;
  };
  // Recurso: recursos/<nome>.json (lido como JSON) ou recursos/<nome>.txt (texto sem espaços nas pontas).
  const textoRecurso = (nome) => {
    for (const ext of ['.json', '.txt']) { const p = path.join(rdir, nome + ext); if (fs.existsSync(p)) return { texto: fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'), ext }; }
    throw new Error(`Recurso "${nome}" não existe em recursos/ (.json ou .txt)`);
  };
  // Uma divergência aponta para o Recurso conferido, quando o valor é uma referência a um; senão, para o item do demanda.json.
  const ondeDoValor = (v, item) => (v && typeof v === 'object' && typeof v.recurso === 'string'
    ? { arquivo: `recursos/${v.recurso}${textoRecurso(v.recurso).ext}`, caminho: v.caminho ? String(v.caminho).split('.') : [] } : item);
  const valorRecurso = (nome) => { const r = textoRecurso(nome); return r.ext === '.json' ? JSON.parse(r.texto) : r.texto.trim(); };

  // Valores no demanda.json: literais, ou referências {requisito}, {recurso, caminho} e {json}.
  const resolver = (v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const k = Object.keys(v);
      if ('requisito' in v && k.length === 1) return noCaminho(lerRequisitos(), v.requisito, path.basename(arqReq));
      if ('recurso' in v && k.every((x) => x === 'recurso' || x === 'caminho')) return noCaminho(valorRecurso(v.recurso), v.caminho, `Recurso ${v.recurso}`);
      if ('json' in v && k.length === 1) return JSON.stringify(resolver(v.json));
    }
    if (Array.isArray(v)) return v.map(resolver);
    return v;
  };

  // 1. Conferências de Recursos contra os requisitos.
  for (const [i, c] of (dem.recursos || []).entries()) {
    chavesDesconhecidas(c, CHAVES.recurso, `recursos[${i}]`, erro, ['recursos', i]);
    const rotulo = c.descricao || `recursos[${i}]`;
    const item = { caminho: ['recursos', i, 'descricao'] };
    tentar(rotulo, item, () => {
      const motivo = comparar(c.comparar || 'igual', resolver(c.valor), resolver(c.esperado));
      if (!motivo) ok(rotulo);
      else if (c.nivel === 'pendente') pend(`${rotulo} (${motivo})`, ondeDoValor(c.valor, item));
      else erro(`${rotulo}: ${motivo}`, ondeDoValor(c.valor, item));
    });
  }

  // 2. Casos de teste dos scripts, executados no sandbox com os Recursos da pasta.
  const porArquivo = {};
  for (const [i, s] of (dem.scripts || []).entries()) {
    chavesDesconhecidas(s, CHAVES.script, `scripts[${i}]`, erro, ['scripts', i]);
    porArquivo[s.arquivo] = s;
    let fonte;
    try { fonte = fs.readFileSync(path.join(sdir, s.arquivo), 'utf8'); } catch (e) { erro(`script ${s.arquivo}: não encontrado em scripts/`, { caminho: ['scripts', i, 'arquivo'] }); continue; }
    const noScript = { arquivo: `scripts/${s.arquivo}`, linha: linhaDe(fonte, new RegExp(`function\\s+${s.funcao || 'run'}\\b`)) };
    const recursos = {};
    try { lintScript(fonte).recursos.forEach((n) => { recursos[n] = textoRecurso(n).texto; }); } catch (e) { erro(`script ${s.arquivo}: ${e.message}`, noScript); continue; }
    for (const caso of expandirCasos(s.casos || [], resolver, erro, s.arquivo, ['scripts', i, 'casos'])) {
      const rotulo = `${s.arquivo}: ${caso.descricao || JSON.stringify(caso.args || [])}`;
      tentar(rotulo, noScript, () => {
        let r = executar(fonte, recursos, resolver(caso.args || []), s.funcao || 'run');
        if ((caso.saida || s.saida || 'texto') === 'json') r = JSON.parse(r);
        const motivos = [];
        if ('esperado' in caso) { const m = comparar('igual', r, resolver(caso.esperado)); if (m) motivos.push(m); }
        for (const [cam, esp] of Object.entries(caso.confere || {})) {
          let valor;
          try { valor = noCaminho(r, cam, 'saída'); } catch (e) { motivos.push(e.message); continue; }
          const m = comparar('igual', valor, resolver(esp)); if (m) motivos.push(`${cam}: ${m}`);
        }
        if (motivos.length) erro(`${rotulo}: ${motivos.join('; ')}`, noScript);
        else if (caso.pendente) pend(`${rotulo}: ${caso.pendente}`, noScript);
        else ok(rotulo);
      });
    }
  }

  // 3. Menus: limites do WhatsApp, ordem dos valores e respostas reconhecidas pelas regex geradas.
  for (const [i, m] of (dem.menus || []).entries()) {
    chavesDesconhecidas(m, CHAVES.menu, `menus[${i}]`, erro, ['menus', i]);
    const existe = typeof m.arquivo === 'string' && fs.existsSync(path.join(dir, m.arquivo));
    const noMenu = existe ? { arquivo: m.arquivo, caminho: ['opcoes'] } : { caminho: ['menus', i, 'arquivo'] };
    tentar(`menu ${m.arquivo}`, noMenu, () => {
      const menu = gerarMenu(lerJson(path.join(dir, m.arquivo)));
      menu.problemas.length ? menu.problemas.forEach((p) => erro(`menu ${m.arquivo}: ${p}`, noMenu)) : ok(`menu ${m.arquivo}: ${menu.linhas.length} opções dentro dos limites da lista do WhatsApp`);
      if (m.ordem !== undefined) {
        const motivo = comparar('igual', menu.regex.map((r) => r.value), resolver(m.ordem));
        motivo ? erro(`menu ${m.arquivo}: ordem dos valores difere dos requisitos (${motivo})`, noMenu) : ok(`menu ${m.arquivo}: ordem e valores das opções conforme os requisitos`);
      }
      const casa = (texto) => { const r = menu.regex.find((x) => new RegExp(x.pattern, x.flags).test(texto)); return r ? r.value : null; };
      for (const [texto, esperado] of Object.entries(m.respostas || {})) {
        const veio = casa(texto);
        if (veio === esperado) ok(`menu ${m.arquivo}: resposta "${texto}" ${esperado === null ? 'é recusada' : `vira ${esperado}`}`);
        else erro(`menu ${m.arquivo}: resposta "${texto}" deveria ${esperado === null ? 'ser recusada' : `virar ${esperado}`}, veio ${veio === null ? 'recusada' : veio}`, noMenu);
      }
    });
  }

  // 4. Roteiros de conversa: cada cenário roda no simulador offline, com os Recursos de recursos/
  // quando o roteiro não diz outros. Uma linha por cenário.
  for (const [i, c] of (dem.conversas || []).entries()) {
    const onde = `conversas[${i}]`;
    if (!c || typeof c !== 'object' || Array.isArray(c) || typeof c.roteiro !== 'string' || !c.roteiro) {
      erro(`${onde}: informe "roteiro" com o caminho do arquivo, relativo à pasta da demanda`, { caminho: ['conversas', i] }); continue;
    }
    chavesDesconhecidas(c, CHAVES.conversa, onde, erro, ['conversas', i]);
    const rotulo = `conversa ${c.roteiro}`;
    if (c.nivel !== undefined && c.nivel !== 'pendente') { erro(`${rotulo}: "nivel" só aceita "pendente" (veio ${mostrar(c.nivel)})`, { caminho: ['conversas', i, 'nivel'] }); continue; }
    if (c.fluxo !== undefined && (typeof c.fluxo !== 'string' || !c.fluxo)) { erro(`${rotulo}: "fluxo" deve ser o caminho do arquivo, relativo à pasta da demanda`, { caminho: ['conversas', i, 'fluxo'] }); continue; }
    const arqRoteiro = path.join(dir, c.roteiro);
    if (!fs.existsSync(arqRoteiro)) { erro(`${rotulo}: roteiro não encontrado (${arqRoteiro})`, { caminho: ['conversas', i, 'roteiro'] }); continue; }
    const arqFluxo = c.fluxo && path.resolve(dir, c.fluxo);
    if (arqFluxo && !fs.existsSync(arqFluxo)) { erro(`${rotulo}: fluxo não encontrado (${arqFluxo})`, { caminho: ['conversas', i, 'fluxo'] }); continue; }
    let rr;
    try {
      rr = await rodarRoteiro(arqRoteiro, { fluxo: arqFluxo, recursosPadrao: fs.existsSync(rdir) ? rdir : undefined, origemDoFluxo: `"fluxo" no roteiro ou em ${onde} do ${ARQUIVO}`,
        dicaRecursos: `ponha o Recurso em ${path.join(dir, 'recursos')}${path.sep}, como <nome>.json ou <nome>.txt` });
    } catch (e) {
      const fluxoRuim = arqFluxo && !jsonQuebrado(arqRoteiro) && jsonQuebrado(arqFluxo);
      erro(`${rotulo}: ${e.message}`, { arquivo: fluxoRuim ? c.fluxo : c.roteiro, caminho: ['fluxo'] }); continue;
    }
    for (const [k, cen] of rr.cenarios.entries()) {
      const noRoteiro = { arquivo: c.roteiro, caminho: ['cenarios', k, 'nome'] };
      const nome = `${rotulo}: ${cen.nome}`;
      if (cen.ok) { ok(nome); continue; }
      const motivos = [
        ...(cen.resultado.ok ? [] : [`fim com problema (${cen.resultado.fim.motivo}): ${cen.resultado.fim.texto}`]),
        ...cen.verificacoes.filter((v) => !v.ok).map((v) => v.texto),
      ].join('; ');
      if (c.nivel === 'pendente') pend(`${nome} (${motivos})`, noRoteiro);
      else erro(`${nome}: ${motivos}`, noRoteiro);
    }
  }

  // 5. Lint de todos os scripts da pasta e Recursos usados por eles.
  if (dem.lint !== false && fs.existsSync(sdir)) {
    const existentes = fs.existsSync(rdir) ? new Set(fs.readdirSync(rdir).map((f) => f.replace(/\.(json|txt)$/, ''))) : new Set();
    for (const f of fs.readdirSync(sdir).filter((x) => x.endsWith('.js')).sort()) {
      const cfg = porArquivo[f] || {};
      const fonte = fs.readFileSync(path.join(sdir, f), 'utf8');
      const l = lintScript(fonte, { funcao: cfg.funcao || 'run', v2: !!cfg.v2 });
      l.erros ? l.achados.filter((a) => a.nivel === 'erro').forEach((a) => erro(`script ${f}:${a.linha}: ${a.msg}`, { arquivo: `scripts/${f}`, linha: a.linha, coluna: a.coluna })) : ok(`script ${f}: dialeto do Blip OK${l.avisos ? ` (${l.avisos} aviso(s))` : ''}`);
      l.recursos.forEach((r) => (existentes.has(r) ? ok(`script ${f}: Recurso ${r} existe`) : erro(`script ${f}: Recurso ${r} não existe em recursos/`, { arquivo: `scripts/${f}`, linha: linhaDe(fonte, new RegExp(`resource\\.${r}(?![A-Za-z0-9_-])`)) })));
    }
  }

  // 6. Pendências escritas à mão (decisões do cliente, viabilidade técnica etc.).
  (dem.pendencias || []).forEach((p, i) => pend(p, { caminho: ['pendencias', i] }));
  return itens;
}

// "paraCada" gera um caso por item de um objeto (ou lista) dos requisitos. Em args, esperado e confere,
// "$chave" e "$valor" valem a chave e o valor do item; na descrição e em "pendente", são trocados no texto.
function expandirCasos(casos, resolver, erro, arquivo, caminho) {
  const saida = [];
  for (const [i, caso] of casos.entries()) {
    chavesDesconhecidas(caso, CHAVES.caso, `${arquivo} casos[${i}]`, erro, [...caminho, i]);
    if (caso.paraCada === undefined) { saida.push(caso); continue; }
    let fonte;
    try { fonte = resolver(caso.paraCada); } catch (e) { erro(`${arquivo} casos[${i}] paraCada: ${e.message}`, { caminho: [...caminho, i, 'paraCada'] }); continue; }
    if (!fonte || typeof fonte !== 'object') { erro(`${arquivo} casos[${i}] paraCada: precisa ser objeto ou lista (veio ${mostrar(fonte)})`, { caminho: [...caminho, i, 'paraCada'] }); continue; }
    const pares = Array.isArray(fonte) ? fonte.map((v, k) => [String(k), v]) : Object.entries(fonte);
    for (const [chave, valor] of pares) {
      const troca = (v) => {
        if (v === '$chave') return chave;
        if (v === '$valor') return valor;
        if (Array.isArray(v)) return v.map(troca);
        if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, troca(x)]));
        return v;
      };
      const texto = (t) => (t === undefined ? undefined : String(t).replace(/\$chave/g, chave).replace(/\$valor/g, typeof valor === 'string' ? valor : JSON.stringify(valor)));
      const { paraCada, ...resto } = caso;
      const novo = { ...resto, descricao: texto(caso.descricao), args: troca(caso.args || []) };
      if ('esperado' in caso) novo.esperado = troca(caso.esperado);
      if (caso.confere) novo.confere = troca(caso.confere);
      if (caso.pendente) novo.pendente = texto(caso.pendente);
      saida.push(novo);
    }
  }
  return saida;
}

// Cria <destino>/<numero>/ a partir do modelo, trocando 000000 pelo número nos arquivos.
const MODELO = path.join(__dirname, '..', 'examples', 'demanda-modelo');
function novaDemanda(numero, { destino = 'demandas', modelo = MODELO } = {}) {
  if (!/^[0-9A-Za-z][0-9A-Za-z_-]*$/.test(String(numero || ''))) throw new Error(`número de demanda inválido: "${numero}" (use letras, números, - ou _)`);
  const pasta = path.join(destino, String(numero));
  if (fs.existsSync(pasta)) throw new Error(`${pasta} já existe; nada foi alterado`);
  const criados = [];
  const copiar = (de, para) => {
    fs.mkdirSync(para, { recursive: true });
    for (const e of fs.readdirSync(de, { withFileTypes: true })) {
      const o = path.join(de, e.name); const d = path.join(para, e.name);
      if (e.isDirectory()) { copiar(o, d); continue; }
      fs.writeFileSync(d, fs.readFileSync(o, 'utf8').replace(/000000/g, String(numero)), 'utf8');
      criados.push(path.relative(pasta, d));
    }
  };
  copiar(modelo, pasta);
  return { pasta, arquivos: criados.sort() };
}

module.exports = { checarDemanda, novaDemanda, comparar, noCaminho, ARQUIVO, MODELO };
