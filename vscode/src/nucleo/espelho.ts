// Onde e como cada script do fluxo vira um arquivo .js no disco (o "espelho"), para o serviço de
// JavaScript do VS Code dar o IntelliSense certo: um diretório por ação, com um jsconfig.json que
// escolhe ES5 (Executar script) ou ECMAScript recente com as APIs do Script 2.0 (Executar script 2.0).
// O fluxo continua sendo a fonte: o espelho é reescrito a partir dele ao abrir e gravado de volta no
// fluxo (setScript) ao salvar. Não depende do VS Code.
import * as crypto from 'crypto';
import * as path from 'path';

export const ARQUIVO_META = 'blipflow-acao.json';
export const TIPOS_V2 = 'blip-script-v2.d.ts';

export interface MetaEspelho {
  fluxo: string;          // caminho do arquivo do fluxo no disco
  blocoId: string;        // chave do bloco no JSON
  acaoId: string;         // $id da ação
  bloco: string;          // títulos, só para mostrar
  acao: string;
  v2: boolean;
  funcao: string;
  entradas: string[];
  saida: string | null;
  fonteAoAbrir: string;   // o código do fluxo quando o espelho foi escrito (para notar mudança por fora)
}

const curto = (s: string, n = 10) => crypto.createHash('sha256').update(s).digest('hex').slice(0, n);

// Nome seguro para arquivo e pasta em Windows, Linux e macOS.
export function nomeSeguro(s: string, max = 60): string {
  const limpo = String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
  const r = limpo.slice(0, max).trim();
  return r && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(r) ? r : `_${r || 'sem-nome'}`;
}

// Pasta e arquivo do espelho de uma ação. raiz: pasta de armazenamento da extensão.
export function localDoEspelho(raiz: string, fluxo: string, blocoId: string, acaoId: string, bloco: string, acao: string): { pasta: string; arquivo: string } {
  const pasta = path.join(raiz, 'scripts', curto(path.resolve(fluxo)), `${nomeSeguro(bloco, 40)} ${curto(blocoId + '\u0000' + acaoId, 6)}`);
  return { pasta, arquivo: path.join(pasta, `${nomeSeguro(acao)}.js`) };
}

// O "target" do jsconfig de um script ES5. O TypeScript 6, que vem no VS Code, marca "es5" como erro no
// painel Problemas, e o 7 não aceita mais; "es2015" é o menor que todos aceitam. Quem mantém o
// autocompletar no ES5 é o "lib", que não muda.
export const TARGET_ES5 = 'es2015';

// jsconfig.json do diretório de uma ação. tipos: pasta com o blip-script-v2.d.ts.
export function jsconfig(v2: boolean, arquivoJs: string, tipos: string): object {
  const alvo = v2 ? 'es2022' : 'es5';
  const files = [path.basename(arquivoJs)];
  if (v2) files.push(path.join(tipos, TIPOS_V2).split(path.sep).join('/'));
  return { compilerOptions: { target: v2 ? alvo : TARGET_ES5, lib: [alvo], checkJs: false, allowJs: true, noEmit: true, types: [] }, files };
}

// O que fazer ao salvar o espelho, comparando o código do fluxo agora com o de quando o espelho foi aberto.
export function conferirAntesDeGravar(fonteNoFluxo: string | null, meta: MetaEspelho, novo: string): 'gravar' | 'igual' | 'mudou-por-fora' | 'acao-sumiu' {
  if (fonteNoFluxo === null) return 'acao-sumiu';
  const n = (s: string) => s.replace(/\r\n/g, '\n');
  if (n(fonteNoFluxo) === n(novo)) return 'igual';
  if (n(fonteNoFluxo) !== n(meta.fonteAoAbrir)) return 'mudou-por-fora';
  return 'gravar';
}

// A menor troca de texto que leva de "antes" a "depois": { inicio, fim, texto } em deslocamentos de "antes".
export function menorTroca(antes: string, depois: string): { inicio: number; fim: number; texto: string } {
  let ini = 0;
  const max = Math.min(antes.length, depois.length);
  while (ini < max && antes.charCodeAt(ini) === depois.charCodeAt(ini)) ini++;
  let fa = antes.length; let fd = depois.length;
  while (fa > ini && fd > ini && antes.charCodeAt(fa - 1) === depois.charCodeAt(fd - 1)) { fa--; fd--; }
  return { inicio: ini, fim: fa, texto: depois.slice(ini, fd) };
}

// Texto curto que descreve a ação (tooltip e cabeçalho).
export function resumoDaAcao(m: Pick<MetaEspelho, 'v2' | 'funcao' | 'entradas' | 'saida'>): string {
  const tipo = m.v2 ? 'Executar script 2.0 (ExecuteScriptV2)' : 'Executar script (ExecuteScript, ES5)';
  const entradas = m.entradas.length ? m.entradas.join(', ') : 'nenhuma';
  return `${tipo} · ${m.funcao}(${entradas})${m.saida ? ` → ${m.saida}` : ''}`;
}
