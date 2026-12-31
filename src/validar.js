'use strict';
// Validação estrutural de um fluxo: o que o Builder normalmente garante e um script pode quebrar.
// Não substitui abrir o fluxo no Builder; pega os erros bobos antes de gravar.
const F = require('./flow');
const { nomesSemDefinicao } = require('./definicoes');
const SF = require('./segredos-fluxo');

// contexto: o que se sabe fora do fluxo (definicoes.contextoDoArquivo), para os avisos de variável e Recurso
// que ninguém define. Sem ele, só vale o que o próprio fluxo grava, e os Recursos não são conferidos.
function validarFluxo(fluxo, contexto = {}) {
  const achados = [];
  // blocoId: a chave do bloco no JSON; não muda quando o bloco é renomeado (o push compara erros por ela).
  // caminho: chaves e índices até o valor com problema, a partir do mapa de blocos ([] = o fluxo todo);
  // o api.js transforma o caminho em linha e coluna do arquivo.
  const erro = (regra, msg, bloco, blocoId, caminho = blocoId ? [blocoId] : []) => achados.push({ nivel: 'erro', regra, msg, bloco, blocoId, caminho });
  const aviso = (regra, msg, bloco, blocoId, caminho = blocoId ? [blocoId] : []) => achados.push({ nivel: 'aviso', regra, msg, bloco, blocoId, caminho });
  const lista = F.blocos(fluxo);
  const ids = new Set(lista.map(([, b]) => b.id));
  const titulos = new Map(); // título -> chaves dos blocos com ele
  const conns = new Map(); // $connId -> caminhos das saídas que o usam
  const innerIds = new Map();
  const raizes = lista.filter(([, b]) => b.root);

  if (raizes.length !== 1) erro('raiz', `esperava 1 bloco inicial (root) e achou ${raizes.length}`, undefined, undefined, raizes.length > 1 ? [raizes[1][0], 'root'] : []);
  // O que o Builder recusa publicar (visto no Blip real): bloco inicial que não espera entrada.
  if (raizes.length === 1) {
    const [chave, b] = raizes[0];
    const acoes = b.$contentActions || [];
    if (!acoes.some((c) => c.input && c.input.bypass === false)) erro('raiz-sem-entrada', 'o bloco inicial não espera a resposta do usuário; o Builder recusa publicar', b.$title, chave, [chave, '$contentActions']);
    else if (acoes.some((c) => c.action && c.action.type === 'SendMessage')) aviso('raiz-com-mensagem', 'a mensagem do bloco inicial não é enviada a um usuário novo, só quando a conversa volta a ele', b.$title, chave, [chave, '$contentActions']);
  }
  for (const [chave, b] of lista) {
    const nome = b.$title || chave;
    if (b.id !== chave) erro('id-chave', `o id do bloco (${b.id}) difere da chave (${chave})`, nome, chave, [chave, 'id']);
    if (!b.$title || !String(b.$title).trim()) erro('titulo-vazio', 'bloco sem título', chave, chave, [chave, '$title']);
    else titulos.set(b.$title, [...(titulos.get(b.$title) || []), chave]);
    (b.$conditionOutputs || []).forEach((o, i) => {
      const saida = [chave, '$conditionOutputs', i];
      if (!/\{\{/.test(String(o.stateId)) && !ids.has(o.stateId)) erro('saida-solta', `saída aponta para um bloco que não existe (${o.stateId})`, nome, chave, [...saida, 'stateId']);
      if (o.$connId) conns.set(o.$connId, [...(conns.get(o.$connId) || []), [...saida, '$connId']]);
      (o.conditions || []).forEach((c, j) => { if (c && c.comparison === 'notEquals' && (c.values || []).length > 1) aviso('diferente-de-varios', '"diferente de" com mais de um valor: no código público do Builder, basta ser diferente de um deles, e a saída vale quase sempre; prefira uma condição por valor', nome, chave, [...saida, 'conditions', j, 'values']); });
      if (!(o.conditions || []).length) aviso('saida-sem-condicao', 'saída condicional sem condições', nome, chave, [...saida, 'conditions']);
    });
    const padrao = b.$defaultOutput && b.$defaultOutput.stateId;
    if (padrao && padrao !== 'fallback' && !/\{\{/.test(padrao) && !ids.has(padrao)) erro('padrao-solto', `saída padrão aponta para um bloco que não existe (${padrao})`, nome, chave, [chave, '$defaultOutput', 'stateId']);
    // "fallback" é o id do bloco "Exceções": o Builder recusa publicar a saída se o bloco não existe.
    if (padrao === 'fallback' && !ids.has('fallback')) erro('sem-excecoes', 'saída padrão para o tratamento de exceções (fallback), mas o fluxo não tem o bloco "Exceções"', nome, chave, [chave, '$defaultOutput', 'stateId']);
    const marcar = (x) => { if (x && typeof x === 'object') { for (const k of ['$id']) if (typeof x[k] === 'string') innerIds.set(x[k], (innerIds.get(x[k]) || 0) + 1); } };
    for (const a of b.$contentActions || []) { marcar(a); marcar(a.action); }
    F.acoes(b).forEach(marcar);
    (b.$conditionOutputs || []).forEach(marcar);
    for (const campo of ['$enteringCustomActions', '$leavingCustomActions']) {
      (b[campo] || []).forEach((a, i) => {
        const onde = [chave, campo, i];
        if (/^ExecuteScript(V2)?$/.test(a.type) && (!a.settings || !String(a.settings.source || '').trim())) erro('script-vazio', `ação "${a.$title}" sem código`, nome, chave, a.settings ? [...onde, 'settings', 'source'] : onde);
        if (a.type === 'SetVariable' && (!a.settings || !a.settings.variable)) erro('variavel-vazia', `ação "${a.$title}" sem nome de variável`, nome, chave, a.settings ? [...onde, 'settings', 'variable'] : onde);
        if (a.type === 'Redirect' && (!a.settings || !String(a.settings.address || '').trim())) erro('redirect-sem-endereco', `ação "${a.$title}" redireciona sem endereço (o serviço de destino)`, nome, chave, a.settings ? [...onde, 'settings', 'address'] : onde);
      });
    }
  }
  // Repetições: o achado aponta para a segunda ocorrência (a primeira que repete).
  titulos.forEach((chaves, t) => { if (chaves.length > 1) aviso('titulo-repetido', `${chaves.length} blocos com o título "${t}"`, undefined, undefined, [chaves[1], '$title']); });
  conns.forEach((onde, c) => { if (onde.length > 1) erro('connid-repetido', `$connId ${c} usado em ${onde.length} saídas`, undefined, undefined, onde[1]); });
  const repetidos = [...innerIds].filter(([, n]) => n > 1).length;
  if (repetidos) aviso('id-interno-repetido', `${repetidos} $id interno(s) repetido(s) entre blocos; ocorre em fluxos reais com blocos duplicados no Builder, mas ao CLONAR por código renove os ids (cloneBlock já faz)`);

  // Alcançabilidade a partir do bloco inicial. Redirecionamentos a outros bots não aparecem aqui.
  if (raizes.length === 1) {
    const mapa = new Map(lista.map(([, b]) => [b.id, b]));
    const visto = new Set(); const fila = [raizes[0][1].id];
    while (fila.length) {
      const id = fila.pop(); if (visto.has(id) || !mapa.has(id)) continue; visto.add(id);
      const b = mapa.get(id);
      (b.$conditionOutputs || []).forEach((o) => fila.push(o.stateId));
      if (b.$defaultOutput && b.$defaultOutput.stateId) fila.push(b.$defaultOutput.stateId);
    }
    for (const [chave, b] of lista) if (!visto.has(b.id) && b.id !== 'fallback') aviso('inalcancavel', 'bloco não é alcançado a partir do início (pode ser acionado por ação global ou redirecionamento)', b.$title, chave);
  }
  achados.push(...nomesSemDefinicao(fluxo, contexto));
  for (const a of SF.acharSegredos(fluxo, contexto)) {
    // global: o caminho é dentro das ações globais, e não do mapa de blocos.
    achados.push({ nivel: 'aviso', regra: SF.REGRA, msg: SF.mensagem(a), bloco: a.bloco, blocoId: a.blocoId ?? undefined, global: !a.blocoId, caminho: a.blocoId ? [a.blocoId, ...a.caminho] : a.caminho });
  }
  return { achados, erros: achados.filter((a) => a.nivel === 'erro').length, avisos: achados.filter((a) => a.nivel === 'aviso').length };
}

module.exports = { validarFluxo };
