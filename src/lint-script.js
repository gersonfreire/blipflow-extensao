'use strict';
// Linter do "dialeto" de script aceito pelo Blip (ação ExecuteScript).
// As regras vêm de falhas observadas na prática (um script recusado pelo Blip dá
// "Internal Server Error" e interrompe TODAS as entradas do bloco), não de documentação oficial.
// Trate como lista viva: ajuste as regras quando o Blip aceitar ou recusar algo novo.

const REGRAS = [
  { id: 'for-of', nivel: 'erro', re: /\bfor\s*\(\s*(?:const|let|var)\s+[^)]*\bof\b/, msg: 'for...of é recusado pelo ambiente de scripts do Blip' },
  { id: 'match', nivel: 'erro', re: /\.match(?:All)?\s*\(/, msg: '.match()/.matchAll() é recusado; use RegExp.test() ou exec()' },
  { id: 'combinante', nivel: 'erro', re: /[̀-ͯ]/, msg: 'acento combinante literal; escreva como escape (\\u0300-\\u036f)' },
  { id: 'node', nivel: 'erro', re: /\b(?:require\s*\(|module\.exports|process\.|Buffer\b|setTimeout|setInterval)|^\s*import\s/m, msg: 'API do Node.js não existe no ambiente do Blip' },
  { id: 'async', nivel: 'erro', soV1: true, re: /\basync\b|\bawait\b/, msg: 'async/await não é suportado no ExecuteScript (o ExecuteScriptV2 aceita)' },
  { id: 'laco', nivel: 'aviso', re: /\b(?:while|do)\s*[({]|\bfor\s*\(/, msg: 'laço no script; o Blip limita as operações por script (cerca de 1.000)' },
];

// Troca comentários por espaços (mantém as linhas) para as regras não dispararem em texto comentado
// (ex.: o aviso "sem .match()" escrito num comentário). Respeita aspas simples, duplas e crases.
function semComentarios(fonte) {
  let saida = ''; let aspas = null;
  for (let i = 0; i < fonte.length; i++) {
    const c = fonte[i]; const n = fonte[i + 1];
    if (aspas) {
      saida += c;
      if (c === '\\') { saida += n || ''; i++; } else if (c === aspas) aspas = null;
    } else if (c === '"' || c === "'" || c === '`') { aspas = c; saida += c; }
    else if (c === '/' && n === '/') { while (i < fonte.length && fonte[i] !== '\n') { saida += ' '; i++; } i--; }
    else if (c === '/' && n === '*') {
      const fim = fonte.indexOf('*/', i + 2); const ate = fim < 0 ? fonte.length : fim + 2;
      saida += fonte.slice(i, ate).replace(/[^\n]/g, ' '); i = ate - 1;
    } else saida += c;
  }
  return saida;
}

// Lugares onde o script chama JSON.parse fora de um bloco try { }. Uma resposta HTTP de erro
// (página HTML, texto vazio) faz o JSON.parse lançar exceção; sem try/catch o script falha e a
// conversa para. Se a função de entrada inteira está dentro de um try (como a proteção que o
// "subbot gerar" acrescenta), nada é acusado: qualquer exceção já é tratada ali.
const JSON_PARSE = { id: 'json-parse', nivel: 'aviso', msg: 'JSON.parse fora de try/catch: uma resposta de erro (HTML, texto vazio) interrompe o script e trava a conversa; ponha o JSON.parse num try/catch e devolva um valor que o fluxo trate' };

function entradaProtegida(texto, funcao) {
  const nome = funcao.replace(/[$]/g, '\\$');
  return new RegExp(`(?:\\bfunction\\s+${nome}\\s*\\([^)]*\\)|\\b(?:const|let|var)\\s+${nome}\\s*=\\s*(?:async\\s+)?function\\s*\\([^)]*\\))\\s*\\{\\s*try\\s*\\{`).test(texto);
}

function parseSemTry(texto) {
  const achados = [];
  const pilha = [];
  let linha = 1; let inicioLinha = 0; let aspas = null;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '\n') { linha++; inicioLinha = i + 1; }
    if (aspas) {
      if (c === '\\') i++;
      else if (c === aspas) aspas = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { aspas = c; continue; }
    if (c === '{') {
      const antes = texto.slice(Math.max(0, i - 12), i);
      pilha.push(/\btry\s*$/.test(antes) ? 'try' : 'outro');
    } else if (c === '}') pilha.pop();
    else if (c === 'J' && texto.startsWith('JSON.parse', i) && !/[\w$.]/.test(texto[i - 1] || '') && !pilha.includes('try')) {
      achados.push({ regra: JSON_PARSE.id, nivel: JSON_PARSE.nivel, linha, coluna: i - inicioLinha + 1, comprimento: 'JSON.parse'.length, msg: JSON_PARSE.msg });
    }
  }
  return achados;
}

function lintScript(fonte, { funcao = 'run', v2 = false } = {}) {
  const achados = [];
  const texto = semComentarios(fonte);
  const linhas = texto.split('\n');
  for (const r of REGRAS) {
    if (v2 && r.soV1) continue;
    // coluna (a partir de 1) e comprimento: o trecho que disparou a regra, para o editor sublinhar.
    linhas.forEach((l, i) => {
      const m = r.re.exec(l);
      if (m) achados.push({ regra: r.id, nivel: r.nivel, linha: i + 1, coluna: m.index + 1, comprimento: Math.max(1, m[0].length), msg: r.msg });
    });
  }
  if (!entradaProtegida(texto, funcao)) achados.push(...parseSemTry(texto));
  const define = new RegExp(`(?:function\\s+${funcao}\\b|\\b(?:const|let|var)\\s+${funcao}\\s*=)`);
  if (!define.test(fonte)) achados.push({ regra: 'funcao', nivel: 'erro', linha: 1, coluna: 1, comprimento: 1, msg: `o script não define a função "${funcao}"` });
  return { achados, erros: achados.filter((a) => a.nivel === 'erro').length, avisos: achados.filter((a) => a.nivel === 'aviso').length, recursos: recursosUsados(fonte) };
}

// Nomes dos Recursos do roteador usados pelo script: {{resource.nome}} ou {{resource.nome@campo}}.
function recursosUsados(fonte) {
  const nomes = new Set();
  const re = /\{\{\s*resource\.([A-Za-z0-9_.-]+)\s*(?:@[^{}]*)?\}\}/g;
  let m;
  while ((m = re.exec(fonte))) nomes.add(m[1]);
  return [...nomes];
}

function lintFluxo(fluxo, { blocos }) {
  const saida = [];
  for (const [chave, b] of blocos(fluxo)) {
    for (const campo of ['$enteringCustomActions', '$leavingCustomActions']) {
      (b[campo] || []).forEach((a, i) => {
        if (!/^ExecuteScript(V2)?$/.test(a.type) || !a.settings) return;
        const r = lintScript(a.settings.source || '', { funcao: a.settings.function || 'run', v2: a.type === 'ExecuteScriptV2' });
        // blocoId e acaoId não mudam quando bloco ou ação são renomeados (o push compara erros por eles).
        // caminho: até o código da ação (settings.source), a partir do mapa de blocos.
        if (r.achados.length) saida.push({ bloco: b.$title, acao: a.$title, blocoId: chave, acaoId: a.$id, tipo: a.type, caminho: [chave, campo, i, 'settings', 'source'], ...r });
      });
    }
  }
  return saida;
}

module.exports = { REGRAS, JSON_PARSE, lintScript, entradaProtegida, lintFluxo, recursosUsados, semComentarios };
