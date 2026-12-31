'use strict';
// Os valores que o Blip gera sozinho numa conversa e que a simulação também gera: a data e a hora (calendar.*), o
// bot (application.*), o bloco atual e o anterior (state.*), o sorteio (random.*) e o tipo da mensagem (input.type).
// Nomes e formatos são os da ajuda do Blip ("Builder variables"); nenhum foi conferido num bot. A data e a hora
// são as de Greenwich (GMT-0), como a ajuda diz. Também a mensagem (input.length, input.message.*), a intenção informada
// (input.intent.*, input.entity.*), o roteador (tunnel.*) e o ticket (ticket.*), quando quem chama os informa. As contas
// com datas (calendar.plus3days.date) seguem o código público do Builder, de 2020: o mês tem 30 dias, e o ano, 365.
const crypto = require('crypto');

const dois = (n) => String(n).padStart(2, '0');
const DIA = 24 * 60 * 60 * 1000;
const DO_CALENDARIO = {
  datetime: (d) => `${dois(d.getUTCMonth() + 1)}/${dois(d.getUTCDate())}/${dois(d.getUTCFullYear() % 100)} ${dois(d.getUTCHours())}:${dois(d.getUTCMinutes())}:${dois(d.getUTCSeconds())}`,
  date: (d) => d.toISOString().slice(0, 10),
  time: (d) => `${dois(d.getUTCHours())}:${dois(d.getUTCMinutes())}`,
  day: (d) => d.getUTCDate(), month: (d) => d.getUTCMonth() + 1, year: (d) => d.getUTCFullYear(),
  hour: (d) => d.getUTCHours(), minute: (d) => d.getUTCMinutes(), second: (d) => d.getUTCSeconds(), dayofweek: (d) => d.getUTCDay(),
  unixtime: (d) => Math.floor(d.getTime() / 1000), unixtimemilliseconds: (d) => d.getTime(),
};
DO_CALENDARIO.unixtimemiliseconds = DO_CALENDARIO.unixtimemilliseconds; // a ajuda escreve dos dois jeitos
const RE_CALENDARIO = /^(?:(tomorrow|yesterday|today)\.)?(?:(plus|minus)(\d+)(millisecond|second|minute|hour|day|week|month|year)s?\.)?([a-z]+)$/;
const PERIODOS = { millisecond: 1, second: 1000, minute: 60 * 1000, hour: 60 * 60 * 1000, day: DIA, week: 7 * DIA, month: 30 * DIA, year: 365 * DIA };
const doCalendario = (m, agora) => {
  const conta = m[2] ? (m[2] === 'plus' ? 1 : -1) * Number(m[3]) * PERIODOS[m[4]] : 0;
  const d = new Date(agora.getTime() + (m[1] === 'tomorrow' ? DIA : m[1] === 'yesterday' ? -DIA : 0) + conta);
  return Number.isNaN(d.getTime()) ? undefined : DO_CALENDARIO[m[5]](d);
};
const DO_BOT = {
  identifier: (id) => id, domain: () => 'msging.net', identity: (id) => `${id}@msging.net`,
  instance: () => 'simulador', node: (id) => `${id}@msging.net/simulador`,
};
const DO_ESTADO = {
  id: (c) => c.bloco && c.bloco.id, name: (c) => c.bloco && String(c.bloco.$title || '').trim(),
  'previous.id': (c) => c.anterior && c.anterior.id, 'previous.name': (c) => c.anterior && String(c.anterior.$title || '').trim(),
};
const semNo = (e) => (e === undefined ? undefined : String(e).split('/')[0]);
const DA_MENSAGEM = {
  id: (c, bot, novo) => (c.mensagemId ||= novo()),
  from: (c) => c.dadosDoContato.identity, fromidentity: (c) => semNo(c.dadosDoContato.identity),
  to: (c, bot) => bot && bot.id && `${bot.id}@msging.net`, toidentity: (c, bot) => bot && bot.id && `${bot.id}@msging.net`,
};
// Os nomes de uma parte do objeto, sem diferença de maiúsculas ({{ticket.sequentialId}}).
const doObjeto = (o, nome) => { const k = o && Object.keys(o).find((x) => x.toLowerCase() === nome); return k === undefined || k === null ? undefined : typeof o[k] === 'object' && o[k] ? JSON.stringify(o[k]) : o[k]; };
function daEntrada(n, c, bot, novo) {
  if (c.entradaAtual === undefined) return undefined;
  if (n === 'type') return c.tipoDaEntrada || 'text/plain';
  if (n === 'length') return String(c.entradaAtual).length;
  if (n === 'message') return JSON.stringify({ id: DA_MENSAGEM.id(c, bot, novo), from: DA_MENSAGEM.from(c), to: DA_MENSAGEM.to(c, bot) || undefined, type: c.tipoDaEntrada || 'text/plain', content: c.entradaAtual });
  if (n.startsWith('message.')) { const f = DA_MENSAGEM[n.slice('message.'.length)]; return f && (f(c, bot, novo) || undefined); }
  if (!c.inteligencia) return undefined;
  if (n.startsWith('intent.')) return doObjeto(c.inteligencia.intencao, n.slice('intent.'.length));
  const e = /^entity\.(.+)\.(name|value)$/.exec(n);
  if (e) { const valor = c.entidade(e[1]); return valor === undefined ? undefined : e[2] === 'name' ? e[1] : valor; }
  return undefined;
}
const DO_SORTEIO = new Set(['guid', 'string', 'integer']);

// A simulação gera este nome (calendar.date, state.id…)? comBot: sabe-se de que bot é o fluxo.
function ehGerado(nome, { comBot = false } = {}) {
  const m = /^([a-z]+)\.(.+)$/.exec(String(nome).toLowerCase());
  if (!m) return false;
  const c = RE_CALENDARIO.exec(m[2]);
  return m[1] === 'calendar' ? !!c && c[5] in DO_CALENDARIO : m[1] === 'application' ? comBot && m[2] in DO_BOT
    : m[1] === 'state' ? m[2] in DO_ESTADO : m[1] === 'random' ? DO_SORTEIO.has(m[2]) : m[1] === 'input' && (['type', 'length', 'message'].includes(m[2]) || (m[2].startsWith('message.') && m[2].slice('message.'.length) in DA_MENSAGEM));
}

function sortear(nome, sorteio) {
  const inteiro = (n) => Math.floor(sorteio() * n);
  if (nome === 'integer') return inteiro(2147483647);
  if (nome === 'string') return Array.from({ length: 10 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[inteiro(36)]).join('');
  if (sorteio === Math.random) return crypto.randomUUID();
  const h = Array.from({ length: 32 }, () => inteiro(16).toString(16)).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`;
}

// conversa: a simulação, com bloco, anterior e entradaAtual. Devolve (origem, nome) => texto ou undefined.
function gerador({ bot = null, agora = () => new Date(), sorteio = Math.random, conversa }) {
  return (origem, nome) => {
    const n = nome.toLowerCase(); let v;
    if (origem === 'calendar') {
      const m = RE_CALENDARIO.exec(n);
      if (m && m[5] in DO_CALENDARIO) v = doCalendario(m, agora());
    } else if (origem === 'application') v = bot && bot.id && n in DO_BOT ? DO_BOT[n](bot.id) : undefined;
    else if (origem === 'state') v = n in DO_ESTADO ? DO_ESTADO[n](conversa) : undefined;
    else if (origem === 'random') v = DO_SORTEIO.has(n) ? sortear(n, sorteio) : undefined;
    else if (origem === 'input') v = daEntrada(n, conversa, bot, () => sortear('guid', sorteio));
    else if (origem === 'tunnel') v = doObjeto(conversa.tunel, n);
    else if (origem === 'ticket') v = doObjeto(conversa.ticket, n);
    return v === undefined || v === null ? undefined : String(v);
  };
}

module.exports = { ehGerado, gerador };
