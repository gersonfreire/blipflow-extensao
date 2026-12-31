'use strict';
// backup: baixa todas as partes do Builder de um bot (fluxo, ações globais e configuração, no
// rascunho e no publicado) e os Recursos para uma pasta, com a data e o SHA-256 de cada arquivo. Só lê.
// Os Recursos ficam em recursos/, no mesmo formato do "recursos pull" (serve de volta ao "recursos push").
// Tudo é lido antes de gravar: se uma leitura falha por rede ou HTTP, nada é gravado.
// Uma parte que o Blip diz não ter (ex.: bot nunca publicado) fica registrada como ausente.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { nomeBucket, PARTES } = require('./client');
const F = require('./flow');
const { lerRecursos, gravarPasta } = require('./recursos');

const TIPOS = { rascunho: 'working', publicado: 'published' };
const MANIFESTO = 'manifesto.json';
const SOMAS = 'SHA256SUMS';
const VERSAO = require('../package.json').version;

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const carimbo = (d) => d.toISOString().replace(/[:.]/g, '-');
const pastaPadrao = (bot, data) => path.join('backups', `${bot.id}_completo_${carimbo(data)}`);

function contar(parte, dados) {
  if (!dados || typeof dados !== 'object') return {};
  if (parte === 'fluxo') return { blocos: F.blocos(F.abrir(dados).fluxo).length };
  return { itens: Object.keys(dados).length };
}

// leitura: opções do client.comando (tentativas, espera); o padrão é o mesmo do pull.
// semRecursos: não lê os Recursos (um roteador pode ter muitos).
async function fazerBackup({ client, bot, nome, pasta, agora = new Date(), leitura, semRecursos = false } = {}) {
  const destino = pasta || pastaPadrao(bot, agora);
  if (fs.existsSync(destino)) throw new Error(`${destino} já existe; escolha outra pasta com --out`);

  const lidos = [];
  for (const parte of Object.keys(PARTES)) {
    for (const [tipo, estado] of Object.entries(TIPOS)) {
      const bucket = nomeBucket(estado, parte);
      try {
        const r = await client.comando({ method: 'get', uri: `/buckets/${bucket}` }, leitura);
        lidos.push({ parte, tipo, bucket, dados: r.resource });
      } catch (e) {
        if (!e.recusado || e.transitorio) throw new Error(`backup interrompido ao ler ${bucket}, nada foi gravado: ${e.message}`);
        lidos.push({ parte, tipo, bucket, ausente: e.message });
      }
    }
  }
  const rascunho = lidos.find((l) => l.parte === 'fluxo' && l.tipo === 'rascunho');
  if (rascunho.ausente) throw new Error(`o rascunho do fluxo não foi lido, nada foi gravado (confira o bot e a chave com "doctor"): ${rascunho.ausente}`);

  let recursos = null;
  if (!semRecursos) {
    try { recursos = await lerRecursos(client, { leitura }); } catch (e) {
      if (!e.recusado || e.transitorio) throw new Error(`backup interrompido ao ler os Recursos, nada foi gravado: ${e.message}`);
      recursos = { ausente: e.message };
    }
  }

  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.mkdirSync(destino); // sem recursive: falha se outra execução criou a mesma pasta
  const partes = [];
  for (const l of lidos) {
    const item = { parte: l.parte, tipo: l.tipo, bucket: l.bucket };
    if (l.ausente) { partes.push({ ...item, ausente: l.ausente }); continue; }
    const arquivo = `${l.parte}_${l.tipo}.json`;
    const buf = Buffer.from(JSON.stringify(l.dados, null, 2), 'utf8');
    fs.writeFileSync(path.join(destino, arquivo), buf);
    partes.push({ ...item, arquivo, bytes: buf.length, sha256: sha256(buf), ...contar(l.parte, l.dados) });
  }

  let infoRecursos = { incluidos: false };
  if (recursos && recursos.ausente) infoRecursos = { ausente: recursos.ausente };
  else if (recursos) {
    const meta = { bot: nome || null, id: bot.id, ambiente: bot.ambiente, data: agora.toISOString(), totalNoBot: recursos.total, pulados: recursos.pulados };
    const salvos = recursos.recursos.length ? gravarPasta(path.join(destino, 'recursos'), recursos.recursos, meta).recursos : [];
    infoRecursos = { totalNoBot: recursos.total, salvos: salvos.map((r) => ({ ...r, arquivo: `recursos/${r.arquivo}` })), pulados: recursos.pulados };
  }

  // Rascunho igual ao publicado? Ignora as marcas do editor ($$hashKey, $connId), como o diff.
  const iguais = {};
  for (const parte of Object.keys(PARTES)) {
    const [r, p] = ['rascunho', 'publicado'].map((t) => lidos.find((l) => l.parte === parte && l.tipo === t));
    if (!r.ausente && !p.ausente) iguais[parte] = F.igual(r.dados, p.dados);
  }

  const manifesto = {
    ferramenta: `blipflow ${VERSAO}`,
    bot: nome || null, id: bot.id, ambiente: bot.ambiente,
    data: agora.toISOString(),
    rascunhoIgualAoPublicado: iguais,
    partes,
    recursos: infoRecursos,
  };
  fs.writeFileSync(path.join(destino, MANIFESTO), JSON.stringify(manifesto, null, 2) + '\n', 'utf8');
  // Mesmo formato do sha256sum: "sha256sum -c SHA256SUMS" confere a pasta sem o blipflow.
  const comArquivo = [...partes.filter((p) => p.arquivo), ...(infoRecursos.salvos || [])];
  const somas = comArquivo.map((p) => `${p.sha256}  ${p.arquivo}`).join('\n') + '\n';
  fs.writeFileSync(path.join(destino, SOMAS), somas, 'utf8');
  return { pasta: destino, manifesto };
}

function relatorioBackup({ pasta, manifesto }) {
  const linhas = [`Backup de ${manifesto.bot || manifesto.id} (${manifesto.id}, ${manifesto.ambiente}) em ${pasta}`, `Data: ${manifesto.data}`, ''];
  for (const p of manifesto.partes) {
    if (p.ausente) { linhas.push(`  ! ${p.parte} (${p.tipo}): ausente (${p.ausente})`); continue; }
    const conteudo = p.blocos !== undefined ? `${p.blocos} blocos` : `${p.itens} itens`;
    linhas.push(`  ✓ ${p.arquivo}  ${conteudo}, ${p.bytes} bytes, sha256 ${p.sha256.slice(0, 12)}…`);
  }
  const iguais = Object.entries(manifesto.rascunhoIgualAoPublicado);
  if (iguais.length) {
    linhas.push('');
    for (const [parte, igual] of iguais) linhas.push(`  ${igual ? '=' : '≠'} ${parte}: rascunho ${igual ? 'igual ao' : 'diferente do'} publicado`);
  }
  const rec = manifesto.recursos || { incluidos: false };
  linhas.push('');
  if (rec.ausente) linhas.push(`  ! recursos: ausentes (${rec.ausente})`);
  else if (!rec.salvos) linhas.push('  · recursos: não incluídos (--sem-recursos)');
  else if (!rec.salvos.length && !rec.pulados.length) linhas.push('  · recursos: o bot não tem Recursos');
  else if (rec.salvos.length) linhas.push(`  ✓ recursos/  ${rec.salvos.length} Recurso(s), ${rec.salvos.reduce((s, r) => s + r.bytes, 0)} bytes`);
  for (const p of rec.pulados || []) linhas.push(`  ! recurso ${p.nome} não salvo: ${p.motivo}`);
  const salvos = manifesto.partes.filter((p) => p.arquivo).length;
  const totRec = rec.salvos ? `, ${rec.salvos.length} Recurso(s)` : '';
  linhas.push('', `${salvos} de ${manifesto.partes.length} partes salvas${totRec}, com ${MANIFESTO} e ${SOMAS}. Confira depois com: blipflow backup --verificar ${pasta}`);
  return linhas.join('\n');
}

// Confere os arquivos de uma pasta de backup contra o manifesto (tamanho e SHA-256). Não fala com o Blip.
function verificarBackup(pasta) {
  const arq = path.join(pasta, MANIFESTO);
  if (!fs.existsSync(arq)) throw new Error(`${arq} não existe: a pasta não é de um "backup"`);
  const manifesto = JSON.parse(fs.readFileSync(arq, 'utf8'));
  const itens = [];
  const rec = manifesto.recursos;
  if (!rec) itens.push({ nivel: 'info', texto: 'Recursos: este backup é de antes do comando recursos e não os tem' });
  else if (rec.ausente) itens.push({ nivel: 'info', texto: `Recursos: ausentes no backup (${rec.ausente})` });
  else if (!rec.salvos) itens.push({ nivel: 'info', texto: 'Recursos: não incluídos (--sem-recursos)' });
  for (const p of (rec && rec.pulados) || []) itens.push({ nivel: 'info', texto: `recurso ${p.nome}: não salvo no backup (${p.motivo})` });
  for (const p of [...(manifesto.partes || []), ...((rec && rec.salvos) || [])]) {
    if (!p.arquivo) { itens.push({ nivel: 'info', texto: `${p.parte} (${p.tipo}): ausente no backup` }); continue; }
    const caminho = path.join(pasta, p.arquivo);
    if (!fs.existsSync(caminho)) { itens.push({ nivel: 'erro', texto: `${p.arquivo}: não existe` }); continue; }
    const buf = fs.readFileSync(caminho);
    if (sha256(buf) !== p.sha256) itens.push({ nivel: 'erro', texto: `${p.arquivo}: o SHA-256 não confere (o arquivo mudou depois do backup)` });
    else itens.push({ nivel: 'ok', texto: `${p.arquivo}: confere` });
  }
  return { manifesto, itens, erros: itens.filter((i) => i.nivel === 'erro').length };
}

module.exports = { fazerBackup, relatorioBackup, verificarBackup, pastaPadrao, MANIFESTO, SOMAS };
