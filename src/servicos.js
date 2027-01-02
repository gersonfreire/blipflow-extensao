'use strict';
// Serviços do roteador: a lista de nomes que a ação "Redirecionar a um serviço" aceita, como aparece em
// Serviços no roteador. O subbot gerar confere cada destino da especificação contra ela, sem acessar o Blip.
//
// A lista vem de um arquivo (servicos-roteador.json na pasta da especificação, ou --servicos):
//   ["retencao", "cadastro"]                                  ou
//   { "roteador": "…", "data": "AAAA-MM-DD", "servicos": ["retencao", "cadastro"] }
// Um item também pode ser um objeto com "nome" ou "servico" (o nome do serviço) e, se quiser, "bot": o bot dele, pelo nome
// no bots.json, e "padrao": true no que atende quem chega ao roteador. É o que deixa preparar e simular a conversa com o destino (destinos.js).
const fs = require('fs');
const path = require('path');
const { semAcento } = require('./menu');

const ARQUIVO_PADRAO = 'servicos-roteador.json';

const dinamico = (s) => /\{\{[^}]+\}\}/.test(s);
const normal = (s) => semAcento(String(s)).toLowerCase().replace(/[\s_-]+/g, '');

// Lê e confere o arquivo; devolve { arquivo, roteador, data, servicos, bots: { serviço: bot }, padrao: serviço ou null } ou lança um erro que diz o que corrigir.
function lerServicos(arquivo) {
  let dados;
  try { dados = JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
    throw new Error(`não consegui ler a lista de serviços do roteador ${arquivo}: ${e.code === 'ENOENT' ? 'o arquivo não existe' : e.message}`);
  }
  const lista = Array.isArray(dados) ? dados : dados && typeof dados === 'object' ? dados.servicos : undefined;
  if (!Array.isArray(lista)) throw new Error(`${arquivo}: use uma lista de nomes ou { "servicos": [ … ] }`);
  const servicos = []; const bots = {}; let padrao = null;
  lista.forEach((it, i) => {
    const nome = typeof it === 'string' ? it : it && typeof it === 'object' ? (it.nome !== undefined ? it.nome : it.servico) : undefined;
    if (typeof nome !== 'string' || !nome.trim()) throw new Error(`${arquivo}: o item ${i + 1} da lista de serviços não tem nome (use um texto, ou um objeto com "nome")`);
    if (!servicos.includes(nome.trim())) servicos.push(nome.trim());
    const { bot } = typeof it === 'object' ? it : {};
    if (typeof it === 'object' && it.padrao === true && !padrao) padrao = nome.trim();
    if (bot !== undefined && (typeof bot !== 'string' || !bot.trim())) throw new Error(`${arquivo}: o "bot" do serviço "${nome.trim()}" deve ser o nome de um bot do bots.json`);
    if (bot && !(nome.trim() in bots)) bots[nome.trim()] = bot.trim();
  });
  if (!servicos.length) throw new Error(`${arquivo}: a lista de serviços está vazia`);
  const meta = Array.isArray(dados) ? {} : dados;
  return { arquivo, roteador: typeof meta.roteador === 'string' ? meta.roteador : null, data: typeof meta.data === 'string' ? meta.data : null, servicos, bots, padrao };
}

// A lista a usar: o arquivo pedido, ou servicos-roteador.json na pasta base se existir; null se não há lista.
function servicosPara({ servicos, base = process.cwd() } = {}) {
  if (servicos === false) return null;
  if (Array.isArray(servicos)) return { arquivo: null, roteador: null, data: null, servicos: servicos.map(String), bots: {} };
  if (servicos && typeof servicos === 'object') return servicos;
  if (typeof servicos === 'string') return lerServicos(path.resolve(base, servicos));
  const padrao = path.join(base, ARQUIVO_PADRAO);
  return fs.existsSync(padrao) ? lerServicos(padrao) : null;
}

function distancia(a, b) {
  const m = a.length; const n = b.length;
  let ant = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    ant = cur;
  }
  return ant[n];
}

// Confere um nome de serviço. Devolve { ok: true } ou { ok: false, sugestao, soGrafia }.
// soGrafia: o nome existe, mas escrito com outras maiúsculas, acentos, espaços ou hífens.
function conferirServico(nome, lista) {
  if (dinamico(nome) || lista.includes(nome)) return { ok: true };
  const n = normal(nome);
  const igual = lista.find((s) => normal(s) === n);
  if (igual) return { ok: false, sugestao: igual, soGrafia: true };
  let melhor = null; let menor = Infinity;
  for (const s of lista) {
    const d = distancia(n, normal(s));
    if (d < menor) { menor = d; melhor = s; }
  }
  const limite = Math.max(2, Math.floor(n.length / 3));
  if (menor <= limite) return { ok: false, sugestao: melhor, soGrafia: false };
  // Um nome dentro do outro ("cadastro" e "cadastrobeneficiario"): sugere o mais curto dos que contêm.
  const contem = n.length >= 4 ? lista.filter((s) => normal(s).includes(n) || (normal(s).length >= 4 && n.includes(normal(s)))) : [];
  contem.sort((a, b) => a.length - b.length);
  return { ok: false, sugestao: contem[0] || null, soGrafia: false };
}

function mensagemServico(bloco, nome, r, origem) {
  const onde = origem ? `em ${origem}` : 'na lista de serviços do roteador';
  if (r.soGrafia) return `"${bloco}": o serviço "${nome}" está ${onde} escrito "${r.sugestao}"; use o nome exatamente como em Serviços`;
  return `"${bloco}": o serviço "${nome}" não está ${onde}${r.sugestao ? `; o mais parecido é "${r.sugestao}"` : ''}`;
}

module.exports = { ARQUIVO_PADRAO, lerServicos, servicosPara, conferirServico, mensagemServico, distancia };
