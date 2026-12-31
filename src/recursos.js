'use strict';
// Recursos de um bot: os valores (texto ou JSON) que blocos e scripts leem com {{resource.nome}}.
// Lista, baixa para uma pasta e envia de uma pasta de volta ao bot.
//
// Pasta de Recursos: um arquivo por Recurso e um _manifesto.json.
//   <nome>.txt   Recurso de texto. O arquivo termina com uma quebra de linha que não faz parte do valor:
//                o pull a acrescenta e o push tira uma (a que os editores põem no fim). Assim um texto
//                que entra entre aspas num script não ganha uma quebra de linha por engano.
//                Fim de linha CRLF (Windows) vira LF na leitura: o bot recebe sempre LF.
//   <nome>.json  Recurso JSON, formatado com 2 espaços.
//   _manifesto.json  de onde e quando veio, o tipo de cada Recurso e o SHA-256 de cada valor. O push
//                usa o manifesto como base: só grava sem --sobrescrever o que não mudou no bot desde o pull.
// Uma pasta sem manifesto (escrita à mão, como recursos/ de uma demanda) também serve para o push.
//
// Confirmado no Blip real (22/12/2026): bot sem Recursos responde 67 à lista.
// A confirmar: o formato da lista (/resources?$skip=&$take=, coleção com items e total),
// o campo "type" na leitura de cada Recurso e o formato do valor de um Recurso JSON (objeto ou texto).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const F = require('./flow');
const { OCULTO } = require('./segredos');

const PAGINA = 100;
const MANIFESTO = '_manifesto.json';
const VERSAO = require('../package.json').version;
const TEXTO = 'text/plain';
const JSON_TIPO = 'application/json';

const uriRecurso = (nome) => `/resources/${encodeURIComponent(nome)}`;
const carimbo = (d) => d.toISOString().replace(/[:.]/g, '-');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// JSON com as chaves em ordem: dois valores iguais dão o mesmo texto, qualquer que seja a ordem das chaves.
function estavel(v) {
  if (Array.isArray(v)) return `[${v.map(estavel).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${estavel(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}
const hashValor = (v) => sha256(Buffer.from(estavel(v), 'utf8'));
const igualValor = (a, b) => estavel(a) === estavel(b);
// Texto de um arquivo .txt como valor de Recurso: CRLF (Windows) vira LF e sai a quebra de linha final.
// Assim o mesmo arquivo dá o mesmo valor no Windows e no Linux, mesmo depois de passar pelo git.
const textoDoArquivo = (bruto) => bruto.replace(/\r\n/g, '\n').replace(/\n$/, '');
const semCR = (s) => s.replace(/\r\n/g, '\n');

// Nomes que viram nome de arquivo no Windows e no Linux sem surpresa.
function motivoNomeInseguro(nome) {
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(nome)) return 'o nome tem caracteres que não cabem num nome de arquivo (use letras, números, ponto, hífen e sublinhado)';
  if (nome === MANIFESTO.replace(/\.json$/, '')) return `o nome ${nome} é o do manifesto do blipflow`;
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(nome)) return 'o nome é reservado no Windows';
  return null;
}

// Lista todos os nomes, página a página. Só lê.
async function listarNomes(client, leitura) {
  const nomes = [];
  for (let skip = 0; ; skip += PAGINA) {
    let r;
    try { r = await client.comando({ method: 'get', uri: `/resources?$skip=${skip}&$take=${PAGINA}` }, leitura); } catch (e) {
      // Bot sem nenhum Recurso: o Blip não devolve lista vazia, recusa com 67 ("No keys has been found").
      if (e.blipCodigo === 67) break;
      throw e;
    }
    const col = r.resource || {};
    const itens = Array.isArray(col.items) ? col.items : [];
    nomes.push(...itens.map(String));
    if (itens.length < PAGINA || (typeof col.total === 'number' && nomes.length >= col.total)) break;
    if (skip >= 100000) throw new Error('a lista de Recursos não terminou depois de 100 mil nomes');
  }
  return [...new Set(nomes)].sort((a, b) => a.localeCompare(b));
}

async function lerUm(client, nome, leitura) {
  const r = await client.comando({ method: 'get', uri: uriRecurso(nome) }, leitura);
  const tipo = r.type || (typeof r.resource === 'string' ? TEXTO : JSON_TIPO);
  return { nome, tipo, valor: r.resource };
}

// Lê os Recursos pedidos (ou todos). Nomes inseguros, nomes que só diferem por maiúsculas e Recursos
// que o Blip recusar (ex.: apagados entre a lista e a leitura) vão para "pulados". Falha de rede ou
// HTTP interrompe: quem chama não deve gravar nada pela metade.
// noBot: a lista já lida, para não pedir de novo.
async function lerRecursos(client, { nomes, leitura, noBot: jaLida } = {}) {
  const noBot = jaLida || await listarNomes(client, leitura);
  let alvo = noBot;
  if (nomes && nomes.length) {
    const faltam = nomes.filter((n) => !noBot.includes(n));
    if (faltam.length) throw new Error(`Recurso(s) que não existem no bot: ${faltam.join(', ')}`);
    alvo = [...new Set(nomes)];
  }
  const pulados = [];
  const porMinuscula = new Map();
  for (const n of alvo) porMinuscula.set(n.toLowerCase(), [...(porMinuscula.get(n.toLowerCase()) || []), n]);
  const recursos = [];
  for (const nome of alvo) {
    const inseguro = motivoNomeInseguro(nome);
    if (inseguro) { pulados.push({ nome, motivo: inseguro }); continue; }
    const iguais = porMinuscula.get(nome.toLowerCase());
    if (iguais.length > 1) { pulados.push({ nome, motivo: `só difere de ${iguais.filter((x) => x !== nome).join(', ')} por maiúsculas (o Windows não guarda os dois arquivos)` }); continue; }
    try { recursos.push(await lerUm(client, nome, leitura)); } catch (e) {
      if (!e.recusado || e.transitorio) throw e;
      pulados.push({ nome, motivo: e.message });
    }
  }
  return { recursos, pulados, total: noBot.length };
}

// O arquivo de um Recurso: texto vira .txt (com a quebra de linha final), o resto vira .json.
function arquivoDoRecurso({ nome, valor }) {
  if (typeof valor === 'string') return { arquivo: `${nome}.txt`, buf: Buffer.from(valor + '\n', 'utf8') };
  return { arquivo: `${nome}.json`, buf: Buffer.from(JSON.stringify(valor === undefined ? null : valor, null, 2) + '\n', 'utf8') };
}

// Grava uma pasta de Recursos com manifesto. A pasta não pode existir com conteúdo.
function gravarPasta(destino, recursos, meta = {}) {
  if (fs.existsSync(destino) && fs.readdirSync(destino).length) throw new Error(`${destino} já existe e não está vazia; escolha outra pasta com --out`);
  fs.mkdirSync(destino, { recursive: true });
  const itens = [];
  for (const r of [...recursos].sort((a, b) => a.nome.localeCompare(b.nome))) {
    const { arquivo, buf } = arquivoDoRecurso(r);
    fs.writeFileSync(path.join(destino, arquivo), buf);
    itens.push({ nome: r.nome, tipo: r.tipo, arquivo, bytes: buf.length, sha256: sha256(buf), valorSha256: hashValor(r.valor) });
  }
  const manifesto = { ferramenta: `blipflow ${VERSAO}`, ...meta, recursos: itens };
  fs.writeFileSync(path.join(destino, MANIFESTO), JSON.stringify(manifesto, null, 2) + '\n', 'utf8');
  return manifesto;
}

async function baixarRecursos({ client, bot, nome, nomes, pasta, agora = new Date(), leitura } = {}) {
  const destino = pasta || path.join('recursos-baixados', `${bot.id}_${carimbo(agora)}`);
  if (fs.existsSync(destino) && fs.readdirSync(destino).length) throw new Error(`${destino} já existe e não está vazia; escolha outra pasta com --out`);
  const lidos = await lerRecursos(client, { nomes, leitura });
  const manifesto = gravarPasta(destino, lidos.recursos, { bot: nome || null, id: bot.id, ambiente: bot.ambiente, data: agora.toISOString(), totalNoBot: lidos.total, pulados: lidos.pulados });
  return { pasta: destino, manifesto };
}

// O motivo de um JSON inválido sem o trecho do arquivo que o Node cita: o Recurso pode guardar um token.
const semTrecho = (msg) => { const m = msg.replace(/(,\s*)?(\.\.\.)?"[\s\S]*"(\.\.\.)? is not valid JSON$/, ''); return m && !/'/.test(m) ? `: ${m}` : ''; };

// Lê uma pasta de Recursos (com ou sem manifesto). O tipo vem do manifesto; sem ele, da extensão.
function lerPasta(pasta, nomes) {
  if (!fs.existsSync(pasta) || !fs.statSync(pasta).isDirectory()) throw new Error(`${pasta} não é uma pasta`);
  const arqMan = path.join(pasta, MANIFESTO);
  const manifesto = fs.existsSync(arqMan) ? JSON.parse(fs.readFileSync(arqMan, 'utf8').replace(/^﻿/, '')) : null;
  const tipos = new Map(((manifesto && manifesto.recursos) || []).map((r) => [r.arquivo, r.tipo]));
  const locais = [];
  const vistos = new Map();
  for (const arquivo of fs.readdirSync(pasta).sort()) {
    const m = /^(.+)\.(txt|json)$/.exec(arquivo);
    if (!m || arquivo === MANIFESTO) continue;
    const nome = m[1];
    if (vistos.has(nome)) throw new Error(`${nome} aparece duas vezes na pasta (${vistos.get(nome)} e ${arquivo}); deixe um só`);
    vistos.set(nome, arquivo);
    const inseguro = motivoNomeInseguro(nome);
    if (inseguro) throw new Error(`${arquivo}: ${inseguro}`);
    const bruto = fs.readFileSync(path.join(pasta, arquivo), 'utf8').replace(/^﻿/, '');
    let valor;
    if (m[2] === 'json') {
      try { valor = JSON.parse(bruto); } catch (e) { throw new Error(`${arquivo} não é um JSON válido${semTrecho(e.message)}`); }
    } else valor = textoDoArquivo(bruto);
    locais.push({ nome, arquivo, valor, tipo: tipos.get(arquivo) || (m[2] === 'json' ? JSON_TIPO : TEXTO) });
  }
  if (nomes && nomes.length) {
    const faltam = nomes.filter((n) => !vistos.has(n));
    if (faltam.length) throw new Error(`Recurso(s) que não estão em ${pasta}: ${faltam.join(', ')}`);
    return { manifesto, locais: locais.filter((l) => nomes.includes(l.nome)) };
  }
  return { manifesto, locais };
}

const bytes = (v) => (v === undefined ? 0 : Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v), 'utf8'));

// Compara a pasta com o bot. Só lê. Cada item: igual, novo ou alterado; os que gravariam por cima
// de um valor que não foi conferido contra a base (sem manifesto do mesmo bot, ou o Recurso mudou
// no bot depois do pull) ficam marcados "semConferencia", com o motivo.
async function planejarEnvio({ client, bot, locais, manifesto, leitura }) {
  const base = manifesto && manifesto.id === bot.id ? new Map((manifesto.recursos || []).map((r) => [r.nome, r])) : null;
  const noBot = new Set(await listarNomes(client, leitura));
  const itens = [];
  for (const l of locais) {
    const item = { nome: l.nome, arquivo: l.arquivo, tipo: l.tipo, valor: l.valor, bytesDepois: bytes(l.valor) };
    const b = base && base.get(l.nome);
    if (!noBot.has(l.nome)) {
      item.acao = 'novo';
      if (b) item.semConferencia = 'estava no bot no pull e foi apagado depois';
    } else {
      const atual = await lerUm(client, l.nome, leitura);
      Object.assign(item, { atual, tipoAtual: atual.tipo, bytesAntes: bytes(atual.valor) });
      item.acao = igualValor(atual.valor, l.valor) && atual.tipo === l.tipo ? 'igual' : 'alterado';
      if (item.acao === 'alterado') {
        if (!base) item.semConferencia = 'sem manifesto de pull deste bot para conferir';
        else if (!b) item.semConferencia = 'não estava no pull';
        else if (hashValor(atual.valor) !== b.valorSha256) item.semConferencia = 'mudou no bot depois do pull';
        if (typeof atual.valor === 'string' && typeof l.valor === 'string') {
          if (semCR(atual.valor) === l.valor) item.soFimDeLinha = true;
          else if (atual.valor.trimEnd() === l.valor.trimEnd()) item.soEspacoFinal = true;
        }
      }
    }
    itens.push(item);
  }
  return {
    itens,
    baseUsada: !!base,
    baseDeOutroBot: !!(manifesto && manifesto.id && manifesto.id !== bot.id) ? manifesto.id : null,
    aGravar: itens.filter((i) => i.acao !== 'igual'),
    semConferencia: itens.filter((i) => i.semConferencia),
  };
}

// A pasta é do preparar-conversa? Os valores dela têm senha e token trocados por "(oculto)": mandá-los a um bot
// apagaria os verdadeiros. Vale também para uma cópia sem o manifesto. Devolve o motivo da recusa, ou null.
function motivoPreparada(pasta, { manifesto, locais }) {
  const p = path.resolve(pasta);
  if ((manifesto && manifesto.preparada) || fs.existsSync(path.join(p, '..', 'preparo.json')) || fs.existsSync(path.join(p, 'preparo.json'))) return `${pasta} é de uma conversa preparada: serve só para a conversa simulada, com senhas e tokens ocultos`;
  const ocultos = locais.filter((l) => JSON.stringify(l.valor === undefined ? null : l.valor).includes(OCULTO)).map((l) => l.nome);
  return ocultos.length ? `${ocultos.join(', ')} em ${pasta} tem "${OCULTO}" no lugar do valor verdadeiro` : null;
}

// Envia Recursos de uma pasta. Sem confirmar é simulação. Nunca apaga Recursos do bot.
// Com confirmar: guarda os valores que serão substituídos numa pasta de backup, grava um a um e relê.
async function enviarRecursos({ client, bot, nome, pasta, nomes, confirmar = false, sobrescrever = false, backupDir = 'backups', agora = new Date(), leitura }) {
  if (bot.ambiente === 'prd') throw new Error('PRD é somente leitura: envio recusado');
  const { manifesto, locais } = lerPasta(pasta, nomes);
  if (!locais.length) throw new Error(`nenhum Recurso (.txt ou .json) em ${pasta}`);
  const preparada = motivoPreparada(pasta, { manifesto, locais });
  if (preparada) throw new Error(`${preparada}. Nada foi gravado; use a pasta de um "recursos pull"`);
  const plano = await planejarEnvio({ client, bot, locais, manifesto, leitura });
  if (!confirmar || !plano.aGravar.length) return { gravado: false, plano };
  if (plano.semConferencia.length && !sobrescrever) {
    throw new Error(`${plano.semConferencia.length} Recurso(s) seriam gravados por cima de um valor não conferido (${plano.semConferencia.map((i) => `${i.nome}: ${i.semConferencia}`).join('; ')}). Baixe de novo com "recursos pull" e refaça, ou use --sobrescrever se for intencional. Nada foi gravado.`);
  }

  let backup = null;
  const substituidos = plano.aGravar.filter((i) => i.atual);
  if (substituidos.length) {
    backup = path.join(backupDir, `${bot.id}_recursos_${carimbo(agora)}`);
    gravarPasta(backup, substituidos.map((i) => i.atual), { bot: nome || null, id: bot.id, ambiente: bot.ambiente, data: agora.toISOString(), motivo: 'valores antes do "recursos push"' });
  }
  const gravados = [];
  for (const i of plano.aGravar) {
    try { await client.gravarRecurso(i.nome, i.valor, i.tipo); } catch (e) {
      throw new Error(`falha ao gravar ${i.nome}: ${e.message}. Gravados antes da falha: ${gravados.join(', ') || 'nenhum'}.${backup ? ` Valores anteriores em ${backup}.` : ''}`);
    }
    gravados.push(i.nome);
  }
  const naoConferem = [];
  for (const i of plano.aGravar) {
    const depois = await lerUm(client, i.nome, leitura);
    if (!igualValor(depois.valor, i.valor)) naoConferem.push(i.nome);
  }
  if (naoConferem.length) throw new Error(`relidos, estes Recursos não conferem com o enviado: ${naoConferem.join(', ')}${backup ? ` (valores anteriores em ${backup})` : ''}`);
  if (plano.baseUsada) atualizarBase(pasta, manifesto, plano.aGravar, agora);
  return { gravado: true, plano, backup };
}

// Depois de um push conferido, o manifesto da pasta passa a ter os valores enviados como base;
// senão o próximo push da mesma pasta acusaria o próprio envio como "mudou no bot depois do pull".
function atualizarBase(pasta, manifesto, gravados, agora) {
  const porNome = new Map((manifesto.recursos || []).map((r) => [r.nome, r]));
  for (const i of gravados) {
    const buf = fs.readFileSync(path.join(pasta, i.arquivo));
    porNome.set(i.nome, { nome: i.nome, tipo: i.tipo, arquivo: i.arquivo, bytes: buf.length, sha256: sha256(buf), valorSha256: hashValor(i.valor) });
  }
  const novo = { ...manifesto, enviadoEm: agora.toISOString(), recursos: [...porNome.values()].sort((a, b) => a.nome.localeCompare(b.nome)) };
  fs.writeFileSync(path.join(pasta, MANIFESTO), JSON.stringify(novo, null, 2) + '\n', 'utf8');
}

// Mostra o antes e o depois quando cabem numa linha.
function curto(v) { const t = typeof v === 'string' ? JSON.stringify(v) : estavel(v); return t.length <= 100 ? t : null; }

function relatorioEnvio(plano) {
  const sim = { novo: '+', alterado: '~', igual: '=' };
  const linhas = [];
  if (plano.baseDeOutroBot) linhas.push(`! o manifesto da pasta é do bot "${plano.baseDeOutroBot}": nada é conferido contra ele.`);
  else if (!plano.baseUsada) linhas.push('! a pasta não tem manifesto de pull deste bot: Recursos alterados não são conferidos contra uma base.');
  for (const i of plano.itens) {
    let t = `  ${sim[i.acao]} ${i.nome} (${i.arquivo})`;
    if (i.acao === 'novo') t += `: novo, ${i.bytesDepois} bytes, ${i.tipo}`;
    if (i.acao === 'alterado') t += `: ${i.bytesAntes} → ${i.bytesDepois} bytes${i.tipoAtual !== i.tipo ? `, tipo ${i.tipoAtual} → ${i.tipo}` : ''}${i.soEspacoFinal ? ' (só muda espaço ou quebra de linha no fim)' : ''}${i.soFimDeLinha ? ' (só muda o fim de linha: CRLF do bot vira LF)' : ''}`;
    if (i.acao === 'igual') t += ': igual ao bot';
    if (i.acao === 'alterado' && curto(i.atual.valor) && curto(i.valor)) t += `\n      antes:  ${curto(i.atual.valor)}\n      depois: ${curto(i.valor)}`;
    if (i.semConferencia) t += `\n      ! ${i.semConferencia}`;
    linhas.push(t);
  }
  const n = (a) => plano.itens.filter((i) => i.acao === a).length;
  linhas.push('', `${n('novo')} novo(s) · ${n('alterado')} alterado(s) · ${n('igual')} igual(is). Recursos do bot que não estão na pasta não são tocados.`);
  return linhas.join('\n');
}

module.exports = { semTrecho,
  PAGINA, MANIFESTO, uriRecurso, estavel, hashValor, igualValor, textoDoArquivo, motivoNomeInseguro,
  listarNomes, lerUm, lerRecursos, arquivoDoRecurso, gravarPasta, motivoPreparada, baixarRecursos, lerPasta,
  planejarEnvio, enviarRecursos, relatorioEnvio, bytes,
};
