'use strict';
// O que esta janela gravou no cofre é o que ela lê em seguida, mesmo quando o VS Code põe de volta, por um
// instante, o valor que ela acabou de trocar. O cofre de mentira faz o que o do VS Code faz (1.90 a 1.151,
// base/parts/storage/common/storage.ts e platform/storage/electron-main/storageIpc.ts): a janela grava na
// memória e manda ao processo principal 100 ms depois; ele junta as mudanças por mais 100 ms e avisa todas
// as janelas, a que gravou também, com o valor que tem naquela hora.
const test = require('node:test');
const assert = require('node:assert');
const { CofreDaJanela, PRAZO_DO_AVISO } = require('../out/nucleo');

function vsCode() {
  let agora = 0;
  const agenda = [];
  const marcar = (dono, ms, f) => {
    const i = agenda.findIndex((x) => x.dono === dono);
    if (i >= 0) agenda.splice(i, 1);
    agenda.push({ dono, em: agora + ms, f });
  };
  const passar = (ms) => {
    const fim = agora + ms;
    for (;;) {
      const p = agenda.filter((x) => x.em <= fim).sort((a, b) => a.em - b.em)[0];
      if (!p) break;
      agenda.splice(agenda.indexOf(p), 1);
      agora = p.em;
      p.f();
    }
    agora = fim;
  };
  const principal = new Map();
  const janelas = [];
  let mudou = new Set();
  const por = (mapa, k, v) => (v === undefined ? mapa.delete(k) : mapa.set(k, v));
  const receber = (pendentes) => {
    let algo = false;
    for (const [k, v] of pendentes) if (principal.get(k) !== v) { por(principal, k, v); mudou.add(k); algo = true; }
    if (algo) marcar('principal', 100, () => { const ks = mudou; mudou = new Set(); for (const k of ks) for (const m of janelas) por(m, k, principal.get(k)); });
  };
  const janela = () => {
    const memoria = new Map(principal);
    let pendentes = new Map();
    janelas.push(memoria);
    const gravar = async (k, v) => {
      if (memoria.get(k) === v) return;
      por(memoria, k, v);
      pendentes.set(k, v);
      marcar(memoria, 100, () => { const p = pendentes; pendentes = new Map(); receber(p); });
    };
    return { get: async (k) => memoria.get(k), store: gravar, delete: (k) => gravar(k, undefined) };
  };
  return { janela, passar, agora: () => agora };
}

// Grava com um intervalo e olha o cofre a cada 10 ms: o que ele devolve e o que a extensão lê.
async function olhar(vs, puro, meu, ms = 600) {
  const doCofre = []; const lido = [];
  for (let t = 0; t <= ms; t += 10) { doCofre.push(await puro.get('k')); lido.push(await meu.get('k')); vs.passar(10); }
  return { doCofre, lido };
}

test('cofre: a chave trocada logo depois de outra gravação nunca volta para a antiga', async () => {
  const voltou = [];
  for (let intervalo = 0; intervalo <= 400; intervalo += 10) {
    const vs = vsCode(); const puro = vs.janela(); const meu = new CofreDaJanela(puro, vs.agora);
    await meu.store('k', 'antiga');
    vs.passar(intervalo);
    await meu.store('k', 'nova');
    const { doCofre, lido } = await olhar(vs, puro, meu);
    assert.ok(lido.every((v) => v === 'nova'), `intervalo de ${intervalo} ms: leu a antiga`);
    assert.strictEqual(doCofre.at(-1), 'nova', 'o cofre acaba com a nova');
    if (doCofre.includes('antiga')) voltou.push([intervalo, doCofre.filter((v) => v === 'antiga').length * 10]);
  }
  // A prova de que o cofre de mentira tem o defeito: sem a garantia, a antiga volta por até uns 200 ms.
  assert.ok(voltou.length > 0, 'o cofre de mentira devolveu a antiga em algum intervalo');
  assert.ok(voltou.every(([intervalo, ms]) => intervalo >= 100 && intervalo <= 200 && ms <= 210), JSON.stringify(voltou));
});

test('cofre: chave apagada não volta, e a gravada depois de apagar não some', async () => {
  for (let intervalo = 0; intervalo <= 300; intervalo += 10) {
    let vs = vsCode(); let puro = vs.janela(); let meu = new CofreDaJanela(puro, vs.agora);
    await meu.store('k', 'antiga'); vs.passar(intervalo); await meu.delete('k');
    assert.ok((await olhar(vs, puro, meu)).lido.every((v) => v === undefined), `apagada, ${intervalo} ms`);

    vs = vsCode(); puro = vs.janela(); meu = new CofreDaJanela(puro, vs.agora);
    await meu.store('k', 'antiga'); vs.passar(1000);
    await meu.delete('k'); vs.passar(intervalo); await meu.store('k', 'nova');
    assert.ok((await olhar(vs, puro, meu)).lido.every((v) => v === 'nova'), `apagada e gravada, ${intervalo} ms`);
  }
});

test('cofre: a chave que outra janela trocou vale assim que chega, e depois do prazo vale o cofre', async () => {
  const vs = vsCode(); const a = vs.janela(); const b = vs.janela();
  const meu = new CofreDaJanela(a, vs.agora);
  await meu.store('k', 'um'); await meu.store('k', 'dois');
  vs.passar(1000);
  await b.store('k', 'da outra janela'); vs.passar(300);
  assert.strictEqual(await meu.get('k'), 'da outra janela');
  vs.passar(PRAZO_DO_AVISO);
  await b.store('k', 'um'); vs.passar(300);
  assert.strictEqual(await meu.get('k'), 'um', 'voltar de propósito para a antiga');
  await b.delete('k'); vs.passar(300);
  assert.strictEqual(await meu.get('k'), undefined);
});

test('cofre: gravação recusada pelo sistema não conta como gravada', async () => {
  const meu = new CofreDaJanela({ get: async () => 'antiga', store: async () => { throw new Error('cofre trancado'); }, delete: async () => undefined });
  await assert.rejects(meu.store('k', 'nova'), /cofre trancado/);
  assert.strictEqual(await meu.get('k'), 'antiga');
});
