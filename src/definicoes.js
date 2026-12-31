'use strict';
// Nomes que o fluxo usa e ninguém define: variável de contexto lida e nunca gravada, e Recurso que não
// está em lugar nenhum conhecido. São sempre avisos, nunca erros: o fluxo pode ler o que outro bot gravou.
// Um aviso por nome, no primeiro uso, para um nome errado não encher a tela.
//
// O que conta como definição de uma variável, além do que o próprio fluxo grava:
//   - as ações globais: as do envelope do "Baixar fluxo" ou as do arquivo ao lado, baixado pelo pull ou pelo
//     backup (o mesmo nome, com "acoes-globais" no lugar de "fluxo");
//   - variaveis-externas.json, na pasta do fluxo ou numa acima dela (até a do bots.json ou a do .git):
//       ["codigoCliente"]                                  ou
//       { "origem": "…", "variaveis": ["codigoCliente"], "recursos": ["urlCadastro"] }
//   - objRoteador, que o roteador entrega ao subbot (o subbot gerar usa essa variável para voltar a ele).
// Um Recurso é comparado com uma pasta de Recursos (--recursos, ou recursos/ ao lado do fluxo) e, na
// simulação do push, com os Recursos do bot e do roteador dele.
const fs = require('fs');
const path = require('path');
const V = require('./variaveis');
const { semComentarios } = require('./lint-script');
const { conferirServico, distancia } = require('./servicos');
const { nomeBucket } = require('./client');
const { listarNomes } = require('./recursos');

const ARQUIVO_EXTERNAS = 'variaveis-externas.json';
const { ARQUIVO_PERMITIDOS } = require('./segredos-fluxo');
const DO_ROTEADOR = ['objRoteador'];
const REGRAS = { variavel: 'variavel-sem-definicao', recurso: 'recurso-sem-definicao', externas: 'variaveis-externas' };

const lerJson = (arq) => JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, ''));

// ---- o que o fluxo usa ----

// Separa os usos (variaveis.js) em { lidas, gravadas, montadas, recursos }. Cada item de lidas e recursos:
// { nome, bloco, blocoId, acao, caminho, inicio, comprimento }. Ficam de fora a cópia que o editor mostra
// ($cardContent), o que está num comentário de script e os nomes com ponto (ticket.id, por exemplo), que
// costumam ser do próprio Blip. Das ações globais só interessa o que elas gravam, a não ser com comGlobais
// (o que a conversa simulada precisa para rodá-las). outros: config, secret, contact, calendar…, com a origem.
function nomesDoFluxo(fluxo, globais = null, { comGlobais = false } = {}) {
  const { usos, montados } = V.usosDoFluxo(fluxo, { globais });
  const codigos = new Map();
  const emComentario = (u) => {
    if (u.forma !== 'script') return false;
    const chave = u.caminho.join('\u0000');
    if (!codigos.has(chave)) codigos.set(chave, semComentarios(u.caminho.reduce((o, k) => o[k], u.blocoId === null ? { globalActions: globais } : fluxo)));
    return !codigos.get(chave).slice(u.inicio, u.fim).trim();
  };
  const r = { lidas: [], gravadas: new Set(), montadas: montados.filter((m) => m.acesso === 'grava'), recursos: [], outros: [], recursosMontados: montados.filter((m) => /^\s*resource\./i.test(m.prefixo) && !m.inteiro && !m.copia) };
  for (const u of usos) {
    if (u.copia) continue;
    if (u.origem === 'contexto' && u.acesso === 'grava') { r.gravadas.add(u.nome); continue; }
    if (u.acesso !== 'le' || (u.blocoId === null && !comGlobais) || emComentario(u)) continue;
    const item = { nome: u.nome, bloco: u.bloco, blocoId: u.blocoId, acao: u.acao, caminho: u.caminho, inicio: u.inicio, comprimento: u.fim - u.inicio, campo: u.campo, forma: u.forma };
    if (u.origem === 'recurso') r.recursos.push(item);
    else if (u.origem !== 'contexto') r.outros.push({ ...item, origem: u.origem });
    else if (!u.nome.includes('.')) r.lidas.push(item);
  }
  return r;
}

// ---- de onde vêm as definições ----

// A pasta do arquivo e as de cima, até a que tem bots.json ou .git (a raiz do projeto), inclusive.
function pastasAcima(pasta) {
  const lista = [];
  for (let p = path.resolve(pasta); ; p = path.dirname(p)) {
    lista.push(p);
    if (fs.existsSync(path.join(p, 'bots.json')) || fs.existsSync(path.join(p, '.git')) || path.dirname(p) === p) return lista;
  }
}

function lerExternas(arquivo) {
  let dados;
  try { dados = lerJson(arquivo); } catch (e) { throw new Error(`${arquivo} não é um JSON válido: ${e.message}`); }
  const obj = Array.isArray(dados) ? { variaveis: dados } : dados;
  if (!obj || typeof obj !== 'object') throw new Error(`${arquivo}: use uma lista de nomes ou { "variaveis": [ … ], "recursos": [ … ] }`);
  const nomes = (campo) => {
    const l = obj[campo] === undefined ? [] : obj[campo];
    if (!Array.isArray(l) || l.some((x) => typeof x !== 'string' || !x.trim())) throw new Error(`${arquivo}: "${campo}" deve ser uma lista de nomes`);
    return l.map((x) => x.trim());
  };
  return { arquivo, variaveis: nomes('variaveis'), recursos: nomes('recursos').map((x) => x.replace(/^resource\./, '')) };
}

function nomesDaPasta(pasta) {
  if (!fs.existsSync(pasta) || !fs.statSync(pasta).isDirectory()) throw new Error(`${pasta} não é uma pasta`);
  return fs.readdirSync(pasta).map((f) => /^(.+)\.(txt|json)$/.exec(f)).filter((m) => m && m[1] !== '_manifesto').map((m) => m[1]);
}

// O arquivo de ações globais que o pull e o backup deixam ao lado do fluxo: o mesmo nome, com "acoes-globais" no
// lugar de "fluxo" (o último, porque o id do bot vem antes). null: o nome não é de um fluxo.
function acoesGlobaisAoLado(arquivo) {
  const nome = path.basename(arquivo);
  const outro = nome.replace(/fluxo(?!.*fluxo)/, 'acoes-globais');
  return outro === nome ? null : path.join(path.dirname(path.resolve(arquivo)), outro);
}

// O que se sabe a partir de onde o fluxo está. pasta: onde procurar (padrão: a do arquivo). recursos: a
// pasta pedida em --recursos. Devolve { externas, globais, recursos: { nomes, onde, certa } | null, problemas }.
// certa: a pasta diz ter todos os Recursos do fluxo; em recursos/ ao lado do fluxo isso não é certo.
function contextoDoArquivo(arquivo, { pasta, recursos } = {}) {
  const ctx = { externas: null, globais: null, recursos: null, permitidos: [], problemas: [] };
  const base = pasta || (arquivo ? path.dirname(path.resolve(arquivo)) : null);
  if (recursos) ctx.recursos = { nomes: nomesDaPasta(recursos), onde: `em ${recursos}`, certa: true };
  if (!base || !fs.existsSync(base)) return ctx;
  const comExternas = pastasAcima(base).map((p) => path.join(p, ARQUIVO_EXTERNAS)).find((f) => fs.existsSync(f));
  if (comExternas) { try { ctx.externas = lerExternas(comExternas); } catch (e) { ctx.problemas.push(e.message); } }
  const comPermitidos = pastasAcima(base).map((p) => path.join(p, ARQUIVO_PERMITIDOS)).find((f) => fs.existsSync(f));
  if (comPermitidos) {
    try {
      const lista = lerJson(comPermitidos);
      if (!Array.isArray(lista)) throw new Error('não é uma lista');
      ctx.permitidos = lista.filter((p) => p && typeof p.bloco === 'string' && typeof p.campo === 'string');
    } catch (e) { ctx.problemas.push(`${comPermitidos}: ${e.message}`); }
  }
  const irmao = arquivo && acoesGlobaisAoLado(arquivo);
  // Um arquivo ilegível ali não é problema deste fluxo.
  if (irmao && fs.existsSync(irmao)) { try { ctx.globais = lerJson(irmao); } catch { ctx.globais = null; } }
  const aoLado = path.join(base, 'recursos');
  if (!ctx.recursos && fs.existsSync(aoLado) && fs.statSync(aoLado).isDirectory()) ctx.recursos = { nomes: nomesDaPasta(aoLado), onde: 'em recursos/', certa: false };
  return ctx;
}

// ---- os avisos ----

// O nome parecido mais provável, ou null. Mais exigente que a sugestão de serviços: poucas letras de diferença.
function parecido(nome, nomes) {
  const lista = [...nomes].filter((x) => x !== nome);
  const r = conferirServico(nome, lista);
  if (r.ok || !r.sugestao) return null;
  if (r.soGrafia) return r.sugestao;
  return distancia(nome.toLowerCase(), r.sugestao.toLowerCase()) <= Math.min(3, Math.max(1, Math.floor(nome.length / 4))) ? r.sugestao : null;
}

// Um achado por nome: aponta para o primeiro uso e conta os outros blocos.
function porNome(usos, mensagem) {
  const nomes = new Map();
  for (const u of usos) nomes.set(u.nome, [...(nomes.get(u.nome) || []), u]);
  return [...nomes].map(([nome, lista]) => {
    const u = lista[0];
    const outros = [...new Set(lista.map((x) => x.bloco))].filter((b) => b !== u.bloco);
    const tambem = outros.length ? ` (também em ${outros.slice(0, 2).map((b) => `"${b}"`).join(', ')}${outros.length > 2 ? ` e mais ${outros.length - 2}` : ''})` : '';
    const { regra, texto, sugestao } = mensagem(nome);
    return { nivel: 'aviso', regra, nome, sugestao, msg: texto(tambem), bloco: u.bloco, blocoId: u.blocoId, caminho: u.caminho, trecho: { inicio: u.inicio, comprimento: u.comprimento } };
  });
}

// nomes: o de nomesDoFluxo. Uma variável que um script pode gravar com o nome montado ('item' + i) não é
// acusada; se o nome é todo desconhecido (setVariableAsync(nome, …)), o aviso sai e diz isso.
function variaveisSemDefinicao(nomes, externas = []) {
  const definidas = new Set([...nomes.gravadas, ...externas, ...DO_ROTEADOR]);
  const conhecida = (m) => m.prefixo || m.sufixo;
  const talvez = nomes.montadas.filter((m) => !conhecida(m))[0];
  const definida = (nome) => definidas.has(nome) || nomes.montadas.some((m) => conhecida(m) && V.podeSer(m, nome));
  return porNome(nomes.lidas.filter((u) => !definida(u.nome)), (nome) => {
    const sugestao = parecido(nome, definidas);
    const dica = sugestao ? `a mais parecida é "${sugestao}"`
      : talvez ? `pode ser uma das que o script "${talvez.acao}" grava com o nome montado na hora`
        : `se ela vem de fora, como do roteador, ponha o nome em ${ARQUIVO_EXTERNAS}`;
    return { regra: REGRAS.variavel, sugestao, texto: (tambem) => `a variável "${nome}" é lida${tambem}, mas nada no fluxo a grava; ${dica}` };
  });
}

// fonte: { nomes, onde, certa, dica }; dica(nome): o que fazer quando não há nome parecido. Sem certeza de que a
// lista é completa (recursos/ ao lado do fluxo, que numa demanda pode ter só os Recursos novos), só acusa se pelo
// menos metade dos usados está nela, ou o nome que é quase igual a um dela.
function recursosSemDefinicao({ usos, fonte, externos = [] }) {
  if (!fonte) return [];
  const tem = new Set([...fonte.nomes, ...externos]);
  const usados = [...new Set(usos.map((u) => u.nome))];
  const faltam = new Set(usados.filter((n) => !tem.has(n)));
  const completa = fonte.certa || (usados.length - faltam.size) * 2 >= usados.length;
  return porNome(usos.filter((u) => faltam.has(u.nome) && (completa || parecido(u.nome, tem))), (nome) => {
    const sugestao = parecido(nome, tem);
    return {
      regra: REGRAS.recurso, sugestao,
      texto: (tambem) => `o Recurso "${nome}"${tambem} não está ${fonte.onde}; ${sugestao ? `o mais parecido é "${sugestao}"` : (fonte.dica && fonte.dica(nome)) || `se ele fica em outro lugar, ponha o nome em "recursos" de ${ARQUIVO_EXTERNAS}`}`,
    };
  });
}

// Os avisos de um fluxo inteiro, para o validar. contexto: o de contextoDoArquivo; sem ele, valem só as
// definições do próprio fluxo, e os Recursos não são conferidos.
function nomesSemDefinicao(fluxo, { externas = null, globais = null, recursos = null, problemas = [] } = {}) {
  const nomes = nomesDoFluxo(fluxo, globais);
  return [
    ...problemas.map((msg) => ({ nivel: 'aviso', regra: REGRAS.externas, msg, caminho: [] })),
    ...variaveisSemDefinicao(nomes, externas ? externas.variaveis : []),
    ...recursosSemDefinicao({ usos: nomes.recursos, fonte: recursos, externos: externas ? externas.recursos : [] }),
  ];
}

// ---- na simulação do push ----

// Compara os nomes com o que está no bot (os Recursos e as ações globais do rascunho) e com os Recursos do
// roteador, quando se sabe qual é. Só lê, e uma leitura que falha vira uma linha em "falhas": isto nunca impede
// o envio. O que o --base já usava sem definição é só contado, como na conferência de erros.
// roteador: { nome, client } ou { nome, erro } (sem como ler), ou null.
// Devolve { novos: [{ regra, nome, sugestao, bloco, blocoId, texto }], existentes, falhas: [texto] }.
async function conferirNomesNoBot({ client, novo, base, contexto = {}, roteador = null, leitura = { tentativas: 2, espera: 500 } }) {
  const falhas = [...(contexto.problemas || [])];
  const ext = contexto.externas || { variaveis: [], recursos: [] };
  const doNovo = nomesDoFluxo(novo, contexto.globais); const daBase = nomesDoFluxo(base, contexto.globais);
  let externas = ext.variaveis;
  if (variaveisSemDefinicao(doNovo, externas).length) {
    try {
      const globais = (await client.comando({ method: 'get', uri: `/buckets/${nomeBucket('working', 'acoes-globais')}` }, leitura)).resource;
      externas = [...externas, ...nomesDoFluxo({}, globais).gravadas];
    } catch (e) { if (!e.recusado || e.transitorio) falhas.push(`não consegui ler as ações globais do bot (${e.message}); uma variável que só elas gravam aparece como sem definição`); }
  }
  let fonte = null;
  if (doNovo.recursos.length) {
    try {
      const nomes = await listarNomes(client, leitura);
      let onde = 'no bot'; let semRoteador = !roteador;
      if (roteador) {
        try {
          if (roteador.erro) throw new Error(roteador.erro);
          nomes.push(...await listarNomes(roteador.client, leitura));
          onde = `no bot nem no roteador (${roteador.nome})`;
        } catch (e) { semRoteador = true; falhas.push(`não consegui ler os Recursos do roteador "${roteador.nome}" (${e.message}); um Recurso que só ele tem aparece como sem definição`); }
      }
      const locais = new Set(contexto.recursos ? contexto.recursos.nomes : []);
      fonte = {
        nomes, onde, certa: true,
        dica: (nome) => (locais.has(nome) ? `ele está ${contexto.recursos.onde}: envie com "recursos push"`
          : semRoteador ? 'se ele fica no roteador, diga qual é com --roteador <bot> ou em "roteador", no cadastro do bot no bots.json' : null),
      };
    } catch (e) { falhas.push(`não consegui ler os Recursos do bot (${e.message}); os nomes não foram conferidos`); }
  }
  const conferir = (nomes) => [...variaveisSemDefinicao(nomes, externas), ...recursosSemDefinicao({ usos: nomes.recursos, fonte, externos: ext.recursos })];
  const chave = (a) => `${a.regra}\u0000${a.nome}`;
  const antes = new Set(conferir(daBase).map(chave));
  const todos = conferir(doNovo);
  const novos = todos.filter((a) => !antes.has(chave(a)));
  return {
    novos: novos.map(({ regra, nome, sugestao, bloco, blocoId, msg }) => ({ regra, nome, sugestao, bloco, blocoId, texto: `${bloco}: ${msg}` })),
    existentes: todos.length - novos.length, falhas,
  };
}

// O texto para o push, ou null quando não há o que dizer. Os que o --base já tinha aparecem só na conta, junto
// de um novo: num subbot, costumam ser nomes do roteador que ninguém declarou.
function relatorioNomes(n) {
  if (!n || (!n.novos.length && !n.falhas.length)) return null;
  return [`Variáveis e Recursos sem definição (só aviso, não impede o envio): ${n.novos.length} novo(s), ${n.existentes} que já existia(m) no --base`,
    ...n.novos.map((a) => `  ! ${a.texto}`), ...n.falhas.map((t) => `  ! ${t}`)].join('\n');
}

module.exports = { ARQUIVO_EXTERNAS, DO_ROTEADOR, REGRAS, pastasAcima, nomesDaPasta, nomesDoFluxo, contextoDoArquivo, acoesGlobaisAoLado, lerExternas, parecido, variaveisSemDefinicao, recursosSemDefinicao, nomesSemDefinicao, conferirNomesNoBot, relatorioNomes };
