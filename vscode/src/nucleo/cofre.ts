// O cofre de senhas do VS Code, com a garantia que ele não dá: o que esta janela gravou é o que ela lê em
// seguida. O VS Code guarda a gravação na memória da janela e manda ao processo principal uns 100 ms depois;
// o processo principal junta as mudanças por mais uns 100 ms e devolve o aviso a todas as janelas, inclusive
// à que gravou. Se a mesma senha é gravada de novo nesse intervalo, o aviso da primeira gravação chega depois
// e põe o valor antigo de volta na memória da janela, até chegar o aviso da segunda.
export interface CofreDoVsCode {
  get(chave: string): PromiseLike<string | undefined>;
  store(chave: string, valor: string): PromiseLike<void>;
  delete(chave: string): PromiseLike<void>;
}

// Por quanto tempo, depois da última gravação, um valor que esta janela já trocou é tomado por aviso atrasado.
// Sobra bastante para os 200 ms de costume; depois disto, vale o que o cofre disser.
export const PRAZO_DO_AVISO = 10000;

export class CofreDaJanela {
  // As gravações recentes desta janela, por chave, da mais antiga à mais nova (undefined: apagada).
  private readonly gravados = new Map<string, { valores: (string | undefined)[]; em: number }>();
  constructor(private readonly cofre: CofreDoVsCode, private readonly agora: () => number = Date.now) {}

  // Só o valor que esta janela mesma trocou é recusado: uma chave nova vinda de outra janela passa.
  async get(chave: string): Promise<string | undefined> {
    const lido = await this.cofre.get(chave);
    const g = this.gravados.get(chave);
    if (!g) return lido;
    if (this.agora() - g.em > PRAZO_DO_AVISO) { this.gravados.delete(chave); return lido; }
    const ultimo = g.valores[g.valores.length - 1];
    return g.valores.includes(lido) ? ultimo : lido;
  }

  async store(chave: string, valor: string): Promise<void> { await this.cofre.store(chave, valor); this.anotar(chave, valor); }
  async delete(chave: string): Promise<void> { await this.cofre.delete(chave); this.anotar(chave, undefined); }

  private anotar(chave: string, valor: string | undefined): void {
    const g = this.gravados.get(chave);
    const valores = g && this.agora() - g.em <= PRAZO_DO_AVISO ? g.valores : [];
    this.gravados.set(chave, { valores: [...valores, valor], em: this.agora() });
  }
}
