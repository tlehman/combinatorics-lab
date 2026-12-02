import katex from "katex";
import "katex/dist/katex.min.css";
import { createLattice } from "./lattice3d.ts";
import { createTree } from "./tree.ts";
import { createGrid, type GridLayout } from "./grid.ts";
import type { LatticeLayout } from "./lattice3d.ts";
import { createHistory } from "./history.ts";

const MAX_ITEMS = 10;
const MAX_R_3D = 3;   // the lattice needs one axis per slot, and space only has three
const LIST_CAP = 2000; // 10 slots of 10 items is ten billion arrangements. We list the first few.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const el = {
  name: $("mode-name"), intro: $("intro"),
  total: $("total"), count: $("count"), countReset: $("count-reset"),
  order: $<HTMLButtonElement>("btn-order"), rep: $<HTMLButtonElement>("btn-rep"),
  n: $<HTMLInputElement>("n"), r: $<HTMLInputElement>("r"),
  nVal: $("n-val"), rVal: $("r-val"),
  items: $<HTMLInputElement>("items"), chips: $("chips"),
  formulaBtn: $<HTMLButtonElement>("btn-formula"),
  formulaBox: $("formula-box"), formula: $("formula"),
  workspace: $("workspace"), stage3d: $("stage3d"), tree: $("tree"), grid: $("grid"),
  modeSpace: $<HTMLButtonElement>("mode-space"), modeTree: $<HTMLButtonElement>("mode-tree"),
  modeGrid: $<HTMLButtonElement>("mode-grid"), modeOwn: $<HTMLButtonElement>("mode-own"),
  ownText: $<HTMLInputElement>("own-text"),
  view3d: $<HTMLButtonElement>("view-3d"), viewFlat: $<HTMLButtonElement>("view-flat"),
  viewReset: $<HTMLButtonElement>("view-reset"),
  play: $<HTMLButtonElement>("play"), anim: $<HTMLButtonElement>("order"), time: $<HTMLInputElement>("time"), timeText: $("time-text"),
  status: $("status"),
  size: $<HTMLInputElement>("size"),
  menu: $<HTMLDetailsElement>("project-menu"), exportBtn: $<HTMLButtonElement>("project-export"),
  importBtn: $<HTMLButtonElement>("project-import"), importFile: $<HTMLInputElement>("project-file"),
  clearBtn: $<HTMLButtonElement>("project-clear"),
  history: $("history"), undo: $<HTMLButtonElement>("undo"), redo: $<HTMLButtonElement>("redo"),
  noteForm: $<HTMLFormElement>("note-form"), noteText: $<HTMLInputElement>("note-text"),
  noteAdd: $<HTMLButtonElement>("note-add"), noteHint: $("note-hint"), notes: $("notes"),
};

const state = {
  items: ["A", "B", "C", "D"],
  n: 4,
  r: 3,
  ordered: true,
  rep: true,
  formula: false,
  view: "grid" as "grid" | "tree" | "space",
  // Before anything is generated, the student writes their own list. Each tile they write keeps its id for life.
  generated: false,
  own: [] as { id: number; text: string }[],
  t: Infinity,      // arrangements counted so far, in dictionary order. Infinity means all of them.
  playing: false,
  order: "depth" as "depth" | "breadth", // how the tree animation visits its branches
  // The selection: arrangements by index tuple. Count is its size, a note names it, and history remembers it.
  // Every view shares it, so there is one answer to "what is selected".
  selected: new Set<string>(),
};

// r runs from 1 up to n. state.r keeps what the student asked for, so r comes back when n grows again.
// The lattice cannot draw more than three slots, so past that it hands over to the list.
function eff() {
  const r = Math.min(state.r, state.n);
  const view = !state.generated ? "own" as const : state.view === "space" && r > MAX_R_3D ? "grid" : state.view;
  return { ...state, r, rMax: state.n, view };
}

// ---------- counting ----------

function binom(n: bigint, k: bigint): bigint {
  if (k < 0n || k > n) return 0n;
  let out = 1n;
  for (let i = 1n; i <= k; i++) out = (out * (n - k + i)) / i;
  return out;
}

function total(n: number, r: number, ordered: boolean, rep: boolean): bigint {
  const N = BigInt(n), R = BigInt(r);
  if (ordered && rep) return N ** R;
  if (ordered) {
    let out = 1n;
    for (let i = 0n; i < R; i++) out *= N - i;
    return out;
  }
  return rep ? binom(N + R - 1n, R) : binom(N, R);
}

// The first LIST_CAP arrangements, which is all any view ever shows.
function listing(n: number, r: number, ordered: boolean, rep: boolean): number[][] {
  const points: number[][] = [];
  for (const a of arrangements(n, r, ordered, rep)) {
    points.push([...a]);
    if (points.length >= LIST_CAP) break;
  }
  return points;
}

// In dictionary order. The generator reuses one array, so copy what you keep.
function* arrangements(n: number, r: number, ordered: boolean, rep: boolean): Generator<number[]> {
  const cur: number[] = [];
  const used = new Array<boolean>(n).fill(false);
  function* go(): Generator<number[]> {
    if (cur.length === r) { yield cur; return; }
    const last = cur.length ? cur[cur.length - 1]! : -1;
    const start = ordered ? 0 : rep ? Math.max(last, 0) : last + 1;
    for (let i = start; i < n; i++) {
      if (ordered && !rep && used[i]) continue;
      used[i] = true; cur.push(i);
      yield* go();
      cur.pop(); used[i] = false;
    }
  }
  yield* go();
}

// ---------- formula ----------

const fmt = (x: bigint | number) => x.toLocaleString("en-US").replace(/,/g, "{,}");
const product = (from: number, count: number, step: number) =>
  Array.from({ length: count }, (_, i) => from + i * step).join(" \\cdot ");

function formulaTex(n: number, r: number, ordered: boolean, rep: boolean, tot: bigint): string {
  const N = "\\htmlClass{vn}{n}", R = "\\htmlClass{vr}{r}";
  const a = `\\htmlClass{vn}{${n}}`, b = `\\htmlClass{vr}{${r}}`;
  const T = `\\htmlClass{vt}{\\mathbf{${fmt(tot)}}}`;
  const factors = `${b}\\text{ factor${r === 1 ? "" : "s"}}`;
  const fallingOverFactorial = (top: number) =>
    `\\frac{${product(top, r, -1)}}{${product(r, r, -1)}}`;

  if (ordered && rep)
    return `${N}^{${R}} = ${a}^{${b}} = \\underbrace{${product(n, r, 0)}}_{${factors}} = ${T}`;
  if (ordered)
    return `\\frac{${N}!}{(${N}-${R})!} = \\frac{${a}!}{(${a}-${b})!} = \\underbrace{${product(n, r, -1)}}_{${factors}} = ${T}`;
  if (rep)
    return `\\binom{${N}+${R}-1}{${R}} = \\binom{${a}+${b}-1}{${b}} = ${fallingOverFactorial(n + r - 1)} = ${T}`;
  return `\\binom{${N}}{${R}} = \\frac{${N}!}{${R}!\\,(${N}-${R})!} = \\frac{${a}!}{${b}!\\,(${a}-${b})!} = ${fallingOverFactorial(n)} = ${T}`;
}

// ---------- rendering ----------

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const setToggle = (btn: HTMLButtonElement, on: boolean) => {
  btn.setAttribute("aria-pressed", String(on));
  btn.querySelector(".t-state")!.textContent = on ? "Yes" : "No";
};

// ---------- selection ----------

// However the selection changes (a click, a box, a note's swatch), it goes through here,
// so Count, the note form and history all hear about it the same way.
function selectionChanged(record = true) {
  el.count.textContent = String(state.selected.size);
  renderNotes();
  if (record) commit(`Counted ${state.selected.size}`, "count");
}
const toggleSelected = (key: string) => {
  if (!state.selected.delete(key)) state.selected.add(key);
  selectionChanged();
};
// Replace the whole selection. A box still being stretched passes done = false, and is recorded when it is let go.
function select(keys: string[], done = true) {
  state.selected.clear();
  for (const key of keys) state.selected.add(key);
  if (done) update();
  selectionChanged(done);
}
const spell = (key: string) => key.split(",").map((k) => state.items[Number(k)]).join(", ");
const lattice = createLattice(el.stage3d, toggleSelected, (key) => commit(`Moved ${spell(key)}`));
const tree = createTree(el.tree, toggleSelected);
const grid = createGrid(el.grid, toggleSelected, {
  onMove: (count) => commit(count === 1 ? "Moved a tile" : `Moved ${count} tiles`),
  onBox: select,
});
const views = { space: lattice, tree, grid, own: grid }; // the student's own tiles are drawn by the list
// Pointing at a note shows which arrangements it means, in whichever view is up.
const focusNote = (keys: string[] | null) => { for (const view of Object.values(views)) view.focus(keys); };

// ---------- the student's own list ----------

// A written tile is named by its id, so it can be counted, annotated and dragged like a generated one.
// The "u" keeps it apart from an index tuple.
let ownId = 0;
const ownKey = (id: number) => `u${id}`;
const isOwn = (key: string) => key.startsWith("u");

// "A,B,C" is spaced the way the generated tiles are, so the two kinds read alike.
function write(typed: string) {
  const text = typed.split(",").map((part) => part.trim()).filter(Boolean).join(", ");
  if (!text || state.own.length >= LIST_CAP) return;
  state.own.push({ id: ownId++, text });
  update();
  commit(`Wrote ${state.own.length}`, "own");
}
function erase(keys: Set<string>) {
  const before = state.own.length;
  state.own = state.own.filter((tile) => !keys.has(ownKey(tile.id)));
  if (state.own.length === before) return;
  for (const key of keys) state.selected.delete(key);
  update();
  commit(before - state.own.length === 1 ? "Erased a tile" : `Erased ${before - state.own.length} tiles`);
}

// ---------- annotations ----------

// A note names a set of arrangements by their index tuples, so it survives a change of rules:
// the tiles that still exist keep it, and the rest are simply not there to wear it.
type Note = { id: number; text: string; color: string; keys: string[] };
const NOTE_COLORS = ["#e0a100", "#0aa3a3", "#d6457b", "#5b8c2a", "#8a63d2", "#e8672c"];
let notes: Note[] = [];
let noteId = 0;
let present = new Set<string>(); // the tuples in the current listing
let notesDrawn = "";

function renderNotes() {
  const count = state.selected.size;
  el.noteText.disabled = el.noteAdd.disabled = count === 0;
  el.noteHint.textContent = count
    ? `${count} arrangement${count === 1 ? "" : "s"} counted. Write a note and press Add to name them.`
    : "Click arrangements, or drag a box around them, to count a group. Then name it here.";

  // Redrawn only when something changed, so a note being edited keeps its cursor.
  const rows = notes.map((note) => ({ ...note, here: note.keys.filter((k) => present.has(k)).length }));
  const sig = JSON.stringify(rows);
  if (sig === notesDrawn) return;
  notesDrawn = sig;
  el.notes.innerHTML = rows.map((note) =>
    `<div class="note" data-id="${Number(note.id)}" style="--note:${esc(note.color)}">` +
    `<button class="n-pick" title="Count these arrangements"></button>` +
    `<input class="n-text" type="text" value="${esc(note.text)}" aria-label="Note text">` +
    `<span class="n-count">${note.here === note.keys.length ? note.here : `${note.here} of ${note.keys.length}`}</span>` +
    `<button class="n-del" title="Delete this note">×</button></div>`).join("");
}

// ---------- history ----------

// Everything Undo should bring back. Not the view, the clock, or the text size: those are how you look, not what you did.
type Snap = {
  items: string[]; n: number; r: number; ordered: boolean; rep: boolean;
  selected: string[]; grid: GridLayout; lattice: LatticeLayout; notes: Note[];
  own: { id: number; text: string }[]; generated: boolean;
};
const snapshot = (): Snap => ({
  items: [...state.items], n: state.n, r: state.r, ordered: state.ordered, rep: state.rep,
  selected: [...state.selected].sort(),
  grid: grid.getLayout(), lattice: lattice.getLayout(),
  notes: notes.map((note) => ({ ...note, keys: [...note.keys] })),
  own: state.own.map((tile) => ({ ...tile })), generated: state.generated,
});
function restore(s: Snap) {
  Object.assign(state, {
    items: [...s.items], n: s.n, r: s.r, ordered: s.ordered, rep: s.rep, t: Infinity, playing: false,
    own: s.own.map((tile) => ({ ...tile })), generated: s.generated,
  });
  ownId = Math.max(ownId, ...state.own.map((tile) => tile.id + 1));
  state.selected.clear();
  for (const i of s.selected) state.selected.add(i);
  notes = s.notes.map((note) => ({ ...note, keys: [...note.keys] }));
  noteId = Math.max(noteId, ...notes.map((note) => note.id + 1)); // after a refresh the counter starts over
  grid.setLayout(s.grid);
  lattice.setLayout(s.lattice);
  el.items.value = s.items.join(", ");
  update();
}
// A snapshot from storage or from a project file. Anything misshapen is turned away.
// Older snapshots listed the count by position in the listing. Those are rewritten as index tuples.
// Older still, there was no list of the student's own, and everything was generated.
function revive(raw: unknown): Snap | null {
  const s = raw as Snap;
  const strings = (x: unknown) => Array.isArray(x) && x.every((v) => typeof v === "string");
  const pairs = (x: unknown) => Array.isArray(x) && x.every((v) => Array.isArray(v) && typeof v[0] === "string" && v[1] != null);
  const whole = (x: unknown) => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= MAX_ITEMS;
  if (!s || !strings(s.items) || !s.items.length || s.items.length > MAX_ITEMS || !whole(s.n) || !whole(s.r) ||
      typeof s.ordered !== "boolean" || typeof s.rep !== "boolean" || !Array.isArray(s.selected) ||
      !pairs(s.grid) || !pairs(s.lattice) || !Array.isArray(s.notes) ||
      !s.notes.every((note) => note && Number.isInteger(note.id) && typeof note.text === "string" &&
        typeof note.color === "string" && strings(note.keys))) return null;
  if (s.selected.some((v) => typeof v !== "string")) {
    const points = listing(s.n, Math.min(s.r, s.n), s.ordered, s.rep);
    s.selected = (s.selected as unknown[]).flatMap((v) =>
      typeof v === "string" ? [v] : points[v as number] ? [points[v as number]!.join(",")] : []).sort();
  }
  if (s.own === undefined && s.generated === undefined) Object.assign(s, { own: [], generated: true });
  if (typeof s.generated !== "boolean" || !Array.isArray(s.own) ||
      !s.own.every((tile) => tile && Number.isInteger(tile.id) && tile.id >= 0 && typeof tile.text === "string")) return null;
  return s;
}
const history = createHistory<Snap>(el.history, snapshot(), restore, (canUndo, canRedo) => {
  el.undo.disabled = !canUndo;
  el.redo.disabled = !canRedo;
}, "combinatorics-demo2:history:v1", revive);
// Call after an action, to record the state it led to.
function commit(label: string, kind = "") {
  history.commit(label, snapshot(), kind);
}

// What the last render listed. The clock reads it between renders.
// The clock ticks once per arrangement, except in a breadth-first tree, where it ticks once per branch.
let listed = { points: [] as number[][], items: [] as string[], steps: 0, breadth: false };
const now = () => Math.min(state.t, listed.steps);

function showTime() {
  const t = now(), tot = listed.steps;
  el.time.max = String(tot);
  el.time.value = String(t);
  el.play.textContent = state.playing ? "Pause" : "Play";
  if (listed.breadth) {
    el.timeText.innerHTML = `Visited <b>${t.toLocaleString("en-US")}</b> of ${tot.toLocaleString("en-US")} branches`;
    return;
  }
  const at = t > 0 && t < tot ? `: ${esc(listed.points[t - 1]!.map((k) => listed.items[k]!).join(", "))}` : "";
  el.timeText.innerHTML = `Counted <b>${t.toLocaleString("en-US")}</b> of ${tot.toLocaleString("en-US")}${at}`;
}

// Moving the clock touches no layout, so it skips the full render.
function setTime(t: number) {
  state.t = t;
  showTime();
  views[eff().view].setTime(now());
}

function render() {
  const { n, r, rMax, ordered, rep, items, view } = eff();
  const own = view === "own";
  const tot = total(n, r, ordered, rep);

  setToggle(el.order, ordered);
  setToggle(el.rep, rep);
  el.name.textContent = own ? "Your list" : `${ordered ? "Permutations" : "Combinations"} ${rep ? "with" : "without"} repetition`;

  el.n.max = String(items.length);
  el.n.value = String(n);
  el.r.max = String(rMax);
  el.r.value = String(r);
  el.nVal.textContent = String(n);
  el.rVal.textContent = String(r);

  el.chips.innerHTML = items
    .map((it, i) => `<span class="chip${i < n ? " in" : ""}">${esc(it)}</span>`)
    .join("");

  el.total.textContent = own ? String(state.own.length) : tot.toLocaleString("en-US");
  el.count.textContent = String(state.selected.size);

  // Rendered even when hidden: the formula keeps its space, so toggling it moves nothing.
  setToggle(el.formulaBtn, state.formula);
  el.formulaBox.classList.toggle("off", !state.formula);
  katex.render(formulaTex(n, r, ordered, rep, tot), el.formula, {
    displayMode: true, throwOnError: false, trust: true, strict: "ignore",
  });

  // The student's own tiles go through the same machinery as one-slot arrangements of their own texts.
  const points = own ? state.own.map((_, i) => [i]) : listing(n, r, ordered, rep);
  const texts = own ? state.own.map((tile) => tile.text) : items;
  const keys = own ? state.own.map((tile) => ownKey(tile.id)) : points.map((a) => a.join(","));
  const complete = BigInt(points.length) === tot;
  // A breadth-first tree takes one step per branch. Arrangements are sorted, so each one adds
  // a new branch for every slot past the prefix it shares with the one before it.
  const breadth = view === "tree" && state.order === "breadth";
  let steps = points.length;
  if (breadth) {
    steps = 0;
    points.forEach((a, i) => {
      const prev = points[i - 1];
      let same = 0;
      while (prev && same < r && prev[same] === a[same]) same++;
      steps += r - same;
    });
  }
  listed = { points, items: texts, steps, breadth };
  present = new Set(keys);
  el.anim.textContent = state.order === "depth" ? "Depth first" : "Breadth first";
  el.anim.disabled = view !== "tree";
  showTime();

  // Buttons that do not apply are disabled, not hidden, so the ones beside them stay put.
  el.modeSpace.disabled = r > MAX_R_3D;
  el.modeSpace.setAttribute("aria-pressed", String(view === "space"));
  el.modeTree.setAttribute("aria-pressed", String(view === "tree"));
  el.modeGrid.setAttribute("aria-pressed", String(view === "grid"));
  el.modeOwn.setAttribute("aria-pressed", String(own));
  el.ownText.hidden = !own;
  el.view3d.disabled = view !== "space";
  el.viewFlat.disabled = view !== "space" || r < 3;
  el.viewReset.disabled = view === "tree";
  el.stage3d.hidden = view !== "space";
  el.tree.hidden = view !== "tree";
  el.grid.hidden = view !== "grid" && !own;

  const fontPx = Number(el.size.value);
  const all = BigInt(n) ** BigInt(r);
  const say = (x: number | bigint) => x.toLocaleString("en-US");
  const showing = (shown: number) => BigInt(shown) === tot
    ? `Showing all ${say(tot)}. `
    : `Showing the first ${say(shown)} of ${say(tot)}. `;
  let shown = points.length;
  if (own) {
    shown = grid.update({ n: texts.length, r: 1, items: texts, points, keys, selected: state.selected, fontPx, time: now(), notes });
    el.intro.textContent = "Before the applet lists anything, write the arrangements yourself. Type one, like A,B,C, then press Enter.";
    el.status.textContent = (points.length ? `You wrote ${say(points.length)}. ` : "Nothing written yet. ") +
      (shown < points.length ? `Only ${say(shown)} fit. Shrink the text size to see more. ` : "") +
      `Click a tile to count it, drag it to move it, or drag a box around several. Delete erases the counted tiles. ` +
      `Change the items or the rules, or press List, to see the generated list.`;
  } else if (view === "tree") {
    // A cut-off tree cannot count its own levels, so for ordered listings we tell it the answer.
    const levels = complete ? undefined : Array.from({ length: r }, (_, i) =>
      ordered ? { each: rep ? n : n - i, count: say(total(n, i + 1, true, rep)) } : null);
    tree.update({ n, r, items, points, selected: state.selected, notes, fontPx, time: now(), levels, order: state.order });
    el.intro.textContent = breadth
      ? "Every slot is a column of the tree. Fill slot 1 every possible way, then slot 2 for each of those, and so on. The choices multiply."
      : "Every slot is a column of the tree. Choose an item, then count the ways to fill the rest. Press Play to count in dictionary order.";
    el.status.textContent = showing(shown) + (breadth
      ? `Each column fills in before the next one starts. The green × numbers count the choices made at each branch so far. Click a leaf to count it yourself.`
      : `Read a path from the left to spell an arrangement. The green numbers count the leaves under each choice so far. Click a leaf to count it yourself.`);
  } else if (view === "grid") {
    shown = grid.update({ n, r, items, points, selected: state.selected, fontPx, time: now(), notes });
    el.intro.textContent = "Every arrangement, listed in dictionary order like words on a page. Press Play to watch the list being written.";
    el.status.textContent = showing(shown) +
      (state.view === "space" ? `The lattice needs one axis per slot, so it stops at r = ${MAX_R_3D}. ` : "") +
      (shown < points.length ? `The rest do not fit. Shrink the text size to see more. ` : "") +
      `Drag a tile to move it, click it to count it. Drag a box around several tiles to count them all. Counted tiles move together.`;
  } else {
    lattice.update({ n, r, items, points, selected: state.selected, notes, textScale: fontPx / 20, time: now() });
    el.intro.textContent = "Every slot gets its own axis, so each arrangement is a point in space. Turn Repetition or Order matters off to see what gets carved out.";
    el.status.textContent = showing(shown) +
      (tot < all ? `The ${(all - tot).toLocaleString("en-US")} gray dots are positions the rules removed. ` : "") +
      `Drag the background to rotate. Drag an arrangement to move it, click it to count it.`;
  }
  el.status.classList.toggle("clipped", own ? shown < points.length : BigInt(shown) < tot);
  renderNotes();
}

let queued = false;
function update() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; render(); });
}

// ---------- time ----------

// Counting everything takes about ten seconds, however much there is to count.
let playFrom = 0, playStart = 0;
function tick(at: number) {
  if (!state.playing) return;
  const tot = listed.steps;
  const interval = Math.min(10_000 / tot, 600);
  const t = Math.min(tot, playFrom + Math.floor((at - playStart) / interval));
  if (t !== now()) setTime(t);
  if (t >= tot) pause();
  else requestAnimationFrame(tick);
}
function play() {
  if (now() >= listed.steps) setTime(0); // at the end, Play starts over
  state.playing = true;
  playFrom = now();
  playStart = performance.now();
  showTime();
  requestAnimationFrame(tick);
}
function pause() {
  state.playing = false;
  showTime();
}

// Any change to what is being listed invalidates the student's count,
// puts every arrangement back on its lattice point, and stops the clock with everything counted.
// It also generates the list, if the student was still writing their own. Their tiles stay where they put them.
function change(patch: Partial<typeof state>) {
  Object.assign(state, patch);
  state.generated = true;
  state.n = Math.min(Math.max(state.n, 1), state.items.length);
  state.r = Math.min(Math.max(state.r, 1), MAX_ITEMS);
  state.selected.clear();
  state.t = Infinity;
  state.playing = false;
  lattice.resetLayout();
  grid.resetLayout((key) => !isOwn(key));
  update();
}

// ---------- events ----------

el.order.addEventListener("click", () => { change({ ordered: !state.ordered }); commit(`Order matters ${state.ordered ? "on" : "off"}`); });
el.rep.addEventListener("click", () => { change({ rep: !state.rep }); commit(`Repetition ${state.rep ? "on" : "off"}`); });
// A slider is recorded when it is let go, not at every value it passes through.
el.n.addEventListener("input", () => change({ n: Number(el.n.value) }));
el.r.addEventListener("input", () => change({ r: Number(el.r.value) }));
el.n.addEventListener("change", () => commit(`n = ${state.n}`));
el.r.addEventListener("change", () => commit(`r = ${eff().r}`));
el.items.addEventListener("change", () => commit(`Items: ${state.items.join(", ")}`));

el.items.addEventListener("input", () => {
  const items = [...new Set(el.items.value.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, MAX_ITEMS);
  if (items.length === 0) return; // keep the last good list while the box is empty
  change({ items, n: items.length });
});

// Hiding the formula changes nothing about the listing, so the count and the layout survive.
el.formulaBtn.addEventListener("click", () => { state.formula = !state.formula; update(); });
el.countReset.addEventListener("click", () => { state.selected.clear(); update(); commit("Cleared the count"); });
el.view3d.addEventListener("click", () => lattice.setView(false));
el.viewFlat.addEventListener("click", () => lattice.setView(true));
el.viewReset.addEventListener("click", () => {
  if (state.generated) lattice.resetLayout();
  grid.resetLayout((key) => isOwn(key) !== state.generated);
  update();
  commit("Reset positions");
});
// A breadth-first tree keeps time in branches, not arrangements. Whenever the unit changes,
// the clock stops with everything shown, so a time in one unit is never read in the other.
const resetClock = () => { state.t = Infinity; state.playing = false; };
// Going between the student's list and the generated one is a step in the history, so either is one click away.
// Going between the generated views is only a different look at the same thing, and is not.
const show = (view: typeof state.view | "own") => {
  const crossed = state.generated !== (view !== "own");
  if (state.order === "breadth" || crossed) resetClock();
  if (view !== "own") state.view = view;
  if (crossed) { state.generated = !state.generated; state.selected.clear(); }
  update();
  if (crossed) commit(state.generated ? "Generated the list" : "Back to your list");
  if (view === "own") el.ownText.focus();
};
el.modeOwn.addEventListener("click", () => show("own"));

// Enter finishes a tile. Commas are part of it, as in "A,B,C".
el.ownText.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { write(el.ownText.value); el.ownText.value = ""; }
  // Backspace in the empty box takes back the last tile, the way it would take back the last letter.
  else if (e.key === "Backspace" && !el.ownText.value && state.own.length)
    erase(new Set([ownKey(state.own[state.own.length - 1]!.id)]));
});
document.addEventListener("keydown", (e) => {
  if (state.generated || (e.key !== "Delete" && e.key !== "Backspace")) return;
  if (e.target instanceof HTMLInputElement || !state.selected.size) return;
  e.preventDefault();
  erase(new Set(state.selected));
});
el.modeSpace.addEventListener("click", () => show("space"));
el.modeTree.addEventListener("click", () => show("tree"));
el.modeGrid.addEventListener("click", () => show("grid"));
el.anim.addEventListener("click", () => {
  state.order = state.order === "depth" ? "breadth" : "depth";
  resetClock();
  update();
});
el.play.addEventListener("click", () => (state.playing ? pause() : play()));
el.time.addEventListener("input", () => { state.playing = false; setTime(Number(el.time.value)); });
el.size.addEventListener("input", update);
new ResizeObserver(update).observe(el.workspace);

el.undo.addEventListener("click", history.undo);
el.redo.addEventListener("click", history.redo);
document.addEventListener("keydown", (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
  const target = e.target as HTMLElement;
  if (target instanceof HTMLInputElement && target.type === "text") return; // text boxes keep their own undo
  e.preventDefault();
  if (e.shiftKey) history.redo();
  else history.undo();
});

el.noteForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = el.noteText.value.trim(), keys = [...state.selected].sort();
  if (!text || !keys.length) return;
  notes.push({ id: noteId, text, color: NOTE_COLORS[noteId % NOTE_COLORS.length]!, keys });
  noteId++;
  el.noteText.value = "";
  update();
  commit(`Note: ${text}`);
});
const noteAt = (target: EventTarget | null) => {
  const row = (target as HTMLElement).closest<HTMLElement>(".note");
  return row ? notes.find((note) => note.id === Number(row.dataset.id)) : undefined;
};
el.notes.addEventListener("change", (e) => {
  const note = noteAt(e.target);
  if (!note) return;
  note.text = (e.target as HTMLInputElement).value.trim() || note.text;
  update();
  commit(`Note: ${note.text}`);
});
el.notes.addEventListener("click", (e) => {
  const note = noteAt(e.target), on = e.target as HTMLElement;
  if (!note) return;
  if (on.closest(".n-del")) {
    notes = notes.filter((other) => other !== note);
    focusNote(null);
    update();
    commit(`Deleted note: ${note.text}`);
  } else if (on.closest(".n-pick")) {
    select(note.keys.filter((key) => present.has(key))); // Count now reads what the note names
  }
});
el.notes.addEventListener("mouseover", (e) => focusNote(noteAt(e.target)?.keys ?? null));
el.notes.addEventListener("mouseleave", () => focusNote(null));

// ---------- project ----------

// A project is the whole history graph, and every state in it carries its count, layout and annotations.
const PROJECT = "combinatorics-demo2";
const closeMenu = () => { el.menu.open = false; };
document.addEventListener("pointerdown", (e) => { if (!el.menu.contains(e.target as Node)) closeMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

el.exportBtn.addEventListener("click", () => {
  closeMenu();
  const file = { app: PROJECT, version: 1, saved: new Date().toISOString(), history: history.data() };
  const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: "application/json" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: `counting-project-${file.saved.slice(0, 10)}.json` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
el.importBtn.addEventListener("click", () => { closeMenu(); el.importFile.click(); });
el.importFile.addEventListener("change", async () => {
  const picked = el.importFile.files?.[0];
  el.importFile.value = ""; // so choosing the same file again still fires
  if (!picked) return;
  let file: any = null;
  try { file = JSON.parse(await picked.text()); } catch {}
  if (file?.app !== PROJECT || !file.history) return alert(`${picked.name} is not a Counting Applet project.`);
  if (history.size() > 1 && !confirm("Are you sure? Importing replaces the current project, with its history and annotations.")) return;
  if (!history.replace(file.history)) alert(`${picked.name} could not be read. The current project is unchanged.`);
});
el.clearBtn.addEventListener("click", () => {
  closeMenu();
  if (!confirm("Are you sure? This clears the whole project: its history, its annotations, and the copy saved in this browser.")) return;
  noteId = ownId = 0;
  el.noteText.value = el.ownText.value = "";
  history.clear();
});

// A history that survived a refresh puts the page back where it was.
if (history.restored) restore(history.current());
else update();
if (!state.generated) el.ownText.focus();
