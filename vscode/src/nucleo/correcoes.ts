// Correção rápida para o achado "match" do lint-script: o Blip recusa .match(); com uma expressão
// regular literal (ou um texto), troca x.match(/re/) por /re/.exec(x), que devolve o mesmo, ou por
// /re/.test(x), quando o resultado só é usado como verdadeiro ou falso. Não depende do VS Code.

export interface Correcao { titulo: string; inicio: number; fim: number; texto: string; preferida: boolean }

const ehIdent = (c: string) => /[A-Za-z0-9_$]/.test(c);
const ABRE: Record<string, string> = { ')': '(', ']': '[' };

// Começo da expressão que recebe o .match (identificadores, membros, chamadas e índices), andando
// para trás a partir de "fim" (exclusivo). null se não for uma expressão simples.
function inicioDoReceptor(s: string, fim: number): number | null {
  let i = fim;
  for (;;) {
    const c = s[i - 1];
    if (c === ')' || c === ']') {
      let nivel = 0; let j = i - 1;
      for (; j >= 0; j--) {
        if (s[j] === c) nivel++;
        else if (s[j] === ABRE[c]) { nivel--; if (nivel === 0) break; }
        else if (s[j] === '"' || s[j] === "'" || s[j] === '`') return null; // texto dentro: não arrisca
      }
      if (j < 0) return null;
      i = j;
      if (c === ')' && !(i > 0 && ehIdent(s[i - 1]))) return i; // (expressão) entre parênteses
      continue;
    }
    if (c !== undefined && ehIdent(c)) {
      while (i > 0 && ehIdent(s[i - 1])) i--;
      if (/^\d/.test(s.slice(i))) return null;
      if (s[i - 1] === '.') { i--; continue; }
      return i;
    }
    return null;
  }
}

// Lê uma expressão regular literal (/…/flags) que começa em "i". Devolve o fim (exclusivo) e as flags.
function regexLiteral(s: string, i: number): { fim: number; corpo: string; flags: string } | null {
  if (s[i] !== '/') return null;
  let j = i + 1; let classe = false;
  for (; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '[') classe = true;
    else if (c === ']') classe = false;
    else if (c === '/' && !classe) break;
    else if (c === '\n') return null;
  }
  if (j >= s.length) return null;
  let k = j + 1;
  while (k < s.length && /[a-z]/.test(s[k])) k++;
  return { fim: k, corpo: s.slice(i + 1, j), flags: s.slice(j + 1, k) };
}

function textoLiteral(s: string, i: number): { fim: number; fonte: string } | null {
  const q = s[i];
  if (q !== '"' && q !== "'") return null;
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === q) return { fim: j + 1, fonte: s.slice(i, j + 1) };
  }
  return null;
}

// O resultado só é testado como verdadeiro ou falso? (if (…), !, &&, ||, ? :, while)
function usoBooleano(antes: string, depois: string): boolean {
  const a = antes.replace(/\s+$/, ''); const d = depois.replace(/^\s+/, '');
  if (/(\bif|\bwhile)\s*\($/.test(a) && d.startsWith(')')) return true;
  if (/(!|&&|\|\|)$/.test(a)) return true;
  if (/^(&&|\|\||\?)/.test(d)) return true;
  return false;
}

// Correções para o .match( que começa na coluna "coluna" (0 = início da linha; aponta para o ponto).
export function correcoesDeMatch(linha: string, coluna: number): Correcao[] {
  const m = /^\.match\s*\(\s*/.exec(linha.slice(coluna));
  if (!m) return [];
  const inicio = inicioDoReceptor(linha, coluna);
  if (inicio === null) return [];
  const receptor = linha.slice(inicio, coluna);
  const pArg = coluna + m[0].length;
  let padrao: string; let fimArg: number; let global = false;
  const re = regexLiteral(linha, pArg);
  if (re) {
    global = re.flags.includes('g');
    padrao = `/${re.corpo}/${re.flags.replace('g', '')}`;
    fimArg = re.fim;
  } else {
    const t = textoLiteral(linha, pArg);
    if (!t) return [];
    padrao = `new RegExp(${t.fonte})`;
    fimArg = t.fim;
  }
  const fecha = /^\s*\)/.exec(linha.slice(fimArg));
  if (!fecha) return [];
  const fim = fimArg + fecha[0].length;
  const booleano = usoBooleano(linha.slice(0, inicio), linha.slice(fim));
  const l: Correcao[] = [];
  l.push({ titulo: 'Trocar .match() por RegExp.test() (verdadeiro ou falso)', inicio, fim, texto: `${padrao}.test(${receptor})`, preferida: booleano || global });
  // Com a flag g, .match devolve todas as ocorrências e .exec só a primeira: aí não são equivalentes.
  if (!global) l.push({ titulo: 'Trocar .match() por RegExp.exec() (mesmo resultado)', inicio, fim, texto: `${padrao}.exec(${receptor})`, preferida: !booleano });
  return l;
}
