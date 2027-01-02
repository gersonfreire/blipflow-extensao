// A lista da visão Abertos: roteadores (com o fluxo de cada bot que atendem), pastas de fluxos e fluxos soltos.
// Fechar só tira da lista: nenhum arquivo é apagado. Guardada por workspace, sem nada além de nomes, ids e caminhos.
import * as fs from 'fs';
import * as path from 'path';
import { pareceFluxo } from './fluxo';
import { api, BotCadastro, ServicoDoRoteador } from './api';

// Um bot pode atender vários serviços. arquivo: o fluxo baixado dele, ou null. fechado: a pessoa o tirou da lista.
export interface BotDoRoteador { id: string; servicos: string[]; titulo: string; padrao: boolean; arquivo: string | null; fechado: boolean }
export interface RoteadorAberto { nome: string; id: string; raiz: string; bots: BotDoRoteador[] }
export interface PastaAberta { pasta: string; fechados: string[] }
export interface EstadoDosAbertos { roteadores: RoteadorAberto[]; pastas: PastaAberta[]; fluxos: string[] }

// No Windows, o mesmo arquivo pode vir com a letra da unidade em maiúscula ou minúscula.
const chave = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const igual = (a: string, b: string) => chave(a) === chave(b);
const dentro = (pasta: string, arquivo: string) => { const r = path.relative(chave(pasta), chave(arquivo)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const lista = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const texto = (v: unknown): v is string => typeof v === 'string' && !!v;

export class ListaDeAbertos {
  roteadores: RoteadorAberto[] = [];
  pastas: PastaAberta[] = [];
  fluxos: string[] = [];

  // O estado guardado, sem o que não existe mais no disco nem o que não tem o formato esperado.
  constructor(guardado?: unknown, existe: (p: string) => boolean = fs.existsSync) {
    const g = (guardado ?? {}) as Partial<EstadoDosAbertos>;
    this.roteadores = lista(g.roteadores).filter((r) => r && texto(r.nome) && texto(r.id) && texto(r.raiz) && existe(r.raiz)).map((r) => ({
      nome: r.nome, id: r.id, raiz: r.raiz,
      bots: lista(r.bots).filter((b) => b && texto(b.id)).map((b) => ({ id: b.id, servicos: lista(b.servicos).filter(texto), titulo: texto(b.titulo) ? b.titulo : '', padrao: b.padrao === true, arquivo: texto(b.arquivo) && existe(b.arquivo) ? b.arquivo : null, fechado: b.fechado === true })),
    }));
    this.pastas = lista(g.pastas).filter((p) => p && texto(p.pasta) && existe(p.pasta)).map((p) => ({ pasta: p.pasta, fechados: lista(p.fechados).filter(texto) }));
    this.fluxos = lista(g.fluxos).filter((f) => texto(f) && existe(f));
  }

  estado(): EstadoDosAbertos { return JSON.parse(JSON.stringify({ roteadores: this.roteadores, pastas: this.pastas, fluxos: this.fluxos })); }
  get vazia(): boolean { return !this.roteadores.length && !this.pastas.length && !this.fluxos.length; }

  // Abrir de novo um roteador atualiza os serviços e mantém os fluxos já baixados. reabrir: volta o que foi fechado.
  abrirRoteador(o: { nome: string; id: string; raiz: string; servicos: ServicoDoRoteador[] }, reabrir = true): RoteadorAberto {
    const antes = this.roteadores.find((r) => r.id === o.id && igual(r.raiz, o.raiz));
    const bots: BotDoRoteador[] = [];
    for (const s of o.servicos) {
      const b = bots.find((x) => x.id === s.id);
      if (b) { if (!b.servicos.includes(s.servico)) b.servicos.push(s.servico); b.padrao = b.padrao || s.padrao; continue; }
      const v = antes?.bots.find((x) => x.id === s.id);
      bots.push({ id: s.id, servicos: [s.servico], titulo: s.titulo, padrao: s.padrao, arquivo: v?.arquivo ?? null, fechado: !reabrir && !!v?.fechado });
    }
    bots.sort((a, b) => Number(b.padrao) - Number(a.padrao));
    const r: RoteadorAberto = { nome: o.nome, id: o.id, raiz: o.raiz, bots };
    if (antes) this.roteadores[this.roteadores.indexOf(antes)] = r; else this.roteadores.push(r);
    return r;
  }
  abrirPasta(pasta: string): PastaAberta {
    const antes = this.pastas.find((p) => igual(p.pasta, pasta));
    if (antes) { antes.fechados = []; return antes; }
    const p = { pasta, fechados: [] };
    this.pastas.push(p);
    return p;
  }

  // O fluxo baixado de um bot: vale em todo roteador aberto na mesma pasta que atende esse bot, e sai dos soltos.
  baixado(raiz: string, id: string, arquivo: string): void {
    for (const r of this.roteadores) if (igual(r.raiz, raiz)) for (const b of r.bots) if (b.id === id) b.arquivo = arquivo;
    if (this.noRoteadorOuPasta(arquivo)) this.fluxos = this.fluxos.filter((f) => !igual(f, arquivo));
  }

  private noRoteadorOuPasta(arquivo: string): boolean {
    return this.roteadores.some((r) => r.bots.some((b) => !b.fechado && b.arquivo !== null && igual(b.arquivo, arquivo)))
      || this.pastas.some((p) => dentro(p.pasta, arquivo) && !p.fechados.some((f) => dentro(f, arquivo)));
  }
  contem(arquivo: string): boolean { return this.noRoteadorOuPasta(arquivo) || this.fluxos.some((f) => igual(f, arquivo)); }
  // Um fluxo aberto por qualquer caminho: se não está num roteador nem numa pasta da lista, entra nos soltos.
  registrar(arquivo: string): boolean {
    if (this.contem(arquivo)) return false;
    // O fluxo de um bot de um roteador aberto, baixado pela visão Bots: fica no lugar dele.
    const dele = this.roteadores.flatMap((r) => (dentro(r.raiz, arquivo) ? r.bots.filter((b) => !b.arquivo && !b.fechado && path.basename(arquivo).startsWith(`${b.id}_fluxo_`)).map(() => r.raiz) : []));
    if (dele.length) { const id = this.roteadores.flatMap((r) => r.bots).filter((b) => path.basename(arquivo).startsWith(`${b.id}_fluxo_`)).sort((a, b) => b.id.length - a.id.length)[0].id; this.baixado(dele[0], id, arquivo); return true; }
    this.fluxos.push(arquivo);
    return true;
  }
  // O fluxo solto baixado de novo toma o lugar do anterior. O arquivo antigo continua no disco.
  trocar(antigo: string, novo: string): void {
    const i = this.fluxos.findIndex((f) => igual(f, antigo));
    if (i < 0) { this.registrar(novo); return; }
    this.fluxos.splice(i, 1);
    if (!this.contem(novo)) this.fluxos.splice(i, 0, novo);
  }

  fecharRoteador(id: string, raiz: string): void { this.roteadores = this.roteadores.filter((r) => !(r.id === id && igual(r.raiz, raiz))); }
  fecharBot(idDoRoteador: string, raiz: string, id: string): void {
    for (const r of this.roteadores) if (r.id === idDoRoteador && igual(r.raiz, raiz)) for (const b of r.bots) if (b.id === id) b.fechado = true;
  }
  fecharPasta(pasta: string): void { this.pastas = this.pastas.filter((p) => !igual(p.pasta, pasta)); }
  fecharNaPasta(pasta: string, caminho: string): void {
    const p = this.pastas.find((x) => igual(x.pasta, pasta));
    if (p && !p.fechados.some((f) => igual(f, caminho))) p.fechados.push(caminho);
  }
  fecharFluxo(arquivo: string): void { this.fluxos = this.fluxos.filter((f) => !igual(f, arquivo)); }
  // Um arquivo, de onde quer que ele esteja na lista.
  fecharArquivo(arquivo: string): void {
    for (const r of this.roteadores) for (const b of r.bots) if (b.arquivo && igual(b.arquivo, arquivo)) b.fechado = true;
    for (const p of this.pastas) if (dentro(p.pasta, arquivo)) this.fecharNaPasta(p.pasta, arquivo);
    this.fecharFluxo(arquivo);
  }
  fecharTudo(): void { this.roteadores = []; this.pastas = []; this.fluxos = []; }

  // O roteador de um bot, quando só um dos abertos o atende.
  roteadorDoBot(id: string): string | null {
    const nomes = [...new Set(this.roteadores.filter((r) => r.bots.some((b) => b.id === id)).map((r) => r.nome))];
    return nomes.length === 1 ? nomes[0] : null;
  }
  ehRoteador(id: string): boolean { return this.roteadores.some((r) => r.id === id); }
}

// O que mostrar de uma pasta: as subpastas e os arquivos que são fluxos do Builder, sem o que foi fechado. Um nível por vez.
const IGNORADAS = /^(\..*|node_modules|recursos)$/i;
const lidos = new Map<string, { quando: string; ehFluxo: boolean }>();
function arquivoDeFluxo(f: string): boolean {
  try {
    const s = fs.statSync(f); const quando = `${s.mtimeMs}:${s.size}`; const antes = lidos.get(f);
    if (antes?.quando === quando) return antes.ehFluxo;
    const ehFluxo = pareceFluxo(fs.readFileSync(f, 'utf8'));
    lidos.set(f, { quando, ehFluxo });
    return ehFluxo;
  } catch { return false; }
}
// Há algum .json nesta pasta ou abaixo? Não lê os arquivos; para no primeiro, ou a quatro níveis.
function temJson(pasta: string, niveis = 4): boolean {
  let itens: fs.Dirent[]; try { itens = fs.readdirSync(pasta, { withFileTypes: true }); } catch { return false; }
  return itens.some((d) => d.isFile() && /\.json$/i.test(d.name)) || (niveis > 1 && itens.some((d) => d.isDirectory() && !IGNORADAS.test(d.name) && temJson(path.join(pasta, d.name), niveis - 1)));
}
export function conteudoDaPasta(pasta: string, fechados: string[] = []): { pastas: string[]; fluxos: string[] } {
  let itens: fs.Dirent[]; try { itens = fs.readdirSync(pasta, { withFileTypes: true }); } catch { return { pastas: [], fluxos: [] }; }
  const fica = (p: string) => !fechados.some((f) => igual(f, p));
  const nomes = itens.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
  return {
    pastas: nomes.filter((d) => d.isDirectory() && !IGNORADAS.test(d.name)).map((d) => path.join(pasta, d.name)).filter((p) => fica(p) && temJson(p)),
    fluxos: nomes.filter((d) => d.isFile() && /\.json$/i.test(d.name)).map((d) => path.join(pasta, d.name)).filter((p) => fica(p) && arquivoDeFluxo(p)),
  };
}

// De que bot é um arquivo, pelo nome que o pull dá: <id>_fluxo_…
export function botDoArquivo(arquivo: string, bots: Record<string, BotCadastro>): string | null {
  const nome = path.basename(arquivo);
  return Object.entries(bots).filter(([, b]) => nome.startsWith(`${b.id}_`)).sort((a, b) => b[1].id.length - a[1].id.length)[0]?.[0] ?? null;
}

// O roteador de outro bot no bots.json, ou um que já foi aberto como roteador: ele não tem fluxo para baixar.
export const roteadoresDoCadastro = (bots: Record<string, BotCadastro>): Set<string> => new Set(Object.values(bots).map((b) => b.roteador).filter(texto));

// Os bots do bots.json que são roteadores: os apontados por outro bot e os que têm "roteador" ou "router" no nome ou no id.
export function roteadoresReconhecidos(bots: Record<string, BotCadastro>): { nome: string; bot: BotCadastro }[] {
  const declarados = roteadoresDoCadastro(bots);
  return Object.entries(bots).filter(([nome, bot]) => declarados.has(nome) || api.pareceRoteador(nome, bot)).map(([nome, bot]) => ({ nome, bot }));
}
