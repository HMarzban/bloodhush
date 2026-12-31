/* The wordmark, alive. Classic script; needs brand/shapes.js. Exposes window.Word.
   Each row of a letter slides by the level it is given. Give it nothing and the word is still. */
(() => {
  const { word, small } = SHAPES, NS = "http://www.w3.org/2000/svg";
  /** draws the word into `host`, `height` px tall; `tail` is where the red line ends, in font units */
  window.Word = (host, { height, tail = word.w } = {}) => {
    const svg = document.createElementNS(NS, "svg"), rows = [];
    svg.setAttribute("viewBox", `0 -26 ${word.w} ${word.h + 52}`);
    svg.setAttribute("aria-hidden", "true");
    if (height) svg.setAttribute("height", height);
    const add = (d, fill) => { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); p.setAttribute("style", `fill:var(${fill})`); svg.append(p); return p; };
    word.rows.forEach((letter, i) => letter.forEach((d, k) => { if (d) rows.push({ i, k, dx: 0, p: add(d, "--ink") }); }));
    const line = add(word.line.replace("{end}", tail), "--red");
    host.replaceChildren(svg);
    return {
      svg,
      tail(v) { line.setAttribute("d", word.line.replace("{end}", v)); },
      /** level(letter, row) gives 0..1; `loud` is how many letters may carry sound, and it fades towards the last */
      shake(level, loud = word.loud) {
        for (const r of rows) {
          const dx = r.i < loud ? Math.round(level(r.i, r.k) * word.swing * Math.min(1, loud) * (1 - r.i / loud)) * (r.k % 2 ? 1 : -1) : 0;
          if (dx !== r.dx) { r.dx = dx; r.p.setAttribute("transform", `translate(${dx} 0)`); }
        }
      },
    };
  };
  /** the plain cut, for heights under 72 px */
  window.Word.small = (height, label) => `<svg viewBox="0 -26 ${small.w} ${small.h + 52}" height="${height}" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}><path fill="var(--ink)" d="${small.d}"/><path fill="var(--red)" d="${small.line.replace("{end}", small.w)}"/></svg>`;
})();
