'use strict';
// Os serviços de um roteador, lidos do próprio Blip: o nome de cada serviço e o bot que o atende. O roteador guarda a
// lista na configuração dele ("Application"), junto de dados que não interessam aqui (número, PIN e chaves do canal):
// só saem daqui o nome do serviço, o id do bot, o título e qual é o padrão. Só lê do Blip.
const fs = require('fs');
const path = require('path');
const SV = require('./servicos');

const URI = '/configuration/caller';
const PASTA = 'conversa-preparada'; // a mesma do preparar-conversa

const texto = (v) => (typeof v === 'string' ? v.trim() : '');
function filhos(item) {
  let a; try { a = typeof item.value === 'string' ? JSON.parse(item.value) : item.value; } catch { return null; }
  return a && a.settings && Array.isArray(a.settings.children) ? a.settings.children : null;
}

// Devolve [{ servico, id, titulo, padrao }], na ordem do roteador. Um bot sem serviços não é um roteador: erro que diz isso.
async function lerServicosDoRoteador({ client, nome, leitura }) {
  const r = (await client.comando({ method: 'get', uri: URI }, leitura)).resource;
  const itens = r && Array.isArray(r.items) ? r.items : [];
  const lista = itens.filter((i) => i && i.name === 'Application').map(filhos).find(Boolean);
  if (!lista) throw new Error(`${nome || 'este bot'} não é um roteador: o Blip não mostra nenhum serviço ligado a ele`);
  return lista.map((c) => ({ servico: texto(c.service) || texto(c.shortName), id: texto(c.identity).split('@')[0], titulo: texto(c.longName) || texto(c.shortName), padrao: c.isDefault === true }))
    .filter((c) => c.servico && c.id);
}

// Onde fica a lista baixada de um roteador. Cada um tem a sua, para vários roteadores no mesmo projeto.
const arquivoDosServicos = (raiz, id) => path.join(raiz, PASTA, id, SV.ARQUIVO_PADRAO);

// Guarda a lista no formato do servicos-roteador.json, com o bot de cada serviço pelo nome no bots.json.
function gravarServicosDoRoteador({ raiz, bot, nome, servicos, bots = {}, agora = new Date() }) {
  if (!/^[A-Za-z0-9_.-]+$/.test(bot.id) || /^\.+$/.test(bot.id)) throw new Error(`o id "${bot.id}" não serve como nome de pasta`);
  const nomeDe = (id) => Object.keys(bots).find((n) => bots[n] && bots[n].id === id);
  const arquivo = arquivoDosServicos(raiz, bot.id);
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const dados = { roteador: nome, data: agora.toISOString().slice(0, 10), servicos: servicos.map((s) => ({ nome: s.servico, id: s.id, ...(nomeDe(s.id) ? { bot: nomeDe(s.id) } : {}), ...(s.padrao ? { padrao: true } : {}) })) };
  fs.writeFileSync(arquivo, `${JSON.stringify(dados, null, 2)}\n`, 'utf8');
  return arquivo;
}

module.exports = { lerServicosDoRoteador, gravarServicosDoRoteador, arquivoDosServicos };
