/**
 * show_diagram: flowcharts and mind maps drawn on the screen overlay.
 *
 * The model only describes boxes and links. Layout happens here (layered flow
 * layout / two-sided mind map), then the overlay draws plain primitives
 * (panel, text, node, edge) at physical screen pixels on the chosen monitor.
 */
import { monitorRect, postOverlay } from "./live/overlay.mjs";

const LIMITS = { nodes: 16, links: 24, branches: 8, items: 6 };
const TONES = {
  accent: "#3dd6c6",
  teal: "#2bb3a3",
  amber: "#f5b642",
  coral: "#ff7a6b",
  lilac: "#b48cff",
  sky: "#5aa9ff",
  lime: "#9be15d",
  red: "#ff5c5c",
  white: "#e6edf3",
};
const SHAPE_TONE = { box: "sky", round: "lime", diamond: "amber" };
const BRANCH_TONES = ["sky", "amber", "lime", "lilac", "coral", "teal", "accent", "red"];
const SHAPES = ["box", "round", "diamond"];
const EDGE_COLOR = "#8fa3bf";
const TEXT_COLOR = "#e6edf3";
const MUTED = "#7d8ea3";
const DEFAULT_MINUTES = 10;

// Layout units: a node label is F units tall; everything is scaled to the monitor at the end.
const F = 18;
const LINE = F * 1.28;
const PAD = 14;
const STEP_MS = 650;

export const DIAGRAM_TOOL_DEF = {
  type: "function",
  function: {
    name: "show_diagram",
    description:
      "Draw a diagram on the user's screen to explain something visually: how code works, a process, steps, a decision or an architecture (type flow: boxes and arrows), or ideas grouped around one topic (type mindmap). You only give the boxes and links; layout is automatic, never coordinates. It stays up until a new diagram replaces it or close is true. After drawing, walk the user through it in order.",
    parameters: {
      type: "object",
      properties: {
        type: {
          type: "string",
          enum: ["flow", "mindmap"],
          description: "flow = boxes and arrows (default); mindmap = a topic in the middle with branches",
        },
        title: { type: "string", description: "short heading" },
        nodes: {
          type: "array",
          description: `flow: 2 to ${LIMITS.nodes} boxes`,
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "short unique id, e.g. a, b, check" },
              text: { type: "string", description: "box label, under 60 characters" },
              shape: {
                type: "string",
                enum: SHAPES,
                description: "box = a step (default), round = start or end, diamond = a decision",
              },
              tone: { type: "string", enum: Object.keys(TONES) },
            },
            required: ["id", "text"],
          },
        },
        links: {
          type: "array",
          description: `flow: up to ${LIMITS.links} arrows between node ids`,
          items: {
            type: "object",
            properties: {
              from: { type: "string" },
              to: { type: "string" },
              label: { type: "string", description: "optional, e.g. yes / no" },
            },
            required: ["from", "to"],
          },
        },
        center: { type: "string", description: "mindmap: the topic in the middle" },
        branches: {
          type: "array",
          description: `mindmap: 2 to ${LIMITS.branches} branches, each with up to ${LIMITS.items} short items`,
          items: {
            type: "object",
            properties: {
              text: { type: "string" },
              items: { type: "array", items: { type: "string" } },
              tone: { type: "string", enum: Object.keys(TONES) },
            },
            required: ["text"],
          },
        },
        direction: {
          type: "string",
          enum: ["auto", "down", "right"],
          description: "flow direction, default auto (whichever fits the monitor best)",
        },
        monitor: { type: "string", description: "which monitor; empty = the main ultrawide (default), 'mouse' = the one under the mouse" },
        reveal: { type: "boolean", description: "build it up step by step (default true)" },
        minutes: { type: "number", description: `how long to keep it up, default ${DEFAULT_MINUTES}` },
        close: { type: "boolean", description: "true = remove the diagram (and anything else drawn)" },
      },
      additionalProperties: false,
    },
  },
};

const clean = (s, n = 60) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);

/** Normalised spec plus every problem, worded so the model can fix its call. */
export function checkDiagram(args = {}) {
  const problems = [];
  const type = args.type === "mindmap" || (!args.type && args.center && !args.nodes) ? "mindmap" : "flow";
  const title = clean(args.title, 70);
  if (type === "mindmap") {
    const center = clean(args.center);
    if (!center) problems.push("mindmap needs center (the topic in the middle).");
    const branches = (Array.isArray(args.branches) ? args.branches : [])
      .map((b, i) => ({
        text: clean(b?.text),
        items: (Array.isArray(b?.items) ? b.items : []).map((x) => clean(x)).filter(Boolean).slice(0, LIMITS.items),
        tone: TONES[b?.tone] ? b.tone : BRANCH_TONES[i % BRANCH_TONES.length],
      }))
      .filter((b) => b.text);
    if (branches.length < 2) problems.push("mindmap needs branches: at least 2, each {text, items}.");
    if (branches.length > LIMITS.branches) problems.push(`at most ${LIMITS.branches} branches.`);
    return { problems, spec: { type, title, center, branches } };
  }

  const rawNodes = Array.isArray(args.nodes) ? args.nodes : [];
  if (rawNodes.length < 2) problems.push("flow needs nodes: at least 2, each {id, text}.");
  if (rawNodes.length > LIMITS.nodes) problems.push(`at most ${LIMITS.nodes} nodes; merge some steps.`);
  const seen = new Set();
  const nodes = [];
  rawNodes.slice(0, LIMITS.nodes).forEach((n, i) => {
    const id = clean(n?.id, 24);
    const text = clean(n?.text);
    if (!id) return problems.push(`node ${i + 1} needs an id.`);
    if (!text) return problems.push(`node "${id}" needs text.`);
    if (seen.has(id)) return problems.push(`two nodes share the id "${id}"; give each its own.`);
    seen.add(id);
    const shape = SHAPES.includes(n?.shape) ? n.shape : "box";
    nodes.push({ id, text, shape, tone: TONES[n?.tone] ? n.tone : SHAPE_TONE[shape] });
  });
  const rawLinks = Array.isArray(args.links) ? args.links : [];
  if (rawLinks.length > LIMITS.links) problems.push(`at most ${LIMITS.links} links.`);
  const links = [];
  rawLinks.slice(0, LIMITS.links).forEach((l, i) => {
    const from = clean(l?.from, 24);
    const to = clean(l?.to, 24);
    const known = [...seen].map((x) => `"${x}"`).join(", ");
    if (!seen.has(from)) return problems.push(`link ${i + 1}: no node has the id "${from}" (ids: ${known}).`);
    if (!seen.has(to)) return problems.push(`link ${i + 1}: no node has the id "${to}" (ids: ${known}).`);
    if (from === to) return problems.push(`link ${i + 1} goes from "${from}" to itself.`);
    links.push({ from, to, label: clean(l?.label, 24) });
  });
  const direction = ["down", "right"].includes(args.direction) ? args.direction : "auto";
  return { problems, spec: { type, title, nodes, links, direction } };
}

function wrap(text, maxChars) {
  const lines = [];
  let line = "";
  for (let word of String(text).split(" ")) {
    while (word.length > maxChars) {
      if (line) lines.push(line);
      lines.push(word.slice(0, maxChars - 1) + "-");
      word = word.slice(maxChars - 1);
      line = "";
    }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= maxChars) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

/** Text size in layout units (Segoe UI Semibold averages ~0.56 em per character). */
function boxFor(text, shape, font = F) {
  const lines = wrap(text, shape === "diamond" ? 16 : 22);
  const longest = Math.max(...lines.map((l) => l.length));
  const line = font * 1.28;
  let w = Math.max(font * 6.5, longest * font * 0.56 + PAD * 2);
  let h = lines.length * line + PAD * 2;
  if (shape === "diamond") {
    w *= 1.7;
    h *= 1.8;
  } else if (shape === "round") w += h * 0.5;
  return { w, h, label: lines.join("\n") };
}

// ---------------------------------------------------------------- flow layout

/** Layers by longest path (back edges found by DFS are left out), plus dummy nodes for long edges. */
function flowGraph(nodes, links) {
  const idx = new Map(nodes.map((n, i) => [n.id, i]));
  const out = nodes.map(() => []);
  const indeg = nodes.map(() => 0);
  links.forEach((l, k) => {
    out[idx.get(l.from)].push({ v: idx.get(l.to), k });
    indeg[idx.get(l.to)] += 1;
  });
  const state = nodes.map(() => 0);
  const back = new Set();
  const visit = (u) => {
    state[u] = 1;
    for (const { v, k } of out[u]) {
      if (state[v] === 1) back.add(k);
      else if (state[v] === 0) visit(v);
    }
    state[u] = 2;
  };
  nodes.forEach((_, i) => indeg[i] === 0 && state[i] === 0 && visit(i));
  nodes.forEach((_, i) => state[i] === 0 && visit(i));

  const layer = nodes.map(() => 0);
  const fwd = links.map((l, k) => ({ u: idx.get(l.from), v: idx.get(l.to), k })).filter((e) => !back.has(e.k));
  for (let pass = 0; pass < nodes.length; pass++) {
    let moved = false;
    for (const e of fwd) {
      if (layer[e.v] < layer[e.u] + 1) {
        layer[e.v] = layer[e.u] + 1;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return { idx, back, layer, fwd };
}

function layoutFlow(spec, dir) {
  const { nodes, links } = spec;
  const { idx, back, layer } = flowGraph(nodes, links);
  const down = dir === "down";
  // Vertices: real nodes then dummies (one per intermediate layer of a long forward edge).
  const verts = nodes.map((n, i) => {
    const b = boxFor(n.text, n.shape);
    return { i, layer: layer[i], dummy: false, a: 0, aSize: down ? b.w : b.h, bSize: down ? b.h : b.w, ...b, node: n };
  });
  const chains = links.map((l, k) => {
    if (back.has(k)) return null;
    const u = idx.get(l.from);
    const v = idx.get(l.to);
    const chain = [u];
    for (let L = layer[u] + 1; L < layer[v]; L++) {
      verts.push({ i: verts.length, layer: L, dummy: true, a: 0, aSize: 8, bSize: 0 });
      chain.push(verts.length - 1);
    }
    chain.push(v);
    return chain;
  });
  const nLayers = Math.max(...verts.map((x) => x.layer)) + 1;
  const rows = Array.from({ length: nLayers }, () => []);
  verts.forEach((x) => rows[x.layer].push(x));
  const preds = verts.map(() => []);
  const succs = verts.map(() => []);
  for (const c of chains) {
    if (!c) continue;
    for (let j = 0; j + 1 < c.length; j++) {
      succs[c[j]].push(c[j + 1]);
      preds[c[j + 1]].push(c[j]);
    }
  }
  // Crossing reduction: barycenter sweeps down and up.
  const pos = new Array(verts.length).fill(0);
  const setPos = () => rows.forEach((r) => r.forEach((x, k) => (pos[x.i] = k)));
  setPos();
  const bary = (list, fallback) => (list.length ? list.reduce((s, j) => s + pos[j], 0) / list.length : fallback);
  for (let it = 0; it < 4; it++) {
    for (let L = 1; L < nLayers; L++) rows[L].sort((p, q) => bary(preds[p.i], pos[p.i]) - bary(preds[q.i], pos[q.i]));
    setPos();
    for (let L = nLayers - 2; L >= 0; L--) rows[L].sort((p, q) => bary(succs[p.i], pos[p.i]) - bary(succs[q.i], pos[q.i]));
    setPos();
  }

  const hasLabels = links.some((l) => l.label);
  const aGap = down ? 40 : 30;
  const bGap = (down ? 64 : 84) + (hasLabels ? 18 : 0);
  // Across-layer coordinate: pack each row, then pull nodes toward their neighbours.
  const pack = (r, want) => {
    let x = -Infinity;
    for (const v of r) {
      const lo = x === -Infinity ? want(v) : Math.max(want(v), x + aGap + v.aSize / 2);
      v.a = lo;
      x = v.a + v.aSize / 2;
    }
    let right = Infinity;
    for (let k = r.length - 1; k >= 0; k--) {
      const v = r[k];
      if (right !== Infinity && v.a + v.aSize / 2 > right - aGap) v.a = right - aGap - v.aSize / 2;
      right = v.a - v.aSize / 2;
    }
  };
  for (const r of rows) {
    const total = r.reduce((s, v) => s + v.aSize, 0) + aGap * (r.length - 1);
    let x = -total / 2;
    for (const v of r) {
      v.a = x + v.aSize / 2;
      x += v.aSize + aGap;
    }
  }
  const avg = (list) => list.reduce((s, j) => s + verts[j].a, 0) / list.length;
  for (let it = 0; it < 3; it++) {
    for (let L = 1; L < nLayers; L++) pack(rows[L], (v) => (preds[v.i].length ? avg(preds[v.i]) : v.a));
    for (let L = nLayers - 2; L >= 0; L--) pack(rows[L], (v) => (succs[v.i].length ? avg(succs[v.i]) : v.a));
  }
  // Layer bands.
  const bandTop = [];
  const bandSize = rows.map((r) => Math.max(0, ...r.map((v) => v.bSize)));
  let b = 0;
  for (let L = 0; L < nLayers; L++) {
    bandTop[L] = b;
    b += bandSize[L] + bGap;
  }
  const bMid = (L) => bandTop[L] + bandSize[L] / 2;
  const gapMid = (L) => bandTop[L] + bandSize[L] + bGap / 2;

  const items = [];
  for (const v of verts) {
    if (v.dummy) continue;
    items.push({
      kind: "node",
      a: v.a,
      b: bMid(v.layer),
      aSize: v.aSize,
      bSize: v.bSize,
      label: v.label,
      shape: v.node.shape,
      color: TONES[v.node.tone],
      step: v.layer,
    });
  }
  // Ports: spread a node's edges across its side (diamonds use their tip).
  const spread = (vi, list) => {
    const v = verts[vi];
    if (v.dummy || v.node.shape === "diamond" || list.length < 2) return list.map(() => v.a);
    const w = v.aSize * 0.6;
    return list.map((_, k) => v.a - w / 2 + (w * k) / (list.length - 1));
  };
  const outs = verts.map(() => []);
  const ins = verts.map(() => []);
  chains.forEach((c, k) => {
    if (!c) return;
    outs[c[0]].push(k);
    ins[c[c.length - 1]].push(k);
  });
  const portOut = new Map();
  const portIn = new Map();
  outs.forEach((ks, vi) => {
    const sorted = [...ks].sort((p, q) => verts[chains[p][1]].a - verts[chains[q][1]].a);
    spread(vi, sorted).forEach((a, j) => portOut.set(sorted[j], a));
  });
  ins.forEach((ks, vi) => {
    const sorted = [...ks].sort((p, q) => verts[chains[p][chains[p].length - 2]].a - verts[chains[q][chains[q].length - 2]].a);
    spread(vi, sorted).forEach((a, j) => portIn.set(sorted[j], a));
  });

  let maxA = Math.max(...verts.map((v) => v.a + v.aSize / 2));
  let backN = 0;
  links.forEach((l, k) => {
    const c = chains[k];
    if (!c) {
      // Back edge: out of the source's far side, around the right of the diagram, into the target's side.
      const u = verts[idx.get(l.from)];
      const v = verts[idx.get(l.to)];
      const lane = maxA + 30 + backN * 22;
      backN += 1;
      const pts = [
        [u.a + u.aSize / 2, bMid(u.layer)],
        [lane, bMid(u.layer)],
        [lane, bMid(v.layer)],
        [v.a + v.aSize / 2, bMid(v.layer)],
      ];
      items.push({ kind: "edge", pts, label: l.label, la: lane, lb: (bMid(u.layer) + bMid(v.layer)) / 2, step: u.layer + 1 });
      return;
    }
    const as = c.map((vi, j) => (j === 0 ? portOut.get(k) : j === c.length - 1 ? portIn.get(k) : verts[vi].a));
    const src = verts[c[0]];
    const dst = verts[c[c.length - 1]];
    const jitter = ((k % 3) - 1) * 5;
    const pts = [[as[0], bMid(src.layer) + src.bSize / 2]];
    for (let j = 0; j + 1 < c.length; j++) {
      const g = gapMid(verts[c[j]].layer) + jitter;
      pts.push([as[j], g], [as[j + 1], g]);
    }
    pts.push([as[as.length - 1], bMid(dst.layer) - dst.bSize / 2]);
    const g0 = gapMid(src.layer) + jitter;
    items.push({
      kind: "edge",
      pts: dedupe(pts),
      label: l.label,
      la: as[1],
      lb: (g0 + (c.length > 2 ? gapMid(verts[c[1]].layer) : bMid(dst.layer) - dst.bSize / 2)) / 2,
      step: dst.layer,
      arrow: true,
    });
  });
  for (const it of items) if (it.kind === "edge") it.arrow = true;

  // (a, b) -> (x, y).
  return items.map((it) => toXY(it, down));
}

function dedupe(pts) {
  return pts.filter((p, k) => k === 0 || Math.abs(p[0] - pts[k - 1][0]) > 0.5 || Math.abs(p[1] - pts[k - 1][1]) > 0.5);
}

function toXY(it, down) {
  const m = (a, b) => (down ? [a, b] : [b, a]);
  if (it.kind === "node") {
    const [x, y] = m(it.a, it.b);
    const [w, h] = down ? [it.aSize, it.bSize] : [it.bSize, it.aSize];
    return { ...it, x, y, w, h };
  }
  const [lx, ly] = m(it.la, it.lb);
  return { ...it, pts: it.pts.map(([a, b]) => m(a, b)), lx, ly };
}

// ---------------------------------------------------------------- mind map layout

function layoutMindmap(spec) {
  const items = [];
  const c = boxFor(spec.center, "round", F * 1.15);
  items.push({ kind: "node", x: 0, y: 0, w: c.w, h: c.h, label: c.label, shape: "round", color: TONES.accent, font: F * 1.15, step: 0 });
  const sides = [[], []];
  spec.branches.forEach((br, i) => sides[i % 2].push({ br, i }));
  const itemFont = F * 0.88;
  sides.forEach((list, s) => {
    if (!list.length) return;
    const sign = s === 0 ? 1 : -1;
    const blocks = list.map(({ br, i }) => {
      const bb = boxFor(br.text, "box");
      const its = br.items.map((t) => boxFor(t, "box", itemFont));
      const itemsH = its.reduce((sum, x) => sum + x.h, 0) + Math.max(0, its.length - 1) * 10;
      return { br, i, bb, its, h: Math.max(bb.h, itemsH) };
    });
    const bW = Math.max(...blocks.map((x) => x.bb.w));
    const iW = Math.max(0, ...blocks.flatMap((x) => x.its.map((y) => y.w)));
    const bx = sign * (c.w / 2 + 90 + bW / 2);
    const ix = sign * (c.w / 2 + 90 + bW + 70 + iW / 2);
    const total = blocks.reduce((sum, x) => sum + x.h, 0) + (blocks.length - 1) * 28;
    let y = -total / 2;
    for (const blk of blocks) {
      const by = y + blk.h / 2;
      const tone = TONES[blk.br.tone];
      const step = 1 + blk.i;
      items.push({ kind: "node", x: bx, y: by, w: blk.bb.w, h: blk.bb.h, label: blk.bb.label, shape: "box", color: tone, step });
      const cEdge = sign * (c.w / 2);
      const bEdge = bx - sign * (blk.bb.w / 2);
      const midX = (cEdge + bEdge) / 2;
      items.push({ kind: "edge", pts: dedupe([[cEdge, 0], [midX, 0], [midX, by], [bEdge, by]]), color: tone, step: step - 0.5 });
      let iy = by - (blk.its.reduce((sum, x) => sum + x.h, 0) + Math.max(0, blk.its.length - 1) * 10) / 2;
      blk.its.forEach((ib, j) => {
        const cy = iy + ib.h / 2;
        const ixLeft = ix - sign * (iW / 2) + sign * (ib.w / 2);
        items.push({ kind: "node", x: ixLeft, y: cy, w: ib.w, h: ib.h, label: ib.label, shape: "box", color: tone, font: itemFont, step: step + 0.25 + j * 0.2, dim: true });
        const from = bx + sign * (blk.bb.w / 2);
        const to = ixLeft - sign * (ib.w / 2);
        const mx = (from + to) / 2;
        items.push({ kind: "edge", pts: dedupe([[from, by], [mx, by], [mx, cy], [to, cy]]), color: tone, step: step + 0.2 + j * 0.2 });
        iy += ib.h + 10;
      });
      y += blk.h + 28;
    }
  });
  return items;
}

// ---------------------------------------------------------------- fit to the monitor

function bounds(items) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (x, y) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const it of items) {
    if (it.kind === "node") {
      add(it.x - it.w / 2, it.y - it.h / 2);
      add(it.x + it.w / 2, it.y + it.h / 2);
    } else {
      it.pts.forEach(([x, y]) => add(x, y));
      if (it.label) {
        add(it.lx - it.label.length * 6 - 10, it.ly - 14);
        add(it.lx + it.label.length * 6 + 10, it.ly + 14);
      }
    }
  }
  return { x0, y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

function fitScale(box, mon, hasTitle) {
  const pad = Math.round(mon.height / 36);
  const titleBand = hasTitle ? Math.round(mon.height / 16) : 0;
  const hintBand = Math.round(mon.height / 40);
  const availW = mon.width * 0.92 - pad * 2;
  const availH = mon.height * 0.88 - pad * 2 - titleBand - hintBand;
  const maxFont = Math.max(16, Math.min(40, mon.height / 30));
  const s = Math.min(availW / box.w, availH / box.h, maxFont / F);
  return { s, pad, titleBand, hintBand };
}

function render(items, spec, mon, reveal) {
  const box = bounds(items);
  const { s, pad, titleBand, hintBand } = fitScale(box, mon, !!spec.title);
  const cw = box.w * s;
  const ch = box.h * s;
  const pw = Math.max(cw + pad * 2, Math.min(mon.width * 0.5, 520));
  const ph = ch + pad * 2 + titleBand + hintBand;
  const px = Math.round(mon.x + (mon.width - pw) / 2);
  const py = Math.round(mon.y + (mon.height - ph) / 2);
  const ox = px + (pw - cw) / 2 - box.x0 * s;
  const oy = py + pad + titleBand - box.y0 * s;
  const X = (x) => Math.round(ox + x * s);
  const Y = (y) => Math.round(oy + y * s);
  const delay = (step) => (reveal ? Math.max(0, Math.round(step * STEP_MS)) : 0);
  const accent = TONES.accent;

  const shapes = [{ kind: "panel", x: px, y: py, x2: Math.round(px + pw), y2: Math.round(py + ph), color: accent }];
  if (spec.title) {
    shapes.push({
      kind: "text",
      x: px + pad,
      y: py + Math.round(pad * 0.6),
      x2: Math.round(px + pw - pad),
      y2: py + Math.round(pad * 0.6) + titleBand,
      label: spec.title,
      size: Math.round(Math.max(18, Math.min(48, titleBand * 0.55))),
      color: TEXT_COLOR,
      align: "center",
      weight: "bold",
    });
  }
  shapes.push({
    kind: "text",
    x: px + pad,
    y: Math.round(py + ph - hintBand - pad * 0.4),
    x2: Math.round(px + pw - pad),
    y2: Math.round(py + ph - pad * 0.2),
    label: 'Say "close the diagram" to dismiss',
    size: Math.round(Math.max(11, Math.min(18, hintBand * 0.5))),
    color: MUTED,
    align: "right",
  });
  const lineW = Math.max(2, Math.round(2.4 * s));
  for (const it of items) {
    if (it.kind !== "edge") continue;
    const pts = it.pts.map(([x, y]) => [X(x), Y(y)]);
    shapes.push({
      kind: "edge",
      x: pts[0][0],
      y: pts[0][1],
      points: pts,
      color: it.color || EDGE_COLOR,
      width: lineW,
      arrow: !!it.arrow,
      ...(it.label ? { label: it.label, lx: X(it.lx), ly: Y(it.ly), size: Math.round(F * 0.78 * s) } : {}),
      delayMs: delay(it.step),
    });
  }
  for (const it of items) {
    if (it.kind !== "node") continue;
    shapes.push({
      kind: "node",
      x: X(it.x - it.w / 2),
      y: Y(it.y - it.h / 2),
      x2: X(it.x + it.w / 2),
      y2: Y(it.y + it.h / 2),
      label: it.label,
      shape: it.shape,
      color: it.color,
      size: Math.max(9, Math.round((it.font || F) * s)),
      delayMs: delay(it.step),
    });
  }
  return { shapes, fontPx: Math.round(F * s) };
}

/**
 * Lays out a diagram for a monitor rect. Exported for tests; no I/O.
 * @returns {{shapes: object[], fontPx: number, direction?: string}}
 */
export function buildDiagram(spec, mon, { reveal = true } = {}) {
  if (spec.type === "mindmap") return render(layoutMindmap(spec), spec, mon, reveal);
  const dirs = spec.direction === "auto" ? ["down", "right"] : [spec.direction];
  let best = null;
  for (const d of dirs) {
    const items = layoutFlow(spec, d);
    const { s } = fitScale(bounds(items), mon, !!spec.title);
    // Prefer top-to-bottom unless sideways is clearly bigger.
    const score = d === "down" ? s * 1.1 : s;
    if (!best || score > best.score) best = { d, items, score };
  }
  return { ...render(best.items, spec, mon, reveal), direction: best.d };
}

export async function runDiagram(args = {}) {
  if (args.close) {
    const ok = await postOverlay({ clear: true });
    return { ok, closed: true };
  }
  const { problems, spec } = checkDiagram(args);
  if (problems.length) {
    return { ok: false, error: "Diagram not drawn. Fix these and call show_diagram again.", problems };
  }
  const mon = monitorRect(args.monitor);
  const { shapes, fontPx, direction } = buildDiagram(spec, mon, { reveal: args.reveal !== false });
  const minutes = Math.max(0.5, Math.min(30, Number(args.minutes) || DEFAULT_MINUTES));
  const ok = await postOverlay({ shapes, clear: true, ttlMs: Math.round(minutes * 60000) });
  if (!ok) return { ok: false, error: "The screen overlay is not reachable (is the debug dashboard running?)." };
  return {
    ok: true,
    type: spec.type,
    monitor: mon.index,
    monitor_name: mon.name,
    boxes: shapes.filter((s) => s.kind === "node").length,
    ...(direction ? { direction } : {}),
    ...(fontPx < 12 ? { warning: "It is crowded and the text is small; fewer boxes would read better." } : {}),
    note: `The diagram is on the ${mon.name} monitor for ${minutes} minutes${args.reveal !== false ? " and builds up step by step" : ""}. Walk the user through it in order, briefly. Call show_diagram with close true when they want it gone.`,
  };
}
