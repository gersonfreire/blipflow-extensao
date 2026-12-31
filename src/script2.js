'use strict';
// As APIs do Script 2.0 (context, time, TimeSpan e request) para a conversa simulada. Fonte: a ajuda do Blip,
// "Ação Executar script" (vscode/tipos/blip-script-v2.d.ts). Nada fala com a internet: request usa as respostas
// informadas. O que a ajuda não diz (o formato padrão de dateToString) sai com aviso.
const FUSO = 'America/Sao_Paulo';
const PADRAO = 'yyyy-MM-dd HH:mm:ss';
const PARTES = /yyyy|yy|MM|M|dd|d|HH|H|mm|m|ss|s|'[^']*'|[^yMdHms']+|./g;

// As partes de um instante num fuso.
function partesEm(data, fuso) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: fuso, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const p = Object.fromEntries(f.formatToParts(data).map((x) => [x.type, Number(x.value)]));
  return { y: p.year, M: p.month, d: p.day, H: p.hour, m: p.minute, s: p.second };
}

// O instante em que o relógio do fuso marca essas partes.
function noFuso({ y, M, d, H = 0, m = 0, s = 0 }, fuso) {
  const alvo = Date.UTC(y, M - 1, d, H, m, s);
  const desvio = (t) => { const p = partesEm(new Date(t), fuso); return Date.UTC(p.y, p.M - 1, p.d, p.H, p.m, p.s) - t; };
  const t = alvo - desvio(alvo);
  return new Date(alvo - desvio(t));
}

function formatar(data, formato, fuso) {
  const p = partesEm(data, fuso);
  return formato.replace(PARTES, (x) => {
    if (x === 'yyyy') return String(p.y).padStart(4, '0');
    if (x === 'yy') return String(p.y % 100).padStart(2, '0');
    if (x[0] === "'") return x.slice(1, -1);
    if (/^(MM|dd|HH|mm|ss)$/.test(x)) return String(p[x[0]]).padStart(2, '0');
    if (/^[MdHms]$/.test(x)) return String(p[x]);
    return x;
  });
}

// Lê um texto no formato do .NET (dd/MM/yyyy…). Sem formato, aceita AAAA-MM-DD com hora opcional, ou o que o
// Date lê com o fuso escrito.
function interpretar(texto, formato, fuso) {
  const t = String(texto).trim();
  const partes = { y: 1970, M: 1, d: 1 };
  if (!formato) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(t);
    if (m) return noFuso({ y: +m[1], M: +m[2], d: +m[3], H: +(m[4] || 0), m: +(m[5] || 0), s: +(m[6] || 0) }, fuso);
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) throw new Error(`time.parseDate não entendeu a data "${t}"`);
    return d;
  }
  const nomes = [];
  const re = formato.replace(PARTES, (x) => {
    if (/^(yyyy|yy|MM|M|dd|d|HH|H|mm|m|ss|s)$/.test(x)) { nomes.push(x); return x === 'yyyy' ? '(\\d{4})' : x.length === 2 ? '(\\d{2})' : '(\\d{1,2})'; }
    return (x[0] === "'" ? x.slice(1, -1) : x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  const m = new RegExp(`^${re}$`).exec(t);
  if (!m) throw new Error(`time.parseDate: "${t}" não está no formato "${formato}"`);
  nomes.forEach((n, i) => { const v = Number(m[i + 1]); partes[n[0]] = n === 'yy' ? 2000 + v : v; });
  const d = noFuso(partes, fuso);
  const volta = partesEm(d, fuso);
  if (volta.M !== partes.M || volta.d !== partes.d) throw new Error(`time.parseDate: a data "${t}" não existe`);
  return d;
}

// As APIs de uma ação "Executar script 2.0". conversa: a simulação; buscar(url, opções): a resposta HTTP
// informada, { status, corpo }, ou null.
function apis(conversa, buscar) {
  const comoTexto = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  const milissegundos = (n) => ({ totalMilliseconds: n });
  return {
    TimeSpan: {
      fromMilliseconds: milissegundos, fromSeconds: (s) => milissegundos(s * 1000), fromMinutes: (m) => milissegundos(m * 60000),
      fromHours: (h) => milissegundos(h * 3600000), fromDays: (d) => milissegundos(d * 86400000),
    },
    time: {
      parseDate: (texto, { format, timeZone = FUSO } = {}) => interpretar(texto, format, timeZone),
      dateToString: (data, { format, timeZone = FUSO } = {}) => {
        if (!format) conversa.aviso(`time.dateToString sem formato: a ajuda do Blip não diz o padrão; aqui saiu "${PADRAO}"`);
        return formatar(new Date(data.getTime()), format || PADRAO, timeZone);
      },
      sleep: () => {},
    },
    context: {
      // A expiração é ignorada: aqui a variável vale até o fim da conversa.
      setVariableAsync: async (nome, valor) => { conversa.gravar(String(nome), valor === undefined || valor === null ? valor : comoTexto(valor)); },
      getVariableAsync: async (nome) => { const v = conversa.valor(String(nome)); return v === undefined ? '' : comoTexto(v); },
      deleteVariableAsync: async (nome) => { conversa.gravar(String(nome), undefined); },
    },
    request: {
      fetchAsync: async (url, opcoes = {}) => {
        const r = buscar(String(url), opcoes);
        const corpo = r && r.corpo !== undefined ? r.corpo : '';
        const status = r ? Number(r.status) : 0;
        return {
          status, success: status >= 200 && status < 300, headers: {}, body: corpo,
          jsonAsync: async () => JSON.parse(corpo),
        };
      },
    },
  };
}

module.exports = { apis, formatar, interpretar };
