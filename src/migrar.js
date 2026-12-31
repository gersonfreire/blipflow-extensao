'use strict';
// migrar: atualiza especificações de subbot e roteiros de antes da 0.4.1 para o formato de hoje, para os
// avisos de compatibilidade sumirem.
//
// - Especificação com mensagens ou menu no bloco inicial: ganha o bloco inicial "Abertura", que só espera
//   a primeira mensagem e segue para o bloco antigo (o mesmo bloco que o subbot gerar já cria sozinho), e
//   "inicio" passa a apontar para ele.
// - Roteiro: cada cenário que hoje roda com "oi" acrescentado no começo ganha o "oi" escrito no começo de
//   "respostas" e o título do bloco inicial no começo de "caminho" (quando o cenário confere o caminho).
//
// Muda só o trecho do texto que precisa mudar, para manter o estilo do arquivo (listas numa linha só,
// recuo, CRLF, BOM). Antes de devolver, confere: o fluxo gerado pela especificação nova é igual ao de hoje
// e cada cenário do roteiro passa pelos mesmos blocos, com o mesmo resultado em cada conferência, sem o
// aviso. migrar não grava nada; gravarMigracao grava o que foi conferido.
const fs = require('fs');
const path = require('path');
const F = require('./flow');
const C = require('./conversa');
const { gerarSubbot, migrarInicio } = require('./subbot');

const semBom = (t) => String(t).replace(/^\uFEFF/, '');
const lerTexto = (arq) => fs.readFileSync(arq, 'utf8');

// Igualdade de valores JSON, sem olhar a ordem das chaves.
function igual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => igual(x, b[i]));
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && igual(a[k], b[k]));
}

// ---------- o texto JSON com a posição de cada valor ----------

// Árvore de nós { tipo: 'objeto' | 'lista' | 'valor', inicio, fim, membros: [{ chave, inicioChave, no }], itens }.
function mapear(texto) {
  let i = texto.charCodeAt(0) === 0xFEFF ? 1 : 0;
  const erro = (m) => { throw new Error(`JSON inválido na posição ${i}: ${m}`); };
  const espacos = () => { while (i < texto.length && ' \t\r\n'.includes(texto[i])) i++; };
  const fimTexto = (p) => {
    for (let j = p + 1; j < texto.length; j++) {
      if (texto[j] === '\\') j++;
      else if (texto[j] === '"') return j + 1;
    }
    i = p; return erro('texto sem aspas de fechamento');
  };
  const escalar = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
  const valor = () => {
    espacos();
    const inicio = i;
    if (texto[i] === '{') {
      i++; const membros = [];
      espacos();
      if (texto[i] === '}') { i++; return { tipo: 'objeto', inicio, fim: i, membros }; }
      for (;;) {
        espacos();
        if (texto[i] !== '"') erro('esperava o nome de uma chave');
        const inicioChave = i; i = fimTexto(i);
        const chave = JSON.parse(texto.slice(inicioChave, i));
        espacos();
        if (texto[i] !== ':') erro('esperava ":"');
        i++;
        membros.push({ chave, inicioChave, no: valor() });
        espacos();
        if (texto[i] === ',') { i++; continue; }
        if (texto[i] === '}') { i++; return { tipo: 'objeto', inicio, fim: i, membros }; }
        erro('esperava "," ou "}"');
      }
    }
    if (texto[i] === '[') {
      i++; const itens = [];
      espacos();
      if (texto[i] === ']') { i++; return { tipo: 'lista', inicio, fim: i, itens }; }
      for (;;) {
        itens.push(valor());
        espacos();
        if (texto[i] === ',') { i++; continue; }
        if (texto[i] === ']') { i++; return { tipo: 'lista', inicio, fim: i, itens }; }
        erro('esperava "," ou "]"');
      }
    }
    if (texto[i] === '"') { i = fimTexto(i); return { tipo: 'valor', inicio, fim: i }; }
    escalar.lastIndex = i;
    const m = escalar.exec(texto);
    if (!m) erro('valor inesperado');
    i += m[0].length;
    return { tipo: 'valor', inicio, fim: i };
  };
  const raiz = valor();
  espacos();
  if (i < texto.length) erro('sobra texto depois do JSON');
  return raiz;
}

const membro = (no, chave) => (no && no.tipo === 'objeto' ? no.membros.find((m) => m.chave === chave) || null : null);
function noEm(no, caminho) {
  for (const k of caminho) {
    if (!no) return null;
    if (typeof k === 'number') no = no.tipo === 'lista' ? no.itens[k] || null : null;
    else { const m = membro(no, k); no = m ? m.no : null; }
  }
  return no;
}

// O recuo da linha, quando a posição é o primeiro caractere da linha que não é espaço; senão null.
function recuoDaLinha(texto, pos) {
  let j = pos;
  while (j > 0 && (texto[j - 1] === ' ' || texto[j - 1] === '\t')) j--;
  return j === 0 || texto[j - 1] === '\n' ? texto.slice(j, pos) : null;
}

// Edições: { inicio, fim, texto } (troca o trecho [inicio, fim) pelo texto).
function aplicar(texto, edicoes) {
  const ordem = [...edicoes].sort((a, b) => b.inicio - a.inicio || b.fim - a.fim);
  let r = texto;
  for (const e of ordem) r = r.slice(0, e.inicio) + e.texto + r.slice(e.fim);
  return r;
}

// Um item novo no começo da lista, no estilo dela. item(recuo, eol) devolve o texto do item.
function noComecoDaLista(texto, lista, item, eol) {
  if (!lista.itens.length) return { inicio: lista.inicio, fim: lista.fim, texto: `[${item(null, eol)}]` };
  const primeiro = lista.itens[0];
  const recuo = recuoDaLinha(texto, primeiro.inicio);
  if (recuo === null) return { inicio: primeiro.inicio, fim: primeiro.inicio, texto: `${item(null, eol)}, ` };
  return { inicio: primeiro.inicio, fim: primeiro.inicio, texto: `${item(recuo, eol)},${eol}${recuo}` };
}

// Uma chave nova antes de outra chave do objeto (ou no fim, sem a outra), no estilo do objeto.
function chaveNova(texto, objeto, chave, valorTexto, antesDe, eol) {
  const par = `${JSON.stringify(chave)}: ${valorTexto}`;
  if (!objeto.membros.length) return { inicio: objeto.inicio, fim: objeto.fim, texto: `{ ${par} }` };
  const alvo = antesDe && membro(objeto, antesDe);
  if (alvo) {
    const recuo = recuoDaLinha(texto, alvo.inicioChave);
    return { inicio: alvo.inicioChave, fim: alvo.inicioChave, texto: recuo === null ? `${par}, ` : `${par},${eol}${recuo}` };
  }
  const ultimo = objeto.membros[objeto.membros.length - 1];
  const recuo = recuoDaLinha(texto, ultimo.inicioChave);
  return { inicio: ultimo.no.fim, fim: ultimo.no.fim, texto: recuo === null ? `, ${par}` : `,${eol}${recuo}${par}` };
}

const eolDe = (texto) => (texto.includes('\r\n') ? '\r\n' : '\n');

// ---------- especificação ----------

const ehEspecificacao = (dados) => !!dados && typeof dados === 'object' && !Array.isArray(dados) && Array.isArray(dados.blocos);

// { depois (texto), spec (a nova), migracao ({ bloco, abertura } ou null), mudancas (textos) }.
function planejarEspecificacao(texto) {
  const spec = JSON.parse(semBom(texto));
  const { spec: nova, migracao } = migrarInicio(spec);
  if (!migracao) return { depois: texto, spec, migracao: null, mudancas: [] };
  const raiz = mapear(texto);
  const eol = eolDe(texto);
  const edicoes = [];
  const mInicio = membro(raiz, 'inicio');
  const valorInicio = JSON.stringify(migracao.abertura);
  if (mInicio) edicoes.push({ inicio: mInicio.no.inicio, fim: mInicio.no.fim, texto: valorInicio });
  else edicoes.push(chaveNova(texto, raiz, 'inicio', valorInicio, 'blocos', eol));
  const blocos = membro(raiz, 'blocos').no;
  // O bloco novo no estilo do primeiro bloco: em várias linhas se ele estiver assim.
  const primeiro = blocos.itens[0];
  const recuoInterno = primeiro && primeiro.tipo === 'objeto' && primeiro.membros.length ? recuoDaLinha(texto, primeiro.membros[0].inicioChave) : null;
  const pares = [`"titulo": ${JSON.stringify(migracao.abertura)}`, `"proximo": ${JSON.stringify(migracao.bloco)}`];
  edicoes.push(noComecoDaLista(texto, blocos, (recuo, quebra) => (recuo !== null && recuoInterno !== null
    ? `{${quebra}${pares.map((p) => recuoInterno + p).join(`,${quebra}`)}${quebra}${recuo}}`
    : `{ ${pares.join(', ')} }`), eol));
  const depois = aplicar(texto, edicoes);
  if (!igual(JSON.parse(semBom(depois)), nova)) throw new Error('a especificação reescrita não ficou como a esperada; nada foi mudado (avise quem mantém o blipflow)');
  return {
    depois, spec: nova, migracao,
    mudancas: [
      mInicio ? `"inicio": ${JSON.stringify(spec.inicio)} → ${valorInicio}` : `"inicio": ${valorInicio} (novo)`,
      `bloco ${valorInicio} no começo de "blocos": espera a primeira mensagem do usuário e segue para ${JSON.stringify(migracao.bloco)}, que continua com as mensagens de sempre`,
    ],
  };
}

// ---------- roteiro ----------

// Os cenários que rodam hoje com a abertura acrescentada ganham a abertura escrita.
// { depois, mudancas, cenarios (nomes migrados), antes e novo (resultados do roteiro), problemas }.
async function planejarRoteiro(arquivo, texto, { lido, preferirAbertura = false } = {}) {
  const antes = await C.rodarRoteiro(arquivo, { texto, lido, preferirAbertura });
  const dados = JSON.parse(semBom(texto));
  const comLista = Array.isArray(dados.cenarios);
  const raizTitulo = C.raizQueSoEspera(lido.fluxo);
  const raiz = mapear(texto);
  const eol = eolDe(texto);
  const esperado = JSON.parse(JSON.stringify(dados));
  const edicoes = [];
  const migrados = [];
  antes.cenarios.forEach((c, i) => {
    if (!c.aberturaAutomatica) return;
    const caminho = comLista ? ['cenarios', i] : [];
    const no = noEm(raiz, caminho);
    const original = comLista ? dados.cenarios[i] : dados;
    const alvo = comLista ? esperado.cenarios[i] : esperado;
    const valor = JSON.stringify(c.abertura);
    const resp = membro(no, 'respostas');
    if (resp) edicoes.push(noComecoDaLista(texto, resp.no, () => valor, eol));
    else edicoes.push(chaveNova(texto, no, 'respostas', `[${valor}]`, 'esperado', eol));
    alvo.respostas = [c.abertura, ...(original.respostas || [])];
    const noCaminho = noEm(no, ['esperado', 'caminho']);
    const comCaminho = !!(raizTitulo && noCaminho && noCaminho.tipo === 'lista');
    if (comCaminho) {
      edicoes.push(noComecoDaLista(texto, noCaminho, () => JSON.stringify(raizTitulo), eol));
      alvo.esperado.caminho = [raizTitulo, ...original.esperado.caminho];
    }
    migrados.push({ nome: c.nome, caminho: comCaminho });
  });
  if (!migrados.length) return { depois: texto, mudancas: [], cenarios: [], antes, novo: antes, problemas: [] };
  const depois = aplicar(texto, edicoes);
  if (!igual(JSON.parse(semBom(depois)), esperado)) throw new Error('o roteiro reescrito não ficou como o esperado; nada foi mudado (avise quem mantém o blipflow)');
  const novo = await C.rodarRoteiro(arquivo, { texto: depois, lido, preferirAbertura: false });
  const problemas = compararRoteiros(antes, novo);
  const abertura = JSON.stringify(antes.cenarios.find((c) => c.aberturaAutomatica).abertura);
  const comCaminho = migrados.filter((m) => m.caminho).length;
  const mudancas = [`${migrados.length} cenário(s) com ${abertura} no começo de "respostas"${comCaminho ? `, ${comCaminho === migrados.length ? 'todos' : comCaminho} com ${JSON.stringify(raizTitulo)} no começo de "caminho"` : ''}:`,
    ...migrados.map((m) => `  ${m.nome}`)];
  return { depois, mudancas, cenarios: migrados.map((m) => m.nome), antes, novo, problemas };
}

// O mesmo resultado em cada cenário: os mesmos blocos, o mesmo fim e as mesmas conferências ok ou não
// (o texto do "caminho" muda com a abertura escrita). Não compara variáveis: um script com a hora pode mudar.
// semAbertura: cobra também que o aviso de roteiro antigo suma (o que o migrar promete).
function compararRoteiros(antes, novo, { semAbertura = true } = {}) {
  const p = [];
  if (antes.cenarios.length !== novo.cenarios.length) return [`o roteiro tinha ${antes.cenarios.length} cenário(s) e ficou com ${novo.cenarios.length}`];
  antes.cenarios.forEach((a, i) => {
    const n = novo.cenarios[i];
    const blocos = (x) => x.resultado.passos.map((s) => s.titulo).join(' → ');
    if (a.ok !== n.ok) p.push(`${a.nome}: ${a.ok ? 'passava e passaria a falhar' : 'falhava e passaria'}`);
    else if (blocos(a) !== blocos(n)) p.push(`${a.nome}: a conversa passaria por outros blocos (${blocos(n)})`);
    else if (a.resultado.fim.motivo !== n.resultado.fim.motivo || a.resultado.fim.bloco !== n.resultado.fim.bloco) p.push(`${a.nome}: a conversa terminaria de outro jeito`);
    else if (a.verificacoes.map((v) => v.ok).join() !== n.verificacoes.map((v) => v.ok).join()) p.push(`${a.nome}: o resultado das conferências mudaria`);
    else if (semAbertura && n.aberturaAutomatica) p.push(`${a.nome}: continuaria com o aviso de roteiro de antes da 0.4.1`);
  });
  return p;
}

// ---------- os dois juntos ----------

// arquivo: uma especificação de subbot (com o roteiro dela, se tiver) ou um roteiro.
// roteiro: outro roteiro para a especificação; fluxo: o fluxo do roteiro, quando o arquivo é um roteiro
// sem "fluxo"; modelo e servicos: como no subbot gerar.
// Devolve { arquivos: [{ arquivo, tipo, antes, depois, mudou, mudancas }], conferencia: [textos ok],
// problemas: [textos], mudou, ok }. Nada é gravado.
async function migrar(arquivo, { roteiro: arqRoteiro, fluxo: arqFluxo, modelo, servicos } = {}) {
  const texto = lerTexto(arquivo);
  let dados;
  try { dados = JSON.parse(semBom(texto)); } catch (e) { throw new Error(`${arquivo} não é um JSON válido: ${e.message}`); }
  const arquivos = []; const conferencia = []; const problemas = [];
  let lido = null; let preferirAbertura = false; let arqDoRoteiro = null;
  if (ehEspecificacao(dados)) {
    if (arqFluxo) throw new Error('--fluxo só vale para um roteiro; o fluxo de uma especificação é o que ela gera');
    const base = path.dirname(path.resolve(arquivo));
    const opcoes = { base, modelo: modelo ? F.lerFluxo(modelo).fluxo : null, servicos };
    const hoje = gerarSubbot(dados, opcoes);
    if (hoje.erros.length) throw new Error(`a especificação ${arquivo} tem ${hoje.erros.length} problema(s); corrija antes de migrar:\n  ✗ ${hoje.erros.join('\n  ✗ ')}`);
    const s = planejarEspecificacao(texto);
    if (s.migracao) {
      const novo = gerarSubbot(s.spec, opcoes);
      const avisoDeAntes = (a) => a.includes('o bloco inicial tem mensagens ou menu');
      if (novo.erros.length) problemas.push(`a especificação nova teria problema(s): ${novo.erros.join('; ')}`);
      else if (!igual(novo.fluxo, hoje.fluxo)) problemas.push('o fluxo gerado pela especificação nova seria diferente do de hoje');
      else if (novo.migracao) problemas.push('a especificação nova continuaria com o aviso de antes da 0.4.1');
      else if (!igual(novo.avisos, hoje.avisos.filter((a) => !avisoDeAntes(a)))) problemas.push('a especificação nova teria outros avisos');
      else conferencia.push(`o fluxo gerado pela especificação nova é igual ao de hoje (${F.blocos(hoje.fluxo).length} blocos), sem o aviso do bloco inicial`);
    }
    arquivos.push({ arquivo, tipo: 'especificacao', antes: texto, depois: s.depois, mudou: s.depois !== texto, mudancas: s.mudancas });
    lido = F.abrir(hoje.fluxo);
    preferirAbertura = !!hoje.migracao;
    arqDoRoteiro = arqRoteiro || (typeof dados.roteiro === 'string' && dados.roteiro ? path.resolve(base, dados.roteiro) : null);
  } else {
    if (arqRoteiro) throw new Error('--roteiro só vale com uma especificação de subbot');
    if (!dados || typeof dados !== 'object' || Array.isArray(dados) || !(Array.isArray(dados.cenarios) || Array.isArray(dados.respostas))) {
      throw new Error(`${arquivo} não parece uma especificação de subbot (sem "blocos") nem um roteiro (sem "cenarios" nem "respostas")`);
    }
    arqDoRoteiro = arquivo;
    const base = path.dirname(path.resolve(arquivo));
    const caminho = arqFluxo || (typeof dados.fluxo === 'string' && dados.fluxo ? path.resolve(base, dados.fluxo) : null);
    if (!caminho) throw new Error(`${arquivo} não diz qual é o fluxo ("fluxo": "caminho.json"); informe --fluxo`);
    lido = F.lerFluxo(caminho);
  }
  if (arqDoRoteiro) {
    const textoRoteiro = lerTexto(arqDoRoteiro);
    const r = await planejarRoteiro(arqDoRoteiro, textoRoteiro, { lido, preferirAbertura });
    problemas.push(...r.problemas.map((x) => `roteiro: ${x}`));
    if (r.cenarios.length && !r.problemas.length) conferencia.push(`roteiro: ${r.cenarios.length} cenário(s) migrado(s) com o mesmo resultado de hoje, sem o aviso de antes da 0.4.1 (${r.novo.cenarios.filter((c) => c.ok).length} de ${r.novo.cenarios.length} ok)`);
    arquivos.push({ arquivo: arqDoRoteiro, tipo: 'roteiro', antes: textoRoteiro, depois: r.depois, mudou: r.depois !== textoRoteiro, mudancas: r.mudancas });
  }
  const mudou = arquivos.some((a) => a.mudou);
  return { arquivos, conferencia, problemas, mudou, ok: !problemas.length };
}

// Grava os arquivos que mudaram, se o texto no disco ainda for o da prévia. Devolve a lista gravada.
function gravarMigracao(plano) {
  if (!plano.ok) throw new Error('a migração não passou na conferência; nada foi gravado');
  const mudaram = plano.arquivos.filter((a) => a.mudou);
  for (const a of mudaram) if (lerTexto(a.arquivo) !== a.antes) throw new Error(`${a.arquivo} mudou desde a prévia; rode o migrar de novo. Nada foi gravado`);
  for (const a of mudaram) fs.writeFileSync(a.arquivo, a.depois, 'utf8');
  return mudaram.map((a) => a.arquivo);
}

// ---------- diff de texto, para a prévia ----------

// Diff unificado de linhas, com contexto. Os arquivos são pequenos e as mudanças, poucas.
function diffTexto(antes, depois, { nome = 'arquivo', contexto = 3, marca = 'migrado' } = {}) {
  if (antes === depois) return '';
  const a = semBom(antes).replace(/\r\n/g, '\n').split('\n');
  const b = semBom(depois).replace(/\r\n/g, '\n').split('\n');
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  let fa = a.length; let fb = b.length;
  while (fa > ini && fb > ini && a[fa - 1] === b[fb - 1]) { fa--; fb--; }
  const ma = a.slice(ini, fa); const mb = b.slice(ini, fb);
  // LCS do meio.
  const t = Array.from({ length: ma.length + 1 }, () => new Array(mb.length + 1).fill(0));
  for (let i = ma.length - 1; i >= 0; i--) for (let j = mb.length - 1; j >= 0; j--) t[i][j] = ma[i] === mb[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const ops = [];
  for (let k = 0; k < ini; k++) ops.push([' ', a[k], k, k]);
  let i = 0; let j = 0;
  while (i < ma.length || j < mb.length) {
    if (i < ma.length && j < mb.length && ma[i] === mb[j]) { ops.push([' ', ma[i], ini + i, ini + j]); i++; j++; }
    else if (i < ma.length && (j === mb.length || t[i + 1][j] >= t[i][j + 1])) { ops.push(['-', ma[i], ini + i, ini + j]); i++; }
    else { ops.push(['+', mb[j], ini + i, ini + j]); j++; }
  }
  for (let k = 0; fa + k < a.length; k++) ops.push([' ', a[fa + k], fa + k, fb + k]);
  const linhas = [`--- ${nome}`, `+++ ${nome} (${marca})`];
  const mudancas = ops.map((o, k) => (o[0] === ' ' ? -1 : k)).filter((k) => k >= 0);
  let k = 0;
  while (k < mudancas.length) {
    let fim = k;
    while (fim + 1 < mudancas.length && mudancas[fim + 1] - mudancas[fim] <= 2 * contexto + 1) fim++;
    const de = Math.max(0, mudancas[k] - contexto); const ate = Math.min(ops.length - 1, mudancas[fim] + contexto);
    const trecho = ops.slice(de, ate + 1);
    const na = trecho.filter((o) => o[0] !== '+').length; const nb = trecho.filter((o) => o[0] !== '-').length;
    linhas.push(`@@ -${trecho[0][2] + 1},${na} +${trecho[0][3] + 1},${nb} @@`);
    trecho.forEach((o) => linhas.push(`${o[0]}${o[1]}`));
    k = fim + 1;
  }
  return linhas.join('\n');
}

// O texto que o CLI imprime (e a extensão mostra no painel Saída).
function relatorioMigracao(plano, { relativo = (a) => a, diff = true, gravados = null } = {}) {
  const l = [];
  if (!plano.mudou) {
    l.push(`Já está no formato novo: ${plano.arquivos.map((a) => relativo(a.arquivo)).join(' e ')} sem nada a migrar.`);
    return l.join('\n');
  }
  for (const a of plano.arquivos) {
    l.push(`${relativo(a.arquivo)} (${a.tipo === 'especificacao' ? 'especificação' : 'roteiro'})${a.mudou ? '' : ': nada a mudar'}`);
    a.mudancas.forEach((m) => l.push(`  ${m.startsWith('  ') ? '    ' + m.trim() : '~ ' + m}`));
  }
  if (plano.conferencia.length) { l.push('', 'Conferido:'); plano.conferencia.forEach((c) => l.push(`  ✓ ${c}`)); }
  if (plano.problemas.length) { l.push('', 'A migração mudaria o resultado:'); plano.problemas.forEach((p) => l.push(`  ✗ ${p}`)); }
  if (diff) for (const a of plano.arquivos.filter((x) => x.mudou)) l.push('', diffTexto(a.antes, a.depois, { nome: relativo(a.arquivo) }));
  l.push('');
  if (gravados) l.push(`Gravado: ${gravados.map(relativo).join(', ')}.`);
  else if (!plano.ok) l.push('Nada foi gravado.');
  else l.push('Prévia: nada foi gravado. Para gravar, rode de novo com --confirmar.');
  return l.join('\n');
}

module.exports = { migrar, gravarMigracao, relatorioMigracao, diffTexto, planejarEspecificacao, planejarRoteiro, compararRoteiros, mapear, membro, noEm, recuoDaLinha, igual, eolDe, semBom };
