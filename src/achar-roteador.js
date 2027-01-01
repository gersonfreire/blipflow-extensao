'use strict';
// De que bot vêm os Recursos que o bot do fluxo não tem. O roteador é o que o bots.json diz; quando ele não diz
// (ou o do último preparo não serve), procura pelos nomes nos outros bots do bots.json. Só lista nomes: o valor só
// é lido depois, e só do bot escolhido. Quem decide é a pessoa, menos quando só há um roteador com mais nomes.
const P = require('./posicao');
const R = require('./recursos');
const { ambienteNoNome, ambienteNoId } = require('./ambiente');

const AO_MESMO_TEMPO = 6;
// Um roteador costuma dizer que é: "roteador-hmg", "lojarouter".
const pareceRoteador = (nome, bot) => /rot[ea]ador|router/i.test(`${nome} ${(bot && bot.id) || ''}`);
const ehProducao = (nome, bot) => !bot || (bot.ambiente !== 'dev' && bot.ambiente !== 'hmg') || [ambienteNoNome(nome), ambienteNoId(nome), ambienteNoId(bot.id)].includes('prd');

async function emPartes(lista, fn) {
  const saida = []; let i = 0;
  const um = async () => { while (i < lista.length) { const k = i++; saida[k] = await fn(lista[k]); } };
  await Promise.all(Array.from({ length: Math.min(AO_MESMO_TEMPO, lista.length) }, um));
  return saida;
}

// nomes: os Recursos sem dono. bot: o do fluxo. candidatos: [{ nome, bot, client } ou { nome, bot, erro }].
// Lê primeiro os do mesmo ambiente; os do outro, só se nenhum deles tem nada. Produção nunca é lida.
// Devolve { nomes, lidos, naoLidos: [{ nome, motivo }], achados: [{ nome, id, ambiente, tem }], escolhido: nome | null }.
async function procurarRecursos({ nomes, bot, candidatos, leitura }) {
  const validos = candidatos.filter((c) => !ehProducao(c.nome, c.bot) && c.bot.id !== bot.id);
  const naoLidos = []; let lidos = 0; let achados = [];
  for (const mesmo of [true, false]) {
    const grupo = validos.filter((c) => (c.bot.ambiente === bot.ambiente) === mesmo);
    const r = await emPartes(grupo, async (c) => {
      if (c.erro) { naoLidos.push({ nome: c.nome, motivo: c.erro }); return null; }
      try {
        const la = new Set(await R.listarNomes(c.client, leitura)); lidos++;
        return { nome: c.nome, id: c.bot.id, ambiente: c.bot.ambiente, tem: nomes.filter((n) => la.has(n)) };
      } catch (e) { naoLidos.push({ nome: c.nome, motivo: e.message }); return null; }
    });
    achados = r.filter((x) => x && x.tem.length).sort((a, b) => b.tem.length - a.tem.length || pareceRoteador(b.nome, b) - pareceRoteador(a.nome, a));
    if (achados.length) break;
  }
  const primeiros = achados.filter((x) => x.tem.length === achados[0].tem.length && x.ambiente === bot.ambiente && pareceRoteador(x.nome, x));
  return { nomes, lidos, naoLidos, achados, escolhido: primeiros.length === 1 ? primeiros[0].nome : null };
}

// O texto do bots.json com o campo "roteador" de um bot. Só esse campo muda: o resto fica byte a byte.
function comRoteador(texto, nome, roteador) {
  const dados = JSON.parse(texto.replace(/^\uFEFF/, '')); const bot = dados.bots && dados.bots[nome];
  if (!bot || typeof bot !== 'object') throw new Error(`o bot "${nome}" não está no bots.json`);
  if (!dados.bots[roteador]) throw new Error(`o roteador "${roteador}" não está no bots.json`);
  const indice = P.indexar(texto); const valor = JSON.stringify(roteador);
  const atual = P.intervalo(indice, ['bots', nome, 'roteador']);
  if (atual) return texto.slice(0, atual.inicio) + valor + texto.slice(atual.fim);
  const campos = Object.keys(bot);
  const objeto = P.intervalo(indice, ['bots', nome]);
  if (!campos.length) return `${texto.slice(0, objeto.inicio)}{ "roteador": ${valor} }${texto.slice(objeto.fim)}`;
  const ultimo = P.intervalo(indice, ['bots', nome, campos[campos.length - 1]]);
  // O mesmo espaço que separa o primeiro campo da chave que abre o objeto: uma linha por campo, ou tudo numa linha.
  const espaco = /^\{(\s*)/.exec(texto.slice(objeto.inicio, objeto.fim))[1];
  return `${texto.slice(0, ultimo.fim)},${espaco}"roteador": ${valor}${texto.slice(ultimo.fim)}`;
}

module.exports = { procurarRecursos, comRoteador, pareceRoteador };
