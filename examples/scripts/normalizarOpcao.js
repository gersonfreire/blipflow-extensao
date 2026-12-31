// Normaliza a resposta do menu principal da Loja Exemplo (fluxo sintético).
// Entrada: respostaMenu (o que a pessoa digitou ou escolheu na lista).
// Saída: horarios | pedido | atendente | invalida.
// As regras vêm do Recurso lojaOpcoesMenu, gerado com "blipflow menu examples/menu-loja.json".
function run(resposta) {
  var regras = {{resource.lojaOpcoesMenu}};
  // Tira acentos (escritos como escape, nunca o caractere combinante literal) para casar com as regras.
  var texto = String(resposta || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  var achada = regras.filter(function (r) { return new RegExp(r.pattern, r.flags).test(texto); })[0];
  return achada ? achada.value : 'invalida';
}
