'use strict';
// Trava de ambiente antes de gravar: o blipflow só sabe que um bot é de produção porque o bots.json diz
// "ambiente": "prd". Um bot de produção cadastrado como dev passaria por essa guarda, então, antes de
// gravar, o nome do cadastro e o id também são olhados. O id sai do nome do bot no portal ("Loja [DEV]"
// vira lojadev) e a chave tem de ser dele. O nome que o portal mostra hoje não é lido.
const MARCAS = [
  ['dev', /^(dev|desenv|desenvolvimento)$/],
  ['hmg', /^(hmg|hom|homolog|homologacao)$/],
  ['prd', /^(prd|prod|producao)$/],
];
const FIM_DO_ID = { dev: 'dev', hmg: 'hmg', hom: 'hmg', prd: 'prd', prod: 'prd' };

// O ambiente escrito como palavra num nome: "Loja [DEV]", "loja-dev", "LOJA_DEV". Vale a última palavra.
function ambienteNoNome(nome) {
  const palavras = String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (const p of palavras.reverse()) for (const [ambiente, re] of MARCAS) if (re.test(p.replace(/\d+$/, ''))) return ambiente;
  return null;
}

// O ambiente no fim de um id, que não tem separador: "lojaexemplodev", "lojaexemplohmg2".
function ambienteNoId(id) {
  const m = /(dev|hmg|hom|prd|prod)\d*$/i.exec(String(id || ''));
  return m ? FIM_DO_ID[m[1].toLowerCase()] : null;
}

// Gravar neste bot pede uma confirmação a mais? motivo: a frase para a pessoa, ou null.
// bot prd não chega aqui: o envio é recusado.
function conferirAmbiente({ nome, bot }) {
  const noNome = ambienteNoNome(nome) || ambienteNoId(nome);
  const noId = ambienteNoId(bot.id);
  let motivo = null;
  if (bot.ambiente === 'prd') motivo = null;
  else if (bot.ambiente !== 'dev' && bot.ambiente !== 'hmg') motivo = `o "ambiente" de "${nome}" (${bot.id}) no bots.json não é dev nem hmg (veio ${JSON.stringify(bot.ambiente)}). Pode ser um bot de produção.`;
  else if (noNome === 'prd' || noId === 'prd') motivo = `${noId === 'prd' ? `o id "${bot.id}"` : `o nome "${nome}"`} parece de produção, mas o bots.json diz ambiente ${bot.ambiente}.`;
  else if (!noNome && !noId) motivo = `nem o nome "${nome}" nem o id "${bot.id}" têm DEV ou HMG, e o bots.json diz ambiente ${bot.ambiente}. Pode ser um bot de produção cadastrado errado.`;
  return { pedir: motivo !== null, motivo };
}

module.exports = { ambienteNoNome, ambienteNoId, conferirAmbiente };
