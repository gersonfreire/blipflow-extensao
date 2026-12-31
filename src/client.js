'use strict';
// Cliente da API de comandos do Blip (LIME). Só HTTP: nenhuma dependência.
// Guardas: PRD é somente leitura; escrita só com permissão explícita e só no RASCUNHO do Builder
// (blip_portal:builder_working_*) ou em Recursos; o id embutido na chave deve ser o do bot.
const crypto = require('crypto');
const config = require('./config');
const { idDaChave } = config;

const PARTES = { fluxo: 'flow', 'acoes-globais': 'global_actions', configuracao: 'configuration' };
const nomeBucket = (estado, parte) => `blip_portal:builder_${estado}_${PARTES[parte]}`;

// Chaves do blipflow-simulador: a parte secreta começa com "sim-". Elas não valem no Blip e não saem da máquina.
const chaveSimulada = (auth) => { try { return /^[^:]+:sim-/.test(Buffer.from(String(auth).replace(/^Key\s+/, ''), 'base64').toString('utf8')); } catch { return false; } };
const enderecoLocal = (url) => { try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname); } catch { return false; } };

class BlipClient {
  constructor({ url, auth, bot, permitirEscrita = false, fetchImpl }) {
    if (!url) throw new Error('BLIP_COMMANDS_URL não definido');
    if (chaveSimulada(auth) && !enderecoLocal(url)) throw new Error('a chave é simulada (do blipflow-simulador) e só vale na própria máquina: nada foi enviado');
    this.url = url; this.auth = auth; this.bot = bot; this.permitirEscrita = permitirEscrita;
    this.fetch = fetchImpl || globalThis.fetch;
    const id = idDaChave(auth);
    if (bot && bot.id && id && id !== bot.id) throw new Error(`a chave é do bot "${id}", mas o cadastro pede "${bot.id}"`);
  }

  // Leituras (get) são repetidas em falhas transitórias do Blip (HTTP 5xx ou 503 remoto). Escritas nunca.
  async comando(cmd, { tentativas = cmd.method === 'get' ? 5 : 1, espera = 2000 } = {}) {
    let ultimo;
    for (let i = 1; i <= tentativas; i++) {
      try { return await this.comandoUnico(cmd); } catch (e) {
        ultimo = e;
        if (!e.transitorio || i === tentativas) break;
        await new Promise((r) => setTimeout(r, espera * i));
      }
    }
    throw ultimo;
  }

  async comandoUnico(cmd) {
    let resp;
    try {
      resp = await this.fetch(this.url, {
        method: 'POST',
        headers: { Authorization: this.auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: crypto.randomUUID(), ...cmd }),
      });
    } catch (e) {
      if (!chaveSimulada(this.auth) || !e.cause || e.cause.code !== 'ECONNREFUSED') throw e;
      throw new Error(`o simulador está desligado? Ninguém atende em ${new URL(this.url).host}. Ligue com: blipflow-simulador iniciar <pasta>`);
    }
    if (!resp.ok) throw Object.assign(new Error(`HTTP ${resp.status} em ${cmd.method} ${cmd.uri}`), { transitorio: resp.status >= 500 });
    const r = await resp.json();
    if (r.status !== 'success') {
      const desc = r.reason ? `${r.reason.code} ${r.reason.description}` : r.status;
      // recusado: o Blip respondeu e disse não (ex.: bucket que não existe), ao contrário de rede ou HTTP.
      throw Object.assign(new Error(`Blip recusou ${cmd.method} ${cmd.uri}: ${desc}`), { transitorio: /\b5\d\d\b|ServiceUnavailable/.test(desc), recusado: true, blipCodigo: r.reason && r.reason.code });
    }
    return r;
  }

  // Só o blipflow-simulador cria bots por aqui (no Blip, é no portal): com outra chave ou endereço, nada é enviado.
  async criarBotSimulado({ nome, ambiente }) {
    if (!chaveSimulada(this.auth) || !enderecoLocal(this.url)) throw new Error('criar bot só no blipflow-simulador: use a chave de um bot simulado e o endereço desta máquina');
    return (await this.comando({ method: 'set', uri: '/simulador/bots', type: 'application/json', resource: { nome, ambiente } })).resource;
  }

  async lerBucket(nome) { return (await this.comando({ method: 'get', uri: `/buckets/${nome}` })).resource; }
  async lerFluxo(estado, parte = 'fluxo') { return this.lerBucket(nomeBucket(estado, parte)); }
  async lerRecurso(nome) { return (await this.comando({ method: 'get', uri: `/resources/${encodeURIComponent(nome)}` })).resource; }

  autorizarEscrita(uri) {
    if (!this.permitirEscrita) throw new Error('escrita não autorizada (somente leitura)');
    if (this.bot && this.bot.ambiente === 'prd') throw new Error('PRD é somente leitura no blipflow');
    if (!/^\/buckets\/blip_portal:builder_working_/.test(uri) && !/^\/resources\//.test(uri)) {
      throw new Error(`escrita recusada em ${uri}: só o rascunho do Builder e Recursos podem ser gravados`);
    }
  }

  async gravarRascunho(parte, valor) {
    const uri = `/buckets/${nomeBucket('working', parte)}`;
    this.autorizarEscrita(uri);
    return this.comando({ method: 'set', uri, type: 'application/json', resource: valor });
  }

  async gravarRecurso(nome, valor, tipo = 'text/plain') {
    const uri = `/resources/${encodeURIComponent(nome)}`;
    this.autorizarEscrita(uri);
    return this.comando({ method: 'set', uri, type: tipo, resource: valor });
  }
}

const AMBIENTES = ['dev', 'hmg', 'prd'];

// Cliente com tudo por parâmetro: o bot ({ id, ambiente }), a chave e o endereço da API. Não lê .env,
// bots.json nem variáveis do sistema; é o caminho para quem guarda as chaves em outro lugar (o cofre de
// senhas do editor). Mais rígido que o CLI: exige o id e o ambiente do bot e, para gravar, ambiente dev
// ou hmg. A chave precisa ser do bot informado (o construtor confere o id embutido nela).
function criarCliente({ bot, auth, url, permitirEscrita = false, fetchImpl } = {}) {
  if (!bot || typeof bot !== 'object' || !bot.id) throw new Error('informe o bot com "id" (e "ambiente")');
  if (!AMBIENTES.includes(bot.ambiente)) throw new Error(`o "ambiente" do bot deve ser dev, hmg ou prd (veio ${JSON.stringify(bot.ambiente)})`);
  if (permitirEscrita && bot.ambiente === 'prd') throw new Error('PRD é somente leitura no blipflow');
  if (!url) throw new Error('informe o endereço da API de comandos (url)');
  const chave = config.credencialInformada(auth);
  if (!idDaChave(chave)) throw new Error('a chave informada não tem o formato esperado (base64 de "id:chave")');
  return new BlipClient({ url, auth: chave, bot, permitirEscrita, fetchImpl });
}

// Cliente de um bot do bots.json da pasta. A chave e o endereço podem vir por parâmetro (auth, url);
// o que não vier sai do .env e das variáveis do sistema, como no CLI.
function clienteDoBot(nome, { raiz, auth, url, escrita = false, fetchImpl } = {}) {
  const cfg = config.carregar(raiz);
  const bot = cfg.bots[nome];
  if (!bot) throw new Error(`bot "${nome}" não está em bots.json (cadastrados: ${Object.keys(cfg.bots).join(', ') || 'nenhum'})`);
  const chave = auth !== undefined ? config.credencialInformada(auth) : config.credencial(bot, cfg.env);
  return { bot, client: new BlipClient({ url: url || cfg.env.BLIP_COMMANDS_URL, auth: chave, bot, permitirEscrita: escrita, fetchImpl }) };
}

module.exports = { chaveSimulada, enderecoLocal, BlipClient, criarCliente, clienteDoBot, nomeBucket, PARTES };
