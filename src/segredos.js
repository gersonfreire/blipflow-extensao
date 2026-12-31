'use strict';
// O que parece senha, token ou chave, e como esconder. Vale para tudo o que a conversa simulada mostra ou
// grava: a tela, o --json, o cenário salvo, a comparação de conversas e a pasta do preparar-conversa.
//
// Um valor é tratado como segredo:
//   - pelo nome de quem o guarda (variável, Recurso, campo de JSON, parâmetro de URL): token, senha, secret, pin…;
//   - pela cara: "Key …", "Bearer …" e "Basic …", JWT, cartão válido e código de 32 ou mais caracteres com letras e números;
//   - dentro de um texto: ?token=…, "senha: …" num Recurso, https://usuario:senha@…, um JWT ou um "Bearer …" no meio.
// Não dá para reconhecer tudo: um código curto num lugar de nome neutro ("acesso": "ab12") passa. Um GUID entra
// como código longo, mesmo quando é só um identificador.
const OCULTO = '(oculto)';
const VALOR_FICTICIO = 'valor-ficticio'; // o que o preparar-conversa põe no lugar de um secret.*: não é segredo
const MIN_SEGREDO = 4;    // segredo menor que isto não é procurado nos textos (apareceria por acaso)
const MIN_EM_TEXTO = 8;   // a partir daqui, é trocado também quando está colado em outras letras

// "tokenCadastro", "api_key" → ['token', 'cadastro'], ['api', 'key'].
const palavras = (nome) => String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

const PALAVRAS_DE_SEGREDO = new Set(['token', 'senha', 'password', 'passwd', 'pwd', 'secret', 'segredo', 'apikey', 'accesskey', 'authorization', 'credencial', 'credential', 'jwt', 'cvv', 'pin']);
const PARES_DE_SEGREDO = ['api key', 'access key', 'private key', 'chave acesso', 'chave api', 'chave secreta', 'chave privada'];
function nomeDeSegredo(nome) {
  const p = palavras(nome);
  return p.some((x) => PALAVRAS_DE_SEGREDO.has(x)) || PARES_DE_SEGREDO.some((par) => ` ${p.join(' ')} `.includes(` ${par} `));
}

function luhn(d) {
  let soma = 0;
  for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } soma += n; }
  return soma % 10 === 0;
}

// Cabeçalho de autenticação, JWT, cartão ou um código longo que mistura letras e números.
function caraDeSegredo(valor) {
  const v = String(valor).trim();
  if (/^(key|bearer|basic)\s+\S{8,}$/i.test(v)) return true;
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]*$/.test(v)) return true;
  if (/^[3-6]\d{3}[ -]?\d{4}[ -]?\d{4}[ -]?\d{3,4}$/.test(v) && luhn(v.replace(/\D/g, ''))) return true;
  // Sem nenhum caractere repetido, é um alfabeto (o de um base64 escrito num script), não um código.
  return /^[A-Za-z0-9+/_=.-]{32,}$/.test(v) && /\d/.test(v) && /[A-Za-z]/.test(v) && new Set(v).size < v.length;
}

const mesmaForma = (s) => String(s).replace(/\p{Lu}/gu, 'X').replace(/\p{Ll}/gu, 'x').replace(/\d/g, '0');

// Percorre os textos de um valor, com o nome da chave de cada um. Um texto que é JSON é percorrido por dentro.
function folhas(valor, nome, fn) {
  if (valor === null || valor === undefined || typeof valor === 'boolean') return;
  if (Array.isArray(valor)) { valor.forEach((x) => folhas(x, nome, fn)); return; }
  if (typeof valor === 'object') { Object.entries(valor).forEach(([k, x]) => folhas(x, nomeDeSegredo(nome) ? nome : k, fn)); return; }
  const s = String(valor);
  if (/^\s*[[{]/.test(s)) { try { folhas(JSON.parse(s), nome, fn); return; } catch { /* não é JSON: vale o texto */ } }
  fn(s, nome);
}

// tokenValido = "true", senhaOk = "sim": o nome é de segredo, mas o valor é uma resposta, não um segredo.
const COMUM = /^(true|false|null|undefined|sim|n[ãa]o|ok|erro|error|falha|falhou|sucesso|success|(in)?v[áa]lid[oa]|(in)?valid|expirad[oa]|expired|vazi[oa]|empty)$/i;
// "Key {{resource.chave}}" cita o segredo sem trazê-lo: só conta o que sobra fora das chaves.
const soReferencia = (v) => v.includes('{{') && v.replace(/\{\{[^{}]*\}\}/g, '').replace(/^\s*(key|bearer|basic)\b/i, '').replace(/[^\p{L}\p{N}]/gu, '').length < MIN_SEGREDO;
const jaTrocado = (v) => mesmaForma(v) === v || v === OCULTO || v === VALOR_FICTICIO; // "xxxx-0000" e "(oculto)"

// "avisoSenha": "Senha inválida, tente de novo" é um texto para a pessoa, não uma senha.
const ehFrase = (v) => !/^(key|bearer|basic)\s/i.test(v) && /^\p{L}+[,.;:!?]*\s+\p{L}/u.test(v);

// Um segredo é um valor com nome ou cara de senha ou token. frases: false conta também um texto com cara de
// frase (a resposta que a pessoa digitou numa variável "senha").
const ehSegredo = (nome, valor, { frases = true } = {}) => valor.length >= MIN_SEGREDO && !jaTrocado(valor) && !COMUM.test(valor) && !soReferencia(valor)
  && ((nomeDeSegredo(nome) && !(frases && ehFrase(valor))) || caraDeSegredo(valor));

// Os segredos no meio de um texto. comNomes: também "senha: abc123" e "token=abc123" (num Recurso; numa mensagem
// do bot, "sua senha: digite" não é segredo). codigo: num script, só o que está entre aspas (var token = 'abc123').
function segredosNoTexto(texto, { comNomes = false, codigo = false } = {}) {
  const l = [];
  for (const m of texto.matchAll(/[?&]([\w.-]+)=([^&#\s"'<>]+)/g)) if (ehSegredo(m[1], m[2])) l.push(m[2]);
  for (const m of texto.matchAll(/:\/\/[^\s:/@]+:([^\s/@]{4,})@/g)) if (ehSegredo('senha', m[1])) l.push(m[1]);
  for (const m of texto.matchAll(/\b(?:key|bearer|basic)\s+([A-Za-z0-9+/_=.-]{16,})/gi)) if (/\d/.test(m[1]) || /[a-z][A-Z]/.test(m[1])) l.push(m[1]);
  for (const m of texto.matchAll(/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g)) l.push(m[0]);
  if (comNomes) for (const m of texto.matchAll(/([\p{L}\p{N}_.-]+)["']?\s*[:=]\s*["']?([^\s"',;&]+)/gu)) if (ehSegredo(m[1], m[2])) l.push(m[2]);
  if (codigo) {
    for (const m of texto.matchAll(/([\p{L}\p{N}_$-]+)["']?\s*[:=]\s*(["'`])((?:(?!\2)[^\\\n])+)\2/gu)) if (ehSegredo(m[1], m[3])) l.push(m[3]);
    for (const m of texto.matchAll(/(["'`])((?:(?!\1)[^\\\n])+)\1/g)) if (ehSegredo(null, m[2])) l.push(m[2]);
  }
  return l;
}

// Os segredos de um valor: pelo nome da chave, pela cara do texto ou no meio dele.
function segredosDe(valor, nome, opcoes) {
  const l = [];
  folhas(valor, nome, (s, k) => {
    const v = s.trim();
    if (ehSegredo(k, v)) l.push(v); else l.push(...segredosNoTexto(v, opcoes));
  });
  return [...new Set(l)];
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Devolve uma função que troca, num texto, cada segredo da lista por "(oculto)". Os curtos só saem quando não
// estão no meio de outra palavra ("1234" não estraga "PED12345"); também saem escritos dentro de um JSON.
function ocultador(segredos, marca = OCULTO) {
  const formas = new Set();
  for (const s of segredos) { if (!s || s.length < MIN_SEGREDO) continue; formas.add(s); formas.add(JSON.stringify(s).slice(1, -1)); formas.add(encodeURIComponent(s)); }
  if (!formas.size) return (t) => t;
  const partes = [...formas].sort((a, b) => b.length - a.length).map((s) => (s.length >= MIN_EM_TEXTO ? escRe(s) : `(?<![\\p{L}\\p{N}])${escRe(s)}(?![\\p{L}\\p{N}])`));
  const re = new RegExp(partes.join('|'), 'gu');
  return (t) => t.replace(re, () => marca);
}

// O valor com cada segredo dele trocado por "(oculto)", no mesmo formato (texto, JSON ou objeto). O resto não
// muda. exceto: textos que não são segredo, mesmo parecendo (os ids dos blocos). Devolve { valor, ocultos }.
function ocultarValor(valor, nome, { exceto = new Set() } = {}) {
  let ocultos = 0;
  const noTexto = (s, k) => {
    const v = s.trim();
    if (exceto.has(v)) return s;
    if (ehSegredo(k, v)) { ocultos++; return s.replace(v, () => OCULTO); }
    const achados = segredosNoTexto(s, { comNomes: true }).filter((x) => !exceto.has(x));
    if (!achados.length) return s;
    ocultos += achados.length;
    return ocultador(achados)(s);
  };
  const andar = (v, k) => {
    if (Array.isArray(v)) return v.map((x) => andar(x, k));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([c, x]) => [c, andar(x, nomeDeSegredo(k) ? k : c)]));
    if (typeof v === 'number') { const t = String(v); return !exceto.has(t) && ehSegredo(k, t) ? (ocultos++, OCULTO) : v; }
    if (typeof v !== 'string') return v;
    if (/^\s*[[{]/.test(v)) {
      let dentro; try { dentro = JSON.parse(v); } catch { return noTexto(v, k); }
      const antes = ocultos; const novo = andar(dentro, k);
      return ocultos === antes ? v : JSON.stringify(novo, null, /\n/.test(v) ? 2 : 0);
    }
    return noTexto(v, k);
  };
  return { valor: andar(valor, nome), ocultos };
}

module.exports = { OCULTO, VALOR_FICTICIO, MIN_SEGREDO, palavras, nomeDeSegredo, caraDeSegredo, mesmaForma, folhas, ehSegredo, segredosNoTexto, segredosDe, ocultador, ocultarValor };
