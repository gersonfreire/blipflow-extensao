'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const F = require('./flow');
const { diffFluxos, relatorioDiff, relatorioDiffMd } = require('./diff');
const EM = require('./escolhas-merge');
const { carregarOps, aplicarOps } = require('./ops');
const { lintScript, lintFluxo } = require('./lint-script');
const { gerarMenu } = require('./menu');
const { buscar, inventario } = require('./inventario');
const { checarDemanda, novaDemanda } = require('./demanda');
const CD = require('./conferir-demandas');
const { Ado, imprimirArvore } = require('./ado');
const config = require('./config');
const { clienteDoBot: clienteDoBotDaPasta, PARTES } = require('./client');
const { enviarRascunho, relatorioConferencia } = require('./push');
const { mascaraDe } = require('./segredos-fluxo');
const { conferirAmbiente } = require('./ambiente');
const { diagnosticar, relatorioDoctor } = require('./doctor');
const { fazerBackup, relatorioBackup, verificarBackup } = require('./backup');
const R = require('./recursos');
const { origemDe } = require('./recurso-ausente');
const AG = require('./acoes-globais');
const UP = require('./ultimo-push');
const DP = require('./desfazer-push');
const C = require('./conversa');
const { lerRegras } = require('./regras');
const { medirCobertura, relatorioCobertura } = require('./cobertura');
const { compararConversas, relatorioComparacao, relatorioComparacaoMd, resumoDaComparacao } = require('./comparar-conversas');
const { gerarSubbot, lerSpec } = require('./subbot');
const { ARQUIVO_PADRAO: SERVICOS_PADRAO } = require('./servicos');
const PC = require('./preparar-conversa');
const D = require('./destinos');
const api = require('./api');

const AJUDA = `blipflow — fluxos do Builder do Blip por código

Offline (não falam com o Blip):
  diff <antes.json> <depois.json>                        diferenças por bloco
  diff <antes.json> <depois.json> --md [--out <arq.md>] [--titulo <texto>]   o mesmo em Markdown, com antes e depois de cada campo, para colar no card
  merge --base <b> --out <saida> <copia1> <copia2> ...   junta cópias derivadas da mesma base; mostra a base e cada cópia em cada conflito (sai 1 se algum ficar sem escolha)
        [--escolhas <arq.json> [--escolher <n>=<lado>]...]   guarda e reaplica as escolhas; lado: base ou o nome da cópia; todos=<lado> escolhe nos pendentes
  apply <fluxo.json> <ops.json> --out <saida> [--relatorio <arq.md>]
  inventario <fluxo.json>                                blocos, scripts e Recursos usados
  buscar <fluxo.json> <termo> [--regex]                  onde um texto/código aparece
  variaveis <arquivo.json>... [--nome <variável>]        variáveis e quem grava e lê cada uma; com --nome, cada uso com arquivo, linha e coluna
                                                         (fluxo, ações globais, roteiro ou especificação de subbot, com os scripts e menus que ela cita)
  renomear-variavel <fluxo.json | spec.json> [<outro.json>...] --de <nome> --para <nome> [--sem-roteiros] [--confirmar] [--aceitar-existente]
                                                         troca o nome em todos os usos, também nos roteiros do fluxo; mostra o diff, confere os roteiros
                                                         e só grava com --confirmar, nos arquivos locais
  lint-script <arquivo.js...>                            dialeto de script aceito pelo Blip
  lint-fluxo <fluxo.json>                                lint de todos os scripts do fluxo
  validar <fluxo.json> [--recursos <pasta>]              estrutura: saídas soltas, ids, bloco inicial, blocos inalcançáveis; e variável ou Recurso
                                                         ou senha, token e chave escritos direto (o push recusa os novos; o diff os oculta)
                                                         que o fluxo usa e ninguém define (as que vêm de fora vão em variaveis-externas.json)
  menu <menu.json>                                       gera lista, texto e regex e confere os limites do WhatsApp
  conversa <fluxo.json> [<resposta>...] [--recursos <pasta>] [--var nome=valor] [--http <arq.json>] [--inicio <bloco>] [--json]
           [--acoes-globais <arq.json> | --sem-acoes-globais] [--bot <nome>] [--regras blip-2020|<regra>,<regra>]
                                                         simula uma conversa: blocos, mensagens, ações e variáveis, com as respostas dadas;
                                                         usa a pasta do preparar-conversa e as ações globais ao lado do fluxo, e diz quais usou
  preparar-conversa --conferir <fluxo.json> [--bot <nome>] [--recursos <pasta>] [--var nome=valor] [--http <arq.json>] [--json]
                                                         o que falta para a conversa simulada chegar ao fim (sai 1 se algo a faz parar)
  conversa [<fluxo.json>] --roteiro <roteiro.json> [--resumo] [--cobertura] [--json]   roda os cenários do roteiro e confere o esperado de cada um;
                                                         com --cobertura, lista os blocos e as saídas que nenhum cenário percorre (--roteiro pode repetir)
  comparar-conversas <antes.json> <depois.json> --roteiro <roteiro.json> [--md [--out <arq.md>] [--titulo <texto>]] [--json]
                                                         roda os mesmos cenários nos dois fluxos e lista, em cada um, o que muda em mensagens, caminho, variáveis
                                                         e fim, também o que o "esperado" não confere; --md para colar no card (--roteiro pode repetir)
  subbot gerar <spec.json> --out <fluxo.json> [--modelo <pull.json>] [--roteiro <roteiro.json>] [--servicos <lista.json>]
                                                         monta um subbot novo a partir da especificação e confere com validar, lint-fluxo e o roteiro
  migrar <spec.json | roteiro.json> [--roteiro <roteiro.json>] [--fluxo <fluxo.json>] [--modelo <pull.json>] [--servicos <lista.json>] [--confirmar]
                                                         atualiza especificação e roteiro de antes da 0.4.1 para o formato novo (bloco "Abertura" e "oi");
                                                         mostra o diff e confere que o fluxo gerado e o resultado do roteiro não mudam; só grava com --confirmar
  preparar-release <X.Y.Z | patch | minor | major> [--data dd/mm/aaaa] [--pasta vscode] [--confirmar]
                                                         versão nova da extensão no package.json e no package-lock.json, e "## Não lançada" do CHANGELOG com a versão e
                                                         a data; mostra o diff e confere como o workflow de release; só grava com --confirmar; não faz commit nem tag
  biblioteca conferir [<pasta>]                         confere a Biblioteca de funções guardada no projeto (biblioteca.json e um .js por função)
  biblioteca nova <chave> [--pasta biblioteca] [--entradas a,b] [--descricao <texto>] [--v2]   cria uma função na pasta (nunca grava por cima)
  demanda novo <número> [--destino demandas]             cria a pasta da demanda a partir de examples/demanda-modelo
  demanda check <pasta> [--estrito] [--github]           confere a pasta conforme o demanda.json dela (ex.: demandas/123456)
  demanda check --todas [demandas] [--estrito] [--github]   confere todas as pastas de demandas/; pasta sem demanda.json é erro;
                                                         com --github, cada erro vira anotação no arquivo e na linha, para o GitHub Actions
  pacote montar [<pasta da demanda>] --fluxo <novo.json> [--base <pull publicado>] [--acoes-globais <arq>] [--base-acoes-globais <arq>] [--recursos <pasta>]
         [--roteiro <roteiro.json>] [--bot <bot>] [--out <pasta>] [--aceitar-erros]
                                                         junta numa pasta o que vai para o bot, para quem publica: fluxo, ações globais, nomes dos Recursos (nunca
                                                         os valores), mudanças, cenários, pendências, a ordem de publicação e o SHA-256 de cada arquivo
  pacote conferir <pacote>                               confere os arquivos de um pacote contra o manifesto dele

Com o Blip (precisam de bots.json e .env):
  doctor [<bot>] [--offline]                             confere .env, bots.json, chaves e a leitura de cada bot; nunca grava
  pull <bot> [--tipo rascunho|publicado] [--parte fluxo|acoes-globais|configuracao] [--out arq]
  backup <bot> [--out <pasta>] [--sem-recursos]          baixa fluxo, ações globais e configuração (rascunho e publicado) e os Recursos, com data e SHA-256; só lê
  backup --verificar <pasta>                             confere os arquivos de um backup contra o manifesto (offline)
  preparar-conversa <bot> [--fluxo <arq.json>] [--roteador <bot>] [--tipo rascunho|publicado] [--todos] [--com-destinos] [--json]
                                                         baixa o fluxo e só o que ele usa (Recursos do bot e do roteador, ações globais) para conversa-preparada/<id>/,
                                                         com senhas e tokens ocultos, e lista o que falta; com --fluxo, o seu arquivo; só lê, só DEV e HMG;
                                                         com --com-destinos, prepara também os bots para onde ele redireciona
  preparar-conversa <bot> --atualizar [--roteador <bot>] [--json]
                                                         o que mudou no bot e no roteador desde o preparo, e troca só isso na pasta
  recursos listar <bot> [--detalhes]                     nomes dos Recursos do bot (com --detalhes: tipo e tamanho); só lê
  recursos pull <bot> [<nome>...] [--out <pasta>]        baixa os Recursos (todos ou os nomeados), um arquivo por Recurso, com _manifesto.json; só lê
  recursos push <bot> <pasta> [<nome>...] [--confirmar] [--sobrescrever]   envia Recursos da pasta; PRD recusado; sem --confirmar é simulação; nunca apaga
  push <bot> <fluxo.json> --base <pull.json> [--roteador <bot>] [--confirmar] [--aceitar-rascunho] [--aceitar-erros]   só rascunho; PRD recusado; sem --confirmar é simulação; recusa erro novo de validar ou lint-fluxo
  push <bot> <acoes.json> --parte acoes-globais --base <pull.json> [--confirmar] [--aceitar-rascunho] [--sobrescrever] [--aceitar-erros]
                                                         ações globais no rascunho; PRD recusado; sem --confirmar é simulação; guarda as anteriores em backups/
                                                         nos envios, --confirmar num bot sem DEV nem HMG no nome e no id pede o nome dele no terminal; --aceitar-bot <nome> responde antes
  comparar-bots <origem> <destino> [--tipo publicado|rascunho] [--equivalencias <arq.json>] [--roteador-origem <bot>] [--roteador-destino <bot>]
                [--md [--out <arq.md>] [--titulo <texto>]]
                                                         o que falta ou difere no destino: fluxo, ações globais e nomes dos Recursos; só lê, também em PRD;
                                                         usa o equivalencias.json da pasta para o que muda por ambiente
  procurar <termo> [--regex] [--bots a,b] [--tipo publicado|rascunho] [--offline] [--pasta busca-local]
                                                         o termo no fluxo e nas ações globais de todos os bots do bots.json (ou os de --bots), com segredos ocultos;
                                                         guarda uma cópia em busca-local/, para repetir com --offline; só lê, também em PRD
  conferir-push <bot> [--parte fluxo|acoes-globais] [--vigiar [<minutos>]] [--intervalo <segundos>] [--pasta backups]
                                                         relê o rascunho e confere com o último push gravado: avisa se uma aba antiga do Builder
                                                         desfez o envio; com --vigiar, relê a cada 30 s (ou --intervalo) até mudar ou o prazo (10 min) acabar; só lê
  desfazer-push <bot> [--parte fluxo|acoes-globais] [--pasta backups] [--confirmar]
                                                         volta o rascunho ao que era antes do último push gravado (a cópia em backups/); sem --confirmar mostra
                                                         o que volta; recusa se alguém mexeu no rascunho depois; PRD recusado; aceita --aceitar-bot
  pacote conferir <pacote> <bot> [--tipo publicado|rascunho] [--roteador <bot>]
                                                         o que está no bot é igual ao pacote? compara fluxo, ações globais e Recursos; só lê, também em PRD

Azure DevOps (somente leitura):
  card <id>                                              árvore do card e dos filhos

--json: todos os comandos acima, menos card, aceitam --json e imprimem só um objeto JSON, com o mesmo
código de saída; validar e lint-fluxo dão linha e coluna de cada achado no arquivo. Erros continuam no stderr.
`;

// Opções que podem se repetir: cada ocorrência vira um item da lista.
const MULTIPLAS = new Set(['copia', 'var', 'escolher']);
// Opções que nunca recebem valor: "--confirmar nome" não pode engolir o nome (e gravar todos os Recursos).
// Para o --json de um push de ações globais, que leva os valores do bot e do arquivo.
const semSegredos = (r) => (r.plano ? { ...r, plano: mascaraDe(r.plano.atual, r.plano.publicado, r.plano.novo)(r.plano) } : r);

const BOOLEANAS = new Set(['v2', 'md', 'json', 'resumo', 'cobertura', 'confirmar', 'aceitar-rascunho', 'aceitar-erros', 'sobrescrever', 'detalhes', 'sem-recursos', 'offline', 'estrito', 'regex', 'sem-roteiros', 'aceitar-existente', 'github', 'todos', 'atualizar', 'com-destinos', 'sem-acoes-globais']);

function opcoes(argv, multiplas = []) {
  const pos = []; const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const n = argv[i].slice(2);
      const prox = argv[i + 1];
      const multi = MULTIPLAS.has(n) || multiplas.includes(n);
      if (BOOLEANAS.has(n) || prox === undefined || prox.startsWith('--')) o[n] = true; else { o[n] = multi ? [...(o[n] || []), prox] : prox; i++; }
    } else pos.push(argv[i]);
  }
  return { pos, o };
}

const out = (...a) => console.log(...a);
// --json: só o objeto, em uma saída, sem o texto para pessoas (erros continuam no stderr).
const json = (obj) => out(JSON.stringify(obj, null, 2));
// Um achado do validar numa linha; os de nome sem definição dizem onde está o nome no arquivo.
const linhaDoValidar = (a) => `${a.nivel === 'erro' ? '✗' : '!'} [${a.regra}] ${a.bloco ? a.bloco + ': ' : ''}${a.msg}${/-sem-definicao$/.test(a.regra) && a.linha ? ` (linha ${a.linha}, coluna ${a.coluna})` : ''}`;
// O roteiro rodado, com as respostas que são senha ou token trocadas (respostasParaMostrar), para o --json.
const semSegredosNasRespostas = (rr) => ({ ...rr, cenarios: rr.cenarios.map((c) => ({ ...c, respostas: C.respostasParaMostrar(c) })) });
const falha = (m) => { console.error(`erro: ${m}`); return 2; };

function clienteDoBot(nome, { escrita = false } = {}) {
  return clienteDoBotDaPasta(nome, { escrita });
}

// O roteador de um subbot, só para ler os nomes dos Recursos dele na simulação do push.
function roteadorDoBot(nome) {
  if (!nome) return null;
  try { return { nome, client: clienteDoBot(nome).client }; } catch (e) { return { nome, erro: e.message }; }
}

// Depois de um push gravado: uma aba do Builder aberta antes dele desfaz o envio quando salva.
const entreAspas = (nome) => (/[\s"]/.test(nome) ? `"${nome}"` : nome);
const AVISO_ABA = (nome, flag) => `Recarregue (F5) as abas do Builder deste bot que estavam abertas antes do push: ao salvar, uma aba antiga grava por cima o que foi enviado. Para conferir depois: blipflow conferir-push ${entreAspas(nome)}${flag} --vigiar`;

// Os --var nome=valor num objeto só. Um que não tem esse formato é recusado.
function variaveisDoComando(o) {
  const variaveis = {};
  for (const v of [].concat(o.var || [])) {
    const i = typeof v === 'string' ? v.indexOf('=') : -1;
    if (i < 1) throw new Error(`--var deve ser nome=valor (veio "${v === true ? '' : v}")`);
    variaveis[v.slice(0, i)] = v.slice(i + 1);
  }
  return variaveis;
}

// De onde a conversa tira os Recursos e as ações globais (preparar-conversa.js), pelas opções do comando.
function fontesDoComando(arquivo, lido, o) {
  if (o['sem-acoes-globais'] && o['acoes-globais'] !== undefined) throw new Error('use --acoes-globais ou --sem-acoes-globais, não os dois');
  const { bots } = config.carregar();
  if (o.bot !== undefined && !bots[o.bot]) throw new Error(`bot "${o.bot}" não está em bots.json (cadastrados: ${Object.keys(bots).join(', ') || 'nenhum'})`);
  return PC.fontesDaConversa({ arquivo, lido, recursos: o.recursos, acoesGlobais: o['sem-acoes-globais'] ? false : o['acoes-globais'], http: C.carregarHttp(o.http), variaveis: variaveisDoComando(o), bots: Object.keys(bots).length ? bots : undefined, bot: o.bot });
}

const SO_MOSTRA = ' (sem --confirmar, só mostra o que volta)';

// Quem está no terminal pode responder; num script, no CI ou com --json, ninguém responde.
const terminalPadrao = {
  interativo: () => !!(process.stdin.isTTY && process.stderr.isTTY && !process.env.CI),
  // Pergunta no stderr (o stdout é do resultado). Ctrl+C ou fim da entrada: null.
  perguntar: (texto) => new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    let resposta = null;
    rl.on('SIGINT', () => rl.close());
    rl.on('close', () => { if (resposta === null) process.stderr.write('\n'); resolve(resposta); });
    rl.question(texto, (r) => { resposta = r; rl.close(); });
  }),
};

// Trava de ambiente: antes de gravar num bot sem DEV nem HMG no nome e no id, quem está no terminal digita
// o nome do bot. Sem terminal, só avisa no stderr e segue, para não travar scripts e o CI que já existem.
// --aceitar-bot <nome> responde antes. Devolve null para seguir, ou o texto da recusa.
async function travaDeAmbiente(nome, bot, o, terminal) {
  const aceito = o['aceitar-bot'];
  if (aceito !== undefined && aceito !== nome) return `--aceitar-bot deve ser o nome do bot deste envio, ${nome} (veio "${aceito === true ? '' : aceito}"). Nada foi gravado.`;
  if (!o.confirmar || aceito !== undefined) return null;
  const { pedir, motivo } = conferirAmbiente({ nome, bot });
  if (!pedir) return null;
  if (o.json || !terminal.interativo()) {
    console.error(`atenção: ${motivo} Sem terminal para perguntar, o envio segue. Se o bot está certo, use --aceitar-bot ${entreAspas(nome)} para tirar este aviso.`);
    return null;
  }
  console.error(`Atenção: ${motivo}`);
  const resposta = await terminal.perguntar(`Para gravar nele, digite o nome do bot (${nome}): `);
  return resposta !== null && resposta.trim() === nome ? null : 'o nome digitado não é o do bot; envio cancelado. Nada foi gravado.';
}
const avisoNaSimulacao = (nome, bot, o) => {
  const { pedir, motivo } = conferirAmbiente({ nome, bot });
  return pedir && o['aceitar-bot'] === undefined ? `\nAtenção: ${motivo} Com --confirmar, o terminal pede o nome do bot antes de gravar.` : '';
};

// No pull do rascunho: o último push registrado em backups/ foi desfeito? Só avisa; nunca impede o pull.
function desfeitoDesdeOPush({ bot, parte, atual }) {
  if (!UP.PARTES_DO_PUSH.includes(parte)) return null;
  try {
    const u = UP.lerUltimoPush({ pasta: 'backups', bot, parte });
    if (!u) return null;
    const c = UP.comparar(u, atual, parte);
    return c.estado === 'desfeito' ? c : null;
  } catch { return null; }
}

async function executar(argv, { terminal = terminalPadrao } = {}) {
  const [cmd, ...resto] = argv;
  const { pos, o } = opcoes(resto, ['conversa', 'comparar-conversas', 'pacote'].includes(cmd) ? ['roteiro'] : []);
  switch (cmd) {
    case undefined: case 'help': case '--help': out(AJUDA); return 0;

    case 'diff': {
      if (pos.length < 2) return falha('uso: diff <antes.json> <depois.json> [--md [--out <arq.md>] [--titulo <texto>]]');
      if ((o.out !== undefined || o.titulo !== undefined) && !o.md) return falha('--out e --titulo só valem junto com --md');
      if (o.out === true) return falha('--out precisa de um arquivo');
      if (o.titulo === true) return falha('--titulo precisa de um texto');
      if (o.json && o.md) return falha('use --json ou --md, não os dois');
      const antes = F.lerFluxo(pos[0]).fluxo;
      const depois = F.lerFluxo(pos[1]).fluxo;
      const d = diffFluxos(antes, depois);
      if (o.json) { json({ antes: pos[0], depois: pos[1], ...d }); return d.iguais ? 0 : 1; }
      if (!o.md) { out(relatorioDiff(d)); return d.iguais ? 0 : 1; }
      const md = relatorioDiffMd(d, { antes: pos[0], depois: pos[1], blocosAntes: F.blocos(antes).length, blocosDepois: F.blocos(depois).length, titulo: o.titulo });
      if (!o.out) { process.stdout.write(md); return d.iguais ? 0 : 1; }
      if (path.dirname(o.out) !== '.') fs.mkdirSync(path.dirname(o.out), { recursive: true });
      fs.writeFileSync(o.out, md, 'utf8');
      out(`Relatório gravado em ${o.out}`);
      out(relatorioDiff(d)); return d.iguais ? 0 : 1;
    }

    case 'merge': {
      const copias = pos;
      if (!o.base || !o.out || o.base === true || o.out === true || copias.length < 2) return falha('uso: merge --base <base.json> --out <saida.json> <copia1.json> <copia2.json> [...] [--escolhas <arq.json> [--escolher <n>=<lado>]]');
      if (o.escolhas === true) return falha('--escolhas precisa de um arquivo');
      if (o.escolhas && [o.out, o.base, ...copias].some((a) => path.resolve(a) === path.resolve(o.escolhas))) return falha('--escolhas deve ser um arquivo só para as escolhas, não a base, uma cópia ou a saída');
      if (o.escolher !== undefined && !o.escolhas) return falha('--escolher precisa de --escolhas <arq.json>, onde a escolha fica guardada');
      const pedidos = (o.escolher === true ? [''] : o.escolher || []).map((x) => /^(\d+|todos)=(.+)$/.exec(x));
      if (pedidos.includes(null)) return falha('--escolher deve ser <n>=<lado> ou todos=<lado>, como --escolher 1=ana');
      const base = F.lerFluxo(o.base);
      const nomes = EM.nomesDasCopias(copias);
      const fluxos = copias.map((c) => F.lerFluxo(c).fluxo);
      let r;
      try {
        r = EM.mesclar(base.fluxo, fluxos, { nomes, escolhas: o.escolhas ? EM.lerEscolhas(o.escolhas) : null });
        if (pedidos.length) r = EM.mesclar(base.fluxo, fluxos, { nomes, escolhas: pedidos.reduce((doc, [, n, lado]) => EM.escolher(doc, n, lado, { nomes }), r.documento) });
      } catch (e) { return falha(`${e.message}. Nada foi gravado.`); }
      F.gravarFluxo(o.out, base, r.fluxo);
      if (o.escolhas) EM.gravarEscolhas(o.escolhas, r.documento, { base: o.base, copias, saida: o.out });
      const codigo = r.pendentes ? 1 : 0;
      if (o.json) { json({ out: o.out, blocos: F.blocos(r.fluxo).length, conflitos: r.conflitos, pendentes: r.pendentes, avisos: r.avisos, escolhas: o.escolhas || null }); return codigo; }
      out(`Fluxo mesclado gravado em ${o.out} (${F.blocos(r.fluxo).length} blocos)`);
      out(EM.relatorioMerge(r));
      if (o.escolhas) out(`Escolhas gravadas em ${o.escolhas}`);
      if (r.pendentes) out(`Para escolher, rode o mesmo comando com ${o.escolhas ? '' : '--escolhas <arq.json> '}--escolher <n>=<lado> (o lado é base ou o nome da cópia), ou preencha "escolha" no arquivo.`);
      return codigo;
    }

    case 'apply': {
      if (pos.length < 2 || !o.out) return falha('uso: apply <fluxo.json> <ops.json> --out <saida.json> [--relatorio arq.md]');
      const lido = F.lerFluxo(pos[0]);
      const original = F.clonar(lido.fluxo);
      const rel = aplicarOps(lido.fluxo, carregarOps(pos[1]));
      F.gravarFluxo(o.out, lido, lido.fluxo);
      const d = diffFluxos(original, lido.fluxo);
      const texto = [`# Relatório de apply`, '', ...rel.map((l) => `- ${l}`), '', '```', relatorioDiff(d), '```'].join('\n');
      if (o.relatorio) fs.writeFileSync(o.relatorio, texto + '\n', 'utf8');
      if (o.json) { json({ out: o.out, relatorio: rel, diff: d }); return 0; }
      out(rel.join('\n')); out(relatorioDiff(d)); return 0;
    }

    case 'inventario': {
      if (!pos[0]) return falha('uso: inventario <fluxo.json>');
      out(JSON.stringify(inventario(F.lerFluxo(pos[0]).fluxo), null, 2)); return 0;
    }

    case 'buscar': {
      if (pos.length < 2) return falha('uso: buscar <fluxo.json> <termo> [--regex]');
      const a = buscar(F.lerFluxo(pos[0]).fluxo, pos[1], { regex: !!o.regex });
      if (o.json) { json({ termo: pos[1], regex: !!o.regex, ocorrencias: a }); return a.length ? 0 : 1; }
      a.forEach((x) => out(`${x.bloco}  |  ${x.onde}  |  …${x.trecho}…`));
      out(`${a.length} ocorrência(s)`); return a.length ? 0 : 1;
    }

    case 'procurar': {
      const P = require('./procurar');
      const uso = 'uso: procurar <termo> [--regex] [--bots a,b] [--tipo publicado|rascunho] [--offline] [--pasta busca-local] [--json]';
      for (const k of ['bots', 'tipo', 'pasta']) if (o[k] === true) return falha(`--${k} precisa de um valor\n${uso}`);
      if (pos.length !== 1) return falha(uso);
      const { bots } = config.carregar();
      const nomes = o.bots ? String(o.bots).split(',').map((x) => x.trim()).filter(Boolean) : Object.keys(bots);
      const fora = nomes.filter((n) => !bots[n]);
      if (fora.length || !nomes.length) return falha(`${fora.length ? `não está em bots.json: ${fora.join(', ')}` : 'nenhum bot em bots.json'} (cadastrados: ${Object.keys(bots).join(', ') || 'nenhum'})`);
      // Sem chave, ou com a de outro bot: o bot entra na lista com o motivo, e os outros seguem.
      const lados = nomes.map((nome) => {
        if (o.offline) return { nome, bot: bots[nome] };
        try { return { nome, ...clienteDoBot(nome) }; } catch (e) { return { nome, bot: bots[nome], erro: e.message }; }
      });
      const r = await P.procurar(pos[0], { bots: lados, regex: !!o.regex, tipo: o.tipo || 'publicado', offline: !!o.offline, pasta: o.pasta || P.PASTA });
      if (o.json) json(r); else out(P.relatorioProcura(r));
      return r.falhas ? 2 : r.total ? 0 : 1;
    }

    case 'variaveis': {
      const uso = 'uso: variaveis <arquivo.json>... [--nome <variável>] [--json]';
      if (!pos.length || o.nome === true) return falha(uso);
      let r;
      try { r = require('./variaveis').variaveis(pos); } catch (e) { return falha(e.message); }
      const achou = o.nome === undefined || r.variaveis.some((v) => v.nome === o.nome);
      if (o.json) json(o.nome === undefined ? r : { ...r, variaveis: r.variaveis.filter((v) => v.nome === o.nome), montados: r.montados.filter((m) => require('./variaveis').podeSer(m, o.nome)) });
      else out(require('./variaveis').relatorioVariaveis(r, { nome: o.nome || null }));
      return achou ? 0 : 1;
    }

    case 'renomear-variavel': {
      const uso = 'uso: renomear-variavel <fluxo.json | spec.json> [<outro.json>...] --de <nome> --para <nome> [--sem-roteiros] [--confirmar] [--aceitar-existente] [--json]';
      if (!pos.length || typeof o.de !== 'string' || typeof o.para !== 'string') return falha(uso);
      const REN = require('./renomear');
      let plano; let gravados = null;
      const aceitarExistente = !!o['aceitar-existente'];
      try {
        plano = await REN.planejar({ arquivos: pos, de: o.de, para: o.para, roteiros: !o['sem-roteiros'] });
        if (o.confirmar && plano.ok && (!plano.existentes.length || aceitarExistente)) gravados = REN.gravar(plano, { aceitarExistente });
      } catch (e) { const c = falha(e.message); return e.codigo === 'nao-encontrada' ? 1 : c; }
      const relativo = (a) => path.relative(process.cwd(), a) || a;
      if (o.json) json({ ...plano, gravado: !!gravados, gravados: gravados || [], avisos: REN.avisosDoPlano(plano, { relativo }), arquivos: plano.arquivos.map(({ antes, depois, ...a }) => a) });
      else out(REN.relatorio(plano, { relativo, gravados, aceitarExistente }));
      return plano.ok && (!plano.existentes.length || aceitarExistente) ? 0 : 1;
    }

    case 'lint-script': {
      if (!pos.length) return falha('uso: lint-script <arquivo.js...>');
      if (o.json) {
        const arquivos = pos.map((f) => ({ arquivo: f, ...lintScript(fs.readFileSync(f, 'utf8')) }));
        const erros = arquivos.reduce((s2, x) => s2 + x.erros, 0);
        json({ arquivos, erros, avisos: arquivos.reduce((s2, x) => s2 + x.avisos, 0) }); return erros ? 1 : 0;
      }
      let erros = 0;
      for (const f of pos) {
        const r = lintScript(fs.readFileSync(f, 'utf8'));
        erros += r.erros;
        out(`${f}: ${r.erros} erro(s), ${r.avisos} aviso(s)${r.recursos.length ? `, Recursos: ${r.recursos.join(', ')}` : ''}`);
        r.achados.forEach((a) => out(`  ${a.nivel === 'erro' ? '✗' : '!'} linha ${a.linha}: ${a.msg}`));
      }
      return erros ? 1 : 0;
    }

    case 'lint-fluxo': {
      if (!pos[0]) return falha('uso: lint-fluxo <fluxo.json> [--json]');
      if (o.json) { const r = api.lintFluxo(pos[0]); json(r); return r.erros ? 1 : 0; }
      const r = lintFluxo(F.lerFluxo(pos[0]).fluxo, { blocos: F.blocos });
      r.forEach((x) => { out(`${x.bloco} · ${x.acao}`); x.achados.forEach((a) => out(`  ${a.nivel === 'erro' ? '✗' : '!'} linha ${a.linha}: ${a.msg}`)); });
      const erros = r.reduce((s, x) => s + x.erros, 0);
      out(`${r.length} script(s) com achados, ${erros} erro(s)`); return erros ? 1 : 0;
    }

    case 'validar': {
      if (!pos[0]) return falha('uso: validar <fluxo.json> [--recursos <pasta>] [--json]');
      if (o.recursos === true) return falha('--recursos precisa de uma pasta');
      const r = api.validar(pos[0], { recursos: o.recursos });
      if (o.json) { json(r); return r.erros ? 1 : 0; }
      r.achados.forEach((a) => out(linhaDoValidar(a)));
      out(`${r.erros} erro(s), ${r.avisos} aviso(s)`); return r.erros ? 1 : 0;
    }

    case 'menu': {
      if (!pos[0]) return falha('uso: menu <menu.json>');
      const m = gerarMenu(JSON.parse(fs.readFileSync(pos[0], 'utf8')));
      if (o.json) { json(m); return m.problemas.length ? 1 : 0; }
      out('— Lista do WhatsApp'); m.linhas.forEach((l) => out(`${l.id}  ${l.titulo}  (${l.descricao})`));
      out('\n— Lista numerada\n' + m.textMenu);
      out('\n— Regex'); m.regex.forEach((r) => out(`/${r.pattern}/${r.flags} → ${r.value}`));
      if (m.problemas.length) { out('\nProblemas:'); m.problemas.forEach((p) => out(`  ✗ ${p}`)); return 1; }
      out('\nSem problemas.'); return 0;
    }

    case 'conversa': {
      const uso = 'uso: conversa <fluxo.json> [<resposta>...] [--recursos <pasta>] [--var nome=valor] [--http <arq.json>] [--inicio <bloco>] [--max-passos <n>] [--acoes-globais <arq.json> | --sem-acoes-globais] [--bot <nome>] [--regras blip-2020|<regra>,<regra>] [--json] | conversa [<fluxo.json>] --roteiro <roteiro.json> [--resumo] [--cobertura] [--json]';
      for (const k of ['recursos', 'http', 'inicio', 'max-passos', 'roteiro', 'acoes-globais', 'bot']) if (o[k] === true) return falha(`--${k} precisa de um valor\n${uso}`);
      let maxPassos;
      if (o['max-passos'] !== undefined) {
        maxPassos = Number(o['max-passos']);
        if (!Number.isInteger(maxPassos) || maxPassos < 1) return falha(`--max-passos deve ser um número inteiro maior que zero (veio "${o['max-passos']}")`);
      }
      if (o.regras !== undefined) { try { lerRegras(o.regras === true ? 'nenhuma informada' : o.regras); } catch (e) { return falha(`--regras: ${e.message}`); } }
      if (o.roteiro) {
        if (pos.length > 1) return falha(`com --roteiro, as respostas vêm do roteiro; tire ${pos.slice(1).map((x) => JSON.stringify(x)).join(' ')} do comando\n${uso}`);
        for (const k of ['var', 'recursos', 'http', 'inicio']) if (o[k] !== undefined) return falha(`com --roteiro, informe ${k} dentro do roteiro\n${uso}`);
        for (const k of ['acoes-globais', 'sem-acoes-globais']) if (o[k] !== undefined) return falha(`com --roteiro, informe "acoesGlobais" dentro do roteiro (o arquivo, ou false para não usar)\n${uso}`);
        const rrs = [];
        for (const arq of o.roteiro) rrs.push(await C.rodarRoteiro(arq, { fluxo: pos[0], maxPassos, regras: o.regras }));
        const ok = rrs.every((rr) => rr.ok);
        if (rrs.length === 1) {
          if (o.json) json(semSegredosNasRespostas(rrs[0]));
          else {
            out(C.relatorioRoteiro(rrs[0], { resumo: !!o.resumo, cobertura: !o.cobertura }));
            if (o.cobertura) out(`\n${relatorioCobertura(rrs[0].cobertura)}`);
          }
          return ok ? 0 : 1;
        }
        // Vários roteiros do mesmo fluxo: a cobertura é a dos cenários de todos, juntos.
        if (rrs.some((rr) => path.relative(rr.fluxo, rrs[0].fluxo))) return falha('os roteiros são de fluxos diferentes; rode um por vez ou informe o fluxo no comando');
        const cobertura = medirCobertura(F.lerFluxo(rrs[0].fluxo), rrs.flatMap((rr) => rr.cenarios));
        if (o.json) { json({ fluxo: rrs[0].fluxo, roteiros: rrs.map((rr, i) => ({ arquivo: o.roteiro[i], ...semSegredosNasRespostas(rr) })), cobertura, ok }); return ok ? 0 : 1; }
        rrs.forEach((rr, i) => out(`${i ? '\n' : ''}roteiro ${o.roteiro[i]}:\n${C.relatorioRoteiro(rr, { resumo: !!o.resumo, cobertura: false })}`));
        const texto = relatorioCobertura(cobertura);
        out(`\n${o.cobertura ? texto : texto.split('\n')[0]}`);
        return ok ? 0 : 1;
      }
      if (!pos[0]) return falha(uso);
      if (o.resumo) return falha('--resumo só vale com --roteiro');
      if (o.cobertura) return falha('--cobertura só vale com --roteiro');
      let lido; let fontes;
      try { lido = F.lerFluxo(pos[0]); fontes = fontesDoComando(pos[0], lido, o); } catch (e) { return falha(e.message); }
      const r = await C.simularConversa(lido, {
        ...PC.opcoesDasFontes(fontes), respostas: pos.slice(1), recursos: C.carregarRecursos(fontes.recursos), origemRecursos: { ...origemDe(fontes.recursos), arquivo: pos[0], raiz: process.cwd() },
        inicio: o.inicio, maxPassos, regras: o.regras,
      });
      const de = [PC.textoDaPreparada(fontes.preparada), PC.textoDosInformados(fontes.informados), PC.textoDasGlobais(fontes.globais), ...fontes.problemas.map((p) => `! ${p}`)].filter(Boolean);
      if (fontes.globais.acoes) de.push(`! ${PC.AVISO_GLOBAIS}. Para rodar sem elas: --sem-acoes-globais.`);
      if (o.json) json({ ...r, fontes: { preparada: fontes.preparada ? fontes.preparada.pasta : null, acoesGlobais: fontes.globais } });
      else out(C.relatorioConversa(r, { cabecalho: `Conversa simulada com ${pos[0]} (${F.blocos(lido.fluxo).length} blocos), ${pos.length - 1} resposta(s). Nada foi enviado ao Blip.${de.map((x) => `\n${x}`).join('')}` }) + D.dicaDoDestino(r, fontes.projeto));
      return r.ok ? 0 : 1;
    }

    case 'preparar-conversa': {
      const uso = 'uso: preparar-conversa <bot> [--fluxo <arq.json>] [--roteador <bot>] [--tipo rascunho|publicado] [--todos] [--com-destinos] [--json] | preparar-conversa <bot> --atualizar [--roteador <bot>] [--json] | preparar-conversa --conferir <fluxo.json> [--bot <nome>] [--recursos <pasta>] [--acoes-globais <arq.json> | --sem-acoes-globais] [--var nome=valor] [--http <arq.json>] [--json]';
      for (const k of ['fluxo', 'roteador', 'tipo', 'conferir', 'bot', 'recursos', 'acoes-globais', 'http']) if (o[k] === true) return falha(`--${k} precisa de um valor\n${uso}`);
      if (o.conferir) {
        if (pos.length) return falha(uso);
        const lido = F.lerFluxo(o.conferir);
        const fontes = fontesDoComando(o.conferir, lido, o);
        const lista = PC.listarFaltas({ lido: C.comAcoesGlobais(lido, fontes.acoesGlobais), fontes, externas: PC.externasDe(o.conferir) });
        if (o.json) json({ arquivo: o.conferir, lista });
        else {
          out([`Conferido sem falar com o Blip: ${o.conferir}.`, PC.textoDaPreparada(fontes.preparada), PC.textoDosInformados(fontes.informados), PC.textoDasGlobais(fontes.globais),
            ...[...PC.notasDoPreparo(lista), ...lista.problemas].map((x) => `! ${x}`), '', ...PC.relatorioFaltas(lista)].filter((x) => x !== null).join('\n'));
        }
        return lista.param ? 1 : 0;
      }
      if (pos.length !== 1) return falha(uso);
      if (o.atualizar) {
        for (const k of ['fluxo', 'tipo', 'todos']) if (o[k] !== undefined) return falha(`--atualizar usa o --${k} do último preparo; para mudar, prepare de novo sem --atualizar`);
        if (o['com-destinos']) return falha('--atualizar vale para um bot por vez: rode de novo para cada destino');
      }
      const tipo = o.tipo || 'rascunho';
      if (!['rascunho', 'publicado'].includes(tipo)) return falha(`--tipo deve ser rascunho ou publicado (veio "${tipo}")`);
      const { bot, client } = clienteDoBot(pos[0]);
      const { bots } = config.carregar();
      const clienteDe = (n) => { try { return clienteDoBot(n); } catch (e) { return { bot: bots[n] || null, erro: e.message }; } };
      const anterior = o.atualizar ? PC.lerPreparo(path.join(process.cwd(), PC.PASTA, bot.id)) : null;
      const nomeRoteador = o.roteador || bot.roteador || (anterior && anterior.roteador && anterior.roteador.nome);
      const roteador = nomeRoteador ? { nome: nomeRoteador, ...clienteDe(nomeRoteador) } : null;
      if (o.atualizar) {
        const c = await PC.conferirComBot({ client, bot, nome: pos[0], roteador, bots, atualizar: true });
        if (o.json) json(c); else out(PC.relatorioDaConferenciaComBot(c));
        return c.lista.param ? 1 : 0;
      }
      const r = await PC.prepararConversa({ client, bot, nome: pos[0], roteador, fluxo: o.fluxo ? { arquivo: o.fluxo, lido: F.lerFluxo(o.fluxo) } : null, tipo, todos: !!o.todos, bots, comDestinos: !!o['com-destinos'], clienteDe, roteadorFixo: !!roteador,
        outrosBots: () => Object.keys(bots).filter((n) => n !== pos[0]).map((n) => ({ nome: n, ...clienteDe(n) })) });
      if (o.json) json(r); else out(PC.relatorioPreparo(r));
      return r.lista.param ? 1 : 0;
    }

    case 'comparar-conversas': {
      const uso = 'uso: comparar-conversas <antes.json> <depois.json> --roteiro <roteiro.json> [--roteiro <outro.json>] [--max-passos <n>] [--md [--out <arq.md>] [--titulo <texto>]] [--json]';
      if (pos.length !== 2 || o.roteiro === undefined || o.roteiro === true) return falha(uso);
      if ((o.out !== undefined || o.titulo !== undefined) && !o.md) return falha('--out e --titulo só valem junto com --md');
      for (const k of ['out', 'titulo']) if (o[k] === true) return falha(`--${k} precisa de um valor\n${uso}`);
      if (o.json && o.md) return falha('use --json ou --md, não os dois');
      const maxPassos = o['max-passos'] === undefined ? undefined : Number(o['max-passos']);
      if (maxPassos !== undefined && (!Number.isInteger(maxPassos) || maxPassos < 1)) return falha(`--max-passos deve ser um número inteiro maior que zero (veio "${o['max-passos']}")`);
      const [antes, depois] = pos.map((arq) => ({ lido: F.lerFluxo(arq), nome: arq, arquivo: arq }));
      const r = await compararConversas(antes, depois, o.roteiro, { maxPassos });
      if (r.erros.length) return falha(r.erros.map((e) => `${e.arquivo} não rodou: ${e.erro}`).join('\n'));
      const codigo = r.iguais ? 0 : 1;
      if (o.json) { json(r); return codigo; }
      if (!o.md) { out(relatorioComparacao(r)); return codigo; }
      const md = relatorioComparacaoMd(r, { titulo: o.titulo });
      if (!o.out) { process.stdout.write(md); return codigo; }
      if (path.dirname(o.out) !== '.') fs.mkdirSync(path.dirname(o.out), { recursive: true });
      fs.writeFileSync(o.out, md, 'utf8');
      out(`Relatório gravado em ${o.out}`);
      out(resumoDaComparacao(r)); return codigo;
    }

    case 'subbot': {
      const uso = 'uso: subbot gerar <spec.json> --out <fluxo.json> [--modelo <pull.json>] [--roteiro <roteiro.json>] [--servicos <lista.json>]';
      if (pos[0] !== 'gerar' || !pos[1] || pos.length > 2) return falha(uso);
      for (const k of ['out', 'modelo', 'roteiro', 'servicos']) if (o[k] === true) return falha(`--${k} precisa de um valor\n${uso}`);
      if (!o.out) return falha(`--out é obrigatório\n${uso}`);
      const { spec, base } = lerSpec(pos[1]);
      const r = gerarSubbot(spec, { base, modelo: o.modelo ? F.lerFluxo(o.modelo).fluxo : null, servicos: typeof o.servicos === 'string' ? path.resolve(o.servicos) : undefined });
      if (r.erros.length && o.json) { json({ especificacao: pos[1], gravado: false, erros: r.erros }); return 1; }
      if (r.erros.length) {
        out(`A especificação ${pos[1]} tem ${r.erros.length} problema(s):`);
        r.erros.forEach((e) => out(`  ✗ ${e}`));
        out('\nNada foi gravado.'); return 1;
      }
      fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
      fs.writeFileSync(o.out, JSON.stringify(r.fluxo, null, 2), 'utf8');
      const roteiro = typeof o.roteiro === 'string' ? o.roteiro : spec.roteiro ? path.resolve(base, spec.roteiro) : null;
      if (o.json) {
        const v = api.validar(o.out, { pasta: base }); const lint = api.lintFluxo(o.out);
        const rr = roteiro ? await C.rodarRoteiro(roteiro, { fluxo: o.out, preferirAbertura: !!r.migracao }) : null;
        json({ especificacao: pos[1], gravado: true, out: o.out, blocos: F.blocos(r.fluxo).length, inicio: r.inicio, origem: r.origem, protegidos: r.protegidos, destinos: r.destinos, servicosRoteador: r.servicosRoteador, avisos: r.avisos, validar: v, lintFluxo: lint, roteiro: rr && semSegredosNasRespostas(rr) });
        return v.erros + lint.erros + (rr && !rr.ok ? 1 : 0) ? 1 : 0;
      }
      out(`Fluxo gravado em ${o.out}: ${F.blocos(r.fluxo).length} blocos, início "${r.inicio}".`);
      const origem = Object.entries(r.origem);
      const doModelo = origem.filter(([, v]) => v === 'modelo').map(([k]) => k);
      const doZero = origem.filter(([, v]) => v === 'embutido').map(([k]) => k);
      if (doModelo.length) out(`  ✓ no formato do modelo ${o.modelo}: ${doModelo.join(', ')}`);
      if (doZero.length) out(`  ! montados do zero, formato a confirmar no Builder de um bot [DEV]: ${doZero.join(', ')}`);
      r.protegidos.forEach((p) => out(`  ✓ leitura protegida com try/catch: ${p.bloco} · ${p.acao} (se falhar, ${p.saida} = "${p.seErro}")`));
      r.destinos.filter((d) => d.tipo !== 'roteador').forEach((d) => out(`  ↪ ${d.bloco}: ${d.descricao}${d.destino ? ` (destino "${d.destino}")` : ''}${d.noRoteador === true ? ' ✓ está nos serviços do roteador' : ''}`));
      if (r.servicosRoteador) {
        const sr = r.servicosRoteador;
        out(`  serviços do roteador: ${sr.total} em ${sr.arquivo ? path.relative(process.cwd(), sr.arquivo) || sr.arquivo : 'lista informada'}${sr.data ? `, de ${sr.data}` : ''}`);
      } else if (r.destinos.some((d) => d.servico)) out(`  sem a lista de serviços do roteador (${SERVICOS_PADRAO} ou --servicos): os nomes dos serviços não foram conferidos`);
      r.avisos.forEach((a) => out(`  ! ${a}`));
      let problemas = 0;
      const v = api.validar(o.out, { pasta: base });
      out(`\nvalidar: ${v.erros} erro(s), ${v.avisos} aviso(s)`);
      v.achados.forEach((a) => out(`  ${linhaDoValidar(a)}`));
      problemas += v.erros;
      const lint = lintFluxo(r.fluxo, { blocos: F.blocos });
      const errosLint = lint.reduce((s2, x) => s2 + x.erros, 0);
      out(`lint-fluxo: ${errosLint} erro(s) em ${lint.length} script(s) com achados`);
      lint.forEach((x) => x.achados.forEach((a) => out(`  ${a.nivel === 'erro' ? '✗' : '!'} ${x.bloco} · ${x.acao}, linha ${a.linha}: ${a.msg}`)));
      problemas += errosLint;
      if (roteiro) {
        const rr = await C.rodarRoteiro(roteiro, { fluxo: o.out, preferirAbertura: !!r.migracao });
        out(`\nroteiro ${path.relative(process.cwd(), roteiro) || roteiro}:`);
        out(C.relatorioRoteiro(rr, { resumo: true }));
        if (!rr.ok) problemas++;
      } else out('\nsem roteiro de conversa: ponha "roteiro" na especificação ou use --roteiro');
      out('\nNada foi enviado ao Blip.');
      return problemas ? 1 : 0;
    }

    case 'migrar': {
      const uso = 'uso: migrar <spec.json | roteiro.json> [--roteiro <roteiro.json>] [--fluxo <fluxo.json>] [--modelo <pull.json>] [--servicos <lista.json>] [--confirmar]';
      if (!pos[0] || pos.length > 1) return falha(uso);
      for (const k of ['roteiro', 'fluxo', 'modelo', 'servicos']) if (o[k] === true) return falha(`--${k} precisa de um valor\n${uso}`);
      const M = require('./migrar');
      let plano;
      try {
        plano = await M.migrar(pos[0], { roteiro: o.roteiro, fluxo: o.fluxo, modelo: o.modelo, servicos: typeof o.servicos === 'string' ? path.resolve(o.servicos) : undefined });
      } catch (e) { return falha(e.message); }
      let gravados = null;
      if (o.confirmar && plano.mudou && plano.ok) {
        try { gravados = M.gravarMigracao(plano); } catch (e) { return falha(e.message); }
      }
      if (o.json) {
        json({
          mudou: plano.mudou, ok: plano.ok, gravado: !!gravados, gravados: gravados || [], conferencia: plano.conferencia, problemas: plano.problemas,
          arquivos: plano.arquivos.map((a) => ({ arquivo: a.arquivo, tipo: a.tipo, mudou: a.mudou, mudancas: a.mudancas, diff: M.diffTexto(a.antes, a.depois, { nome: a.arquivo }) })),
        });
        return plano.ok ? 0 : 1;
      }
      out(M.relatorioMigracao(plano, { relativo: (a) => path.relative(process.cwd(), a) || a, gravados }));
      return plano.ok ? 0 : 1;
    }

    case 'preparar-release': {
      const uso = 'uso: preparar-release <X.Y.Z | patch | minor | major> [--data dd/mm/aaaa] [--pasta vscode] [--confirmar]';
      for (const k of ['data', 'pasta']) if (o[k] === true) return falha(`--${k} precisa de um valor\n${uso}`);
      const REL = require('./release');
      const pasta = o.pasta ? path.resolve(o.pasta) : undefined;
      let plano; let gravados = null;
      try {
        if (pos.length !== 1) {
          const p = REL.proximasVersoes(pasta);
          return falha(`${uso}\nA última versão é a ${p.ultima}: patch dá ${p.patch}, minor dá ${p.minor}, major dá ${p.major}${p.escrita ? `; o CHANGELOG já diz ${p.escrita}` : ''}.`);
        }
        plano = REL.prepararRelease({ versao: pos[0], data: o.data, pasta });
        if (o.confirmar && plano.mudou && plano.ok) gravados = REL.gravarRelease(plano);
      } catch (e) { return falha(e.message); }
      if (o.json) {
        json({
          versao: plano.versao, tag: plano.tag, anterior: plano.anterior, data: plano.data,
          mudou: plano.mudou, ok: plano.ok, gravado: !!gravados, gravados: gravados || [], problemas: plano.problemas,
          arquivos: plano.arquivos.map((a) => ({ arquivo: a.arquivo, mudou: a.mudou, mudancas: a.mudancas, diff: REL.diffDoArquivo(a) })),
        });
      } else out(REL.relatorioRelease(plano, { relativo: (a) => path.relative(process.cwd(), a) || a, gravados }));
      return plano.ok ? 0 : 1;
    }

    case 'biblioteca': {
      const B = require('./biblioteca');
      if (pos[0] === 'nova') {
        if (!pos[1]) return falha('uso: biblioteca nova <chave> [--pasta biblioteca] [--entradas a,b] [--descricao <texto>] [--v2]');
        let r;
        try {
          r = B.novaFuncao(typeof o.pasta === 'string' ? o.pasta : 'biblioteca', {
            chave: pos[1], descricao: typeof o.descricao === 'string' ? o.descricao : undefined,
            entradas: typeof o.entradas === 'string' ? o.entradas.split(',') : [], v2: o.v2 === true ? true : undefined,
          });
        } catch (e) { return falha(e.message); }
        if (o.json) { json(r); return 0; }
        out(`Função "${r.funcao.chave}" criada: ${r.arquivo}`);
        out(`Escreva o código no .js e confira com: blipflow biblioteca conferir ${r.pasta}`);
        return 0;
      }
      if (pos[0] !== 'conferir') return falha('uso: biblioteca conferir [<pasta>] | biblioteca nova <chave> [--pasta biblioteca] [--entradas a,b] [--descricao <texto>] [--v2]');
      const r = B.conferirBiblioteca(pos[1] || 'biblioteca');
      if (o.json) { json(r); return r.erros ? 1 : 0; }
      out(B.relatorioBiblioteca(r));
      return r.erros ? 1 : 0;
    }

    case 'demanda': {
      if (pos[0] === 'novo') {
        if (!pos[1]) return falha('uso: demanda novo <número> [--destino <pasta>]');
        const r = novaDemanda(pos[1], { destino: typeof o.destino === 'string' ? o.destino : 'demandas' });
        if (o.json) { json(r); return 0; }
        out(`Pasta criada: ${r.pasta}`); r.arquivos.forEach((a) => out(`  ${a}`));
        out(`\nPreencha requisitos.json e demanda.json e confira com: blipflow demanda check ${r.pasta}`); return 0;
      }
      if (pos[0] !== 'check' || (!pos[1] && !o.todas) || (pos[1] && o.todas)) return falha('uso: demanda check <pasta> [--estrito] [--github] | demanda check --todas [demandas] [--estrito] [--github] | demanda novo <número> [--destino <pasta>]');
      if (o.json && o.github) return falha('use --json ou --github, não os dois');
      const codigo = (r) => (r.erros || (o.estrito && r.pendencias) ? 1 : 0);
      const anotar = (demandas) => { if (o.github) CD.anotacoesGithub(demandas, { estrito: !!o.estrito }).forEach((l) => out(l)); };
      if (o.todas) {
        let r;
        try { r = await CD.checarTodas(o.todas === true ? undefined : o.todas); } catch (e) { return falha(e.message); }
        if (o.json) { json(r); return codigo(r); }
        out(CD.relatorioTodas(r, { estrito: !!o.estrito }));
        anotar(r.demandas);
        return codigo(r);
      }
      const itens = await checarDemanda(pos[1]);
      const n = CD.contar(itens);
      if (o.json) { json({ pasta: pos[1], itens, ...n }); return codigo(n); }
      itens.forEach((i) => out(CD.linhaDoItem(i)));
      out(`\n${CD.totais(n)}`);
      anotar([{ pasta: pos[1], itens }]);
      return codigo(n);
    }

    case 'comparar-bots': {
      const CB = require('./comparar-bots');
      const uso = 'uso: comparar-bots <origem> <destino> [--tipo publicado|rascunho] [--equivalencias <arq.json>] [--roteador-origem <bot>] [--roteador-destino <bot>] [--md [--out <arq.md>] [--titulo <texto>]] [--json]';
      for (const k of ['tipo', 'equivalencias', 'roteador-origem', 'roteador-destino', 'out', 'titulo']) if (o[k] === true) return falha(`--${k} precisa de um valor\n${uso}`);
      if (pos.length !== 2) return falha(uso);
      if ((o.out !== undefined || o.titulo !== undefined) && !o.md) return falha('--out e --titulo só valem junto com --md');
      if (o.json && o.md) return falha('use --json ou --md, não os dois');
      const lado = (nome, roteador) => { const { bot, client } = clienteDoBot(nome); return { nome, bot, client, roteador: roteadorDoBot(roteador || bot.roteador) }; };
      const arq = o.equivalencias || (fs.existsSync(CB.ARQUIVO_EQUIVALENCIAS) ? CB.ARQUIVO_EQUIVALENCIAS : null);
      const r = await CB.compararBots({
        origem: lado(pos[0], o['roteador-origem']), destino: lado(pos[1], o['roteador-destino']),
        tipo: o.tipo || 'publicado', equivalencias: arq ? CB.lerEquivalencias(arq) : [],
      });
      const codigo = r.falhas.length ? 2 : r.iguais ? 0 : 1;
      if (o.json) { json(r); return codigo; }
      const texto = CB.relatorioComparacaoDeBots(r) + (arq ? `\nEquivalências: ${arq}` : '');
      if (!o.md) { out(texto); return codigo; }
      const md = CB.relatorioComparacaoDeBotsMd(r, { titulo: o.titulo });
      if (!o.out) { process.stdout.write(md); return codigo; }
      if (path.dirname(o.out) !== '.') fs.mkdirSync(path.dirname(o.out), { recursive: true });
      fs.writeFileSync(o.out, md, 'utf8');
      out(`Relatório gravado em ${o.out}`);
      out(texto); return codigo;
    }

    case 'pacote': {
      const PAC = require('./pacote');
      const uso = 'uso: pacote montar [<pasta da demanda>] --fluxo <novo.json> [--base <pull publicado>] [--acoes-globais <arq>] [--base-acoes-globais <arq>] [--recursos <pasta>] [--roteiro <roteiro.json>] [--bot <bot>] [--out <pasta>] [--aceitar-erros] | pacote conferir <pacote> [<bot>] [--tipo publicado|rascunho] [--roteador <bot>]';
      const comValor = ['fluxo', 'base', 'acoes-globais', 'base-acoes-globais', 'recursos', 'roteiro', 'bot', 'out', 'tipo', 'roteador'];
      for (const k of comValor) if (o[k] === true) return falha(`--${k} precisa de um valor\n${uso}`);
      if (pos[0] === 'montar') {
        if (!o.fluxo || pos.length > 2) return falha(uso);
        let bot = null;
        if (o.bot) {
          const { bots } = config.carregar();
          if (!bots[o.bot]) return falha(`bot "${o.bot}" não está em bots.json (cadastrados: ${Object.keys(bots).join(', ') || 'nenhum'})`);
          bot = { nome: o.bot, id: bots[o.bot].id, ambiente: bots[o.bot].ambiente, roteador: bots[o.bot].roteador || null };
        }
        const r = await PAC.montarPacote({
          demanda: pos[1] || null, fluxo: o.fluxo, base: o.base, acoesGlobais: o['acoes-globais'], baseAcoesGlobais: o['base-acoes-globais'],
          recursos: o.recursos, roteiros: o.roteiro || [], bot, out: o.out, aceitarErros: !!o['aceitar-erros'],
        });
        if (o.json) json(r); else out(PAC.relatorioPacote(r));
        return r.gravado ? 0 : 1;
      }
      if (pos[0] !== 'conferir' || !pos[1] || pos.length > 3) return falha(uso);
      const tipo = o.tipo || 'publicado';
      if (!['rascunho', 'publicado'].includes(tipo)) return falha(`--tipo deve ser publicado ou rascunho (veio "${tipo}")`);
      const alvo = pos[2] ? clienteDoBot(pos[2]) : {};
      const r = await PAC.conferirPacote({ pasta: pos[1], nome: pos[2] || null, bot: alvo.bot, client: alvo.client, tipo, roteador: alvo.bot ? roteadorDoBot(o.roteador || alvo.bot.roteador) : null });
      if (o.json) json(r); else out(PAC.relatorioConferirPacote(r));
      return r.ok ? 0 : 1;
    }

    case 'doctor': {
      const r = await diagnosticar({ nome: pos[0] || null, offline: !!o.offline });
      if (o.json) json(r); else out(relatorioDoctor(r));
      return r.erros ? 1 : 0;
    }

    case 'pull': {
      if (!pos[0]) return falha('uso: pull <bot> [--tipo rascunho|publicado] [--parte ...] [--out arq]');
      // Valores fora da lista não podem cair no padrão: "--tipo publicada" baixava o rascunho em silêncio.
      const tipo = o.tipo || 'rascunho';
      if (!['rascunho', 'publicado'].includes(tipo)) return falha(`--tipo deve ser rascunho ou publicado (veio "${tipo}")`);
      const parte = o.parte || 'fluxo';
      if (!Object.prototype.hasOwnProperty.call(PARTES, parte)) return falha(`--parte deve ser ${Object.keys(PARTES).join(', ')} (veio "${parte}")`);
      const { bot, client } = clienteDoBot(pos[0]);
      const { dados } = await api.baixarParte({ client, tipo, parte });
      const arq = o.out || path.join('fluxos-baixados', api.nomeDoPull({ bot, parte, tipo }));
      fs.mkdirSync(path.dirname(arq), { recursive: true });
      fs.writeFileSync(arq, JSON.stringify(dados, null, 2), 'utf8');
      const desfeito = tipo === 'rascunho' ? desfeitoDesdeOPush({ bot, parte, atual: dados }) : null;
      // O registro serve para a extensão mostrar se o rascunho mudou depois; sem ele o pull vale do mesmo jeito.
      if (tipo === 'rascunho' && parte === 'fluxo') {
        try { UP.registrarPull({ bot, parte, dados }); } catch (e) { console.error(`! o registro do pull não foi gravado em backups/: ${e.message}`); }
      }
      if (o.json) { json({ arquivo: arq, bot: bot.id, tipo, parte, itens: Object.keys(dados).length, ...(desfeito ? { ultimoPushDesfeito: { data: desfeito.registro.data, desfeitas: desfeito.desfeitas.length } } : {}) }); return 0; }
      out(`salvo em ${arq} (${Object.keys(dados).length} itens no primeiro nível)`);
      if (desfeito) out(`\n! ${desfeito.desfeitas.length} mudança(s) do push de ${desfeito.registro.data} voltaram ao que eram antes dele: uma aba do Builder aberta antes do push provavelmente salvou por cima. Detalhes: blipflow conferir-push ${pos[0]}${parte === 'fluxo' ? '' : ` --parte ${parte}`}`);
      return 0;
    }

    case 'backup': {
      if (o.verificar) {
        const pasta = typeof o.verificar === 'string' ? o.verificar : pos[0];
        if (!pasta) return falha('uso: backup --verificar <pasta do backup>');
        const r = verificarBackup(pasta);
        if (o.json) { json(r); return r.erros ? 1 : 0; }
        const sim = { ok: '✓', erro: '✗', info: '·' };
        out(`Backup de ${r.manifesto.bot || r.manifesto.id} (${r.manifesto.id}) de ${r.manifesto.data}`);
        r.itens.forEach((i) => out(`  ${sim[i.nivel]} ${i.texto}`));
        out(`\n${r.itens.filter((i) => i.nivel === 'ok').length} arquivo(s) conferem · ${r.erros} erro(s)`);
        return r.erros ? 1 : 0;
      }
      if (!pos[0]) return falha('uso: backup <bot> [--out <pasta>] [--sem-recursos] | backup --verificar <pasta>');
      if (o.out === true) return falha('--out precisa de uma pasta');
      const { bot, client } = clienteDoBot(pos[0]);
      const r = await fazerBackup({ client, bot, nome: pos[0], pasta: o.out, semRecursos: !!o['sem-recursos'] });
      if (o.json) json(r); else out(relatorioBackup(r));
      return 0;
    }

    case 'recursos': {
      const [sub, nomeBot, ...resto] = pos;
      const uso = 'uso: recursos listar <bot> [--detalhes] | recursos pull <bot> [<nome>...] [--out <pasta>] | recursos push <bot> <pasta> [<nome>...] [--confirmar] [--sobrescrever]';
      if (!['listar', 'pull', 'push'].includes(sub) || !nomeBot) return falha(uso);
      if (o.out === true) return falha('--out precisa de uma pasta');

      if (sub === 'listar') {
        const { bot, client } = clienteDoBot(nomeBot);
        const nomes = await R.listarNomes(client);
        if (o.json) {
          const recursos = [];
          for (const n of nomes) {
            if (!o.detalhes) { recursos.push({ nome: n }); continue; }
            const r = await R.lerUm(client, n);
            recursos.push({ nome: n, tipo: r.tipo, bytes: R.bytes(r.valor) });
          }
          json({ bot: bot.id, recursos }); return 0;
        }
        if (!o.detalhes) nomes.forEach((n) => out(n));
        else {
          for (const n of nomes) {
            const r = await R.lerUm(client, n);
            out(`${n}  ${r.tipo}  ${R.bytes(r.valor)} bytes`);
          }
        }
        out(`${nomes.length} Recurso(s) em ${nomeBot} (${bot.id})`); return 0;
      }

      if (sub === 'pull') {
        const { bot, client } = clienteDoBot(nomeBot);
        const r = await R.baixarRecursos({ client, bot, nome: nomeBot, nomes: resto, pasta: o.out });
        const m = r.manifesto;
        if (o.json) { json(r); return m.pulados.length ? 1 : 0; }
        m.recursos.forEach((x) => out(`  ✓ ${x.arquivo}  ${x.tipo}, ${x.bytes} bytes`));
        m.pulados.forEach((x) => out(`  ! ${x.nome} não foi baixado: ${x.motivo}`));
        out(`${m.recursos.length} Recurso(s) salvos em ${r.pasta}, com ${R.MANIFESTO}${resto.length ? '' : ` (o bot tem ${m.totalNoBot})`}.`);
        return m.pulados.length ? 1 : 0;
      }

      // push
      const [pasta, ...nomes] = resto;
      if (!pasta) return falha(uso);
      const { bot, client } = clienteDoBot(nomeBot, { escrita: !!o.confirmar });
      const recusa = await travaDeAmbiente(nomeBot, bot, o, terminal);
      if (recusa) return falha(recusa);
      const r = await R.enviarRecursos({ client, bot, nome: nomeBot, pasta, nomes, confirmar: !!o.confirmar, sobrescrever: !!o.sobrescrever });
      if (o.json) { json(r); return 0; }
      out(R.relatorioEnvio(r.plano));
      if (r.gravado) out(`\nRecursos gravados e conferidos.${r.backup ? ` Valores anteriores em ${r.backup}` : ''}`);
      else if (!r.plano.aGravar.length) out('\nNada a enviar: a pasta é igual ao bot.');
      else {
        const aviso = r.plano.semConferencia.length ? ` Com --confirmar, ${r.plano.semConferencia.length} Recurso(s) marcados com ! só são gravados junto com --sobrescrever.` : '';
        out(`\nSimulação: nada foi gravado. Use --confirmar para gravar.${aviso}${avisoNaSimulacao(nomeBot, bot, o)}`);
      }
      return 0;
    }

    case 'push': {
      const parte = o.parte === undefined ? 'fluxo' : o.parte;
      if (!Object.prototype.hasOwnProperty.call(PARTES, parte)) return falha(`--parte deve ser fluxo ou acoes-globais (veio "${parte === true ? '' : parte}")`);
      if (parte === 'configuracao') return falha('push --parte configuracao ainda não existe: o push envia fluxo e acoes-globais');
      if (parte === 'acoes-globais') {
        if (!pos[0] || !pos[1] || typeof o.base !== 'string') return falha('uso: push <bot> <acoes.json> --parte acoes-globais --base <arquivo do pull> [--confirmar] [--aceitar-rascunho] [--sobrescrever] [--aceitar-erros]');
        const novo = AG.lerAcoesGlobais(pos[1]);
        const base = AG.lerAcoesGlobais(o.base);
        const { bot, client } = clienteDoBot(pos[0], { escrita: !!o.confirmar });
        const recusa = await travaDeAmbiente(pos[0], bot, o, terminal);
        if (recusa) return falha(recusa);
        const r = await AG.enviarAcoesGlobais({
          client, bot, novo: novo.valor, base: base.valor, confirmar: !!o.confirmar,
          sobrescrever: !!o.sobrescrever, aceitarRascunho: !!o['aceitar-rascunho'], aceitarErros: !!o['aceitar-erros'],
        });
        if (o.json) { json({ ...semSegredos(r), doEnvelope: novo.doEnvelope, desfazer: r.gravado ? AG.comandoDesfazer({ nome: pos[0], backup: r.backup }) : null }); return 0; }
        if (novo.doEnvelope) out(`(usando o globalActions de ${pos[1]})`);
        out(AG.relatorioAcoesGlobais(r.plano));
        if (r.gravado) {
          out(`\nAções globais gravadas no rascunho e conferidas.${r.backup ? ` Valores anteriores em ${r.backup}` : ''}\nPublique pelo Builder, depois de conferir.\n${AVISO_ABA(pos[0], ' --parte acoes-globais')}`);
          const desfazer = AG.comandoDesfazer({ nome: pos[0], backup: r.backup });
          if (desfazer) out(`Para desfazer: ${desfazer}${SO_MOSTRA}`);
        } else if (r.plano.igual) out('\nNada a enviar: o arquivo é igual às ações globais do rascunho do bot.');
        else {
          const exige = [r.plano.semConferencia && '--sobrescrever', r.plano.rascunhoNaoPublicado && '--aceitar-rascunho'].filter(Boolean);
          const aviso = exige.length ? ` Pelos avisos com !, o --confirmar só grava junto com ${exige.join(' e ')}.` : '';
          out(`\nSimulação: nada foi gravado. Use --confirmar para gravar no rascunho.${aviso}${avisoNaSimulacao(pos[0], bot, o)}`);
        }
        return 0;
      }
      if (!pos[0] || !pos[1] || typeof o.base !== 'string') return falha('uso: push <bot> <fluxo.json> --base <arquivo do pull> [--roteador <bot>] [--confirmar] [--aceitar-rascunho] [--aceitar-erros]');
      if (o.roteador === true) return falha('--roteador precisa do nome de um bot do bots.json');
      const { bot, client } = clienteDoBot(pos[0], { escrita: !!o.confirmar });
      const recusa = await travaDeAmbiente(pos[0], bot, o, terminal);
      if (recusa) return falha(recusa);
      const r = await enviarRascunho({
        client, bot, novo: F.lerFluxo(pos[1]).fluxo, base: F.lerFluxo(o.base).fluxo,
        contexto: api.contextoDoFluxo(pos[1]), roteador: roteadorDoBot(o.roteador || bot.roteador),
        aceitarRascunho: !!o['aceitar-rascunho'], aceitarErros: !!o['aceitar-erros'], confirmar: !!o.confirmar,
      });
      if (o.json) { json(r); return !r.gravado && r.conferencia.novos.length && !o['aceitar-erros'] ? 1 : 0; }
      out(relatorioDiff(r.plano));
      out(`\n${relatorioConferencia(r.conferencia)}`);
      const nomes = api.relatorioNomes(r.nomes);
      if (nomes) out(`\n${nomes}`);
      const errosNovos = r.conferencia.novos.length;
      if (errosNovos && o['aceitar-erros']) out('  (--aceitar-erros: os erros novos não impedem a gravação)');
      if (r.gravado) { out(`\nRascunho gravado e conferido. Backup: ${r.backup}\nPublique pelo Builder, depois de conferir.\n${AVISO_ABA(pos[0], '')}\nPara desfazer: blipflow desfazer-push ${entreAspas(pos[0])} --confirmar${SO_MOSTRA}`); return 0; }
      if (errosNovos && !o['aceitar-erros']) {
        out('\nSimulação: nada foi gravado. Pelos erros novos (✗) acima, o --confirmar recusa o envio: corrija o fluxo ou, se for intencional, use também --aceitar-erros.');
        return 1;
      }
      out(`\nSimulação: nada foi gravado. Use --confirmar para gravar no rascunho.${avisoNaSimulacao(pos[0], bot, o)}`);
      return 0;
    }

    case 'conferir-push': {
      const uso = 'uso: conferir-push <bot> [--parte fluxo|acoes-globais] [--vigiar [<minutos>]] [--intervalo <segundos>] [--pasta backups]';
      if (!pos[0]) return falha(uso);
      const parte = o.parte === undefined ? 'fluxo' : o.parte;
      if (!UP.PARTES_DO_PUSH.includes(parte)) return falha(`--parte deve ser fluxo ou acoes-globais (veio "${parte === true ? '' : parte}")`);
      if (o.pasta === true) return falha('--pasta precisa de uma pasta');
      const numero = (v, padrao, nome) => {
        if (v === undefined || v === true) return padrao;
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) throw Object.assign(new Error(`${nome} deve ser um número maior que zero (veio "${v}")`), { uso: true });
        return n;
      };
      let minutos; let intervalo;
      try { minutos = o.vigiar ? numero(o.vigiar, 10, '--vigiar') : 0; intervalo = numero(o.intervalo, 30, '--intervalo'); } catch (e) { return falha(e.message); }
      if (o.intervalo !== undefined && !o.vigiar) return falha('--intervalo só vale junto com --vigiar');
      const { bot, client } = clienteDoBot(pos[0]);
      const pasta = o.pasta || 'backups';
      let c;
      if (minutos) {
        if (!o.json) out(`Vigiando o rascunho de ${pos[0]} por ${minutos} min, relendo a cada ${intervalo} s (Ctrl+C para parar)…`);
        c = await UP.vigiarUltimoPush({ client, bot, parte, pasta, minutos, intervaloMs: intervalo * 1000 });
      } else c = await UP.conferirUltimoPush({ client, bot, parte, pasta });
      if (o.json) { const { atual, ...resto } = c; json(resto); } else {
        out(UP.relatorioUltimoPush(c, { nome: pos[0] }));
        if (c.prazoEsgotado) out(`(${c.vezes} leitura(s) em ${minutos} min, sem mudança)`);
      }
      return c.estado === 'confere' ? 0 : 1;
    }

    case 'desfazer-push': {
      const uso = 'uso: desfazer-push <bot> [--parte fluxo|acoes-globais] [--pasta backups] [--confirmar]';
      if (!pos[0] || pos.length > 1) return falha(uso);
      const parte = o.parte === undefined ? 'fluxo' : o.parte;
      if (!UP.PARTES_DO_PUSH.includes(parte)) return falha(`--parte deve ser fluxo ou acoes-globais (veio "${parte === true ? '' : parte}")`);
      if (o.pasta === true) return falha('--pasta precisa de uma pasta');
      const { bot, client } = clienteDoBot(pos[0], { escrita: !!o.confirmar });
      const recusa = await travaDeAmbiente(pos[0], bot, o, terminal);
      if (recusa) return falha(recusa);
      const r = await DP.desfazerPush({ client, bot, parte, pasta: o.pasta || 'backups', confirmar: !!o.confirmar });
      const codigo = ['pronto', 'ja-desfeito'].includes(r.estado) ? 0 : 1;
      if (o.json) { json(semSegredos(r)); return codigo; }
      out(DP.relatorioDesfazer(r, { nome: pos[0] }));
      if (r.gravado) out(`Publique pelo Builder, depois de conferir.\n${AVISO_ABA(pos[0], parte === 'fluxo' ? '' : ` --parte ${parte}`)}`);
      else if (r.estado === 'pronto') out(`Use --confirmar para gravar no rascunho.${avisoNaSimulacao(pos[0], bot, o)}`);
      return codigo;
    }

    case 'card': {
      if (!pos[0]) return falha('uso: card <id>');
      const cfg = config.carregar();
      const ado = new Ado({ org: cfg.env.ADO_ORG || 'ORGANIZACAO', project: cfg.env.ADO_PROJECT || 'PROJETO', pat: cfg.env.ADO_PAT });
      out(imprimirArvore(await ado.arvore(Number(pos[0]))).join('\n')); return 0;
    }

    default: return falha(`comando desconhecido: ${cmd}\n\n${AJUDA}`);
  }
}

module.exports = { executar, opcoes };
