// Confere o formato do número do pedido da Loja Exemplo (fluxo sintético).
// Entrada: numeroPedido. Saída: valido | invalido.
// O formato vem do Recurso lojaFormatoPedido: { "prefixo": "PED", "digitos": 5 }.
function run(numero) {
  var formato = {{resource.lojaFormatoPedido}};
  var texto = String(numero || '').trim().toUpperCase();
  var re = new RegExp('^' + formato.prefixo + '\\d{' + formato.digitos + '}$');
  return re.test(texto) ? 'valido' : 'invalido';
}
