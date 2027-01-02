// Ligar o blipflow-simulador e abrir a página dele. O simulador não vem na extensão: ela só chama o que está instalado.
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';

const PROGRAMA = path.join('bin', 'blipflow-simulador.js');

// A pasta de trabalho do simulador tem este arquivo.
export const ehPastaDoSimulador = (raiz: string) => fs.existsSync(path.join(raiz, 'simulador.json'));

// Como ligar: o node com o arquivo do simulador (o da configuração ou o da pasta ao lado), ou o comando instalado.
export function comoLigar(raiz: string, caminho = ''): { arquivo: string } | { comando: string } {
  if (caminho) {
    const arquivo = caminho.endsWith('.js') ? caminho : path.join(caminho, PROGRAMA);
    if (!path.isAbsolute(arquivo) || !fs.existsSync(arquivo)) throw new Error(`a configuração blipflow.simulador.caminho aponta para ${arquivo}, que não existe; use o caminho inteiro da pasta do blipflow-simulador`);
    return { arquivo };
  }
  const aoLado = path.join(raiz, '..', 'blipflow-simulador', PROGRAMA);
  return fs.existsSync(aoLado) ? { arquivo: path.resolve(aoLado) } : { comando: 'blipflow-simulador iniciar .' };
}

// A página já no bot pedido. O nome do bot lá só tem letras minúsculas, números e hífen.
export const paginaDoBot = (pagina: string, bot: string) => `${pagina}&${new URLSearchParams({ bot })}`;

// Leva um roteador do projeto, com os bots já baixados, para a pasta do simulador. Só lê o projeto. Devolve o que o comando disse.
export function levarRoteador({ arquivo, simulador, nome, projeto }: { arquivo: string; simulador: string; nome: string; projeto: string }): Promise<{ texto: string; roteador: string }> {
  return new Promise((ok, falhou) => {
    execFile('node', [arquivo, 'roteador', 'importar', nome, '--de', projeto, '--pasta', simulador], { windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024 }, (erro, saida, erros) => {
      if (erro) { falhou(new Error(String(erros).replace(/^✗ /, '').trim() || erro.message)); return; }
      const m = /^Roteador ([a-z0-9-]+),/.exec(String(saida));
      if (m) ok({ texto: String(saida).trim(), roteador: m[1] }); else falhou(new Error('este blipflow-simulador não sabe importar um roteador: atualize-o'));
    });
  });
}

const lerJson = (arq: string): any => { try { return JSON.parse(fs.readFileSync(arq, 'utf8')); } catch { return null; } };

// O endereço que o simulador anota ao ligar. Só vale desta máquina e com o código: o arquivo pode ter vindo de outra pessoa.
export function paginaAnotada(raiz: string): { pagina: string; porta: number } | null {
  const pagina = lerJson(path.join(raiz, 'pagina.json'))?.pagina;
  const m = typeof pagina === 'string' ? /^http:\/\/127\.0\.0\.1:(\d{1,5})\/#codigo=[0-9a-f]{32}$/.exec(pagina) : null;
  return m ? { pagina, porta: Number(m[1]) } : null;
}

// Depois de uma queda, o pagina.json fica: só vale se o simulador daquele código atende.
export function paginaNoAr(raiz: string, prazoMs = 1500): Promise<string | null> {
  const a = paginaAnotada(raiz);
  if (!a) return Promise.resolve(null);
  const codigo = a.pagina.split('codigo=')[1];
  return new Promise((ok) => {
    const r = http.get({ host: '127.0.0.1', port: a.porta, path: '/controle/estado?bot=', headers: { 'X-Codigo': codigo }, timeout: prazoMs }, (res) => { res.resume(); ok(res.statusCode === 200 ? a.pagina : null); });
    r.on('timeout', () => r.destroy()); r.on('error', () => ok(null));
  });
}

const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
// Para o simulador desta pasta, tenha quem for ligado. Um de versão antiga não conhece o pedido: aí vale o processo que ele anotou.
// Só depois de ele responder com o código daqui, para não parar outro programa. Devolve false se já estava desligado.
export async function pararSimulador(raiz: string, { prazoMs = 5000, matar = (pid: number) => { process.kill(pid); } } = {}): Promise<boolean> {
  if (!(await paginaNoAr(raiz))) return false;
  const { porta, pagina } = paginaAnotada(raiz)!; const pid = lerJson(path.join(raiz, 'pagina.json'))?.pid;
  const status = await new Promise<number>((ok) => {
    const r = http.request({ host: '127.0.0.1', port: porta, path: '/controle/desligar', method: 'POST', headers: { 'X-Codigo': pagina.split('codigo=')[1] }, timeout: 3000 }, (res) => { res.resume(); ok(res.statusCode ?? 0); });
    r.on('timeout', () => r.destroy()); r.on('error', () => ok(0)); r.end();
  });
  if (status !== 200 && (await paginaNoAr(raiz)) && Number.isInteger(pid) && pid > 0 && pid !== process.pid) { try { matar(pid); } catch { /* já tinha parado */ } }
  for (const fim = Date.now() + prazoMs; Date.now() < fim; await espera(100)) if (!(await paginaNoAr(raiz, 500))) return true;
  throw new Error('o simulador não parou; feche o terminal dele');
}

// Das pastas abertas, as do simulador. Se há mais de uma e só uma está ligada, é ela.
export async function pastasDoSimulador(pastas: string[]): Promise<string[]> {
  const delas = pastas.filter(ehPastaDoSimulador);
  if (delas.length < 2) return delas;
  const ligadas = await Promise.all(delas.map((p) => paginaNoAr(p)));
  return ligadas.filter(Boolean).length === 1 ? delas.filter((_, i) => ligadas[i]) : delas;
}

// O bloco que a pessoa clicou no depurador da página: { bot, id }, ou null.
export function blocoPedido(texto: string): { bot: string; id: string } | null {
  let p: any; try { p = JSON.parse(texto); } catch { return null; }
  return p && typeof p.id === 'string' && p.id && typeof p.bot === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(p.bot) ? { bot: p.bot, id: p.id } : null;
}
