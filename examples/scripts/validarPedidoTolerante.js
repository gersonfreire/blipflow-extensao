// Nova versão de "Validar pedido": aceita espaços e hífen no número (ex.: "ped-12345").
// Entrada: numeroPedido. Saída: valido | invalido.
// O formato vem do Recurso lojaFormatoPedido: { "prefixo": "PED", "digitos": 5 }.
function run(numero) {
  var formato = {{resource.lojaFormatoPedido}};
  var texto = String(numero || '').toUpperCase().replace(/[\s-]/g, '');
  var re = new RegExp('^' + formato.prefixo + '\\d{' + formato.digitos + '}$');
  return re.test(texto) ? 'valido' : 'invalido';
}
