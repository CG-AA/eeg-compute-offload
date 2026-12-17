// The WebGL scene: instanced parts, motion, colour fields, picking, labels, scale bar, frame governor, probe.
// docs/plans/viewer.md 3.7, 4.4, 4.5. All geometry rules live in model.ts; this file only draws them.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { PartKind } from "../../contracts";
import { el, watchSize } from "../kit/dom";
import { formatNum, formatQty } from "../kit/format";
import { theme } from "../theme/theme";
import {
  bounds,
  buildSceneModel,
  motionCaption,
  motionScale,
  needsReframe,
  niceLength,
  partColours,
  PART_KINDS,
  poseNodes,
  referencePhases,
  regionCentroids,
  segmentMatrix,
  SIZES,
  viewHashOf,
} from "./model";
import type { SceneModel } from "./model";
import type { ColourField, Motion, SceneInput, SceneProbe, SceneView } from "./types";

type Shape = "cyl" | "box" | "sphere";

/** How one instance is placed. All shapes are drawn with segmentMatrix on unit geometry (axis +Y). */
type Item =
  | { t: "seg"; part: number; a: number; b: number; r: number; from: number; to: number }
  | { t: "box"; part: number; node: number; axis: number; along: number; side: number } // axis = node or -1
  | { t: "sphere"; part: number; node: number; r: number }
  | { t: "disc"; part: number; node: number; r: number; h: number };

interface Bucket {
  kind: PartKind;
  mesh: THREE.InstancedMesh;
  items: Item[];
}

const EMPTY_INPUT: SceneInput = { nodes: new Float32Array(0), parts: [], regions: [], populations: [], links: [] };
const Y_AXIS = [0, 1, 0] as const;

function itemsOf(model: SceneModel, input: SceneInput): Map<string, { kind: PartKind; shape: Shape; items: Item[] }> {
  const out = new Map<string, { kind: PartKind; shape: Shape; items: Item[] }>();
  const add = (kind: PartKind, shape: Shape, item: Item) => {
    const key = `${kind}:${shape}`;
    let b = out.get(key);
    if (!b) out.set(key, (b = { kind, shape, items: [] }));
    b.items.push(item);
  };
  for (const kind of PART_KINDS) {
    for (const s of model.segments[kind]) {
      if (kind === "damper") {
        const f = SIZES.damperBodyShare;
        add(kind, "cyl", { t: "seg", part: s.part, a: s.a, b: s.b, r: SIZES.damperBody, from: 0, to: f });
        add(kind, "cyl", { t: "seg", part: s.part, a: s.a, b: s.b, r: SIZES.damperRod, from: f, to: 1 });
      } else add(kind, "cyl", { t: "seg", part: s.part, a: s.a, b: s.b, r: s.radius, from: 0, to: 1 });
    }
    for (const p of model.points[kind]) {
      const part = input.parts[p.part];
      switch (kind) {
        case "mass":
        case "frame":
          add(kind, "box", { t: "box", part: p.part, node: p.node, axis: -1, along: p.size, side: p.size });
          break;
        case "follower":
          add(kind, "box", { t: "box", part: p.part, node: p.node, axis: part.nodes.length >= 2 ? part.nodes[1] : -1, along: SIZES.follower[0], side: SIZES.follower[1] });
          break;
        case "damper":
          add(kind, "cyl", { t: "disc", part: p.part, node: p.node, r: SIZES.damperBody, h: 0.012 });
          break;
        case "driver":
          add(kind, "cyl", { t: "disc", part: p.part, node: p.node, r: SIZES.driver, h: 0.014 });
          break;
        default:
          add(kind, "sphere", { t: "sphere", part: p.part, node: p.node, r: p.size });
      }
    }
  }
  return out;
}

function trimZeros(s: string): string {
  return s.replace(/\.0+(?=\s)/, "").replace(/(\.\d*?)0+(?=\s)/, "$1");
}

export function createSceneView(container: HTMLElement): SceneView {
  // ------------------------------------------------------------ DOM
  const root = el("div", { class: "sm-scene" });
  const canvas = el("canvas", { testid: "scene-canvas", tabindex: 0, "aria-label": "3D view of the machine. Drag to orbit, scroll to zoom." });
  const labelLayer = el("div", { class: "sm-scene-labels", "aria-hidden": "true" });
  const motionNote = el("div", { class: "sm-motion-note", testid: "scene-motion-note" });
  const scaleText = el("span", { class: "sm-scalebar-text" });
  const scaleBarLine = el("div", { class: "sm-scalebar-bar" });
  const scaleBar = el("div", { class: "sm-scalebar", testid: "scene-scalebar" }, [scaleText, scaleBarLine]);
  const foot = el("div", { class: "sm-scene-foot" }, [motionNote, scaleBar]);
  root.append(canvas, labelLayer, foot);
  container.append(root);

  // ------------------------------------------------------------ three.js
  let renderer: THREE.WebGLRenderer | null = null;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch (e) {
    root.append(el("div", { class: "sm-scene-fallback", text: `The 3D view needs WebGL, which this browser did not provide (${e instanceof Error ? e.message : String(e)}). Every other panel still works.` }));
  }
  let pixelRatio = Math.min(typeof devicePixelRatio === "number" ? devicePixelRatio : 1, 2);
  renderer?.setPixelRatio(pixelRatio);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(theme.sceneBackground);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.001, 100);
  camera.position.set(0.6, 0.5, 0.8);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a949c, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(1, 2, 1.4);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.5);
  fill.position.set(-1.2, 0.4, -0.8);
  scene.add(fill);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;
  controls.addEventListener("change", () => requestRender());

  const geom: Record<Shape, THREE.BufferGeometry> = {
    cyl: new THREE.CylinderGeometry(1, 1, 1, 14, 1),
    box: new THREE.BoxGeometry(1, 1, 1),
    sphere: new THREE.SphereGeometry(0.5, 16, 12),
  };
  const coneGeom = new THREE.ConeGeometry(1, 1, 12);
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.15 });
  const partsGroup = new THREE.Group();
  const pathGroup = new THREE.Group();
  scene.add(partsGroup, pathGroup);
  let grid: THREE.GridHelper | null = null;

  // ------------------------------------------------------------ state
  let input: SceneInput = EMPTY_INPUT;
  let model: SceneModel = buildSceneModel(EMPTY_INPUT);
  let buckets: Bucket[] = [];
  let pose: Float32Array = new Float32Array(0);
  let motion: Motion = { kind: "none" };
  let field: ColourField | null = null;
  let exaggeration = 1;
  let scale = 0;
  let playing = true;
  let cps = 1;
  let animTime = 0;
  let frame = 0;
  let show = { frame: true, signalPaths: true, labels: true };
  let selected: string | null = null;
  let interactive = true;
  let colours: Float32Array = new Float32Array(0);
  let viewHash = "";
  let hashDirty = true;
  let labels: HTMLElement[] = [];
  const selectCbs: ((id: string | null) => void)[] = [];
  const hoverCbs: ((id: string | null, x: number, y: number) => void)[] = [];

  // signal paths
  let exLines: THREE.LineSegments | null = null;
  let inLines: THREE.LineSegments | null = null;
  let cones: THREE.InstancedMesh | null = null;

  // governor
  const frameTimes: number[] = [];
  let frameMsAvg = 0;
  let skip = 1;
  let tick = 0;
  let raf = 0;
  let dirty = true;
  let lastTs = -1;
  let disposed = false;

  const tmp = new Float32Array(16);
  const pa = [0, 0, 0];
  const pb = [0, 0, 0];

  // ------------------------------------------------------------ helpers
  function phaseValue(): number {
    if (motion.kind === "phasor") return 2 * Math.PI * cps * animTime;
    if (motion.kind === "frames") return motion.count * (((animTime * cps) / 4) % 1);
    return 0;
  }

  function node(i: number, out: number[]): number[] {
    out[0] = pose[3 * i];
    out[1] = pose[3 * i + 1];
    out[2] = pose[3 * i + 2];
    return out;
  }

  function placeItem(it: Item, out: Float32Array): void {
    switch (it.t) {
      case "seg": {
        node(it.a, pa);
        node(it.b, pb);
        const ax = pa[0] + (pb[0] - pa[0]) * it.from;
        const ay = pa[1] + (pb[1] - pa[1]) * it.from;
        const az = pa[2] + (pb[2] - pa[2]) * it.from;
        const bx = pa[0] + (pb[0] - pa[0]) * it.to;
        const by = pa[1] + (pb[1] - pa[1]) * it.to;
        const bz = pa[2] + (pb[2] - pa[2]) * it.to;
        segmentMatrix([ax, ay, az], [bx, by, bz], it.r, out);
        return;
      }
      case "box": {
        node(it.node, pa);
        let d: readonly number[] = Y_AXIS;
        if (it.axis >= 0) {
          node(it.axis, pb);
          const L = Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
          if (L > 1e-9) d = [(pb[0] - pa[0]) / L, (pb[1] - pa[1]) / L, (pb[2] - pa[2]) / L];
        }
        const h = it.along / 2;
        segmentMatrix([pa[0] - d[0] * h, pa[1] - d[1] * h, pa[2] - d[2] * h], [pa[0] + d[0] * h, pa[1] + d[1] * h, pa[2] + d[2] * h], it.side, out);
        return;
      }
      case "sphere":
        node(it.node, pa);
        segmentMatrix([pa[0], pa[1] - it.r, pa[2]], [pa[0], pa[1] + it.r, pa[2]], 2 * it.r, out);
        return;
      case "disc":
        node(it.node, pa);
        segmentMatrix([pa[0], pa[1] - it.h / 2, pa[2]], [pa[0], pa[1] + it.h / 2, pa[2]], it.r, out);
        return;
    }
  }

  function disposeObject(o: THREE.Object3D): void {
    o.removeFromParent();
    if (o instanceof THREE.InstancedMesh) o.dispose();
    if (o instanceof THREE.LineSegments) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }

  function rebuild(): void {
    for (const b of buckets) disposeObject(b.mesh);
    buckets = [];
    for (const o of [exLines, inLines, cones]) if (o) disposeObject(o);
    exLines = inLines = cones = null;
    if (grid) {
      grid.removeFromParent();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      grid = null;
    }

    model = buildSceneModel(input);
    pose = new Float32Array(input.nodes.length);
    for (const [, b] of itemsOf(model, input)) {
      const mesh = new THREE.InstancedMesh(geom[b.shape], material, b.items.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      mesh.frustumCulled = false;
      mesh.userData.bucket = buckets.length;
      partsGroup.add(mesh);
      buckets.push({ kind: b.kind, mesh, items: b.items });
    }

    // signal paths: one line pair per path, dashed when inhibitory, with a cone at the follower end
    const ex = model.signalPaths.filter((s) => s.sign > 0).length;
    const inh = model.signalPaths.length - ex;
    if (ex > 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(ex * 6), 3));
      exLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: theme.linkSign.excitatory }));
      exLines.frustumCulled = false;
      pathGroup.add(exLines);
    }
    if (inh > 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(inh * 6), 3));
      inLines = new THREE.LineSegments(g, new THREE.LineDashedMaterial({ color: theme.linkSign.inhibitory, dashSize: 0.006, gapSize: 0.004 }));
      inLines.frustumCulled = false;
      pathGroup.add(inLines);
    }
    if (model.signalPaths.length > 0) {
      cones = new THREE.InstancedMesh(coneGeom, material, model.signalPaths.length);
      cones.frustumCulled = false;
      const ce = new THREE.Color(theme.linkSign.excitatory);
      const ci = new THREE.Color(theme.linkSign.inhibitory);
      model.signalPaths.forEach((s, i) => cones!.setColorAt(i, s.sign > 0 ? ce : ci));
      if (cones.instanceColor) cones.instanceColor.needsUpdate = true;
      pathGroup.add(cones);
    }

    // ground grid under the lowest node
    const bb = bounds(input.nodes);
    const size = Math.max(0.1, niceLength(Math.max(bb.diag, 0.05) * 1.6) * 2);
    grid = new THREE.GridHelper(size, 20, theme.axis, theme.grid);
    grid.position.set(bb.centre[0], bb.min[1] - 0.002, bb.centre[2]);
    scene.add(grid);

    // region labels
    for (const l of labels) l.remove();
    labels = input.regions.map((name, r) => el("div", { class: "sm-scene-label", text: `${r + 1} ${name}` }));
    labelLayer.append(...labels);

    applyColours();
    applyShow();
  }

  function applyColours(): void {
    colours = partColours(input, field, selected);
    const c = new THREE.Color();
    for (const b of buckets) {
      b.items.forEach((it, i) => {
        c.setRGB(colours[3 * it.part], colours[3 * it.part + 1], colours[3 * it.part + 2], THREE.SRGBColorSpace);
        b.mesh.setColorAt(i, c);
      });
      if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
    }
    hashDirty = true;
    requestRender();
  }

  function applyShow(): void {
    for (const b of buckets) b.mesh.visible = b.kind !== "frame" || show.frame;
    pathGroup.visible = show.signalPaths;
    labelLayer.style.display = show.labels ? "" : "none";
    hashDirty = true;
    requestRender();
  }

  function updateScale(): void {
    scale = motionScale(model.diag, motion, exaggeration);
    motionNote.textContent = motionCaption(
      motion,
      scale,
      (s) => formatNum(Math.round(s)),
      (m) => formatQty(m, "m"),
    );
    hashDirty = true;
  }

  function updateGeometry(): void {
    poseNodes(input.nodes, motion, phaseValue(), scale, pose);
    for (const b of buckets) {
      const arr = b.mesh.instanceMatrix.array as Float32Array;
      b.items.forEach((it, i) => {
        placeItem(it, tmp);
        arr.set(tmp, 16 * i);
      });
      b.mesh.instanceMatrix.needsUpdate = true;
      b.mesh.boundingSphere = null;
    }
    if (model.signalPaths.length > 0) {
      const exArr = exLines ? (exLines.geometry.getAttribute("position").array as Float32Array) : null;
      const inArr = inLines ? (inLines.geometry.getAttribute("position").array as Float32Array) : null;
      let ie = 0;
      let ii = 0;
      model.signalPaths.forEach((s, k) => {
        node(s.from, pa);
        node(s.to, pb);
        const arr = s.sign > 0 ? exArr : inArr;
        const o = s.sign > 0 ? ie++ * 6 : ii++ * 6;
        if (arr) {
          arr[o] = pa[0];
          arr[o + 1] = pa[1];
          arr[o + 2] = pa[2];
          arr[o + 3] = pb[0];
          arr[o + 4] = pb[1];
          arr[o + 5] = pb[2];
        }
        if (cones) {
          const L = Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
          const h = Math.min(0.012, L * 0.5);
          const f = L > 0 ? h / L : 0;
          segmentMatrix([pb[0] - (pb[0] - pa[0]) * f, pb[1] - (pb[1] - pa[1]) * f, pb[2] - (pb[2] - pa[2]) * f], pb, 0.0035, tmp);
          (cones.instanceMatrix.array as Float32Array).set(tmp, 16 * k);
        }
      });
      if (exLines) exLines.geometry.getAttribute("position").needsUpdate = true;
      if (inLines) {
        inLines.geometry.getAttribute("position").needsUpdate = true;
        inLines.computeLineDistances();
      }
      if (cones) cones.instanceMatrix.needsUpdate = true;
    }
  }

  const proj = new THREE.Vector3();
  function updateLabels(w: number, h: number): void {
    if (!show.labels || labels.length === 0) return;
    const cents = regionCentroids(input, pose);
    cents.forEach((c, r) => {
      const l = labels[r];
      if (!l) return;
      if (!Number.isFinite(c[0])) {
        l.style.display = "none";
        return;
      }
      proj.set(c[0], c[1] + 0.05, c[2]).project(camera);
      const visible = proj.z < 1 && Math.abs(proj.x) <= 1.1 && Math.abs(proj.y) <= 1.1;
      l.style.display = visible ? "" : "none";
      l.style.left = `${((proj.x + 1) / 2) * w}px`;
      l.style.top = `${((1 - proj.y) / 2) * h}px`;
    });
  }

  function updateScaleBar(h: number): void {
    const dist = camera.position.distanceTo(controls.target);
    const worldPerPx = (2 * dist * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, h);
    const len = niceLength(worldPerPx * 110);
    if (!(len > 0)) return;
    scaleBarLine.style.width = `${Math.round(len / worldPerPx)}px`;
    scaleText.textContent = trimZeros(formatQty(len, "m"));
  }

  function renderNow(): void {
    const w = root.clientWidth;
    const h = root.clientHeight;
    const t0 = performance.now();
    updateGeometry();
    if (renderer && w > 0 && h > 0) renderer.render(scene, camera);
    updateLabels(w, h);
    updateScaleBar(h);
    const ms = performance.now() - t0;
    frameTimes.push(ms);
    if (frameTimes.length > 30) frameTimes.shift();
    frameMsAvg = frameTimes.reduce((s, x) => s + x, 0) / frameTimes.length;
    // Frame governor (section 4.5): keep the main thread free for worker messages on slow GPUs.
    if (frameTimes.length >= 10) {
      if (frameMsAvg > 14 && pixelRatio !== 1 && renderer) {
        pixelRatio = 1;
        renderer.setPixelRatio(1);
        resize();
      }
      skip = frameMsAvg > 40 ? 4 : frameMsAvg > 20 ? 2 : 1;
    }
  }

  function animating(): boolean {
    return playing && motion.kind !== "none" && scale !== 0;
  }

  function loop(ts: number): void {
    raf = 0;
    if (disposed) return;
    const dt = lastTs < 0 ? 0 : Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;
    if (animating()) {
      animTime += dt;
      dirty = true;
    }
    tick++;
    if (dirty && tick % skip === 0) {
      dirty = false;
      if (animating()) frame++;
      renderNow();
    }
    if (animating() || dirty) raf = requestAnimationFrame(loop);
    else lastTs = -1;
  }

  function requestRender(): void {
    dirty = true;
    if (!raf && !disposed && typeof requestAnimationFrame === "function") raf = requestAnimationFrame(loop);
  }

  function resize(): void {
    const w = root.clientWidth;
    const h = root.clientHeight;
    if (w <= 0 || h <= 0) return;
    renderer?.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    requestRender();
  }

  /** Rest positions the camera was last framed on (a copy). */
  let framedNodes: Float32Array | null = null;

  function resetCamera(): void {
    framedNodes = Float32Array.from(input.nodes);
    const bb = bounds(input.nodes);
    const radius = Math.max(bb.diag / 2, 0.05);
    const fov = (camera.fov * Math.PI) / 180;
    const fitH = radius / Math.sin(fov / 2);
    const fitW = radius / Math.sin(Math.atan(Math.tan(fov / 2) * Math.max(0.3, camera.aspect)));
    const dist = 1.08 * Math.max(fitH, fitW);
    const dir = new THREE.Vector3(0.9, 0.75, 1.25).normalize();
    controls.target.set(bb.centre[0], bb.centre[1], bb.centre[2]);
    camera.position.set(bb.centre[0] + dir.x * dist, bb.centre[1] + dir.y * dist, bb.centre[2] + dir.z * dist);
    camera.near = dist / 200;
    camera.far = dist * 20;
    camera.updateProjectionMatrix();
    controls.update();
    requestRender();
  }

  // ------------------------------------------------------------ picking
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pick(clientX: number, clientY: number): string | null {
    const r = canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const meshes = buckets.filter((b) => b.mesh.visible).map((b) => b.mesh);
    for (const m of meshes) if (!m.boundingSphere) m.computeBoundingSphere();
    const hits = raycaster.intersectObjects(meshes, false);
    for (const h of hits) {
      const b = buckets[(h.object as THREE.InstancedMesh).userData.bucket as number];
      if (b && h.instanceId !== undefined) return input.parts[b.items[h.instanceId].part]?.id ?? null;
    }
    return null;
  }

  let downX = 0;
  let downY = 0;
  let hoverEvent: PointerEvent | null = null;
  let hoverRaf = 0;
  const onDown = (e: PointerEvent) => {
    downX = e.clientX;
    downY = e.clientY;
  };
  const onUp = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4 || selectCbs.length === 0) return;
    const id = pick(e.clientX, e.clientY);
    for (const cb of selectCbs) cb(id);
  };
  const onMove = (e: PointerEvent) => {
    if (hoverCbs.length === 0 || e.buttons !== 0) return;
    hoverEvent = e;
    if (!hoverRaf)
      hoverRaf = requestAnimationFrame(() => {
        hoverRaf = 0;
        const ev = hoverEvent;
        if (!ev) return;
        const id = pick(ev.clientX, ev.clientY);
        for (const cb of hoverCbs) cb(id, ev.clientX, ev.clientY);
      });
  };
  const onLeave = (e: PointerEvent) => {
    hoverEvent = null;
    for (const cb of hoverCbs) cb(null, e.clientX, e.clientY);
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);

  const stopWatch = watchSize(root, () => resize());
  resize();
  updateScale();

  // ------------------------------------------------------------ API
  const view: SceneView = {
    setInput(next) {
      // re-frame when the node count changes or the machine's size or place changes a lot (the real machine
      // rescales its whole geometry with the stick size); small changes keep the user's orbit
      const resetCam = needsReframe(framedNodes, next.nodes);
      input = next;
      rebuild();
      updateScale();
      if (resetCam) resetCamera();
      requestRender();
    },
    setMotion(m) {
      motion = m;
      updateScale();
      requestRender();
    },
    setColour(f) {
      field = f;
      applyColours();
    },
    setExaggeration(e) {
      exaggeration = Number.isFinite(e) ? e : 0;
      updateScale();
      requestRender();
    },
    setPlayback(p) {
      playing = p.playing;
      cps = p.cyclesPerSecond;
      requestRender();
    },
    setShow(s) {
      show = { ...s };
      applyShow();
    },
    setSelection(id) {
      selected = id;
      applyColours();
    },
    setInteractive(on) {
      if (on === interactive) return;
      interactive = on;
      controls.enabled = on;
      if (on) controls.connect(canvas);
      else controls.disconnect();
    },
    onSelect(cb) {
      selectCbs.push(cb);
    },
    onHover(cb) {
      hoverCbs.push(cb);
    },
    resetCamera,
    resize,
    probe(): SceneProbe {
      if (hashDirty) {
        const [p0, p1] = referencePhases(motion);
        const a = poseNodes(input.nodes, motion, p0, scale, new Float32Array(input.nodes.length));
        const b = poseNodes(input.nodes, motion, p1, scale, new Float32Array(input.nodes.length));
        viewHash = viewHashOf({
          motionLabel: motion.kind === "none" ? "none" : motion.label,
          exaggeration,
          show,
          colourLabel: field ? field.label : "kind",
          colours,
          poseA: a,
          poseB: b,
        });
        hashDirty = false;
      }
      const instances = {} as Record<PartKind, number>;
      for (const k of PART_KINDS) instances[k] = 0;
      for (const b of buckets) instances[b.kind] += b.items.length;
      return {
        nodes: Math.floor(input.nodes.length / 3),
        parts: input.parts.length,
        instances,
        motion: motion.kind === "none" ? "none" : motion.label,
        exaggeration,
        motionScale: scale,
        colourLabel: field ? field.label : "kind",
        viewHash,
        playing,
        frame,
        cyclesPerSecond: cps,
        frameMsAvg,
        pixelRatio,
      };
    },
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      if (hoverRaf) cancelAnimationFrame(hoverRaf);
      stopWatch();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      controls.dispose();
      for (const b of buckets) disposeObject(b.mesh);
      for (const o of [exLines, inLines, cones]) if (o) disposeObject(o);
      if (grid) {
        grid.geometry.dispose();
        (grid.material as THREE.Material).dispose();
      }
      for (const g of Object.values(geom)) g.dispose();
      coneGeom.dispose();
      material.dispose();
      renderer?.dispose();
      root.remove();
    },
  };
  return view;
}
