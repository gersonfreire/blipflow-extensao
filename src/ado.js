'use strict';
// Leitura (somente leitura) de cards do Azure DevOps. Sem PAT, usa o acesso do ambiente (proxy).
const semHtml = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

class Ado {
  constructor({ org, project, pat, fetchImpl }) {
    this.base = `https://dev.azure.com/${org}/${project}/_apis`;
    this.pat = pat; this.fetch = fetchImpl || globalThis.fetch;
  }
  async card(id) {
    const headers = this.pat ? { Authorization: 'Basic ' + Buffer.from(`:${this.pat}`).toString('base64') } : {};
    const r = await this.fetch(`${this.base}/wit/workitems/${id}?$expand=relations&api-version=7.1`, { headers });
    if (!r.ok) throw new Error(`Azure DevOps respondeu HTTP ${r.status} para o card ${id}`);
    const tipo = r.headers && r.headers.get ? r.headers.get('content-type') || '' : 'application/json';
    if (!tipo.includes('json')) throw new Error(`o Azure DevOps não devolveu JSON para o card ${id} (falta autenticação? defina ADO_PAT no .env)`);
    const d = await r.json();
    const f = d.fields || {};
    const resp = f['System.AssignedTo'];
    return {
      id: d.id, tipo: f['System.WorkItemType'], estado: f['System.State'], titulo: f['System.Title'],
      responsavel: resp && resp.displayName, horas: f['Microsoft.VSTS.Scheduling.OriginalEstimate'],
      descricao: semHtml(f['System.Description']),
      filhos: (d.relations || []).filter((x) => x.rel === 'System.LinkTypes.Hierarchy-Forward').map((x) => Number(x.url.split('/').pop())),
    };
  }
  async arvore(id, nivel = 0, max = 4) {
    const c = await this.card(id);
    const filhos = nivel < max ? await Promise.all(c.filhos.map((i) => this.arvore(i, nivel + 1, max))) : [];
    return { ...c, filhosCards: filhos };
  }
}

function imprimirArvore(n, nivel = 0) {
  const h = n.horas ? ` · ${n.horas} h` : '';
  return [`${'  '.repeat(nivel)}${n.id} ${n.tipo} [${n.estado}] ${n.titulo}${h}`, ...n.filhosCards.flatMap((f) => imprimirArvore(f, nivel + 1))];
}

module.exports = { Ado, imprimirArvore, semHtml };
