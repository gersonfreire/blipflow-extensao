'use strict';
// renomear-variavel: troca o nome de uma variável em todos os lugares em que ela aparece (src/variaveis.js):
// no fluxo, nas ações globais, nos roteiros que apontam para o fluxo e, numa especificação de subbot, nos
// scripts e menus que ela cita. Só arquivos locais; nada fala com o Blip.
//
// Muda no texto só o nome, em cada posição: recuo, ordem das chaves, CRLF e BOM ficam como estavam. Antes de
// devolver, confere: o nome velho não sobra em nenhum uso, o número de usos do novo é o esperado e cada
// roteiro dá o mesmo resultado de antes. planejar não grava nada; gravar grava o que foi conferido.
// O que não dá para trocar com segurança vira aviso: nome montado na hora, nome que já existe, variável que
// ninguém grava aqui (pode vir do roteador), ações globais que ficaram de fora.
const fs = require('fs');
const path = require('path');
const F = require('./flow');
const C = require('./conversa');
const V = require('./variaveis');
const { compararRoteiros } = require('./migrar');
const { gerarSubbot } = require('./subbot');

const { plural } = V;
const RE_NOVO = /^[A-Za-z_][A-Za-z0-9_]*$/;
const semBom = (t) => t.replace(/^\uFEFF/, '');
const igualSemCaixa = (a, b) => a !== b && a.toLowerCase() === b.toLowerCase();
const doContexto = (u, nome) => u.origem === 'contexto' && u.nome === nome;
const lista = (l, max = 5) => l.slice(0, max).join('; ') + (l.length > max ? `; e mais ${l.length - max}` : '');

// Confere os dois nomes. Lança com o motivo quando não servem.
function conferirNomes(de, para) {
  const r = V.lerReferencia(de);
  if (!r) throw new Error(`"${de}" não é um nome de variável`);
  if (r.origem !== 'contexto') throw new Error(`"${de}" não é uma variável de contexto${r.origem === 'recurso' ? ': é um Recurso, e o nome dele é dado no portal' : r.origem === 'sistema' ? ': é uma variável do próprio Blip' : ', é da configuração do bot'}`);
  if (r.campo || r.nome !== de.trim()) throw new Error(`informe só o nome da variável: "${r.nome}"`);
  if (!RE_NOVO.test(para)) throw new Error(`o nome novo "${para}" não serve: use letras sem acento, números e _, sem começar por número`);
  if (V.PREFIXOS_SISTEMA.has(para.toLowerCase())) throw new Error(`o nome novo "${para}" não serve: o Blip usa {{${para}.…}} para as variáveis dele`);
  if (de.trim() === para) throw new Error('o nome novo é igual ao atual');
}

// Aplica as trocas [{ inicio, fim, texto }] num texto, de trás para a frente. Posições repetidas contam uma vez.
function aplicar(texto, trocas) {
  const unicas = [...new Map(trocas.map((t) => [t.inicio, t])).values()].sort((a, b) => b.inicio - a.inicio);
  return unicas.reduce((s, t) => s.slice(0, t.inicio) + t.texto + s.slice(t.fim), texto);
}

// Lugares em que o nome aparece sem ser a variável: títulos, comentários e nomes de dentro dos scripts.
function citacoes(lidos, nome) {
  const re = new RegExp(`(?<![\\p{L}\\p{N}_$])${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_$])`, 'gu');
  const saida = [];
  const noScript = (fonte, usados, onde) => {
    const linhas = new Set();
    for (const m of fonte.matchAll(re)) if (!usados.has(m.index)) linhas.add(fonte.slice(0, m.index).split('\n').length);
    if (linhas.size) saida.push({ tipo: 'script', onde, linhas: [...linhas] });
  };
  for (const l of lidos) {
    if (l.tipo === 'script') { noScript(l.texto, new Set(l.usos.filter((u) => doContexto(u, nome)).map((u) => u.inicio)), path.basename(l.arquivo || 'script')); continue; }
    if (l.tipo !== 'fluxo' && l.tipo !== 'acoes-globais') continue;
    const lido = l.tipo === 'fluxo' ? F.abrir(l.dados) : { fluxo: {}, globais: l.dados };
    const usados = (id) => new Set(l.usos.filter((u) => u.forma === 'script' && doContexto(u, nome) && u.acaoId === id).map((u) => u.inicio));
    for (const b of [...F.blocos(lido.fluxo).map(([, x]) => x), ...(lido.globais ? [lido.globais] : [])]) {
      if (new RegExp(re.source, 'u').test(b.$title || '')) saida.push({ tipo: 'titulo', onde: `bloco "${b.$title}"` });
      for (const a of F.acoes(b)) {
        if (new RegExp(re.source, 'u').test(a.$title || '')) saida.push({ tipo: 'titulo', onde: `ação "${a.$title}"` });
        if (a.settings && typeof a.settings.source === 'string') noScript(a.settings.source, usados(a.$id), `${b.$title} · ${a.$title || a.type}`);
      }
    }
  }
  return saida;
}

// O nome aparece entre aspas no script de um nome montado, fora dos usos já achados? É o sinal mais forte de
// que ele é usado ali: getVariableAsync(n) numa função chamada com 'cpf'.
function citadoEntreAspas(lidos, montado, nome) {
  const l = lidos.find((x) => x.arquivo === montado.arquivo && x.montados.includes(montado));
  const fonte = l.tipo === 'script' ? l.texto : montado.caminho.reduce((o, k) => (o == null ? o : o[k]), l.dados);
  if (typeof fonte !== 'string') return false;
  const caminho = montado.caminho.join('\u0000');
  const usados = new Set(l.usos.filter((u) => u.caminho.join('\u0000') === caminho).map((u) => u.inicio));
  for (let i = fonte.indexOf(nome); i >= 0; i = fonte.indexOf(nome, i + 1)) {
    const q = fonte[i - 1];
    if (!usados.has(i) && q && '\'"`'.includes(q) && fonte[i + nome.length] === q) return true;
  }
  return false;
}

// ---------- conferência ----------

// A especificação com o código dos scripts no lugar do nome do arquivo, para gerar com o texto ainda não gravado.
function comCodigo(spec, base, textoDe) {
  const s = F.clonar(spec);
  const ler = (arquivo) => { const alvo = path.resolve(base, arquivo); const t = textoDe(alvo); return t === null ? null : semBom(t); };
  for (const b of s.blocos || []) {
    for (const item of [...[].concat((b && b.antes) || []), ...[].concat((b && b.depois) || [])]) {
      const d = item && item.script;
      if (d && typeof d.arquivo === 'string') { const t = ler(d.arquivo); if (t !== null) { d.codigo = t; delete d.arquivo; } }
    }
    const m = b && b.menu; const arqMenu = typeof m === 'string' ? m : m && m.arquivo;
    if (typeof arqMenu === 'string') { const t = ler(arqMenu); if (t !== null) { b.menu = { ...JSON.parse(t), ...(m && typeof m === 'object' ? m : {}) }; delete b.menu.arquivo; } }
  }
  return s;
}

// Os usos de um fluxo como texto comparável, com o nome velho trocado pelo novo.
const assinatura = (fluxo, de, para) => V.usosDoFluxo(fluxo).usos.map((u) => JSON.stringify([doContexto(u, de) ? para : u.nome, u.origem, u.campo, u.acesso, u.tipo, u.caminho])).sort().join('\n');

const titulosHttp = (fluxo) => F.blocos(fluxo).flatMap(([, b]) => F.acoes(b)).filter((a) => a.type === 'ProcessHttp').map((a) => a.$title);

// ---------- o plano ----------

// arquivos: caminhos ou { texto, arquivo }: um fluxo ou uma especificação de subbot, e mais o que se quiser
// (ações globais, roteiros). roteiros: inclui sozinho os roteiros do fluxo (false desliga). simular: roda os
// roteiros antes e depois para comparar (executa os scripts do fluxo no simulador; false desliga).
// Devolve { de, para, arquivos: [{ arquivo, tipo, antes, depois, mudou, usos, copias, diff }], gravam, leem,
//   existentes, montados, citacoes, avisos, problemas, conferencia, mudou, ok }. Nada é gravado.
async function planejar({ arquivos, de, para, roteiros = true, simular = true } = {}) {
  de = String(de === undefined ? '' : de).trim(); para = String(para === undefined ? '' : para).trim();
  conferirNomes(de, para);
  const avisos = []; const problemas = []; const conferencia = [];
  const entradas = [].concat(arquivos || []);
  if (!entradas.length) throw new Error('informe o fluxo ou a especificação de subbot');
  const nomeDe = (e) => (typeof e === 'string' ? e : e.arquivo || null);
  const base = V.lerArquivos(entradas);
  const principais = base.lidos.filter((l) => l.tipo === 'fluxo' || l.tipo === 'especificacao');
  if (principais.length > 1) {
    throw new Error(principais.some((l) => l.tipo === 'especificacao') && principais.some((l) => l.tipo === 'fluxo')
      ? 'informe a especificação ou o fluxo, não os dois: o fluxo de uma especificação sai de novo com o subbot gerar'
      : 'informe um fluxo por vez');
  }
  let principal = principais[0] || null;
  const mostrar = (abs) => (principal && principal.arquivo && path.isAbsolute(principal.arquivo) ? abs : path.relative(process.cwd(), abs) || abs);

  // Os roteiros: os que apontam para o fluxo, ou o da especificação.
  const extras = [];
  if (principal && principal.arquivo && roteiros) {
    const pasta = path.dirname(path.resolve(principal.arquivo));
    if (principal.tipo === 'especificacao') {
      const r = principal.dados.roteiro;
      if (typeof r === 'string' && r) { const alvo = path.resolve(pasta, r); if (fs.existsSync(alvo)) extras.push(mostrar(alvo)); else avisos.push(`o roteiro ${r}, citado na especificação, não existe`); }
    } else {
      const perto = V.roteirosDoFluxo(principal.arquivo);
      extras.push(...perto.doFluxo.map(mostrar));
      const dados = new Set(entradas.map(nomeDe).filter(Boolean).map((a) => path.resolve(a)));
      const soltos = perto.semFluxo.filter((x) => path.dirname(x) === pasta && !dados.has(x) && V.lerUsos(x).usos.some((u) => doContexto(u, de))).map(mostrar);
      if (soltos.length) avisos.push(`${soltos.length === 1 ? 'este roteiro usa' : 'estes roteiros usam'} "${de}" e não ${soltos.length === 1 ? 'diz' : 'dizem'} de que fluxo ${soltos.length === 1 ? 'é' : 'são'}; se for deste, inclua no comando: ${lista(soltos)}`);
    }
  }
  const { lidos, faltando } = V.lerArquivos([...entradas, ...extras]);
  if (principal) principal = lidos.find((l) => l.tipo === principal.tipo);
  faltando.forEach((f) => avisos.push(`${mostrar(f)} é citado e não existe; não foi conferido`));

  const usos = lidos.flatMap((l) => l.usos);
  const deles = usos.filter((u) => doContexto(u, de));
  const vistos = deles.filter((u) => !u.copia && !u.implicito);
  if (!deles.length) {
    const perto = [...new Set(usos.filter((u) => u.origem === 'contexto' && igualSemCaixa(u.nome, de)).map((u) => u.nome))];
    const erro = new Error(`"${de}" não aparece em ${lidos.map((l) => l.arquivo || l.tipo).join(', ')}${perto.length ? `; com outras maiúsculas: ${perto.join(', ')}` : ''}`);
    erro.codigo = 'nao-encontrada'; throw erro;
  }

  // As trocas de cada arquivo.
  const trocas = new Map(lidos.map((l) => [l, l.usos.filter((u) => doContexto(u, de) && !u.implicito).map((u) => ({ inicio: u.deslocamento, fim: u.fimDeslocamento, texto: para, uso: u }))]));

  // Nome novo já em uso.
  const existentes = usos.filter((u) => doContexto(u, para) && !u.copia);
  for (const u of existentes.filter((x) => x.naChave)) {
    const irma = deles.find((x) => x.naChave && x.arquivo === u.arquivo && x.caminho.length === u.caminho.length && x.caminho.slice(0, -1).join('\u0000') === u.caminho.slice(0, -1).join('\u0000'));
    if (irma) problemas.push(`${V.lugarDoUso(irma)}: ${irma.bloco}, ${irma.onde}, já tem "${de}" e "${para}" lado a lado`);
  }

  // Nomes que o subbot gerar dá sozinho: a troca na especificação não chega neles, ou muda outro nome junto.
  for (const i of usos.filter((u) => u.implicito && u.acesso === 'grava')) {
    const daEntrada = i.nome === `${de}Opcao` && vistos.some((u) => u.arquivo === i.arquivo && u.caminho.join() === i.caminho.join());
    const chave = /menu/.test(i.onde) ? '"saida" no menu' : '"campo" no destino';
    if (i.nome === de) problemas.push(`${i.bloco}: "${de}" é o nome que o gerador dá sozinho (${i.onde}); escreva ${chave} com o nome que quer`);
    else if (daEntrada) problemas.push(`${i.bloco}: o menu não tem "saida", e renomear a entrada mudaria também "${i.nome}"; escreva "saida": "${i.nome}" no menu antes`);
  }

  // Especificação: o fluxo gerado antes e depois. Os títulos automáticos das chamadas HTTP levam o nome da
  // variável, e os roteiros acham a resposta simulada por eles: o título muda junto no roteiro.
  const gerados = principal && principal.tipo === 'especificacao' && !problemas.length ? gerarAntesDepois() : null;
  function gerarAntesDepois() {
    if (!principal.arquivo) return null;
    const pasta = path.dirname(path.resolve(principal.arquivo));
    const textos = (qual) => (alvo) => { const l = lidos.find((x) => x.arquivo && path.resolve(x.arquivo) === alvo); return !l ? null : qual === 'antes' ? l.texto : aplicar(l.texto, trocas.get(l)); };
    const gerar = (texto, qual) => gerarSubbot(comCodigo(JSON.parse(semBom(texto)), pasta, textos(qual)), { base: pasta });
    const antes = gerar(principal.texto, 'antes');
    if (antes.erros.length) { avisos.push(`a especificação tem ${plural(antes.erros.length, 'erro', 'erros')} no subbot gerar (${antes.erros[0]}); o fluxo gerado não foi comparado`); return null; }
    const depois = gerar(aplicar(principal.texto, trocas.get(principal)), 'depois');
    if (depois.erros.length) { problemas.push(`o subbot gerar recusaria a especificação nova: ${depois.erros.join('; ')}`); return null; }
    if (assinatura(antes.fluxo, de, para) !== assinatura(depois.fluxo, de, para)) problemas.push(`o fluxo gerado ficaria diferente em outros pontos além do nome${V.usosDoFluxo(depois.fluxo).usos.some((u) => doContexto(u, de)) ? `: "${de}" continuaria nele, como nome padrão do gerador` : ''}`);
    else conferencia.push('o fluxo que o subbot gerar monta usa o nome novo nos mesmos lugares');
    const ta = titulosHttp(antes.fluxo); const td = titulosHttp(depois.fluxo);
    const mudados = new Map(ta.map((t, i) => [t, td[i]]).filter(([a, d]) => a !== d));
    return { antes, depois, mudados };
  }
  const P = require('./posicao');
  if (gerados && gerados.mudados.size) {
    for (const l of lidos.filter((x) => x.tipo === 'roteiro')) {
      const indice = P.indexar(l.texto);
      const partes = [[l.dados, []], ...(Array.isArray(l.dados.cenarios) ? l.dados.cenarios.map((c, i) => [c, ['cenarios', i]]) : [])];
      for (const [c, cam] of partes) {
        if (!c || typeof c !== 'object') continue;
        if (typeof c.http === 'string') avisos.push(`${l.arquivo}: as respostas HTTP vêm de ${c.http}; o título automático ${[...gerados.mudados.keys()].map((t) => `"${t}"`).join(', ')} muda com a variável, confira nesse arquivo`);
        (Array.isArray(c.http) ? c.http : []).forEach((h, i) => {
          if (!h || !gerados.mudados.has(h.titulo)) return;
          const caminho = [...cam, 'http', i, 'titulo']; const x = P.intervalo(indice, caminho); const p = P.linhaColuna(indice, x.inicio);
          trocas.get(l).push({ inicio: x.inicio, fim: x.fim, texto: JSON.stringify(gerados.mudados.get(h.titulo)), uso: { nome: de, tipo: 'roteiro', acesso: 'le', arquivo: l.arquivo, bloco: c.nome ? `cenário "${c.nome}"` : 'todos os cenários', onde: 'título da resposta HTTP, que o gerador tira do nome da variável', caminho, linha: p.linha, coluna: p.coluna, naChave: false } });
        });
      }
    }
  }

  const planos = lidos.map((l) => {
    const t = trocas.get(l);
    const depois = aplicar(l.texto, t);
    const us = [...new Map(t.map((x) => [x.inicio, x.uso])).values()];
    return { arquivo: l.arquivo, tipo: l.tipo, antes: l.texto, depois, mudou: depois !== l.texto, usos: us.filter((u) => !u.copia), copias: us.filter((u) => u.copia).length, diff: diffDeUsos(l, depois, t) };
  });

  // 1. O nome velho não sobra e nada além dele mudou.
  if (!problemas.length) {
    planos.forEach((p, i) => {
      const novo = V.lerUsos({ texto: p.depois, arquivo: p.arquivo }, { tipo: p.tipo }).usos.filter((u) => !u.implicito);
      const velho = lidos[i].usos.filter((u) => !u.implicito);
      const ok = novo.length === velho.length && novo.every((u, k) => u.nome === (doContexto(velho[k], de) ? para : velho[k].nome) && u.acesso === velho[k].acesso);
      if (!ok) throw new Error(`a troca em ${p.arquivo || p.tipo} não ficou como o esperado; nada foi mudado (avise quem mantém o blipflow)`);
    });
    conferencia.unshift(`nenhum uso de "${de}" sobrou, e nada além do nome mudou`);
  }

  // 2. Os roteiros dão o mesmo resultado.
  if (simular && principal && !problemas.length) {
    const abrir = (qual) => (principal.tipo === 'fluxo' ? F.abrir(JSON.parse(semBom(qual === 'antes' ? principal.texto : planos[lidos.indexOf(principal)].depois))) : gerados ? F.abrir(gerados[qual].fluxo) : null);
    const antes = abrir('antes'); const depois = abrir('depois');
    const preferirAbertura = !!(gerados && gerados.antes.migracao);
    for (const p of antes ? planos.filter((x) => x.tipo === 'roteiro' && x.arquivo) : []) {
      try {
        const a = await C.rodarRoteiro(p.arquivo, { texto: p.antes, lido: antes, preferirAbertura });
        const d = await C.rodarRoteiro(p.arquivo, { texto: p.depois, lido: depois, preferirAbertura });
        const dif = compararRoteiros(a, d, { semAbertura: false });
        if (dif.length) problemas.push(...dif.map((x) => `${p.arquivo}: ${x}`));
        else conferencia.push(`${p.arquivo}: ${plural(a.cenarios.length, 'cenário', 'cenários')} com o mesmo resultado de antes (${d.cenarios.filter((x) => x.ok).length} ok)`);
      } catch (e) { avisos.push(`${p.arquivo} não rodou no simulador (${e.message}); o resultado não foi comparado`); }
    }
  }

  // Avisos do que a troca não alcança.
  const montados = lidos.flatMap((l) => l.montados).filter((m) => !m.copia && V.podeSer(m, de)).map((m) => ({ ...m, citado: citadoEntreAspas(lidos, m, de) }));
  const variantes = (n) => [...new Set(usos.filter((u) => u.origem === 'contexto' && !u.copia && igualSemCaixa(u.nome, n)).map((u) => u.nome))];
  const vDe = variantes(de).filter((n) => n !== para); const vPara = variantes(para).filter((n) => n !== de);
  if (vDe.length) avisos.push(`também existe ${vDe.map((n) => `"${n}"`).join(', ')}, com outras maiúsculas: não foi trocado; confira se é a mesma variável`);
  if (vPara.length) avisos.push(`já existe ${vPara.map((n) => `"${n}"`).join(', ')}, que só difere do nome novo nas maiúsculas`);
  const noBot = lidos.some((l) => l.tipo === 'fluxo' || l.tipo === 'acoes-globais' || l.tipo === 'especificacao');
  if (noBot && !deles.some((u) => u.acesso === 'grava' && u.tipo !== 'roteiro')) avisos.push(`ninguém grava "${de}" aqui: se ela vem do roteador, de outro bot ou das ações globais, o nome novo vai chegar vazio`);
  if (principal && principal.tipo === 'fluxo' && !F.abrir(principal.dados).globais && !lidos.some((l) => l.tipo === 'acoes-globais')) avisos.push('as ações globais ficam em outro arquivo e não foram conferidas: baixe com pull --parte acoes-globais e inclua o arquivo no comando, se o bot tem alguma');
  if (deles.some((u) => /campo da fila$/.test(u.onde) && !u.implicito)) avisos.push(`"${de}" é também o campo que vai para os extras do contato: a regra de atendimento do Desk precisa passar a ler "${para}"`);
  if (principal && principal.arquivo) {
    const abs = path.resolve(principal.arquivo);
    const mudados = new Set(planos.filter((p) => p.mudou && p.arquivo && (p.tipo === 'script' || p.tipo === 'menu')).map((p) => path.resolve(p.arquivo)));
    const irmas = []; // especificações da mesma pasta que também usam a variável
    for (const { arquivo, dados } of V.jsonsPerto(principal.arquivo, /(^|\.)subbot\.json$/i, 0)) {
      if (arquivo === abs || V.tipoDoArquivo(dados) !== 'especificacao') continue;
      const u = V.usosDaEspecificacao(dados);
      if (principal.tipo === 'fluxo') { if (u.usos.some((x) => doContexto(x, de))) irmas.push(mostrar(arquivo)); continue; }
      const comuns = u.arquivos.map((x) => path.resolve(path.dirname(arquivo), x.arquivo)).filter((x) => mudados.has(x));
      if (comuns.length) avisos.push(`${mostrar(arquivo)} usa o mesmo ${comuns.map((x) => path.basename(x)).join(', ')}, que muda aqui`);
    }
    if (irmas.length) avisos.push(`"${de}" também está em ${lista(irmas)}: se este fluxo sai de uma especificação, renomeie nela e gere de novo, senão o subbot gerar traz o nome velho de volta`);
  }
  const conta = (acesso) => vistos.filter((u) => u.acesso === acesso).length;
  return {
    de, para, arquivos: planos, gravam: conta('grava'), leem: conta('le'), existentes, montados, citacoes: citacoes(lidos, de),
    avisos, problemas, conferencia, mudou: planos.some((p) => p.mudou), ok: !problemas.length,
  };
}

// Grava os arquivos que mudaram, se o texto no disco ainda for o da prévia. Com o nome novo já em uso, só com
// aceitarExistente: as duas variáveis passariam a ser uma. Devolve a lista gravada.
function gravar(plano, { aceitarExistente = false } = {}) {
  if (!plano.ok) throw new Error('a troca não passou na conferência; nada foi gravado');
  if (plano.existentes.length && !aceitarExistente) throw new Error(`"${plano.para}" já existe e as duas variáveis virariam uma só; nada foi gravado`);
  const mudaram = plano.arquivos.filter((a) => a.mudou);
  if (mudaram.some((a) => !a.arquivo)) throw new Error('há um texto sem arquivo; nada foi gravado');
  for (const a of mudaram) if (fs.readFileSync(a.arquivo, 'utf8') !== a.antes) throw new Error(`${a.arquivo} mudou desde a prévia; rode de novo. Nada foi gravado`);
  for (const a of mudaram) fs.writeFileSync(a.arquivo, a.depois, 'utf8');
  return mudaram.map((a) => a.arquivo);
}

// ---------- diff ----------

const LARGURA = 160; const MARGEM = 60;

// Uma entrada por linha que muda: { linha, onde, antes, depois }. A linha é a do arquivo; quando ela é longa
// (o código de um script é uma linha só no JSON), mostra a linha do código ou do texto, e de uma linha ainda
// longa, o trecho em volta de cada troca.
function diffDeUsos(l, depois, trocas) {
  const la = l.texto.split(/\r?\n/); const ld = depois.split(/\r?\n/);
  let dd = null;
  const valor = (dados, caminho) => caminho.reduce((o, k) => (o == null ? o : o[k]), dados);
  const grupos = new Map(); // linha mostrada -> { linha, a, b, trocas: [{ inicio, tamanho, novo, onde }] }
  const unicas = [...new Map(trocas.map((t) => [t.inicio, t])).values()].sort((x, y) => x.inicio - y.inicio);
  for (const { uso: u, inicio, fim, texto } of unicas) {
    if (u.copia) continue;
    const onde = [u.bloco, u.onde].filter(Boolean).join(' · ');
    let a = la[u.linha - 1]; let b = ld[u.linha - 1]; let chave = `${u.linha}`; let i = u.coluna - 1;
    const longa = a.length > LARGURA || b.length > LARGURA;
    const va = l.tipo !== 'script' && !u.naChave && longa ? valor(l.dados, u.caminho) : null;
    if (typeof va === 'string' && (u.forma === 'script' || va.includes('\n'))) {
      if (!dd) dd = JSON.parse(semBom(depois));
      const n = va.slice(0, u.inicio).split('\n').length - 1;
      a = va.split('\n')[n]; b = valor(dd, u.caminho).split('\n')[n];
      chave = `${u.linha}:${n}`; i = u.inicio - (va.lastIndexOf('\n', u.inicio - 1) + 1);
    }
    if (!grupos.has(chave)) grupos.set(chave, { linha: u.linha, a, b, trocas: [] });
    grupos.get(chave).trocas.push({ inicio: i, tamanho: fim - inicio, novo: texto.length, onde });
  }
  const itens = [];
  for (const { linha, a, b, trocas: ts } of grupos.values()) {
    const lugar = (x) => [...new Set(x.map((t) => t.onde))].join('; ');
    if (a.length <= LARGURA && b.length <= LARGURA) { itens.push({ linha, onde: lugar(ts), antes: a, depois: b }); continue; }
    const recorte = (s, de, ate) => `${de > 0 ? '…' : ''}${s.slice(Math.max(0, de), ate)}${ate < s.length ? '…' : ''}`;
    let desvio = 0; let k = 0;
    while (k < ts.length) {
      // As trocas próximas ficam no mesmo trecho.
      let f = k; while (f + 1 < ts.length && ts[f + 1].inicio - (ts[f].inicio + ts[f].tamanho) < MARGEM) f++;
      const grupo = ts.slice(k, f + 1); const soma = grupo.reduce((x, t) => x + t.novo - t.tamanho, 0);
      const de = ts[k].inicio - MARGEM; const ate = ts[f].inicio + ts[f].tamanho + MARGEM;
      itens.push({ linha, onde: lugar(grupo), antes: recorte(a, de, ate), depois: recorte(b, de + (de > 0 ? desvio : 0), ate + desvio + soma) });
      desvio += soma; k = f + 1;
    }
  }
  return itens;
}

// O diff de um arquivo do plano, em texto. Não é um patch: mostra só as linhas que mudam, com o lugar de cada uma.
function diffTexto(a, { nome = a.arquivo || a.tipo } = {}) {
  if (!a.mudou) return '';
  const l = [`--- ${nome}`, `+++ ${nome} (renomeado)`];
  a.diff.forEach((d) => l.push(`@@ linha ${d.linha} · ${d.onde} @@`, `-${d.antes}`, `+${d.depois}`));
  if (a.copias) l.push(`(e ${plural(a.copias, 'cópia que o Builder guarda', 'cópias que o Builder guarda')} para desenhar a mensagem)`);
  return l.join('\n');
}

// Troca o caminho dos arquivos do plano pelo nome a mostrar.
const comNomes = (p, relativo) => (t) => p.arquivos.reduce((x, a) => (a.arquivo ? x.replaceAll(a.arquivo, relativo(a.arquivo)) : x), t);

// Os avisos do plano numa lista só, prontos para mostrar.
function avisosDoPlano(p, { relativo = (a) => a } = {}) {
  const l = [];
  if (p.existentes.length) l.push(`"${p.para}" já existe (${plural(p.existentes.length, 'uso', 'usos')}, o primeiro em ${V.lugarDoUso(p.existentes[0], relativo)}): com a troca, as duas variáveis viram uma só`);
  for (const m of p.montados) {
    const pedaco = m.prefixo || m.sufixo ? `montado com ${[m.prefixo && `"${m.prefixo}" no começo`, m.sufixo && `"${m.sufixo}" no fim`].filter(Boolean).join(' e ')}` : 'montado na hora';
    l.push(`${V.lugarDoUso(m, relativo)}: nome de variável ${m.inteiro ? 'com o campo montado' : pedaco}, que ${m.citado ? `provavelmente dá em "${p.de}" (o nome está entre aspas nesse script)` : `pode dar em "${p.de}"`}; não foi trocado, confira: ${m.trecho}`);
  }
  l.push(...p.avisos.map(comNomes(p, relativo)));
  if (p.citacoes.length) l.push(`"${p.de}" fica como está onde não é a variável (títulos, comentários e nomes de dentro dos scripts): ${lista(p.citacoes.map((c) => `${c.onde}${c.linhas ? `, ${c.linhas.length === 1 ? 'linha' : 'linhas'} ${c.linhas.join(', ')} do código` : ''}`))}`);
  return l;
}

// rodape: a frase final do comando (gravado, prévia ou por que não gravou).
function relatorio(p, { relativo = (a) => a, diff = true, gravados = null, aceitarExistente = false, rodape = true } = {}) {
  const nome = (a) => (a.arquivo ? relativo(a.arquivo) : a.tipo);
  const mudaram = p.arquivos.filter((a) => a.mudou);
  const l = [`${p.de} → ${p.para}: ${plural(p.gravam + p.leem, 'uso', 'usos')} (${V.contagem(p)}) em ${plural(mudaram.length, 'arquivo', 'arquivos')}`];
  mudaram.forEach((a) => l.push(`  ~ ${nome(a)} (${V.NOMES_TIPO[a.tipo]}): ${plural(a.usos.length, 'uso', 'usos')}`));
  const semUso = p.arquivos.filter((a) => !a.mudou);
  if (semUso.length) l.push(`  · sem uso: ${semUso.map(nome).join(', ')}`);
  if (p.conferencia.length) { l.push('', 'Conferido:'); p.conferencia.forEach((c) => l.push(`  ✓ ${comNomes(p, relativo)(c)}`)); }
  const avisos = avisosDoPlano(p, { relativo });
  if (avisos.length) { l.push('', 'Atenção:'); avisos.forEach((a) => l.push(`  ! ${a}`)); }
  if (p.problemas.length) { l.push('', 'Não dá para trocar assim:'); p.problemas.forEach((x) => l.push(`  ✗ ${comNomes(p, relativo)(x)}`)); }
  if (diff) mudaram.forEach((a) => l.push('', diffTexto(a, { nome: nome(a) })));
  if (!rodape) return l.join('\n');
  l.push('');
  if (gravados) l.push(`Gravado: ${gravados.map(relativo).join(', ')}.${p.arquivos.some((a) => a.tipo === 'especificacao') ? ' Gere o fluxo de novo com o subbot gerar.' : ''}`);
  else if (!p.ok) l.push('Nada foi gravado.');
  else if (p.existentes.length && !aceitarExistente) l.push(`Nada foi gravado: "${p.para}" já existe. Escolha outro nome ou, se as duas devem mesmo virar uma, use --aceitar-existente com --confirmar.`);
  else l.push('Prévia: nada foi gravado. Para gravar, rode de novo com --confirmar.');
  return l.join('\n');
}

module.exports = { planejar, gravar, relatorio, diffTexto, avisosDoPlano, conferirNomes };
