// History as a graph, not a stack. Undo walks back to a parent. A change made after undoing
// starts a new branch, and the old one stays. Reaching a state that already exists somewhere else
// draws an edge to it instead of duplicating it, which is what makes this a DAG and not just a tree.
// Every node is one click away.

type Node<S> = {
  id: number;
  parents: number[];   // the first is the one Undo goes back to
  children: number[];
  redo: number;        // the child Redo goes forward to, or -1
  label: string;
  kind: string;        // actions of the same kind in a row fold into one node
  snap: S;
  key: string;
  lane: number;
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const ROW = 26;

// With a `storageKey` the whole graph is kept in localStorage, so a refresh picks up where you left off.
// `revive` checks a snapshot that came from storage or from a file, and brings an old one up to date.
// It returns null for one it cannot use, and then nothing is loaded.
export function createHistory<S>(
  host: HTMLElement, first: S, apply: (snap: S) => void,
  onMove: (canUndo: boolean, canRedo: boolean) => void, storageKey?: string,
  revive: (snap: unknown) => S | null = (snap) => snap as S,
) {
  const keyOf = (snap: S) => JSON.stringify(snap);
  const fresh = (): Node<S>[] => [
    { id: 0, parents: [], children: [], redo: -1, label: "Start", kind: "", snap: first, key: keyOf(first), lane: 0 },
  ];
  let nodes = fresh();
  let cur = 0;
  let lanes = 1;

  // The whole graph as plain data, for storage or for a file.
  // `key` is the snapshot again as a string. Leave it out and rebuild it on load.
  const data = () => ({ cur, nodes: nodes.map(({ key, ...rest }) => rest) });

  // Takes what `data` gave, from storage or from a file. Either can hold anything at all,
  // so the graph is replaced only if every part of it checks out.
  function load(saved: any): boolean {
    try {
      const inRange = (k: unknown) => Number.isInteger(k) && (k as number) >= 0 && (k as number) < saved.nodes.length;
      const sound = saved && Array.isArray(saved.nodes) && saved.nodes.length > 0 && inRange(saved.cur) &&
        saved.nodes.every((n: Node<S>, i: number) =>
          n && n.id === i && typeof n.label === "string" && Array.isArray(n.parents) && Array.isArray(n.children) &&
          n.parents.every(inRange) && n.children.every(inRange) && (n.redo === -1 || inRange(n.redo)) && n.snap != null);
      if (!sound) return false;
      const loaded: Node<S>[] = [];
      for (const n of saved.nodes as Node<S>[]) {
        const snap = revive(n.snap);
        if (snap == null) return false;
        loaded.push({
          id: n.id, parents: [...n.parents], children: [...n.children], redo: n.redo, label: n.label,
          kind: typeof n.kind === "string" ? n.kind : "", snap, key: keyOf(snap),
          lane: Number.isInteger(n.lane) && n.lane >= 0 ? n.lane : 0,
        });
      }
      nodes = loaded;
      cur = saved.cur;
      lanes = Math.max(1, ...nodes.map((n) => n.lane + 1));
      return true;
    } catch {
      return false;
    }
  }

  // Storage can be missing, full, or hold something written by an older version. None of that should stop the page.
  let restored = false;
  if (storageKey) {
    try { restored = load(JSON.parse(localStorage.getItem(storageKey) ?? "null")); } catch {}
  }
  function save() {
    if (!storageKey) return;
    try { localStorage.setItem(storageKey, JSON.stringify(data())); } catch {}
  }

  const ancestors = (id: number) => {
    const seen = new Set<number>();
    const todo = [...nodes[id]!.parents];
    while (todo.length) {
      const k = todo.pop()!;
      if (seen.has(k)) continue;
      seen.add(k);
      todo.push(...nodes[k]!.parents);
    }
    return seen;
  };

  // Record the state the page is in now, as the result of the action `label`.
  function commit(label: string, snap: S, kind = "") {
    const here = nodes[cur]!;
    const key = keyOf(snap);
    if (key === here.key) return;

    // Back at a state we have seen: go there. If it lies behind us this is the same as undoing.
    // Otherwise two branches have met, and an edge records how we got across.
    const same = nodes.find((n) => n.key === key);
    if (same) {
      if (!ancestors(cur).has(same.id)) {
        if (!here.children.includes(same.id)) { here.children.push(same.id); same.parents.push(cur); }
        here.redo = same.id;
      }
      cur = same.id;
    } else if (kind && here.kind === kind && here.children.length === 0 && here.parents.length === 1) {
      Object.assign(here, { label, snap, key }); // counting twenty tiles is one step, not twenty
    } else {
      // The first child continues its parent's lane. Every later child is a branch, with a lane of its own.
      const lane = here.children.length === 0 ? here.lane : lanes++;
      nodes.push({ id: nodes.length, parents: [cur], children: [], redo: -1, label, kind, snap, key, lane });
      here.children.push(nodes.length - 1);
      here.redo = nodes.length - 1;
      cur = nodes.length - 1;
    }
    render();
  }

  function go(id: number) {
    if (id === cur || !nodes[id]) return;
    cur = id;
    apply(nodes[id]!.snap);
    render();
  }
  const canUndo = () => nodes[cur]!.parents.length > 0;
  const canRedo = () => nodes[cur]!.redo >= 0;
  function undo() {
    if (!canUndo()) return;
    const parent = nodes[cur]!.parents[0]!;
    nodes[parent]!.redo = cur; // Redo retraces the way we came
    go(parent);
  }
  function redo() {
    if (canRedo()) go(nodes[cur]!.redo);
  }

  function render() {
    const step = Math.min(12, 84 / lanes);
    const xOf = (lane: number) => 12 + lane * step;
    const yOf = (id: number) => id * ROW + ROW / 2;
    const gutter = xOf(lanes - 1) + 14; // the graph's width. Labels start beside their own dot, so a branch reads as indented.

    // The trail: how Undo would walk from here back to the start.
    const trail = new Set<number>([cur]);
    for (let k = cur; nodes[k]!.parents.length; ) { k = nodes[k]!.parents[0]!; trail.add(k); }

    let edges = "", dots = "", rows = "";
    for (const nd of nodes) {
      const x = xOf(nd.lane), y = yOf(nd.id);
      nd.parents.forEach((pid, j) => {
        const p = nodes[pid]!, px = xOf(p.lane), py = yOf(pid);
        const on = j === 0 && trail.has(nd.id) && trail.has(pid);
        const d = j > 0 || y < py
          ? `M${px} ${py} Q${Math.max(px, x) + 14} ${(py + y) / 2} ${x} ${y}`   // two branches meeting
          : px === x ? `M${px} ${py} L${x} ${y}`
          : `M${px} ${py} L${x} ${py + ROW * 0.8} L${x} ${y}`;                    // a branch splitting off
        edges += `<path d="${d}" class="${on ? "on" : ""}${j > 0 || y < py ? " met" : ""}"/>`;
      });
      dots += `<circle cx="${x}" cy="${y}" r="${nd.id === cur ? 5.5 : 4}" class="${nd.id === cur ? "cur" : trail.has(nd.id) ? "on" : ""}"/>`;
      rows += `<button class="h-row${nd.id === cur ? " cur" : trail.has(nd.id) ? " on" : ""}" data-id="${nd.id}" style="padding-left:${x + 14}px"` +
        ` title="${nd.id === cur ? "You are here" : "Go back to this state"}">${esc(nd.label)}</button>`;
    }
    host.innerHTML =
      `<svg width="${gutter}" height="${nodes.length * ROW}">${edges}${dots}</svg>${rows}`;
    host.querySelector(".h-row.cur")?.scrollIntoView({ block: "nearest" });
    onMove(canUndo(), canRedo());
    save();
  }

  host.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".h-row");
    if (row) go(Number(row.dataset.id));
  });

  // Replace the whole graph with one from a file. False, and nothing changes, if the file is no good.
  function replace(saved: unknown): boolean {
    if (!load(saved)) return false;
    apply(nodes[cur]!.snap);
    render();
    return true;
  }

  // Forget everything: back to the first state, with nothing kept in storage.
  function clear() {
    nodes = fresh();
    cur = 0;
    lanes = 1;
    apply(first);
    render();
    if (storageKey) try { localStorage.removeItem(storageKey); } catch {}
  }

  render();
  return {
    commit, undo, redo, canUndo, canRedo, go, restored, current: () => nodes[cur]!.snap,
    data, replace, clear, size: () => nodes.length,
  };
}
