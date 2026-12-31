// Deixa o número do pedido em maiúsculas e sem espaços, para montar o endereço da consulta.
// Entrada: numeroPedido. Saída: o número normalizado (ex.: "ped00001" vira "PED00001").
function run(numeroPedido) {
  return String(numeroPedido || '').replace(/\s+/g, '').toUpperCase();
}
