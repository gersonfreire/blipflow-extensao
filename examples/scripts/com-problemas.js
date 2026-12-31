// Script de exemplo com problemas de propósito, para ver o lint-script em ação.
// Não cole no Blip.
function run(lista) {
  var itens = JSON.parse(lista);
  var total = 0;
  for (const item of itens) {
    total += item.valor;
  }
  var codigo = String(itens[0].codigo).match(/\d+/);
  return JSON.stringify({ total: total, codigo: codigo });
}
