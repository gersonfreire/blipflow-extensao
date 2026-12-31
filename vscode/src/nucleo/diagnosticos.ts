// Achados do blipflow em faixas do editor (linhas e colunas a partir de 0, fim exclusivo), sem depender
// do VS Code. O blipflow conta a partir de 1 (docs/referencia/api.md): aqui se subtrai 1.
import * as path from 'path';
import { api, Achado, AchadoScript } from './api';

export interface Faixa { linha: number; coluna: number; fimLinha: number; fimColuna: number }
export interface Diagnostico { faixa: Faixa; nivel: 'erro' | 'aviso' | 'info'; msg: string; regra: string; origem: string }

const doAchado = (a: Achado): Faixa => {
  if (a.linha === null || a.coluna === null) return { linha: 0, coluna: 0, fimLinha: 0, fimColuna: 1 };
  return { linha: a.linha - 1, coluna: a.coluna - 1, fimLinha: (a.fimLinha ?? a.linha) - 1, fimColuna: (a.fimColuna ?? a.coluna + 1) - 1 };
};

const rotulo = (a: Achado) => (a.origem === 'lint-fluxo' ? `${a.acao ? `script "${a.acao}"` : 'script'}${a.bloco ? ` em "${a.bloco}"` : ''}: ` : '');

// Diagnósticos de um fluxo (validar + lint-fluxo). JSON inválido: lista vazia e o erro em "invalido"
// (o próprio editor de JSON já marca o erro de sintaxe).
export function diagnosticosDoFluxo(texto: string, arquivo?: string): { diagnosticos: Diagnostico[]; invalido: string | null } {
  let r;
  try { r = api.diagnosticos({ texto, arquivo }); } catch (e) { return { diagnosticos: [], invalido: (e as Error).message }; }
  return {
    invalido: null,
    diagnosticos: r.achados.map((a) => ({ faixa: doAchado(a), nivel: a.nivel, msg: rotulo(a) + a.msg, regra: a.regra, origem: a.origem === 'validar' ? 'blipflow validar' : 'blipflow lint-script' })),
  };
}

// Diagnósticos de um script aberto à parte (o texto do .js), com as regras do lint-script. Com
// "biblioteca", é uma função da Biblioteca de funções: a função de entrada só é exigida com "funcao".
export function diagnosticosDoScript(fonte: string, opcoes: { funcao?: string; v2: boolean; entradas?: string[]; biblioteca?: boolean }): Diagnostico[] {
  const texto = fonte.replace(/\r\n/g, '\n');
  const r = opcoes.biblioteca
    ? api.lintFuncaoBiblioteca(texto, { funcao: opcoes.funcao ?? null, entradas: opcoes.entradas ?? [], v2: opcoes.v2 })
    : api.lintScript(texto, { funcao: opcoes.funcao ?? 'run', v2: opcoes.v2 });
  const linhas = fonte.replace(/\r\n/g, '\n').split('\n');
  return r.achados.map((a: AchadoScript) => {
    const linha = Math.max(0, a.linha - 1);
    const coluna = Math.max(0, a.coluna - 1);
    const fimColuna = Math.min(Math.max(coluna + 1, coluna + a.comprimento), Math.max(coluna + 1, (linhas[linha] || '').length));
    return { faixa: { linha, coluna, fimLinha: linha, fimColuna }, nivel: a.nivel, msg: a.msg, regra: a.regra, origem: 'blipflow lint-script' };
  });
}

// respostas-http.json ou valores.json de uma pasta conversa-preparada/<id>/? Devolve o nome do arquivo, ou null.
export function arquivoInformado(arquivo: string): string | null {
  const nome = path.basename(arquivo);
  return (nome === api.ARQUIVO_RESPOSTAS_HTTP || nome === api.ARQUIVO_VALORES) && path.basename(path.dirname(path.dirname(arquivo))) === 'conversa-preparada' ? nome : null;
}

// O que falta preencher e o que parece dado de verdade num desses arquivos.
export function diagnosticosDosInformados(texto: string, nome: string): Diagnostico[] {
  return api.conferirInformados(texto, nome).map((a) => ({ faixa: { linha: a.linha - 1, coluna: a.coluna - 1, fimLinha: a.fimLinha - 1, fimColuna: a.fimColuna - 1 }, nivel: a.nivel, msg: a.msg, regra: a.nivel === 'info' ? 'preencher' : 'informado', origem: 'blipflow conversa' }));
}
