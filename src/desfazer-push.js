'use strict';
// desfazer-push: põe o rascunho de volta ao que era antes do último push gravado por este computador.
// Usa o registro que o push deixa em backups/ (ultimo-push.js): a cópia do enviado e a de antes dele.
// A volta é um push comum, com o enviado como base e a cópia de antes como conteúdo: sem confirmar é
// simulação, PRD é recusado, o rascunho de agora vai para backups/, a gravação é relida e fica registrada.
// Se o rascunho não é mais o que foi enviado, alguém mexeu depois: recusa, para não apagar esse trabalho.
// Vale para o fluxo e para as ações globais; os Recursos não têm registro do último envio.
const F = require('./flow');
const { nomeBucket } = require('./client');
const { relatorioDiff } = require('./diff');
const { enviarRascunho } = require('./push');
const AG = require('./acoes-globais');
const UP = require('./ultimo-push');

// O publicado já é o que o push enviou? null: o bot nunca foi publicado ou não deu para ler.
async function jaPublicado({ client, parte, enviado, leitura }) {
  try {
    const p = (await client.comando({ method: 'get', uri: `/buckets/${nomeBucket('published', parte)}` }, leitura)).resource;
    return F.igual(p, enviado);
  } catch { return null; }
}

// Devolve { estado, gravado, bot, parte, pasta, ... }. Só "pronto" grava, e só com confirmar:
//   sem-registro  nenhum push registrado na pasta;
//   ja-e-volta    o último push registrado já foi um desfazer (repetir refaria o push desfeito);
//   sem-antes     falta a cópia de antes do push: motivo 'sumiu' (o arquivo) ou 'nao-havia' (o rascunho
//                 não tinha essa parte antes do envio);
//   ja-desfeito   o rascunho já é o de antes do push;
//   mudou-depois  o rascunho não é mais o enviado (traz desfeitas, alteradas e outras, como o conferir-push);
//   pronto        traz plano (o que volta), conferencia (só no fluxo), publicado e, se gravou, backup e registroDaVolta.
// registro é sempre o do push que se quer desfazer.
async function desfazerPush({ client, bot, parte = 'fluxo', pasta = 'backups', confirmar = false, leitura }) {
  if (bot.ambiente === 'prd') throw new Error('PRD é somente leitura: envio recusado');
  const r = { gravado: false, bot: bot.id, parte, pasta };
  let u;
  try { u = UP.lerUltimoPush({ pasta, bot, parte }); } catch (e) { throw new Error(`não dá para desfazer: ${e.message}. Nada foi gravado.`); }
  if (!u) return { estado: 'sem-registro', ...r };
  Object.assign(r, { registro: u.registro, caminhoEnviado: u.caminhoEnviado, caminhoBackup: u.caminhoBackup });
  if (u.registro.desfaz) return { estado: 'ja-e-volta', ...r };
  if (u.antes === null) return { estado: 'sem-antes', motivo: u.registro.backup ? 'sumiu' : 'nao-havia', ...r };
  // A comparação toda depende desta cópia: se ela foi editada, o rascunho pareceria mudado por outra pessoa.
  if (UP.hashDe(u.enviado) !== u.registro.hash) throw new Error(`não dá para desfazer: ${u.caminhoEnviado} não é mais a cópia do que foi enviado (o conteúdo mudou depois do push). Nada foi gravado.`);

  const c = await UP.conferirUltimoPush({ client, bot, parte, pasta, leitura });
  if (F.igual(c.atual, u.antes)) return { estado: 'ja-desfeito', ...r };
  if (c.estado !== 'confere') return { estado: 'mudou-depois', ...r, desfeitas: c.desfeitas, alteradas: c.alteradas, outras: c.outras, mantidas: c.mantidas };

  const publicado = await jaPublicado({ client, parte, enviado: u.enviado, leitura });
  // aceitarRascunho: o que está por publicar é o próprio push que se quer desfazer (acabou de conferir).
  // aceitarErros: um erro que o push tinha corrigido volta junto com a cópia de antes; o relatório avisa.
  // O envio relê o rascunho e recusa se ele mudou entre a conferência acima e a gravação.
  const envio = { client, bot, novo: u.antes, base: u.enviado, confirmar, aceitarRascunho: true, backupDir: pasta, desfaz: u.registro.data };
  // registro, aqui, é o do push desfeito; o arquivo do registro da volta sai como registroDaVolta.
  const { registro: registroDaVolta, ...e } = parte === 'fluxo' ? await enviarRascunho({ ...envio, aceitarErros: true }) : await AG.enviarAcoesGlobais({ ...envio, aceitarErros: true, leitura });
  return { estado: 'pronto', ...r, publicado, ...e, ...(registroDaVolta ? { registroDaVolta } : {}) };
}

const DE = { fluxo: 'do fluxo', 'acoes-globais': 'das ações globais' };
const q = (t) => (/[\s"]/.test(t) ? `"${t}"` : t);

// nome: como o bot é chamado no bots.json, para os comandos sugeridos.
function relatorioDesfazer(r, { nome, max = 12 } = {}) {
  const flag = r.parte === 'fluxo' ? '' : ` --parte ${r.parte}`;
  if (r.estado === 'sem-registro') return `Nada a desfazer: nenhum push ${DE[r.parte]} de ${r.bot} está registrado em ${r.pasta}.`;
  const l = [`Último push ${DE[r.parte]} em ${r.bot}: ${r.registro.data}`];
  const manual = (arquivo, extra = '') => [`  blipflow pull ${q(nome || r.bot)}${flag} --out rascunho-agora.json`, `  blipflow push ${q(nome || r.bot)} ${q(arquivo)}${flag} --base rascunho-agora.json${extra}`];
  if (r.estado === 'ja-e-volta') {
    l.push(`Nada a desfazer: ele já foi a volta do push de ${r.registro.desfaz}. O registro guarda só o último envio, e repetir poria de volta o que você desfez.`);
    if (r.caminhoBackup) l.push('', 'Se é isso que você quer (a simulação mostra o que muda):', ...manual(r.caminhoBackup, ' --aceitar-rascunho'));
    return l.join('\n');
  }
  if (r.estado === 'sem-antes') {
    l.push(r.motivo === 'sumiu'
      ? `✗ Não dá para desfazer: a cópia do rascunho de antes dele, ${r.registro.backup}, não está mais em ${r.pasta}.`
      : `✗ Não dá para desfazer: antes dele o rascunho não tinha ${r.parte === 'fluxo' ? 'fluxo' : 'ações globais'}, e o blipflow não apaga.`, 'Nada foi gravado.');
    return l.join('\n');
  }
  if (r.estado === 'ja-desfeito') { l.push('✓ Nada a desfazer: o rascunho já é igual ao de antes dele.'); return l.join('\n'); }
  if (r.estado === 'mudou-depois') {
    const itens = [...r.desfeitas, ...r.alteradas, ...r.outras];
    l.push(`✗ Não desfeito: alguém mexeu no rascunho depois do push (${itens.length} mudança(s)), e a volta apagaria esse trabalho:`);
    UP.listar(l, itens, '·', max);
    l.push('Nada foi gravado.', '', 'Combine com quem mexeu. Para voltar assim mesmo, perdendo essas mudanças (a simulação mostra o que muda):', ...manual(r.caminhoBackup, ' --aceitar-rascunho'));
    return l.join('\n');
  }
  l.push(`Volta ao rascunho de antes dele: ${r.caminhoBackup}`, '', r.parte === 'fluxo' ? relatorioDiff(r.plano) : AG.relatorioAcoesGlobais({ ...r.plano, rascunhoNaoPublicado: false }));
  const erros = r.conferencia ? r.conferencia.novos : [];
  if (erros.length) {
    l.push('', `! Voltam também ${erros.length} erro(s) que o push tinha corrigido:`);
    erros.slice(0, max).forEach((e) => l.push(`  ${e.origem}: ${e.texto}`));
    if (erros.length > max) l.push(`    … e mais ${erros.length - max}`);
  }
  if (r.publicado) l.push('', '! O push já foi publicado. A volta muda só o rascunho: o bot continua no ar com o que foi enviado até alguém publicar de novo pelo Builder.');
  l.push('', r.gravado ? `Rascunho de volta ao que era, gravado e conferido. O que estava nele foi para ${r.backup}` : 'Simulação: nada foi gravado.');
  return l.join('\n');
}

module.exports = { desfazerPush, relatorioDesfazer };
