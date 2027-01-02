'use strict';
// Executa um script do Builder localmente, substituindo {{resource.nome}} pelo conteúdo do Recurso.
// Serve para testar a lógica antes de colar no Blip. Não reproduz o ambiente do Blip por inteiro:
// combine com o lint-script e com o teste real no [DEV].
const vm = require('vm');
const { semComentarios } = require('./lint-script');
const { comoNoExecutarScript } = require('./dialeto-script');

// O valor de um Recurso, ou de um campo dele em {{resource.nome@campo@subcampo}} (Recurso JSON).
// undefined: o Recurso ou o campo não existe.
function valorDoRecurso(recursos, nome, campo = '') {
  if (!Object.prototype.hasOwnProperty.call(recursos, nome)) return undefined;
  let v = recursos[nome];
  for (const c of String(campo || '').split('@').map((x) => x.trim()).filter(Boolean)) {
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return undefined; } }
    v = v && typeof v === 'object' ? v[c] : undefined;
    if (v === undefined || v === null) return undefined;
  }
  return campo && typeof v === 'object' ? JSON.stringify(v) : v;
}

// Diz todos os Recursos que faltam de uma vez; error.recursos: [{ nome, campo }]. Um que só aparece num
// comentário não faz falta ao script: fica como está. ignorar(ref): a referência que não se troca.
function montarFonte(fonte, recursos, { ignorar = () => false } = {}) {
  const faltam = new Map(); let codigo = null;
  const pronto = fonte.replace(/\{\{\s*resource\.([A-Za-z0-9_.-]+)\s*(?:@([^{}]*))?\}\}/g, (ref, nome, campo, i) => {
    if (ignorar(ref)) return ref;
    const v = valorDoRecurso(recursos, nome, campo);
    if (v !== undefined) return String(v).trim();
    if (codigo === null) codigo = semComentarios(fonte);
    if (codigo.slice(i, i + ref.length).trim()) {
      const tem = Object.prototype.hasOwnProperty.call(recursos, nome);
      faltam.set(`${nome}@${tem ? campo : ''}`, { nome, campo: tem ? campo.trim() : null });
    }
    return ref;
  });
  if (!faltam.size) return pronto;
  const sem = [...faltam.values()].filter((f) => !f.campo).map((f) => `"${f.nome}"`);
  const semCampo = [...faltam.values()].filter((f) => f.campo).map((f) => `o Recurso "${f.nome}" não tem o campo "${f.campo}"`);
  const texto = [sem.length > 1 ? `Recursos ${sem.slice(0, -1).join(', ')} e ${sem[sem.length - 1]} não informados` : sem.length ? `Recurso ${sem[0]} não informado` : '', ...semCampo].filter(Boolean).join('; ');
  throw Object.assign(new Error(texto), { recursos: [...faltam.values()] });
}

function executar(fonte, recursos, args = [], funcao = 'run') {
  const pronto = comoNoExecutarScript(montarFonte(fonte, recursos));
  const ctx = vm.createContext({});
  vm.runInContext(pronto, ctx, { timeout: 1000 });
  return vm.runInContext(`${funcao}.apply(null, ${JSON.stringify(args)})`, ctx, { timeout: 1000 });
}

module.exports = { montarFonte, valorDoRecurso, executar };
