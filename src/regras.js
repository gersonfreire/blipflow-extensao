'use strict';
// As regras da conversa simulada que ainda não foram conferidas no Blip. Sem escolha, valem as de sempre; cada uma pode
// ser trocada pela do código público do Builder, de 2020 (ou, em script-recusado, por uma mais rigorosa). O id é o mesmo
// da dúvida que a conversa aponta quando as duas regras dariam resultados diferentes.
const REGRAS = [
  { id: 'comparar-texto', titulo: 'Comparar textos', hoje: 'diferencia maiúsculas e acentos', outra: '"igual a" ignora maiúsculas e acentos; "contém", "começa com" e "termina com" ignoram maiúsculas; "aproximado a" aceita até 25% de diferença' },
  { id: 'diferente-de-varios', titulo: '"Diferente de" com vários valores', hoje: 'precisa ser diferente de todos', outra: 'basta ser diferente de um' },
  { id: 'acoes-globais-por-bloco', titulo: 'Ações globais', hoje: 'rodam em todo bloco', outra: 'rodam uma vez por mensagem: as de entrada quando ela chega, as de saída antes de esperar a próxima' },
  { id: 'http-nao-completou', titulo: 'Chamada de API que não se completa', hoje: 'grava status 500 e corpo vazio', outra: 'não grava nada; ficam os valores anteriores' },
  { id: 'http-corpo-vazio', titulo: 'API que responde com corpo vazio', hoje: 'grava o vazio', outra: 'mantém o corpo anterior' },
  { id: 'script-com-erro', titulo: 'Script com erro', hoje: 'a conversa acaba', outra: 'o bot não responde, e a mensagem seguinte continua no mesmo bloco; a ação com continueOnError segue em frente' },
  { id: 'limite-de-blocos', titulo: 'Blocos seguidos sem esperar resposta', hoje: 'para em 50', outra: 'erro depois de 10' },
  { id: 'chaves-com-espaco', titulo: 'Variável com espaço dentro das chaves', hoje: 'troca pelo valor', outra: 'não troca: o texto sai com as chaves' },
  { id: 'bloco-apagado', titulo: 'Bloco apagado com a conversa parada nele', hoje: 'a conversa acaba', outra: 'o bloco inicial atende a mensagem' },
  { id: 'calendar-datetime', titulo: '{{calendar.datetime}}', hoje: 'mês/dia/ano, como 12/30/26 20:38:37', outra: 'ano-mês-dia, como 2026-12-30T20:38:37Z' },
  { id: 'script-recusado', titulo: 'Script que usa o que o Blip recusa', hoje: 'roda, com aviso', outra: 'falha como um script com erro', rigorosa: true },
];
const IDS = new Set(REGRAS.map((r) => r.id));
const DE_2020 = 'blip-2020'; // todas as do código de 2020; a mais rigorosa é escolhida pelo id

// escolha: nada ou "atuais", "blip-2020", um id, vários separados por vírgula, ou uma lista. Devolve o Set das trocadas.
function lerRegras(escolha) {
  if (escolha === undefined || escolha === null || escolha === false || escolha === 'atuais') return new Set();
  if (typeof escolha !== 'string' && !Array.isArray(escolha)) throw new Error('"regras" deve ser "atuais", "blip-2020" ou uma lista de regras');
  const pedidas = (Array.isArray(escolha) ? escolha : escolha.split(',')).map((x) => String(x).trim()).filter(Boolean);
  const ids = pedidas.flatMap((x) => (x === DE_2020 ? REGRAS.filter((r) => !r.rigorosa).map((r) => r.id) : [x]));
  const estranha = ids.find((x) => !IDS.has(x));
  if (estranha) throw new Error(`regra desconhecida: "${estranha}" (há ${DE_2020}, ${[...IDS].join(', ')})`);
  return new Set(ids);
}

module.exports = { REGRAS, lerRegras };
