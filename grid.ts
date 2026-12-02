// The plain list: every arrangement is a tile, laid out in dictionary order like words on a page.
// Tiles can be dragged anywhere, so the student can sort them into piles. Clicking a tile, or boxing several,
// selects them. The selection is the count, it is what a note names, and it moves as a group.

export type GridInput = {
  n: number;
  r: number;
  items: string[];
  points: number[][];        // the arrangements, in dictionary order
  keys?: string[];           // what to call each tile, when its index tuple will not do
  selected: Set<string>;     // the selection, by index tuple. Shared with the app, which owns it.
  fontPx: number;
  time: number;              // how many arrangements have been counted
  notes: GridNote[];         // annotations, oldest first. A tile wears the newest one that names it.
};
export type GridNote = { text: string; color: string; keys: string[] };

// What each arrangement wears, by index tuple. Every view asks this, so a note looks the same in all of them.
export function wornNotes(notes: GridNote[]) {
  const worn = new Map<string, { color: string; title: string }>();
  for (const note of notes)
    for (const key of note.keys) {
      const before = worn.get(key);
      worn.set(key, { color: note.color, title: before ? `${before.title}\n${note.text}` : note.text });
    }
  return worn;
}
export type GridLayout = [string, { x: number; y: number }][];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function createGrid(
  host: HTMLElement,
  onToggle: (key: string) => void,
  // onBox replaces the selection with what a box touches. `done` is false while the box is still being stretched.
  hooks: { onMove: (count: number) => void; onBox: (keys: string[], done: boolean) => void },
) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  // Tiles the student dragged away from their place in the list, by index tuple.
  const moved = new Map<string, { x: number; y: number }>();
  let tiles: HTMLElement[] = [];
  let selected = new Set<string>();
  let shown = Infinity;
  let total = 0;
  let noteOf = new Map<string, { color: string; title: string }>();
  let hot: Set<string> | null = null; // the annotation being pointed at in the side panel

  function paint() {
    host.classList.toggle("focus", hot !== null);
    tiles.forEach((tile, i) => {
      const key = tile.dataset.key!;
      const note = noteOf.get(key);
      tile.classList.toggle("noted", !!note);
      tile.classList.toggle("hot", !!hot?.has(key));
      tile.style.setProperty("--note", note?.color ?? "");
      tile.title = note?.title ?? "";
      tile.style.visibility = i < shown ? "" : "hidden";
      tile.classList.toggle("sel", selected.has(key));
      tile.classList.toggle("new", i === shown - 1 && shown < total);
    });
  }

  // Returns how many tiles made it onto the page.
  function update(input: GridInput): number {
    const { n, r, items, points } = input;
    selected = input.selected;
    shown = input.time;
    total = points.length;
    noteOf = wornNotes(input.notes);
    const W = host.clientWidth, H = host.clientHeight;
    if (!W || !H || !points.length) { host.innerHTML = ""; tiles = []; return 0; }

    // Every tile gets the same size, so the layout is pure arithmetic.
    // The text shrinks until the whole list fits.
    const family = getComputedStyle(document.body).fontFamily;
    const pad = 12, top = 58; // the top clears the view buttons
    let font = input.fontPx, tileW = 0, tileH = 0, gap = 0, cols = 1, fits = 0;
    for (; ; font--) {
      ctx.font = `${font}px ${family}`;
      const widest = Math.max(...items.slice(0, n).map((it) => ctx.measureText(it).width));
      tileW = Math.ceil(r * widest + (r - 1) * ctx.measureText(", ").width + font * 0.9);
      tileH = Math.ceil(font * 1.55);
      gap = Math.min(8, Math.round(font * 0.4));
      cols = Math.max(1, Math.floor((W - 2 * pad + gap) / (tileW + gap)));
      const rows = Math.floor((H - top - pad + gap) / (tileH + gap));
      fits = cols * rows;
      if (fits >= points.length || font <= 6) break;
    }
    // At the smallest text size, whatever still does not fit is left off the end.
    const listed = points.slice(0, Math.max(fits, 0));
    cols = Math.min(cols, Math.max(listed.length, 1));
    const left = (W - cols * tileW - (cols - 1) * gap) / 2;

    host.style.fontSize = `${font}px`;
    host.innerHTML = listed.map((a, i) => {
      const key = esc(input.keys?.[i] ?? a.join(","));
      const at = moved.get(key) ?? { x: left + (i % cols) * (tileW + gap), y: top + Math.floor(i / cols) * (tileH + gap) };
      return `<div class="tile" data-i="${i}" data-key="${key}" style="left:${at.x}px;top:${at.y}px;width:${tileW}px;height:${tileH}px">` +
        `${esc(a.map((k) => items[k]!).join(", "))}</div>`;
    }).join("");
    tiles = [...host.querySelectorAll<HTMLElement>(".tile")];
    paint();
    return tiles.length;
  }

  // A press on a tile drags it, along with the rest of the selection if it is selected.
  // A press on empty space stretches a box, and the tiles the box touches become the selection.
  // Holding shift, command or control adds them to the selection instead.
  // A press on a tile that never moves is a click, which selects the tile or lets it go.
  type Held =
    | { kind: "tiles"; x: number; y: number; dragging: boolean; target: HTMLElement;
        group: { tile: HTMLElement; x: number; y: number }[];
        minDx: number; maxDx: number; minDy: number; maxDy: number }
    | { kind: "box"; x: number; y: number; dragging: boolean; keep: Set<string> };
  let held: Held | null = null;
  const band = document.createElement("div");
  band.className = "band";

  host.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const target = (e.target as HTMLElement).closest<HTMLElement>(".tile");
    host.setPointerCapture(e.pointerId);
    if (!target) {
      const keep = new Set(e.shiftKey || e.metaKey || e.ctrlKey ? selected : []);
      held = { kind: "box", x: e.clientX, y: e.clientY, dragging: false, keep };
      return;
    }
    const group = (selected.has(target.dataset.key!) ? tiles.filter((t) => selected.has(t.dataset.key!) && t.style.visibility !== "hidden") : [target])
      .map((tile) => ({ tile, x: tile.offsetLeft, y: tile.offsetTop }));
    // The group moves rigidly, so it stops as soon as any one tile reaches an edge.
    const W = host.clientWidth, H = host.clientHeight;
    held = {
      kind: "tiles", x: e.clientX, y: e.clientY, dragging: false, target, group,
      minDx: -Math.min(...group.map((g) => g.x)),
      maxDx: W - Math.max(...group.map((g) => g.x + g.tile.offsetWidth)),
      minDy: -Math.min(...group.map((g) => g.y)),
      maxDy: H - Math.max(...group.map((g) => g.y + g.tile.offsetHeight)),
    };
  });

  host.addEventListener("pointermove", (e) => {
    const h = held;
    if (!h) return;
    if (!h.dragging && Math.hypot(e.clientX - h.x, e.clientY - h.y) <= 4) return;
    h.dragging = true;
    if (h.kind === "tiles") {
      const dx = Math.min(Math.max(e.clientX - h.x, h.minDx), h.maxDx);
      const dy = Math.min(Math.max(e.clientY - h.y, h.minDy), h.maxDy);
      for (const g of h.group) {
        g.tile.style.left = `${g.x + dx}px`;
        g.tile.style.top = `${g.y + dy}px`;
        g.tile.classList.add("lifted");
        moved.set(g.tile.dataset.key!, { x: g.x + dx, y: g.y + dy });
      }
      return;
    }
    const box = host.getBoundingClientRect();
    const clampX = (x: number) => Math.min(Math.max(x - box.left, 0), box.width);
    const clampY = (y: number) => Math.min(Math.max(y - box.top, 0), box.height);
    const x0 = Math.min(clampX(h.x), clampX(e.clientX)), x1 = Math.max(clampX(h.x), clampX(e.clientX));
    const y0 = Math.min(clampY(h.y), clampY(e.clientY)), y1 = Math.max(clampY(h.y), clampY(e.clientY));
    Object.assign(band.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
    if (!band.isConnected) host.appendChild(band);
    const boxed = new Set(h.keep);
    for (const tile of tiles) {
      if (tile.style.visibility === "hidden") continue;
      const l = tile.offsetLeft, t = tile.offsetTop;
      if (l < x1 && l + tile.offsetWidth > x0 && t < y1 && t + tile.offsetHeight > y0) boxed.add(tile.dataset.key!);
    }
    hooks.onBox([...boxed], false);
    paint();
  });

  const release = (e: PointerEvent) => {
    const h = held;
    held = null;
    band.remove();
    if (!h) return;
    if (h.kind === "box") { if (h.dragging) hooks.onBox([...selected], true); return; }
    for (const g of h.group) {
      g.tile.classList.remove("lifted");
      if (h.dragging) host.appendChild(g.tile); // dropped tiles land on top of the pile
    }
    if (h.dragging) hooks.onMove(h.group.length);
    if (h.dragging || e.type === "pointercancel") return;
    onToggle(h.target.dataset.key!);
    paint();
  };
  host.addEventListener("pointerup", release);
  host.addEventListener("pointercancel", release);

  return {
    update,
    setTime(t: number) { shown = t; paint(); },
    // Takes effect on the next update. Given a test, only the tiles that pass it go back.
    resetLayout(which?: (key: string) => boolean) {
      for (const key of [...moved.keys()]) if (!which || which(key)) moved.delete(key);
    },
    // Like resetLayout, these take effect on the next update.
    getLayout(): GridLayout { return [...moved].map(([key, at]) => [key, { ...at }]); },
    setLayout(layout: GridLayout) {
      moved.clear();
      for (const [key, at] of layout) moved.set(key, { ...at });
    },
    // Dim everything except these tiles, or pass null to stop.
    focus(keys: string[] | null) { hot = keys && new Set(keys); paint(); },
  };
}
