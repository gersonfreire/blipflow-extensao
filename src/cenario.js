'use strict';
// Grava uma conversa simulada como cenário de um roteiro (*.roteiro.json).
//
// O que entra no cenário:
//   - as respostas que a conversa usou;
//   - o que ela tinha ao começar e o roteiro ainda não tem: bloco inicial, variáveis, Recursos (a pasta,
//     nunca os valores dela), as ações globais (o caminho do arquivo, ou false), os dados fictícios do contato, da
//     configuração e dos secret.* que o fluxo lê, e as respostas HTTP simuladas que valeram;
//   - em "esperado", o caminho exato, o fim, o destino do redirecionamento e as variáveis e os extras do
//     contato que servem de conferência.
// O que fica fora do "esperado": o que muda com a data, a hora ou um sorteio (a conversa é simulada de novo
// com o relógio adiantado), textos longos, JSON, a resposta digitada (já está em "respostas"), dados
// pessoais e o que parece senha ou token.
//
// Segredo nunca é gravado em claro: numa resposta, variável, Recurso ou resposta HTTP, vira um valor do mesmo
// formato ("xxxx-0000"). Dado pessoal reconhecido (CPF, e-mail, telefone...) vira um fictício, ou fica como foi
// digitado com dadosPessoais: 'manter'. O que não foi digitado na conversa (uma resposta HTTP, o contato) é sempre
// trocado. Nomes e endereços só são reconhecidos pelo nome da variável.
//
// Uma conversa que usou a pasta do preparar-conversa (fora do Git) só roda em outra máquina com copiarRecursos: os Recursos
// que o fluxo usa e as ações globais vão, sem segredo, para junto do roteiro: <nome>.recursos/ e <nome>.acoes-globais.json.
//
// O cenário entra no fim de "cenarios", no estilo do arquivo; o resto do texto fica byte a byte igual. Antes
// de devolver o plano, o cenário roda no roteiro como ele ficaria e tem de passar. planejarCenario não grava
// nada; gravarCenario grava o que foi conferido.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const F = require('./flow');
const C = require('./conversa');
const DEF = require('./definicoes');
const R = require('./recursos');
const { VALOR_FICTICIO, palavras, nomeDeSegredo, caraDeSegredo, mesmaForma, folhas, ehSegredo, segredosDe } = require('./segredos');
const { mapear, membro, recuoDaLinha, igual, eolDe, semBom } = require('./migrar');

const LARGURA = 100;      // uma lista ou objeto que cabe nesta largura fica numa linha só
const MAX_VALOR = 120;    // valor de variável maior que isto não entra no "esperado"

const texto = (v) => (v === undefined || v === null ? v : typeof v === 'string' ? v : JSON.stringify(v));
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// ---------- o que parece dado pessoal (os segredos ficam em segredos.js) ----------

const digitos = (s) => String(s).replace(/\D/g, '');

function digitosDoCpf(nove) {
  const d = [...nove].map(Number);
  for (const n of [9, 10]) { const s = d.reduce((t, x, i) => t + x * (n + 1 - i), 0); d.push(((s * 10) % 11) % 10); }
  return d.join('');
}
const cpfValido = (d) => d.length === 11 && !/^(\d)\1+$/.test(d) && digitosDoCpf(d.slice(0, 9)) === d;
// O CPF de teste mais usado (111.444.777-35) e os seguintes, com dígitos verificadores certos.
const cpfFicticio = (i) => digitosDoCpf(String(111444777 + i));
const ehCpfFicticio = (d) => d.startsWith('1114447');

// Põe os dígitos novos no lugar dos antigos, mantendo pontos, traços e espaços.
const noFormato = (original, novos) => { let i = 0; return String(original).replace(/\d/g, () => novos[i++] ?? '0'); };

// Dados pessoais dentro de um texto, pelo formato: [{ tipo, valor }].
function pessoaisNoTexto(t) {
  const s = String(t); const l = [];
  // Endereço do Blip (bot@msging.net) não é e-mail; exemplo.com.br e parecidos já são fictícios.
  for (const m of s.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) if (!/@(?:[\w-]+\.)*(?:msging\.net|(?:exemplo|example|teste|test)\.)/i.test(m[0])) l.push({ tipo: 'e-mail', valor: m[0] });
  for (const m of s.matchAll(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g)) { const d = digitos(m[0]); if (cpfValido(d) && !ehCpfFicticio(d)) l.push({ tipo: 'CPF', valor: m[0] }); }
  for (const m of s.matchAll(/(?<!\d)(?:\+?55[ -]?)?\(?[1-9]\d\)?[ -]?9\d{4}[ -]?\d{4}(?!\d)/g)) {
    if (!l.some((x) => x.valor.includes(m[0]) || m[0].includes(x.valor)) && !ehCpfFicticio(digitos(m[0])) && !/0000000\d$/.test(digitos(m[0]))) l.push({ tipo: 'telefone', valor: m[0] });
  }
  return l;
}

// Dado pessoal pelo nome da variável que guarda a resposta (o formato não diz). Um CPF com dígitos
// verificadores errados não é de ninguém, então não conta.
function pessoalPeloNome(nome, valor) {
  const p = palavras(nome); const v = String(valor).trim();
  const tem = (...l) => l.some((x) => p.includes(x));
  const muitosDigitos = digitos(v).length >= 5;
  if (tem('nascimento') && /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$/.test(v)) return /^01\/01\//.test(v) ? null : 'data de nascimento';
  if (tem('telefone', 'celular', 'fone', 'whatsapp') && muitosDigitos) return /0000000\d$/.test(digitos(v)) ? null : 'telefone';
  if (tem('rg', 'carteirinha', 'cnh') && muitosDigitos) return 'documento';
  if (tem('cep') && digitos(v).length === 8) return digitos(v) === '01001000' ? null : 'CEP';
  if (tem('endereco', 'logradouro') && v.length >= 5) return /^Rua Exemplo/.test(v) ? null : 'endereço';
  if (p[0] === 'nome' && (p.length === 1 || ['completo', 'cliente', 'usuario', 'titular', 'mae', 'social', 'beneficiario', 'paciente', 'contato', 'pessoa'].includes(p[1])) && /\p{L}{2}/u.test(v)) return /^Pessoa Exemplo/.test(v) ? null : 'nome';
  return null;
}

function ficticio(tipo, valor, i) {
  switch (tipo) {
    case 'CPF': return noFormato(valor, cpfFicticio(i));
    case 'e-mail': return `pessoa${i || ''}@exemplo.com.br`;
    case 'telefone': { const d = digitos(valor); return noFormato(valor, d.slice(0, Math.max(0, d.length - 8)) + `0000000${(i + 1) % 10}`.slice(-Math.min(8, d.length))); }
    case 'data de nascimento': return /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(valor) ? `01/01/${valor.slice(-4)}` : noFormato(valor, /^\d{4}/.test(valor) ? `${valor.slice(0, 4)}0101` : '010119800');
    case 'CEP': return noFormato(valor, '01001000');
    case 'endereço': return `Rua Exemplo, ${100 + i}`;
    case 'nome': return `Pessoa Exemplo${i ? ` ${String.fromCharCode(65 + (i % 26))}` : ''}`;
    default: return mesmaForma(valor);
  }
}

// Guarda as trocas { de, para } e aplica nos textos. O mesmo valor, com ou sem pontuação, vira sempre o
// mesmo fictício (o CPF digitado com pontos e o da URL sem eles).
class Trocas {
  constructor() { this.lista = []; this.porTipo = {}; }
  incluir(tipo, valor) {
    const de = String(valor).trim();
    const ja = this.lista.find((t) => t.de === de);
    if (ja) return ja.para;
    const n = this.porTipo[tipo] = (this.porTipo[tipo] ?? -1) + 1;
    const para = ficticio(tipo, de, n);
    if (para === de) return de;
    this.lista.push({ de, para });
    // A data digitada (05/03/1980) e a de uma resposta HTTP (1980-03-05).
    const data = tipo === 'data de nascimento' && /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(de);
    if (data) this.lista.push({ de: `${data[3]}-${data[2]}-${data[1]}`, para: para.split('/').reverse().join('-') });
    if (['CPF', 'telefone', 'CEP', 'documento'].includes(tipo)) { const d = digitos(de); if (d !== de && d.length >= 5 && !this.lista.some((t) => t.de === d)) this.lista.push({ de: d, para: digitos(para) }); }
    return para;
  }
  noTexto(s) {
    let r = s;
    for (const { de, para } of [...this.lista].sort((a, b) => b.de.length - a.de.length)) {
      const limpo = de.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      r = r.replace(new RegExp(`(?<![\\p{L}\\p{N}])${limpo}(?![\\p{L}\\p{N}])`, 'gu'), () => para);
    }
    return r;
  }
  em(v) {
    if (typeof v === 'string') return this.noTexto(v);
    if (typeof v === 'number' && this.lista.length) { const t = this.noTexto(String(v)); return t === String(v) ? v : Number(t); }
    if (Array.isArray(v)) return v.map((x) => this.em(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.em(x)]));
    return v;
  }
}

// ---------- o que muda com a data, a hora ou um sorteio ----------

// Relógio adiantado em pouco mais de um ano e um sorteio diferente, dentro do contexto do script.
const RELOGIO = `(function () {
  var D = Date, d = 34590137000, r = Math.random;
  Date = new Proxy(D, {
    construct: function (t, a, n) { return a.length ? Reflect.construct(t, a, n) : new D(D.now() + d); },
    apply: function () { return new D(D.now() + d).toString(); },
    get: function (t, k) { return k === 'now' ? function () { return D.now() + d; } : t[k]; },
  });
  Math.random = function () { return (r() + 0.5) % 1; };
})();`;
const adiantarRelogio = (ctx) => { vm.runInContext(RELOGIO, ctx); };
const ADIANTADO = { aoCriarContexto: adiantarRelogio, agora: () => new Date(Date.now() + 34590137000) }; // e o de calendar.*

// ---------- o texto do cenário no estilo do arquivo ----------

function numaLinha(v) {
  if (Array.isArray(v)) return `[${v.map(numaLinha).join(', ')}]`;
  if (v && typeof v === 'object') { const m = Object.entries(v); return m.length ? `{ ${m.map(([k, x]) => `${JSON.stringify(k)}: ${numaLinha(x)}`).join(', ')} }` : '{}'; }
  return JSON.stringify(v);
}

// largura 0: tudo em várias linhas, como o JSON.stringify com recuo.
function formatar(v, recuo, passo, largura, eol, forcar = false) {
  const curto = numaLinha(v);
  const vazio = !v || typeof v !== 'object' || !Object.keys(v).length;
  if (vazio || (!forcar && recuo.length + curto.length <= largura)) return curto;
  const dentro = recuo + passo;
  const itens = Array.isArray(v)
    ? v.map((x) => formatar(x, dentro, passo, largura, eol))
    : Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${formatar(x, dentro, passo, largura, eol)}`);
  const [abre, fecha] = Array.isArray(v) ? '[]' : '{}';
  return `${abre}${eol}${itens.map((x) => dentro + x).join(`,${eol}`)}${eol}${recuo}${fecha}`;
}

// O texto do roteiro com o cenário no fim da lista "cenarios".
function acrescentar(antes, cenario) {
  const raiz = mapear(antes);
  const eol = eolDe(antes);
  const mLista = membro(raiz, 'cenarios');
  const lista = mLista.no;
  const recuoChave = recuoDaLinha(antes, mLista.inicioChave);
  const ultimo = lista.itens[lista.itens.length - 1];
  let depois;
  if (!ultimo) {
    const passo = recuoChave || '  ';
    const recuo = (recuoChave || '') + passo;
    depois = `${antes.slice(0, lista.inicio)}[${eol}${recuo}${formatar(cenario, recuo, passo, LARGURA, eol, true)}${eol}${recuoChave || ''}]${antes.slice(lista.fim)}`;
  } else {
    const recuo = recuoDaLinha(antes, ultimo.inicio);
    let novo;
    if (recuo === null) novo = `, ${numaLinha(cenario)}`;
    else {
      const chave = ultimo.tipo === 'objeto' && ultimo.membros[0] ? recuoDaLinha(antes, ultimo.membros[0].inicioChave) : null;
      const passo = chave !== null && chave.length > recuo.length ? chave.slice(recuo.length) : recuoChave && recuo.length > recuoChave.length ? recuo.slice(recuoChave.length) : '  ';
      // Um arquivo com cada item das listas numa linha ganha o cenário do mesmo jeito.
      const aberto = lista.itens.some((c) => { const r = membro(c, 'respostas'); return r && r.no.tipo === 'lista' && r.no.itens.length > 0 && recuoDaLinha(antes, r.no.itens[0].inicio) !== null; });
      novo = `,${eol}${recuo}${formatar(cenario, recuo, passo, aberto ? 0 : LARGURA, eol, true)}`;
    }
    depois = antes.slice(0, ultimo.fim) + novo + antes.slice(ultimo.fim);
  }
  const dados = JSON.parse(semBom(antes));
  if (!igual(JSON.parse(semBom(depois)), { ...dados, cenarios: [...dados.cenarios, cenario] })) throw new Error('o roteiro reescrito não ficou como o esperado; nada foi mudado (avise quem mantém o blipflow)');
  return depois;
}

// ---------- o plano ----------

const mesmoArquivo = (a, b) => { const n = (x) => (process.platform === 'win32' ? path.resolve(x).toLowerCase() : path.resolve(x)); return n(a) === n(b); };
const titulos = (r) => r.passos.map((p) => p.titulo);
const mesmoCaminho = (a, b) => titulos(a).join('\n') === titulos(b).join('\n') && a.fim.motivo === b.fim.motivo;

// Um nome para começar: onde a conversa parou. Quem grava escolhe outro. usados: os nomes do roteiro.
function sugerirNome(fim, usados = []) {
  const bloco = fim && fim.bloco ? fim.bloco : 'um bloco';
  const base = !fim ? 'Conversa simulada' : fim.motivo === 'redirect' ? `Redireciona em ${bloco}` : fim.motivo === 'fallback' ? `Sem saída em ${bloco}` : `Para em ${bloco}`;
  let nome = base;
  for (let i = 2; usados.includes(nome); i++) nome = `${base} (${i})`;
  return nome;
}

// Lê o roteiro que vai receber o cenário e confere se ele pode. Sem arquivo, é um roteiro novo.
function lerDestino(arquivo, arquivoDoFluxo) {
  if (!fs.existsSync(arquivo)) return { novo: true, antes: null, dados: {} };
  const antes = fs.readFileSync(arquivo, 'utf8');
  const nome = path.basename(arquivo);
  let dados;
  try { dados = JSON.parse(semBom(antes)); } catch (e) { throw new Error(`${nome} não é um JSON válido: ${e.message}`); }
  if (!dados || typeof dados !== 'object' || !Array.isArray(dados.cenarios)) throw new Error(`${nome} não tem a lista "cenarios" (um roteiro de um cenário só não aceita outro); grave num roteiro novo`);
  if (typeof dados.fluxo === 'string' && dados.fluxo && !mesmoArquivo(path.resolve(path.dirname(arquivo), dados.fluxo), arquivoDoFluxo)) throw new Error(`${nome} é de outro fluxo (${dados.fluxo}); grave num roteiro novo ou num deste fluxo`);
  return { novo: false, antes, dados };
}

// As respostas HTTP simuladas que valeram, na ordem da lista, e as chamadas que ficaram sem resposta.
function httpDaConversa(r, lista) {
  const usados = new Set(); const sem = new Set();
  for (const p of r.passos) for (const e of p.eventos) if (e.acao === 'ProcessHttp' && !e.pulada) { if (typeof e.respostaHttp === 'number') usados.add(e.respostaHttp); else sem.add(e.titulo); }
  return { usadas: lista.filter((_, i) => usados.has(i)), semResposta: [...sem] };
}

// Uma resposta da pasta preparada no formato do roteiro: sem "pendente", e a falha simulada escrita.
function respostaDoRoteiro(h) {
  if (h.pendente === undefined && h.falhar === undefined) return h;
  const { pendente, falhar, ...resto } = h;
  return falhar === true ? { ...resto, ...C.conteudoHttp(h) } : resto;
}

// Do contato, da configuração e dos secret.*, só o que o fluxo lê.
function informadosUsados(lido, { contato = {}, config = {}, segredos = {} }) {
  const { outros } = DEF.nomesDoFluxo(lido.fluxo, lido.globais, { comGlobais: true });
  const usa = (origem, nome) => outros.some((u) => u.origem === origem && u.nome.toLowerCase() === nome.toLowerCase());
  const so = (o, f) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => f(k)));
  const { extras, ...dados } = contato || {};
  return {
    contato: so(dados, (k) => usa('sistema', `contact.${k}`)), extras: so(extras, (k) => usa('sistema', `contact.extras.${k}`) || usa('sistema', 'contact.extras')),
    config: so(config, (k) => usa('config', k)), segredos: so(segredos, (k) => usa('secret', k)),
  };
}

// ---------- a cópia do que está na pasta preparada ----------

const PREPARADA = 'conversa-preparada';
const daPreparada = (x) => typeof x === 'string' && path.resolve(x).split(path.sep).includes(PREPARADA);

// Um lugar ao lado do roteiro para a cópia: o que ainda não existe ou já tem o mesmo conteúdo.
function lugarDaCopia(arquivo, final, igualAoDoDisco) {
  const base = path.join(path.dirname(arquivo), path.basename(arquivo).replace(/(\.roteiro)?\.json$/i, ''));
  for (let i = 1; ; i++) { const alvo = `${base}${i > 1 ? `-${i}` : ''}${final}`; if (!fs.existsSync(alvo)) return { alvo, gravar: true }; if (igualAoDoDisco(alvo)) return { alvo, gravar: false }; }
}
const recursosIguais = (pasta, valores) => { try { const tem = C.carregarRecursos(pasta); return Object.entries(valores).every(([k, v]) => k in tem && texto(tem[k]) === texto(v)); } catch { return false; } };
const jsonIgual = (arq, valor) => { try { return igual(JSON.parse(semBom(fs.readFileSync(arq, 'utf8'))), valor); } catch { return false; } };

// Troca nas respostas o que é segredo e, com trocarPessoais, os dados pessoais. Devolve o que achou.
function conferirRespostas(r, respostas, trocarPessoais, trocas) {
  const entradas = r.passos.flatMap((p) => p.eventos.filter((e) => e.tipo === 'entrada'));
  const pessoais = []; const segredos = [];
  const novas = respostas.map((resposta, i) => {
    const variavel = entradas[i] && entradas[i].variavel;
    const onde = `resposta ${i + 1}`;
    if (ehSegredo(variavel, resposta.trim(), { frases: false })) {
      segredos.push({ onde, valor: resposta.trim() });
      return trocas.incluir('segredo', resposta);
    }
    let achados = pessoaisNoTexto(resposta);
    if (!achados.length) { const tipo = pessoalPeloNome(variavel, resposta); if (tipo) achados = [{ tipo, valor: resposta }]; }
    for (const a of achados) {
      const para = trocarPessoais ? trocas.incluir(a.tipo, a.valor) : null;
      pessoais.push({ onde, tipo: a.tipo, valor: a.valor, troca: para });
    }
    return trocarPessoais && achados.length ? trocas.noTexto(resposta) : resposta;
  });
  return { novas, pessoais, segredos };
}

// Monta "variaveis" ou "contato" do esperado: o que é curto, estável e não é segredo nem dado pessoal.
function valoresEsperados(valores, adiantados, { iniciais = {}, digitados = {}, corpos = new Set(), proibidos = [], pessoais = [] }, fora) {
  const l = {};
  for (const [nome, valor] of Object.entries(valores)) {
    const v = String(valor);
    if (texto(iniciais[nome]) === v || (digitados[nome] || []).includes(v)) continue; // já está no cenário
    const motivo = nomeDeSegredo(nome) || caraDeSegredo(v) || proibidos.some((p) => v.includes(p)) || segredosDe(v, nome).length ? 'parece senha ou token'
      : pessoaisNoTexto(v).length || pessoalPeloNome(nome, v) || pessoais.some((p) => v.includes(p)) ? 'dado pessoal'
        : adiantados[nome] !== valor ? 'muda com a data, a hora ou um sorteio'
          : corpos.has(nome) ? 'corpo de uma resposta HTTP'
            : v.length > MAX_VALOR || /^\s*[[{]/.test(v) ? 'texto longo ou JSON' : null;
    if (motivo) fora.push({ nome, motivo }); else l[nome] = v;
  }
  return l;
}

// As variáveis que guardam o corpo de uma chamada HTTP do fluxo.
function variaveisDeCorpo({ fluxo, globais }) {
  const l = new Set();
  for (const b of [...F.blocos(fluxo).map(([, x]) => x), globais || {}]) for (const campo of ['$enteringCustomActions', '$leavingCustomActions']) for (const a of b[campo] || []) if (a.type === 'ProcessHttp' && a.settings && a.settings.responseBodyVariable) l.add(a.settings.responseBodyVariable);
  return l;
}

// conversa: { respostas, variaveis, recursos (pasta, objeto ou lista deles), http (arquivo ou lista), acoesGlobais (arquivo,
// objeto ou false; sem ela, as do envelope do fluxo), contato, config, segredos, bot, inicio, maxPassos }, as opções da simulação. lido e arquivoDoFluxo: o fluxo. roteiro: o arquivo que recebe o cenário (existe ou não).
// dadosPessoais: 'trocar' (por fictícios) ou 'manter'.
// copiarRecursos: true leva para junto do roteiro o que veio da pasta preparada.
// Devolve { arquivo, novo, antes, depois, cenario, indice, nome, pessoais, segredos, fora, avisos, verificacoes,
// problemas, usaPreparada (o cenário depende da pasta preparada), copias ([{ arquivo, recursos (nomes) | null }]), ok }. Nada é gravado.
async function planejarCenario({ lido, arquivoDoFluxo, conversa = {}, roteiro, nome, dadosPessoais = 'trocar', copiarRecursos = false } = {}) {
  if (!roteiro) throw new Error('informe o arquivo do roteiro');
  if (!['trocar', 'manter'].includes(dadosPessoais)) throw new Error(`dadosPessoais deve ser trocar ou manter (veio ${JSON.stringify(dadosPessoais)})`);
  const arquivo = path.resolve(roteiro);
  const base = path.dirname(arquivo);
  const { novo, antes, dados } = lerDestino(arquivo, arquivoDoFluxo);
  const usados = (dados.cenarios || []).map((c, i) => (c && c.nome) || `cenário ${i + 1}`);
  const avisos = []; const problemas = []; const fora = [];

  // A conversa como ela foi.
  const recursos = C.carregarRecursos(conversa.recursos);
  const http = C.carregarHttp(conversa.http);
  const { bot } = conversa;
  const variaveis = conversa.variaveis || {};
  const daConversa = C.comAcoesGlobais(lido, conversa.acoesGlobais);
  const { inicio, maxPassos } = conversa;
  const informados = informadosUsados(daConversa, conversa);
  const simular = (o, extra = {}) => C.simularConversa(daConversa, { semOcultar: true, inicio, ...(maxPassos ? { maxPassos } : {}), recursos, ...o, ...extra });
  const original = await simular({ respostas: conversa.respostas || [], variaveis, http, contato: conversa.contato, config: conversa.config, segredos: conversa.segredos, bot });
  if (!original.passos.length) throw new Error(`a conversa não começou: ${original.fim.texto}`);
  if (!original.ok) throw new Error(`a conversa parou com um problema (${original.fim.texto}); um cenário assim nunca passaria. Corrija o fluxo e grave de novo`);
  const respostas = (conversa.respostas || []).map(String).slice(0, original.respostasUsadas);
  if (original.respostasSobrando.length) avisos.push(`${plural(original.respostasSobrando.length, 'resposta que a conversa não usou ficou', 'respostas que a conversa não usou ficaram')} de fora`);

  // Segredos e dados pessoais: primeiro nas respostas, depois no que vier de variáveis, Recursos e HTTP.
  const trocas = new Trocas();
  const { novas, pessoais, segredos } = conferirRespostas(original, respostas, dadosPessoais === 'trocar', trocas);
  const { usadas, semResposta } = httpDaConversa(original, http);
  semResposta.forEach((t) => avisos.push(`a chamada HTTP "${t}" não tinha resposta simulada; para simular uma, ponha "http" no roteiro`));
  const conhecidos = [...segredos.map((s) => s.valor), ...Object.entries(recursos).flatMap(([k, v]) => segredosDe(v, k))];
  const proibidos = [...conhecidos];
  // Com 'manter', o que a pessoa digitou fica; o mesmo dado numa resposta HTTP também, para a conversa ser a mesma.
  const digitado = (v) => { const d = digitos(v); return respostas.some((x) => x.includes(String(v).trim()) || (d.length >= 8 && digitos(x).includes(d))); };
  const internas = new Trocas(); // só no que vai ser escrito e ainda não está no roteiro
  const limpar = (v, qual, chave, opcoes) => {
    const daResposta = trocas.em(v);
    const escrito = JSON.stringify(daResposta) || '';
    const achados = [...new Set([...segredosDe(daResposta, chave, opcoes), ...conhecidos.filter((s) => escrito.includes(JSON.stringify(s).slice(1, -1)))])];
    achados.forEach((s) => { internas.incluir('segredo', s); proibidos.push(s); });
    if (achados.length) segredos.push({ onde: qual, valor: achados[0] });
    folhas(daResposta, chave, (s) => pessoaisNoTexto(s).forEach((a) => {
      pessoais.push({ onde: qual, tipo: a.tipo, valor: a.valor, troca: dadosPessoais === 'trocar' || !digitado(a.valor) ? internas.incluir(a.tipo, a.valor) : null });
    }));
    return internas.em(daResposta);
  };

  // O que a conversa tinha e o roteiro ainda não tem.
  const cenario = { nome: String(nome || '').trim() || sugerirNome(original.fim, usados) };
  if (usados.includes(cenario.nome)) throw new Error(`o roteiro já tem um cenário chamado "${cenario.nome}"; escolha outro nome`);
  if (inicio) {
    const bloco = C.acharBloco(lido.fluxo, inicio);
    const doRoteiro = dados.inicio && C.acharBloco(lido.fluxo, dados.inicio);
    if (!doRoteiro || doRoteiro.id !== bloco.id) cenario.inicio = C.acharBloco(lido.fluxo, bloco.$title) === bloco ? String(bloco.$title).trim() : bloco.id;
  } else if (dados.inicio) problemas.push(`o roteiro começa todos os cenários em "${dados.inicio}" e esta conversa começou no bloco inicial; grave num roteiro novo`);
  if (maxPassos && maxPassos !== (dados.maxPassos || C.MAX_PASSOS)) cenario.maxPassos = maxPassos;

  const comuns = dados.variaveis || {};
  const variaveisDaResposta = trocas.em(variaveis);
  const novasVariaveis = Object.fromEntries(Object.entries(variaveisDaResposta).filter(([k, v]) => !(k in comuns && igual(comuns[k], v))).map(([k, v]) => [k, limpar(v, `variável ${k}`, k)]));
  if (Object.keys(novasVariaveis).length) cenario.variaveis = novasVariaveis;

  // O contato, a configuração e os segredos que o fluxo lê. Um secret.* vai sempre com um valor qualquer.
  const falta = (o, comum, qual) => Object.fromEntries(Object.entries(trocas.em(o)).filter(([k, v]) => !(comum && k in comum && igual(comum[k], v))).map(([k, v]) => [k, qual === 'secret' ? VALOR_FICTICIO : limpar(v, `${qual}.${k}`, k)]));
  const doContato = { ...falta(informados.contato, dados.contato, 'contact') }; const extras = falta(informados.extras, (dados.contato || {}).extras, 'contact.extras');
  if (Object.keys(extras).length) doContato.extras = extras;
  const daConfig = falta(informados.config, dados.config, 'config'); const dosSegredos = falta(informados.segredos, dados.segredos, 'secret');
  if (Object.keys(doContato).length) cenario.contato = doContato;
  if (Object.keys(daConfig).length) cenario.config = daConfig;
  if (Object.keys(dosSegredos).length) cenario.segredos = dosSegredos;

  let recursosDoRoteiro = {};
  try { recursosDoRoteiro = C.carregarRecursos(dados.recursos, base); } catch (e) { problemas.push(`os Recursos do roteiro não puderam ser lidos: ${e.message}`); }
  const faltam = Object.entries(recursos).filter(([k, v]) => !(k in recursosDoRoteiro) || texto(recursosDoRoteiro[k]) !== texto(v));
  const relativo = (alvo) => {
    const r = path.relative(base, path.resolve(alvo)) || '.';
    if (path.isAbsolute(r)) avisos.push(`${path.basename(alvo)} está em outro disco: o roteiro guarda o caminho completo, que só vale nesta máquina`);
    return r.split(path.sep).join('/');
  };
  const relativoSemAviso = (alvo) => (path.relative(base, alvo) || '.').split(path.sep).join('/');
  // De uma pasta vai só o caminho; os Recursos escritos no roteiro vão sem segredo. Numa lista, cada um do seu jeito.
  const semSegredo = (pares) => Object.fromEntries(pares.map(([k, v]) => [k, limpar(v, `Recurso ${k}`, k, { comNomes: true })]));
  const partes = Array.isArray(conversa.recursos) ? conversa.recursos.map((f) => (typeof f === 'string' ? f : semSegredo(Object.entries(f)))) : null;
  const copias = []; let escritos = null; // o que gravarCenario grava junto do roteiro, e os Recursos dela para a conferência
  const recursosDaPreparada = faltam.length > 0 && [].concat(conversa.recursos || []).some(daPreparada);
  if (recursosDaPreparada && copiarRecursos) {
    const usa = new Set(DEF.nomesDoFluxo(lido.fluxo, daConversa.globais, { comGlobais: true }).recursos.map((u) => u.nome));
    escritos = semSegredo(Object.entries(recursos).filter(([k]) => usa.has(k)));
    const { alvo, gravar } = lugarDaCopia(arquivo, '.recursos', (p) => recursosIguais(p, escritos));
    copias.push({ arquivo: alvo, recursos: Object.keys(escritos).sort(), valores: escritos, gravar });
    cenario.recursos = relativo(alvo);
  } else if (faltam.length) cenario.recursos = partes ? partes.map((f) => (typeof f === 'string' ? relativo(f) : f)) : typeof conversa.recursos === 'string' ? relativo(conversa.recursos) : semSegredo(faltam);

  // As ações globais: o roteiro só as usa quando as declara (ou quando vêm no envelope do fluxo).
  let doRoteiroGlobais = lido.globais;
  try { doRoteiroGlobais = C.comAcoesGlobais(lido, dados.acoesGlobais, base).globais; } catch (e) { problemas.push(`as ações globais do roteiro não puderam ser lidas: ${e.message}`); }
  if (!igual(doRoteiroGlobais || null, daConversa.globais || null)) {
    const g = conversa.acoesGlobais;
    if (!daConversa.globais) cenario.acoesGlobais = false;
    else if (daPreparada(g) && copiarRecursos) {
      const { alvo, gravar } = lugarDaCopia(arquivo, '.acoes-globais.json', (p) => jsonIgual(p, daConversa.globais));
      copias.push({ arquivo: alvo, recursos: null, valores: daConversa.globais, gravar });
      cenario.acoesGlobais = relativo(alvo);
    } else if (typeof g === 'string') cenario.acoesGlobais = relativo(g);
    else if (g) cenario.acoesGlobais = limpar(g, 'ações globais', null);
    else problemas.push('o roteiro usa outras ações globais; grave num roteiro novo');
  }
  // A pasta do preparar-conversa não vai para o Git: no CI e na máquina de um colega ela não existe.
  const usaPreparada = [cenario.acoesGlobais, ...[].concat(cenario.recursos || [])].some((x) => typeof x === 'string' && x.split('/').includes(PREPARADA));
  if (usaPreparada) avisos.push('o cenário usa a pasta conversa-preparada, que fica fora do Git: em outra máquina ou no CI, ele só roda depois de preparar a conversa lá');

  let httpDoRoteiro = [];
  try { httpDoRoteiro = C.carregarHttp(dados.http, base); } catch (e) { problemas.push(`as respostas HTTP do roteiro não puderam ser lidas: ${e.message}`); }
  const mesmaChamada = (a, b) => ['titulo', 'uri', 'metodo'].every((k) => a[k] === b[k]) && a.pendente !== true;
  const doRoteiro = (h) => { const x = httpDoRoteiro.find((y) => mesmaChamada(y, h)); return !!x && igual(x, h); };
  const usadasTrocadas = usadas.map((h) => trocas.em(respostaDoRoteiro(h)));
  const novasHttp = usadasTrocadas.filter((h) => !doRoteiro(h)).map((h) => limpar(h, `resposta HTTP "${h.titulo || h.uri}"`, null));
  if (novasHttp.length) cenario.http = novasHttp;

  cenario.respostas = novas;
  // Um roteiro com "abertura" acrescentaria outra primeira mensagem; aqui ela já está em "respostas".
  if (typeof dados.abertura === 'string') cenario.abertura = false;

  // A conversa com o que vai para o arquivo, hoje e com o relógio adiantado.
  const limpa = {
    respostas: novas, variaveis: { ...variaveisDaResposta, ...novasVariaveis }, http: [...novasHttp, ...usadasTrocadas.filter(doRoteiro)],
    contato: { ...informados.contato, ...doContato, extras: { ...informados.extras, ...extras } }, config: { ...informados.config, ...daConfig }, segredos: { ...informados.segredos, ...dosSegredos }, bot,
    recursos: escritos ? { ...recursos, ...escritos } : partes ? C.carregarRecursos(partes) : typeof conversa.recursos === 'string' ? recursos : { ...recursos, ...(cenario.recursos || {}) },
  };
  const hoje = await simular(limpa);
  if (!mesmoCaminho(original, hoje) || httpDaConversa(hoje, limpa.http).semResposta.length > semResposta.length) {
    const trocouPessoal = pessoais.some((p) => p.troca);
    problemas.push(trocouPessoal
      ? 'com os dados fictícios a conversa seria outra; grave com os dados como foram digitados ou refaça a conversa com dados de teste'
      : `${segredos.map((s) => s.onde).join(' e ')} parece senha ou token e não pode ser gravado como está; refaça a conversa com um valor de teste`);
  }
  const depoisDeUmAno = await simular(limpa, ADIANTADO);
  if (!mesmoCaminho(hoje, depoisDeUmAno)) avisos.push('o caminho desta conversa depende da data, da hora ou de um sorteio: o cenário pode deixar de passar outro dia');

  // O que se espera.
  const digitados = {};
  for (const p of hoje.passos) for (const e of p.eventos) if (e.tipo === 'entrada' && e.variavel) (digitados[e.variavel] = digitados[e.variavel] || []).push(e.resposta);
  const filtro = { iniciais: limpa.variaveis, digitados, corpos: variaveisDeCorpo(daConversa), proibidos: proibidos.flatMap((p) => [p, mesmaForma(p)]), pessoais: pessoais.flatMap((p) => [p.valor, p.troca].filter(Boolean).map((x) => String(x).trim())) };
  const esperado = { caminho: titulos(hoje), fim: hoje.fim.motivo };
  if (hoje.fim.destino && hoje.fim.destino === depoisDeUmAno.fim.destino) esperado.redirecionaPara = hoje.fim.destino;
  const vars = valoresEsperados(hoje.variaveis, depoisDeUmAno.variaveis, filtro, fora);
  if (Object.keys(vars).length) esperado.variaveis = vars;
  const contato = valoresEsperados(hoje.contato, depoisDeUmAno.contato, { ...filtro, iniciais: limpa.contato.extras, digitados: {} }, fora);
  if (Object.keys(contato).length) esperado.contato = contato;
  if (!hoje.avisos.length) esperado.semAvisos = true;
  cenario.esperado = esperado;

  // Última guarda: nenhum segredo conhecido no texto do cenário.
  const escrito = JSON.stringify(cenario);
  if (proibidos.some((p) => p.length >= 6 && escrito.includes(JSON.stringify(p).slice(1, -1)))) problemas.push('o cenário ainda teria uma senha ou um token em claro; refaça a conversa com valores de teste');

  // O texto novo e o cenário rodando nele.
  let depois; let novosDados;
  if (novo) {
    const { recursos: r, acoesGlobais: g, ...resto } = cenario;
    novosDados = { fluxo: relativo(arquivoDoFluxo), ...(r !== undefined ? { recursos: r } : {}), ...(g !== undefined ? { acoesGlobais: g } : {}), cenarios: [resto] };
    depois = `${formatar(novosDados, '', '  ', LARGURA, '\n', true)}\n`;
  } else {
    depois = acrescentar(antes, cenario);
    novosDados = JSON.parse(semBom(depois));
  }
  const indice = novosDados.cenarios.length - 1;
  let verificacoes = [];
  if (!problemas.length) {
    // Só o cenário novo roda: os outros não mudaram.
    // As cópias ainda não estão no disco: aqui elas entram escritas no lugar do caminho.
    const comCopias = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => { const x = (k === 'recursos' || k === 'acoesGlobais') && copias.find((y) => relativoSemAviso(y.arquivo) === v); return [k, x ? x.valores : v]; }));
    const rr = await C.rodarRoteiro(arquivo, { texto: JSON.stringify({ ...comCopias(novosDados), cenarios: [comCopias(novosDados.cenarios[indice])] }), lido });
    const c = rr.cenarios[0];
    verificacoes = c.verificacoes;
    if (!c.ok) problemas.push(`neste roteiro o cenário não passaria: ${[...(c.resultado.ok ? [] : [c.resultado.fim.texto]), ...c.verificacoes.filter((v) => !v.ok).map((v) => v.texto)].join('; ')}`);
  }
  return {
    arquivo, novo, antes, depois, cenario: novosDados.cenarios[indice], indice, nome: cenario.nome,
    pessoais: pessoais.map(({ onde, tipo, troca }) => ({ onde, tipo, troca })), segredos: [...new Set(segredos.map((s) => s.onde))],
    acoesGlobais: cenario.acoesGlobais ?? null, fora, avisos: [...new Set(avisos)], verificacoes, problemas, usaPreparada, copias, ok: !problemas.length,
  };
}

// Grava o plano, se o arquivo ainda estiver como na prévia, e antes dele as cópias dos Recursos e das ações globais.
// Devolve o caminho do roteiro. Se algo falha, o que foi criado agora sai.
function gravarCenario(plano) {
  if (!plano.ok) throw new Error('o cenário não passou na conferência; nada foi gravado');
  const nome = path.basename(plano.arquivo);
  if (plano.novo ? fs.existsSync(plano.arquivo) : !fs.existsSync(plano.arquivo) || fs.readFileSync(plano.arquivo, 'utf8') !== plano.antes) throw new Error(plano.novo ? `${nome} foi criado depois da prévia; grave de novo. Nada foi gravado` : `${nome} mudou desde a prévia; grave de novo. Nada foi gravado`);
  const criados = [];
  try {
    for (const c of (plano.copias || []).filter((x) => x.gravar)) {
      if (fs.existsSync(c.arquivo)) throw new Error(`${path.basename(c.arquivo)} foi criado depois da prévia; grave de novo. Nada foi gravado`);
      fs.mkdirSync(path.dirname(c.arquivo), { recursive: true }); criados.push(c.arquivo);
      if (c.recursos) R.gravarPasta(c.arquivo, Object.entries(c.valores).map(([n, valor]) => ({ nome: n, valor, tipo: typeof valor === 'string' ? 'text/plain' : 'application/json' })), { preparada: true, para: nome });
      else fs.writeFileSync(c.arquivo, `${JSON.stringify(c.valores, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    }
    fs.mkdirSync(path.dirname(plano.arquivo), { recursive: true });
    fs.writeFileSync(plano.arquivo, plano.depois, { encoding: 'utf8', flag: plano.novo ? 'wx' : 'w' });
  } catch (e) { criados.forEach((c) => fs.rmSync(c, { recursive: true, force: true })); throw e; }
  return plano.arquivo;
}

function relatorioCenario(plano, { relativo = (a) => a, gravado = false } = {}) {
  const c = plano.cenario; const e = c.esperado;
  const l = [`cenário "${plano.nome}" em ${relativo(plano.arquivo)} (${plano.novo ? 'roteiro novo' : `${plano.indice + 1}º cenário; os outros não mudam`})`];
  l.push(`  respostas: ${c.respostas.map((r) => JSON.stringify(r)).join(', ') || '(nenhuma)'}`);
  if (plano.ok) l.push(`  caminho: ${e.caminho.join(' → ')}`);
  const nomes = [...Object.keys(e.variaveis || {}), ...Object.keys(e.contato || {}).map((k) => `contato ${k}`)];
  if (plano.ok && nomes.length) l.push(`  também confere: ${nomes.join(', ')}`);
  if (c.http) l.push(`  respostas HTTP simuladas: ${c.http.length}`);
  if (c.acoesGlobais === false) l.push('  sem ações globais');
  else if (plano.acoesGlobais) l.push(`  ações globais: ${typeof plano.acoesGlobais === 'string' ? plano.acoesGlobais : 'escritas no cenário'}`);
  (plano.copias || []).forEach((x) => l.push(`  ${x.gravar ? 'copia' : 'já copiado'} para junto do roteiro: ${relativo(x.arquivo)}${x.recursos ? ` (${plural(x.recursos.length, 'Recurso', 'Recursos')} que o fluxo usa)` : ' (ações globais)'}, sem o que parece senha ou token`));
  if (plano.ok) plano.fora.forEach((f) => l.push(`  · ${f.nome} não é conferida: ${f.motivo}`));
  plano.pessoais.forEach((p) => l.push(p.troca ? `  ~ ${p.onde}: ${p.tipo} trocado por um fictício (${p.troca})` : `  ! ${p.onde}: ${p.tipo} gravado como foi digitado`));
  plano.segredos.forEach((s) => l.push(`  ~ ${s}: parece senha ou token; trocado por um valor sem segredo`));
  plano.avisos.forEach((a) => l.push(`  ! ${a}`));
  plano.problemas.forEach((p) => l.push(`  ✗ ${p}`));
  if (plano.ok) l.push(`  ✓ o cenário roda e passa (${plural(plano.verificacoes.length, 'conferência', 'conferências')})`);
  l.push(gravado ? 'Gravado.' : 'Nada foi gravado.');
  return l.join('\n');
}

module.exports = { planejarCenario, gravarCenario, relatorioCenario, sugerirNome, segredosDe, nomeDeSegredo, caraDeSegredo, pessoaisNoTexto, pessoalPeloNome };
