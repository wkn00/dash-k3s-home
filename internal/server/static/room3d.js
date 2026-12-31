// The 3D view: the cluster on a stone deck beside a mountain lake. Machines
// that are on stand open with their readings on their own screens, each pod
// is a light set into the deck in front of the machine it runs on, and glass
// fibres carry pulses to the switch, faster on a busier machine. Machines
// that are off for a planned shutdown sleep in the rack behind; when one
// comes back it lifts out, takes its place and opens.
//
// room3d-logic.js  where things go and what the readings mean (no WebGL)
// room3d-world.js  sky, mountains, lake, deck, light
// room3d-models.js the machines, their screens and the deck furniture
//
// Cluster-supplied strings (node, pod and namespace names) only ever reach
// the page through textContent or a canvas fillText, never innerHTML.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { modelFor, nodeIndicators, podsByNode, roomAlert, layoutStage, cpuHistory, STAGE_PITCH, STAGE_RISE, STAGE_GAP, RACK_PITCH, RACK_ROW, RACK_GAP } from "./room3d-logic.js";
import { buildWorld } from "./room3d-world.js";
import { BUILDERS, buildSwitch, buildRack, buildStep, makePlate, podTiles, disposeTree, RACK_TOP, GOOD, WARN, BAD } from "./room3d-models.js";

const POD_COLS = 15, POD_PITCH = 0.128, POD_Z = 1.22;
const ss = x => { const v = Math.min(1, Math.max(0, x)); return v * v * (3 - 2 * v); };
const toward = (a, b, step) => a + Math.sign(b - a) * Math.min(Math.abs(b - a), step);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

const FIBRE_VERT = "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }";
const FIBRE_FRAG = /* glsl */`
  varying vec2 vUv; uniform float phase, len, power, night; uniform vec3 color;
  void main() {
    float x = abs(vUv.x - 0.5) * 2.0;
    float core = smoothstep(0.34, 0.12, x), halo = exp(-x * x * 5.0) * 0.22;
    float f = fract(vUv.y * len / 1.7 - phase);                 // one pulse every 1.7 units, head first
    float pulse = pow(f, 9.0) * smoothstep(1.0, 0.985, f);
    float a = (core * (0.30 + 2.6 * pulse) + halo * (0.5 + 3.0 * pulse)) * power * mix(0.75, 1.0, night);
    gl_FragColor = vec4(color * a, 1.0);
  }`;

// A flat ribbon on the deck through `pts` ([x, z] pairs), corners cut at 45
// degrees like a circuit trace. uv.y runs along it.
function ribbon(pts, width) {
  const path = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, c, n] = [pts[i - 1], pts[i], pts[i + 1]];
    const a = Math.hypot(p[0] - c[0], p[1] - c[1]), b = Math.hypot(n[0] - c[0], n[1] - c[1]), k = Math.min(0.28, a / 2, b / 2);
    if (k < 1e-3) continue;
    path.push([c[0] + (p[0] - c[0]) / a * k, c[1] + (p[1] - c[1]) / a * k], [c[0] + (n[0] - c[0]) / b * k, c[1] + (n[1] - c[1]) / b * k]);
  }
  path.push(pts[pts.length - 1]);
  const line = path.filter((p, i) => !i || Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) > 1e-3);
  const dir = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  let len = 0; const at = line.map((p, i) => (len += i ? Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0));
  const pos = [], uv = [], index = [];
  line.forEach((p, i) => {
    const d0 = i ? dir(line[i - 1], p) : dir(p, line[1]), d1 = i < line.length - 1 ? dir(p, line[i + 1]) : d0;
    let nx = -(d0[1] + d1[1]), nz = d0[0] + d1[0]; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
    const w = width / 2 / Math.max(0.5, nx * -d0[1] + nz * d0[0]);
    pos.push(p[0] + nx * w, 0, p[1] + nz * w, p[0] - nx * w, 0, p[1] - nz * w);
    uv.push(0, at[i] / len, 1, at[i] / len);
    if (i) { const k = i * 2; index.push(k - 2, k - 1, k, k - 1, k + 1, k); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return { geometry: g, len };
}

let _shade = null;
function shadeTexture() {
  if (_shade) return _shade;
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d");
  x.filter = "blur(12px)"; x.fillStyle = "#000"; x.fillRect(26, 26, 76, 76);
  _shade = new THREE.CanvasTexture(c); _shade.userData = { shared: true };
  return _shade;
}

export function mount(container, opts = {}) {
  const motion = !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  const canvas = renderer.domElement;
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:pan-y;";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "3D view of the cluster's nodes");
  container.appendChild(canvas);

  // ---- overlay: previous / whole scene / next, and a way into the details
  const css = (n, text) => { n.style.cssText = text; return n; };
  const GLASS = "background:rgba(7,13,19,.72);border:1px solid rgba(170,200,220,.2);color:#eef5f8;backdrop-filter:blur(14px);";
  const nav = css(document.createElement("div"), "position:absolute;left:0;right:0;bottom:16px;display:flex;justify-content:center;pointer-events:none;z-index:3;padding:0 12px;");
  const pill = css(document.createElement("div"), "pointer-events:auto;display:flex;align-items:center;gap:2px;padding:4px;border-radius:999px;max-width:100%;font:500 13px Geist,system-ui,sans-serif;" + GLASS);
  const button = (path, label, fn) => {
    const b = css(document.createElement("button"), "all:unset;box-sizing:border-box;flex:none;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;cursor:pointer;color:#eef5f8;");
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path");
    for (const [k, v] of Object.entries({ viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    p.setAttribute("d", path); svg.append(p); b.append(svg);
    b.type = "button"; b.setAttribute("aria-label", label); b.title = label;
    b.addEventListener("click", fn);
    b.addEventListener("pointerenter", () => { b.style.background = "rgba(170,200,220,.18)"; });
    b.addEventListener("pointerleave", () => { b.style.background = ""; });
    b.addEventListener("focus", () => { if (b.matches(":focus-visible")) b.style.outline = "2px solid #6bb0f5"; });
    b.addEventListener("blur", () => { b.style.outline = ""; });
    return b;
  };
  const status = css(document.createElement("span"), "min-width:150px;text-align:center;padding:0 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums;");
  const details = css(document.createElement("button"), "all:unset;box-sizing:border-box;cursor:pointer;flex:none;padding:0 14px;height:36px;border-radius:18px;background:#eef5f8;color:#0a1218;display:grid;place-items:center;");
  details.type = "button"; details.textContent = "Details"; details.style.display = "none";
  details.addEventListener("click", () => { if (selected && opts.onDetails) opts.onDetails(selected); });
  details.addEventListener("focus", () => { if (details.matches(":focus-visible")) details.style.outline = "2px solid #6bb0f5"; });
  details.addEventListener("blur", () => { details.style.outline = ""; });
  pill.append(button("M10 3 5 8l5 5", "Previous device (Left arrow)", () => step(-1)), status,
    button("M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10", "Whole cluster (Esc)", () => select(null)),
    button("m6 3 5 5-5 5", "Next device (Right arrow)", () => step(1)), details);
  nav.appendChild(pill);
  container.appendChild(nav);

  // ---- scene
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 700);
  camera.layers.enable(1);                   // layer 1 is what the lake does not mirror: lights in the deck itself
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enablePan = false;                // previous / next / whole move the view; no way to get lost
  controls.enableZoom = false;               // the page scrolls; zoom needs Ctrl or a pinch, see the wheel handler
  controls.minPolarAngle = 0.55; controls.maxPolarAngle = 1.52;
  controls.minAzimuthAngle = -1.0; controls.maxAzimuthAngle = 1.0;
  controls.minDistance = 2.2;
  controls.rotateSpeed = 0.5;
  const world = buildWorld(scene, renderer, !!opts.dark);

  const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.6, 1.0);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const entries = new Map();
  const furniture = new THREE.Group();
  scene.add(furniture);
  let hub = null, hubZ = 0, stage = layoutStage([]), stageKey = null, frontZ = 2;
  let alert = "ok", selected = null, hovered = null, hoveredPod = null;
  let night = opts.dark ? 1 : 0, nightTarget = night;

  // ---- one machine
  function createEntry(name) {
    const root = new THREE.Group();                       // the machine's place on the deck
    const e = {
      name, root, model: null, kind: null, slot: null, info: null, pods: { total: 0, unhealthy: 0, pods: [] },
      target: null, shown: null, place: null, open: 0, wake: 0, lift: 0, delay: 0, dirty: true, phase: Math.random(),
      plate: makePlate(1.96, 0.21, 1200), tag: makePlate(0.5, 0.17, 256), tiles: null, tilesOn: 0, fibre: null, ring: null, shade: null, hit: null,
    };
    e.plate.mesh.rotation.x = -0.62; e.plate.mesh.position.set(0, 0.09, 1.02);
    e.tag.mesh.layers.set(1); e.plate.mesh.layers.set(1);
    e.shade = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: shadeTexture(), transparent: true, depthWrite: false, opacity: 0.85 }));
    e.shade.rotation.x = -Math.PI / 2; e.shade.position.y = 0.003; e.shade.layers.set(1);
    e.hit = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    e.hit.visible = false; e.hit.userData.entry = e;      // only ever used for picking
    root.add(e.plate.mesh, e.shade);
    scene.add(root, e.tag.mesh, e.hit);
    return e;
  }
  function setKind(e, kind) {
    if (e.kind === kind) return;
    if (e.model) { scene.remove(e.model.group); disposeTree(e.model.group); }
    e.kind = kind; e.model = BUILDERS[kind]();
    e.model.group.traverse(o => { if (o.isMesh && !o.material.transparent) { o.castShadow = true; o.receiveShadow = !o.material.isMeshBasicMaterial; } });
    scene.add(e.model.group);
    e.dirty = true;
  }
  function removeEntry(e) {
    for (const o of [e.root, e.tag.mesh, e.hit, e.model && e.model.group, e.fibre]) if (o) { scene.remove(o); disposeTree(o); }
    if (hovered === e) hovered = null;
  }

  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  function paintPods(e) {
    if (!e.tiles) return;
    e.pods.pods.forEach((p, i) => {
      const hot = hoveredPod && hoveredPod.e === e && hoveredPod.i === i;
      if (!p.healthy) col.set(BAD).multiplyScalar(2.0);
      // healthy lights vary a little so the field has some life in it
      else col.setRGB(0.035, 0.74, 0.42).multiplyScalar((0.62 + 0.38 * ((i * 0.618 + 0.13) % 1)) * (0.85 - 0.2 * night));
      if (hot) col.setRGB(1.5, 1.8, 1.9);
      e.tiles.setColorAt(i, col);
    });
    if (e.tiles.instanceColor) e.tiles.instanceColor.needsUpdate = true;
  }
  function syncPods(e, info) {
    e.pods = info || { total: 0, unhealthy: 0, pods: [] };
    const n = e.slot.asleep ? 0 : e.pods.total;
    if ((e.tiles ? e.tiles.instanceMatrix.count : 0) !== n) {
      if (e.tiles) { e.root.remove(e.tiles); disposeTree(e.tiles); e.tiles = null; }
      if (hoveredPod && hoveredPod.e === e) hoveredPod = null;
      if (n) {
        e.tiles = podTiles(n);
        for (let i = 0; i < n; i++) e.tiles.setMatrixAt(i, m4.makeTranslation(((i % POD_COLS) - (POD_COLS - 1) / 2) * POD_PITCH, 0.002, POD_Z + 0.06 + Math.floor(i / POD_COLS) * POD_PITCH));
        e.tiles.computeBoundingSphere();
        e.tiles.userData.entry = e;
        e.root.add(e.tiles);
      }
    }
    paintPods(e);
  }
  function setRing(e, on) {
    if (on && !e.ring) {
      e.ring = new THREE.Mesh(new THREE.RingGeometry(1.42, 1.46, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color(BAD).multiplyScalar(2), transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      e.ring.rotation.x = -Math.PI / 2; e.ring.position.y = 0.006; e.ring.layers.set(1);
      e.root.add(e.ring);
    } else if (!on && e.ring) { e.root.remove(e.ring); disposeTree(e.ring); e.ring = null; }
  }

  // ---- switch, rack, deck and the fibres between them
  function buildFurniture() {
    for (const c of [...furniture.children]) { furniture.remove(c); disposeTree(c); }
    const awake = stage.slots.filter(s => !s.asleep);
    hubZ = stage.rows > 1 ? -1.72 : stage.backZ - 1.72;
    hub = null;
    if (awake.length) {
      hub = buildSwitch(Math.max(5, awake.length));
      hub.group.position.set(0, 0, hubZ);
      furniture.add(hub.group);
    }
    for (let r = 1; r < stage.rows; r++) {
      const step = buildStep((stage.arcs[r] - 1) * STAGE_PITCH + 2.7, r * STAGE_RISE, 3.1);
      step.position.z = -r * STAGE_GAP + 0.42;
      furniture.add(step);
    }
    for (let r = 0; r < stage.racks; r++) {
      const rack = buildRack(Math.min(RACK_ROW, stage.asleep - r * RACK_ROW), RACK_PITCH);
      const lift = Math.max(0, stage.rows - 1) * STAGE_RISE;
      rack.position.set(0, lift, stage.rackZ - r * RACK_GAP);
      if (lift) { const step = buildStep(Math.min(RACK_ROW, stage.asleep - r * RACK_ROW) * RACK_PITCH + 1.1, lift, 1.62); step.position.z = rack.position.z; furniture.add(step); }
      furniture.add(rack);
    }
    furniture.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

    for (const e of entries.values()) if (e.fibre) { scene.remove(e.fibre); disposeTree(e.fibre); e.fibre = null; }
    // ports are handed out left to right, and the machine furthest from the
    // middle takes the lane nearest the switch, so no two fibres cross
    // a raised machine's fibre comes out from under the front of its step
    const order = awake.map(s => entries.get(s.name)).sort((a, b) => a.slot.x - b.slot.x || b.slot.z - a.slot.z);
    order.forEach((e, i) => {
      const port = Math.round((hub.at.length - order.length) / 2) + i;
      e.port = port;
      const px = hub.at[port], from = new THREE.Vector3(0, 0, e.model.rear).applyAxisAngle(Y_AXIS, e.slot.yaw).add(new THREE.Vector3(e.slot.x, 0, e.slot.z));
      const same = order.filter(o => Math.sign(o.slot.x) === Math.sign(e.slot.x) && Math.abs(o.slot.x) > Math.abs(e.slot.x)).length;
      const lane = hubZ + 0.42 + same * 0.12;
      if (e.slot.row) from.set(e.slot.x, 0, -STAGE_GAP + 1.99);
      const pts = e.slot.row ? [[from.x, from.z], [from.x, hubZ - 0.08], [px < 0 ? -hub.half : hub.half, hubZ - 0.08]]
        : Math.abs(px - from.x) < 0.02 ? [[from.x, from.z], [px, hubZ + 0.27]] : [[from.x, from.z], [from.x, lane], [px, lane], [px, hubZ + 0.27]];
      const { geometry, len } = ribbon(pts, 0.11);
      e.fibre = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
        vertexShader: FIBRE_VERT, fragmentShader: FIBRE_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { phase: { value: 0 }, len: { value: len }, power: { value: 0 }, night: world.shared.night, color: { value: new THREE.Color(GOOD) } },
      }));
      e.fibre.position.y = 0.005; e.fibre.layers.set(1);
      scene.add(e.fibre);
    });
  }

  // ---- data in
  function update(snap) {
    const nodes = (snap && snap.nodes) || [], info = new Map(nodes.map(n => [n.name, n])), pods = podsByNode(snap);
    stage = layoutStage(nodes);
    for (const [name, e] of [...entries]) if (!info.has(name)) { removeEntry(e); entries.delete(name); }
    let fresh = 0, deepest = 1;
    for (const slot of stage.slots) {
      const n = info.get(slot.name);
      let e = entries.get(slot.name);
      const isNew = !e;
      if (!e) { e = createEntry(slot.name); entries.set(slot.name, e); }
      e.slot = slot; e.info = n; e.target = nodeIndicators(n);
      setKind(e, modelFor(n.deviceClass));
      // the first time a machine is seen it is simply there; after that it travels
      if (isNew) { e.place = slot.asleep ? 0 : 1; e.delay = slot.asleep ? 0 : (flyIn ? 0.9 : 0.1) + 0.28 * fresh++; e.at = null; }
      syncPods(e, pods.get(slot.name));
      const bad = !slot.asleep && !e.target.ready, state = bad ? BAD : e.pods.unhealthy ? WARN : GOOD;
      e.plate.set(e.name, bad ? "Not ready" : e.pods.total + (e.pods.total === 1 ? " pod" : " pods"), state, false);
      e.tag.set(e.name, "", "", true);
      setRing(e, bad);
      e.dirty = true;
      if (!slot.asleep && slot.row === 0) deepest = Math.max(deepest, Math.ceil(e.pods.total / POD_COLS));
    }
    const front = Math.max(2.1, POD_Z + deepest * POD_PITCH + 0.62 + (Math.min(5, stage.awake) > 3 ? 0.6 : 0));
    const key = JSON.stringify([front, stage.slots.map(s => [s.name, s.x, s.z, modelFor(info.get(s.name).deviceClass)])]);
    if (key !== stageKey) {
      stageKey = key; frontZ = front;
      buildFurniture();
      world.setDeck(stage.half + 0.75, (frontZ - stage.back) / 2, (frontZ + stage.back) / 2);
      frameCamera();
    }
    world.setHistory(cpuHistory(snap));
    alert = roomAlert(snap);
    if (selected && !entries.has(selected)) select(null);
    showStatus();
    renderer.shadowMap.needsUpdate = true;
  }

  // ---- camera
  const home = { pos: new THREE.Vector3(1.5, 2.7, 9), look: new THREE.Vector3(0, 1.2, 0) };
  let glideTo = null, flyIn = motion ? { t0: null } : null, idleSince = 0;
  function frameCamera() {
    const v = Math.tan(camera.fov * Math.PI / 360), h = v * camera.aspect;
    // far enough back for the whole deck's width, near enough that screens read
    const d = Math.max(6.8, (stage.half + 0.6) / h + frontZ * 0.75 + Math.max(0, stage.rows - 1) * 0.9);
    const z = stage.backZ * 0.35 - 0.2, y = 1.35 + d * 0.085 + Math.max(0, stage.rows - 1) * 0.75;
    // tilt so the deck's front edge always lands just above the buttons
    const tilt = Math.atan2(y, z + d - frontZ) - Math.atan(v * (camera.aspect < 1 ? 0.5 : 0.74));
    home.look.set(0, y - d * Math.tan(tilt), z);
    home.pos.set(d * 0.13, y, z + d);
    controls.maxDistance = d * 1.5;
    if (!flyIn && !glideTo && !selected) { camera.position.copy(home.pos); controls.target.copy(home.look); }
  }
  function glide(pos, look, dur = 1.5) {
    flyIn = null;
    if (!motion) { camera.position.copy(pos); controls.target.copy(look); return; }
    glideTo = { p0: camera.position.clone(), l0: controls.target.clone(), p1: pos.clone(), l1: look.clone(), t0: performance.now() / 1000, dur };
  }
  function viewOf(e) {
    const narrow = Math.max(1, 1.45 / camera.aspect);
    if (e.slot.asleep) {
      const look = new THREE.Vector3(e.slot.x, e.slot.y + 1.36, e.slot.z);
      return [look.clone().add(new THREE.Vector3(0.7, 1.0, 3.7 * narrow)), look];
    }
    const v = e.model.view;
    const spin = p => p.applyAxisAngle(Y_AXIS, e.slot.yaw).add(new THREE.Vector3(e.slot.x, e.slot.y, e.slot.z));
    return [spin(new THREE.Vector3(0.12, v.y + 0.62, v.z + v.d * narrow)), spin(new THREE.Vector3(0, v.y - 0.06, v.z))];
  }
  function select(name) {
    const e = name ? entries.get(name) : null;
    selected = e ? e.name : null;
    if (e) glide(...viewOf(e)); else glide(home.pos, home.look);
    showStatus();
    if (opts.onSelect) opts.onSelect(selected);
  }
  function step(dir) {
    const names = stage.slots.map(s => s.name);
    if (!names.length) return;
    const i = selected ? names.indexOf(selected) : dir > 0 ? -1 : 0;
    select(names[(i + dir + names.length) % names.length]);
  }
  function showStatus() {
    const e = selected && entries.get(selected), n = entries.size;
    details.style.display = e ? "grid" : "none";
    let text;
    if (hoveredPod && hoveredPod.e.pods.pods[hoveredPod.i]) { const p = hoveredPod.e.pods.pods[hoveredPod.i]; text = `${p.namespace} / ${p.name}${p.healthy ? "" : ", unhealthy"}`; }
    else if (hovered && hovered !== e) text = hovered.name + (hovered.slot.asleep ? ", off (planned)" : "");
    else if (e) text = e.name + (e.slot.asleep ? ", off (planned)" : e.target.ready ? "" : ", not ready");
    else if (!n) text = "No nodes reported";
    else {
      const lost = [...entries.values()].filter(x => !x.slot.asleep && !x.target.ready).length;
      text = [`${stage.awake - lost} running`, lost && `${lost} not ready`, stage.asleep && `${stage.asleep} off`].filter(Boolean).join(", ");
    }
    if (status.textContent !== text) status.textContent = text;
  }

  // ---- input
  const pointer = new THREE.Vector2(), ray = new THREE.Raycaster();
  ray.layers.enable(1);
  let down = null, moved = false, inside = false, lastInput = -9;
  const poke = () => { lastInput = performance.now() / 1000; idleSince = clock.t; };
  const aim = ev => { const r = canvas.getBoundingClientRect(); pointer.set((ev.clientX - r.left) / r.width * 2 - 1, 1 - (ev.clientY - r.top) / r.height * 2); };
  function pick() {
    ray.setFromCamera(pointer, camera);
    const list = [];
    for (const e of entries.values()) { list.push(e.hit); if (e.tiles) list.push(e.tiles); }
    const hit = ray.intersectObjects(list, false)[0];
    return hit ? { e: hit.object.userData.entry, i: hit.instanceId } : null;
  }
  function hover(hit) {
    const e = hit ? hit.e : null, pod = hit && hit.i != null ? hit : null;
    if (e === hovered && (pod && pod.i) === (hoveredPod && hoveredPod.i)) return;
    const old = hoveredPod;
    hovered = e; hoveredPod = pod;
    if (old) paintPods(old.e);
    if (pod) paintPods(pod.e);
    canvas.style.cursor = e ? "pointer" : "";
    showStatus();
  }
  canvas.addEventListener("pointermove", ev => { aim(ev); moved = inside = true; poke(); });
  canvas.addEventListener("pointerleave", () => { inside = false; hover(null); });
  canvas.addEventListener("pointerdown", ev => { down = [ev.clientX, ev.clientY]; flyIn = glideTo = null; poke(); });
  canvas.addEventListener("pointercancel", () => { down = null; });
  canvas.addEventListener("pointerup", ev => {
    const from = down; down = null;
    if (!from || Math.hypot(ev.clientX - from[0], ev.clientY - from[1]) > 5) return;
    aim(ev);
    const hit = pick();
    select(hit && hit.e.name !== selected ? hit.e.name : null);
  });
  // A plain wheel scrolls the page past the scene; Ctrl + wheel (which is also
  // what a trackpad pinch sends) zooms. Capture runs before the controls see it.
  canvas.addEventListener("wheel", ev => { controls.enableZoom = ev.ctrlKey || ev.metaKey; poke(); }, { capture: true, passive: true });
  function onKey(ev) {
    if (!visible || document.querySelector("dialog[open]")) return;
    if (ev.target && /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return;
    if (ev.key === "Escape" && selected) select(null);
    else if (ev.key === "ArrowRight") { step(1); ev.preventDefault(); }
    else if (ev.key === "ArrowLeft") { step(-1); ev.preventDefault(); }
  }
  window.addEventListener("keydown", onKey);

  // ---- quality: start high, and give things up only if this computer needs it
  const MAX_DPR = Math.min(window.devicePixelRatio || 1, 2);
  const TIERS = [[MAX_DPR, true, true], [Math.min(MAX_DPR, 1.25), true, true], [1, false, true], [Math.min(MAX_DPR, 0.8), false, false]];
  let tier = 0;
  function setTier(i) {
    tier = i;
    const [dpr, glow, mirror] = TIERS[i];
    bloom.enabled = glow; world.setMirror(mirror);
    renderer.setPixelRatio(dpr); composer.setPixelRatio(dpr);
    resize();
  }
  function resize() {
    const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    frameCamera();
  }

  // ---- the machines' poses
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), pa = new THREE.Vector3(), pb = new THREE.Vector3(), eul = new THREE.Euler(0, 0, 0, "YXZ");
  function pose(e, dt) {
    const asleep = e.slot.asleep, was = e.place + e.open + e.lift;
    // leaving: shut the lid, then travel. arriving: travel, then open.
    if (asleep ? e.open <= 0 : true) e.place = toward(e.place, asleep ? 0 : 1, dt / 1.8);
    e.delay = Math.max(0, e.delay - dt);
    e.open = toward(e.open, !asleep && e.place >= 1 && !e.delay ? 1 : 0, dt / 1.3);
    const wake = !asleep && e.open > 0.55 ? 1 : 0, before = e.wake;
    e.wake = toward(e.wake, wake, dt / (wake ? 1.6 : 0.3));
    const wantLift = asleep && (e.name === selected || e === hovered) ? 0.22 : 0;
    e.lift += (wantLift - e.lift) * Math.min(1, dt * 7);

    const s = e.slot, D = e.model.depth, g = e.model.group;
    if (!e.at) e.at = new THREE.Vector3(s.x, s.yaw, s.z);
    if (!asleep) e.at.lerp(pa.set(s.x, s.yaw, s.z), Math.min(1, dt * 3));
    e.root.position.set(e.at.x, s.y, e.at.z); e.root.rotation.y = e.at.y;
    const k = ss(e.place);
    pb.set(e.at.x, s.y, e.at.z); qb.setFromEuler(eul.set(0, e.at.y, 0));
    if (e.kind === "laptop" || e.kind === "generic") {
      // on edge in its slot, hinge down, the cover turned towards the room
      if (asleep) e.slotAt = [s.x, s.z, s.y];
      const [rx, rz, ry] = e.slotAt || [s.x, stage.rackZ, s.y];
      pa.set(rx, ry + RACK_TOP + 0.02 + D / 2 + e.lift, rz); qa.setFromEuler(eul.set(-Math.PI / 2, Math.PI + 0.62, 0));
    } else {
      // anything that is not laptop-shaped just stands behind, small
      pa.set(s.x, s.y + RACK_TOP + e.lift, s.z); qa.setFromEuler(eul.set(0, 0, 0));
    }
    const shape = e.kind === "laptop" || e.kind === "generic" ? 1 : 0.27 + 0.73 * k;
    g.position.lerpVectors(pa, pb, k); g.position.y += Math.sin(k * Math.PI) * 1.3;
    g.quaternion.slerpQuaternions(qa, qb, k);
    g.scale.setScalar(shape);
    e.model.setOpen(ss(e.open));

    const here = k > 0.98;
    e.root.visible = k > 0.5;
    e.shade.scale.set(e.model.size[0] * 1.5, D * 1.65, 1); e.shade.material.opacity = 0.8 * ss((k - 0.6) / 0.4);
    e.tag.mesh.visible = k < 0.5;
    // like a divider tab, standing clear of the top edge
    e.tag.mesh.position.set(s.x, s.y + RACK_TOP + D + e.lift + 0.14, s.z);
    if (e.tiles) e.tiles.count = Math.round(e.tiles.instanceMatrix.count * ss(e.wake * 1.2));
    const [w, h, d] = here ? e.model.size : [0.6, 1.95, 1.3];
    e.hit.scale.set(w, h, d); e.hit.position.set(g.position.x, s.y + h / 2, g.position.z + (here ? -0.1 : 0)); e.hit.rotation.y = here ? s.yaw : 0;
    e.hit.updateMatrixWorld();
    if (e.wake !== before || e.dirty) {
      e.dirty = false;
      e.model.update(e.target, asleep);
      e.model.screen.draw({ name: e.name, ind: e.target, info: e.info, pods: e.pods }, e.wake);
    }
    const now = e.place + e.open + e.lift;
    if (Math.abs(now - was) > 1e-4) { renderer.shadowMap.needsUpdate = true; return true; }
    return e.wake !== before;
  }

  // ---- loop
  const clock = { t: 0, last: 0 };
  let running = false, visible = true, onScreen = true, raf = 0, busy = true, frames = 0, spent = 0;
  renderer.shadowMap.autoUpdate = false;
  const tmp = new THREE.Vector3();
  const flyFrom = out => out.set(home.pos.x - 7, 0.55, home.pos.z + 11);

  function advance(dt) {
    clock.t += dt;
    const t = clock.t, real = performance.now() / 1000;
    // camera moves follow the wall clock, so a slow computer sees the same glide
    if (flyIn) {
      if (flyIn.t0 == null) flyIn.t0 = real;
      const k = Math.min(1, (real - flyIn.t0) / 3.2);
      camera.position.lerpVectors(flyFrom(tmp), home.pos, 1 - Math.pow(1 - k, 4));
      controls.target.copy(home.look);
      if (k >= 1) { flyIn = null; idleSince = t; }
    } else if (glideTo) {
      const g = glideTo, k = Math.min(1, (real - g.t0) / g.dur), s = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      camera.position.lerpVectors(g.p0, g.p1, s); controls.target.lerpVectors(g.l0, g.l1, s);
      if (k >= 1) { glideTo = null; idleSince = t; }
    }
    controls.update();

    night = toward(night, nightTarget, motion ? dt / 1.2 : 1);
    if (night !== nightTarget) for (const e of entries.values()) paintPods(e);
    world.update(motion ? t : 0, night, alert, Math.min(1, dt * 3));
    bloom.strength = 0.10 + 0.22 * night;
    bloom.threshold = 1.15 - 0.2 * night;

    busy = !!(flyIn || glideTo || down) || night !== nightTarget || real - lastInput < 1.2;
    for (const e of entries.values()) {
      if (pose(e, motion ? dt : 9)) busy = true;
      if (e.fibre) {
        const u = e.fibre.material.uniforms, up = e.target.ready;
        e.phase = (e.phase + dt * (0.12 + (e.target.cpu || 0) * 1.3)) % 1;      // a tidy loop: one pulse length
        u.phase.value = motion ? e.phase : 0.35;
        u.power.value += ((up ? e.wake : 0) - u.power.value) * Math.min(1, dt * 4);
      }
      if (hub && e.port != null && !e.slot.asleep) {
        const on = e.target.ready && (!motion || Math.sin(t * (4 + (e.target.cpu || 0) * 14) + e.port * 1.7) > -0.5);
        hub.leds[e.port].color.set(GOOD).multiplyScalar(on ? 1.8 : 0.12);
      }
      if (e.ring) e.ring.material.opacity = motion ? 0.55 + 0.4 * Math.sin(t * 2.6) : 0.9;
    }
    if (moved && inside && !down) { moved = false; hover(pick()); }
  }
  function draw() {
    // left alone, the view breathes: a few centimetres either way, never a spin
    const drift = motion && !selected && !flyIn && !glideTo && !down ? ss((clock.t - idleSince - 3) / 4) : 0;
    if (drift) {
      tmp.copy(camera.position);
      camera.position.x += Math.sin((clock.t - idleSince - 3) * 0.16) * 0.55 * drift;
      camera.lookAt(controls.target);
      composer.render();
      camera.position.copy(tmp);
    } else composer.render();
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const gap = clock.last ? now - clock.last : 16;
    // nothing is happening: 30 frames a second is plenty, and half the work
    if (!busy && gap < 31) return;
    clock.last = now;
    advance(Math.min(0.1, gap / 1000));
    draw();
    if (gap < 1000 && !opts.fixedQuality) {
      frames++; spent += gap;
      if (frames === 45) { if (spent / frames > 42 && tier < TIERS.length - 1) setTier(tier + 1); frames = spent = 0; }
    }
  }
  function setRunning() {
    const want = visible && onScreen && !document.hidden;
    if (want && !running) { running = true; clock.last = 0; frames = spent = 0; raf = requestAnimationFrame(frame); }
    else if (!want && running) { running = false; cancelAnimationFrame(raf); }
  }
  document.addEventListener("visibilitychange", setRunning);
  // scrolled past: stop drawing altogether
  const io = new IntersectionObserver(list => { onScreen = list[list.length - 1].isIntersecting; setRunning(); });
  io.observe(container);
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  canvas.addEventListener("webglcontextlost", ev => {
    ev.preventDefault();
    visible = false; setRunning();
    if (opts.onError) opts.onError("The 3D view lost its graphics context. Reload the page to bring it back.");
  });

  function setVisible(v) { visible = !!v; if (visible) resize(); setRunning(); }
  function setDark(d) { nightTarget = d ? 1 : 0; }

  // Finish every movement at once and draw one frame, optionally looking at one
  // machine or from another angle. For stills, where the picture has to be
  // exact rather than wherever an animation had got to.
  function still({ name = null, azimuth = 0, elevation = 0, time = 40 } = {}) {
    running = false; cancelAnimationFrame(raf);
    flyIn = glideTo = null; night = nightTarget; clock.t = time; idleSince = time;
    selected = name && entries.has(name) ? name : null;
    const [p, l] = selected ? viewOf(entries.get(selected)) : [home.pos, home.look];
    const off = p.clone().sub(l).applyAxisAngle(Y_AXIS, azimuth);
    camera.position.copy(l).add(off); camera.position.y += elevation; controls.target.copy(l);
    for (const e of entries.values()) paintPods(e);
    for (let i = 0; i < 6; i++) advance(9);
    showStatus();
    draw();
  }

  function dispose() {
    visible = false; setRunning();
    ro.disconnect(); io.disconnect();
    document.removeEventListener("visibilitychange", setRunning);
    window.removeEventListener("keydown", onKey);
    for (const e of entries.values()) removeEntry(e);
    entries.clear();
    world.dispose(); disposeTree(scene);
    composer.dispose(); target.dispose(); controls.dispose(); renderer.dispose();
    canvas.remove(); nav.remove();
  }

  camera.position.copy(home.pos); controls.target.copy(home.look);
  setTier(0);
  if (flyIn) flyFrom(camera.position);
  update({ nodes: [] });
  setRunning();
  // names are drawn on canvases, which do not redraw themselves when the page's font arrives
  if (document.fonts) document.fonts.ready.then(() => { for (const e of entries.values()) e.dirty = true; });
  return { update, select, setVisible, setDark, still, dispose, get selected() { return selected; } };
}
