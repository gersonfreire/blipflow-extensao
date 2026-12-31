'use strict';
// O último push gravado de cada bot e a conferência depois dele.
// Uma aba do Builder aberta antes do push não sabe do envio: ao salvar (basta arrastar um bloco), grava por
// cima o estado antigo, sem aviso. A releitura logo depois do push não pega isso, porque a aba salva minutos
// depois. Por isso cada push gravado deixa em backups/ uma cópia do que foi enviado e um registro que aponta
// para ela e para o backup do rascunho de antes; conferirUltimoPush relê o rascunho e diz se ele ainda é o
// enviado, se mudanças do push voltaram ao que eram antes (o sinal da aba antiga) ou se mudou de outro jeito.
// Só lê o bot. Vale para o fluxo e para as ações globais.
// O pull do rascunho também deixa um registro (registrarPull). A referência de um bot é o mais novo dos
// dois: o último estado do rascunho que esta pasta conhece. conferirReferencia diz se ele ainda é esse.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const F = require('./flow');
const { mudancas } = require('./diff');
const { nomeBucket, PARTES } = require('./client');

const PARTES_DO_PUSH = ['fluxo', 'acoes-globais'];
const LIMITE = 5000; // mudanças comparadas, por lado
const carimbo = (d) => d.toISOString().replace(/[:.]/g, '-');

// JSON com as chaves em ordem e sem as marcas do editor, para o hash não depender da ordem nem do $$hashKey.
function canonico(v) {
  if (Array.isArray(v)) return v.map(canonico);
  if (!v || typeof v !== 'object') return v;
  const o = {};
  Object.keys(v).filter((k) => !F.semSentido(v, k)).sort().forEach((k) => { o[k] = canonico(v[k]); });
  return o;
}
const hashDe = (v) => crypto.createHash('sha256').update(JSON.stringify(canonico(v)) ?? 'undefined').digest('hex');

const conferirParte = (parte) => {
  if (!PARTES_DO_PUSH.includes(parte)) throw new Error(`a parte deve ser ${PARTES_DO_PUSH.join(' ou ')} (veio ${JSON.stringify(parte)})`);
};
const arquivoDoRegistro = (pasta, botId, parte) => path.join(pasta, `${botId}_${parte}_ultimo-push.json`);

// Chamado pelo push depois de gravar e conferir. backup: o arquivo com o rascunho de antes (null se não havia).
// desfaz: a data do push que este desfez, quando o envio veio do desfazer-push.
function registrarPush({ pasta = 'backups', bot, parte, enviado, backup = null, desfaz = null, agora = new Date() }) {
  conferirParte(parte);
  fs.mkdirSync(pasta, { recursive: true });
  const copia = `${bot.id}_${parte}_enviado_${carimbo(agora)}.json`;
  fs.writeFileSync(path.join(pasta, copia), JSON.stringify(enviado, null, 2), 'utf8');
  const registro = { bot: bot.id, parte, data: agora.toISOString(), hash: hashDe(enviado), enviado: copia, backup: backup ? path.basename(backup) : null, ...(desfaz ? { desfaz } : {}) };
  const arquivo = arquivoDoRegistro(pasta, bot.id, parte);
  fs.writeFileSync(arquivo, JSON.stringify(registro, null, 2), 'utf8');
  return { arquivo, registro };
}

// Chamado pelo pull do rascunho. Uma cópia só por bot e parte, trocada a cada pull: o arquivo que o pull
// entrega é editado depois, então não serve de referência.
const arquivoDoPull = (pasta, botId, parte) => path.join(pasta, `${botId}_${parte}_ultimo-pull.json`);
function registrarPull({ pasta = 'backups', bot, parte = 'fluxo', dados, agora = new Date() }) {
  conferirParte(parte);
  fs.mkdirSync(pasta, { recursive: true });
  const copia = `${bot.id}_${parte}_baixado.json`;
  fs.writeFileSync(path.join(pasta, copia), JSON.stringify(dados, null, 2), 'utf8');
  const registro = { bot: bot.id, parte, data: agora.toISOString(), hash: hashDe(dados), baixado: copia };
  const arquivo = arquivoDoPull(pasta, bot.id, parte);
  fs.writeFileSync(arquivo, JSON.stringify(registro, null, 2), 'utf8');
  return { arquivo, registro };
}

// Qual é a referência do bot nesta pasta, só pelos registros (sem ler as cópias): { referencia: 'push' ou
// 'pull', registro, arquivo }, ou null se não houve push nem pull registrado.
function registroDaReferencia({ pasta = 'backups', bot, parte = 'fluxo' }) {
  conferirParte(parte);
  const achados = [['push', arquivoDoRegistro], ['pull', arquivoDoPull]]
    .map(([referencia, nome]) => ({ referencia, arquivo: nome(pasta, bot.id, parte) }))
    .filter((x) => fs.existsSync(x.arquivo))
    .map((x) => {
      let registro;
      try { registro = lerJson(x.arquivo); } catch (e) { throw new Error(`o registro ${x.arquivo} não pôde ser lido: ${e.message}`); }
      if (!registro || Number.isNaN(Date.parse(registro.data))) throw new Error(`o registro ${x.arquivo} está sem a data`);
      return { ...x, registro };
    });
  return achados.sort((a, b) => Date.parse(b.registro.data) - Date.parse(a.registro.data))[0] || null;
}

// A referência com o conteúdo já lido, no formato do lerUltimoPush ("enviado" é o rascunho de referência).
function lerReferencia({ pasta = 'backups', bot, parte = 'fluxo' }) {
  const r = registroDaReferencia({ pasta, bot, parte });
  if (!r) return null;
  if (r.referencia === 'push') return { ...lerUltimoPush({ pasta, bot, parte }), referencia: 'push' };
  const caminhoEnviado = path.join(pasta, r.registro.baixado);
  if (!fs.existsSync(caminhoEnviado)) throw new Error(`o registro ${r.arquivo} aponta para ${caminhoEnviado}, que não existe mais`);
  return { arquivo: r.arquivo, registro: r.registro, enviado: lerJson(caminhoEnviado), antes: null, caminhoEnviado, caminhoBackup: null, referencia: 'pull' };
}

function lerJson(arq) { return JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, '')); }

// O registro do último push do bot nesta pasta, com o enviado e o "antes" já lidos; null se não há.
function lerUltimoPush({ pasta = 'backups', bot, parte = 'fluxo' }) {
  conferirParte(parte);
  const arquivo = arquivoDoRegistro(pasta, bot.id, parte);
  if (!fs.existsSync(arquivo)) return null;
  const registro = lerJson(arquivo);
  const caminhoEnviado = path.join(pasta, registro.enviado);
  if (!fs.existsSync(caminhoEnviado)) throw new Error(`o registro ${arquivo} aponta para ${caminhoEnviado}, que não existe mais`);
  const enviado = lerJson(caminhoEnviado);
  const caminhoBackup = registro.backup ? path.join(pasta, registro.backup) : null;
  const antes = caminhoBackup && fs.existsSync(caminhoBackup) ? lerJson(caminhoBackup) : null;
  return { arquivo, registro, enviado, antes, caminhoEnviado, caminhoBackup: antes === null ? null : caminhoBackup };
}

function valorEm(v, partes) {
  let x = v;
  for (const k of partes) {
    if (!x || typeof x !== 'object' || !Object.prototype.hasOwnProperty.call(x, k)) return undefined;
    x = x[k];
  }
  return x;
}
const comeca = (p, prefixo) => prefixo.length <= p.length && prefixo.every((k, i) => String(k) === String(p[i]));

// Onde fica a mudança, para o relatório: no fluxo, o primeiro nível é o id do bloco, mostrado pelo título.
function lugar(partes, parte, ...versoes) {
  if (parte !== 'fluxo' || !partes.length) return { bloco: null, campo: partes.join('.') || '(tudo)' };
  const b = versoes.map((v) => v && v[partes[0]]).find((x) => x && x.$title);
  return { bloco: b ? b.$title : String(partes[0]), campo: partes.slice(1).join('.') || '(o bloco inteiro)' };
}

// antes: o rascunho antes do push (null: não havia ou o backup sumiu); enviado: o que o push gravou;
// atual: o rascunho agora. Cada mudança que o push fez fica:
//   mantida   (o rascunho ainda tem o valor enviado),
//   desfeita  (o rascunho voltou ao valor de antes do push: o sinal de uma aba antiga do Builder),
//   alterada  (o rascunho tem um terceiro valor).
// "outras" são mudanças em lugares que o push não tocou.
function classificar({ antes, enviado, atual, parte = 'fluxo' }) {
  if (F.igual(enviado, atual)) return { estado: 'confere', desfeitas: [], alteradas: [], mantidas: 0, outras: [] };
  const doPush = mudancas(antes === null ? undefined : antes, enviado, [], [], LIMITE);
  const desfeitas = []; const alteradas = []; let mantidas = 0;
  if (antes !== null) {
    for (const m of doPush) {
      const agora = valorEm(atual, m.partes);
      const item = { partes: m.partes, ...lugar(m.partes, parte, enviado, antes, atual) };
      if (F.igual(agora, m.depois)) mantidas++;
      else if (F.igual(agora, m.antes)) desfeitas.push(item);
      else alteradas.push(item);
    }
  }
  const prefixos = antes === null ? [] : doPush.map((m) => m.partes);
  const outras = mudancas(enviado, atual, [], [], LIMITE)
    .filter((m) => !prefixos.some((p) => comeca(m.partes, p) || comeca(p, m.partes)))
    .map((m) => ({ partes: m.partes, ...lugar(m.partes, parte, atual, enviado) }));
  return { estado: desfeitas.length ? 'desfeito' : 'mudou', desfeitas, alteradas, mantidas, outras, semAntes: antes === null };
}

// Relê o rascunho do bot e compara com o último push registrado na pasta. Só lê.
async function conferirUltimoPush({ client, bot, parte = 'fluxo', pasta = 'backups', leitura }) {
  return conferirContra(lerUltimoPush({ pasta, bot, parte }), { client, bot, parte, pasta, leitura });
}

// O mesmo contra a referência (o último push ou pull, o mais novo). "referencia" diz qual foi.
async function conferirReferencia({ client, bot, parte = 'fluxo', pasta = 'backups', leitura }) {
  return conferirContra(lerReferencia({ pasta, bot, parte }), { client, bot, parte, pasta, leitura });
}

async function conferirContra(u, { client, bot, parte, pasta, leitura }) {
  if (!u) return { estado: 'sem-registro', bot: bot.id, parte, pasta };
  const atual = (await client.comando({ method: 'get', uri: `/buckets/${nomeBucket('working', parte)}` }, leitura)).resource;
  return { ...comparar(u, atual, parte), bot: bot.id, parte, pasta, atual };
}

// A mesma comparação com um rascunho já lido (o pull usa esta, para não ler o bot duas vezes).
function comparar(u, atual, parte) {
  const c = classificar({ antes: u.antes, enviado: u.enviado, atual, parte });
  return { ...c, referencia: u.referencia || 'push', registro: u.registro, arquivo: u.arquivo, caminhoEnviado: u.caminhoEnviado, caminhoBackup: u.caminhoBackup };
}

// Relê a cada intervaloMs até o rascunho deixar de conferir ou o prazo acabar. Devolve a última conferência,
// com "vezes" (quantas leituras) e "prazoEsgotado". aoConferir(c) é chamado a cada leitura.
async function vigiarUltimoPush({ client, bot, parte = 'fluxo', pasta = 'backups', minutos = 10, intervaloMs = 30000, leitura, esperar, aoConferir, deveParar }) {
  const dormir = esperar || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const fim = Date.now() + minutos * 60000;
  let vezes = 0;
  for (;;) {
    const c = await conferirUltimoPush({ client, bot, parte, pasta, leitura });
    vezes++;
    if (aoConferir) aoConferir(c);
    if (c.estado !== 'confere') return { ...c, vezes, prazoEsgotado: false };
    if (Date.now() + intervaloMs > fim || (deveParar && deveParar())) return { ...c, vezes, prazoEsgotado: true };
    await dormir(intervaloMs);
  }
}

const NOME_PARTE = { fluxo: 'fluxo', 'acoes-globais': 'ações globais' };
function listar(l, itens, sim, max, recuo = '  ') {
  itens.slice(0, max).forEach((x) => l.push(`${recuo}${sim} ${x.bloco ? `${x.bloco}: ` : ''}${x.campo}`));
  if (itens.length > max) l.push(`${recuo}  … e mais ${itens.length - max}`);
}

// nome: como o bot é chamado no bots.json, para os comandos sugeridos.
function relatorioUltimoPush(c, { nome, max = 12 } = {}) {
  const parte = NOME_PARTE[c.parte] || c.parte;
  if (c.estado === 'sem-registro') return `Nenhum push de ${parte} registrado para ${c.bot} em ${c.pasta}.`;
  if (c.referencia === 'pull') {
    const p = [`Último pull de ${parte} de ${c.bot}: ${c.registro.data} (cópia em ${c.caminhoEnviado})`];
    if (c.estado === 'confere') p.push('✓ O rascunho continua igual ao que foi baixado.');
    else { p.push(`! O rascunho mudou no Builder depois do pull: ${c.outras.length} mudança(s).`); listar(p, c.outras, '·', max); }
    return p.join('\n');
  }
  const l = [`Último push de ${parte} em ${c.bot}: ${c.registro.data} (enviado em ${c.caminhoEnviado})`];
  if (c.estado === 'confere') { l.push('✓ O rascunho continua igual ao que foi enviado.'); return l.join('\n'); }
  if (c.estado === 'desfeito') {
    l.push(`✗ ${c.desfeitas.length} mudança(s) do push voltaram ao que eram antes dele. Uma aba do Builder aberta antes do push provavelmente salvou por cima.`);
    listar(l, c.desfeitas, '↺', max);
  } else {
    l.push('! O rascunho mudou depois do push, mas nenhuma mudança do push voltou ao que era antes (alguém editou depois?).');
    if (c.semAntes) l.push('  (sem o backup do rascunho de antes do push, não dá para saber se algo foi desfeito)');
  }
  if (c.alteradas.length) { l.push(`  ${c.alteradas.length} mudança(s) do push têm agora um terceiro valor:`); listar(l, c.alteradas, '~', max, '    '); }
  if (c.outras.length) { l.push(`  ${c.outras.length} mudança(s) em lugares que o push não tocou:`); listar(l, c.outras, '·', Math.min(max, 6), '    '); }
  if (c.estado === 'desfeito') {
    const q = (t) => (/[\s"]/.test(t) ? `"${t}"` : t);
    const n = q(nome || c.bot);
    const flag = c.parte === 'acoes-globais' ? ' --parte acoes-globais' : '';
    l.push('', 'Recarregue (F5) ou feche as abas do Builder deste bot. Para reenviar o mesmo conteúdo:',
      `  blipflow pull ${n}${flag} --out novo-pull.json`,
      `  blipflow push ${n} ${q(c.caminhoEnviado)}${flag} --base novo-pull.json --confirmar`);
  }
  return l.join('\n');
}

module.exports = {
  PARTES_DO_PUSH, hashDe, registrarPush, lerUltimoPush, classificar, comparar, conferirUltimoPush, vigiarUltimoPush, relatorioUltimoPush,
  arquivoDoRegistro, registrarPull, registroDaReferencia, lerReferencia, conferirReferencia, listar, PARTES,
};
