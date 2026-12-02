// Every slot gets its own axis, so an arrangement is a point in space.
// Drag the background to rotate. Drag an arrangement to pull it off its lattice point.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { wornNotes, type GridNote } from "./grid.ts";

export type LatticeInput = {
  n: number;
  r: number;                 // 1, 2, or 3
  items: string[];
  points: number[][];        // the arrangements that survive the current rules
  selected: Set<string>;     // the selection, by index tuple
  notes: GridNote[];         // annotations. A point wears the same color its tile wears in the list.
  textScale: number;         // 1 = default label size
  time: number;              // how many arrangements have been counted, in dictionary order
};

const VIEW_3D = new THREE.Vector3(0.75, 0.55, 1).normalize();
const VIEW_FLAT = new THREE.Vector3(0, 0, 1);

export type LatticeLayout = [string, [number, number, number]][];

export function createLattice(host: HTMLElement, onToggle: (key: string) => void, onMove: (key: string) => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableZoom = false; // zoom and pan could push points off screen
  controls.enablePan = false;

  let content = new THREE.Group();
  scene.add(content);
  let sprites: THREE.Sprite[] = [];
  let radius = 1;
  let selected = new Set<string>();
  // Arrangements the student dragged away from their lattice point, by index tuple.
  const moved = new Map<string, THREE.Vector3>();
  let held: THREE.Sprite | null = null;
  let dir = VIEW_3D.clone();
  let shown = Infinity;
  let hot: Set<string> | null = null; // the annotation being pointed at in the side panel
  let colors = { ink: "#000", n: "#00f", r: "#f60", count: "#80f", total: "#080", ghost: "#ccc" };

  const render = () => renderer.render(scene, camera);
  controls.addEventListener("change", () => { dir.copy(camera.position).normalize(); render(); });

  // The frustum always contains the whole lattice, from any angle.
  function frame() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    const aspect = w / h;
    const halfH = aspect >= 1 ? radius : radius / aspect;
    camera.top = halfH; camera.bottom = -halfH;
    camera.left = -halfH * aspect; camera.right = halfH * aspect;
    camera.position.copy(dir).multiplyScalar(radius * 4);
    camera.near = 0.1; camera.far = radius * 8;
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    render();
  }

  // Labels are white text on a transparent canvas, tinted by the material.
  const textures = new Map<string, { tex: THREE.Texture; aspect: number }>();
  function label(text: string, color: string, height: number): THREE.Sprite {
    let t = textures.get(text);
    if (!t) {
      const c = document.createElement("canvas");
      const g = c.getContext("2d")!;
      const font = `600 56px ${getComputedStyle(document.body).fontFamily}`;
      g.font = font;
      c.width = Math.ceil(g.measureText(text).width) + 16;
      c.height = 72;
      g.font = font;
      g.fillStyle = "#fff";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(text, c.width / 2, c.height / 2);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      t = { tex, aspect: c.width / c.height };
      textures.set(text, t);
    }
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t.tex, color, depthTest: false, transparent: true }));
    s.scale.set(height * t.aspect, height, 1);
    return s;
  }

  function update(input: LatticeInput) {
    const { n, r, items, points, textScale } = input;
    const css = getComputedStyle(document.documentElement);
    const v = (name: string) => css.getPropertyValue(name).trim();
    colors = { ink: v("--ink"), n: v("--n"), r: v("--r"), count: v("--count"), total: v("--total"), ghost: v("--muted") };

    held = null; // the sprite under the pointer is about to be rebuilt
    controls.enabled = true;
    scene.remove(content);
    content.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
    if (textures.size > 3000) { for (const t of textures.values()) t.tex.dispose(); textures.clear(); }
    content = new THREE.Group();
    scene.add(content);

    // Slot 1 runs right, slot 2 runs down, slot 3 runs away from you.
    const c = (n - 1) / 2;
    const at = (a: number[]) => new THREE.Vector3(
      (a[0] ?? c) - c,
      r > 1 ? -((a[1] ?? c) - c) : 0,
      r > 2 ? -((a[2] ?? c) - c) : 0,
    );
    const size = 0.22 * textScale;

    // Ghost dots mark every position in the full n^r lattice, including the ones the rules removed.
    const ghost: number[] = [];
    const idx = [0, 0, 0];
    for (idx[0] = 0; idx[0] < n; idx[0]++)
      for (idx[1] = 0; idx[1] < (r > 1 ? n : 1); idx[1]++)
        for (idx[2] = 0; idx[2] < (r > 2 ? n : 1); idx[2]++)
          ghost.push(...at(idx).toArray());
    const ghostGeo = new THREE.BufferGeometry();
    ghostGeo.setAttribute("position", new THREE.Float32BufferAttribute(ghost, 3));
    content.add(new THREE.Points(ghostGeo,
      new THREE.PointsMaterial({ color: colors.ghost, size: 4, sizeAttenuation: false, transparent: true, opacity: 0.6 })));

    const worn = wornNotes(input.notes);
    sprites = points.map((a, i) => {
      const key = a.join(",");
      const s = label(a.map((k) => items[k]).join(", "), selected.has(key) ? colors.count : colors.ink, size);
      s.position.copy(moved.get(key) ?? at(a));
      s.userData.i = i;
      s.userData.key = key;
      s.renderOrder = 1;
      // A noted arrangement sits on a plate of its note's color. The plate is the label's child, so it follows a drag.
      const note = worn.get(key);
      if (note) {
        const plate = new THREE.Sprite(new THREE.SpriteMaterial({ color: note.color, depthTest: false, transparent: true }));
        plate.renderOrder = 0.5;
        s.add(plate);
        s.userData.plate = plate;
      }
      content.add(s);
      return s;
    });

    // One axis per slot, in the r color. Ticks name the items, in the n color.
    const off = -0.9;
    const corner = [off, off, off];
    for (let d = 0; d < r; d++) {
      const end = [...corner]; end[d] = n - 1 + 0.5;
      const geo = new THREE.BufferGeometry().setFromPoints([at(corner), at(end)]);
      content.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: colors.r })));
      const name = label(`slot ${d + 1}`, colors.r, 0.3);
      const tip = [...corner]; tip[d] = n - 1 + 1.1;
      name.position.copy(at(tip));
      content.add(name);
      for (let i = 0; i < n; i++) {
        const p = [off - 0.4, off - 0.4, off - 0.4]; p[d] = i; // just outside the axis line
        const tick = label(items[i]!, colors.n, 0.26);
        tick.position.copy(at(p));
        content.add(tick);
      }
    }

    radius = Math.sqrt(r) * (c + 1.3) + 0.6;
    paint();
    frame();
  }

  // Only the arrangements counted so far are there. While counting, the newest one is marked.
  function paint() {
    sprites.forEach((s, i) => {
      s.visible = i < shown;
      const newest = i === shown - 1 && shown < sprites.length;
      s.material.color.set(selected.has(s.userData.key) ? colors.count : newest ? colors.total : colors.ink);
      const dim = hot !== null && !hot.has(s.userData.key);
      s.material.opacity = dim ? 0.2 : 1;
      if (s.userData.plate) s.userData.plate.material.opacity = dim ? 0.08 : 0.38;
    });
  }

  function setView(flat: boolean) {
    const from = dir.clone(), to = flat ? VIEW_FLAT : VIEW_3D;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min((now - t0) / 450, 1);
      const e = t * t * (3 - 2 * t);
      dir.copy(from).lerp(to, e).normalize();
      frame();
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // A press on an arrangement grabs it. A press on the background is left to OrbitControls.
  // Either way, a press that never moved is a click, and a click counts the arrangement.
  const canvas = renderer.domElement;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane();
  const normal = new THREE.Vector3();
  const hit = new THREE.Vector3();
  const grip = new THREE.Vector3(); // from the grabbed point to the sprite's center
  let down = { x: 0, y: 0 };
  let dragging = false;

  function aim(e: PointerEvent) {
    const box = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  }
  const pick = (e: PointerEvent) => {
    aim(e);
    return (raycaster.intersectObjects(sprites.filter((s) => s.visible), false)[0]?.object as THREE.Sprite | undefined) ?? null;
  };

  // Capture phase, so OrbitControls sees enabled = false before it starts a rotation.
  canvas.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY };
    dragging = false;
    held = pick(e);
    if (!held) return;
    controls.enabled = false;
    canvas.setPointerCapture(e.pointerId);
    // The sprite slides in the plane that faces the camera, so it stays under the pointer.
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(normal), held.position);
    grip.copy(held.position);
    if (raycaster.ray.intersectPlane(plane, hit)) grip.sub(hit); else grip.set(0, 0, 0);
  }, { capture: true });

  canvas.addEventListener("pointermove", (e) => {
    if (!held) {
      if (!e.buttons) host.style.cursor = pick(e) ? "move" : "";
      return;
    }
    if (!dragging && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 4) return;
    dragging = true;
    aim(e);
    if (!raycaster.ray.intersectPlane(plane, hit)) return;
    // Clamped to the framed sphere, so a dragged arrangement stays on screen from any angle.
    held.position.copy(hit).add(grip).clampLength(0, radius - 0.5);
    moved.set(held.userData.key, held.position.clone());
    render();
  });

  const release = (e: PointerEvent) => {
    const s = held;
    held = null;
    controls.enabled = true;
    if (s && dragging) onMove(s.userData.key);
    if (!s || dragging || e.type === "pointercancel") return;
    onToggle(s.userData.key);
    paint();
    render();
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);

  return {
    update(input: LatticeInput) { selected = input.selected; shown = input.time; update(input); },
    setTime(t: number) { shown = t; paint(); render(); },
    setView,
    focus(keys: string[] | null) { hot = keys && new Set(keys); paint(); render(); },
    resetLayout() { moved.clear(); }, // takes effect on the next update
    getLayout(): LatticeLayout { return [...moved].map(([key, p]) => [key, [p.x, p.y, p.z]]); },
    setLayout(layout: LatticeLayout) {
      moved.clear();
      for (const [key, p] of layout) moved.set(key, new THREE.Vector3(...p));
    },
    resize: frame,
  };
}
