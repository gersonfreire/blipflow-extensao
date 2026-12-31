'use strict';
const { blocos, igual, IGNORADOS, semSentido } = require('./flow');
const { mascaraDe } = require('./segredos-fluxo');

const LIMITE_CAMPOS = 20;

// Campos que diferem entre dois valores (ignora $$hashKey e $connId), com o valor de cada lado.
// Cada item: { partes: [chaves do caminho], antes, depois }.
function mudancas(a, b, partes = [], saida = [], limite = LIMITE_CAMPOS) {
  if (saida.length >= limite || igual(a, b)) return saida;
  const objA = a && typeof a === 'object';
  const objB = b && typeof b === 'object';
  if (!objA || !objB || Array.isArray(a) !== Array.isArray(b)) { saida.push({ partes, antes: a, depois: b }); return saida; }
  // Uma chave só fica de fora se não diz nada nos dois lados.
  const conta = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && !semSentido(o, k);
  const chaves = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => conta(a, k) || conta(b, k)));
  for (const k of chaves) mudancas(a[k], b[k], [...partes, k], saida, limite);
  return saida;
}

const caminhoTexto = (partes) => partes.join('.') || '(raiz)';

// Caminhos que diferem entre dois valores (ignora $$hashKey e $connId).
function caminhos(a, b, base = '', saida = [], limite = LIMITE_CAMPOS) {
  const prefixo = base ? base.split('.') : [];
  return saida.concat(mudancas(a, b, prefixo, [], limite - saida.length).map((m) => caminhoTexto(m.partes)));
}

function diffFluxos(antes, depois) {
  // Os valores saem daqui já sem os segredos: vale para o texto, o --json, o --md e o pacote.
  const ocultar = mascaraDe(antes, depois);
  const A = new Map(blocos(antes));
  const B = new Map(blocos(depois));
  const adicionados = [];
  const removidos = [];
  const alterados = [];
  for (const [id, b] of B) if (!A.has(id)) adicionados.push({ id, titulo: b.$title });
  for (const [id, b] of A) {
    if (!B.has(id)) { removidos.push({ id, titulo: b.$title }); continue; }
    // Um a mais que o limite só para saber se a lista foi cortada.
    const m = mudancas(b, B.get(id), [], [], LIMITE_CAMPOS + 1);
    if (!m.length) continue;
    const lista = m.slice(0, LIMITE_CAMPOS).map((x) => ({ partes: x.partes, antes: ocultar(x.antes), depois: ocultar(x.depois) }));
    alterados.push({ id, titulo: B.get(id).$title, tituloAntes: b.$title, campos: lista.map((x) => caminhoTexto(x.partes)), mudancas: lista, maisCampos: m.length > LIMITE_CAMPOS });
  }
  return { adicionados, removidos, alterados, iguais: !adicionados.length && !removidos.length && !alterados.length };
}

function relatorioDiff(d, max = Infinity) {
  const l = [`Adicionados: ${d.adicionados.length} · Removidos: ${d.removidos.length} · Alterados: ${d.alterados.length}`];
  d.adicionados.forEach((x) => l.push(`  + ${x.titulo}`));
  d.removidos.forEach((x) => l.push(`  - ${x.titulo}`));
  d.alterados.forEach((x) => l.push(`  ~ ${x.titulo}  [${x.campos.slice(0, 4).join(', ')}${x.campos.length > 4 ? ', …' : ''}]`));
  if (l.length > max + 1) { const resto = l.length - 1 - max; l.length = max + 1; l.push(`  … e mais ${resto} linha(s)`); }
  return l.join('\n');
}

// ---------- Relatório em Markdown (diff --md), para colar no card do chamado ----------

const MAX_VALOR = 80; // caracteres de um valor numa célula da tabela
const MAX_LINHAS_TEXTO = 400; // acima disso não compara linha a linha
const CONTEXTO = 2; // linhas iguais mostradas em volta de cada mudança

// Escapa o que o Markdown leria como formatação em títulos de blocos e nomes de arquivos.
const escMd = (s) => String(s).replace(/[\\`*_[\]<>|#~]/g, (c) => `\\${c}`).replace(/\r?\n/g, ' ');

const semMarcas = (k, v) => (IGNORADOS.has(k) ? undefined : v);
function textoDoValor(v) {
  if (v === undefined) return null;
  if (typeof v === 'string') return v;
  return JSON.stringify(v, semMarcas);
}

// Valor curto, numa linha, dentro de `código`, seguro numa célula de tabela.
function celula(v) {
  const t = textoDoValor(v);
  if (t === null) return '*(ausente)*';
  if (t === '') return '*(vazio)*';
  let s = t.replace(/\r?\n/g, '⏎');
  const total = s.length;
  if (s.length > MAX_VALOR) s = `${s.slice(0, MAX_VALOR)}…`;
  s = s.replace(/\|/g, '\\|');
  const crases = (s.match(/`+/g) || []).reduce((m, x) => Math.max(m, x.length), 0);
  const cerca = '`'.repeat(crases + 1);
  const pad = crases ? ' ' : '';
  return `${cerca}${pad}${s}${pad}${cerca}${total > MAX_VALOR ? ` (${total} caracteres)` : ''}`;
}

// Diferença por linhas (maior subsequência comum), com CONTEXTO linhas iguais em volta.
function diffLinhas(a, b) {
  const A = a.split(/\r?\n/);
  const B = b.split(/\r?\n/);
  if (A.length > MAX_LINHAS_TEXTO || B.length > MAX_LINHAS_TEXTO) return null;
  const n = A.length; const m = B.length;
  const T = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i][j] = A[i] === B[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
  const ops = [];
  let i = 0; let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { ops.push([' ', A[i]]); i++; j++; } else if (i < n && (j === m || T[i + 1][j] >= T[i][j + 1])) { ops.push(['-', A[i]]); i++; } else { ops.push(['+', B[j]]); j++; }
  }
  const mostrar = ops.map(() => false);
  ops.forEach(([t], k) => { if (t !== ' ') for (let x = Math.max(0, k - CONTEXTO); x <= Math.min(ops.length - 1, k + CONTEXTO); x++) mostrar[x] = true; });
  const linhas = [];
  let pulou = false;
  ops.forEach(([t, l], k) => {
    if (!mostrar[k]) { pulou = true; return; }
    if (pulou && linhas.length) linhas.push('@@ … @@');
    pulou = false;
    linhas.push(`${t}${l}`);
  });
  return linhas;
}

// Bloco de código que o conteúdo não consegue fechar.
function cercado(linhas, lingua = '') {
  const maior = linhas.reduce((mx, l) => Math.max(mx, ...((l.match(/`+/g) || ['']).map((x) => x.length))), 0);
  const cerca = '`'.repeat(Math.max(3, maior + 1));
  return [`${cerca}${lingua}`, ...linhas, cerca];
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// d: resultado de diffFluxos. info: { antes, depois } (nomes mostrados), { blocosAntes, blocosDepois }, titulo.
function relatorioDiffMd(d, info = {}) {
  const l = [`## ${info.titulo ? escMd(info.titulo) : 'Diferenças do fluxo'}`, ''];
  const qtd = (n) => (n === undefined ? '' : ` (${plural(n, 'bloco', 'blocos')})`);
  if (info.antes) l.push(`- Antes: \`${String(info.antes).replace(/`/g, "'")}\`${qtd(info.blocosAntes)}`);
  if (info.depois) l.push(`- Depois: \`${String(info.depois).replace(/`/g, "'")}\`${qtd(info.blocosDepois)}`);
  if (d.iguais) {
    l.push('- Resultado: **nenhuma diferença** (ignorando `$$hashKey` e `$connId`, que o Builder muda sozinho)');
    return l.join('\n') + '\n';
  }
  l.push(`- Resultado: ${plural(d.adicionados.length, 'bloco adicionado', 'blocos adicionados')} · ${plural(d.removidos.length, 'removido', 'removidos')} · ${plural(d.alterados.length, 'alterado', 'alterados')}`);
  l.push('- Comparação ignora `$$hashKey` e `$connId`; listas são comparadas por posição.');

  const tabelaBlocos = (titulo, itens) => {
    if (!itens.length) return;
    l.push('', `### ${titulo} (${itens.length})`, '', '| Bloco | Id |', '|---|---|');
    itens.forEach((x) => l.push(`| ${escMd(x.titulo || '(sem título)')} | ${celula(x.id)} |`));
  };
  tabelaBlocos('Adicionados', d.adicionados);
  tabelaBlocos('Removidos', d.removidos);

  if (d.alterados.length) {
    l.push('', `### Alterados (${d.alterados.length})`);
    for (const x of d.alterados) {
      const renomeado = x.tituloAntes !== undefined && x.tituloAntes !== x.titulo ? ` (antes: ${escMd(x.tituloAntes || '(sem título)')})` : '';
      l.push('', `#### ${escMd(x.titulo || '(sem título)')}${renomeado}`, '', `Id ${celula(x.id)}`, '', '| Campo | Antes | Depois |', '|---|---|---|');
      const textos = [];
      for (const m of x.mudancas) {
        const campo = caminhoTexto(m.partes);
        l.push(`| ${celula(campo)} | ${celula(m.antes)} | ${celula(m.depois)} |`);
        if (typeof m.antes === 'string' && typeof m.depois === 'string' && /\n/.test(m.antes + m.depois)) textos.push({ campo, linhas: diffLinhas(m.antes, m.depois), antes: m.antes, depois: m.depois });
      }
      if (x.maisCampos) l.push('', `Mostrando os ${LIMITE_CAMPOS} primeiros campos alterados deste bloco; há mais.`);
      for (const t of textos) {
        l.push('', `Texto de ${celula(t.campo)}, linha a linha:`, '');
        if (t.linhas) l.push(...cercado(t.linhas, 'diff'));
        else l.push(`Texto longo demais para comparar aqui (${t.antes.split('\n').length} → ${t.depois.split('\n').length} linhas). Compare os arquivos num editor.`);
      }
    }
  }
  return l.join('\n') + '\n';
}

module.exports = { caminhos, mudancas, diffFluxos, relatorioDiff, relatorioDiffMd, diffLinhas, celula, escMd, cercado, plural };
