// Descreva: que bloco/ação usa este script, as entradas e a saída.
// Entradas: opcao. Saída: JSON com a lista da opção.
function run(opcao) {
  var listas = {{resource.exemploLista}};
  return JSON.stringify(listas[opcao] || []);
}
