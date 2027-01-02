'use strict';
// O "Executar script" do Blip não roda no V8: usa um interpretador próprio (Take.Jint.Unnoficial 4.0.4, no pacote
// Take.Blip.Builder 0.8.3), que trata const e let como var. Lá, declarar de novo o nome de um parâmetro e mudar um const
// funcionam; no V8 são erros. Aqui, a fonte é passada para var antes de rodar, no mesmo tamanho, para a linha e a coluna
// de um erro continuarem certas. O Script 2.0 roda no V8 e não passa por aqui.
const vm = require('vm');

const ANTES_DE_REGEX = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'instanceof']);

// Percorre o código e pula textos, crases (menos o que está em ${ }), comentários e expressões regulares.
function comVar(fonte) {
  let saida = ''; let i = 0; let antes = ''; // antes: o último sinal ou palavra, que diz se "/" começa uma expressão regular
  const chaves = []; // true: a chave abriu num ${ e, ao fechar, volta para a crase
  const copiar = (ate) => { saida += fonte.slice(i, ate); i = ate; };
  const crase = () => {
    let j = i;
    while (j < fonte.length) {
      if (fonte[j] === '\\') j += 2;
      else if (fonte[j] === '`') { copiar(j + 1); antes = 'x'; return; }
      else if (fonte[j] === '$' && fonte[j + 1] === '{') { copiar(j + 2); chaves.push(true); antes = '{'; return; }
      else j++;
    }
    copiar(fonte.length);
  };
  while (i < fonte.length) {
    const c = fonte[i]; const resto = (re) => { re.lastIndex = i; const m = re.exec(fonte); return m ? m[0] : ''; };
    let t;
    if ((t = resto(/\s+|\/\/[^\n]*|\/\*[^]*?\*\//y))) copiar(i + t.length);
    else if (c === '`') { copiar(i + 1); crase(); }
    else if ((t = resto(/"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'/y))) { copiar(i + t.length); antes = 'x'; }
    else if (c === '/' && (!/^[\w$)\]}]/.test(antes) || ANTES_DE_REGEX.has(antes)) && (t = resto(/\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y))) { copiar(i + t.length); antes = 'x'; }
    else if ((t = resto(/[\p{L}\p{N}_$]+/uy))) {
      const declara = (t === 'const' || t === 'let') && antes !== '.' && /^\s*[\p{L}_$[{]/u.test(fonte.slice(i + t.length, i + t.length + 200)) && !/^\s+(?:in|of|instanceof)\b/.test(fonte.slice(i + t.length, i + t.length + 200));
      if (declara) { saida += 'var'.padEnd(t.length); i += t.length; } else copiar(i + t.length);
      antes = t;
    } else {
      copiar(i + 1); antes = c;
      if (c === '{') chaves.push(false); else if (c === '}' && chaves.pop()) crase();
    }
  }
  return saida;
}

const compila = (fonte) => { try { new vm.Script(fonte); return null; } catch (e) { return e; } };

// A fonte como o "Executar script" do Blip a entende. Um erro que não seja de declaração repetida continua aparecendo.
function comoNoExecutarScript(fonte) {
  const erro = compila(fonte);
  if (erro && !/has already been declared/.test(erro.message)) return fonte;
  const trocada = comVar(fonte);
  return !erro && compila(trocada) ? fonte : trocada;
}

module.exports = { comoNoExecutarScript, comVar };
