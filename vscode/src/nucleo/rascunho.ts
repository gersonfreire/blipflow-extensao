// O indicador do rascunho na barra de status, sem depender do VS Code: que bot acompanhar, quando ler e o
// que mostrar. A pergunta é sempre a mesma: o rascunho do bot no Builder ainda é o do último push ou pull
// (o mais novo dos dois, pelos registros em backups/)? A comparação é a do conferir-push, que ignora as
// marcas do editor e a ordem das chaves: o Builder salvar sozinho, sem mudar nada, não conta como mudança.
import { api, BotCadastro, ConferenciaPush, Leitura, Referencia } from './api';
import { Credencial, cliente, podeGravar } from './conexao';

export interface Acompanhado { nome: string; bot: BotCadastro; cred: Credencial | null; pasta: string }
export type SituacaoDoRascunho = 'sem-chave' | 'sem-referencia' | 'por-conferir' | 'lendo' | 'igual' | 'mudou' | 'desfeito' | 'sem-leitura';
export interface EstadoDoRascunho {
  situacao: SituacaoDoRascunho;
  referencia: Referencia | null;
  em: number | null;         // quando o rascunho foi visto pela última vez assim
  c?: ConferenciaPush;       // a comparação, quando houve leitura
  erro?: string;             // a última tentativa falhou
  proxima: number | null;    // quando ler de novo sozinho; null se não há o que ler
}

const MINUTO = 60000;
const HORA = 60 * MINUTO;
// Ao voltar para a janela do VS Code (vindo do Builder, por exemplo), lê se a última leitura passou disto.
export const FOLGA_DO_FOCO = MINUTO;

// O valor da configuração em ms: 0 desliga; fora disso, de 1 a 240 minutos.
export function intervaloDoRascunho(minutos: unknown): number {
  if (typeof minutos !== 'number' || !Number.isFinite(minutos)) return 5 * MINUTO;
  return minutos <= 0 ? 0 : Math.min(Math.max(minutos, 1), 240) * MINUTO;
}
// Cada falha seguida dobra a espera, até uma hora.
export const esperaDoRascunho = (intervaloMs: number, falhas: number) => Math.min(intervaloMs * 2 ** Math.min(falhas, 12), Math.max(HORA, intervaloMs));

// O bot do indicador: o último em que houve push, pull ou escolha da pessoa. Sem nada disso, o único do
// bots.json; com vários, nenhum (a pessoa escolhe).
export function botDoIndicador(nomes: string[], dataDe: (nome: string) => string | null, escolha?: { nome: string; data: string } | null): string | null {
  let melhor: string | null = null;
  let quando = -Infinity;
  for (const nome of nomes) {
    const t = Math.max(...[dataDe(nome), escolha && escolha.nome === nome ? escolha.data : null].map((d) => (d ? Date.parse(d) : -Infinity)));
    if (t > quando) { melhor = nome; quando = t; }
  }
  return melhor ?? (nomes.length === 1 ? nomes[0] : null);
}

interface Visto { em: number | null; tentativa: number; falhas: number; erro?: string; c?: ConferenciaPush }

// O que se sabe do rascunho de cada bot, e a única leitura que o indicador faz (um get do rascunho).
export class RascunhosAcompanhados {
  private readonly vistos = new Map<string, Visto>();
  private readonly lendo = new Map<string, Promise<void>>();
  constructor(private readonly intervaloMs: () => number, private readonly agora: () => number = Date.now) {}

  estado(a: Acompanhado): EstadoDoRascunho {
    let referencia: Referencia | null;
    try { referencia = api.registroDaReferencia({ pasta: a.pasta, bot: a.bot }); } catch (e) {
      return { situacao: a.cred ? 'sem-referencia' : 'sem-chave', referencia: null, em: null, erro: (e as Error).message, proxima: null };
    }
    if (!a.cred) return { situacao: 'sem-chave', referencia, em: null, proxima: null };
    if (!referencia) return { situacao: 'sem-referencia', referencia, em: null, proxima: null };
    const intervalo = this.intervaloMs();
    // O push relê o rascunho e o pull o baixa: na data do registro, o rascunho era a referência.
    const doRegistro = Math.min(Date.parse(referencia.registro.data), this.agora());
    const v = this.vistos.get(a.bot.id);
    // Uma leitura comparada com um push ou pull anterior não vale mais.
    const vale = !!v && !!v.c && v.c.registro?.data === referencia.registro.data;
    const falhou = !!v && v.falhas > 0 && v.tentativa >= doRegistro;
    const proxima = intervalo ? Math.max(doRegistro, v?.tentativa ?? 0) + esperaDoRascunho(intervalo, falhou ? v!.falhas : 0) : null;
    const base = { referencia, proxima, ...(falhou ? { erro: v!.erro } : {}) };
    if (vale && v!.c!.estado !== 'confere') return { ...base, situacao: v!.c!.estado === 'desfeito' ? 'desfeito' : 'mudou', em: v!.em, c: v!.c };
    if (falhou) return { ...base, situacao: 'sem-leitura', em: vale ? v!.em : doRegistro };
    if (vale) return { ...base, situacao: 'igual', em: v!.em, c: v!.c };
    if (this.agora() - doRegistro < (intervalo || HORA)) return { ...base, situacao: 'igual', em: doRegistro };
    return { ...base, situacao: this.lendo.has(a.bot.id) ? 'lendo' : 'por-conferir', em: null };
  }

  // Está na hora de ler sozinho? foco: a pessoa acabou de voltar para a janela.
  devida(a: Acompanhado, foco = false): boolean {
    const e = this.estado(a);
    if (e.proxima === null) return false;
    if (this.agora() >= e.proxima) return true;
    if (!foco || e.erro) return false;
    const ultima = Math.max(this.vistos.get(a.bot.id)?.tentativa ?? 0, e.em ?? 0);
    return this.agora() - ultima >= FOLGA_DO_FOCO;
  }

  // Lê o rascunho agora e guarda o resultado; uma falha fica no estado, sem estourar. Pedidos ao mesmo
  // tempo para o mesmo bot usam a mesma leitura.
  ler(a: Acompanhado, o: { leitura?: Leitura; limpar?: (t: string) => string } = {}): Promise<void> {
    const emAndamento = this.lendo.get(a.bot.id);
    if (emAndamento) return emAndamento;
    const cred = a.cred;
    if (!cred) return Promise.resolve();
    const p = (async () => {
      try {
        const c = await api.conferirReferencia({ client: cliente(a.bot, cred), bot: a.bot, pasta: a.pasta, leitura: o.leitura ?? { tentativas: 2 } });
        this.anotar(a.bot.id, c);
      } catch (e) {
        const v = this.vistos.get(a.bot.id);
        const erro = explicarFalha(e as Error);
        this.vistos.set(a.bot.id, { em: v?.em ?? null, c: v?.c, tentativa: this.agora(), falhas: (v?.falhas ?? 0) + 1, erro: o.limpar ? o.limpar(erro) : erro });
      } finally { this.lendo.delete(a.bot.id); }
    })();
    this.lendo.set(a.bot.id, p);
    return p;
  }

  // Uma comparação feita por outro caminho (a vigia de depois do push, o "Conferir o último push") também
  // vale, sem ler de novo. Mas só se foi com a referência de agora: depois de um pull mais novo, a
  // comparação com o push de antes não diz se o rascunho ainda é o do pull.
  aproveitar(a: Pick<Acompanhado, 'bot' | 'pasta'>, c: ConferenciaPush): void {
    let referencia: Referencia | null;
    try { referencia = api.registroDaReferencia({ pasta: a.pasta, bot: a.bot }); } catch { return; }
    if (referencia && c.registro?.data === referencia.registro.data) this.anotar(a.bot.id, c);
  }

  private anotar(id: string, c: ConferenciaPush): void {
    if (c.estado === 'sem-registro') return;
    this.vistos.set(id, { em: this.agora(), tentativa: this.agora(), falhas: 0, c });
  }
}

// Uma falha de leitura em palavras de quem usa. O doctor também supõe 401 ou 403 para chave inválida.
export function explicarFalha(e: Error): string {
  const causa = (e as { cause?: { message?: string; code?: string } }).cause;
  if (/^HTTP 40[13]\b/.test(e.message)) return `o Blip recusou a chave (${e.message.slice(0, 8)})`;
  if (/^HTTP 5\d\d\b/.test(e.message)) return `o Blip está com erro (${e.message.slice(0, 8)})`;
  if (e.message === 'fetch failed') return `sem conexão com o Blip${causa?.code || causa?.message ? ` (${causa.code || causa.message})` : ''}`;
  return e.message;
}

// Quantos blocos mudaram, e se foi só a posição deles no desenho do Builder.
export function blocosMudados(c: ConferenciaPush): { blocos: number; soPosicao: boolean } {
  const itens = [...(c.desfeitas || []), ...(c.alteradas || []), ...(c.outras || [])];
  return { blocos: new Set(itens.map((x) => String(x.partes[0]))).size, soPosicao: itens.length > 0 && itens.every((x) => x.partes[1] === '$position') };
}

// Data e hora curtas: só a hora se for hoje.
export function quandoFoi(t: number, agora = Date.now()): string {
  const d = new Date(t);
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date(agora).toDateString() ? hora : `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hora}`;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

// O texto da barra, a frase inteira (dica e título do menu) e se pede atenção (cor de aviso).
export function textoDoRascunho(nome: string | null, e: EstadoDoRascunho | null, agora = Date.now()): { barra: string; frase: string; alerta: boolean } {
  if (!nome || !e) return { barra: '$(circle-outline) Blipflow: escolher o bot', frase: 'Nenhum bot acompanhado ainda: escolha um, ou faça um pull ou push.', alerta: false };
  const ref = e.referencia ? `último ${e.referencia.referencia} (${quandoFoi(Date.parse(e.referencia.registro.data), agora)})` : '';
  const visto = e.em !== null ? ` Última leitura: ${quandoFoi(e.em, agora)}.` : '';
  const falha = e.erro ? ` A tentativa mais recente falhou: ${e.erro.split('\n')[0]}.` : '';
  switch (e.situacao) {
    case 'sem-chave': return { barra: `$(key) ${nome}: sem chave`, frase: `O bot ${nome} não tem chave no cofre: sem ela não dá para ler o rascunho.`, alerta: false };
    case 'sem-referencia': return {
      barra: `$(circle-outline) ${nome}: sem pull`, alerta: false,
      frase: e.erro ? `Não há com o que comparar o rascunho de ${nome}: ${e.erro}. Faça um pull do rascunho.` : `Ainda não há pull do rascunho nem push de ${nome} nesta pasta para comparar.`,
    };
    case 'lendo': return { barra: `$(sync~spin) ${nome}: conferindo o rascunho`, frase: `Lendo o rascunho de ${nome} para comparar com o ${ref}.`, alerta: false };
    case 'por-conferir': return { barra: `$(circle-outline) ${nome}: rascunho por conferir`, frase: `Falta ler o rascunho de ${nome} para comparar com o ${ref}.`, alerta: false };
    case 'igual': return { barra: `$(check) ${nome}: rascunho igual`, frase: `O rascunho de ${nome} no Builder é igual ao do ${ref}.${visto}`, alerta: false };
    case 'sem-leitura': return { barra: `$(debug-disconnect) ${nome}: não deu para ler o rascunho`, frase: `Não deu para ler o rascunho de ${nome}: ${(e.erro || '').split('\n')[0]}.${e.em !== null ? ` Na última leitura (${quandoFoi(e.em, agora)}), ele era igual ao do ${ref}.` : ''}`, alerta: false };
    case 'desfeito': {
      const n = (e.c?.desfeitas || []).length;
      return { barra: `$(warning) ${nome}: push desfeito`, frase: `${plural(n, 'mudança', 'mudanças')} do ${ref} em ${nome} ${n === 1 ? 'voltou' : 'voltaram'} ao que ${n === 1 ? 'era' : 'eram'} antes dele: uma aba antiga do Builder deve ter salvado por cima.${visto}${falha}`, alerta: true };
    }
    default: {
      const { blocos, soPosicao } = e.c ? blocosMudados(e.c) : { blocos: 0, soPosicao: false };
      const quantos = plural(blocos, 'bloco', 'blocos');
      return {
        barra: soPosicao ? `$(warning) ${nome}: ${quantos} ${blocos === 1 ? 'mudou' : 'mudaram'} de lugar` : `$(warning) ${nome}: rascunho mudou (${quantos})`,
        frase: `O rascunho de ${nome} mudou no Builder depois do ${ref}: ${quantos}${soPosicao ? ', só a posição no desenho' : ''}.${visto}${falha}`, alerta: true,
      };
    }
  }
}

export type AcaoDoRascunho = 'conferir' | 'diferencas' | 'reenviar' | 'pull' | 'chave' | 'trocar' | 'intervalo';
// O que o clique oferece em cada situação, com o mais útil primeiro.
export function acoesDoRascunho(a: Acompanhado | null, e: EstadoDoRascunho | null, bots: number): { label: string; description?: string; acao: AcaoDoRascunho }[] {
  const l: { label: string; description?: string; acao: AcaoDoRascunho }[] = [];
  if (a && e) {
    if (e.situacao === 'sem-chave') l.push({ label: '$(key) Adicionar a chave do bot', acao: 'chave' });
    if (e.c && (e.situacao === 'mudou' || e.situacao === 'desfeito')) {
      l.push({ label: '$(diff) Ver diferenças', description: `${e.c.referencia === 'pull' ? 'o último pull' : 'o que foi enviado'} ao lado do rascunho de agora`, acao: 'diferencas' });
      if (e.situacao === 'desfeito' && podeGravar(a.bot)) l.push({ label: '$(arrow-up) Reenviar o último push', description: 'com simulação e confirmação', acao: 'reenviar' });
    }
    if (a.cred && e.referencia) l.push({ label: '$(refresh) Conferir agora', acao: 'conferir' });
    if (a.cred && e.situacao !== 'igual') l.push({ label: '$(cloud-download) Baixar o rascunho (pull)', description: 'ele passa a ser a referência', acao: 'pull' });
  }
  if (bots > 1 || !a) l.push({ label: '$(list-selection) Acompanhar outro bot', acao: 'trocar' });
  l.push({ label: '$(gear) De quanto em quanto tempo conferir', acao: 'intervalo' });
  return l;
}

// O aviso no painel da conversa: o rascunho do bot da pasta preparada mudou no Builder depois do preparo, pelo que a barra
// de status já leu. null: não mudou, não se sabe ou só os blocos foram movidos no desenho.
export function avisoDoRascunho(visto: { nome: string | null; id: string; estado: EstadoDoRascunho | null } | null, preparo: { id: string; data: string; conferido?: string | null }): string | null {
  const e = visto?.estado;
  if (!visto || !e || !e.c || visto.id !== preparo.id || (e.situacao !== 'mudou' && e.situacao !== 'desfeito') || e.em === null) return null;
  // Uma conferência com o bot mais nova que a leitura já disse o que há.
  const { blocos, soPosicao } = blocosMudados(e.c); const desde = Math.max(...[preparo.data, preparo.conferido].map((d) => (d ? Date.parse(d) : 0)));
  if (soPosicao || e.em < desde) return null;
  return `O rascunho de ${visto.nome ?? visto.id} mudou no Builder (${plural(blocos, 'bloco', 'blocos')}), visto às ${quandoFoi(e.em)}. Use Conferir com o bot para saber o que a conversa tem de velho.`;
}
