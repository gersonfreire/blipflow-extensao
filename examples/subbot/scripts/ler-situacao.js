// Lê a situação do pedido na resposta da API (um JSON como { "situacao": "a caminho" }).
// Entrada: respostaPedido. Saída: a situação.
// O JSON.parse fica sem try/catch de propósito: o subbot gerar protege a leitura e, se a
// resposta não for JSON (uma página de erro em HTML, por exemplo), a saída recebe "erro".
function run(respostaPedido) {
  var pedido = JSON.parse(respostaPedido);
  return String(pedido.situacao || '');
}
