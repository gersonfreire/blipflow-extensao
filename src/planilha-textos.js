'use strict';
// Os textos do bot numa planilha CSV, para quem revisa fora do editor: exportar e ler de volta. Cada linha leva um código
// com o lugar do texto e uma impressão dele: é por ela que se sabe se o texto mudou no fluxo desde a exportação.
// Nada aqui grava: quem chama aplica as mudanças aceitas com trocarTextos (textos.js).
const crypto = require('crypto');
const S = require('./segredos');
const TX = require('./textos');

const COLUNAS = ['Bloco', 'Tipo', 'Texto atual', 'Texto novo', 'Observação', 'Código (não mude)'];
const SALVAR_COMO = 'no Excel, use Salvar como e escolha "CSV UTF-8 (delimitado por vírgulas)"';
// O que o CSV comum do Excel (windows-1252) tem além do latin1, de 0x80 a 0x9F; os espaços são posições sem uso.
const W1252 = '€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ';
const FORA_DO_1252 = new RegExp(`[^\\u0000-\\u007f\\u00a0-\\u00ff${W1252.replace(/ /g, '')}]+`, 'gu');

const impressao = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 10);
const comLF = (t) => t.replace(/\r\n?/g, '\n');
// Ao abrir a planilha, o Excel faria de "=1+1" uma fórmula, de "10/12" uma data e de "01" o número 1: esses textos vão com um
// apóstrofo na frente, que sai na volta. Um número simples, como o "1" de um menu, não muda e vai sem ele.
const mudaNoExcel = (t) => /^\s*[=+\-@]/.test(t) || (/^\s*\d[\d\s.,:/%-]*$/.test(t) && !/^(0|[1-9]\d{0,14})$/.test(t)) || /^(verdadeiro|falso|true|false)$/i.test(t);
const proteger = (t) => (mudaNoExcel(t.replace(/^'+/, '')) ? `'${t}` : t);
const desproteger = (t) => (t[0] === "'" && mudaNoExcel(t.replace(/^'+/, '')) ? t.slice(1) : t);

// "senha: digite aqui" é conversa; "senha: Loja2027" é uma senha.
const segredosDo = (texto) => [...S.segredosDe(texto, null), ...S.segredosNoTexto(texto, { comNomes: true }).filter((x) => /\d/.test(x))];

function observacao(item, oculto) {
  if (oculto) return 'Tem um valor oculto: a mudança não pode ser feita por aqui';
  return [...(item.limite ? [`Até ${item.limite} caracteres`] : []),
    ...(TX.variaveisDe(item.texto).length ? [`Mantenha ${[...new Set(TX.variaveisDe(item.texto))].map((v) => `{{${v}}}`).join(', ')}`] : []),
    ...(item.semCaminho ? ['O bot não chega a este bloco hoje'] : [])].join('. ');
}

// entrada: a de abrirEntrada (api.js). Devolve { csv, linhas, ocultos, porScript (os que ficaram de fora) }.
function exportarTextos(entrada) {
  const todos = TX.listarTextos(entrada); const itens = todos.filter((x) => x.editavel); let ocultos = 0;
  const linhas = itens.map((x) => {
    const segredos = segredosDo(x.texto); if (segredos.length) ocultos++;
    return [x.bloco, x.tipo, S.ocultador(segredos)(x.texto), '', observacao(x, segredos.length > 0), `T${impressao(x.id)}-${segredos.length ? 'oculto' : impressao(x.texto)}`];
  });
  const campo = (t) => `"${proteger(comLF(t)).replace(/"/g, '""')}"`;
  // Com BOM e ponto e vírgula, o Excel em português abre com dois cliques, com os acentos e as colunas certos.
  return { csv: `\uFEFF${[COLUNAS, ...linhas].map((l) => l.map(campo).join(';')).join('\r\n')}\r\n`, linhas: itens.length, ocultos, porScript: todos.length - itens.length };
}

// ---- a volta ----

// O texto do arquivo, e se ele veio sem UTF-8 (aí, um emoji já virou "?").
function decodificar(dados) {
  if (typeof dados === 'string') return { texto: dados, antigo: false };
  const b = Buffer.from(dados);
  if ((b[0] === 0x50 && b[1] === 0x4B) || (b[0] === 0xD0 && b[1] === 0xCF)) throw new Error(`esse arquivo é uma pasta de trabalho do Excel, não um CSV: ${SALVAR_COMO}`);
  if (b[0] === 0xFF && b[1] === 0xFE) return { texto: b.toString('utf16le'), antigo: false };
  const utf8 = b.toString('utf8');
  if (Buffer.from(utf8, 'utf8').equals(b)) return { texto: utf8, antigo: false };
  return { texto: b.toString('latin1').replace(/[\x80-\x9f]/g, (c) => W1252[c.charCodeAt(0) - 0x80]), antigo: true };
}

function lerCsv(texto, sep) {
  const linhas = [[]]; let campo = ''; let aspas = false;
  const fecharCampo = () => { linhas[linhas.length - 1].push(campo); campo = ''; };
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) { if (c !== '"') campo += c; else if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false; } else if (c === '"' && campo === '') aspas = true;
    else if (c === sep) fecharCampo();
    else if (c === '\n' || c === '\r') { if (c === '\r' && texto[i + 1] === '\n') i++; fecharCampo(); linhas.push([]); } else campo += c;
  }
  fecharCampo();
  return linhas;
}

const nomeDaColuna = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

// As linhas e onde está cada coluna. O separador depende de quem salvou: ponto e vírgula, vírgula ou tabulação.
function abrirPlanilha(texto) {
  for (const sep of [';', ',', '\t']) {
    const linhas = lerCsv(texto.replace(/^\uFEFF/, ''), sep);
    const nomes = linhas[0].map(nomeDaColuna); const coluna = (inicio) => nomes.findIndex((n) => n.startsWith(inicio));
    const c = { bloco: coluna('bloco'), atual: coluna('texto atual'), novo: coluna('texto novo'), codigo: coluna('codigo') };
    if (c.novo >= 0 && c.codigo >= 0) return { linhas, c };
  }
  throw new Error('não achei as colunas "Texto novo" e "Código" na primeira linha: use a planilha exportada por aqui, com o cabeçalho');
}

// Dois textos iguais a menos do que a planilha perde no caminho: as pontas e, sem UTF-8, os emojis.
const comparavel = (t, antigo) => { const x = comLF(t).trim(); return antigo ? x.replace(FORA_DO_1252, '?').replace(/\?+/g, '?') : x; };

// dados: os bytes do arquivo (ou o texto). Devolve, sem mudar o fluxo:
//   mudancas: [{ linha, id, blocoId, bloco, tipo, de (o texto do fluxo agora), para, conflito, naPlanilha, avisos }]; em conflito, o
//     texto do fluxo mudou desde a exportação, e naPlanilha é o que quem revisou viu;
//   problemas: [{ linha, texto }], as linhas que não dá para usar; iguais e vazias: quantas não pedem nada; avisos: do arquivo.
function lerPlanilhaDeTextos(entrada, dados) {
  const { texto, antigo } = decodificar(dados); const { linhas, c } = abrirPlanilha(texto);
  const itens = new Map(TX.listarTextos(entrada).map((x) => [impressao(x.id), x]));
  const mudancas = new Map(); const repetidas = new Set(); const problemas = []; let iguais = 0; let vazias = 0; let conhecidas = 0; let comCodigo = 0;
  linhas.forEach((campos, i) => {
    if (i === 0 || campos.every((x) => !x.trim())) return;
    const linha = i + 1; const ler = (k) => (c[k] < 0 ? '' : campos[c[k]] || '');
    const novo = comLF(desproteger(ler('novo'))); const atual = comLF(desproteger(ler('atual'))); const vazia = !novo.trim();
    const problema = (t) => problemas.push({ linha, texto: `linha ${linha}${ler('bloco') ? ` (${desproteger(ler('bloco'))})` : ''}: ${t}` });
    const m = /^T([0-9a-f]{10})-([0-9a-f]{10}|oculto)$/.exec(ler('codigo').trim());
    if (!m) { if (vazia) vazias++; else problema('o código da última coluna foi mudado ou apagado'); return; }
    comCodigo++;
    const item = itens.get(m[1]); if (item) conhecidas++;
    if (vazia) {
      if (item && m[2] === impressao(item.texto) && c.atual >= 0 && comparavel(atual, antigo) !== comparavel(item.texto, antigo)) problema('a mudança foi feita em "Texto atual"; passe-a para "Texto novo"');
      else vazias++;
      return;
    }
    if (!item) { problema('esse texto não está mais no fluxo'); return; }
    if (!item.editavel) { problema(`esse texto não dá para mudar por aqui: ${item.motivo}`); return; }
    if (m[2] === 'oculto' || segredosDo(item.texto).length) { problema('o texto tem um valor oculto; mude direto no fluxo'); return; }
    if (novo.trim() === comLF(item.texto).trim()) { iguais++; return; }
    const para = item.texto.includes('\r\n') ? novo.replace(/\n/g, '\r\n') : novo;
    const outra = mudancas.get(item.id);
    if (outra || repetidas.has(item.id)) {
      if (outra && outra.para === para) return;
      if (outra) { mudancas.delete(item.id); repetidas.add(item.id); }
      problema(`há mais de um texto novo para o mesmo texto${outra ? ` (o outro está na linha ${outra.linha})` : ''}; deixe só um`);
      return;
    }
    const conflito = m[2] !== impressao(item.texto);
    const perdidos = antigo && novo.includes('?') ? (item.texto.match(FORA_DO_1252) || []).filter((x) => !novo.includes(x)) : [];
    mudancas.set(item.id, {
      linha, id: item.id, blocoId: item.blocoId, bloco: item.bloco, tipo: item.tipo, de: item.texto, para, conflito, naPlanilha: conflito ? atual : null,
      avisos: [...TX.avisosDoNovo(entrada, item, para), ...(perdidos.length ? [{ tipo: 'caracteres', texto: `a planilha foi salva sem UTF-8 e perdeu ${[...new Set(perdidos)].join(' ')}` }] : [])],
    });
  });
  if (comCodigo && !conhecidas) throw new Error('nenhuma linha desta planilha é deste fluxo: confira se ela foi exportada dele');
  return { mudancas: [...mudancas.values()], problemas, iguais, vazias, avisos: antigo ? [`A planilha não está em UTF-8, e os emojis podem ter virado "?". Se houver algum no texto novo, ${SALVAR_COMO}.`] : [] };
}

module.exports = { exportarTextos, lerPlanilhaDeTextos };
