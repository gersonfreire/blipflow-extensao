// Primeiro nome, com a inicial maiúscula. Sem nome, devolve texto vazio.
function run(nomeCompleto) {
  var partes = String(nomeCompleto || '').trim().split(/\s+/);
  var p = partes[0] || '';
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
}
