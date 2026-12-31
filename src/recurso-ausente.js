'use strict';
// Por que faltou um Recurso na conversa simulada, e como resolver. A conversa só sabe o nome que não achou;
// aqui entram a pasta em que procurou, os outros Recursos que o fluxo usa e também faltam, os nomes parecidos
// e as pastas de Recursos por perto que têm os que faltam (as do "recursos pull" e do backup, por exemplo).
// Só lê, e só nomes: um Recurso pode guardar token, então nenhum valor entra no resultado nem no texto.
//
// Causas de cada Recurso que falta:
//   sem-pasta   a conversa rodou sem nenhuma pasta de Recursos;
//   grafia      a pasta tem o nome com outra grafia (maiúsculas, acento, hífen ou sublinhado);
//   arquivo     a pasta tem um arquivo com o nome, mas a extensão não é a esperada (token.json.txt, token.md);
//   parecido    a pasta tem um nome quase igual;
//   campo       o Recurso existe, mas não tem o campo pedido em {{resource.nome@campo}};
//   ausente     nada disso: ele não está na pasta.
const fs = require('fs');
const path = require('path');
const DEF = require('./definicoes');
const { conferirServico } = require('./servicos');

const DICA_COMANDO = 'use --recursos <pasta>';
const MAX_PASTAS = 200; // pastas lidas em recursos-baixados/ e backups/, para não demorar
const MAX_OUTRAS = 3;

const ehPasta = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const subpastas = (p) => { try { return fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).slice(0, MAX_PASTAS).map((d) => path.join(p, d.name)); } catch { return []; } };
const lerJson = (arq) => { try { return JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const nomesDe = (p) => { try { return DEF.nomesDaPasta(p); } catch { return []; } };
const lista = (nomes) => nomes.map((n) => `"${n}"`).join(', ');

// Caminho para mostrar: relativo a raiz quando está dentro dela.
function mostrar(p, raiz) {
  const r = raiz ? path.relative(raiz, p) : p;
  return !r ? '.' : r.startsWith('..') || path.isAbsolute(r) ? p : r;
}

// De onde vieram os Recursos de uma simulação: { pastas, escritos (quantos vieram escritos no roteiro) }.
function origemDe(fonte, base = '.') {
  const partes = (Array.isArray(fonte) ? fonte : [fonte]).filter(Boolean);
  return {
    pastas: [...new Set(partes.filter((x) => typeof x === 'string').map((x) => path.resolve(base, x)))],
    escritos: partes.filter((x) => typeof x === 'object').reduce((n, x) => n + Object.keys(x).length, 0),
  };
}

// O fim da mensagem de erro, entre parênteses: onde a conversa procurou, ou o que fazer.
// origem: { pastas, escritos, procuradas (onde quem chamou procurou uma pasta, sem achar), raiz }.
function dicaDaOrigem({ pastas = [], escritos = 0, procuradas = [], raiz = process.cwd() } = {}) {
  if (pastas.length) return `não está em ${pastas.map((p) => mostrar(p, raiz)).join(' nem em ')}${escritos ? ' nem no roteiro' : ''}`;
  if (escritos) return 'não está nos "recursos" do roteiro';
  if (procuradas.length) return `a conversa está sem pasta de Recursos; procurei em ${procuradas.map((p) => mostrar(p, raiz)).join(' e em ')}`;
  return DICA_COMANDO;
}

// ---- os bots do projeto ----

// A pasta do projeto (a do bots.json ou a do .git) e as que ficam entre ela e o fluxo. Sem projeto, só a do
// fluxo e a de cima: subir até a raiz do disco acharia pastas de outra coisa.
function basesDoFluxo(arquivo) {
  const acima = DEF.pastasAcima(path.dirname(path.resolve(arquivo)));
  const topo = acima[acima.length - 1];
  return fs.existsSync(path.join(topo, 'bots.json')) || fs.existsSync(path.join(topo, '.git')) ? acima : acima.slice(0, 2);
}

// O contexto do roteador, uma opção das configurações gerais do subbot no Blip: ligado, o Recurso do roteador vale
// mais que o do subbot de mesmo nome; desligado, vale o do subbot. O blipflow não lê essa opção no bot: ela vem do
// campo "contextoDoRoteador" (true ou false) do cadastro no bots.json, e sem ele é suposta ligada.
const contextoDoRoteador = (cadastro) => { const c = cadastro && cadastro.contextoDoRoteador; return { contexto: c !== false, suposto: typeof c !== 'boolean' }; };

// O bot de onde o fluxo saiu, pelo nome que o pull dá ao arquivo (<id>_fluxo_…) ou o backup à pasta
// (<id>_completo_…), e o roteador dele (campo "roteador" do bots.json). bots: os cadastros; sem eles, os do
// bots.json do projeto. Devolve [{ nome, id, ambiente, papel: 'bot' | 'roteador' }], vazio quando não dá para saber.
// O roteador traz também contexto (vale o Recurso dele quando os dois têm o nome) e suposto (o bots.json não diz).
function botsDoFluxo(arquivo, bots) {
  if (!arquivo) return [];
  let cadastros = bots;
  if (!cadastros) {
    const comBots = basesDoFluxo(arquivo).map((p) => path.join(p, 'bots.json')).find((f) => fs.existsSync(f));
    const dados = comBots && lerJson(comBots);
    cadastros = (dados && typeof dados.bots === 'object' && dados.bots) || {};
  }
  const nome = path.basename(arquivo); const pasta = path.basename(path.dirname(path.resolve(arquivo)));
  const achado = Object.entries(cadastros).filter(([, b]) => b && typeof b.id === 'string' && b.id && (nome.startsWith(`${b.id}_`) || pasta.startsWith(`${b.id}_completo_`)))
    .sort((a, b) => b[1].id.length - a[1].id.length)[0];
  if (!achado) return [];
  const item = (n, papel) => ({ nome: n, id: cadastros[n].id, ambiente: cadastros[n].ambiente || null, papel });
  const roteador = achado[1].roteador;
  return [item(achado[0], 'bot'), ...(typeof roteador === 'string' && cadastros[roteador] && cadastros[roteador].id ? [{ ...item(roteador, 'roteador'), ...contextoDoRoteador(achado[1]) }] : [])];
}

// ---- outras pastas de Recursos por perto ----

// As que têm algum dos que faltam: recursos/, recursos-baixados/* e backups/*/recursos do projeto (e de raiz, a
// pasta de quem chamou), e as subpastas da pasta em uso (quem escolheu a pasta de cima por engano). De cada bot, só a melhor.
function outrasPastas({ arquivo, raiz, pastas, faltam, ids }) {
  const candidatas = pastas.flatMap(subpastas);
  for (const base of new Set([...(arquivo ? basesDoFluxo(arquivo) : []), ...(raiz ? [path.resolve(raiz)] : [])])) {
    candidatas.push(path.join(base, 'recursos'), ...subpastas(path.join(base, 'recursos-baixados')), ...subpastas(path.join(base, 'backups')).map((p) => path.join(p, 'recursos')));
  }
  const usadas = new Set(pastas);
  const achadas = [...new Set(candidatas)].filter((p) => !usadas.has(p) && ehPasta(p)).map((p) => {
    const nomes = new Set(nomesDe(p));
    const m = lerJson(path.join(p, '_manifesto.json')) || {};
    const texto = (x) => (typeof x === 'string' && x ? x : null);
    return { pasta: p, bot: texto(m.bot), id: texto(m.id), data: texto(m.data), tem: faltam.filter((n) => nomes.has(n)) };
  }).filter((x) => x.tem.length);
  const doBot = (x) => (ids.includes(x.id) ? 1 : 0);
  achadas.sort((a, b) => doBot(b) - doBot(a) || b.tem.length - a.tem.length || String(b.data || '').localeCompare(String(a.data || '')));
  const vistos = new Set();
  return achadas.filter((x) => { if (!x.id) return true; if (vistos.has(x.id)) return false; vistos.add(x.id); return true; }).slice(0, MAX_OUTRAS);
}

// ---- a explicação ----

// O arquivo da pasta que parece ser o Recurso, mas não vale pela extensão.
function arquivoComOutraExtensao(pastas, nome) {
  for (const p of pastas) {
    let arquivos; try { arquivos = fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name); } catch { continue; }
    // token (sem extensão), token.md e token.json.txt; "token.v2.json" é outro Recurso, o "token.v2".
    const f = arquivos.find((x) => x === nome || (x.startsWith(`${nome}.`) && !/^(txt|json)$/.test(x.slice(nome.length + 1)) && /^([^.]+|(json|txt)\.(json|txt))$/i.test(x.slice(nome.length + 1))));
    if (f) return f;
  }
  return null;
}

// lido: o fluxo aberto. achados: o que a conversa procurou e não achou, [{ nome, campo, bloco, blocoId, acao, parou }].
// nomes: os Recursos que ela tinha. origem: a de dicaDaOrigem, mais arquivo (o do fluxo) e, opcionais, bots (os
// cadastros) e dica (a do roteiro ou da demanda, que já diz onde pôr o Recurso).
// Devolve { faltam, usados, tinha, pastas, procuradas, escritos, outras, bots, dica }; os que a conversa procurou vêm
// primeiro, e depois os que ela ainda encontraria mais adiante no fluxo.
function explicarAusentes({ lido, achados, nomes, origem = {} }) {
  const { pastas = [], escritos = 0, procuradas = [], arquivo = null } = origem;
  const tem = new Set(nomes);
  const doFluxo = DEF.nomesDoFluxo(lido.fluxo, lido.globais, { comGlobais: true }).recursos;
  const usados = [...new Set(doFluxo.map((u) => u.nome))];
  const porNome = [...new Set([...achados.map((a) => a.nome), ...usados.filter((n) => !tem.has(n))])];
  const externos = new Set(((arquivo && DEF.contextoDoArquivo(arquivo).externas) || { recursos: [] }).recursos);
  const faltam = porNome.map((nome) => {
    const meus = achados.filter((a) => a.nome === nome);
    const lugares = new Map();
    for (const u of [...meus, ...doFluxo.filter((x) => x.nome === nome)]) {
      const k = `${u.blocoId}\u0000${u.acao || ''}`;
      if (!lugares.has(k)) lugares.set(k, { bloco: u.bloco, blocoId: u.blocoId, acao: u.acao || null });
    }
    const r = tem.size ? conferirServico(nome, [...tem]) : {};
    const outro = arquivoComOutraExtensao(pastas, nome);
    const perto = tem.size ? DEF.parecido(nome, tem) : null;
    const campo = tem.has(nome) ? (meus.find((a) => a.campo) || {}).campo || null : null;
    const causa = campo ? 'campo' : !pastas.length && !escritos ? 'sem-pasta' : r.soGrafia ? 'grafia' : outro ? 'arquivo' : perto ? 'parecido' : 'ausente';
    return {
      nome, causa, sugestao: causa === 'grafia' || causa === 'parecido' ? perto : null, arquivo: causa === 'arquivo' ? outro : null, campo,
      procurado: meus.length > 0, parou: meus.some((a) => a.parou), externo: externos.has(nome), usos: [...lugares.values()],
    };
  });
  const bots = botsDoFluxo(arquivo, origem.bots);
  return {
    faltam, usados: usados.length, tinha: { total: tem.size, doFluxo: usados.filter((n) => tem.has(n)).length }, pastas, procuradas, escritos,
    outras: outrasPastas({ arquivo, raiz: origem.raiz, pastas, faltam: faltam.filter((f) => f.causa !== 'campo').map((f) => f.nome), ids: bots.map((b) => b.id) }), bots, dica: origem.dica || null,
  };
}

// ---- os textos ----

const CAUSAS = {
  'sem-pasta': () => '',
  grafia: (f) => `a pasta tem "${f.sugestao}": muda só a grafia, e o nome tem de ser igual`,
  parecido: (f) => `o mais parecido na pasta é "${f.sugestao}"`,
  arquivo: (f) => `a pasta tem o arquivo "${f.arquivo}", mas só valem "${f.nome}.json" e "${f.nome}.txt"`,
  campo: (f) => `o Recurso existe, mas não tem o campo "${f.campo}"`,
  ausente: () => '',
};

// Onde um Recurso é usado: até dois lugares, e quantos mais.
function textoDosUsos(usos, max = 2) {
  const t = usos.slice(0, max).map((u) => `${u.blocoId === null ? 'nas ações globais' : `no bloco "${u.bloco}"`}${u.acao ? `, em "${u.acao}"` : ''}`);
  return `${t.join('; ')}${usos.length > max ? `; e mais ${usos.length - max}` : ''}`;
}

// A frase que diz por que faltou, com o que a conversa tinha em mãos.
function porQue(x, { raiz = process.cwd() } = {}) {
  const p = (d) => mostrar(d, raiz);
  if (x.faltam.length && x.faltam.every((f) => f.causa === 'campo')) return 'O Recurso foi achado, mas o fluxo pede um campo que ele não tem.';
  if (!x.pastas.length && !x.escritos) return `A conversa rodou sem nenhuma pasta de Recursos${x.procuradas.length ? `: não existe ${x.procuradas.map(p).join(' nem ')}` : ''}.`;
  const onde = x.pastas.length ? `Procurei em ${x.pastas.map(p).join(' e em ')}` : 'Procurei nos "recursos" escritos no roteiro';
  if (!x.tinha.total) return `${onde}: não há nenhum Recurso ali (um arquivo <nome>.json ou <nome>.txt por Recurso).`;
  if (!x.tinha.doFluxo) return `${onde}: tem ${x.tinha.total} Recurso(s), mas nenhum dos que este fluxo usa. Parece ser de outro bot.`;
  return `${onde}: tem ${x.tinha.doFluxo} dos ${x.usados} Recursos que este fluxo usa.`;
}

const dia = (data) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(data || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : null; };
// Uma pasta por perto: de que bot é, de quando, e quantos dos que faltam ela tem.
function textoDaOutra(o, x) {
  const falta = x.faltam.filter((f) => f.causa !== 'campo').length;
  const de = [o.bot || o.id, dia(o.data) && `baixada em ${dia(o.data)}`].filter(Boolean).join(', ');
  return `${de ? `${de}: ` : ''}tem ${o.tem.length === falta ? (falta === 1 ? 'o que falta' : `os ${falta} que faltam`) : `${o.tem.length} dos ${falta} que faltam (${lista(o.tem.slice(0, 5))}${o.tem.length > 5 ? '…' : ''})`}`;
}
const textoDoRecurso = (f) => [f.parou ? 'parou a conversa' : f.procurado ? 'ficou vazio' : 'ainda não usado nesta conversa', `usado ${textoDosUsos(f.usos)}`, CAUSAS[f.causa](f), f.externo ? 'consta em variaveis-externas.json: vem de fora do bot, como do roteador' : ''].filter(Boolean).join('; ');

// Como resolver, na linha de comando.
function comoResolver(x, { raiz = process.cwd() } = {}) {
  const l = []; const { dica } = x;
  if (x.faltam.some((f) => ['grafia', 'parecido', 'arquivo', 'campo'].includes(f.causa))) l.push('corrija o nome no fluxo ou o do arquivo na pasta');
  if (x.faltam.every((f) => ['grafia', 'arquivo', 'campo'].includes(f.causa))) return l;
  const melhor = x.outras[0];
  if (dica) l.push(melhor ? `${dica}; ou aponte "recursos" para ${mostrar(melhor.pasta, raiz)}` : dica);
  else if (melhor) l.push(`rode de novo com --recursos "${mostrar(melhor.pasta, raiz)}"`);
  if (!melhor || melhor.tem.length < x.faltam.filter((f) => f.causa !== 'campo').length) {
    // De um bot que não é de produção, o preparar-conversa já traz o que é do bot, o que é do roteador e as ações globais.
    const doFluxo = x.bots.find((b) => b.papel === 'bot');
    if (doFluxo && (doFluxo.ambiente === 'dev' || doFluxo.ambiente === 'hmg') && !dica) l.push(`baixe tudo o que o fluxo usa com "blipflow preparar-conversa ${doFluxo.nome}"`);
    else {
      const nomes = x.bots.length ? x.bots.map((b) => `"blipflow recursos pull ${b.nome}"${b.papel === 'roteador' ? ' (o roteador)' : ''}`).join(' ou ') : '"blipflow recursos pull <bot>" (o do fluxo ou, num subbot, o roteador)';
      l.push(`baixe do bot com ${nomes}${dica ? '' : ' e use a pasta em --recursos'}`);
    }
  }
  return l;
}

// O texto do comando conversa, em linhas; vazio quando não faltou nada.
function relatorioAusentes(x, { raiz = process.cwd(), resolver = true } = {}) {
  if (!x || !x.faltam.length) return [];
  return [
    `Recursos que faltam (${x.faltam.length}):`,
    ...x.faltam.map((f) => `  ${f.parou ? '✗' : '!'} ${f.nome}: ${textoDoRecurso(f)}`),
    `  ${porQue(x, { raiz })}`,
    ...x.outras.map((o) => `  Achei em ${mostrar(o.pasta, raiz)} (${textoDaOutra(o, x)})`),
    ...(resolver ? comoResolver(x, { raiz }).map((t) => `  Para resolver: ${t}.`) : []),
  ];
}

module.exports = { DICA_COMANDO, mostrar, basesDoFluxo, contextoDoRoteador, origemDe, dicaDaOrigem, botsDoFluxo, explicarAusentes, relatorioAusentes, porQue, textoDaOutra, textoDoRecurso };
