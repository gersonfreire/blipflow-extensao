'use strict';
// Biblioteca de funções do Blip, guardada no projeto: uma pasta com um biblioteca.json (a lista das
// funções, com chave, descrição e variáveis de entrada) e um .js por função, com o conteúdo que vai no
// campo "Conteúdo da função" do portal. Tudo offline: a ajuda do Blip não documenta como a API entrega
// a Biblioteca nem como o Builder guarda a ação "Função da biblioteca" no fluxo, então o blipflow não
// lê nem grava a Biblioteca do contrato. Aqui só se confere o que está na pasta, com as mesmas regras do
// lint-script, e se cria uma função nova.
//
// O que a ajuda do Blip diz (artigo "Biblioteca de funções: crie e compartilhe funções globais em seus
// bots", consultado em 23/12/2026): a Biblioteca é do contrato inteiro; cada função tem chave (o nome,
// com letras maiúsculas ou minúsculas, sem espaços nem caracteres especiais), descrição opcional,
// variáveis de entrada e o código JavaScript. Não diz se o código precisa de uma função com nome certo,
// qual versão do JavaScript roda nem como a saída volta para o fluxo: isso fica "a confirmar".
const fs = require('fs');
const path = require('path');
const { lintScript } = require('./lint-script');

const ARQUIVO = 'biblioteca.json';
const CHAVES_TOPO = new Set(['descricao', 'v2', 'funcoes']);
const CHAVES_FUNCAO = new Set(['chave', 'descricao', 'entradas', 'arquivo', 'funcao']);
const RE_CHAVE = /^[A-Za-z0-9]+$/;
const RE_VARIAVEL = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const texto = (v) => (typeof v === 'string' ? v.trim() : '');
const lerTexto = (arq) => fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, '');

// A pasta da Biblioteca: a informada ou, se ela não tem biblioteca.json, a subpasta "biblioteca".
function pastaDaBiblioteca(pasta = 'biblioteca') {
  const p = path.resolve(pasta);
  if (fs.existsSync(path.join(p, ARQUIVO))) return p;
  const sub = path.join(p, 'biblioteca');
  if (fs.existsSync(path.join(sub, ARQUIVO))) return sub;
  return p;
}

// Lê a pasta: o biblioteca.json e o código de cada função. Não roda nada. problemas: { nivel, msg,
// caminho (no biblioteca.json, quando o problema é de lá), chave, arquivo }. manifesto: o texto do
// biblioteca.json, quando ele está aberto num editor e ainda não foi salvo.
function lerBiblioteca(pasta, { manifesto: textoManifesto } = {}) {
  const raiz = pastaDaBiblioteca(pasta);
  const problemas = [];
  const p = (nivel, msg, extra = {}) => problemas.push({ nivel, msg, caminho: null, chave: null, arquivo: null, ...extra });
  const manifesto = path.join(raiz, ARQUIVO);
  if (typeof textoManifesto !== 'string' && !fs.existsSync(manifesto)) {
    p('erro', `${ARQUIVO} não existe em ${raiz}; crie com "blipflow biblioteca nova <chave>"`);
    return { pasta: raiz, descricao: '', v2: false, funcoes: [], problemas, avulsos: [] };
  }
  let dados;
  try { dados = JSON.parse(typeof textoManifesto === 'string' ? textoManifesto.replace(/^\uFEFF/, '') : lerTexto(manifesto)); } catch (e) {
    p('erro', `${ARQUIVO} não é um JSON válido: ${e.message}`);
    return { pasta: raiz, descricao: '', v2: false, funcoes: [], problemas, avulsos: [] };
  }
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) dados = {};
  for (const k of Object.keys(dados)) if (!CHAVES_TOPO.has(k)) p('erro', `chave desconhecida "${k}" no ${ARQUIVO} (válidas: ${[...CHAVES_TOPO].join(', ')})`, { caminho: [k] });
  if (dados.v2 !== undefined && typeof dados.v2 !== 'boolean') p('erro', '"v2" precisa ser true ou false', { caminho: ['v2'] });
  const v2 = dados.v2 === true;
  if (!Array.isArray(dados.funcoes)) p('erro', `"funcoes" precisa ser uma lista`, { caminho: ['funcoes'] });
  const funcoes = [];
  const chaves = new Set();
  const arquivos = new Set();
  (Array.isArray(dados.funcoes) ? dados.funcoes : []).forEach((f, i) => {
    const onde = ['funcoes', i];
    if (!f || typeof f !== 'object' || Array.isArray(f)) { p('erro', `função ${i + 1}: precisa ser um objeto`, { caminho: onde }); return; }
    for (const k of Object.keys(f)) if (!CHAVES_FUNCAO.has(k)) p('erro', `função ${i + 1}: chave desconhecida "${k}" (válidas: ${[...CHAVES_FUNCAO].join(', ')})`, { caminho: [...onde, k] });
    const chave = texto(f.chave);
    if (!chave) { p('erro', `função ${i + 1}: sem "chave" (o nome da função no portal)`, { caminho: onde }); return; }
    if (!RE_CHAVE.test(chave)) p('erro', `"${chave}": a chave só pode ter letras (e números), sem espaços nem caracteres especiais`, { caminho: [...onde, 'chave'], chave });
    else if (/\d/.test(chave)) p('aviso', `"${chave}": a ajuda do Blip fala só de letras na chave; confira no portal se aceita números`, { caminho: [...onde, 'chave'], chave });
    if (chaves.has(chave.toLowerCase())) p('erro', `chave repetida: "${chave}"`, { caminho: [...onde, 'chave'], chave });
    chaves.add(chave.toLowerCase());
    let entradas = [];
    if (f.entradas !== undefined) {
      if (!Array.isArray(f.entradas)) p('erro', `"${chave}": "entradas" precisa ser uma lista de nomes de variáveis`, { caminho: [...onde, 'entradas'], chave });
      else {
        entradas = f.entradas.map((x) => texto(x));
        entradas.forEach((e, j) => { if (!RE_VARIAVEL.test(e)) p('erro', `"${chave}": entrada ${j + 1} ("${e}") não é um nome de variável`, { caminho: [...onde, 'entradas', j], chave }); });
      }
    }
    const funcao = f.funcao === undefined ? null : texto(f.funcao);
    if (f.funcao !== undefined && !RE_VARIAVEL.test(funcao)) p('erro', `"${chave}": "funcao" precisa ser o nome de uma função JavaScript`, { caminho: [...onde, 'funcao'], chave });
    const arquivo = texto(f.arquivo) || `${chave}.js`;
    if (path.isAbsolute(arquivo) || arquivo.split(/[\\/]/).includes('..')) { p('erro', `"${chave}": "arquivo" precisa ficar dentro da pasta da Biblioteca`, { caminho: [...onde, 'arquivo'], chave }); return; }
    arquivos.add(path.normalize(arquivo).toLowerCase());
    const caminho = path.join(raiz, arquivo);
    let codigo = null;
    if (!fs.existsSync(caminho)) p('erro', `"${chave}": o arquivo ${arquivo} não existe`, { caminho: [...onde, f.arquivo !== undefined ? 'arquivo' : 'chave'], chave, arquivo });
    else codigo = lerTexto(caminho).replace(/\r\n/g, '\n');
    funcoes.push({ chave, descricao: texto(f.descricao), entradas, funcao, arquivo, caminho, codigo, indice: i });
  });
  // .js da pasta que nenhuma função cita.
  const avulsos = fs.readdirSync(raiz).filter((n) => /\.js$/i.test(n) && !arquivos.has(path.normalize(n).toLowerCase()));
  avulsos.forEach((n) => p('aviso', `${n} está na pasta mas não está no ${ARQUIVO}`, { arquivo: n }));
  return { pasta: raiz, descricao: texto(dados.descricao), v2, funcoes, problemas, avulsos };
}

// Achados do lint-script no código de uma função. Sem "funcao" no biblioteca.json, a regra que exige a
// função de entrada não vale (a ajuda do Blip não diz se o código precisa de uma função com nome certo).
function lintDaFuncao(f, v2) {
  if (f.codigo === null) return { achados: [], erros: 0, avisos: 0 };
  const r = lintScript(f.codigo, { funcao: f.funcao || 'run', v2 });
  const achados = r.achados.filter((a) => f.funcao || a.regra !== 'funcao');
  // Com "funcao", confere o número de parâmetros contra as variáveis de entrada.
  if (f.funcao) {
    const m = new RegExp(`function\\s+${f.funcao.replace(/\$/g, '\\$')}\\s*\\(([^)]*)\\)`).exec(f.codigo);
    if (m) {
      const params = m[1].split(',').map((s) => s.trim()).filter(Boolean);
      if (params.length !== f.entradas.length) {
        const linha = f.codigo.slice(0, m.index).split('\n').length;
        achados.push({ regra: 'entradas', nivel: 'aviso', linha, coluna: 1, comprimento: 1, msg: `${f.funcao} recebe ${params.length} parâmetro(s), mas o ${ARQUIVO} lista ${f.entradas.length} variável(is) de entrada` });
      }
    }
  }
  return { achados, erros: achados.filter((a) => a.nivel === 'erro').length, avisos: achados.filter((a) => a.nivel === 'aviso').length };
}

// Confere a Biblioteca inteira: o biblioteca.json e o lint de cada função.
function conferirBiblioteca(pasta, opcoes = {}) {
  const b = lerBiblioteca(pasta, opcoes);
  const funcoes = b.funcoes.map((f) => {
    const l = lintDaFuncao(f, b.v2);
    const { codigo, ...resto } = f;
    return { ...resto, linhas: codigo === null ? 0 : codigo.split('\n').length, achados: l.achados, erros: l.erros, avisos: l.avisos };
  });
  const contar = (nivel) => b.problemas.filter((x) => x.nivel === nivel).length + funcoes.reduce((s, f) => s + (nivel === 'erro' ? f.erros : f.avisos), 0);
  return { pasta: b.pasta, descricao: b.descricao, v2: b.v2, funcoes, problemas: b.problemas, erros: contar('erro'), avisos: contar('aviso') };
}

function relatorioBiblioteca(r) {
  const l = [`Biblioteca de funções em ${r.pasta} (${r.funcoes.length} função(ões), ${r.v2 ? 'Script 2.0' : 'ES5'})`];
  for (const x of r.problemas) l.push(`  ${x.nivel === 'erro' ? '✗' : '!'} ${x.msg}`);
  for (const f of r.funcoes) {
    l.push(`  ${f.erros ? '✗' : f.avisos ? '!' : '✓'} ${f.chave}(${f.entradas.join(', ')}) · ${f.arquivo}${f.descricao ? ` · ${f.descricao}` : ''}`);
    for (const a of f.achados) l.push(`      ${a.nivel === 'erro' ? '✗' : '!'} linha ${a.linha}: ${a.msg}`);
  }
  l.push('', `${r.erros} erro(s), ${r.avisos} aviso(s). Nada foi enviado ao Blip: copie o conteúdo de cada arquivo para a Biblioteca no portal.`);
  return l.join('\n');
}

// Cria uma função: o .js (com um comentário para colar o conteúdo do portal) e a entrada no
// biblioteca.json, criando os dois se for a primeira. Nunca grava por cima de um arquivo que existe.
function novaFuncao(pasta, { chave, descricao, entradas = [], v2 } = {}) {
  const raiz = path.resolve(pasta);
  const c = texto(chave);
  if (!RE_CHAVE.test(c)) throw new Error(`a chave "${c}" só pode ter letras (e números), sem espaços nem caracteres especiais`);
  const ents = [].concat(entradas || []).map(texto).filter(Boolean);
  ents.forEach((e) => { if (!RE_VARIAVEL.test(e)) throw new Error(`"${e}" não é um nome de variável`); });
  fs.mkdirSync(raiz, { recursive: true });
  const manifesto = path.join(raiz, ARQUIVO);
  let dados = { funcoes: [] };
  if (fs.existsSync(manifesto)) {
    try { dados = JSON.parse(lerTexto(manifesto)); } catch (e) { throw new Error(`${ARQUIVO} não é um JSON válido: ${e.message}`); }
    if (!Array.isArray(dados.funcoes)) throw new Error(`"funcoes" do ${ARQUIVO} precisa ser uma lista`);
  } else if (v2 !== undefined) dados = { v2: !!v2, funcoes: [] };
  if (dados.funcoes.some((f) => f && texto(f.chave).toLowerCase() === c.toLowerCase())) throw new Error(`já existe a função "${c}" no ${ARQUIVO}`);
  const arquivo = `${c}.js`;
  const caminho = path.join(raiz, arquivo);
  if (fs.existsSync(caminho)) throw new Error(`${arquivo} já existe; ponha a função no ${ARQUIVO} à mão ou escolha outra chave`);
  const corpo = [
    `// Função "${c}" da Biblioteca de funções.${descricao ? ` ${texto(descricao)}` : ''}`,
    `// Variáveis de entrada: ${ents.length ? ents.join(', ') : 'nenhuma'}.`,
    '// Escreva aqui o código que vai no campo "Conteúdo da função" do portal (ou cole o que já está lá).',
    '',
  ].join('\n');
  fs.writeFileSync(caminho, corpo, 'utf8');
  const nova = { chave: c };
  if (texto(descricao)) nova.descricao = texto(descricao);
  nova.entradas = ents;
  dados.funcoes.push(nova);
  fs.writeFileSync(manifesto, JSON.stringify(dados, null, 2) + '\n', 'utf8');
  return { pasta: raiz, arquivo: caminho, manifesto, funcao: nova };
}

module.exports = { ARQUIVO, pastaDaBiblioteca, lerBiblioteca, lintDaFuncao, conferirBiblioteca, relatorioBiblioteca, novaFuncao };
