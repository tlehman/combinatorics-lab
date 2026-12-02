// The counting tree, growing left to right. Each column fills one slot, so a path from the root
// spells an arrangement, and the leaves, read top to bottom, are the arrangements in dictionary order.
// Time is the number of leaves counted so far. Every node shows how many of them sit below it.

import { wornNotes, type GridNote } from "./grid.ts";

export type TreeInput = {
  n: number;
  r: number;
  items: string[];
  points: number[][];        // the arrangements, in dictionary order
  selected: Set<string>;     // the selection, by index tuple
  notes: GridNote[];         // annotations. A leaf wears the same color its tile wears in the list.
  fontPx: number;
  time: number;              // how many leaves have been counted
  // Depth first counts leaf by leaf, finishing each branch before the next. Then time is in leaves.
  // Breadth first fills a whole column before starting the next. Then time is in branches.
  order: "depth" | "breadth";
  // Given when the list was cut short: what each level would say if it were whole. null means unknown.
  levels?: ({ each: number; count: string } | null)[];
};

// A node owns the leaves lo, lo + 1, ..., hi - 1.
type Node = { depth: number; item: number; lo: number; hi: number; kids: number; parent: number };

const SVG = "http://www.w3.org/2000/svg";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function createTree(host: HTMLElement, onToggle: (key: string) => void) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const svg = document.createElementNS(SVG, "svg");
  host.appendChild(svg);

  let nodes: Node[] = [];
  let nodeEls: SVGElement[] = [];
  let edgeEls: SVGElement[] = [];
  let badgeEls: (SVGElement | null)[] = [];
  let phase: number[] = [];   // 0 not reached, 1 counted, 2 on the path being counted right now
  let badge: number[] = [];
  let selected = new Set<string>();
  let leafKey: string[] = [];             // each leaf's index tuple, which is what a note names
  let noted = new Set<string>();
  let hot: Set<string> | null = null;     // the annotation being pointed at in the side panel
  let total = 0, r = 0;
  // Breadth first: when each node is visited, the reverse lookup, and when its first child is.
  let breadth = false;
  let rank: number[] = [], byRank: number[] = [], firstKid: number[] = [];
  // The "= 12" in each column heading, which counts up as a breadth-first column fills.
  let tally: { el: SVGElement | null; start: number; size: number; final: string; shown: number }[] = [];

  // The arrangements arrive sorted, so the tree is their trie, built in one pass.
  function build(points: number[][]) {
    nodes = [{ depth: 0, item: -1, lo: 0, hi: total, kids: 0, parent: -1 }];
    const path = [0];
    points.forEach((a, i) => {
      let d = 0;
      while (d < path.length - 1 && nodes[path[d + 1]!]!.item === a[d]) d++;
      for (let k = path.length - 1; k > d; k--) nodes[path[k]!]!.hi = i;
      path.length = d + 1;
      for (; d < r; d++) {
        nodes[path[d]!]!.kids++;
        nodes.push({ depth: d + 1, item: a[d]!, lo: i, hi: total, kids: 0, parent: path[d]! });
        path.push(nodes.length - 1);
      }
    });
  }

  const classOf = (k: number) => {
    const nd = nodes[k]!;
    const leaf = nd.depth === r;
    const key = leaf ? leafKey[nd.lo]! : "";
    return `nd s${phase[k]}${leaf ? " leaf" : ""}${leaf && selected.has(key) ? " sel" : ""}` +
      `${leaf && noted.has(key) ? " noted" : ""}${leaf && hot?.has(key) ? " hot" : ""}`;
  };

  function update(input: TreeInput) {
    const { n, items, points, fontPx } = input;
    selected = input.selected;
    total = points.length;
    r = input.r;
    leafKey = points.map((a) => a.join(","));
    const worn = wornNotes(input.notes);
    noted = new Set(worn.keys());
    build(points);
    breadth = input.order === "breadth";
    byRank = nodes.map((_, k) => k).sort((a, b) => nodes[a]!.depth - nodes[b]!.depth || a - b);
    rank = [];
    byRank.forEach((k, i) => { rank[k] = i; });
    firstKid = nodes.map(() => Infinity);
    nodes.forEach((nd, k) => { if (k > 0) firstKid[nd.parent] = Math.min(firstKid[nd.parent]!, rank[k]!); });

    const W = host.clientWidth, H = host.clientHeight;
    if (!W || !H) return;
    svg.setAttribute("width", String(W));
    svg.setAttribute("height", String(H));

    const font = Math.max(8, fontPx * 0.7);
    const small = font * 0.82;
    const family = getComputedStyle(document.body).fontFamily;
    const width = (text: string, px: number) => { ctx.font = `600 ${px}px ${family}`; return ctx.measureText(text).width; };
    const names = items.slice(0, n);
    const widest = Math.max(...names.map((it) => width(it, font)));

    // The root is on the left and every slot is a column, so the leaves stack up like a list.
    // The column headings sit under the view buttons.
    const top = 128, bottom = H - 16;
    const leafGap = (bottom - top) / total;

    // Each leaf ends in the tile the list view shows for it, shrunk to fit its row.
    const tileFont = Math.min(font, Math.floor((leafGap - 3) / 1.5));
    const tiled = tileFont >= 6;
    const tileH = tileFont * 1.5;
    const tileW = tiled
      ? r * Math.max(...names.map((it) => width(it, tileFont))) + (r - 1) * width(", ", tileFont) + tileFont * 0.9
      : 0;
    const tileX = widest / 2 + 12; // measured from the leaf itself

    const barW = Math.max(2, tileFont * 0.3); // the stripe of color down a noted tile's left edge
    const xL = 36, xR = W - 24 - (tiled ? tileX + tileW : widest / 2);
    const xOf = (d: number) => xL + (d * (xR - xL)) / r;
    const yOf = (nd: Node) => top + ((nd.lo + nd.hi) / 2 / total) * (bottom - top);

    // Per level: how many nodes, how tightly packed, and how many choices each parent had.
    const count = new Array<number>(r + 1).fill(0);
    const gap = new Array<number>(r + 1).fill(bottom - top);
    const lastY = new Array<number>(r + 1).fill(NaN);
    const kidsMin = new Array<number>(r + 1).fill(Infinity);
    const kidsMax = new Array<number>(r + 1).fill(0);
    for (const nd of nodes) {
      const d = nd.depth, y = yOf(nd);
      count[d]!++;
      if (!Number.isNaN(lastY[d]!)) gap[d] = Math.min(gap[d]!, y - lastY[d]!);
      lastY[d] = y;
      if (d < r) { kidsMin[d + 1] = Math.min(kidsMin[d + 1]!, nd.kids); kidsMax[d + 1] = Math.max(kidsMax[d + 1]!, nd.kids); }
    }

    // Detail follows the room available: a level too crowded for names falls back to dots.
    const named = gap.map((g) => font * 1.15 <= g);

    let edges = "", marks = "";
    const tint: string[] = [];
    nodes.forEach((nd, k) => {
      const x = xOf(nd.depth), y = yOf(nd), d = nd.depth;
      if (k > 0) {
        const p = nodes[nd.parent]!;
        edges += `<line x1="${xOf(p.depth).toFixed(1)}" y1="${yOf(p).toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
      }
      let inner: string;
      if (k === 0) {
        inner = `<circle r="4.5"/><text class="bd root" y="-18" font-size="${(font * 1.15).toFixed(1)}"></text>`;
      } else {
        inner = named[d]
          ? `<text font-size="${font.toFixed(1)}">${esc(items[nd.item]!)}</text>`
          : `<circle r="${Math.min(3, Math.max(0.8, gap[d]! * 0.35)).toFixed(2)}"/>`;
        if (named[d] && d < r)
          inner += `<text class="bd" x="${(widest / 2 + 3).toFixed(1)}" y="${(-font * 0.6).toFixed(1)}" font-size="${small.toFixed(1)}"></text>`;
        if (d === r && tiled)
          inner +=
            `<rect class="tl" x="${tileX.toFixed(1)}" y="${(-tileH / 2).toFixed(1)}" width="${tileW.toFixed(1)}" height="${tileH.toFixed(1)}" rx="${(tileFont * 0.3).toFixed(1)}"/>` +
            `<text class="tt" x="${(tileX + tileW / 2).toFixed(1)}" font-size="${tileFont}">${esc(points[nd.lo]!.map((i) => items[i]!).join(", "))}</text>`;
        const note = d === r ? worn.get(leafKey[nd.lo]!) : undefined;
        if (note) {
          // On a tile, the stripe the list view draws. With no room for tiles, a swatch beside the leaf.
          inner += tiled
            ? `<rect class="nb" x="${tileX.toFixed(1)}" y="${(-tileH / 2).toFixed(1)}" width="${barW.toFixed(1)}" height="${tileH.toFixed(1)}"/>`
            : `<rect class="nb" x="${(widest / 2 + 4).toFixed(1)}" y="${(-Math.max(1, leafGap - 1) / 2).toFixed(2)}" width="8" height="${Math.max(1, leafGap - 1).toFixed(2)}"/>`;
          inner += `<title>${esc(note.title)}</title>`;
          tint[k] = note.color;
        }
        if (d === r)
          inner += `<rect class="hit" x="${(-widest / 2 - 4).toFixed(1)}" y="${(-leafGap / 2).toFixed(1)}" width="${(widest / 2 + 4 + tileX + tileW).toFixed(1)}" height="${leafGap.toFixed(1)}"/>`;
      }
      marks += `<g transform="translate(${x.toFixed(1)},${y.toFixed(1)})"${d === r ? ` data-leaf="${nd.lo}"` : ""}${tint[k] ? ` style="--note:${esc(tint[k]!)}"` : ""}>${inner}</g>`;
    });

    // The counting method, column by column: every slot multiplies by its number of choices.
    let levels = "";
    for (let d = 1; d <= r; d++) {
      const told = input.levels?.[d - 1];
      if (told === null) {
        levels += `<text class="lv" x="${Math.min(xOf(d), W - 62).toFixed(1)}" y="68"><tspan class="lv-slot">slot ${d}</tspan></text>`;
        continue;
      }
      const lo = told?.each ?? kidsMin[d]!, hi = told?.each ?? kidsMax[d]!;
      const choices = lo === hi ? `${lo}` : `${lo} to ${hi}`;
      const how = d === 1 ? `${choices} choice${hi === 1 ? "" : "s"}` : lo === hi ? `× ${choices} each` : `${choices} each`;
      const x = Math.min(xOf(d), W - 62).toFixed(1); // keeps a long count in the last heading on the page
      levels +=
        `<text class="lv" x="${x}" y="68">` +
        `<tspan class="lv-slot">slot ${d}</tspan>` +
        `<tspan x="${x}" dy="17">${how}</tspan>` +
        `<tspan x="${x}" dy="17" class="lv-count${d === r ? " lv-total" : ""}" data-d="${d}">= ${told?.count ?? count[d]!.toLocaleString("en-US")}</tspan></text>`;
    }

    svg.innerHTML = `<g class="edges">${edges}</g>${levels}<g class="marks">${marks}</g>`;
    edgeEls = [...svg.querySelectorAll<SVGElement>(".edges line")];
    nodeEls = [...svg.querySelectorAll<SVGElement>(".marks > g")];
    badgeEls = nodeEls.map((g) => g.querySelector<SVGElement>(".bd"));
    phase = nodes.map(() => -1);
    badge = nodes.map(() => -1);
    tally = [];
    for (let d = 1, start = 1; d <= r; start += count[d]!, d++) {
      const el = svg.querySelector<SVGElement>(`.lv-count[data-d="${d}"]`);
      tally.push({ el, start, size: count[d]!, final: el?.textContent ?? "", shown: -1 });
    }
    setTime(input.time);
  }

  function setPhase(k: number, s: number) {
    if (s === phase[k]) return;
    phase[k] = s;
    nodeEls[k]!.setAttribute("class", classOf(k));
    if (k > 0) edgeEls[k - 1]!.setAttribute("class", `s${s}`);
  }

  function setTime(t: number) {
    if (nodeEls.length !== nodes.length) return; // not laid out yet
    if (breadth) return setTimeBreadth(t);
    const running = t < total;
    nodes.forEach((nd, k) => {
      const here = running && t > 0 && t - 1 < nd.hi;
      setPhase(k, k === 0 ? (here ? 2 : 1) : nd.lo >= t ? 0 : here ? 2 : 1);
      const b = badgeEls[k];
      if (!b) return;
      const v = Math.max(0, Math.min(t, nd.hi) - nd.lo);
      if (v !== badge[k]) { badge[k] = v; b.textContent = v > 0 || k === 0 ? v.toLocaleString("en-US") : ""; }
    });
  }

  // Breadth first, t is the number of branches visited. Each node counts the choices made under it,
  // and each column heading counts the nodes in its column: the multiplication, one factor at a time.
  function setTimeBreadth(t: number) {
    const path = new Set<number>();
    if (t > 0 && t < nodes.length - 1) for (let k = byRank[t]!; k >= 0; k = nodes[k]!.parent) path.add(k);
    nodes.forEach((nd, k) => {
      setPhase(k, k > 0 && rank[k]! > t ? 0 : path.has(k) ? 2 : 1);
      const b = badgeEls[k];
      if (!b) return;
      const v = Math.max(0, Math.min(t - firstKid[k]! + 1, nd.kids));
      if (v !== badge[k]) { badge[k] = v; b.textContent = v > 0 ? `×${v}` : ""; }
    });
    for (const c of tally) {
      const v = Math.max(0, Math.min(t - c.start + 1, c.size));
      if (!c.el || v === c.shown) continue;
      c.shown = v;
      c.el.textContent = v === c.size ? c.final : `= ${v.toLocaleString("en-US")}`;
    }
  }

  host.addEventListener("click", (e) => {
    const g = (e.target as Element).closest<SVGElement>("[data-leaf]");
    if (!g) return;
    const k = nodeEls.indexOf(g);
    if (k < 0 || phase[k] === 0) return; // not counted yet, so not there to click
    onToggle(leafKey[Number(g.dataset.leaf)]!);
    g.setAttribute("class", classOf(k));
  });

  // Pointing at a note in the side panel dims every leaf it does not name.
  function focus(keys: string[] | null) {
    hot = keys && new Set(keys);
    host.classList.toggle("focus", hot !== null);
    if (nodeEls.length !== nodes.length) return;
    nodes.forEach((nd, k) => { if (nd.depth === r && k > 0) nodeEls[k]!.setAttribute("class", classOf(k)); });
  }

  return { update, setTime, focus };
}
