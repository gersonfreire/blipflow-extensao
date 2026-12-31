'use strict';
// Usos de variáveis: onde cada variável de contexto (e cada Recurso, config e secret) aparece, separando
// quem lê de quem grava, com o arquivo, a linha e a coluna do nome. Só lê; nada aqui grava ou fala com o Blip.
//
// Lê cinco tipos de arquivo, reconhecidos pelo conteúdo: o fluxo (do pull ou do "Baixar fluxo"), as ações
// globais, o roteiro de conversa, a especificação de subbot (com os scripts e menus que ela cita) e um .js.
//
// Num fluxo, uma variável aparece de três jeitos:
//   - entre chaves, {{nome}} ou {{nome@campo}}, em qualquer texto: mensagens, valores de condição, URL,
//     cabeçalhos e corpo de HTTP, código de script, endereço de redirecionamento;
//   - num campo que leva só o nome: "variable" (entrada, condição, Definir variável), "inputVariables",
//     "outputVariable", "responseStatusVariable" e "responseBodyVariable";
//   - no Script 2.0, em context.getVariableAsync('nome'), setVariableAsync e deleteVariableAsync.
// Um nome montado na hora ('item' + i, {{item{{i}}}}) não dá para resolver aqui: sai em "montados".
const fs = require('fs');
const path = require('path');
const F = require('./flow');
const P = require('./posicao');
const { semComentarios } = require('./lint-script');

// O que vem antes do ponto em {{contact.name}}, {{resource.x}}…: não são variáveis de contexto.
const PREFIXOS_SISTEMA = new Set(['contact', 'application', 'calendar', 'input', 'state', 'random', 'tunnel', 'agent', 'aiagent', 'bucket', 'config', 'secret', 'resource', 'context']);
const ORIGENS = { resource: 'recurso', config: 'config', secret: 'secret', context: 'contexto' };
const RE_NOME = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u;

// Uma referência como o Builder a escreve: nome, nome@campo, context.nome, resource.nome, contact.name.
// Devolve { origem, nome, campo, inicio, fim } (posição do nome no texto, sem prefixo nem @campo) ou null.
// {{1}}, {{2}}… são as lacunas dos modelos de mensagem do WhatsApp, não variáveis.
function lerReferencia(texto) {
  const m = /^(\s*)([^\s@]+)\s*(?:@(.*))?$/s.exec(String(texto));
  if (!m || !RE_NOME.test(m[2]) || /^\d+$/.test(m[2])) return null;
  let nome = m[2]; let inicio = m[1].length; let origem = 'contexto';
  const ponto = nome.indexOf('.');
  const prefixo = ponto > 0 ? nome.slice(0, ponto).toLowerCase() : '';
  if (PREFIXOS_SISTEMA.has(prefixo) && ponto < nome.length - 1) {
    origem = ORIGENS[prefixo] || 'sistema';
    if (origem !== 'sistema') { nome = nome.slice(ponto + 1); inicio += ponto + 1; }
  }
  return { origem, nome, campo: m[3] ? m[3].trim() : null, inicio, fim: inicio + nome.length };
}

// Referências entre chaves num texto, e as que têm outra dentro ({{item{{i}}}}), cujo nome é montado.
function referenciasNoTexto(texto) {
  const refs = []; const montados = [];
  if (!texto.includes('{{')) return { refs, montados };
  for (const m of texto.matchAll(/\{\{([^{}]+)\}\}/g)) {
    const r = lerReferencia(m[1]);
    if (r) refs.push({ ...r, inicio: r.inicio + m.index + 2, fim: r.fim + m.index + 2 });
  }
  for (const m of texto.matchAll(/\{\{([^{}]*)(?=\{\{([^{}]*)\}\}([^{}]*)\}\})/g)) {
    // {{obj@{{campo}}}}: o nome antes do @ está inteiro; só o campo é montado.
    const [antes] = m[1].split('@');
    const inteiro = m[1].includes('@');
    montados.push({ prefixo: antes.trim().replace(/^context\./i, ''), sufixo: inteiro ? '' : m[3].split('@')[0].trim(), inteiro, inicio: m.index, fim: m.index + m[0].length + m[2].length + m[3].length + 6 });
  }
  return { refs, montados };
}

// Lê o texto entre aspas que começa em i. Devolve { valor, inicio, fim } (posição do conteúdo) ou null.
function lerAspas(t, i) {
  const q = t[i];
  if (q !== "'" && q !== '"' && q !== '`') return null;
  for (let j = i + 1; j < t.length; j++) {
    if (t[j] === '\\') j++;
    else if (t[j] === q) return { aspas: q, valor: t.slice(i + 1, j), inicio: i + 1, fim: j };
    else if (t[j] === '\n' && q !== '`') return null;
  }
  return null;
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Variáveis num código de script: as {{…}} (o Blip troca antes de rodar, mesmo num comentário) e as
// chamadas do Script 2.0. Uma constante com o nome (const N = 'cpf'; getVariableAsync(N)) também é achada.
function referenciasNoScript(fonte) {
  const texto = referenciasNoTexto(fonte);
  const refs = texto.refs.map((r) => ({ ...r, acesso: 'le' })); const { montados } = texto;
  const t = semComentarios(fonte);
  for (const m of t.matchAll(/\b(get|set|delete)VariableAsync\s*\(\s*/g)) {
    const acesso = m[1] === 'get' ? 'le' : 'grava';
    const i = m.index + m[0].length;
    if (t[i] === ')' || i >= t.length) continue;
    const lit = lerAspas(t, i);
    const usar = (l) => {
      const r = l.valor.includes('\\') ? null : lerReferencia(l.valor);
      if (r) refs.push({ ...r, inicio: r.inicio + l.inicio, fim: r.fim + l.inicio, acesso });
      return !!r;
    };
    const depois = lit ? t.slice(lit.fim + 1).trimStart()[0] : null;
    if (lit && (depois === ',' || depois === ')') && !(lit.aspas === '`' && lit.valor.includes('${'))) {
      if (lit.valor.includes('{{') || usar(lit)) continue; // setVariableAsync('{{x}}', …): o nome é montado
    }
    let prefixo = ''; let sufixo = '';
    if (lit) {
      const molde = lit.aspas === '`' ? /^([^$]*)\$\{.*\}([^}]*)$/s.exec(lit.valor) : null;
      if (molde) { prefixo = molde[1]; sufixo = depois === '+' ? '' : molde[2]; } else prefixo = lit.valor;
    } else {
      const id = /^([A-Za-z_$][\w$]*)\s*[,)]/.exec(t.slice(i));
      if (id) {
        const def = [...t.matchAll(new RegExp(`(^|[^\\w$.])${escRe(id[1])}\\s*=(?![=>])\\s*`, 'g'))];
        const l = def.length === 1 && /\b(?:const|let|var)\s*$/.test(t.slice(0, def[0].index + def[0][1].length)) ? lerAspas(t, def[0].index + def[0][0].length) : null;
        if (l && !l.valor.includes('${') && /^\s*(?:[;,\n]|$)/.test(t.slice(l.fim + 1)) && usar(l)) continue;
      }
    }
    const fim = Math.min(t.length, i + Math.max(1, (/^[^,)\n]*/.exec(t.slice(i)) || [''])[0].trimEnd().length));
    montados.push({ prefixo: prefixo.includes('{{') ? prefixo.slice(0, prefixo.indexOf('{{')) : prefixo, sufixo, inteiro: false, inicio: i, fim, acesso, noScript: true });
  }
  return { refs, montados };
}

// O nome montado pode dar neste? Pelo pedaço conhecido do começo e do fim.
const podeSer = (montado, nome) => (montado.inteiro ? montado.prefixo === nome
  : nome.length >= montado.prefixo.length + montado.sufixo.length && nome.startsWith(montado.prefixo) && nome.endsWith(montado.sufixo));

// ---------- trechos para mostrar ----------

const curto = (s, n = 90) => { const x = String(s).replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
const emVolta = (texto, inicio, fim, antes = 30, depois = 40) => `${inicio > antes ? '…' : ''}${texto.slice(Math.max(0, inicio - antes), Math.min(texto.length, fim + depois)).replace(/\s+/g, ' ').trim()}${fim + depois < texto.length ? '…' : ''}`;
function linhaDe(texto, i) {
  const a = texto.lastIndexOf('\n', i - 1) + 1; const b = texto.indexOf('\n', i);
  return { linha: texto.slice(0, i).split('\n').length, texto: curto(texto.slice(a, b < 0 ? undefined : b)) };
}

// ---------- coletor: junta os usos com o lugar deles ----------

class Coletor {
  constructor() { this.usos = []; this.montados = []; }

  // Um texto qualquer: só as referências entre chaves.
  texto(valor, caminho, lugar, { naChave = false } = {}) {
    if (typeof valor !== 'string' || !valor.includes('{{')) return;
    const { refs, montados } = referenciasNoTexto(valor);
    for (const r of refs) this.usos.push({ ...lugar, acesso: 'le', ...r, forma: 'chaves', trecho: lugar.trecho || emVolta(valor, r.inicio, r.fim), caminho, naChave });
    for (const m of montados) this.montados.push({ ...lugar, acesso: 'le', ...m, trecho: emVolta(valor, m.inicio, m.fim), caminho, naChave });
  }

  // Um campo que leva só o nome da variável.
  nome(valor, acesso, caminho, lugar, { naChave = false } = {}) {
    if (typeof valor !== 'string' || !valor.trim()) return;
    if (valor.includes('{{')) {
      this.texto(valor, caminho, lugar, { naChave });
      const i = valor.indexOf('{{'); const f = valor.lastIndexOf('}}');
      this.montados.push({ ...lugar, acesso, prefixo: valor.slice(0, i).trim(), sufixo: f < 0 ? '' : valor.slice(f + 2).trim(), inteiro: false, inicio: 0, fim: valor.length, trecho: curto(valor), caminho, naChave });
      return;
    }
    const r = lerReferencia(valor);
    if (r) this.usos.push({ ...lugar, acesso, ...r, forma: 'campo', trecho: lugar.trecho || valor.trim(), caminho, naChave });
  }

  script(fonte, caminho, lugar) {
    if (typeof fonte !== 'string') return;
    const { refs, montados } = referenciasNoScript(fonte);
    const onde = (i) => { const l = linhaDe(fonte, i); return { onde: `${lugar.onde}, linha ${l.linha} do código`, trecho: l.texto }; };
    for (const r of refs) this.usos.push({ ...lugar, ...r, ...onde(r.inicio), forma: 'script', caminho, naChave: false });
    for (const m of montados) this.montados.push({ acesso: 'le', ...lugar, ...m, ...onde(m.inicio), caminho, naChave: false, noScript: true });
  }

  // Tudo o que há dentro de um valor livre (conteúdo de mensagem, cabeçalhos, corpo, extras), inclusive as chaves.
  livre(no, caminho, lugar) {
    if (typeof no === 'string') { this.texto(no, caminho, lugar); return; }
    if (!no || typeof no !== 'object') return;
    for (const [k, v] of Object.entries(no)) {
      const c = [...caminho, Array.isArray(no) ? Number(k) : k];
      if (!Array.isArray(no)) this.texto(k, c, lugar, { naChave: true });
      this.livre(v, c, lugar);
    }
  }
}

// ---------- fluxo do Builder ----------

// Partes do bloco que são do editor ou nomes para pessoas: o Blip não troca variáveis nelas.
const SEM_VARIAVEL = new Set(['$title', '$id', 'id', '$position', '$tags', '$connId', '$$hashKey', '$typeOfContent', '$typeOfStateId', 'typeOfStateId']);
const LIVRES = new Set(['content', 'metadata', 'extras', 'headers', 'body', 'resource', 'value', 'document']);
const MOMENTOS = { $enteringCustomActions: 'ao entrar', $leavingCustomActions: 'ao sair', $localCustomActions: 'local' };
const CAMPOS_HTTP = { uri: 'URL', headers: 'cabeçalhos', body: 'corpo', responseStatusVariable: 'status da resposta', responseBodyVariable: 'corpo da resposta' };
const CAMPOS_SCRIPT = { inputVariables: 'entrada do script', outputVariable: 'saída do script', source: 'script' };

const textoDaCondicao = (c) => `${c.variable} ${c.comparison || 'equals'}${Array.isArray(c.values) && c.values.length ? ` ${c.values.map((v) => JSON.stringify(v)).join(' | ')}` : ''}`;

function usosDoBloco(col, b, caminho, lugarDoBloco) {
  const condicoes = (lista, cam, lugar) => (Array.isArray(lista) ? lista : []).forEach((c, i) => {
    if (!c || typeof c !== 'object') return;
    const l = { ...lugar, tipo: 'condicao', trecho: curto(textoDaCondicao(c)) };
    // Com origem "input" (a resposta), a condição não olha a variável.
    if (c.source === undefined || c.source === 'context') col.nome(c.variable, 'le', [...cam, i, 'variable'], l);
    (Array.isArray(c.values) ? c.values : []).forEach((v, j) => col.texto(v, [...cam, i, 'values', j], l));
  });

  // Uma ação (de conteúdo, de entrada, de saída): os campos com nome de variável e os textos.
  const acao = (a, cam, lugar) => {
    if (!a || typeof a !== 'object') return;
    const http = a.type === 'ProcessHttp'; const mensagem = lugar.tipo === 'mensagem';
    const dentro = (no, c, l) => {
      for (const [k, v] of Object.entries(no)) {
        const cc = [...c, Array.isArray(no) ? Number(k) : k];
        if (SEM_VARIAVEL.has(k)) continue;
        if (k === '$cardContent') { col.livre(v, cc, { ...l, copia: true }); continue; }
        if (k === 'conditions') { condicoes(v, cc, { ...l, onde: `${lugar.onde}, condição da ação` }); continue; }
        const nomeDoCampo = http ? CAMPOS_HTTP[k] : CAMPOS_SCRIPT[k];
        const l2 = nomeDoCampo && !mensagem ? { ...l, onde: `${lugar.onde}, ${nomeDoCampo}` } : l;
        if (k === 'variable' || /Variable$/.test(k)) {
          const trecho = a.type === 'SetVariable' && no.value !== undefined ? curto(`${v} = ${typeof no.value === 'string' ? JSON.stringify(no.value) : JSON.stringify(no.value) || ''}`) : undefined;
          if (typeof v === 'string') { col.nome(v, /^input/i.test(k) ? 'le' : 'grava', cc, trecho ? { ...l2, trecho } : l2); continue; }
        }
        if (/Variables$/.test(k) && Array.isArray(v)) { v.forEach((x, i) => col.nome(x, /^output/i.test(k) ? 'grava' : 'le', [...cc, i], l2)); continue; }
        if (k === 'source' && /^ExecuteScript/.test(a.type || '')) { col.script(v, cc, { ...l, onde: lugar.onde }); continue; }
        if (LIVRES.has(k)) { col.livre(v, cc, k === 'headers' || k === 'body' ? l2 : l); continue; }
        if (typeof v === 'string') col.texto(v, cc, l2);
        else if (v && typeof v === 'object') dentro(v, cc, l);
      }
    };
    dentro(a, cam, lugar);
  };

  for (const [campo, valor] of Object.entries(b)) {
    const cam = [...caminho, campo];
    if (SEM_VARIAVEL.has(campo) || !valor || typeof valor !== 'object') continue;
    if (campo === '$contentActions') {
      let n = 0;
      valor.forEach((c, i) => {
        if (!c || typeof c !== 'object') return;
        if (c.action) {
          n++;
          const tipo = /Message/.test(c.action.type || '') ? 'mensagem' : 'acao';
          acao(c.action, [...cam, i, 'action'], { ...lugarDoBloco, tipo, onde: tipo === 'mensagem' ? `mensagem ${n}` : `conteúdo ${n} (${c.action.type})`, acao: c.action.$title || null, acaoId: c.action.$id || null });
        }
        if (c.input && typeof c.input === 'object') {
          const l = { ...lugarDoBloco, tipo: 'entrada', onde: 'resposta do usuário' };
          for (const [k, v] of Object.entries(c.input)) {
            const cc = [...cam, i, 'input', k];
            if (k === 'variable') col.nome(v, 'grava', cc, l);
            else if (k === 'conditions') condicoes(v, cc, { ...l, onde: 'condição da entrada' });
            else if (k === '$cardContent') {
              // O cartão da entrada mostra o nome da variável, sem chaves.
              const doc = v && v.document;
              if (doc && typeof doc.content === 'string' && doc.content === c.input.variable) col.nome(doc.content, 'grava', [...cc, 'document', 'content'], { ...l, copia: true });
              else col.livre(v, cc, { ...l, copia: true });
            } else col.livre(v, cc, { ...l, onde: 'validação da resposta' });
          }
        }
      });
    } else if (campo === '$conditionOutputs') {
      valor.forEach((o, i) => {
        if (!o || typeof o !== 'object') return;
        condicoes(o.conditions, [...cam, i, 'conditions'], { ...lugarDoBloco, onde: `condição da saída ${i + 1}` });
        col.texto(o.stateId, [...cam, i, 'stateId'], { ...lugarDoBloco, tipo: 'saida', onde: `destino da saída ${i + 1}` });
      });
    } else if (campo === '$defaultOutput') {
      col.texto(valor.stateId, [...cam, 'stateId'], { ...lugarDoBloco, tipo: 'saida', onde: 'destino da saída padrão' });
    } else if (Array.isArray(valor) && /Actions$/.test(campo)) {
      const momento = MOMENTOS[campo] || campo.replace(/^\$/, '');
      valor.forEach((a, i) => {
        if (!a || typeof a !== 'object') return;
        const tipo = a.type === 'ProcessHttp' ? 'http' : /^ExecuteScript/.test(a.type || '') ? 'script' : a.type === 'SetVariable' ? 'definir' : 'acao';
        acao(a, [...cam, i], { ...lugarDoBloco, tipo, onde: `ação ${momento} "${a.$title || a.type || i + 1}"`, acao: a.$title || a.type || null, acaoId: a.$id || null });
      });
    } else col.livre(valor, cam, { ...lugarDoBloco, tipo: 'outro', onde: campo.replace(/^\$/, '') });
  }
}

const GLOBAIS = 'Ações globais';

// Usos num fluxo já aberto (mapa de blocos) e, se houver, nas ações globais do envelope. prefixo: o
// caminho até o mapa de blocos no arquivo (['flow'] no "Baixar fluxo").
function usosDoFluxo(fluxo, { globais = null, prefixo = [], caminhoGlobais = ['globalActions'] } = {}) {
  const col = new Coletor();
  for (const [chave, b] of F.blocos(fluxo)) usosDoBloco(col, b, [...prefixo, chave], { bloco: b.$title || chave, blocoId: chave, acao: null, acaoId: null });
  if (globais && typeof globais === 'object') usosDoBloco(col, globais, caminhoGlobais, { bloco: GLOBAIS, blocoId: null, acao: null, acaoId: null });
  return { usos: col.usos, montados: col.montados };
}

// ---------- roteiro de conversa ----------

function usosDoRoteiro(dados) {
  const col = new Coletor();
  const chaves = (obj, acesso, caminho, onde, bloco) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const [k, v] of Object.entries(obj)) col.nome(k, acesso, [...caminho, k], { tipo: 'roteiro', bloco, blocoId: null, acao: null, acaoId: null, onde, trecho: curto(`${k} = ${JSON.stringify(v)}`) }, { naChave: true });
  };
  const parte = (c, caminho, nome) => {
    chaves(c.variaveis, 'grava', [...caminho, 'variaveis'], 'valor inicial', nome);
    if (c.esperado && typeof c.esperado === 'object') chaves(c.esperado.variaveis, 'le', [...caminho, 'esperado', 'variaveis'], 'valor esperado', nome);
  };
  parte(dados, [], 'todos os cenários');
  if (Array.isArray(dados.cenarios)) dados.cenarios.forEach((c, i) => { if (c && typeof c === 'object') parte(c, ['cenarios', i], `cenário "${c.nome || i + 1}"`); });
  return { usos: col.usos, montados: col.montados };
}

// ---------- especificação de subbot ----------

// Devolve também "arquivos": os scripts e menus que a especificação cita ([{ arquivo, tipo }], relativos a ela).
// Nomes que o gerador põe sozinho entram com implicito: true (e a posição de onde vêm): o menu sem "saida"
// grava em <entrada>Opcao, e o atendimento sem "campo", em "fila". lerMenu(arquivo) devolve o menu citado.
function usosDaEspecificacao(dados, { lerMenu = () => null } = {}) {
  const col = new Coletor(); const arquivos = [];
  const implicito = (nome, acesso, valor, caminho, l) => { if (typeof valor === 'string') col.usos.push({ ...l, acesso, origem: 'contexto', nome, campo: null, forma: 'campo', implicito: true, inicio: 0, fim: valor.length, caminho, naChave: false }); };
  const cita = (arquivo, tipo) => { if (typeof arquivo === 'string' && arquivo && !arquivos.some((a) => a.arquivo === arquivo)) arquivos.push({ arquivo, tipo }); };
  const lugar = (bloco, onde, tipo = 'especificacao') => ({ tipo, bloco, blocoId: null, acao: null, acaoId: null, onde });
  const destino = (d, cam, bloco, onde) => {
    if (!d || typeof d !== 'object') return;
    if (d.tipo === 'atendimento' && d.campo === undefined) implicito('fila', 'grava', d.fila, [...cam, 'fila'], { ...lugar(bloco, `${onde}, campo da fila (nome padrão do gerador)`), trecho: `fila = ${JSON.stringify(d.fila)}` });
    for (const [k, v] of Object.entries(d)) {
      if (k === 'campo') col.nome(v, 'grava', [...cam, k], lugar(bloco, `${onde}, campo da fila`));
      else col.livre(v, [...cam, k], lugar(bloco, onde));
    }
  };
  const acoes = (lista, cam, bloco, quando) => (Array.isArray(lista) ? lista : []).forEach((item, i) => {
    if (!item || typeof item !== 'object') return;
    const h = item.http; const s = item.script;
    if (h && typeof h === 'object') {
      const c = [...cam, i, 'http']; const onde = `${quando}, HTTP${h.titulo ? ` "${h.titulo}"` : ''}`;
      for (const [k, v] of Object.entries(h)) {
        if (k === 'status' || k === 'resposta') col.nome(v, 'grava', [...c, k], lugar(bloco, `${onde}, ${k}`, 'http'));
        else if (k !== 'titulo') col.livre(v, [...c, k], lugar(bloco, `${onde}, ${k}`, 'http'));
      }
    }
    if (s && typeof s === 'object') {
      const c = [...cam, i, 'script']; const onde = `${quando}, script${s.titulo ? ` "${s.titulo}"` : ''}`;
      (Array.isArray(s.entradas) ? s.entradas : []).forEach((e, j) => col.nome(e, 'le', [...c, 'entradas', j], lugar(bloco, `${onde}, entrada`, 'script')));
      col.nome(s.saida, 'grava', [...c, 'saida'], lugar(bloco, `${onde}, saída`, 'script'));
      if (Array.isArray(s.codigo)) s.codigo.forEach((l, j) => col.script(l, [...c, 'codigo', j], lugar(bloco, `${onde}, item ${j + 1} de "codigo"`, 'script')));
      else col.script(s.codigo, [...c, 'codigo'], lugar(bloco, onde, 'script'));
      cita(s.arquivo, 'script');
    }
  });
  destino(dados.roteador, ['roteador'], 'especificação', 'roteador');
  for (const [k, d] of Object.entries(dados.destinos && typeof dados.destinos === 'object' ? dados.destinos : {})) destino(d, ['destinos', k], 'especificação', `destino "${k}"`);
  (dados.blocos || []).forEach((b, i) => {
    if (!b || typeof b !== 'object') return;
    const cam = ['blocos', i]; const t = b.titulo || `bloco ${i + 1}`;
    for (const [k, v] of Object.entries(b)) {
      const c = [...cam, k];
      if (k === 'titulo') continue;
      if (k === 'entrada') col.nome(v, 'grava', c, lugar(t, 'entrada'));
      else if (k === 'definir' && v && typeof v === 'object') {
        for (const [n, x] of Object.entries(v)) { col.nome(n, 'grava', [...c, n], { ...lugar(t, 'definir'), trecho: curto(`${n} = ${JSON.stringify(x)}`) }, { naChave: true }); col.livre(x, [...c, n], lugar(t, 'definir')); }
      } else if (k === 'menu') {
        if (typeof v === 'string') cita(v, 'menu');
        else if (v && typeof v === 'object') { cita(v.arquivo, 'menu'); usosDoMenu(col, v, c, lugar(t, 'menu')); }
        const doArquivo = typeof v === 'string' ? v : v && v.arquivo;
        const saida = (v && v.saida) || (doArquivo && (lerMenu(doArquivo) || {}).saida);
        if (typeof b.entrada === 'string') {
          const l = { ...lugar(t, 'menu, script que normaliza a resposta'), trecho: `${b.entrada} → ${saida || `${b.entrada}Opcao`}` };
          implicito(b.entrada, 'le', b.entrada, [...cam, 'entrada'], l);
          if (!saida) implicito(`${b.entrada}Opcao`, 'grava', b.entrada, [...cam, 'entrada'], { ...l, onde: 'menu sem "saida" (nome dado pelo gerador)' });
        }
      } else if (k === 'saidas') {
        [].concat(v || []).forEach((s, j) => {
          if (!s || typeof s !== 'object') return;
          const cs = Array.isArray(v) ? [...c, j] : c; const l = lugar(t, `condição da saída ${j + 1}`, 'condicao');
          col.livre(s.para, [...cs, 'para'], lugar(t, `destino da saída ${j + 1}`));
          [].concat(s.quando || []).forEach((q, x) => {
            if (!q || typeof q !== 'object') return;
            const cq = Array.isArray(s.quando) ? [...cs, 'quando', x] : [...cs, 'quando'];
            const trecho = curto(`${q.variavel} ${q.comparacao || 'equals'}${q.valores === undefined && q.valor === undefined ? '' : ` ${JSON.stringify(q.valores === undefined ? q.valor : q.valores)}`}`);
            if (q.origem !== 'entrada') col.nome(q.variavel, 'le', [...cq, 'variavel'], { ...l, trecho });
            for (const kv of ['valor', 'valores']) col.livre(q[kv], [...cq, kv], { ...l, trecho });
          });
        });
      } else if (k === 'antes' || k === 'depois') acoes(v, c, t, k);
      else if (k === 'redirecionar') { if (v && typeof v === 'object') destino(v, c, t, 'redirecionar'); } else col.livre(v, c, lugar(t, k));
    }
  });
  return { usos: col.usos, montados: col.montados, arquivos };
}

function usosDoMenu(col, menu, caminho, lugar) {
  col.nome(menu.saida, 'grava', [...caminho, 'saida'], { ...lugar, onde: `${lugar.onde}, saída` });
  for (const [k, v] of Object.entries(menu)) if (k !== 'saida' && k !== 'arquivo') col.livre(v, [...caminho, k], lugar);
}

// ---------- arquivos ----------

const semBom = (t) => t.replace(/^\uFEFF/, '');
const NOMES_TIPO = { fluxo: 'fluxo', 'acoes-globais': 'ações globais', roteiro: 'roteiro', especificacao: 'especificação', script: 'script', menu: 'menu' };

// O tipo de um arquivo pelo conteúdo, ou null se não é nenhum dos que têm variáveis.
function tipoDoArquivo(dados) {
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return null;
  if (Array.isArray(dados.blocos)) return 'especificacao';
  if (Array.isArray(dados.cenarios) || Array.isArray(dados.respostas)) return 'roteiro';
  if (F.ehBloco(dados)) return 'acoes-globais';
  if (F.blocos(F.abrir(dados).fluxo).length) return 'fluxo';
  return null;
}

// Lê os usos de um arquivo: um caminho ou { texto, arquivo } (o texto de um editor, salvo ou não).
// tipo: obrigatório para "script" (também quando o arquivo termina em .js) e "menu"; os outros são reconhecidos.
// Devolve { arquivo, tipo, texto, dados, envelope, arquivos, usos, montados }. Cada uso (ver docs/referencia/api.md):
//   { nome, origem, campo, acesso: 'le' | 'grava', tipo, onde, trecho, bloco, blocoId, acao, acaoId, forma, copia, implicito,
//     arquivo, caminho, naChave, inicio, fim, linha, coluna, fimLinha, fimColuna, deslocamento, fimDeslocamento }
// inicio e fim contam dentro do texto do valor; deslocamento e fimDeslocamento, no arquivo.
function lerUsos(entrada, { tipo } = {}) {
  const arquivo = typeof entrada === 'string' ? entrada : entrada.arquivo || null;
  const texto = typeof entrada === 'string' ? fs.readFileSync(entrada, 'utf8') : entrada.texto;
  const nome = arquivo || 'o texto informado';
  let r; let dados = null; let indice = null; let envelope = false;
  if (tipo === 'script' || (!tipo && arquivo && /\.js$/i.test(arquivo))) {
    tipo = 'script';
    const col = new Coletor();
    col.script(texto, [], { tipo: 'script', bloco: null, blocoId: null, acao: null, acaoId: null, onde: 'script' });
    r = { usos: col.usos, montados: col.montados };
    indice = { texto, linhas: P.iniciosDeLinha(texto) };
  } else {
    try { dados = JSON.parse(semBom(texto)); } catch (e) { throw new Error(`${nome} não é um JSON válido: ${e.message}`); }
    tipo = tipo || tipoDoArquivo(dados);
    if (tipo === 'fluxo') {
      const lido = F.abrir(dados); envelope = !!lido.envelope;
      r = usosDoFluxo(lido.fluxo, { globais: lido.globais, prefixo: envelope ? ['flow'] : [] });
    } else if (tipo === 'acoes-globais') r = usosDoFluxo({}, { globais: dados, caminhoGlobais: [] });
    else if (tipo === 'roteiro') r = usosDoRoteiro(dados);
    else if (tipo === 'especificacao') {
      const lerMenu = (a) => { try { return JSON.parse(semBom(fs.readFileSync(path.resolve(path.dirname(arquivo), a), 'utf8'))); } catch { return null; } };
      r = usosDaEspecificacao(dados, arquivo ? { lerMenu } : {});
    }
    else if (tipo === 'menu') { const col = new Coletor(); usosDoMenu(col, dados, [], { tipo: 'especificacao', bloco: 'menu', blocoId: null, acao: null, acaoId: null, onde: 'menu' }); r = { usos: col.usos, montados: col.montados }; } else throw new Error(`${nome} não parece um fluxo, ações globais, roteiro nem especificação de subbot`);
    indice = P.indexar(texto);
  }
  const situar = (u) => {
    const no = (i) => (tipo === 'script' ? i : P.deslocamentoNaString(indice, u.caminho, i, { naChave: u.naChave }));
    const a = no(u.inicio); const b = no(u.fim);
    const p = P.linhaColuna(indice, a); const q = P.linhaColuna(indice, b);
    return { copia: false, implicito: false, ...u, arquivo, linha: p.linha, coluna: p.coluna, fimLinha: q.linha, fimColuna: q.coluna, deslocamento: a, fimDeslocamento: b };
  };
  return { arquivo, tipo, texto, dados, envelope, arquivos: r.arquivos || [], usos: r.usos.map(situar), montados: r.montados.map(situar) };
}

// Lê vários arquivos, com os scripts e menus que as especificações citam (caminhos a partir da pasta dela).
// Um arquivo citado que não existe fica em "faltando".
function lerArquivos(entradas) {
  const lidos = []; const faltando = []; const vistos = new Set();
  // No Windows, c:\ e C:\ são a mesma pasta.
  const chave = (a) => (process.platform === 'win32' ? path.resolve(a).toLowerCase() : path.resolve(a));
  for (const e of entradas) {
    const l = lerUsos(e);
    if (l.arquivo) { if (vistos.has(chave(l.arquivo))) continue; vistos.add(chave(l.arquivo)); }
    lidos.push(l);
    for (const c of l.arquivos) {
      if (!l.arquivo) continue;
      const alvo = path.resolve(path.dirname(l.arquivo), c.arquivo);
      if (vistos.has(chave(alvo))) continue;
      vistos.add(chave(alvo));
      if (!fs.existsSync(alvo)) { faltando.push(alvo); continue; }
      const mostrar = path.isAbsolute(l.arquivo) ? alvo : path.relative(process.cwd(), alvo);
      lidos.push(lerUsos(mostrar, { tipo: c.tipo }));
    }
  }
  return { lidos, faltando };
}

// Os arquivos JSON perto de um arquivo (a pasta dele e três níveis para dentro) cujo nome casa: [{ arquivo, dados }].
const PULAR = new Set(['node_modules', '.git', 'backups']);
function jsonsPerto(arquivo, reNome, nivel = 3) {
  const achados = [];
  const andar = (d, n) => {
    let itens = [];
    try { itens = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const i of itens) {
      const c = path.join(d, i.name);
      if (i.isDirectory()) { if (n > 0 && !PULAR.has(i.name)) andar(c, n - 1); } else if (reNome.test(i.name)) {
        try { achados.push({ arquivo: c, dados: JSON.parse(semBom(fs.readFileSync(c, 'utf8'))) }); } catch { /* não é JSON: não conta */ }
      }
    }
  };
  andar(path.dirname(path.resolve(arquivo)), nivel);
  return achados.sort((a, b) => a.arquivo.localeCompare(b.arquivo));
}

// Os roteiros perto do fluxo que apontam para ele, e os que não dizem de que fluxo são.
function roteirosDoFluxo(arquivo) {
  const alvo = path.resolve(arquivo); const doFluxo = []; const semFluxo = [];
  for (const { arquivo: c, dados } of jsonsPerto(arquivo, /(^|\.)roteiro\.json$/i)) {
    if (tipoDoArquivo(dados) !== 'roteiro') continue;
    if (typeof dados.fluxo !== 'string' || !dados.fluxo) semFluxo.push(c);
    else if (path.resolve(path.dirname(c), dados.fluxo) === alvo) doFluxo.push(c);
  }
  return { doFluxo, semFluxo };
}

// Agrupa os usos por nome: [{ nome, origem, gravam, leem, usos }], em ordem alfabética, sem as cópias que o
// Builder guarda no $cardContent. origem: 'contexto' (padrão), 'recurso', 'config', 'secret' ou 'sistema'.
function agrupar(usos, { origem = 'contexto' } = {}) {
  const mapa = new Map();
  for (const u of usos) {
    if (u.copia || u.origem !== origem) continue;
    if (!mapa.has(u.nome)) mapa.set(u.nome, { nome: u.nome, origem, gravam: 0, leem: 0, usos: [] });
    const g = mapa.get(u.nome);
    g[u.acesso === 'grava' ? 'gravam' : 'leem']++; g.usos.push(u);
  }
  return [...mapa.values()].sort((a, b) => a.nome.localeCompare(b.nome));
}

// O levantamento pronto para mostrar: { arquivos: [{ arquivo, tipo }], variaveis, recursos, montados, faltando }.
function variaveis(entradas) {
  const { lidos, faltando } = lerArquivos([].concat(entradas));
  const usos = lidos.flatMap((l) => l.usos);
  return {
    arquivos: lidos.map((l) => ({ arquivo: l.arquivo, tipo: l.tipo })),
    variaveis: agrupar(usos), recursos: agrupar(usos, { origem: 'recurso' }),
    montados: lidos.flatMap((l) => l.montados.filter((m) => !m.copia)), faltando,
  };
}

// ---------- textos ----------

const lugarDoUso = (u, relativo = (a) => a) => `${u.arquivo ? relativo(u.arquivo) : '(texto)'}:${u.linha}:${u.coluna}`;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const contagem = (g) => `${plural(g.gravam, 'grava', 'gravam')}, ${plural(g.leem, 'lê', 'leem')}`;

// nome: detalha uma variável; sem ele, uma linha por variável.
function relatorioVariaveis(r, { nome = null, relativo = (a) => a } = {}) {
  const l = [];
  if (!nome) {
    const larg = Math.max(8, ...r.variaveis.map((v) => v.nome.length));
    l.push(`${plural(r.variaveis.length, 'variável', 'variáveis')} em ${r.arquivos.map((a) => (a.arquivo ? relativo(a.arquivo) : a.tipo)).join(', ')}`, '');
    if (r.variaveis.length) {
      l.push(`${'variável'.padEnd(larg)}  gravam  leem`);
      r.variaveis.forEach((v) => l.push(`${v.nome.padEnd(larg)}  ${String(v.gravam).padStart(6)}  ${String(v.leem).padStart(4)}`));
      l.push('', 'Para ver onde cada uma aparece: --nome <variável>');
    }
  } else {
    const g = r.variaveis.find((v) => v.nome === nome);
    if (!g) {
      const perto = r.variaveis.filter((v) => v.nome.toLowerCase() === nome.toLowerCase()).map((v) => v.nome);
      l.push(`"${nome}" não aparece em ${r.arquivos.map((a) => (a.arquivo ? relativo(a.arquivo) : a.tipo)).join(', ')}.${perto.length ? ` Com outras maiúsculas: ${perto.join(', ')}.` : ''}`);
    } else {
      l.push(`${nome}: ${plural(g.usos.length, 'uso', 'usos')} (${contagem(g)})`);
      for (const [acesso, titulo] of [['grava', 'Gravam'], ['le', 'Leem']]) {
        const us = g.usos.filter((u) => u.acesso === acesso);
        if (us.length) { l.push('', `${titulo}:`); us.forEach((u) => l.push(...linhasDoUso(u, relativo))); }
      }
    }
    const m = r.montados.filter((x) => podeSer(x, nome));
    if (m.length) { l.push('', 'Nome montado na hora, que pode dar nesta variável (confira):'); m.forEach((u) => l.push(...linhasDoUso(u, relativo))); }
  }
  if (r.faltando.length) l.push('', ...r.faltando.map((f) => `! ${relativo(f)} é citado e não existe; os usos dele não aparecem aqui`));
  return l.join('\n');
}
const linhasDoUso = (u, relativo) => [`  ${lugarDoUso(u, relativo)}  ${[u.bloco, u.onde].filter(Boolean).join(' · ')}`, `      ${u.trecho}`];

module.exports = {
  lerReferencia, referenciasNoTexto, referenciasNoScript, podeSer, PREFIXOS_SISTEMA, NOMES_TIPO,
  usosDoFluxo, usosDoRoteiro, usosDaEspecificacao, tipoDoArquivo, lerUsos, lerArquivos, jsonsPerto, roteirosDoFluxo,
  agrupar, variaveis, relatorioVariaveis, lugarDoUso, linhasDoUso, plural, contagem,
};
