// Usa as APIs do Script 2.0 como a ajuda do Blip mostra; o tsc confere com o blip-script-v2.d.ts
// (npm run verificar:tipos). Não é um script de bot.
/** @param {string} pedido */
async function run(pedido) {
  const data = time.parseDate('01/02/2021', { format: 'MM/dd/yyyy', culture: 'pt-BR' });
  const texto = time.dateToString(data);
  time.sleep(50);
  await context.setVariableAsync('ultimoPedido', { numero: pedido }, TimeSpan.fromMinutes(5));
  const anterior = await context.getVariableAsync('ultimoPedido');
  await context.deleteVariableAsync('ultimoPedido');
  const resposta = await request.fetchAsync('https://api.exemplo.com/pedidos/' + pedido, { method: 'GET', headers: { Accept: 'application/json' } });
  const json = await resposta.jsonAsync();
  return JSON.stringify({ texto, anterior: anterior.trim(), status: resposta.status, ok: resposta.success, json });
}
