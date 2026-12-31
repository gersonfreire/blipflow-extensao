'use strict';
// pacote: junta numa pasta tudo o que vai para o bot num chamado, para quem publica, e depois confere se o
// que está no bot é igual ao pacote. O blipflow continua sem publicar e sem gravar em PRD: o pacote é para
// uma pessoa seguir. Montar não fala com o Blip; conferir só lê.
//
// A pasta:
//   ORDEM-DE-PUBLICACAO.md       o passo a passo
//   fluxo.json                   o fluxo (no formato do "Baixar fluxo" quando há ações globais)
//   acoes-globais.json e .md     as ações globais, e o que mudar nelas à mão (o "Carregar fluxo" não as traz)
//   recursos.md                  os nomes dos Recursos, nunca os valores
//   relatorio-de-mudancas.md, cenarios.md, pendencias.md
//   manifesto.json, SHA256SUMS   o SHA-256 de cada arquivo
//
// Valores que não podem circular: o valor de um Recurso não entra em arquivo nenhum (o manifesto guarda só
// o SHA-256 dele, para a conferência). Um valor de autorização escrito direto no fluxo está no fluxo.json,
// porque o bot precisa dele, mas sai trocado nos .md, que são os que vão para o card.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const F = require('./flow');
const D = require('./diff');
const AG = require('./acoes-globais');
const R = require('./recursos');
const C = require('./conversa');
const V = require('./variaveis');
const DEF = require('./definicoes');
const { conferirFluxo, errosDoFluxo } = require('./push');
const SF = require('./segredos-fluxo');
const { checarDemanda, ARQUIVO: DEMANDA } = require('./demanda');
const { medirCobertura, resumoCobertura } = require('./cobertura');
const { hashDe } = require('./ultimo-push');
const { nomeBucket } = require('./client');

const FORMATO = 1;
const MANIFESTO = 'manifesto.json';
const SOMAS = 'SHA256SUMS';
const ORDEM = 'ORDEM-DE-PUBLICACAO.md';
const VERSAO = require('../package.json').version;
const ESTADOS = { rascunho: 'working', publicado: 'published' };

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const carimbo = (d) => d.toISOString().replace(/[:.]/g, '-');
const lerJson = (arq) => JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, ''));
const entreAspas = (nome) => (/[\s"]/.test(nome) ? `"${nome}"` : nome);
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const umaLinha = (s) => String(s).replace(/\s*\r?\n\s*/g, ' ');
const esc = (s) => umaLinha(s).replace(/[\\`*_[\]<>|#~]/g, (c) => `\\${c}`);
const codigo = (s) => { const t = umaLinha(s); const c = '`'.repeat(Math.max(0, ...(t.match(/`+/g) || []).map((x) => x.length)) + 1); return c.length > 1 ? `${c} ${t} ${c}` : `${c}${t}${c}`; };
function cercado(texto, lingua) {
  const c = '`'.repeat(Math.max(2, ...(texto.match(/`+/g) || []).map((x) => x.length)) + 1);
  return [`${c}${lingua}`, texto, c];
}

// ---- valores que não vão para os .md ----

const CABECALHO_SIGILOSO = /authorization|token|api[-_]?key|secret|senha|password|cookie/i;
const NO_TEXTO = [
  /\b((?:Bearer|Basic|Key)\s+)([A-Za-z0-9+/=._~-]{16,})/g,
  /()\b(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*)/g,
  /([?&](?:access_token|api[-_]?key|apikey|token|sig|secret|password|senha)=)([^&\s"'{}]{6,})/gi,
];

// Cabeçalhos HTTP com um valor escrito direto, sem vir de Recurso ou variável: [{ bloco, acao, cabecalho, valor }].
function valoresFixos(fluxo, globais) {
  const achados = [];
  const donos = [...F.blocos(fluxo).map(([, b]) => [b.$title || b.id, b]), ...(globais ? [['Ações globais', globais]] : [])];
  for (const [bloco, b] of donos) {
    for (const a of [...(b.$enteringCustomActions || []), ...(b.$leavingCustomActions || [])]) {
      const headers = a && a.settings && a.settings.headers;
      if (!headers || typeof headers !== 'object') continue;
      for (const [cabecalho, valor] of Object.entries(headers)) {
        if (typeof valor !== 'string' || !CABECALHO_SIGILOSO.test(cabecalho)) continue;
        const fixo = valor.replace(/\{\{[^}]*\}\}/g, '').replace(/^\s*(Bearer|Basic|Key|Token)\s+/i, '').trim();
        if (fixo.length >= 4) achados.push({ bloco, acao: a.$title || a.type, cabecalho, valor: fixo });
      }
    }
  }
  return achados;
}

// Os textos dos Recursos que parecem código ou chave (sem espaço, 12 caracteres ou mais).
function textosDosRecursos(valor, saida = []) {
  if (typeof valor === 'string') { valor.split(/\s+/).filter((x) => x.length >= 12).forEach((x) => { if (!/\s/.test(valor.trim()) || /^(Bearer|Basic|Key|Token)\s+\S+$/i.test(valor.trim())) saida.push(x); }); } else if (valor && typeof valor === 'object') Object.values(valor).forEach((x) => textosDosRecursos(x, saida));
  return saida;
}

// Troca cada valor por "(valor omitido N)": o mesmo valor tem sempre o mesmo número, então uma troca de
// chave continua aparecendo no relatório de mudanças.
function criarMascara(valores) {
  const numeros = new Map();
  const marca = (v) => { if (!numeros.has(v)) numeros.set(v, numeros.size + 1); return `(valor omitido ${numeros.get(v)})`; };
  const lista = [...new Set(valores)].filter(Boolean).sort((a, b) => b.length - a.length);
  const texto = (t) => {
    let s = String(t);
    for (const v of lista) if (s.includes(v)) s = s.split(v).join(marca(v));
    for (const re of NO_TEXTO) s = s.replace(re, (_, antes, v) => `${antes}${marca(v)}`);
    return s;
  };
  const objeto = (v) => {
    if (typeof v === 'string') return texto(v);
    if (Array.isArray(v)) return v.map(objeto);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, objeto(x)]));
    return v;
  };
  return { texto, objeto };
}

// ---- o que entra ----

const recursosUsados = (fluxo, globais) => [...new Set(V.usosDoFluxo(fluxo, { globais }).usos
  .filter((u) => u.origem === 'recurso' && !u.copia).map((u) => u.nome.replace(/^resource\./, '')))].sort((a, b) => a.localeCompare(b));

function abrirFluxo(arquivo, opcao) {
  let lido;
  try { lido = F.lerFluxo(arquivo); } catch (e) { throw new Error(`${opcao} ${arquivo}: ${e.code === 'ENOENT' ? 'o arquivo não existe' : e.message}`); }
  if (!lido.fluxo || typeof lido.fluxo !== 'object' || F.ehBloco(lido.fluxo) || !F.blocos(lido.fluxo).length) throw new Error(`${opcao} ${arquivo} não parece um fluxo do Builder (nenhum bloco)`);
  return lido;
}

// Os roteiros do demanda.json que são deste fluxo, e os que são de outro (esses só o demanda check roda).
function roteirosDaDemanda(pasta, dem, arqFluxo) {
  const doFluxo = []; const deOutro = [];
  for (const c of dem.conversas || []) {
    if (!c || typeof c.roteiro !== 'string') continue;
    const arquivo = path.resolve(pasta, c.roteiro);
    let fluxo = typeof c.fluxo === 'string' ? path.resolve(pasta, c.fluxo) : null;
    if (!fluxo) { try { const r = lerJson(arquivo); fluxo = typeof r.fluxo === 'string' ? path.resolve(path.dirname(arquivo), r.fluxo) : null; } catch { /* o demanda check acusa */ } }
    let mesmo = fluxo !== null && path.relative(fluxo, path.resolve(arqFluxo)) === '';
    if (!mesmo && fluxo && fs.existsSync(fluxo)) { try { mesmo = F.igual(F.lerFluxo(fluxo).fluxo, F.lerFluxo(arqFluxo).fluxo); } catch { mesmo = false; } }
    (mesmo ? doFluxo : deOutro).push({ arquivo, roteiro: c.roteiro, pendente: c.nivel === 'pendente' });
  }
  return { doFluxo, deOutro };
}

// As pendências do demanda check sem o motivo entre parênteses, que cita valores dos Recursos.
function pendenciasDoCheck(itens, dem) {
  const rotulos = (dem.recursos || []).map((c, i) => [c && c.nivel, (c && c.descricao) || `recursos[${i}]`]).filter(([n]) => n === 'pendente').map(([, r]) => r);
  return itens.filter((i) => i.nivel === 'pendente' && !i.texto.startsWith('conversa ')).map((i) => {
    const r = rotulos.find((x) => i.texto.startsWith(`${x} (`));
    return r ? `${r} (o que falta aparece no "demanda check")` : i.texto;
  });
}

const lerGlobais = (arquivo) => (arquivo ? AG.lerAcoesGlobais(arquivo).valor : null);

// ---- os documentos ----

const ESPERADO = [
  ['caminho', (v) => `passa por ${v.map((x) => `"${x}"`).join(' → ')}`],
  ['passaPor', (v) => `passa por ${v.map((x) => `"${x}"`).join(', ')}`],
  ['naoPassaPor', (v) => `não passa por ${v.map((x) => `"${x}"`).join(', ')}`],
  ['mensagens', (v) => `o bot envia: ${v.map((x) => `"${x}"`).join('; ')}`],
  ['semMensagens', (v) => `o bot não envia: ${v.map((x) => `"${x}"`).join('; ')}`],
  ['terminaEm', (v) => `termina em "${v}"`],
  ['redirecionaPara', (v) => `redireciona para "${v}"`],
  ['variaveis', (v) => `variáveis (só no Builder ou no simulador): ${Object.entries(v).map(([k, x]) => `${k} = ${x === null ? 'sem valor' : JSON.stringify(x)}`).join('; ')}`],
];

function docCenarios({ titulo, conversas, cobertura }) {
  const l = [`# Cenários: ${esc(titulo)}`, ''];
  if (!conversas.length) { l.push('Nenhum roteiro de conversa rodou com o fluxo deste pacote.'); return l.join('\n') + '\n'; }
  const todos = conversas.flatMap((c) => c.cenarios);
  l.push(`${todos.filter((c) => c.ok).length} de ${plural(todos.length, 'cenário passou', 'cenários passaram')} no simulador, com o fluxo deste pacote. O simulador não é o Blip: depois de publicar, repita aqui os que importam numa conversa de verdade.`, '', resumoCobertura(cobertura));
  for (const c of conversas) {
    l.push('', `## ${esc(c.nome)}`);
    if (c.http) l.push('', 'As respostas das APIs neste roteiro são inventadas. No bot, elas dependem do serviço de verdade.');
    if (c.variaveis.length) l.push('', `O roteiro começa com ${c.variaveis.length === 1 ? 'esta variável preenchida' : 'estas variáveis preenchidas'}: ${c.variaveis.map(codigo).join(', ')}.`);
    c.cenarios.forEach((x, i) => {
      l.push('', `### ${i + 1}. ${esc(x.nome)}`, '', `- [ ] No simulador: ${x.ok ? 'passou' : c.pendente ? 'pendente (o esperado ainda não acontece)' : '**falhou**'}`);
      l.push(`- Envie, nesta ordem: ${x.respostas.map(codigo).join(', ') || '(nada)'}`);
      for (const [k, texto] of ESPERADO) if (x.esperado[k] !== undefined && x.esperado[k] !== null) l.push(`- Espere: ${esc(texto(x.esperado[k]))}`);
    });
  }
  return l.join('\n') + '\n';
}

function docRecursos({ titulo, recursos, semMudanca, jaNoBot, temBase, onde }) {
  const l = [`# Recursos: ${esc(titulo)}`, '', `Só os nomes: um Recurso pode guardar uma chave, e **nenhum valor está neste pacote**. Peça os valores a quem montou o pacote. Eles entram ${onde}.`];
  const tabela = (nome, texto, lista) => {
    if (!lista.length) return;
    l.push('', `## ${nome}`, '', texto, '', '| Recurso | Tipo | O fluxo usa |', '|---|---|---|');
    lista.forEach((r) => l.push(`| ${codigo(r.nome)} | ${r.tipo === 'application/json' ? 'JSON' : 'texto'} | ${r.usado ? 'sim' : 'não'} |`));
  };
  if (!recursos.length) l.push('', 'Nenhum Recurso para criar ou alterar neste chamado.');
  tabela('Pôr antes do fluxo', temBase ? 'O fluxo de hoje não lê estes Recursos, então pô-los antes não muda nada para quem já está conversando.' : 'Sem o fluxo de hoje para comparar (--base), não dá para saber se o bot já usa algum. Se usar, deixe-o para logo antes de publicar.', recursos.filter((r) => r.quando === 'antes'));
  tabela('Trocar logo antes de publicar', 'O fluxo de hoje **já lê** estes Recursos. Um Recurso não tem rascunho: o valor novo vale na hora, ainda com o fluxo antigo no ar. Confira antes que o valor que está no bot é o esperado, e guarde-o.', recursos.filter((r) => r.quando === 'junto'));
  if (jaNoBot.length || semMudanca.length) {
    l.push('', '## Já têm de estar no bot', '', 'O fluxo usa estes Recursos e o pacote não os muda. Se algum faltar, o script ou a mensagem que o lê falha.', '');
    [...new Set([...jaNoBot, ...semMudanca])].sort((a, b) => a.localeCompare(b)).forEach((n) => l.push(`- ${codigo(n)}`));
  }
  return l.join('\n') + '\n';
}

function docAcoesGlobais({ titulo, novas, antes }) {
  const l = [`# Ações globais: ${esc(titulo)}`, '', 'O "Carregar fluxo" do portal **não traz** as ações globais. Elas ficam no Builder em **Configurações → Ações globais** e valem para o bot inteiro.'];
  if (antes && F.igual(antes, novas)) { l.push('', 'São iguais às de antes: **não há nada a mudar nelas**.'); return l.join('\n') + '\n'; }
  const lista = AG.listaAcoes(novas);
  if (!lista) { l.push('', 'O formato não é o de ações de entrada e saída. Compare com o `acoes-globais.json`.'); return l.join('\n') + '\n'; }
  const c = antes ? AG.compararAcoes(antes, novas) : null;
  const estado = (x) => (!c ? null : c.adicionadas.includes(x) || c.adicionadas.some((y) => y.chave === x.chave) ? 'NOVA' : c.alteradas.some((y) => y.chave === x.chave) ? 'ALTERADA' : null);
  if (!antes) l.push('', 'Sem as ações globais de antes para comparar: a lista abaixo é o estado final completo.');
  else {
    l.push('', `Mudanças: ${plural(c.adicionadas.length, 'nova', 'novas')}, ${plural(c.alteradas.length, 'alterada', 'alteradas')}, ${plural(c.removidas.length, 'removida', 'removidas')}. As outras ficam como estão, na ordem abaixo.`);
    if (c.removidas.length) { l.push('', '## Remover', ''); c.removidas.forEach((x) => l.push(`- ${x.onde}: ${esc(x.titulo)}`)); }
  }
  for (const onde of ['entrada', 'saída']) {
    const daqui = lista.filter((x) => x.onde === onde);
    if (!daqui.length) continue;
    l.push('', `## Ações de ${onde}, na ordem final`);
    daqui.forEach((x, i) => {
      const e = estado(x);
      l.push('', `### ${i + 1}. ${esc(x.titulo)}${e ? ` (${e})` : ''}`);
      if (antes && !e) { l.push('', 'Sem mudança.'); return; }
      const a = x.acao || {};
      l.push('', `Tipo: ${codigo(a.type || '?')}`);
      if ((a.conditions || []).length) l.push('', `Condições: ${codigo(F.descreverCondicoes(a.conditions))}`);
      const { source, ...resto } = a.settings || {};
      l.push('', ...cercado(JSON.stringify(resto, null, 2), 'json'));
      if (typeof source === 'string') l.push('', 'Código:', '', ...cercado(source, 'js'));
    });
  }
  const outros = antes ? D.caminhos(antes, novas).filter((x) => !/^\$(entering|leaving)CustomActions/.test(x)) : [];
  if (outros.length) l.push('', `Também mudam campos fora das ações: ${outros.map(codigo).join(', ')}. Compare com o \`acoes-globais.json\`.`);
  return l.join('\n') + '\n';
}

function docMudancas({ titulo, novo, base, nomeBase }) {
  if (base) {
    return D.relatorioDiffMd(D.diffFluxos(base, novo), { antes: nomeBase, depois: 'fluxo.json', blocosAntes: F.blocos(base).length, blocosDepois: F.blocos(novo).length, titulo: `Mudanças no fluxo: ${titulo}` }).replace(/^## /, '# ');
  }
  const l = [`# Mudanças no fluxo: ${esc(titulo)}`, '', `Sem o fluxo de antes para comparar (--base). O \`fluxo.json\` tem ${plural(F.blocos(novo).length, 'bloco', 'blocos')}:`, ''];
  F.blocos(novo).forEach(([, b]) => l.push(`- ${esc(b.$title || b.id)}`));
  return l.join('\n') + '\n';
}

function docPendencias({ titulo, aceitos, pendencias }) {
  const l = [`# Pendências: ${esc(titulo)}`, ''];
  if (!aceitos.length && !pendencias.length) { l.push('Nenhuma.'); return l.join('\n') + '\n'; }
  if (aceitos.length) {
    l.push('## Erros aceitos por quem montou o pacote', '', 'O pacote foi montado com `--aceitar-erros`. Combine com quem montou antes de publicar.', '');
    aceitos.forEach((t) => l.push(`- [ ] ${esc(t)}`));
    if (pendencias.length) l.push('');
  }
  if (pendencias.length) { l.push('## Para decidir ou conferir antes de publicar', ''); pendencias.forEach((t) => l.push(`- [ ] ${esc(t)}`)); }
  return l.join('\n') + '\n';
}

// O passo a passo. A ordem vem do que se sabe do Blip: um Recurso vale na hora (não tem rascunho), o
// "Carregar fluxo" não traz as ações globais, e publicar leva o fluxo e as ações globais juntos.
function docOrdem(p) {
  const { titulo, bot, data, arquivos, recursos, globais, globaisMudam, temBase, nPend, nAceitos, nCenarios, fluxoMuda } = p;
  const nome = bot ? entreAspas(bot.nome) : '<bot>';
  const comRecursos = bot && bot.roteador ? entreAspas(bot.roteador) : nome;
  const porCodigo = !!bot && ['dev', 'hmg'].includes(bot.ambiente);
  const antes = recursos.filter((r) => r.quando === 'antes'); const junto = recursos.filter((r) => r.quando === 'junto');
  const l = [`# Ordem de publicação: ${esc(titulo)}`, ''];
  l.push(`- Bot: ${bot ? `${esc(bot.nome)} (${codigo(bot.id)}, ${bot.ambiente})${bot.roteador ? `, com o roteador ${esc(bot.roteador)}` : ''}` : '(não informado; troque `<bot>` pelo nome dele no `bots.json`)'}`);
  l.push(`- Pacote de ${data}`, `- Pendências: ${nPend + nAceitos ? `**${nPend + nAceitos}**, em [pendencias.md](pendencias.md)` : 'nenhuma'}`);
  l.push('', porCodigo ? 'O `blipflow` grava só o rascunho e os Recursos. **Publicar é sempre pelo Builder.**' : 'Nada aqui é gravado pelo `blipflow`: ele nunca publica e nunca grava em produção. Os passos são no portal, e os comandos só leem.');
  l.push('', 'Nos comandos, `<pacote>` é esta pasta. Eles rodam na pasta que tem o `bots.json` e o `.env` com a chave do bot.');
  const passos = [];
  const passo = (nomeDoPasso, ...linhas) => passos.push([nomeDoPasso, linhas]);
  const confere = `blipflow pacote conferir <pacote> ${nome}`;

  passo('Antes de mexer',
    '- [ ] Os arquivos chegaram inteiros:', ...cercado('blipflow pacote conferir <pacote>', 'bash'),
    `- [ ] ${nPend + nAceitos ? `${nPend + nAceitos === 1 ? 'A pendência' : `As ${nPend + nAceitos} pendências`} de [pendencias.md](pendencias.md) ${nPend + nAceitos === 1 ? 'está resolvida ou foi aceita' : 'estão resolvidas ou foram aceitas'}.` : 'Não há pendências registradas.'}`,
    ...(temBase ? [`- [ ] Ninguém publicou outra coisa depois que o pacote foi montado. Os dois comandos têm de dizer que o fluxo **ainda é o de antes** (e sair com código 1, porque o pacote não está no bot):`, ...cercado(`${confere}\n${confere} --tipo rascunho`, 'bash'), '  Se um deles disser que o fluxo é diferente também do que havia antes, **pare**: alguém mexeu no bot, e o fluxo inteiro vai ser substituído.'] : ['- [ ] O pacote não tem o fluxo de antes para comparar. Confirme com a equipe que ninguém mudou o bot, porque o fluxo inteiro é substituído.']),
    '- [ ] Uma cópia do que está no ar, para voltar se precisar:', ...cercado(`blipflow backup ${nome}${bot && bot.roteador ? `\nblipflow backup ${comRecursos}` : ''}`, 'bash'),
    '- [ ] As outras abas do Builder deste bot estão fechadas. Uma aba antiga, ao salvar, desfaz o que você carregou.');

  const recursosPorCodigo = (lista, jaExistem) => [...cercado(`blipflow recursos push ${comRecursos} <pasta dos valores> ${lista.map((r) => r.nome).join(' ')}`, 'bash'), `Sem \`--confirmar\`, só simula. Leia a lista e repita com \`--confirmar\`${jaExistem ? ' (e `--sobrescrever`, se ele pedir). Os valores de antes ficam em `backups/`' : ''}.`];
  const ondeRec = bot && bot.roteador ? `no roteador ${esc(bot.roteador)} (ou no próprio bot, se for lá que ele guarda os dele)` : 'no bot que guarda os Recursos (o roteador, em bots com roteador)';
  if (antes.length) passo('Recursos novos', `Crie ${ondeRec}, em **Conteúdos → Recursos**, com os valores que você recebeu à parte ([recursos.md](recursos.md)):`, '', ...antes.map((r) => `- [ ] ${codigo(r.nome)} (${r.tipo === 'application/json' ? 'JSON' : 'texto'})`), ...(porCodigo ? ['', ...recursosPorCodigo(antes)] : []));

  if (!fluxoMuda) passo('Fluxo', 'O `fluxo.json` é igual ao de antes: não precisa carregar.');
  else if (porCodigo) passo('Fluxo no rascunho', ...cercado(`blipflow pull ${nome} --out antes.json\nblipflow push ${nome} <pacote>/fluxo.json --base antes.json`, 'bash'), 'Sem `--confirmar`, só simula. A lista tem de bater com o [relatorio-de-mudancas.md](relatorio-de-mudancas.md). Repita o `push` com `--confirmar` e recarregue o Builder (F5).');
  else passo('Fluxo no rascunho', '- [ ] No Builder, aba **Versões** → **Carregar fluxo** → `fluxo.json`.', '- [ ] O que mudou bate com o [relatorio-de-mudancas.md](relatorio-de-mudancas.md).');

  if (!globais) passo('Ações globais', 'Este pacote **não traz** ações globais, e o "Carregar fluxo" também não. Se o chamado mudou alguma, pare e peça um pacote com `--acoes-globais`.');
  else if (globaisMudam === false) passo('Ações globais', 'São iguais às de antes: nada a mudar. A conferência do próximo passo olha isso.');
  else if (porCodigo) passo('Ações globais no rascunho', 'O fluxo carregado não as traz.', ...cercado(`blipflow pull ${nome} --parte acoes-globais --out antes-globais.json\nblipflow push ${nome} <pacote>/acoes-globais.json --parte acoes-globais --base antes-globais.json`, 'bash'), 'Confira a lista com o [acoes-globais.md](acoes-globais.md) e repita o `push` com `--confirmar`.');
  else passo('Ações globais, à mão', '**O "Carregar fluxo" não as traz.** Sem este passo, o bot vai ao ar com as antigas.', '', '- [ ] No Builder, **Configurações → Ações globais**: faça o que está em [acoes-globais.md](acoes-globais.md).');

  passo('Conferir o rascunho', 'Antes de publicar, o rascunho tem de ser igual ao pacote:', ...cercado(`${confere} --tipo rascunho`, 'bash'),
    junto.length ? `O fluxo${globais ? ' e as ações globais têm' : ' tem'} de estar com ✓. Só os Recursos do passo seguinte ainda aparecem diferentes.` : 'Tudo com ✓ (código 0).');

  if (junto.length) passo('Recursos que o bot já usa', `O fluxo que está no ar já lê estes Recursos, e o valor novo vale **na hora**. Troque ${ondeRec} e publique em seguida, de preferência fora do horário de movimento:`, '', ...junto.map((r) => `- [ ] ${codigo(r.nome)} (${r.tipo === 'application/json' ? 'JSON' : 'texto'}), com o valor antigo guardado`), ...(porCodigo ? ['', ...recursosPorCodigo(junto, true)] : []));

  passo('Publicar', '- [ ] No Builder, **Publicar**. O fluxo e as ações globais vão juntos.');
  passo('Conferir o publicado', ...cercado(confere, 'bash'), 'Tudo com ✓ e código 0: o que está no ar é o pacote.', ...(nCenarios ? ['', `- [ ] Repita numa conversa de verdade os cenários que importam de [cenarios.md](cenarios.md).`] : ['', '- [ ] Teste numa conversa de verdade o que o chamado mudou.']));

  passos.forEach(([t, linhas], i) => l.push('', `## ${i + 1}. ${t}`, '', ...linhas));
  l.push('', '## Se der errado', '', '- Fluxo: no Builder, aba **Versões** → **Restaurar versão** (ou carregue o `fluxo_publicado.json` do backup), e publique.',
    `- Ações globais: compare com o \`acoes-globais_publicado.json\` do backup${porCodigo ? '' : ' e desfaça à mão'}, antes de publicar.`, '- Recursos: ponha de volta os valores guardados. Eles valem na hora.');
  l.push('', '## O que não vem no pacote', '', '- Os valores dos Recursos.', '- A configuração do Builder. Se o chamado mudou alguma, é à mão.', '- Cadastros e serviços de fora do bot.');
  l.push('', '## SHA-256 dos arquivos', '', 'Os mesmos estão no `manifesto.json` e no `SHA256SUMS`.', '', '| Arquivo | SHA-256 |', '|---|---|');
  arquivos.forEach((a) => l.push(`| ${codigo(a.arquivo)} | ${codigo(a.sha256)} |`));
  return l.join('\n') + '\n';
}

// ---- montar ----

// demanda: a pasta do chamado (opcional). fluxo: o que vai para o bot; base: o que está nele hoje. Os dois
// aceitam o envelope do "Baixar fluxo", de onde saem as ações globais quando não vêm em acoesGlobais e
// baseAcoesGlobais. recursos: a pasta dos Recursos a pôr (padrão: recursos/ da demanda). roteiros: além dos
// do demanda.json que são deste fluxo. bot: { nome, id, ambiente, roteador }, só para escrever a ordem.
// Um erro (de validar ou lint-fluxo que a base não tinha, do demanda check ou de um cenário) impede o pacote
// sem aceitarErros. Devolve { gravado, pasta, manifesto, erros, pendencias }.
async function montarPacote({ demanda = null, fluxo, base = null, acoesGlobais = null, baseAcoesGlobais = null, recursos = null, roteiros = [], bot = null, out = null, aceitarErros = false, agora = new Date() } = {}) {
  if (!fluxo) throw new Error('informe o fluxo do pacote (--fluxo)');
  if (demanda && (!fs.existsSync(demanda) || !fs.statSync(demanda).isDirectory())) throw new Error(`${demanda} não é uma pasta`);
  const lido = abrirFluxo(fluxo, '--fluxo'); const lidoBase = base ? abrirFluxo(base, '--base') : null;
  const novo = lido.fluxo; const antigo = lidoBase && lidoBase.fluxo;
  const globais = acoesGlobais ? lerGlobais(acoesGlobais) : lido.globais;
  const globaisAntes = baseAcoesGlobais ? lerGlobais(baseAcoesGlobais) : lidoBase && lidoBase.globais;

  const erros = []; const pendencias = [];
  let dem = null;
  if (demanda && fs.existsSync(path.join(demanda, DEMANDA))) { try { dem = lerJson(path.join(demanda, DEMANDA)); } catch (e) { throw new Error(`${path.join(demanda, DEMANDA)} não é um JSON válido: ${e.message}`); } }
  const numero = (dem && dem.demanda) || (demanda && path.basename(path.resolve(demanda))) || path.basename(fluxo).replace(/(\.fluxo)?\.json$/, '');
  const titulo = dem && dem.titulo ? `${numero} · ${dem.titulo}` : String(numero);
  const pasta = out || path.join('pacotes', `${String(numero).replace(/[^A-Za-z0-9_.-]+/g, '-')}_${carimbo(agora)}`);
  if (fs.existsSync(pasta)) throw new Error(`${pasta} já existe; escolha outra pasta com --out`);

  // Recursos: só nome, tipo e SHA-256 do valor saem daqui.
  const pastaRec = recursos || (demanda && fs.existsSync(path.join(demanda, 'recursos')) ? path.join(demanda, 'recursos') : null);
  const { locais, manifesto: doPull } = pastaRec ? R.lerPasta(pastaRec) : { locais: [], manifesto: null };
  const preparada = pastaRec && R.motivoPreparada(pastaRec, { manifesto: doPull, locais });
  if (preparada) throw new Error(`${preparada}. Use a pasta com os valores verdadeiros`);
  const noPull = new Map(((doPull && doPull.recursos) || []).map((r) => [r.nome, r.valorSha256]));
  const usados = recursosUsados(novo, globais);
  const usadosAntes = antigo ? recursosUsados(antigo, globaisAntes) : [];
  const recs = []; const semMudanca = [];
  for (const r of locais) {
    const valorSha256 = R.hashValor(r.valor);
    if (noPull.get(r.nome) === valorSha256) { if (usados.includes(r.nome)) semMudanca.push(r.nome); continue; }
    recs.push({ nome: r.nome, tipo: r.tipo, valorSha256, usado: usados.includes(r.nome), quando: usadosAntes.includes(r.nome) ? 'junto' : 'antes' });
  }
  const noPacote = new Set(locais.map((r) => r.nome));
  const jaNoBot = usados.filter((n) => !noPacote.has(n));

  const fixos = valoresFixos(novo, globais);
  const { permitidos } = DEF.contextoDoArquivo(fluxo);
  const segredos = SF.acharSegredos(novo, { globais, permitidos });
  const mascara = criarMascara([...fixos, ...(antigo ? valoresFixos(antigo, globaisAntes) : []), ...segredos, ...(antigo ? SF.acharSegredos(antigo, { globais: globaisAntes }) : [])].map((x) => x.valor).concat(textosDosRecursos(locais.map((r) => r.valor))));

  // Conferências.
  const conferencia = antigo ? conferirFluxo(antigo, novo, { permitidos }) : { novos: errosDoFluxo(novo, { permitidos }), existentes: 0 };
  // Segredo no fluxo não impede o pacote: vai mascarado nos .md e vira pendência.
  conferencia.novos.filter((e) => e.regra !== SF.REGRA).forEach((e) => erros.push({ origem: e.origem, texto: `${e.origem}: ${e.texto}`, curto: `${e.origem}: ${e.texto}` }));
  let doRoteiro = []; let outros = [];
  if (dem) {
    const daDemanda = roteirosDaDemanda(demanda, dem, fluxo);
    doRoteiro = daDemanda.doFluxo; outros = daDemanda.deOutro;
    const nossos = doRoteiro.map((r) => `conversa ${r.roteiro}: `);
    const itens = (await checarDemanda(demanda)).filter((i) => !nossos.some((n) => i.texto.startsWith(n)));
    const ruins = itens.filter((i) => i.nivel === 'erro');
    // O texto de um erro do check cita valores de Recursos: ele vai para o terminal, não para o pacote.
    ruins.forEach((i, n) => erros.push({ origem: 'demanda check', texto: `demanda check: ${i.texto}`, curto: n ? null : `demanda check: ${plural(ruins.length, 'erro', 'erros')} (rode "blipflow demanda check" para ver)` }));
    pendencias.push(...pendenciasDoCheck(itens, dem));
  } else if (demanda) pendencias.push(`A pasta do chamado não tem ${DEMANDA}: Recursos, scripts e menus não foram conferidos contra a especificação.`);

  const vistos = new Set(doRoteiro.map((r) => r.arquivo));
  for (const r of roteiros) { const arquivo = path.resolve(r); if (!vistos.has(arquivo)) { vistos.add(arquivo); doRoteiro.push({ arquivo, roteiro: path.basename(r), pendente: false }); } }
  const conversas = []; const paraCobertura = [];
  for (const r of doRoteiro) {
    const nome = path.basename(r.arquivo).replace(/(\.roteiro)?\.json$/, '');
    let rr; let bruto;
    try {
      bruto = C.carregarRoteiro(r.arquivo);
      rr = await C.rodarRoteiro(r.arquivo, { fluxo, lido: { ...lido, globais }, recursosPadrao: pastaRec ? path.resolve(pastaRec) : undefined });
    } catch (e) { const t = `cenários de ${path.basename(r.arquivo)}: ${e.code === 'ENOENT' ? 'o arquivo não existe' : e.message}`; erros.push({ origem: 'cenários', texto: t, curto: `cenários de ${path.basename(r.arquivo)}: o roteiro não rodou` }); continue; }
    paraCobertura.push(...rr.cenarios);
    const cenarios = rr.cenarios.map((c, i) => ({ nome: c.nome, respostas: C.respostasParaMostrar(c), ok: c.ok, esperado: bruto.cenarios[i].esperado || {} }));
    rr.cenarios.filter((c) => !c.ok).forEach((c) => {
      const curto = `cenário "${c.nome}" de ${path.basename(r.arquivo)} ${r.pendente ? 'ainda não passa (marcado como pendente)' : 'falhou'}`;
      if (r.pendente) { pendencias.push(curto); return; }
      const motivos = [...(c.resultado.ok ? [] : [c.resultado.fim.texto]), ...c.verificacoes.filter((v) => !v.ok).map((v) => v.texto)].join('; ');
      erros.push({ origem: 'cenários', texto: `${curto}: ${motivos}`, curto });
    });
    const usaHttp = !!bruto.roteiro.http || bruto.cenarios.some((c) => c.http);
    conversas.push({ nome, pendente: r.pendente, cenarios, http: usaHttp, variaveis: Object.keys(bruto.roteiro.variaveis || {}) });
  }
  if (!conversas.length) pendencias.push('Nenhum cenário de conversa rodou com o fluxo deste pacote.');
  if (outros.length) pendencias.push(`Roteiro(s) do ${DEMANDA} que são de outro fluxo e não entraram: ${outros.map((r) => r.roteiro).join(', ')}.`);

  // O que quem publica precisa saber e nenhuma conferência resolve.
  if (!antigo) pendencias.push('O pacote foi montado sem o fluxo de antes (--base): não há relatório do que muda, nem como saber se alguém mexeu no bot.');
  if (!globais) {
    const ctx = DEF.contextoDoArquivo(fluxo);
    pendencias.push(`O pacote não traz ações globais. Confirme que o chamado não muda nenhuma${ctx.globais ? ' (há um arquivo de ações globais ao lado do fluxo: se é o deste chamado, use --acoes-globais)' : ''}.`);
  } else if (!globaisAntes) pendencias.push('As ações globais vão sem as de antes para comparar (--base-acoes-globais): confira a lista inteira no Builder.');
  const novosUsos = antigo ? jaNoBot.filter((n) => !usadosAntes.includes(n)) : jaNoBot;
  if (novosUsos.length) pendencias.push(`${antigo ? 'O fluxo passa a usar' : 'O fluxo usa'} ${novosUsos.length === 1 ? 'este Recurso, que não está' : 'estes Recursos, que não estão'} no pacote: ${novosUsos.join(', ')}. Confirme que o bot já ${novosUsos.length === 1 ? 'o tem' : 'os tem'}.`);
  const ctx = DEF.contextoDoArquivo(fluxo);
  const externas = ctx.externas ? ctx.externas.variaveis : [];
  const semDefinicao = (f, g) => DEF.variaveisSemDefinicao(DEF.nomesDoFluxo(f, g), externas);
  const daBase = new Set(antigo ? semDefinicao(antigo, globaisAntes).map((a) => a.nome) : []);
  const soltas = semDefinicao(novo, globais).map((a) => a.nome).filter((n) => !daBase.has(n));
  if (soltas.length) pendencias.push(`Variáveis que o fluxo lê e nada nele grava: ${soltas.join(', ')}. Confirme que vêm de fora (do roteador, por exemplo).`);
  if (fixos.length) pendencias.push(`O fluxo tem valor de autorização escrito direto em ${[...new Set(fixos.map((x) => `"${x.bloco}" (${x.cabecalho})`))].join(', ')}. O fluxo.json leva esse valor: trate o pacote como sigiloso e, se der, passe o valor para um Recurso.`);

  if (segredos.length) pendencias.push(`Segredo escrito direto em ${[...new Set(segredos.map((x) => `"${x.bloco}" (${x.campo})`))].join(', ')}. O pacote leva esses valores nos .json: trate-o como sigiloso e passe-os para Recursos.`);

  if (erros.length && !aceitarErros) return { gravado: false, pasta: null, manifesto: null, erros: erros.map((e) => e.texto), pendencias };

  // Tudo pronto na memória antes de criar a pasta.
  const doc = new Map();
  const json = (v) => JSON.stringify(v, null, 2) + '\n';
  const mNovo = mascara.objeto(novo); const mBase = antigo && mascara.objeto(antigo);
  doc.set('fluxo.json', json(globais ? { ...(lido.envelope || {}), flow: novo, globalActions: globais } : lido.envelope || novo));
  if (globais) {
    doc.set('acoes-globais.json', json(globais));
    doc.set('acoes-globais.md', docAcoesGlobais({ titulo, novas: mascara.objeto(globais), antes: globaisAntes && mascara.objeto(globaisAntes) }));
  }
  const onde = bot && bot.roteador ? `no roteador ${bot.roteador} ou no próprio bot` : 'no bot que guarda os Recursos (o roteador, em bots com roteador)';
  doc.set('recursos.md', docRecursos({ titulo, recursos: recs, semMudanca, jaNoBot, temBase: !!antigo, onde }));
  doc.set('relatorio-de-mudancas.md', docMudancas({ titulo, novo: mNovo, base: mBase, nomeBase: base && path.basename(base) }));
  doc.set('cenarios.md', docCenarios({ titulo, conversas: mascara.objeto(conversas), cobertura: conversas.length ? medirCobertura({ ...lido, globais }, paraCobertura) : null }));
  const aceitos = erros.map((e) => e.curto).filter(Boolean);
  doc.set('pendencias.md', docPendencias({ titulo, aceitos: aceitos.map(mascara.texto), pendencias: pendencias.map(mascara.texto) }));
  for (const [arquivo, texto] of doc) if (arquivo.endsWith('.md')) {
    const t = mascara.texto(texto);
    doc.set(arquivo, t.includes('(valor omitido ') ? `${t}\n"(valor omitido N)" está no lugar de um valor que parece chave ou que é de um Recurso. O mesmo número é o mesmo valor. Se ele é do fluxo ou das ações globais, está inteiro no \`.json\`.\n` : t);
  }

  const linha = (arquivo) => { const buf = Buffer.from(doc.get(arquivo), 'utf8'); return { arquivo, bytes: buf.length, sha256: sha256(buf) }; };
  const arquivos = [...doc.keys()].map(linha);
  const fluxoMuda = !antigo || !F.igual(antigo, novo);
  const globaisMudam = globais && globaisAntes ? !F.igual(globaisAntes, globais) : null;
  const todosCenarios = conversas.flatMap((c) => c.cenarios);
  doc.set(ORDEM, mascara.texto(docOrdem({ titulo, bot, data: agora.toISOString(), arquivos, recursos: recs, globais: !!globais, globaisMudam, temBase: !!antigo, nPend: pendencias.length, nAceitos: aceitos.length, nCenarios: todosCenarios.length, fluxoMuda })));
  arquivos.unshift(linha(ORDEM));

  const manifesto = {
    ferramenta: `blipflow ${VERSAO}`, formato: FORMATO,
    demanda: String(numero), titulo: (dem && dem.titulo) || null, data: agora.toISOString(),
    bot: bot ? { nome: bot.nome, id: bot.id, ambiente: bot.ambiente, roteador: bot.roteador || null } : null,
    fluxo: { arquivo: 'fluxo.json', blocos: F.blocos(novo).length, hash: hashDe(novo), hashAntes: antigo ? hashDe(antigo) : null },
    acoesGlobais: globais ? { arquivo: 'acoes-globais.json', hash: hashDe(globais), hashAntes: globaisAntes ? hashDe(globaisAntes) : null } : null,
    recursos: recs.map(({ nome, tipo, valorSha256, quando }) => ({ nome, tipo, valorSha256, quando })),
    recursosUsados: [...jaNoBot, ...semMudanca].sort((a, b) => a.localeCompare(b)),
    cenarios: { total: todosCenarios.length, ok: todosCenarios.filter((c) => c.ok).length },
    pendencias: pendencias.length, errosAceitos: erros.length,
    arquivos,
  };
  const textoManifesto = json(manifesto);
  const somas = [...arquivos, { arquivo: MANIFESTO, sha256: sha256(Buffer.from(textoManifesto, 'utf8')) }].map((a) => `${a.sha256}  ${a.arquivo}`).join('\n') + '\n';
  fs.mkdirSync(path.dirname(path.resolve(pasta)), { recursive: true });
  fs.mkdirSync(pasta); // sem recursive: falha se outra execução criou a mesma pasta
  for (const [arquivo, texto] of doc) fs.writeFileSync(path.join(pasta, arquivo), texto, 'utf8');
  fs.writeFileSync(path.join(pasta, MANIFESTO), textoManifesto, 'utf8');
  fs.writeFileSync(path.join(pasta, SOMAS), somas, 'utf8');
  return { gravado: true, pasta, manifesto, erros: erros.map((e) => e.texto), pendencias };
}

function relatorioPacote(r) {
  const l = [];
  if (!r.gravado) {
    l.push(`O pacote não foi montado: ${plural(r.erros.length, 'erro', 'erros')}.`, ...r.erros.map((t) => `  ✗ ${t}`), '', 'Corrija e monte de novo ou, se for intencional, use --aceitar-erros: eles entram em pendencias.md. Nada foi gravado.');
    return l.join('\n');
  }
  const m = r.manifesto;
  l.push(`Pacote de ${m.titulo ? `${m.demanda} · ${m.titulo}` : m.demanda} em ${r.pasta}`, '');
  l.push(`  fluxo: ${plural(m.fluxo.blocos, 'bloco', 'blocos')}${m.fluxo.hashAntes ? (m.fluxo.hashAntes === m.fluxo.hash ? ', igual ao de antes' : '') : ', sem o de antes para comparar'}`);
  l.push(`  ações globais: ${!m.acoesGlobais ? 'não incluídas' : m.acoesGlobais.hashAntes === m.acoesGlobais.hash ? 'iguais às de antes' : 'incluídas (o "Carregar fluxo" não as traz: são um passo à parte)'}`);
  l.push(`  Recursos a pôr no bot: ${m.recursos.length ? `${m.recursos.map((x) => x.nome).join(', ')} (só os nomes; entregue os valores à parte)` : 'nenhum'}`);
  l.push(`  cenários: ${m.cenarios.total ? `${m.cenarios.ok} de ${m.cenarios.total} passaram` : 'nenhum'}`, '');
  r.erros.forEach((t) => l.push(`  ✗ ${t}`));
  r.pendencias.forEach((t) => l.push(`  … ${t}`));
  if (r.erros.length || r.pendencias.length) l.push('');
  l.push(`${plural(m.arquivos.length + 2, 'arquivo', 'arquivos')}. Comece por ${ORDEM}. Nada foi enviado ao Blip.`);
  return l.join('\n');
}

// ---- conferir ----

// Os arquivos do pacote contra o manifesto e o manifesto contra o SHA256SUMS. Não fala com o Blip.
function verificarPacote(pasta) {
  const arq = path.join(pasta, MANIFESTO);
  if (!fs.existsSync(arq)) throw new Error(`${arq} não existe: a pasta não é de um "pacote montar"`);
  const manifesto = lerJson(arq);
  if (!manifesto.fluxo || !Array.isArray(manifesto.arquivos)) throw new Error(`${arq} não é o manifesto de um pacote`);
  if (manifesto.formato > FORMATO) throw new Error(`o pacote é de um formato mais novo (${manifesto.formato}); atualize o blipflow`);
  const itens = [];
  const olhar = (arquivo, esperado) => {
    const c = path.join(pasta, arquivo);
    if (path.basename(arquivo) !== arquivo || !fs.existsSync(c)) itens.push({ nivel: 'erro', texto: `${arquivo}: não existe` });
    else if (sha256(fs.readFileSync(c)) !== esperado) itens.push({ nivel: 'erro', texto: `${arquivo}: o SHA-256 não confere (o arquivo mudou depois de montado)` });
    else itens.push({ nivel: 'ok', texto: `${arquivo}: confere` });
  };
  manifesto.arquivos.forEach((a) => olhar(a.arquivo, a.sha256));
  const somas = path.join(pasta, SOMAS);
  const doManifesto = fs.existsSync(somas) && fs.readFileSync(somas, 'utf8').split(/\r?\n/).map((x) => /^([0-9a-f]{64}) [ *](.+)$/.exec(x)).find((x) => x && x[2] === MANIFESTO);
  if (doManifesto) olhar(MANIFESTO, doManifesto[1]); else itens.push({ nivel: 'erro', texto: `${SOMAS}: não existe ou não tem o ${MANIFESTO}` });
  return { manifesto, itens, erros: itens.filter((i) => i.nivel === 'erro').length };
}

async function lerParte(client, tipo, parte, leitura) {
  try { return { valor: (await client.comando({ method: 'get', uri: `/buckets/${nomeBucket(ESTADOS[tipo], parte)}` }, leitura)).resource }; } catch (e) {
    if (!e.recusado || e.transitorio) throw e;
    return { ausente: e.message };
  }
}

// igual: o do pacote; antes: ainda o de antes do pacote; diferente: nem um nem outro; ausente: o bot não tem.
const situacao = (atual, info) => { const h = hashDe(atual); return h === info.hash ? 'igual' : h === info.hashAntes ? 'antes' : 'diferente'; };

// Uma ação global refeita à mão no Builder ganha outro $id e outras marcas internas. O que vale é o tipo, o
// título, as condições, as configurações e a ordem.
function essencial(v) {
  if (Array.isArray(v)) return v.map(essencial);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('$') || k === '$title').map(([k, x]) => [k, essencial(x)]));
}
function compararGlobais(doPacote, doBot) {
  const A = AG.listaAcoes(doPacote); const B = AG.listaAcoes(doBot);
  if (!A || !B) return null;
  const mesma = (x, y) => x.onde === y.onde && F.igual(essencial(x.acao), essencial(y.acao));
  const nome = (x) => `${x.onde}: ${x.titulo}`;
  const sobraB = [...B]; const tirar = (f) => { const i = sobraB.findIndex(f); return i < 0 ? null : sobraB.splice(i, 1)[0]; };
  const sobraA = A.filter((x) => !tirar((y) => mesma(x, y)));
  const outras = []; const faltam = [];
  sobraA.forEach((x) => { (tirar((y) => nome(y) === nome(x)) ? outras : faltam).push(nome(x)); });
  const mesmas = !outras.length && !faltam.length && !sobraB.length;
  const emOrdem = (l) => [...l.filter((x) => x.onde === 'entrada'), ...l.filter((x) => x.onde === 'saída')];
  const ordem = mesmas && !emOrdem(A).every((x, i) => mesma(x, emOrdem(B)[i]));
  const resto = (v) => essencial(Object.fromEntries(Object.entries(v).filter(([k]) => !/^\$(entering|leaving)CustomActions$/.test(k))));
  return { faltam, outras, aMais: sobraB.map(nome), ordem, equivalente: mesmas && !ordem && F.igual(resto(doPacote), resto(doBot)) };
}

// Um valor posto à mão no portal pode ter ficado como texto (JSON) ou com outra quebra de linha no fim.
function compararRecurso(valor, r) {
  if (R.hashValor(valor) === r.valorSha256) return { estado: 'igual' };
  if (typeof valor === 'string') {
    try { if (r.tipo === 'application/json' && R.hashValor(JSON.parse(valor)) === r.valorSha256) return { estado: 'igual', nota: 'guardado como texto' }; } catch { /* não é JSON */ }
    const t = valor.replace(/\r\n/g, '\n');
    if ([t, t.trimEnd(), `${t.trimEnd()}\n`].some((x) => R.hashValor(x) === r.valorSha256)) return { estado: 'diferente', nota: 'só muda a quebra de linha ou o espaço no fim' };
  }
  return { estado: 'diferente' };
}

// Compara o pacote com o que está no bot (publicado, ou o rascunho antes de publicar). Só lê, e nunca mostra
// o valor de um Recurso. Sem client, só confere os arquivos. Se os arquivos não conferem, não lê o bot.
// roteador: { nome, client } ou { nome, erro }; os Recursos são procurados no bot e nele.
async function conferirPacote({ pasta, client = null, bot = null, nome = null, tipo = 'publicado', roteador = null, leitura } = {}) {
  if (!ESTADOS[tipo]) throw new Error(`o tipo deve ser rascunho ou publicado (veio ${JSON.stringify(tipo)})`);
  const v = verificarPacote(pasta);
  const m = v.manifesto;
  const r = { pasta, demanda: m.demanda, titulo: m.titulo, data: m.data, arquivos: v.itens, errosNosArquivos: v.erros, bot: null, tipo: null, fluxo: null, acoesGlobais: null, recursos: [], falhas: [], avisos: [], ok: !v.erros };
  if (!client || v.erros) return r;
  Object.assign(r, { bot: { nome: nome || bot.id, id: bot.id, ambiente: bot.ambiente }, tipo });
  if (m.bot && m.bot.id !== bot.id) r.avisos.push(`o pacote foi montado para ${m.bot.nome} (${m.bot.id}), e a conferência é em ${r.bot.nome} (${bot.id})`);

  const pacote = F.lerFluxo(path.join(pasta, m.fluxo.arquivo));
  const fl = await lerParte(client, tipo, 'fluxo', leitura);
  if (fl.ausente) r.fluxo = { estado: 'ausente', motivo: fl.ausente };
  else {
    const atual = F.abrir(fl.valor).fluxo;
    r.fluxo = { estado: situacao(atual, m.fluxo), comAntes: !!m.fluxo.hashAntes };
    if (r.fluxo.estado !== 'igual') r.fluxo.diff = D.diffFluxos(pacote.fluxo, atual);
  }
  if (m.acoesGlobais) {
    const ag = await lerParte(client, tipo, 'acoes-globais', leitura);
    if (ag.ausente) r.acoesGlobais = { estado: 'ausente', motivo: ag.ausente };
    else {
      r.acoesGlobais = { estado: situacao(ag.valor, m.acoesGlobais), comAntes: !!m.acoesGlobais.hashAntes };
      if (r.acoesGlobais.estado !== 'igual') {
        const doPacote = lerJson(path.join(pasta, m.acoesGlobais.arquivo));
        const c = compararGlobais(doPacote, ag.valor);
        if (c && c.equivalente) Object.assign(r.acoesGlobais, { estado: 'igual', nota: 'refeitas no Builder: só os ids internos são outros' });
        else Object.assign(r.acoesGlobais, { diferencas: c && { faltam: c.faltam, outras: c.outras, aMais: c.aMais, ordem: c.ordem }, campos: D.caminhos(doPacote, ag.valor) });
      }
    }
  }

  if (m.recursos.length || m.recursosUsados.length) {
    const lugares = [{ onde: r.bot.nome, client, nomes: new Set(await R.listarNomes(client, leitura)) }];
    if (roteador) {
      try {
        if (roteador.erro) throw new Error(roteador.erro);
        lugares.push({ onde: roteador.nome, client: roteador.client, nomes: new Set(await R.listarNomes(roteador.client, leitura)) });
      } catch (e) { r.falhas.push(`não consegui ler os Recursos do roteador "${roteador.nome}" (${e.message})`); }
    }
    for (const x of m.recursos) {
      const achados = [];
      for (const l of lugares.filter((y) => y.nomes.has(x.nome))) achados.push({ onde: l.onde, ...compararRecurso((await R.lerUm(l.client, x.nome, leitura)).valor, x) });
      const estado = !achados.length ? 'ausente' : achados.every((a) => a.estado === 'igual') ? 'igual' : 'diferente';
      r.recursos.push({ nome: x.nome, doPacote: true, quando: x.quando, estado, achados });
    }
    for (const n of m.recursosUsados) {
      const onde = lugares.filter((l) => l.nomes.has(n)).map((l) => l.onde);
      r.recursos.push({ nome: n, doPacote: false, estado: onde.length ? 'existe' : 'ausente', achados: onde.map((o) => ({ onde: o })) });
    }
    if (!roteador && r.recursos.some((x) => x.estado === 'ausente')) r.avisos.push('se os Recursos ficam no roteador, diga qual é com --roteador <bot> ou em "roteador", no cadastro do bot no bots.json');
  }
  r.ok = r.fluxo.estado === 'igual' && (!r.acoesGlobais || r.acoesGlobais.estado === 'igual') && r.recursos.every((x) => ['igual', 'existe'].includes(x.estado)) && !r.falhas.length;
  return r;
}

function relatorioConferirPacote(r, { max = 12 } = {}) {
  const l = [`Pacote de ${r.titulo ? `${r.demanda} · ${r.titulo}` : r.demanda}, montado em ${r.data}`];
  const ruins = r.arquivos.filter((i) => i.nivel === 'erro');
  if (ruins.length) {
    ruins.forEach((i) => l.push(`  ✗ ${i.texto}`));
    l.push('', 'Os arquivos não são os que foram montados: peça o pacote de novo. O bot não foi lido.');
    return l.join('\n');
  }
  l.push(`  ✓ ${plural(r.arquivos.length, 'arquivo confere', 'arquivos conferem')} com o SHA-256`);
  if (!r.bot) return l.join('\n');
  l.push('', `${r.tipo === 'publicado' ? 'Publicado' : 'Rascunho'} de ${r.bot.nome} (${r.bot.id}, ${r.bot.ambiente}):`);
  r.avisos.forEach((t) => l.push(`  ! ${t}`));
  const parte = (nome, x, [igual, deAntes, diferente]) => {
    if (x.estado === 'igual') l.push(`  ✓ ${nome}: ${igual} ao pacote${x.nota ? ` (${x.nota})` : ''}`);
    else if (x.estado === 'antes') l.push(`  ✗ ${nome}: ainda ${deAntes} de antes do pacote`);
    else if (x.estado === 'ausente') l.push(`  ✗ ${nome}: o bot não tem (${x.motivo})`);
    else l.push(`  ✗ ${nome}: ${diferente} do pacote${x.comAntes ? ' e também do que havia antes dele' : ''}`);
  };
  parte('fluxo', r.fluxo, ['igual', 'é o', 'diferente']);
  if (r.fluxo.estado === 'diferente') l.push('    do pacote para o bot:', ...D.relatorioDiff(r.fluxo.diff, max).split('\n').map((x) => `    ${x}`));
  if (r.acoesGlobais) {
    parte('ações globais', r.acoesGlobais, ['iguais', 'são as', 'diferentes']);
    const d = r.acoesGlobais.diferencas;
    if (d) { d.faltam.forEach((t) => l.push(`    - falta no bot: ${t}`)); d.outras.forEach((t) => l.push(`    ~ diferente no bot: ${t}`)); d.aMais.forEach((t) => l.push(`    + a mais no bot: ${t}`)); if (d.ordem) l.push('    ~ as mesmas ações, em outra ordem'); }
    if (r.acoesGlobais.campos && !(d && (d.faltam.length || d.outras.length || d.aMais.length || d.ordem))) l.push(`    campos: ${r.acoesGlobais.campos.slice(0, 8).join(', ')}`);
  } else l.push('  · ações globais: não estão no pacote, não foram conferidas');
  for (const x of r.recursos) {
    const onde = x.achados.map((a) => `${a.onde}${a.nota ? `: ${a.nota}` : ''}`).join('; ');
    if (x.estado === 'igual') l.push(`  ✓ Recurso ${x.nome}: igual ao do pacote (${onde})`);
    else if (x.estado === 'existe') l.push(`  ✓ Recurso ${x.nome}: existe (${onde}); o pacote não o muda`);
    else if (x.estado === 'ausente') l.push(`  ✗ Recurso ${x.nome}: não existe${x.doPacote ? '' : ', e o fluxo o usa'}`);
    else l.push(`  ✗ Recurso ${x.nome}: diferente do pacote (${onde})`);
  }
  r.falhas.forEach((t) => l.push(`  ✗ ${t}`));
  l.push('', r.ok ? `O ${r.tipo} do bot é igual ao pacote.` : `O ${r.tipo} do bot não é igual ao pacote.`);
  return l.join('\n');
}

module.exports = { lerParte, compararGlobais, recursosUsados, montarPacote, relatorioPacote, verificarPacote, conferirPacote, relatorioConferirPacote, valoresFixos, criarMascara, MANIFESTO, SOMAS, ORDEM };
