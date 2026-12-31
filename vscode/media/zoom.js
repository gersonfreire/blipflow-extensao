// Visor de desenho (usado pelo desenho do fluxo e pela pré-visualização do subbot): mostra um SVG do
// blipflow num area, com zoom pela roda do mouse (em volta do ponteiro), arrastar para mover,
// "ajustar" (o fluxo inteiro) e "100%". O SVG traz a área total em data-min-x, data-min-y,
// data-largura e data-altura. "Clique" só é avisado quando o ponteiro quase não andou.
(function () {
  const ESCALA_MIN = 0.25; // 400% de zoom
  const ESCALA_MAX = 25;   // 4% de zoom

  window.BlipflowZoom = function (area, { aoClicar, aoDuploClique } = {}) {
    let svg = null;
    let total = { x: 0, y: 0, w: 400, h: 300 };
    let vb = null; // { x, y, w, h } da viewBox atual, na proporção do area
    const tam = () => ({ w: Math.max(50, area.clientWidth), h: Math.max(50, area.clientHeight) });
    const escala = () => (vb ? vb.w / tam().w : 1);
    const aplicar = () => { if (svg && vb) svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`); };

    function centrarEm(cx, cy, s) {
      const t = tam();
      s = Math.min(ESCALA_MAX, Math.max(ESCALA_MIN, s));
      vb = { x: cx - (t.w * s) / 2, y: cy - (t.h * s) / 2, w: t.w * s, h: t.h * s };
      aplicar();
    }
    function ajustar() {
      const t = tam();
      const s = Math.max(total.w / t.w, total.h / t.h, ESCALA_MIN);
      centrarEm(total.x + total.w / 2, total.y + total.h / 2, s);
    }
    function cem() {
      const c = vb ? { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 } : { x: total.x + total.w / 2, y: total.y + total.h / 2 };
      centrarEm(c.x, c.y, 1);
    }
    // Centraliza um bloco (pelo data-id), sem aproximar além de 100%.
    function centrar(id) {
      const g = svg && svg.querySelector(`g.bloco[data-id="${CSS.escape(id)}"]`);
      const r = g && g.querySelector('rect.caixa');
      if (!r) return false;
      const x = +r.getAttribute('x'); const y = +r.getAttribute('y'); const w = +r.getAttribute('width'); const h = +r.getAttribute('height');
      centrarEm(x + w / 2, y + h / 2, Math.min(escala(), 1));
      return true;
    }
    // Troca o SVG; com manter, fica no mesmo lugar e no mesmo zoom (atualização do mesmo fluxo).
    function mostrar(textoSvg, { manter } = {}) {
      area.innerHTML = textoSvg;
      svg = area.querySelector('svg');
      if (!svg) return;
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      total = { x: +svg.dataset.minX || 0, y: +svg.dataset.minY || 0, w: +svg.dataset.largura || 400, h: +svg.dataset.altura || 300 };
      if (manter && vb) aplicar(); else ajustar();
    }

    // Arrastar para mover; clique (sem arrastar) e duplo clique nos blocos.
    let arrasto = null;
    area.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !vb) return;
      arrasto = { x: e.clientX, y: e.clientY, vb: { ...vb }, andou: false, id: e.pointerId };
    });
    area.addEventListener('pointermove', (e) => {
      if (!arrasto) return;
      const dx = e.clientX - arrasto.x; const dy = e.clientY - arrasto.y;
      if (!arrasto.andou && Math.hypot(dx, dy) < 4) return;
      if (!arrasto.andou) { arrasto.andou = true; area.setPointerCapture(arrasto.id); area.classList.add('arrastando'); }
      const s = arrasto.vb.w / tam().w;
      vb = { ...arrasto.vb, x: arrasto.vb.x - dx * s, y: arrasto.vb.y - dy * s };
      aplicar();
    });
    const soltar = (e) => {
      if (!arrasto) return;
      const andou = arrasto.andou;
      arrasto = null;
      area.classList.remove('arrastando');
      if (!andou && aoClicar) aoClicar(e.target.closest ? e.target.closest('g.bloco') : null, e);
    };
    area.addEventListener('pointerup', soltar);
    area.addEventListener('pointercancel', () => { arrasto = null; area.classList.remove('arrastando'); });
    area.addEventListener('dblclick', (e) => {
      const g = e.target.closest && e.target.closest('g.bloco');
      if (g && aoDuploClique) aoDuploClique(g, e);
    });
    area.addEventListener('wheel', (e) => {
      if (!vb) return;
      e.preventDefault();
      const t = tam();
      const rect = area.getBoundingClientRect();
      const mx = (e.clientX - rect.left) / t.w; const my = (e.clientY - rect.top) / t.h;
      const px = vb.x + mx * vb.w; const py = vb.y + my * vb.h;
      const s = Math.min(ESCALA_MAX, Math.max(ESCALA_MIN, escala() * Math.exp(e.deltaY * 0.0015)));
      vb = { x: px - mx * t.w * s, y: py - my * t.h * s, w: t.w * s, h: t.h * s };
      aplicar();
    }, { passive: false });
    // Ao mudar o tamanho do painel, mantém o centro e o zoom.
    new ResizeObserver(() => { if (vb) centrarEm(vb.x + vb.w / 2, vb.y + vb.h / 2, escala()); }).observe(area);

    return { mostrar, ajustar, cem, centrar, svg: () => svg };
  };

  // Destaca um bloco e as ligações dele (setas que saem e que chegam, e os blocos do outro lado).
  window.BlipflowDestacar = function (svg, id) {
    if (!svg) return;
    svg.querySelectorAll('.selecionado, .ligada, .vizinho').forEach((x) => x.classList.remove('selecionado', 'ligada', 'vizinho'));
    svg.classList.toggle('com-selecao', !!id);
    if (!id) return;
    const sel = svg.querySelector(`g.bloco[data-id="${CSS.escape(id)}"]`);
    if (!sel) { svg.classList.remove('com-selecao'); return; }
    sel.classList.add('selecionado');
    svg.querySelectorAll('g.seta, g.externo').forEach((s) => {
      if (s.dataset.de === id || s.dataset.para === id) {
        s.classList.add('ligada');
        const outro = s.dataset.de === id ? s.dataset.para : s.dataset.de;
        const v = outro && svg.querySelector(`g.bloco[data-id="${CSS.escape(outro)}"]`);
        if (v && v !== sel) v.classList.add('vizinho');
      }
    });
  };
})();
