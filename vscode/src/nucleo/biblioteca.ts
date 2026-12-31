// Biblioteca de funções guardada no projeto (uma pasta com biblioteca.json e um .js por função): de que
// função é um arquivo aberto, os achados no código da função e no biblioteca.json, e o jsconfig.json
// da pasta. Não depende do VS Code; a lógica é a do blipflow (src/biblioteca.js).
import * as fs from 'fs';
import * as path from 'path';
import { api, FuncaoBiblioteca } from './api';
import { Diagnostico, diagnosticosDoScript } from './diagnosticos';
import { TARGET_ES5 } from './espelho';

export const ARQUIVO_BIBLIOTECA = 'biblioteca.json';
export const TIPOS_V2_BIBLIOTECA = path.join('tipos', 'blip-script-v2.d.ts');

// A função a que pertence um .js: a pasta dele tem um biblioteca.json que cita o arquivo. null se não for.
export function funcaoDoArquivo(arquivo: string): { pasta: string; v2: boolean; funcao: FuncaoBiblioteca } | null {
  const pasta = path.dirname(arquivo);
  if (!fs.existsSync(path.join(pasta, ARQUIVO_BIBLIOTECA))) return null;
  let b;
  try { b = api.lerBiblioteca(pasta); } catch { return null; }
  if (path.resolve(b.pasta) !== path.resolve(pasta)) return null;
  const alvo = path.resolve(arquivo).toLowerCase();
  const f = b.funcoes.find((x) => path.resolve(x.caminho).toLowerCase() === alvo);
  if (!f) return null;
  const { codigo: _c, ...funcao } = f;
  return { pasta: b.pasta, v2: b.v2, funcao };
}

// Achados no código de uma função (o texto do editor), nas faixas do editor.
export function diagnosticosDaFuncao(fonte: string, f: { funcao: string | null; entradas: string[] }, v2: boolean): Diagnostico[] {
  return diagnosticosDoScript(fonte, { funcao: f.funcao ?? undefined, entradas: f.entradas, v2, biblioteca: true });
}

// Achados do biblioteca.json (o texto do editor, salvo ou não), cada um no trecho do caminho dele; os
// problemas sem caminho (um .js avulso, por exemplo) ficam na primeira linha.
export function diagnosticosDoManifesto(texto: string, arquivo: string): Diagnostico[] {
  const r = api.biblioteca(path.dirname(arquivo), { manifesto: texto });
  const out: Diagnostico[] = [];
  for (const p of r.problemas) {
    let faixa = { linha: 0, coluna: 0, fimLinha: 0, fimColuna: 1 };
    if (p.caminho) {
      try {
        const x = api.localizar(texto.replace(/^\uFEFF/, ''), p.caminho);
        faixa = { linha: x.linha - 1, coluna: x.coluna - 1, fimLinha: x.fimLinha - 1, fimColuna: x.fimColuna - 1 };
      } catch { /* fica na primeira linha */ }
    }
    out.push({ faixa, nivel: p.nivel, msg: p.msg, regra: 'biblioteca', origem: 'blipflow biblioteca' });
  }
  return out;
}

// jsconfig.json da pasta da Biblioteca: ES5 (como o Executar script) ou, com "v2", ES2022 e os tipos do
// Script 2.0 copiados para tipos/ da pasta.
export function jsconfigDaBiblioteca(v2: boolean, target = v2 ? 'es2022' : TARGET_ES5): object {
  const alvo = v2 ? 'es2022' : 'es5';
  return { compilerOptions: { target, lib: [alvo], checkJs: false, allowJs: true, noEmit: true, types: [] }, include: ['*.js', ...(v2 ? [TIPOS_V2_BIBLIOTECA.split(path.sep).join('/')] : [])] };
}

export const textoDoJsconfig = (o: object) => JSON.stringify(o, null, 2) + '\n';
// O jsconfig.json que a extensão gravava até a 0.7.0, com o "target" que o VS Code passou a marcar como
// erro. Só o texto exato de antes conta: um arquivo que a pessoa mudou fica como está.
export const jsconfigDeAntes = (texto: string) => texto.replace(/\r\n/g, '\n') === textoDoJsconfig(jsconfigDaBiblioteca(false, 'es5'));

// Texto do painel Saída para o "Conferir Biblioteca".
export function textoDaBiblioteca(pasta: string): { texto: string; erros: number; avisos: number } {
  const r = api.biblioteca(pasta);
  return { texto: api.relatorioBiblioteca(r), erros: r.erros, avisos: r.avisos };
}
