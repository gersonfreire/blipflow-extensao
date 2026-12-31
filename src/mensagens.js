'use strict';
// O que serve para desenhar uma mensagem do bot, além do texto: opções que se tocam, arquivo, cartões e lugar.
//   { tipo: 'opcoes', botao, opcoes: [{ rotulo, descricao, valor }] }
//   { tipo: 'midia', midia (imagem | audio | video | documento), endereco, legenda }
//   { tipo: 'cartoes', cartoes: [{ rotulo, descricao, imagem, opcoes }] }
//   { tipo: 'local', latitude, longitude, rotulo }   { tipo: 'link', endereco, rotulo }
// Os nomes evitam "titulo" e "acao", que o resultado da conversa deixa passar sem ocultar segredos.
const texto = (v) => (v === undefined || v === null ? undefined : typeof v === 'string' ? v : JSON.stringify(v));
const semVazios = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''));
const MIDIAS = { image: 'imagem', audio: 'audio', video: 'video' };

// { type, value } do LIME: o rótulo de um cabeçalho ou de uma opção pode ser um texto, um link ou uma mídia.
const doDocumento = (d) => (d && typeof d === 'object' && 'value' in d ? d.value : d);
const rotuloDe = (d) => { const v = doDocumento(d); return v && typeof v === 'object' ? texto(v.title || v.text || v.uri || v) : texto(v); };

const opcaoDoSelect = (o) => semVazios({ rotulo: texto(o.text) || rotuloDe(o.label) || texto(doDocumento(o.value)), valor: texto(doDocumento(o.value)) ?? texto(o.order) });

function cartao(d) {
  const c = doDocumento(d) || {}; const h = doDocumento(c.header) || {}; const ehTexto = typeof h !== 'object';
  return semVazios({ rotulo: ehTexto ? String(h) : texto(h.title), descricao: ehTexto ? undefined : texto(h.text), imagem: ehTexto ? undefined : texto(h.uri), opcoes: (c.options || []).map(opcaoDoSelect) });
}

function doInterativo(it) {
  const a = it.action || {};
  const opcoes = [
    ...(a.buttons || []).map((b) => semVazios({ rotulo: (b.reply && b.reply.title) || b.title, valor: texto((b.reply && b.reply.id) || b.id) })),
    ...(a.sections || []).flatMap((s) => (s.rows || []).map((r) => semVazios({ rotulo: r.title, descricao: r.description, valor: texto(r.id) }))),
  ].filter((o) => o.rotulo);
  return opcoes.length ? semVazios({ tipo: 'opcoes', botao: a.button, opcoes }) : null;
}

function visualDe(tipo, c) {
  if (!c || typeof c !== 'object') return null;
  switch (tipo) {
    case 'application/vnd.lime.select+json': return { tipo: 'opcoes', opcoes: (c.options || []).map(opcaoDoSelect) };
    case 'application/vnd.lime.media-link+json':
      return semVazios({ tipo: 'midia', midia: MIDIAS[String(c.type || '').split('/')[0]] || 'documento', endereco: texto(c.uri), legenda: [c.title, c.text].filter(Boolean).join(' · ') });
    case 'application/vnd.lime.web-link+json': return semVazios({ tipo: 'link', endereco: texto(c.uri), rotulo: texto(c.title) || texto(c.text) });
    case 'application/vnd.lime.location+json': return semVazios({ tipo: 'local', latitude: c.latitude, longitude: c.longitude, rotulo: texto(c.text) });
    case 'application/vnd.lime.document-select+json': return { tipo: 'cartoes', cartoes: [cartao(c)] };
    case 'application/vnd.lime.collection+json': return /document-select/.test(c.itemType || '') ? { tipo: 'cartoes', cartoes: (c.items || []).map(cartao) } : null;
    case 'application/json': return c.interactive ? doInterativo(c.interactive) : null;
    default: return null;
  }
}

module.exports = { visualDe };
