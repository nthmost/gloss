/* gloss — radial word-root explorer (vanilla JS + SVG) */
(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const svg = $("#graph"), tip = $("#tip"), panel = $("#panel"), empty = $("#empty");
  const qInput = $("#q"), suggest = $("#suggest");

  const REL_COLOR = {
    inh: "var(--rel-inh)", bor: "var(--rel-bor)", der: "var(--rel-der)", calque: "var(--rel-calque)",
    root: "var(--rel-root)", cog: "var(--rel-cog)", noncog: "var(--rel-noncog)", affix: "var(--rel-affix)",
    doublet: "var(--rel-doublet)", cousin: "var(--rel-cousin)",
  };
  const REL_NAME = {
    inh: "inherited", bor: "borrowed", der: "derived", calque: "calque", root: "root",
    cog: "cognate", noncog: "not cognate", affix: "formed from / forms", doublet: "doublet", cousin: "shares an ancestor",
  };

  // Where each group sits around the centre. Angles in degrees, SVG convention
  // (0 = right, 90 = down). `span` is the total arc the group may occupy.
  const SECTORS = [
    { key: "ancestors",   label: "came from",    mid: -90, span: 110 },
    { key: "descendants", label: "went on to",   mid: 90,  span: 130 },
    { key: "cognates",    label: "cognates",     mid: 180, span: 70 },
    { key: "kin",         label: "kin",          mid: 0,   span: 70 },
  ];

  const EXAMPLES = [
    ["en", "gloss"], ["grc", "γλῶσσα"], ["la", "glossa"], ["ar", "قهوة"], ["sa", "योग"],
    ["zh", "茶"], ["ine-pro", "*wódr̥"], ["ga", "uisce"], ["ja", "寿司"], ["fa", "شکر"],
  ];

  // ------------------------------------------------------------------ utils
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s || "");
  const wordUrl = (lang, word) => `/w/${encodeURIComponent(lang)}/${encodeURIComponent(word)}`;
  const wiktUrl = (lang, word, langName) => {
    const w = word.replace(/^\*/, "");
    const recon = word.startsWith("*") || /-pro$/.test(lang);
    const title = recon ? `Reconstruction:${langName}/${w}` : w;
    return `https://en.wiktionary.org/wiki/${encodeURIComponent(title).replace(/%2F/g, "/")}#${encodeURIComponent(langName.replace(/ /g, "_"))}`;
  };
  const el = (name, attrs = {}, parent) => {
    const n = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.appendChild(n);
    return n;
  };
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  async function api(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`${r.status} ${path}`);
    return r.json();
  }

  // ------------------------------------------------------------------ state
  let current = null; // {lang, word}
  let graphData = null;
  const HOME_H1 = empty.querySelector("h1").textContent;

  // ------------------------------------------------------------------ trail
  // The path of words walked this session. Revisiting a word folds the loop
  // shut rather than growing the trail; going back in history shortens it.
  const TRAIL_MAX = 30;
  const trailEl = $("#trail"), trailItems = $("#trail-items");
  let trail = [];
  try { trail = JSON.parse(sessionStorage.getItem("gloss.trail") || "[]"); } catch { /* private mode */ }

  const trailSave = () => { try { sessionStorage.setItem("gloss.trail", JSON.stringify(trail)); } catch { /* private mode */ } };

  function trailPush(lang, word) {
    const i = trail.findIndex((t) => t.lang === lang && t.word === word);
    if (i >= 0) trail.length = i + 1;
    else {
      trail.push({ lang, word });
      if (trail.length > TRAIL_MAX) trail.splice(0, trail.length - TRAIL_MAX);
    }
    trailSave();
    renderTrail();
  }
  function trailTrim(n) { if (n >= 0 && n < trail.length - 1) { trail.length = n + 1; trailSave(); } renderTrail(); }
  function trailClear() { trail = []; trailSave(); renderTrail(); }

  function renderTrail() {
    if (trail.length < 2) { trailEl.hidden = true; trailItems.replaceChildren(); return; }
    trailEl.hidden = false;
    trailItems.innerHTML = trail.map((t, i) => {
      const where = esc(t.lang_name || t.lang);
      return i === trail.length - 1
        ? `<b class="trail-now" aria-current="page" title="${where}">${esc(t.word)}</b>`
        : `<a href="${wordUrl(t.lang, t.word)}" data-ti="${i}" title="${where}">${esc(t.word)}</a>`;
    }).join('<span class="trail-sep" aria-hidden="true">›</span>');
    trailItems.querySelectorAll("a[data-ti]").forEach((a) => a.addEventListener("click", (ev) => {
      ev.preventDefault();
      const t = trail[+a.dataset.ti];
      if (t) navigate(t.lang, t.word);
    }));
    trailItems.scrollLeft = trailItems.scrollWidth;
  }
  $("#trail-clear").addEventListener("click", () => {
    const keep = trail[trail.length - 1];
    trail = keep ? [keep] : [];
    trailSave();
    renderTrail();
  });

  function navigate(lang, word, push = true) {
    deselect(); // touch has no mouseleave, so drop the tap-origin peek before recentring
    if (push) {
      trailPush(lang, word);
      history.pushState({ lang, word, ti: trail.length - 1 }, "", wordUrl(lang, word));
    }
    load(lang, word);
  }

  async function load(lang, word) {
    current = { lang, word };
    document.title = `${word} · gloss`;
    qInput.value = word;
    hideSuggest();
    try {
      graphData = await api(`/api/graph/${encodeURIComponent(lang)}/${encodeURIComponent(word)}`);
    } catch (e) {
      graphData = null;
      if (/^503/.test(e.message)) showEmpty("The dictionary is being rebuilt right now — try again in a few minutes.");
      else if (/^404/.test(e.message)) showEmpty(`Couldn't find “${word}” in ${lang}.`);
      else showEmpty("Something went wrong talking to the server.");
      return;
    }
    // the language name only arrives with the graph; backfill it for the trail
    const t = trail.find((x) => x.lang === lang && x.word === word);
    if (t && !t.lang_name) { t.lang_name = graphData.center.lang_name || lang; trailSave(); renderTrail(); }
    empty.hidden = true;
    panel.hidden = false;
    resetView(false);
    render(graphData);
    renderPanel(graphData);
    askPageChanged();
  }

  function showEmpty(msg) {
    empty.hidden = false;
    panel.hidden = true;
    deselect();
    svg.replaceChildren();
    svg.classList.remove("live");
    root = null; nodes = []; cursor = -1;
    viewCtl.hidden = true;
    empty.querySelector("h1").textContent = msg || HOME_H1;
    askPageChanged();
  }

  // ------------------------------------------------------------------ view: pan & zoom
  // Everything is drawn into one <g>; panning and zooming is a transform on it,
  // so layout never has to be recomputed. At k=1 the map leaves touch alone so
  // a finger still scrolls the page; once you zoom in it becomes a canvas you
  // can drag (the `zoomed` class flips touch-action).
  const K_MIN = 0.35, K_MAX = 6;
  const viewCtl = $("#view-ctl"), viewReset = $("#view-reset");
  let root = null;
  let view = { k: 1, tx: 0, ty: 0 };

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  /** SVG user units per CSS pixel (1 unless the viewBox and the box disagree). */
  function svgScale() {
    const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
    return r.width ? vb.width / r.width : 1;
  }
  /** A client point in the SVG's own (pre-transform) coordinates. */
  function svgPoint(cx, cy) {
    const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
    return { x: (cx - r.left) * (r.width ? vb.width / r.width : 1), y: (cy - r.top) * (r.height ? vb.height / r.height : 1) };
  }

  function applyView() {
    if (!root) return;
    root.setAttribute("transform", `translate(${view.tx.toFixed(2)},${view.ty.toFixed(2)}) scale(${view.k.toFixed(4)})`);
    const moved = Math.abs(view.k - 1) > 0.002 || Math.abs(view.tx) > 0.5 || Math.abs(view.ty) > 0.5;
    viewReset.hidden = !moved;
    svg.classList.toggle("zoomed", view.k > 1.002);
  }
  function resetView(apply = true) {
    view = { k: 1, tx: 0, ty: 0 };
    if (apply) applyView();
  }
  /** Zoom to k keeping the content point currently under (px,py) under it. */
  function zoomTo(k, px, py) {
    const cx = (px - view.tx) / view.k, cy = (py - view.ty) / view.k;
    view.k = clamp(k, K_MIN, K_MAX);
    view.tx = px - cx * view.k;
    view.ty = py - cy * view.k;
    applyView();
  }
  function zoomStep(f) {
    const vb = svg.viewBox.baseVal;
    zoomTo(view.k * f, vb.width / 2, vb.height / 2);
  }

  svg.addEventListener("wheel", (ev) => {
    if (!graphData) return;
    ev.preventDefault();
    const p = svgPoint(ev.clientX, ev.clientY);
    const dy = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaMode === 2 ? ev.deltaY * 400 : ev.deltaY;
    zoomTo(view.k * Math.exp(-dy * 0.0016), p.x, p.y);
  }, { passive: false });

  // drag to pan (mouse always; touch once zoomed in), two fingers to pinch
  const pointers = new Map();
  let pan = null, pinch = null, justDragged = false, lastPointer = "mouse";

  function startPinch() {
    const [a, b] = [...pointers.values()];
    const mid = svgPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
    return {
      dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      k: view.k,
      cx: (mid.x - view.tx) / view.k,
      cy: (mid.y - view.ty) / view.k,
    };
  }
  function movePinch() {
    const [a, b] = [...pointers.values()];
    const mid = svgPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
    view.k = clamp(pinch.k * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist), K_MIN, K_MAX);
    view.tx = mid.x - pinch.cx * view.k;
    view.ty = mid.y - pinch.cy * view.k;
    applyView();
  }

  svg.addEventListener("pointerdown", (ev) => {
    lastPointer = ev.pointerType || "mouse";
    if (!graphData || (ev.pointerType === "mouse" && ev.button !== 0)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 2) { pan = null; pinch = startPinch(); }
    else if (pointers.size === 1 && (ev.pointerType === "mouse" || view.k > 1.002)) {
      pan = { x: ev.clientX, y: ev.clientY, tx: view.tx, ty: view.ty, moved: false };
      try { svg.setPointerCapture(ev.pointerId); } catch { /* not capturable */ }
    }
  });
  svg.addEventListener("pointermove", (ev) => {
    const p = pointers.get(ev.pointerId);
    if (p) { p.x = ev.clientX; p.y = ev.clientY; }
    if (pinch && pointers.size >= 2) return movePinch();
    if (!pan) return;
    const dx = ev.clientX - pan.x, dy = ev.clientY - pan.y;
    if (!pan.moved && Math.hypot(dx, dy) < 5) return;
    if (!pan.moved) { pan.moved = true; deselect(); svg.classList.add("grabbing"); }
    const s = svgScale();
    view.tx = pan.tx + dx * s;
    view.ty = pan.ty + dy * s;
    applyView();
  });
  function endPointer(ev) {
    pointers.delete(ev.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pan && pointers.size === 0) {
      // a drag must not also count as a click on whatever was under the cursor
      if (pan.moved) { justDragged = true; setTimeout(() => { justDragged = false; }, 0); }
      pan = null;
      svg.classList.remove("grabbing");
    }
  }
  svg.addEventListener("pointerup", endPointer);
  svg.addEventListener("pointercancel", endPointer);

  $("#view-in").addEventListener("click", () => zoomStep(1.3));
  $("#view-out").addEventListener("click", () => zoomStep(1 / 1.3));
  viewReset.addEventListener("click", () => resetView());

  // ------------------------------------------------------------------ render: graph
  // text measurement for collision-aware label placement
  const mctx = document.createElement("canvas").getContext("2d");
  function textW(s, font) { mctx.font = font; return mctx.measureText(s || "").width; }

  /** Build a label spec (lines + bounding box) for a node at angle a (radians). */
  function labelSpec(p, a, compact) {
    // on narrow screens every label hangs above/below its dot so nothing runs off the sides
    const right = !compact && Math.cos(a) > 0.2, left = !compact && Math.cos(a) < -0.2;
    const anchor = right ? "start" : left ? "end" : "middle";
    const dx = right ? 10 : left ? -10 : 0;
    const below = Math.sin(a) > 0;
    const wordMax = p.isMore ? 40 : p.cousin ? 16 : compact ? 16 : 22;
    const word = p.isMore ? p.node.word : trunc(p.node.word, wordMax);
    const meta = p.isMore ? "" : (p.node.lang_name || "").toUpperCase() + (p.node.roman && !p.cousin ? `  ·  ${p.node.roman}` : "");
    const gloss = p.isMore || p.cousin || compact || !p.node.gloss ? "" : trunc(p.node.gloss.split(" · ")[0], 34);
    const lines = [[word, "word"], ...(meta ? [[meta, "meta"]] : []), ...(gloss ? [[gloss, "gloss"]] : [])];
    const wW = textW(word, `${p.isMore ? "12px Inter" : "16px 'Gentium Plus', Georgia, serif"}`);
    const w = Math.max(wW, textW(meta, "10.5px Inter, sans-serif"), textW(gloss, "11px Inter, sans-serif")) + 4;
    const h = 6 + lines.length * 13;
    // vertical offset: side labels centre on the dot; top/bottom labels sit above/below it
    const dy = anchor === "middle" ? (below ? 14 : -(h - 4)) : -(h / 2) + 6;
    const x0 = anchor === "start" ? dx : anchor === "end" ? dx - w : -w / 2;
    return { anchor, dx, dy, lines, box: { x: x0, y: dy - 2, w, h } };
  }
  const overlaps = (a, b, pad = 4) => !(a.x + a.w + pad < b.x || b.x + b.w + pad < a.x || a.y + a.h + pad < b.y || b.y + b.h + pad < a.y);

  /**
   * Place `items` evenly across a sector on an ellipse; if labels collide, drop
   * the tail of the list (replaced by a "+n more" node) until they fit.
   */
  function placeArc(items, sec, rx, ry, cx, cy, taken, compact, opts = {}) {
    const maxStep = opts.maxStep ?? 30;
    for (let n = items.length + 1; n >= 1; n--) {
      const show = items.slice(0, n <= items.length ? n : items.length);
      const more = items.length - show.length;
      const list = show.map((node) => ({ node, cousin: !!opts.cousin }));
      if (more > 0) list.push({ node: { more, grp: sec.key, word: `+${more} more`, lang_name: "", gloss: "" }, isMore: true });
      const k = list.length;
      const full = opts.full && k > 1;
      const span = full ? 360 : Math.min(sec.span, (k - 1) * maxStep);
      const step = k > 1 ? span / (full ? k : k - 1) : 0;
      const start = full ? sec.mid : sec.mid - span / 2;
      const out = [];
      let ok = true;
      for (let i = 0; i < k && ok; i++) {
        const angle = start + i * step;
        const a = (angle * Math.PI) / 180;
        const x = cx + rx * Math.cos(a), y = cy + ry * Math.sin(a);
        const spec = labelSpec(list[i], a, compact);
        const box = { x: x + spec.box.x, y: y + spec.box.y, w: spec.box.w, h: spec.box.h };
        if (taken.some((b) => overlaps(box, b)) || out.some((o) => overlaps(box, o.box))) ok = false;
        out.push({ ...list[i], angle, x, y, spec, box });
      }
      if (ok || k === 1) { taken.push(...out.map((o) => o.box)); return out; }
    }
    return [];
  }

  function render(d) {
    svg.replaceChildren();
    const W = svg.clientWidth || 800, H = Math.max(svg.clientHeight, 520);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const cx = W / 2, cy = H / 2;
    const compact = W < 600;
    // inner ring (direct relations) and outer ring (cousins) are ellipses so
    // wide screens get wide layouts; labels hang outward from each ring.
    const rx1 = compact ? Math.max(70, W / 2 - 90) : Math.max(110, W / 2 - 250);
    const ry1 = compact ? Math.max(130, H / 2 - 150) : Math.max(110, H / 2 - 120);
    const rx2 = compact ? Math.max(rx1 + 30, W / 2 - 50) : Math.max(rx1 + 60, W / 2 - 130);
    const ry2 = compact ? Math.max(ry1 + 60, H / 2 - 60) : Math.max(ry1 + 50, H / 2 - 42);

    const g = root = el("g", { class: "world" }, svg);
    svg.classList.add("live");
    viewCtl.hidden = false;
    el("circle", { class: "center-ring", cx, cy, r: 78 }, g);
    // the centre's own label box is reserved so ring labels never cover it
    const taken = [{ x: cx - 110, y: cy - 60, w: 220, h: 120 }];

    const kin = [...d.components.map((n) => ({ ...n, grp: "components" })),
                 ...d.formations.map((n) => ({ ...n, grp: "formations" })),
                 ...d.doublets.map((n) => ({ ...n, grp: "doublets" }))];
    const groups = { ancestors: d.ancestors, descendants: d.descendants, cognates: d.cognates, kin };

    // --- ring 1: direct relations by sector (biggest sectors first so they get room)
    const placed = [];
    const order = [...SECTORS].sort((a, b) => (groups[b.key].length - groups[a.key].length));
    for (const sec of order) {
      const items = groups[sec.key];
      if (!items.length) continue;
      const la = (sec.mid * Math.PI) / 180;
      el("text", { class: "sector-label", x: cx + Math.cos(la) * (rx1 - 48), y: cy + Math.sin(la) * (ry1 - 40) + 4,
                   "text-anchor": "middle" }, g).textContent = sec.label;
      placed.push(...placeArc(items, sec, rx1, ry1, cx, cy, taken, compact));
    }

    // --- ring 2: cousins around the whole outer ellipse
    const cous = d.cousins || [];
    if (cous.length) {
      placed.push(...placeArc(cous, { key: "cousins", mid: -75, span: 360 }, rx2, ry2, cx, cy, taken, compact, { cousin: true, full: true, maxStep: 360 }));
    }

    // --- edges first (under nodes)
    for (const p of placed) {
      const rel = p.cousin ? "cousin" : p.node.rel;
      const col = REL_COLOR[rel] || "var(--rel-cousin)";
      if (p.cousin) {
        const mx = cx + (p.x - cx) * 0.55, my = cy + (p.y - cy) * 0.55;
        const q = el("path", { class: "edge cousin", d: `M${cx},${cy} Q${mx},${my} ${p.x},${p.y}`, stroke: col }, g);
        q.dataset.key = p.node.lang + "|" + p.node.word;
      } else {
        const line = el("line", { class: "edge", x1: cx, y1: cy, x2: p.x, y2: p.y, stroke: p.isMore ? "var(--line)" : col }, g);
        line.dataset.key = p.node.lang + "|" + p.node.word;
      }
    }

    // --- nodes
    nodes = placed;
    for (const p of placed) {
      const rel = p.rel = p.cousin ? "cousin" : p.node.rel;
      const col = REL_COLOR[rel] || "var(--rel-cousin)";
      const node = p.g = el("g", {
        class: "node" + (p.isMore ? " more" : ""),
        transform: `translate(${p.x},${p.y})`,
        tabindex: "-1", role: p.isMore ? "button" : "link", "aria-label": nodeLabel(p),
      }, g);
      // generous invisible hit areas: the dot alone is a 5px target, and the
      // label is what the eye actually aims at. placeArc guarantees the label
      // boxes don't overlap, so neither do these.
      const b = p.spec.box;
      el("rect", { class: "hit", x: b.x, y: b.y, width: b.w, height: b.h, rx: 4, fill: "none", "pointer-events": "all" }, node);
      el("circle", { class: "hit", r: 14, fill: "none", "pointer-events": "all" }, node);
      el("circle", { class: "dot", r: p.isMore ? 3 : p.cousin ? 3.5 : 5, fill: p.isMore ? "var(--line)" : col }, node);
      const { anchor, dx, dy, lines } = p.spec;
      lines.forEach(([text, cls], i) => {
        const t = el("text", { class: cls + (cls === "word" && p.node.known === false ? " unknown" : ""), x: dx, y: dy + 12 + i * 13, "text-anchor": anchor }, node);
        t.textContent = text;
      });
      // interaction
      node.addEventListener("click", (ev) => {
        if (justDragged) return;
        // on a touchscreen the first tap peeks at a word, the second opens it
        if (lastPointer === "touch" && sel !== p) { ev.stopPropagation(); select(p); return; }
        activate(p);
      });
      node.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); activate(p); }
      });
      node.addEventListener("focus", () => { setCursor(placed.indexOf(p), false); select(p); });
      node.addEventListener("blur", () => { if (sel === p) deselect(); });
      if (!p.isMore) {
        node.addEventListener("mouseenter", (ev) => { if (lastPointer !== "touch" && !pan) { deselect(); showTip(ev, p.node, rel); } });
        node.addEventListener("mousemove", (ev) => { if (lastPointer !== "touch" && !sel) moveTip(ev); });
        node.addEventListener("mouseleave", () => { if (!sel) hideTip(); });
      }
    }
    setCursor(nodes.length ? 0 : -1, false);
    applyView();

    // --- centre
    const c = d.center;
    const cg = el("g", { class: "node center", transform: `translate(${cx},${cy})` }, g);
    const cw = el("text", { class: "word", x: 0, y: -4, "text-anchor": "middle" }, cg);
    cw.textContent = trunc(c.word, 22);
    if (c.word.length > 22) cw.textContent = c.word;
    const cm = el("text", { class: "meta", x: 0, y: 16, "text-anchor": "middle" }, cg);
    cm.textContent = (c.lang_name || c.lang).toUpperCase() + (c.roman ? `  ·  ${c.roman}` : "");
    if (c.gloss) {
      const cgl = el("text", { class: "gloss", x: 0, y: 34, "text-anchor": "middle" }, cg);
      cgl.textContent = trunc(c.gloss.split(" · ")[0], 30);
    }
  }

  // ------------------------------------------------------------------ tooltip
  function fillTip(node, rel) {
    const via = node.via ? ` · also from ${esc(node.via.lang_name)} ${esc(node.via.word)}` : "";
    tip.innerHTML = `<div class="r">${esc(REL_NAME[rel] || rel)}${via}</div><b>${esc(node.word)}</b>${node.roman ? ` <i>${esc(node.roman)}</i>` : ""} <span style="opacity:.7">${esc(node.lang_name)}</span>${node.gloss ? `<div>${esc(node.gloss)}</div>` : ""}`;
    tip.hidden = false;
    svg.querySelectorAll(".edge").forEach((e) => { e.style.opacity = e.dataset.key === node.lang + "|" + node.word ? 1 : 0.15; });
  }
  function showTip(ev, node, rel) { fillTip(node, rel); moveTip(ev); }
  function moveTip(ev) {
    const r = $("#stage").getBoundingClientRect();
    let x = ev.clientX - r.left + 14, y = ev.clientY - r.top + 14;
    if (x + 330 > r.width) x = ev.clientX - r.left - 330;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  }
  function hideTip() {
    tip.hidden = true;
    svg.querySelectorAll(".edge").forEach((e) => { e.style.opacity = ""; });
  }
  /** Park the tip beside a node rather than under the cursor (keyboard, touch). */
  function tipAt(p) {
    const m = root && root.getScreenCTM();
    if (!m) return;
    const r = $("#stage").getBoundingClientRect();
    const sx = m.a * p.x + m.c * p.y + m.e - r.left, sy = m.b * p.x + m.d * p.y + m.f - r.top;
    const tw = tip.offsetWidth || 320, th = tip.offsetHeight || 80;
    let x = sx + 18, y = sy + 18;
    if (x + tw > r.width - 8) x = sx - tw - 18;
    if (y + th > r.height - 8) y = sy - th - 18;
    tip.style.left = clamp(x, 8, Math.max(8, r.width - tw - 8)) + "px";
    tip.style.top = clamp(y, 8, Math.max(8, r.height - th - 8)) + "px";
  }

  // ------------------------------------------------------------------ selection & keyboard
  // One node at a time is "selected": the keyboard cursor and the touch peek
  // are the same thing, so arrow keys and taps behave identically.
  let nodes = [], cursor = -1, sel = null;

  function nodeLabel(p) {
    if (p.isMore) return `${p.node.word}, jump to the full list`;
    return [p.node.word, p.node.lang_name, REL_NAME[p.cousin ? "cousin" : p.node.rel], p.node.gloss]
      .filter(Boolean).join(", ");
  }

  function select(p) {
    if (sel === p) return;
    deselect();
    sel = p;
    p.g.classList.add("sel");
    if (p.isMore) return;
    ensureVisible(p);
    fillTip(p.node, p.rel);
    tipAt(p);
  }
  function deselect() {
    if (!sel) return;
    sel.g.classList.remove("sel");
    sel = null;
    hideTip();
  }

  /** Pan just enough that a node sits inside the stage. */
  function ensureVisible(p) {
    const m = root && root.getScreenCTM();
    if (!m) return;
    const r = svg.getBoundingClientRect(), pad = 90, s = svgScale();
    const sx = m.a * p.x + m.c * p.y + m.e - r.left, sy = m.b * p.x + m.d * p.y + m.f - r.top;
    let moved = false;
    if (sx < pad) { view.tx += (pad - sx) * s; moved = true; }
    else if (sx > r.width - pad) { view.tx -= (sx - (r.width - pad)) * s; moved = true; }
    if (sy < pad) { view.ty += (pad - sy) * s; moved = true; }
    else if (sy > r.height - pad) { view.ty -= (sy - (r.height - pad)) * s; moved = true; }
    if (moved) applyView();
  }

  function setCursor(i, focus = true) {
    cursor = i;
    nodes.forEach((n, j) => n.g.setAttribute("tabindex", j === i ? "0" : "-1"));
    if (i < 0 || !focus) return;
    // select explicitly rather than leaning on the focus event: a browser whose
    // window isn't focused sets activeElement without firing one.
    nodes[i].g.focus({ preventScroll: true });
    select(nodes[i]);
  }

  function activate(p) {
    if (!p.isMore) return navigate(p.node.lang, p.node.word);
    const h = document.getElementById(`grp-${p.node.grp}`);
    if (!h) return;
    h.scrollIntoView({ behavior: "smooth", block: "start" });
    h.classList.remove("flash");
    void h.offsetWidth;          // restart the animation on a second visit
    h.classList.add("flash");
  }

  const DIRS = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };

  /** Nearest node within ~65° of `dir`, preferring on-axis and close. */
  function stepFrom(i, [dx, dy]) {
    const a = nodes[i];
    let best = -1, cost = Infinity;
    nodes.forEach((b, j) => {
      if (j === i) return;
      const vx = b.x - a.x, vy = b.y - a.y;
      const along = vx * dx + vy * dy;
      if (along <= 1) return;
      const across = Math.abs(vx * -dy + vy * dx);
      if (across > along * 2.2) return;
      const c = along + across * 1.6;
      if (c < cost) { cost = c; best = j; }
    });
    return best;
  }

  /** Fallback when a direction dead-ends: walk this node's ring by angle. */
  function ringStep(i, sign) {
    const a = nodes[i];
    const ring = nodes.map((n, j) => ({ j, n })).filter(({ n }) => !!n.cousin === !!a.cousin);
    if (ring.length < 2) return -1;
    ring.sort((p, q) => p.n.angle - q.n.angle);
    const at = ring.findIndex(({ j }) => j === i);
    return ring[(at + sign + ring.length) % ring.length].j;
  }

  svg.addEventListener("keydown", (ev) => {
    if (!nodes.length) return;
    if (ev.key === "Escape") { ev.preventDefault(); deselect(); qInput.focus(); return; }
    if (ev.key === "Home") { ev.preventDefault(); return setCursor(0); }
    if (ev.key === "End") { ev.preventDefault(); return setCursor(nodes.length - 1); }
    const dir = DIRS[ev.key];
    if (!dir) return;
    ev.preventDefault();
    if (cursor < 0) return setCursor(0);
    let n = stepFrom(cursor, dir);
    if (n < 0 && dir[1] === 0) n = ringStep(cursor, dir[0]);
    if (n >= 0) setCursor(n);
  });

  // clicking empty map dismisses the peek
  svg.addEventListener("click", (ev) => { if (!ev.target.closest(".node")) deselect(); });

  // ------------------------------------------------------------------ render: panel
  function renderPanel(d) {
    const c = d.center;
    $("#p-lang").textContent = c.lang_name || c.lang;
    $("#p-word").textContent = c.word;
    $("#p-roman").textContent = c.roman || "";
    $("#p-wikt").href = wiktUrl(c.lang, c.word, c.lang_name || c.lang);

    const ent = $("#p-entries");
    ent.innerHTML = (c.entries || []).map((e) => `
      <div class="entry">
        <div class="pos">${esc(e.pos || "")}${e.etym_no ? ` · etymology ${e.etym_no}` : ""}</div>
        <div class="g">${esc(e.gloss || "—")}</div>
        ${e.etymology ? `<details class="e"><summary>etymology</summary><div>${esc(e.etymology)}</div></details>` : ""}
      </div>`).join("") || `<div class="entry"><div class="g" style="color:var(--muted)">No entry of its own in Wiktionary — only mentioned in other words' etymologies.</div></div>`;

    const groups = [
      ["ancestors", "came from", d.ancestors, "inh"],
      ["descendants", "went on to", d.descendants, "inh"],
      ["cognates", "cognates", d.cognates, "cog"],
      ["components", "formed from", d.components, "affix"],
      ["formations", "forms part of", d.formations, "affix"],
      ["doublets", "doublets", d.doublets, "doublet"],
      ["cousins", "shares an ancestor with", d.cousins, "cousin"],
    ];
    const gp = $("#p-groups");
    gp.innerHTML = groups.filter(([, , items]) => items.length).map(([key, label, items, defRel]) => {
      const total = d.totals[key] ?? items.length;
      const li = (n, i) => `<li ${i >= 12 ? 'class="x" hidden' : ""}>
          <a href="${wordUrl(n.lang, n.word)}" data-lang="${esc(n.lang)}" data-word="${esc(n.word)}">${esc(n.word)}</a>
          <span class="l" style="color:${REL_COLOR[n.rel] || "inherit"}">${esc(n.lang_name)}${n.rel && n.rel !== defRel && n.rel !== "cousin" ? ` · ${esc(REL_NAME[n.rel] || n.rel)}` : ""}${n.via ? ` · via ${esc(n.via.word)}` : ""}</span>
          ${n.gloss ? `<span class="g">${esc(trunc(n.gloss, 110))}</span>` : ""}
        </li>`;
      return `<h3 id="grp-${key}" style="--c:${REL_COLOR[defRel]}">${label} <span style="opacity:.6">${total}</span></h3>
        <ul>${items.map(li).join("")}</ul>
        ${items.length > 12 ? `<button data-more>show all ${items.length}</button>` : ""}`;
    }).join("");
    gp.querySelectorAll("a[data-lang]").forEach((a) => a.addEventListener("click", (ev) => { ev.preventDefault(); navigate(a.dataset.lang, a.dataset.word); }));
    gp.querySelectorAll("button[data-more]").forEach((b) => b.addEventListener("click", () => {
      b.previousElementSibling.querySelectorAll(".x").forEach((li) => (li.hidden = false));
      b.remove();
    }));
  }

  // ------------------------------------------------------------------ search
  let sugItems = [], sugIdx = -1;
  const doSearch = debounce(async () => {
    const q = qInput.value.trim();
    if (q.length < 1) return hideSuggest();
    let res;
    try { res = await api(`/api/search?q=${encodeURIComponent(q)}&limit=30`); } catch { return; }
    if (qInput.value.trim() !== q) return;
    sugItems = res.results;
    sugIdx = -1;
    if (!sugItems.length) { suggest.innerHTML = `<div class="suggest-item"><span class="g">nothing found for “${esc(q)}”</span></div>`; suggest.hidden = false; return; }
    suggest.innerHTML = sugItems.map((r, i) => `
      <div class="suggest-item" data-i="${i}">
        <span class="w">${esc(r.word)}${r.roman ? ` <i style="color:var(--muted);font-size:14px">${esc(r.roman)}</i>` : ""}</span>
        <span class="l">${esc(r.lang_name)}</span>
        ${r.gloss ? `<span class="g">${esc(r.gloss)}</span>` : ""}
      </div>`).join("");
    suggest.hidden = false;
    suggest.querySelectorAll(".suggest-item[data-i]").forEach((n) => n.addEventListener("mousedown", (ev) => { ev.preventDefault(); pick(+n.dataset.i); }));
  }, 140);

  function pick(i) {
    const r = sugItems[i];
    if (!r) return;
    hideSuggest();
    navigate(r.lang, r.word);
  }
  function hideSuggest() { suggest.hidden = true; suggest.innerHTML = ""; sugItems = []; sugIdx = -1; }
  function highlight() {
    suggest.querySelectorAll(".suggest-item").forEach((n, i) => n.classList.toggle("active", i === sugIdx));
    const a = suggest.querySelector(".active"); if (a) a.scrollIntoView({ block: "nearest" });
  }

  qInput.addEventListener("input", doSearch);
  qInput.addEventListener("focus", () => { if (qInput.value.trim() && !current) doSearch(); });
  qInput.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") { ev.preventDefault(); if (sugItems.length) { sugIdx = (sugIdx + 1) % sugItems.length; highlight(); } }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); if (sugItems.length) { sugIdx = (sugIdx - 1 + sugItems.length) % sugItems.length; highlight(); } }
    else if (ev.key === "Escape") hideSuggest();
  });
  $("#search-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (sugItems.length) return pick(sugIdx >= 0 ? sugIdx : 0);
    const q = qInput.value.trim();
    if (!q) return;
    try {
      const res = await api(`/api/search?q=${encodeURIComponent(q)}&limit=1`);
      if (res.results.length) navigate(res.results[0].lang, res.results[0].word);
      else showEmpty(`Nothing found for “${q}”.`);
    } catch { /* ignore */ }
  });
  document.addEventListener("click", (ev) => { if (!ev.target.closest(".search")) hideSuggest(); });

  $("#random").addEventListener("click", async () => {
    try { const r = await api("/api/random"); navigate(r.lang, r.word); } catch { /* ignore */ }
  });
  $("#brand").addEventListener("click", (ev) => { ev.preventDefault(); history.pushState({}, "", "/"); current = null; graphData = null; qInput.value = ""; document.title = "gloss"; trailClear(); showEmpty(); });

  // ------------------------------------------------------------------ ask Claude about the page
  // The server renders the current page (centre word + every relative shown)
  // into Claude's context, so questions can just say "that Latin one".
  // The transcript lives here in the browser and is sent back each turn.
  const ask = $("#ask"), askFab = $("#ask-fab"), askLog = $("#ask-log"), askForm = $("#ask-form"), askQ = $("#ask-q");
  const askGate = $("#ask-gate"), askTokenInput = $("#ask-token"), askSend = $("#ask-send");
  let askCfg = null;            // {enabled, token_required, model}
  let askHistory = [];          // [{role, content, page}]
  let askBusy = false;
  const askToken = {
    get: () => { try { return localStorage.getItem("gloss.askToken") || ""; } catch { return ""; } },
    set: (v) => { try { v ? localStorage.setItem("gloss.askToken", v) : localStorage.removeItem("gloss.askToken"); } catch { /* private mode */ } },
  };

  // tiny markdown: paragraphs, hyphen lists, **bold**, `code`, and `word (lang)`
  // becomes a link when that word is on the page. No *italics*: asterisks mean
  // reconstruction in this domain.
  function askMd(s) {
    const inline = (t) => {
      let h = esc(t);
      h = h.replace(/`([^`\n]+)`/g, "<code>$1</code>");
      h = h.replace(/\*\*([^*\n]+?)\*\*/g, "<b>$1</b>");
      return h;
    };
    const blocks = s.replace(/\r/g, "").split(/\n{2,}/);
    return blocks.map((b) => {
      const lines = b.split("\n");
      if (lines.length && lines.every((l) => /^\s*-\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*-\s+/, ""))}</li>`).join("")}</ul>`;
      }
      return `<p>${lines.map(inline).join("<br>")}</p>`;
    }).join("");
  }

  function askAdd(cls, html) {
    const d = document.createElement("div");
    d.className = cls;
    d.innerHTML = html;
    askLog.appendChild(d);
    askLog.scrollTop = askLog.scrollHeight;
    return d;
  }

  function askPageChanged() {
    const on = !!(askCfg && askCfg.enabled && current);
    askFab.hidden = !on || !ask.hidden;
    if (!on) { ask.hidden = true; return; }
    $("#ask-word").textContent = current.word;
  }

  function askOpen(open) {
    ask.hidden = !open;
    askFab.hidden = open || !current;
    if (open) {
      const needsToken = askCfg.token_required && !askToken.get();
      askGate.hidden = !needsToken;
      askForm.hidden = needsToken;
      (needsToken ? askTokenInput : askQ).focus();
    }
  }

  async function askSubmit() {
    const q = askQ.value.trim();
    if (!q || askBusy || !current) return;
    askQ.value = "";
    askBusy = true; askSend.disabled = true;
    const page = { lang: current.lang, word: current.word };
    askHistory.push({ role: "user", content: q, page });
    askAdd("ask-msg user", esc(q));
    const out = askAdd("ask-msg claude streaming", "");
    let text = "";
    const headers = { "content-type": "application/json" };
    if (askToken.get()) headers.authorization = `Bearer ${askToken.get()}`;
    try {
      const r = await fetch("/api/ask", { method: "POST", headers, body: JSON.stringify({ ...page, messages: askHistory }) });
      if (!r.ok) {
        let msg = `${r.status}`;
        try { msg = (await r.json()).detail || msg; } catch { /* not json */ }
        if (r.status === 401) { askToken.set(""); askGate.hidden = false; askForm.hidden = true; msg = "That passphrase was not accepted."; }
        throw new Error(msg);
      }
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === "text") {
            text += ev.text;
            out.innerHTML = askMd(text);
            askLog.scrollTop = askLog.scrollHeight;
          } else if (ev.type === "tool") {
            const i = ev.input || {};
            const label = ev.name === "lookup_word"
              ? `looking up <a href="${wordUrl(i.lang, i.word)}" data-lang="${esc(i.lang)}" data-word="${esc(i.word)}">${esc(i.word)}</a> (${esc(i.lang)})…`
              : `searching for “${esc(i.q)}”${i.lang ? ` in ${esc(i.lang)}` : ""}…`;
            const t = askAdd("ask-tool", label);
            askLog.insertBefore(t, out);
            t.querySelectorAll("a[data-lang]").forEach((a) => a.addEventListener("click", (ev2) => { ev2.preventDefault(); navigate(a.dataset.lang, a.dataset.word); }));
          } else if (ev.type === "error") {
            askAdd("ask-err", esc(ev.message));
          } else if (ev.type === "done" && ev.usage) {
            console.debug("ask usage", ev.usage);
          }
        }
      }
    } catch (e) {
      askAdd("ask-err", esc(e.message || "Something went wrong."));
    }
    out.classList.remove("streaming");
    if (text) askHistory.push({ role: "assistant", content: text });
    else { askHistory.pop(); if (!out.innerHTML) out.remove(); }
    askBusy = false; askSend.disabled = false;
    askQ.focus();
  }

  askFab.addEventListener("click", () => askOpen(true));
  $("#ask-close").addEventListener("click", () => askOpen(false));
  $("#ask-clear").addEventListener("click", () => { askHistory = []; askLog.querySelectorAll(".ask-msg, .ask-tool, .ask-err").forEach((n) => n.remove()); askQ.focus(); });
  askForm.addEventListener("submit", (ev) => { ev.preventDefault(); askSubmit(); });
  askQ.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); askSubmit(); } });
  askGate.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const t = askTokenInput.value.trim();
    if (!t) return;
    askToken.set(t); askTokenInput.value = "";
    askGate.hidden = true; askForm.hidden = false; askQ.focus();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !ask.hidden && document.activeElement !== qInput) askOpen(false);
  });
  api("/api/ask").then((c) => { askCfg = c; askPageChanged(); }).catch(() => {});

  // ------------------------------------------------------------------ legend, examples, routing
  $("#legend").innerHTML = ["inh", "bor", "der", "calque", "root", "cog", "affix", "doublet", "cousin"]
    .map((r) => `<span style="--c:${REL_COLOR[r]}">${REL_NAME[r]}</span>`).join("") +
    `<span class="meta" id="legend-meta"></span>`;
  $("#examples").innerHTML = "try " + EXAMPLES.map(([l, w]) => `<a href="${wordUrl(l, w)}" data-lang="${esc(l)}" data-word="${esc(w)}">${esc(w)}</a>`).join("");
  $("#examples").querySelectorAll("a").forEach((a) => a.addEventListener("click", (ev) => { ev.preventDefault(); navigate(a.dataset.lang, a.dataset.word); }));

  api("/api/meta").then((m) => {
    const n = (k) => Number(m[k] || 0).toLocaleString();
    $("#credit").innerHTML = `Built from <a href="https://en.wiktionary.org" target="_blank" rel="noopener">Wiktionary</a> via <a href="https://kaikki.org" target="_blank" rel="noopener">kaikki.org</a> · ${n("n_words")} words · ${n("n_edges")} connections · ${n("n_langs")} languages · data ${esc((m.built_at || "").slice(0, 10))}`;
    $("#legend-meta").textContent = `CC BY-SA 4.0 · data ${(m.built_at || "").slice(0, 10)}`;
  }).catch(() => {});

  function route() {
    const m = location.pathname.match(/^\/w\/([^/]+)\/(.+)$/);
    if (!m) { trailClear(); return showEmpty(); }
    const lang = decodeURIComponent(m[1]), word = decodeURIComponent(m[2]);
    // a cold load (or a trail restored from sessionStorage) may not end here yet
    const last = trail[trail.length - 1];
    if (!last || last.lang !== lang || last.word !== word) trailPush(lang, word);
    else renderTrail();
    load(lang, word);
  }
  window.addEventListener("popstate", (ev) => {
    const ti = ev.state && ev.state.ti;
    if (typeof ti === "number") trailTrim(ti);
    route();
  });
  window.addEventListener("resize", debounce(() => { if (graphData) render(graphData); }, 120));

  // zoom from anywhere that isn't a text field
  document.addEventListener("keydown", (ev) => {
    if (!graphData || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    if (ev.key === "+" || ev.key === "=") { ev.preventDefault(); zoomStep(1.3); }
    else if (ev.key === "-" || ev.key === "_") { ev.preventDefault(); zoomStep(1 / 1.3); }
    else if (ev.key === "0") { ev.preventDefault(); resetView(); }
  });

  route();
})();
