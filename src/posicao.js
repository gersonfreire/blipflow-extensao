'use strict';
// Posição de um valor dentro do texto JSON de um fluxo: a partir de um caminho (lista de chaves e
// índices, como ['bloco1', '$conditionOutputs', 0, 'stateId']), acha a linha e a coluna no arquivo.
// Serve para mostrar cada achado do validar e dos lints na linha certa (painel Problemas do editor).
// Linhas e colunas começam em 1; a coluna conta unidades UTF-16, como os índices de string do JavaScript
// e os editores. Sem dependências: um leitor de JSON próprio que só guarda onde cada valor começa e termina.

const SEP = '\u0000';
const chaveDe = (caminho) => caminho.map(String).join(SEP);

// Lê o texto e devolve um índice { caminho -> { inicio, fim, chave } } com os deslocamentos (fim exclusivo)
// de cada valor e, nos membros de objeto, onde começa o nome da chave.
function indexar(texto) {
  const mapa = new Map();
  let i = 0;
  const n = texto.length;
  if (texto.charCodeAt(0) === 0xfeff) i = 1;
  const erro = (msg) => { throw new Error(`JSON inválido na posição ${i}: ${msg}`); };
  const espacos = () => { while (i < n && (texto[i] === ' ' || texto[i] === '\t' || texto[i] === '\n' || texto[i] === '\r')) i++; };

  function lerString() {
    const ini = i; i++;
    while (i < n) {
      const c = texto[i];
      if (c === '\\') i += 2;
      else if (c === '"') { i++; return texto.slice(ini, i); }
      else i++;
    }
    return erro('string sem fim');
  }

  function valor(partes, chaveInicio, chaveFim) {
    espacos();
    const inicio = i;
    const c = texto[i];
    if (c === '{') {
      i++; espacos();
      if (texto[i] === '}') i++;
      else {
        for (;;) {
          espacos();
          if (texto[i] !== '"') erro('esperava o nome de uma chave');
          const ki = i;
          const k = JSON.parse(lerString());
          const kf = i;
          espacos();
          if (texto[i] !== ':') erro('esperava ":"');
          i++;
          valor([...partes, k], ki, kf);
          espacos();
          if (texto[i] === ',') { i++; continue; }
          if (texto[i] === '}') { i++; break; }
          erro('esperava "," ou "}"');
        }
      }
    } else if (c === '[') {
      i++; espacos();
      if (texto[i] === ']') i++;
      else {
        for (let k = 0; ; k++) {
          valor([...partes, k]);
          espacos();
          if (texto[i] === ',') { i++; continue; }
          if (texto[i] === ']') { i++; break; }
          erro('esperava "," ou "]"');
        }
      }
    } else if (c === '"') lerString();
    else {
      const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(texto.slice(i, i + 64));
      if (!m) erro(`valor inesperado ${JSON.stringify(texto.slice(i, i + 10))}`);
      i += m[0].length;
    }
    mapa.set(chaveDe(partes), { inicio, fim: i, chave: chaveInicio, chaveFim, composto: c === '{' || c === '[' });
  }

  valor([]);
  return { texto, mapa, linhas: iniciosDeLinha(texto) };
}

function iniciosDeLinha(texto) {
  const l = [0];
  for (let i = 0; i < texto.length; i++) if (texto.charCodeAt(i) === 10) l.push(i + 1);
  return l;
}

// Deslocamento (0..) -> { linha, coluna } a partir de 1. O \r de um CRLF fica no fim da linha anterior.
function linhaColuna(indice, deslocamento) {
  const l = indice.linhas;
  let a = 0; let b = l.length - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (l[m] <= deslocamento) a = m; else b = m - 1; }
  return { linha: a + 1, coluna: deslocamento - l[a] + 1 };
}

// Onde está o valor do caminho. Se o caminho não existe no texto (por exemplo, um campo que falta),
// usa o trecho mais longo que existe e marca exato: false. O trecho marcado é curto, para o editor
// não sublinhar dezenas de linhas: num valor simples, "chave": valor; num objeto ou lista, só o nome
// da chave (ou o primeiro caractere, na raiz ou num item de lista).
function localizar(indice, caminho = []) {
  for (let k = caminho.length; k >= 0; k--) {
    const x = indice.mapa.get(chaveDe(caminho.slice(0, k)));
    if (!x) continue;
    const ini = x.chave !== undefined ? x.chave : x.inicio;
    const fim = !x.composto ? x.fim : x.chaveFim !== undefined ? x.chaveFim : x.inicio + 1;
    const a = linhaColuna(indice, ini);
    const b = linhaColuna(indice, fim);
    return { linha: a.linha, coluna: a.coluna, fimLinha: b.linha, fimColuna: b.coluna, exato: k === caminho.length };
  }
  return { linha: 1, coluna: 1, fimLinha: 1, fimColuna: 1, exato: false };
}

// Dentro de um valor string do texto, o deslocamento no arquivo que corresponde ao caractere número
// `alvo` (0..) do texto já decodificado (\n, \", \uXXXX contam como um caractere cada).
// naChave: conta dentro do nome da chave do caminho, e não do valor dela.
function deslocamentoNaString(indice, caminho, alvo, { naChave = false } = {}) {
  const x = indice.mapa.get(chaveDe(caminho));
  if (!x) return null;
  const inicio = naChave ? x.chave : x.inicio;
  const fim = naChave ? x.chaveFim : x.fim;
  if (inicio === undefined || indice.texto[inicio] !== '"') return null;
  const t = indice.texto;
  let i = inicio + 1; let k = 0;
  while (i < fim - 1 && k < alvo) {
    if (t[i] === '\\') i += t[i + 1] === 'u' ? 6 : 2; else i++;
    k++;
  }
  return i;
}

// Linha e coluna (no arquivo) de um ponto de um script guardado como string JSON, dado pela linha e
// coluna dentro do script (a partir de 1). comprimento: quantos caracteres do script marcar.
function localizarNoScript(indice, caminho, fonte, { linha, coluna, comprimento = 1 }) {
  const linhas = String(fonte).split('\n');
  let alvo = 0;
  for (let k = 0; k < linha - 1 && k < linhas.length; k++) alvo += linhas[k].length + 1;
  alvo += Math.max(0, coluna - 1);
  const ini = deslocamentoNaString(indice, caminho, alvo);
  if (ini === null) return localizar(indice, caminho);
  const fim = deslocamentoNaString(indice, caminho, alvo + Math.max(1, comprimento));
  const a = linhaColuna(indice, ini);
  const b = linhaColuna(indice, fim);
  return { linha: a.linha, coluna: a.coluna, fimLinha: b.linha, fimColuna: b.coluna, exato: true };
}

// Deslocamentos { inicio, fim } (fim exclusivo) do valor de um caminho no texto, ou null se não existe.
function intervalo(indice, caminho) {
  const x = indice.mapa.get(chaveDe(caminho));
  return x ? { inicio: x.inicio, fim: x.fim } : null;
}

module.exports = { indexar, iniciosDeLinha, localizar, localizarNoScript, linhaColuna, deslocamentoNaString, intervalo };
