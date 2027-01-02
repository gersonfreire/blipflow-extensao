'use strict';
// Para onde um fluxo redireciona, e a conversa com o bot de lá. A conversa simulada termina num redirecionamento; aqui se
// diz se o destino existe, de que bot ele é e se já está preparado, e se monta a conversa nova com ele: a mensagem de
// contexto do redirecionamento abre a conversa e, com o contexto do roteador ligado nos dois bots, vão as variáveis e o
// contato. Quem guarda as voltas (conversaDoDestino) continua um bot de onde ele parou, quando a conversa volta a ele.
//
// A lista de serviços é a do servicos-roteador.json (servicos.js) da pasta do projeto, escrita à mão, onde cada serviço pode
// dizer o bot dele, pelo nome no bots.json: { "nome": "retencao", "bot": "loja-retencao-hmg" }. Sem ela, vale a que foi
// baixada do roteador do fluxo (servicos-do-roteador.js).
const fs = require('fs');
const path = require('path');
const SV = require('./servicos');
const RA = require('./recurso-ausente');
const C = require('./conversa');
const I = require('./informados');
const DEF = require('./definicoes');
const SR = require('./servicos-do-roteador');
const S = require('./segredos');

const dinamico = (s) => /\{\{/.test(s);
const tira = (s) => String(s == null ? '' : s).trim();
const ESTADOS = ['preparado', 'sem-preparo', 'sem-bot', 'bot-desconhecido', 'nao-existe', 'sem-lista', 'dinamico'];

// A lista de serviços mais perto do fluxo ou da pasta do projeto, ou a baixada do roteador: { arquivo, servicos, bots } ou null.
// problema: há, mas não serve. idDoRoteador: o do fluxo.
function servicosDoProjeto({ arquivo = null, raiz = null, idDoRoteador = null } = {}) {
  const pastas = [...new Set([...(arquivo ? RA.basesDoFluxo(arquivo) : []), ...(raiz ? [path.resolve(raiz)] : [])])];
  const achado = [...pastas.map((p) => path.join(p, SV.ARQUIVO_PADRAO)), ...(idDoRoteador ? pastas.map((p) => SR.arquivoDosServicos(p, idDoRoteador)) : [])].find((f) => fs.existsSync(f));
  if (!achado) return { lista: null, problema: null };
  try { return { lista: SV.lerServicos(achado), problema: null }; } catch (e) { return { lista: null, problema: e.message }; }
}

// Os cadastros do bots.json: os de quem chamou ou os do projeto.
function cadastrosDe({ arquivo, raiz, bots }) {
  if (bots) return bots;
  const p = [...(arquivo ? DEF.pastasAcima(path.dirname(path.resolve(arquivo))) : []), ...(raiz ? [path.resolve(raiz)] : [])].map((x) => path.join(x, 'bots.json')).find((f) => fs.existsSync(f));
  try { return (p && JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')).bots) || {}; } catch { return {}; }
}

// Um endereço de redirecionamento: { endereco, papel: 'servico' | 'roteador', estado, bot: { nome, id, ambiente } ou null,
// sugestao, arquivo (o fluxo do preparo dele) ou null, pasta }. modelo: o endereço como está no fluxo, para saber se é a
// volta ao roteador. projeto: { arquivo, raiz, bots, servicos }.
function classificar(endereco, modelo, projeto) {
  const { cadastros, lista, roteador, acharPreparada, raiz, arquivo } = projeto; const e = tira(endereco); const m = tira(modelo === undefined ? endereco : modelo);
  const r = { endereco: e, papel: 'servico', estado: 'dinamico', bot: null, sugestao: null, arquivo: null, pasta: null };
  const com = (nome) => {
    const b = cadastros[nome];
    if (!b || typeof b.id !== 'string') return { ...r, estado: 'bot-desconhecido', bot: { nome, id: null, ambiente: null } };
    const p = acharPreparada({ bot: b.id, arquivo, raiz, bots: cadastros }); const f = p && !p.problema && p.fluxo && p.fluxo.arquivo ? path.resolve(p.base, p.fluxo.arquivo) : null;
    const pronto = !!f && fs.existsSync(f);
    return { ...r, estado: pronto ? 'preparado' : 'sem-preparo', bot: { nome, id: b.id, ambiente: b.ambiente || null }, arquivo: pronto ? f : null, pasta: pronto ? p.pasta : null };
  };
  // Com o valor da conversa, {{objRoteador@destination}} é o nome de um serviço ou o endereço do próprio roteador. Sem ele, só se
  // sabe que é pelo roteador. Uma conversa que chega ao roteador vai para o bot padrão, quando a lista diz qual é.
  const doRoteador = !!roteador && e.replace(/@msging\.net$/i, '') === cadastros[roteador].id;
  if (doRoteador || e === I.DESTINO || (/objRoteador/i.test(m) && (!e || dinamico(e)))) {
    r.papel = 'roteador';
    const padrao = lista && lista.padrao && lista.bots[lista.padrao];
    return padrao ? com(padrao) : roteador ? com(roteador) : r;
  }
  if (!e || dinamico(e)) return r;
  // Um endereço que é o próprio bot, pelo id.
  const id = e.replace(/@msging\.net$/i, ''); const direto = Object.keys(cadastros).find((n) => cadastros[n] && cadastros[n].id === id);
  if (lista) {
    const c = SV.conferirServico(e, lista.servicos);
    if (c.ok) { const nome = lista.bots[e]; return nome ? com(nome) : direto ? com(direto) : { ...r, estado: 'sem-bot' }; }
    return direto ? com(direto) : { ...r, estado: 'nao-existe', sugestao: c.sugestao };
  }
  return direto ? com(direto) : { ...r, estado: 'sem-lista' };
}

// O que classificar precisa, lido uma vez. acharPreparada vem de fora para não haver um require em círculo.
function projetoDe({ arquivo = null, raiz = process.cwd(), bots, acharPreparada }) {
  const cadastros = cadastrosDe({ arquivo, raiz, bots });
  const doFluxo = RA.botsDoFluxo(arquivo, cadastros); const p = acharPreparada({ arquivo, raiz, bots: cadastros });
  const roteador = (doFluxo.find((b) => b.papel === 'roteador') || {}).nome || (p && !p.problema && p.roteador && cadastros[p.roteador.nome] ? p.roteador.nome : null);
  const { lista, problema } = servicosDoProjeto({ arquivo, raiz, idDoRoteador: roteador ? cadastros[roteador].id : null });
  const proprio = (p && !p.problema && p.bot.id) || (doFluxo.find((b) => b.papel === 'bot') || {}).id || null;
  return { arquivo, raiz, cadastros, lista, problema, roteador, proprio, acharPreparada };
}

// Os destinos de um fluxo e das ações globais, um por endereço: [{ …classificar, titulo, usos }].
function destinosDoFluxo(lido, projeto) {
  const m = new Map();
  for (const { b, onde } of I.blocosCom(lido)) {
    for (const a of I.acoesDo(b)) {
      if (a.type !== 'Redirect') continue;
      const s = a.settings || {}; const endereco = tira(s.address && typeof s.address === 'object' ? JSON.stringify(s.address) : s.address); const titulo = a.$title || a.type;
      if (!m.has(endereco)) m.set(endereco, { ...classificar(endereco, endereco, projeto), titulo, usos: [] });
      m.get(endereco).usos.push({ ...onde, acao: titulo });
    }
  }
  return [...m.values()];
}

// O que há do lado de lá, entre parênteses na lista; '' quando não se sabe nada.
function textoDoEstado(d) {
  const nome = d.bot && d.bot.nome; const quem = d.papel === 'roteador' ? `o roteador ${nome}` : `bot ${nome}`;
  return {
    preparado: ` (${quem}, já preparado)`, 'sem-preparo': ` (${quem}, ainda não preparado)`, 'sem-bot': ` (está em ${SV.ARQUIVO_PADRAO}, sem dizer o "bot")`,
    'bot-desconhecido': ` (${SV.ARQUIVO_PADRAO} diz que é ${nome}, que não está no bots.json)`,
    'nao-existe': `, que não está em ${SV.ARQUIVO_PADRAO}${d.sugestao ? ` (o mais parecido é "${d.sugestao}")` : ''}`,
  }[d.estado] || '';
}

// O contexto do roteador vale nos dois lados? Só com ele ligado o Blip deixa as variáveis e o contato à vista do outro subbot.
function contextoEntre(projeto, destino) {
  // A opção é do subbot: o roteador não tem uma.
  const roteadores = new Set(Object.values(projeto.cadastros).map((b) => b && b.roteador).filter(Boolean));
  const l = Object.entries(projeto.cadastros).filter(([n, b]) => b && b.id && !roteadores.has(n) && (b.id === projeto.proprio || (destino.bot && b.id === destino.bot.id))).map(([, b]) => RA.contextoDoRoteador(b));
  return { contexto: l.every((x) => x.contexto), suposto: l.some((x) => x.suposto) };
}

// Refaz a conversa e, se ela termina num redirecionamento, diz o que vai para o destino. opcoes: as do simularConversa.
// Devolve { destino (classificar), contexto (texto ou null), leva (true: as variáveis e o contato vão junto), suposto, volta, opcoes:
// { respostas, variaveis, contato, estado } } ou null. volta: como continuar este bot depois, com valores sem ocultar: só para a memória.
// projeto.voltas: { id do bot: volta }, dos bots por onde a conversa já passou; o destino que está nela continua de onde parou. O que parece senha ou token vai como "(oculto)", como no disco:
// o outro bot recebe o valor com outro nome, e ele poderia aparecer lá.
async function conversaDoDestino(lido, opcoes, projeto) {
  const r = await C.simularConversa(lido, { ...opcoes, comDadosDoContato: true, guardarEstado: true });
  if (r.fim.motivo !== 'redirect' || !r.redirecionamento) return null;
  const { endereco, modelo, contexto } = r.redirecionamento;
  const destino = classificar(endereco, modelo, projeto); const { contexto: leva, suposto } = contextoEntre(projeto, destino);
  const dados = { ...r.dadosDoContato }; const volta = contexto && destino.bot && (projeto.voltas || {})[destino.bot.id];
  // O que saiu oculto daqui continua com o valor que o bot já tinha.
  const juntar = (novos, antigos = {}) => Object.fromEntries(Object.entries(novos).map(([k, v]) => [k, v === S.OCULTO && k in antigos ? antigos[k] : v]));
  const estado = volta ? { ...volta, ...(leva ? { variaveis: juntar(r.variaveis, volta.variaveis), contato: juntar(r.contato, volta.contato), dadosDoContato: juntar(dados, volta.dadosDoContato) } : {}) } : null;
  const saida = {
    destino, contexto, leva, suposto,
    opcoes: { respostas: contexto ? [contexto] : [], ...(leva ? { variaveis: r.variaveis, contato: { ...dados, extras: { ...r.contato } } } : {}), ...(estado ? { estado } : {}) },
  };
  // Fora do JSON e dos relatórios: tem os valores como são.
  return Object.defineProperty(saida, 'volta', { value: r.volta || null, enumerable: false });
}

// O fim do relatório da linha de comando, quando a conversa foi para um bot conhecido: como falar com ele. r: já sem segredo.
function dicaDoDestino(r, projeto) {
  if (r.fim.motivo !== 'redirect' || !r.redirecionamento || !projeto) return '';
  const { endereco, modelo, contexto } = r.redirecionamento; const d = classificar(endereco, modelo, projeto);
  const aspas = (t) => (/^[\w./\\:-]+$/.test(t) ? t : JSON.stringify(t));
  if (d.estado === 'preparado') return `\n\nPara conversar com o destino (${d.papel === 'roteador' ? 'o roteador' : 'bot'} ${d.bot.nome}), sem as variáveis desta conversa:\n  conversa ${aspas(path.relative(process.cwd(), d.arquivo) || d.arquivo)}${contexto ? ` ${aspas(contexto)}` : ''}`;
  return d.estado === 'sem-preparo' ? `\n\nO destino é ${d.papel === 'roteador' ? 'o roteador' : 'o bot'} ${d.bot.nome}. Para conversar com ele: preparar-conversa ${aspas(d.bot.nome)}` : '';
}

module.exports = { dicaDoDestino, ESTADOS, servicosDoProjeto, projetoDe, classificar, destinosDoFluxo, textoDoEstado, contextoEntre, conversaDoDestino };
