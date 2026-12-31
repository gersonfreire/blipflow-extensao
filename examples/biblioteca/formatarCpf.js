// Deixa só os números do CPF e põe pontos e traço. Devolve "invalido" se não tiver 11 números.
function run(cpf) {
  var n = String(cpf || '').replace(/\D/g, '');
  if (n.length !== 11) return 'invalido';
  return n.slice(0, 3) + '.' + n.slice(3, 6) + '.' + n.slice(6, 9) + '-' + n.slice(9);
}
