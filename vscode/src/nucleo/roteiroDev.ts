// Roteiro do bot DEV passo a passo: lê o docs/teste-no-dev.md (a fonte única do roteiro) e o divide em
// partes e passos, com os comandos de cada passo, as saídas esperadas e as linhas da tabela de
// resultados que o passo responde. Classifica cada comando (leitura, gravação, editar antes, preparo) e
// monta a tabela de resultados preenchida. Não roda nada: quem manda os comandos ao terminal é o painel.

export type TipoComando = 'leitura' | 'gravacao' | 'editar' | 'preparo';
export interface Comando { linha: string; tipo: TipoComando; motivo?: string; extra?: boolean }
export type Trecho =
  | { tipo: 'texto'; md: string }
  | { tipo: 'comandos'; comandos: Comando[] }
  | { tipo: 'esperado'; texto: string };
export interface Passo { id: string; parte: string; titulo: string; trechos: Trecho[]; resultados: number[] }
export interface Parte { id: string; titulo: string; intro: Trecho[]; passos: Passo[] }
export interface LinhaResultado { n: number; ponto: string; onde: string; supoe: string }
export interface Roteiro { titulo: string; intro: Trecho[]; partes: Parte[]; passos: Passo[]; resultados: LinhaResultado[] }

export type Estado = 'pendente' | 'ok' | 'falhou' | 'nao-feito';
export interface Marca { estado: Estado; obs?: string }
export interface EstadoRoteiro { passos: Record<string, Marca>; resultados: Record<string, Marca> }

// Partes que não viram passos: o que não se testa e a tabela (lida à parte).
const FORA = /^(O que fica de fora|Resultados)$/i;
const PLACEHOLDER_REPO = /C:\\caminho\\do\\blipflow/g;

// ---- comandos ----

// Classifica uma linha de PowerShell do roteiro. A ordem importa: gravação vence editar.
export function classificar(linhaOriginal: string): Comando {
  const linha = linhaOriginal.replace(PLACEHOLDER_REPO, '$repo').trim();
  if (/^\$(repo|bot)\s*=/.test(linha) || /^function bf\b/.test(linha) || /^mkdir teste-dev\s*$/.test(linha)) {
    return { linha, tipo: 'preparo', motivo: 'O painel já define $repo, $bot e o bf e cria a pasta teste-dev no terminal dele.' };
  }
  if (/^cd \$repo$/.test(linha)) return { linha: 'Push-Location $repo', tipo: 'leitura', motivo: 'Entra no repositório; o Pop-Location no fim do bloco volta para a pasta do .env.' };
  if (/(^|\s)--confirmar(\s|$)/.test(linha)) return { linha, tipo: 'gravacao', motivo: 'Grava no bot. O painel escreve o comando no terminal sem apertar Enter.' };
  if (/TÍTULO D[OA] (BLOCO|AÇÃO)|nome-do-bot/.test(linha)) return { linha, tipo: 'editar', motivo: 'Troque o texto em maiúsculas (ou o nome do bot) antes de apertar Enter.' };
  return { linha, tipo: 'leitura' };
}

// Comandos de um bloco powershell. Um "cd" para o repositório ganha um Pop-Location no fim, para os
// comandos seguintes voltarem a ler o .env e o bots.json da pasta do terminal.
export function comandosDoBloco(linhas: string[]): Comando[] {
  const cmds = linhas.map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map(classificar);
  if (cmds.some((c) => c.linha === 'Push-Location $repo')) cmds.push({ linha: 'Pop-Location', tipo: 'leitura', motivo: 'Volta para a pasta do .env e do bots.json.', extra: true });
  return cmds;
}

// O que o painel manda ao terminal antes do primeiro comando: os atalhos do "Antes de começar".
export function preambulo(repo: string, bot: string): string[] {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  return [
    `$repo = ${q(repo)}`,
    `$bot = ${q(bot)}`,
    'function bf { node "$repo\\bin\\blipflow.js" @args; Write-Host "[código $LASTEXITCODE]" }',
    'if (-not (Test-Path teste-dev)) { New-Item -ItemType Directory teste-dev | Out-Null }',
  ];
}

// ---- leitura do Markdown ----

interface Secao { nivel: number; titulo: string; linhas: string[] }

function secoes(md: string): { titulo: string; antes: string[]; lista: Secao[] } {
  const lista: Secao[] = [];
  const antes: string[] = [];
  let titulo = '';
  let atual: Secao | null = null;
  let emCodigo = false;
  for (const l of md.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(l)) emCodigo = !emCodigo;
    const m = !emCodigo && /^(#{1,3}) (.+)$/.exec(l);
    if (m && m[1].length === 1 && !titulo) { titulo = m[2].trim(); continue; }
    if (m && m[1].length >= 2) { atual = { nivel: m[1].length, titulo: m[2].trim(), linhas: [] }; lista.push(atual); continue; }
    (atual ? atual.linhas : antes).push(l);
  }
  return { titulo, antes, lista };
}

// Divide as linhas de um trecho em texto, blocos powershell (comandos) e blocos text (saída esperada).
export function trechos(linhas: string[]): Trecho[] {
  const out: Trecho[] = [];
  let texto: string[] = [];
  const fecharTexto = () => {
    const md = texto.join('\n').trim();
    if (md) out.push({ tipo: 'texto', md });
    texto = [];
  };
  for (let i = 0; i < linhas.length; i++) {
    const abre = /^(\s*)```(\w*)\s*$/.exec(linhas[i]);
    if (!abre) { texto.push(linhas[i]); continue; }
    const recuo = abre[1].length;
    const corpo: string[] = [];
    let j = i + 1;
    for (; j < linhas.length && !/^\s*```\s*$/.test(linhas[j]); j++) corpo.push(linhas[j].slice(Math.min(recuo, linhas[j].length - linhas[j].trimStart().length)));
    i = j;
    fecharTexto();
    if (abre[2] === 'powershell') out.push({ tipo: 'comandos', comandos: comandosDoBloco(corpo) });
    else out.push({ tipo: 'esperado', texto: corpo.join('\n') });
  }
  fecharTexto();
  return out;
}

// Números de resultado citados num texto: "resultado 1", "resultados 5 e 6", "resultados 27 a 30".
export function resultadosCitados(texto: string): number[] {
  const achados = new Set<number>();
  const re = /resultados? (\d+)((?:, \d+)*)(?: (e|a) (\d+))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) {
    const ini = Number(m[1]);
    achados.add(ini);
    for (const x of (m[2] || '').split(',').map((s) => s.trim()).filter(Boolean)) achados.add(Number(x));
    if (m[3] === 'e') achados.add(Number(m[4]));
    // "resultado 21 a linha" não é faixa: só vale "N a M" com M maior que N.
    if (m[3] === 'a' && Number(m[4]) > ini) for (let k = ini + 1; k <= Number(m[4]); k++) achados.add(k);
  }
  return [...achados].sort((a, b) => a - b);
}

// Um passo que só diz no texto para repetir a simulação "com `--confirmar`" (ex.: 6.2) ganha, ao lado
// de cada simulação de push, o mesmo comando com --confirmar, marcado como gravação.
function gravacaoDoTexto(p: Passo): void {
  const blocos = p.trechos.filter((t): t is Extract<Trecho, { tipo: 'comandos' }> => t.tipo === 'comandos');
  if (blocos.some((b) => b.comandos.some((c) => c.tipo === 'gravacao'))) return;
  if (!/com `--confirmar`/.test(textoDe(p.trechos))) return;
  for (const b of blocos) {
    const sims = b.comandos.filter((c) => /^bf (recursos )?push\b/.test(c.linha));
    for (const c of sims) b.comandos.push({ linha: `${c.linha} --confirmar`, tipo: 'gravacao', motivo: 'O roteiro pede o mesmo comando com --confirmar depois da simulação. O painel escreve o comando no terminal sem apertar Enter.', extra: true });
  }
}

const textoDe = (ts: Trecho[]) => ts.map((t) => (t.tipo === 'texto' ? t.md : '')).join('\n');

// Passos de uma parte: os ### (1.1, 2.3…); na Parte 5, os parágrafos "**A. …**"; na Parte 8, os itens
// numerados da lista.
function passosDaParte(parteId: string, titulo: string, sub: Secao[], linhas: string[]): { intro: Trecho[]; passos: Passo[] } {
  const passos: Passo[] = [];
  const novo = (id: string, titulo: string, ls: string[]) => passos.push({ id, parte: parteId, titulo, trechos: trechos(ls), resultados: [] });
  // Parágrafos em negrito com letra (Parte 5).
  const letras = linhas.findIndex((l) => /^\*\*[A-Z]\. /.test(l));
  const itens = linhas.findIndex((l) => /^\d+\. /.test(l));
  let intro: string[] = linhas;
  if (letras >= 0) {
    intro = linhas.slice(0, letras);
    let atual: { id: string; titulo: string; ls: string[] } | null = null;
    for (const l of linhas.slice(letras)) {
      const m = /^\*\*([A-Z])\. (.+?)\*\*\s*(.*)$/.exec(l);
      if (m) {
        if (atual) novo(atual.id, atual.titulo, atual.ls);
        atual = { id: `${parteId}.${m[1]}`, titulo: `${m[1]}. ${m[2].replace(/\s*\(resultados? [^)]*\)\.?$/, '').replace(/\.$/, '')}`, ls: [`**${m[1]}. ${m[2]}** ${m[3]}`] };
      } else if (atual) atual.ls.push(l);
    }
    if (atual) novo(atual.id, atual.titulo, atual.ls);
  } else if (itens >= 0 && !sub.length) {
    intro = linhas.slice(0, itens);
    let k = itens;
    for (; k < linhas.length; k++) {
      const m = /^(\d+)\. (.+)$/.exec(linhas[k]);
      if (!m) break;
      const titulo = m[2].replace(/\*\*|`/g, '').split(/[.:](\s|$)/)[0];
      novo(`${parteId}.${m[1]}`, titulo.length > 70 ? `${titulo.slice(0, 67)}…` : titulo, [linhas[k]]);
    }
    // O que vem depois da lista (ex.: "Anote o que viu…") fica no último item.
    const resto = linhas.slice(k).join('\n').trim();
    if (resto && passos.length) passos[passos.length - 1].trechos.push({ tipo: 'texto', md: resto });
  }
  // Parte sem subdivisão (ex.: Parte 7): um passo só, com o texto todo.
  if (letras < 0 && itens < 0 && !sub.length) {
    novo(parteId, titulo, linhas);
    intro = [];
  }
  for (const s of sub) {
    const m = /^(\d+\.\d+) (.+)$/.exec(s.titulo);
    novo(m ? m[1] : `${parteId}.${passos.length + 1}`, m ? m[2] : s.titulo, s.linhas);
  }
  return { intro: trechos(intro), passos };
}

// A tabela da seção "Resultados".
export function lerTabela(linhas: string[]): LinhaResultado[] {
  const out: LinhaResultado[] = [];
  for (const l of linhas) {
    if (!/^\|\s*\d+\s*\|/.test(l)) continue;
    const c = l.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
    out.push({ n: Number(c[0]), ponto: c[1] || '', onde: c[2] || '', supoe: c[3] || '' });
  }
  return out;
}

const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function lerRoteiro(md: string): Roteiro {
  const { titulo, antes, lista } = secoes(md);
  const partes: Parte[] = [];
  let resultados: LinhaResultado[] = [];
  for (let i = 0; i < lista.length; i++) {
    const s = lista[i];
    if (s.nivel !== 2) continue;
    const sub: Secao[] = [];
    for (let j = i + 1; j < lista.length && lista[j].nivel === 3; j++) sub.push(lista[j]);
    if (/^Resultados$/i.test(s.titulo)) { resultados = lerTabela(s.linhas); continue; }
    if (FORA.test(s.titulo)) continue;
    const mp = /^Parte (\d+): (.+)$/.exec(s.titulo);
    if (!mp) {
      // "O que você vai mexer", "Antes de começar": um passo só.
      const id = slug(s.titulo);
      partes.push({ id, titulo: s.titulo, intro: [], passos: [{ id, parte: id, titulo: s.titulo, trechos: trechos(s.linhas), resultados: [] }] });
      continue;
    }
    const { intro, passos } = passosDaParte(mp[1], mp[2].replace(/^./, (c) => c.toUpperCase()), sub, s.linhas);
    partes.push({ id: mp[1], titulo: `Parte ${mp[1]}: ${mp[2]}`, intro, passos });
  }
  const passos = partes.flatMap((p) => p.passos);
  for (const p of passos) gravacaoDoTexto(p);
  // Cada passo responde aos resultados que o texto dele cita e aos que a coluna "Onde" aponta para ele.
  for (const p of passos) p.resultados = resultadosCitados(`${p.titulo}\n${textoDe(p.trechos)}`);
  for (const r of resultados) {
    for (const onde of r.onde.split(/ e |,/).map((x) => x.trim().toLowerCase()).filter(Boolean)) {
      const alvo = passos.find((p) => p.id.toLowerCase() === onde || p.id === slug(onde));
      if (alvo && !alvo.resultados.includes(r.n)) alvo.resultados.push(r.n);
    }
  }
  for (const p of passos) p.resultados.sort((a, b) => a - b);
  return { titulo, intro: trechos(antes), partes, passos, resultados };
}

// ---- conferências e tabela ----

// Problemas de leitura que indicam que o roteiro mudou de forma e o painel precisa ser revisto.
export function conferirRoteiro(r: Roteiro): string[] {
  const problemas: string[] = [];
  if (!r.resultados.length) problemas.push('a seção "Resultados" não tem a tabela');
  const nums = r.resultados.map((x) => x.n);
  nums.forEach((n, i) => { if (n !== i + 1) problemas.push(`a tabela pula do resultado ${nums[i - 1] ?? 0} para o ${n}`); });
  const citados = new Set(r.passos.flatMap((p) => p.resultados));
  for (const n of nums) if (!citados.has(n)) problemas.push(`nenhum passo responde ao resultado ${n}`);
  if (!r.partes.some((p) => p.id === '1')) problemas.push('não achei a Parte 1');
  return problemas;
}

const celula = (s: string) => s.replace(/\r?\n/g, '<br>').replace(/\|/g, '\\|').trim();
const ROTULO: Record<Estado, string> = { pendente: '', ok: 'ok', falhou: 'falhou', 'nao-feito': 'não feito' };
const marcaTexto = (m?: Marca) => {
  if (!m || m.estado === 'pendente') return m?.obs ? celula(m.obs) : '';
  return celula(m.obs ? `${ROTULO[m.estado]}: ${m.obs}` : ROTULO[m.estado]);
};

export interface Contagem { total: number; ok: number; falhou: number; naoFeito: number; pendente: number }
export function contar(marcas: Array<Marca | undefined>): Contagem {
  const c: Contagem = { total: marcas.length, ok: 0, falhou: 0, naoFeito: 0, pendente: 0 };
  for (const m of marcas) {
    const e = m?.estado ?? 'pendente';
    if (e === 'ok') c.ok++; else if (e === 'falhou') c.falhou++; else if (e === 'nao-feito') c.naoFeito++; else c.pendente++;
  }
  return c;
}

// A tabela de resultados com a coluna "O que você viu" preenchida, mais a linha "Parte 8" e a lista dos
// passos que falharam, pronta para colar no canal ou no card.
export function tabelaDeResultados(r: Roteiro, estado: EstadoRoteiro, info: { bot?: string; data?: string } = {}): string {
  const linhas: string[] = [];
  const cab = ['Resultados do roteiro no bot DEV'];
  if (info.bot) cab.push(`bot ${info.bot}`);
  if (info.data) cab.push(info.data);
  linhas.push(`**${cab.join(' · ')}**`, '');
  linhas.push('| # | Ponto | Onde | O `blipflow` supõe | O que você viu |', '|---|---|---|---|---|');
  for (const x of r.resultados) linhas.push(`| ${x.n} | ${x.ponto} | ${x.onde} | ${x.supoe} | ${marcaTexto(estado.resultados[String(x.n)])} |`);
  const p8 = r.passos.filter((p) => p.parte === '8');
  if (p8.length) {
    const marcas = p8.map((p) => ({ p, m: estado.passos[p.id] })).filter(({ m }) => m && (m.estado !== 'pendente' || m.obs));
    const viu = marcas.map(({ p, m }) => `${p.id} ${marcaTexto(m)}`).join('; ');
    linhas.push(`| Parte 8 | Primeiro push pela extensão do VS Code, conferido no Builder | 8 | o mesmo resultado do CLI | ${viu} |`);
  }
  const falhas = r.passos.filter((p) => estado.passos[p.id]?.estado === 'falhou');
  if (falhas.length) {
    linhas.push('', 'Passos que falharam:', '');
    for (const p of falhas) linhas.push(`- ${p.id} ${p.titulo}${estado.passos[p.id].obs ? `: ${estado.passos[p.id].obs!.replace(/\r?\n/g, ' ')}` : ''}`);
  }
  const c = contar(r.resultados.map((x) => estado.resultados[String(x.n)]));
  linhas.push('', `${c.ok} ok, ${c.falhou} com falha, ${c.naoFeito} não feito(s) e ${c.pendente} sem resposta, de ${c.total}.`);
  return `${linhas.join('\n')}\n`;
}

export const estadoVazio = (): EstadoRoteiro => ({ passos: {}, resultados: {} });
