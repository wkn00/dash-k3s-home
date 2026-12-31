// The machines. Every one is modelled in code: rounded, bevelled bodies, real
// keys, real ports, and a screen that shows the node's own readings. A null
// reading is a dash and an empty track, never a confident zero.
//
// Cluster-supplied strings only ever reach a canvas fillText.
import * as THREE from "three";

const FONT = 'Geist, system-ui, "Segoe UI", sans-serif';
export const GOOD = "#35e0a1", WARN = "#ffb02e", BAD = "#ff5a52";
const level = v => (v < 0.6 ? GOOD : v < 0.85 ? WARN : BAD);
const ss = x => { const v = Math.min(1, Math.max(0, x)); return v * v * (3 - 2 * v); };

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  return t;
}


function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.3, ...opts });
}
function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  return m;
}
const body = mat;   // the name the ThinkCentre's drawing code uses

export function disposeTree(root) {
  root.traverse(o => {
    if (o.isInstancedMesh) o.dispose();
    if (o.geometry) o.geometry.dispose();
    for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
      for (const k of ["map", "bumpMap", "emissiveMap"]) if (m[k] && !m[k].userData.shared) m[k].dispose();
      m.dispose();
    }
  });
}

let _grain = null;
function grain() {
  if (_grain) return _grain;
  _grain = canvasTex(128, 128, (x, w, h) => {
    const img = x.createImageData(w, h);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 120 + Math.random() * 110;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
  }, [3, 3]);
  _grain.userData = { shared: true };
  return _grain;
}

function roundedSlab(W, D, H, r, bevel = 0.008) {
  const w = W / 2, d = D / 2;
  const sh = new THREE.Shape();
  sh.moveTo(-w + r, -d); sh.lineTo(w - r, -d); sh.quadraticCurveTo(w, -d, w, -d + r);
  sh.lineTo(w, d - r); sh.quadraticCurveTo(w, d, w - r, d); sh.lineTo(-w + r, d);
  sh.quadraticCurveTo(-w, d, -w, d - r); sh.lineTo(-w, -d + r); sh.quadraticCurveTo(-w, -d, -w + r, -d);
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: Math.max(0.001, H - 2 * bevel), bevelEnabled: true, bevelThickness: bevel,
    bevelSize: bevel, bevelSegments: 2, curveSegments: 6,
  });
  g.rotateX(-Math.PI / 2);          // shape y -> -z, extrusion -> +y
  g.computeBoundingBox();
  g.translate(0, -g.boundingBox.min.y, 0);
  return g;
}

let _m720Tex = null;
function m720qTextures() {
  if (_m720Tex) return _m720Tex;
  const holes = (x, x0, x1, y0, y1, pitch, rad, skip) => {
    let row = 0;
    for (let y = y0; y < y1; y += pitch * 0.866, row++) {
      for (let px = x0 + (row % 2 ? pitch / 2 : 0); px < x1; px += pitch) {
        if (skip && skip(px, y)) continue;
        x.beginPath(); x.arc(px, y, rad, 0, Math.PI * 2); x.fill();
      }
    }
  };
  // front face: 1600 x 304 (1.0 x 0.19)
  const front = canvasTex(1600, 304, (x, w, h) => {
    x.fillStyle = "#1a1b1e"; x.fillRect(0, 0, w, h);
    x.fillStyle = "#050506";
    const inPanel = (px, py) => px > 28 && px < 884 && py > 138;
    holes(x, 20, w - 20, 22, h - 14, 24, 7.2, inPanel);
    // the smooth port panel on the lower left
    x.fillStyle = "#222327"; x.beginPath(); x.roundRect(26, 134, 862, 146, 10); x.fill();
    x.strokeStyle = "#0d0e10"; x.lineWidth = 3; x.stroke();
    // power button and its LED ring
    x.fillStyle = "#0a0a0c"; x.beginPath(); x.arc(150, 214, 52, 0, 7); x.fill();
    x.strokeStyle = "#3a3c42"; x.lineWidth = 4; x.stroke();
    x.fillStyle = "#16171a"; x.beginPath(); x.arc(150, 214, 40, 0, 7); x.fill();
    x.strokeStyle = "#8d9097"; x.lineWidth = 5; x.beginPath(); x.arc(150, 214, 15, -2.4, 0.9 + 2.4 - 0.4 + Math.PI * 0.35); x.stroke();
    x.beginPath(); x.moveTo(150, 190); x.lineTo(150, 211); x.stroke();
    // 3.5 mm jacks
    for (const jx of [372, 484]) {
      x.fillStyle = "#050506"; x.beginPath(); x.arc(jx, 224, 25, 0, 7); x.fill();
      x.strokeStyle = "#7d8088"; x.lineWidth = 4; x.stroke();
      x.fillStyle = "#34363b"; x.beginPath(); x.arc(jx, 224, 11, 0, 7); x.fill();
    }
    x.fillStyle = "#9a9da4"; x.font = "bold 26px system-ui"; x.fillText("🎤", 354, 176);
    x.font = "bold 22px system-ui"; x.fillText("SS←", 568, 172); x.fillText("SS←", 744, 172);
    // USB-C
    x.fillStyle = "#050506"; x.beginPath(); x.roundRect(590, 202, 96, 40, 20); x.fill();
    x.strokeStyle = "#7d8088"; x.lineWidth = 4; x.stroke();
    x.fillStyle = "#2a2c31"; x.fillRect(610, 218, 56, 8);
    // USB-A
    x.fillStyle = "#c8cbd1"; x.fillRect(724, 196, 124, 52);
    x.fillStyle = "#08090b"; x.fillRect(732, 204, 108, 36);
    x.fillStyle = "#3b6fd8"; x.fillRect(740, 218, 92, 9);
    // wordmark
    x.fillStyle = "#f4f4f4"; x.font = "italic 700 74px system-ui, sans-serif";
    x.fillText("ThinkCentre", 1180, 118);
  });
  front.anisotropy = 8;
  // rear: 1600 x 304
  const rear = canvasTex(1600, 304, (x, w, h) => {
    x.fillStyle = "#1a1b1e"; x.fillRect(0, 0, w, h);
    x.fillStyle = "#050506";
    holes(x, 24, 640, 24, 130, 24, 7.2);               // exhaust grille, upper left
    const port = (px, py, pw, ph, col, inner) => {
      x.fillStyle = "#050506"; x.fillRect(px - 5, py - 5, pw + 10, ph + 10);
      x.fillStyle = col; x.fillRect(px, py, pw, ph);
      if (inner) { x.fillStyle = inner; x.fillRect(px + 8, py + ph * 0.42, pw - 16, ph * 0.22); }
    };
    port(70, 196, 92, 54, "#d6a700");                    // power barrel (slim tip)
    port(228, 200, 120, 46, "#101114");                  // DisplayPort
    port(410, 198, 96, 52, "#9aa0a8", "#050506");        // USB-A
    port(566, 200, 120, 46, "#101114");                  // HDMI
    port(748, 198, 96, 52, "#9aa0a8", "#050506");        // USB-A
    port(900, 198, 96, 52, "#2a62d4", "#08090b");        // USB 3.1 Gen 2
    port(1054, 198, 96, 52, "#2a62d4", "#08090b");
    port(1240, 186, 100, 78, "#8c9199", "#050506");      // RJ45
    x.fillStyle = "#d9dce2"; x.beginPath(); x.roundRect(1380, 40, 170, 80, 6); x.fill();
    x.fillStyle = "#101114"; x.font = "bold 20px system-ui"; x.fillText("S/N", 1392, 72); // label
  });
  // lid: 1024 x 1024 (1.0 x 1.02) with the vertical Lenovo logo
  const lid = canvasTex(1024, 1024, (x, w, h) => {
    x.fillStyle = "#1c1d20"; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      const v = 26 + Math.random() * 22;
      x.fillStyle = `rgb(${v},${v},${v + 2})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
    x.save(); x.translate(w * 0.86, h * 0.34); x.rotate(Math.PI / 2);
    x.fillStyle = "#f4f4f4"; x.font = "italic 800 92px system-ui, sans-serif";
    x.textAlign = "center"; x.fillText("lenovo", 0, 0);
    x.restore();
    // Intel Core sticker, top left
    x.fillStyle = "#e7eaf0"; x.fillRect(64, 70, 150, 150);
    x.fillStyle = "#1d5fb4"; x.fillRect(64, 70, 150, 54);
    x.fillStyle = "#fff"; x.font = "bold 36px system-ui"; x.fillText("intel", 92, 112);
    x.fillStyle = "#1d5fb4"; x.font = "bold 30px system-ui"; x.fillText("CORE i5", 78, 176);
  });
  for (const t of [front, rear, lid]) t.userData = { shared: true };
  _m720Tex = { front, rear, lid };
  return _m720Tex;
}


// ---- screens ---------------------------------------------------------------

function span(sec) {
  if (typeof sec !== "number" || !Number.isFinite(sec)) return null;
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

// What a machine shows on its own screen. Drawn on a 1280-wide page; `r` runs
// 0..1 as the screen wakes, and the gauges and the chart sweep in with it.
function drawScreen(x, H, d, r) {
  const W = 1280, n = d.info, ind = d.ind, live = ind.ready;
  const font = (px, w = 500) => { x.font = `${w} ${px}px ${FONT}`; };
  const text = (s, tx, ty, color, align = "left", max) => { x.fillStyle = color; x.textAlign = align; x.fillText(s, tx, ty, max); };
  const bg = x.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, "#0b1a22"); bg.addColorStop(1, "#04080d");
  x.globalAlpha = 1; x.fillStyle = bg; x.fillRect(0, 0, W, H);
  const halo = x.createRadialGradient(W * 0.9, 0, 0, W * 0.9, 0, W * 0.75);
  halo.addColorStop(0, live ? "rgba(53,224,161,.17)" : "rgba(255,90,82,.28)"); halo.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = halo; x.fillRect(0, 0, W, H);
  x.textBaseline = "alphabetic";

  x.globalAlpha = ss(r / 0.3);
  font(104, 600); text(d.name, 60, 138, "#f3f8fb", "left", 640);
  font(32, 400);
  const model = n.displayName || [n.deviceVendor, n.deviceModel].filter(Boolean).join(" ") || "Unknown device";
  text(model + (n.controlPlane ? "  ·  control plane" : ""), 64, 188, "#8ba3b1", "left", 780);
  font(34, 500);
  const state = live ? "Ready" : "Not ready", chip = x.measureText(state).width + 78;
  x.fillStyle = live ? "rgba(53,224,161,.14)" : "rgba(255,90,82,.22)";
  x.beginPath(); x.roundRect(W - 60 - chip, 74, chip, 62, 31); x.fill();
  x.fillStyle = live ? GOOD : BAD; x.beginPath(); x.arc(W - 60 - chip + 32, 105, 9, 0, 7); x.fill();
  text(state, W - 60 - 26, 117, "#eef6f8", "right");

  if (!live) {
    x.globalAlpha = ss((r - 0.3) / 0.4);
    font(60, 500); text("This machine is not reporting", 60, H * 0.56, "#ffd9d6");
    font(34, 400); text("The rest of the cluster is still being watched.", 62, H * 0.56 + 58, "#a98f92");
    x.globalAlpha = 1;
    return;
  }

  // three gauges
  const R = 106, gy = 356;
  [["CPU", ind.cpu], ["Memory", ind.mem], ["Disk", ind.disk]].forEach(([label, v], i) => {
    const a = ss((r - 0.15 - i * 0.1) / 0.5), cx = 60 + R + 12 + i * 272;
    x.globalAlpha = Math.min(1, a * 2);
    x.lineCap = "round"; x.lineWidth = 19;
    x.strokeStyle = "rgba(150,190,210,.13)";
    if (v == null) x.setLineDash([2, 34]);
    x.beginPath(); x.arc(cx, gy, R, Math.PI * 0.75, Math.PI * 2.25); x.stroke();
    x.setLineDash([]);
    if (v != null) {
      x.strokeStyle = level(v);
      x.beginPath(); x.arc(cx, gy, R, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * Math.max(0.004, v * a))); x.stroke();
    }
    font(68, 600); text(v == null ? "—" : Math.round(v * 100 * a) + "%", cx, gy + 22, "#f3f8fb", "center");
    font(29, 400); text(label, cx, gy + 96, "#8ba3b1", "center");
  });

  // the plain facts
  const bat = ind.battery == null ? null : Math.round(ind.battery * 100) + "%" + (ind.charging ? " charging" : "");
  const facts = [
    ["Pods", d.pods.unhealthy ? `${d.pods.total}, ${d.pods.unhealthy} unhealthy` : String(d.pods.total), d.pods.unhealthy ? WARN : null],
    ["Temperature", ind.tempC == null ? "—" : Math.round(ind.tempC) + " °C", ind.tempC == null || ind.tempC < 65 ? null : ind.tempC < 80 ? WARN : BAD],
    bat ? ["Battery", bat, ind.battery < 0.25 && !ind.charging ? WARN : null] : ["Load", n.load1 == null ? "—" : n.load1.toFixed(2)],
    ["Up", span(n.uptimeSeconds) || "—"],
  ];
  facts.forEach(([k, v, c], i) => {
    x.globalAlpha = ss((r - 0.35 - i * 0.07) / 0.35);
    const y = 268 + i * 62;
    font(30, 400); text(k, 890, y, "#8ba3b1");
    font(33, 500); text(v, W - 60, y, c || "#f3f8fb", "right", 220);
    if (i < 3) { x.fillStyle = "rgba(150,190,210,.13)"; x.fillRect(890, y + 20, W - 60 - 890, 2); }
  });

  // CPU over the last two hours, against its own peak so a quiet machine
  // still shows a shape; the scale is written next to it
  const top = 552, bottom = H - 50, left = 60, right = W - 60;
  const vals = ((n.series && n.series.cpuPercent) || []).map(v => (typeof v === "number" && Number.isFinite(v) ? v : null));
  const known = vals.filter(v => v != null), peak = known.length ? Math.max(...known) : 0, scale = Math.max(5, peak * 1.08);
  x.globalAlpha = ss((r - 0.4) / 0.3);
  font(29, 400); text("CPU history", left, top - 24, "#8ba3b1");
  text(known.length > 1 ? `peak ${Math.round(peak)}%` : "no history yet", right, top - 24, "#8ba3b1", "right");
  x.fillStyle = "rgba(150,190,210,.16)"; x.fillRect(left, bottom, right - left, 2);
  if (known.length > 1) {
    const bins = 150, pts = [];
    for (let i = 0; i < bins; i++) {
      const part = vals.slice(Math.floor(i * vals.length / bins), Math.max(Math.floor(i * vals.length / bins) + 1, Math.floor((i + 1) * vals.length / bins))).filter(v => v != null);
      pts.push(part.length ? [left + (right - left) * i / (bins - 1), bottom - (bottom - top) * part.reduce((a, b) => a + b, 0) / part.length / scale] : null);
    }
    x.save();
    x.beginPath(); x.rect(0, top - 14, left + (right - left) * ss((r - 0.4) / 0.6) + 6, H); x.clip();
    const fill = x.createLinearGradient(0, top, 0, bottom);
    fill.addColorStop(0, "rgba(53,224,161,.42)"); fill.addColorStop(1, "rgba(53,224,161,0)");
    let run = [];
    const flush = () => {
      if (run.length > 1) {
        x.beginPath(); run.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py)));
        x.strokeStyle = GOOD; x.lineWidth = 5; x.lineJoin = "round"; x.stroke();
        x.lineTo(run[run.length - 1][0], bottom); x.lineTo(run[0][0], bottom); x.closePath(); x.fillStyle = fill; x.fill();
      }
      run = [];
    };
    for (const p of pts) if (p) run.push(p); else flush();     // a gap in the data is a gap in the line
    flush();
    x.restore();
  }
  x.globalAlpha = 1;
}

function makeScreen(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = 1280; canvas.height = Math.round(1280 * h / w);
  const ctx = canvas.getContext("2d");
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const material = new THREE.MeshBasicMaterial({ map: tex, color: 0x000000 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  return {
    mesh,
    draw(d, r) {
      material.color.setScalar(1.5 * ss(r / 0.2));
      if (r > 0) { drawScreen(ctx, canvas.height, d, r); tex.needsUpdate = true; }
    },
  };
}

// ---- parts -------------------------------------------------------------------

const basis = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...x), new THREE.Vector3(...y), new THREE.Vector3(...z)));
const COLD = new THREE.Color(0x0b3a44), WARM = new THREE.Color(0xff8a2a).multiplyScalar(1.5), HOT = new THREE.Color(0xff3326).multiplyScalar(2.4);
// The vents glow with temperature, and are simply dark when it is unknown.
function heatColor(out, tempC) {
  if (tempC == null) return out.setHex(0x040506);
  const t = Math.min(1, Math.max(0, (tempC - 38) / 45));
  return t < 0.5 ? out.copy(COLD).lerp(WARM, t * 2) : out.copy(WARM).lerp(HOT, t * 2 - 1);
}

let _lid = null;
function lidDecal() {
  if (_lid) return _lid;
  _lid = canvasTex(1520, 1024, (x, w, h) => {
    x.clearRect(0, 0, w, h);
    x.textBaseline = "alphabetic";
    x.fillStyle = "#dfe3e8"; x.font = "bold 92px system-ui, sans-serif"; x.fillText("ThinkPad", 84, 164);
    x.fillStyle = "#c3c8cf"; x.font = "italic bold 64px system-ui, sans-serif"; x.textAlign = "right"; x.fillText("lenovo", w - 84, h - 84);
  });
  _lid.userData = { shared: true };
  return _lid;
}

let _legends = null;
const KEY_ROWS = [
  "Esc F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 Ins Del",
  "` 1 2 3 4 5 6 7 8 9 0 - = ⌫:2",
  "Tab:1.5 Q W E R T Y U I O P [ ] \\:1.5",
  "Caps:1.75 A S D F G H J K L ; ' Enter:2.25",
  "Shift:2.25 Z X C V B N M , . / Shift:2.75",
  "Fn Ctrl:1.25 ⊞ Alt:1.25 :4.5 Alt:1.25 PrtSc Ctrl:1.25 ◀ ▶:1.5",
].map(r => r.split(" ").map(k => { const i = k.lastIndexOf(":"); return i >= 0 && k.length > 1 ? [k.slice(0, i), +k.slice(i + 1)] : [k, 1]; }));
function legends() {
  if (_legends) return _legends;
  _legends = canvasTex(1500, 600, (x, w, h) => {
    x.clearRect(0, 0, w, h);
    x.fillStyle = "#dbe7ee"; x.textBaseline = "middle"; x.textAlign = "left";
    KEY_ROWS.forEach((row, r) => {
      let u = 0;
      for (const [label, wide] of row) { x.font = `500 ${label.length > 1 ? 24 : 36}px system-ui, sans-serif`; x.fillText(label, u * 100 + 20, r * 100 + 40); u += wide; }
    });
  });
  _legends.userData = { shared: true };
  return _legends;
}

// ---- ThinkPad ----------------------------------------------------------------
// Lies flat with its hinge at the back (-z). setOpen(0..1) swings the lid.
const LW = 1.96, LD = 1.34, BASE_H = 0.088, LID_H = 0.042;
function buildLaptop() {
  const group = new THREE.Group();
  const shell = mat(0x14161a, { metalness: 0.15, roughness: 0.48, bumpMap: grain(), bumpScale: 0.35 });
  const rubber = mat(0x1b1e23, { envMapIntensity: 1.7, metalness: 0.1, roughness: 0.5, bumpMap: grain(), bumpScale: 0.3 });
  const black = mat(0x050607, { roughness: 0.8, metalness: 0 });
  const steel = mat(0xaeb4bd, { metalness: 0.95, roughness: 0.25 });
  const red = mat(0xd3131c, { metalness: 0, roughness: 0.45, emissive: 0x7a0008, emissiveIntensity: 0.6 });

  const base = new THREE.Mesh(roundedSlab(LW, LD, BASE_H, 0.06, 0.014), shell);
  base.position.y = 0.018;
  group.add(base);
  for (const fx of [-0.82, 0.82]) for (const fz of [-0.52, 0.55]) group.add(box(0.16, 0.02, 0.05, black, fx, 0.01, fz));
  const top = BASE_H + 0.018;

  // keyboard: a sunken well with a faint backlight, one rounded cap per key
  const U = 0.1115, V = 0.099, KX = -7.5 * U, KZ = -0.49;
  group.add(box(15.2 * U, 0.004, 6.2 * V, black, 0, top, KZ + 3 * V));
  const back = new THREE.Mesh(new THREE.PlaneGeometry(15.1 * U, 6.1 * V), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xbfe9ff).multiplyScalar(0.10) }));
  back.rotation.x = -Math.PI / 2; back.position.set(0, top + 0.003, KZ + 3 * V);
  group.add(back);
  const count = KEY_ROWS.reduce((a, r) => a + r.length, 0);
  const caps = new THREE.InstancedMesh(roundedSlab(1, 1, 0.02, 0.12, 0.004), mat(0x17191d, { roughness: 0.55, metalness: 0.05 }), count);
  const m4 = new THREE.Matrix4(), white = new THREE.Color(1, 1, 1), blue = new THREE.Color(0.55, 1.1, 2.6);
  let k = 0;
  KEY_ROWS.forEach((row, r) => {
    let u = 0;
    for (const [label, wide] of row) {
      m4.makeScale(wide * U - 0.014, 1, V - 0.014).setPosition(KX + (u + wide / 2) * U, top + 0.003, KZ + (r + 0.5) * V);
      caps.setMatrixAt(k, m4); caps.setColorAt(k++, label === "Enter" ? blue : white);
      u += wide;
    }
  });
  group.add(caps);
  const marks = new THREE.Mesh(new THREE.PlaneGeometry(15 * U, 6 * V), new THREE.MeshBasicMaterial({ map: legends(), transparent: true, depthWrite: false, opacity: 0.85 }));
  marks.rotation.x = -Math.PI / 2; marks.position.set(0, top + 0.0265, KZ + 3 * V);
  group.add(marks);
  const nub = new THREE.Mesh(new THREE.SphereGeometry(0.019, 16, 10), red);
  nub.scale.y = 0.7; nub.position.set(KX + 6.25 * U, top + 0.028, KZ + 3.9 * V);
  group.add(nub);
  // trackpad, with the TrackPoint's own buttons above it
  group.add(new THREE.Mesh(roundedSlab(0.60, 0.30, 0.004, 0.02, 0.001), mat(0x1b1d21, { roughness: 0.35, metalness: 0.2 })).translateY(top).translateZ(0.445).translateX(-0.09));
  for (const [dx, w] of [[-0.21, 0.2], [0, 0.16], [0.21, 0.2]]) {
    group.add(box(w, 0.012, 0.05, rubber, -0.09 + dx, top + 0.003, 0.262));
    if (dx) group.add(box(w - 0.02, 0.003, 0.006, red, -0.09 + dx, top + 0.0095, 0.284));
  }
  const badge = new THREE.Mesh(new THREE.PlaneGeometry(0.30, 0.07), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, map: canvasTex(384, 90, x => {
    x.fillStyle = "#c9d0d8"; x.font = "bold 62px system-ui, sans-serif"; x.textBaseline = "middle"; x.fillText("ThinkPad", 8, 48);
  }) }));
  badge.rotation.x = -Math.PI / 2; badge.position.set(0.74, top + 0.002, 0.55);
  group.add(badge);

  // sides: vents on the left that glow with temperature, ports on the right
  const hot = new THREE.MeshBasicMaterial({ color: 0x040506 });
  for (let i = 0; i < 11; i++) group.add(box(0.006, 0.046, 0.017, hot, -LW / 2 - 0.013, 0.06, -0.50 + i * 0.033));
  group.add(box(0.006, 0.036, 0.09, steel, -LW / 2 - 0.013, 0.058, 0.02));
  for (const z of [-0.42, -0.24, -0.06]) {
    group.add(box(0.006, 0.036, 0.09, steel, LW / 2 + 0.013, 0.058, z), box(0.008, 0.020, 0.072, black, LW / 2 + 0.013, 0.058, z), box(0.009, 0.007, 0.06, mat(0x2a62d4), LW / 2 + 0.013, 0.062, z));
  }
  const lamp = new THREE.MeshBasicMaterial({ color: 0x050607 });
  const lampMesh = new THREE.Mesh(new THREE.CircleGeometry(0.011, 14), lamp);
  lampMesh.rotation.x = -Math.PI / 2; lampMesh.position.set(0.90, top + 0.002, -0.60);
  group.add(lampMesh);

  // hinges and lid
  const HZ = -LD / 2 + 0.045;
  for (const x of [-0.66, 0.66]) {
    const h = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.24, 20), steel);
    h.rotation.z = Math.PI / 2; h.position.set(x, top + 0.004, HZ);
    group.add(h);
  }
  const lid = new THREE.Group();
  lid.position.set(0, top + 0.006, HZ);
  const cz = LD / 2 - 0.045;                     // the lid's centre, from the hinge
  const cover = new THREE.Mesh(roundedSlab(LW, LD - 0.02, LID_H, 0.06, 0.012), rubber);
  cover.position.set(0, 0.002, cz);
  const bezel = new THREE.Mesh(roundedSlab(LW - 0.05, LD - 0.07, 0.004, 0.045, 0.001), black);
  bezel.position.set(0, -0.0015, cz);
  const screen = makeScreen(LW - 0.17, (LW - 0.17) * 0.625);
  screen.mesh.quaternion.copy(basis([1, 0, 0], [0, 0, 1], [0, -1, 0]));
  screen.mesh.position.set(0, -0.0035, cz + 0.015);
  const decal = new THREE.Mesh(new THREE.PlaneGeometry(LW - 0.06, LD - 0.06), mat(0xffffff, { map: lidDecal(), transparent: true, depthWrite: false, metalness: 0.6, roughness: 0.35 }));
  decal.quaternion.copy(basis([-1, 0, 0], [0, 0, 1], [0, 1, 0]));
  decal.position.set(0, LID_H + 0.0045, cz);
  // the red dot of the i: lit while the machine runs, like the real one
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0125, 16), new THREE.MeshBasicMaterial({ color: 0x5a0a0d }));
  dot.quaternion.copy(decal.quaternion);
  const PX = (LW - 0.06) / 1520, meas = document.createElement("canvas").getContext("2d");
  meas.font = "bold 92px system-ui, sans-serif";
  const ix = 84 + meas.measureText("Th").width + meas.measureText("i").width / 2;
  dot.position.set(-(ix - 760) * PX, LID_H + 0.006, cz + (512 - (164 - 74)) * PX);
  lid.add(cover, bezel, screen.mesh, decal, dot);
  group.add(lid);

  return {
    group, screen, depth: LD, rear: -0.72, view: { y: 0.72, z: -0.75, d: 3.1 }, size: [2.1, 1.5, 1.9],
    setOpen(o) { lid.rotation.x = -o * 1.90; },
    update(ind, asleep) {
      const on = ind.ready && !asleep;
      heatColor(hot.color, on ? ind.tempC : null);
      lamp.color.set(on ? GOOD : "#050607").multiplyScalar(on ? 1.8 : 1);
      dot.material.color.setHex(on ? 0xff1a20 : 0x5a0a0d).multiplyScalar(on ? 2.2 : 1);
    },
  };
}

// ---- machines without a screen of their own get a monitor ------------------------

function addMonitor(group) {
  const W = 2.12, H = 1.21, Y = 1.06, Z = -0.52;
  const dark = mat(0x22252a, { metalness: 0.5, roughness: 0.38 });
  const g = new THREE.Group();
  const shell = new THREE.Mesh(roundedSlab(W, H, 0.045, 0.035, 0.01), dark);
  shell.rotation.x = Math.PI / 2; shell.position.z = -0.05;
  const screen = makeScreen(W - 0.05, H - 0.05);
  screen.mesh.position.z = 0.0062;
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.012, H - 0.012), mat(0x030405, { roughness: 0.3, metalness: 0 }));
  glass.position.z = 0.0052;
  g.add(shell, glass, screen.mesh);
  g.position.set(0, Y, Z); g.rotation.x = -0.05;
  group.add(g);
  const alu = mat(0x9aa2ad, { metalness: 0.95, roughness: 0.28 });
  const neck = box(0.17, 0.72, 0.035, alu, 0, 0.37, Z - 0.15); neck.rotation.x = 0.05;
  const foot = new THREE.Mesh(roundedSlab(0.95, 0.5, 0.022, 0.05, 0.006), alu);
  foot.position.set(0, 0, Z - 0.05);
  group.add(neck, foot);
  return { screen, depth: 1.34, rear: -0.86, view: { y: Y, z: Z, d: 3.1 }, size: [2.2, 1.75, 1.9], setOpen() {} };
}
const BLACK = new THREE.Color(0x050607);
const lampColor = (m, on) => { if (on) m.color.set(GOOD).multiplyScalar(1.8); else m.color.copy(BLACK); };

// Lenovo ThinkCentre M720q Tiny, drawn from photos: honeycomb front, port
// panel, red tab, the full rear port row.
function buildMiniPc() {
  const group = new THREE.Group(), pc = new THREE.Group();
  const W = 1.0, D = 1.02, H = 0.205, FOOT = 0.012;
  const tex = m720qTextures();
  const shell = mat(0x17191d, { metalness: 0.2, roughness: 0.46, bumpMap: grain(), bumpScale: 0.35 });
  const chassis = new THREE.Mesh(roundedSlab(W, D, H - FOOT, 0.045), shell);
  chassis.position.y = FOOT;
  pc.add(chassis);
  for (const fx of [-0.4, 0.4]) for (const fz of [-0.4, 0.4]) pc.add(box(0.09, FOOT, 0.09, mat(0x0a0a0b, { roughness: 0.9 }), fx, FOOT / 2, fz));
  const faceH = H - FOOT - 0.03, faceY = FOOT + (H - FOOT) / 2 - 0.004;
  const face = map => mat(0xffffff, { map, roughness: 0.55, metalness: 0.15 });
  const front = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.03, faceH), face(tex.front));
  front.position.set(0, faceY, D / 2 + 0.0105);
  const rear = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.03, faceH), face(tex.rear));
  rear.rotation.y = Math.PI; rear.position.set(0, faceY, -D / 2 - 0.0105);
  const lid = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.02, D - 0.02), face(tex.lid));
  lid.rotation.x = -Math.PI / 2; lid.position.set(0, H + 0.0015, 0);
  pc.add(front, rear, lid, box(0.034, 0.12, 0.014, mat(0xd32323, { roughness: 0.45, emissive: 0x7a0008, emissiveIntensity: 0.4 }), 0.085, faceY - 0.005, D / 2 + 0.008));
  const lamp = new THREE.MeshBasicMaterial({ color: 0x050607 });
  const power = new THREE.Mesh(new THREE.RingGeometry(0.024, 0.030, 28), lamp);
  power.position.set(-0.485 + 150 / 1600 * (W - 0.03), faceY + faceH * (0.5 - 214 / 304), D / 2 + 0.013);
  pc.add(power);
  // warmth leaves by the grille along the bottom of the front
  const hot = new THREE.MeshBasicMaterial({ color: 0x040506 });
  pc.add(box(W - 0.12, 0.006, 0.006, hot, 0, FOOT + 0.002, D / 2 + 0.004));
  pc.position.set(0, 0, 0.12);
  group.add(pc);
  return {
    group, ...addMonitor(group),
    update(ind) { lampColor(lamp, ind.ready); heatColor(hot.color, ind.ready ? ind.tempC : null); },
  };
}

function buildSbc() {
  const group = new THREE.Group(), pi = new THREE.Group();
  pi.add(new THREE.Mesh(roundedSlab(1.2, 0.8, 0.03, 0.05, 0.004), mat(0x0c6b40, { roughness: 0.4 })));
  const chip = mat(0x15181d, { metalness: 0.5 }), metal = mat(0xb8c0ca, { metalness: 0.95, roughness: 0.25 }), gold = mat(0xd9b25a, { metalness: 1, roughness: 0.3 });
  pi.add(box(0.16, 0.03, 0.16, chip, 0.25, 0.05, -0.15), box(0.24, 0.17, 0.24, metal, 0.52, 0.11, 0.22), box(0.24, 0.19, 0.2, metal, 0.52, 0.12, -0.08), box(0.16, 0.06, 0.12, metal, -0.42, 0.06, 0.36), box(0.12, 0.05, 0.12, metal, -0.12, 0.055, 0.36));
  pi.add(box(1.0, 0.03, 0.07, chip, -0.06, 0.05, -0.35));
  for (let i = 0; i < 20; i++) pi.add(box(0.014, 0.05, 0.014, gold, -0.53 + i * 0.05, 0.09, -0.335), box(0.014, 0.05, 0.014, gold, -0.53 + i * 0.05, 0.09, -0.365));
  for (let i = 0; i < 8; i++) pi.add(box(0.31, 0.12, 0.014, metal, -0.12, 0.10, -0.12 + i * 0.038));
  const lamp = new THREE.MeshBasicMaterial({ color: 0x050607 }), hot = new THREE.MeshBasicMaterial({ color: 0x040506 });
  pi.add(box(0.03, 0.012, 0.02, lamp, -0.55, 0.04, 0.30), box(0.33, 0.006, 0.3, hot, -0.12, 0.04, 0.013));
  pi.position.set(0, 0.02, 0.28);
  group.add(pi);
  return { group, ...addMonitor(group), update(ind) { lampColor(lamp, ind.ready); heatColor(hot.color, ind.ready ? ind.tempC : null); } };
}

function buildServer() {
  const group = new THREE.Group(), u = new THREE.Group();
  u.add(new THREE.Mesh(roundedSlab(1.9, 1.15, 0.24, 0.02, 0.008), mat(0x3a4048, { metalness: 0.85, roughness: 0.32 })));
  const tray = mat(0x111418, { metalness: 0.4 }), latch = mat(0x9aa2ad, { metalness: 0.95, roughness: 0.25 }), leds = [];
  for (let i = 0; i < 8; i++) {
    const x = -0.72 + i * 0.2, l = new THREE.MeshBasicMaterial({ color: 0x050607 });
    u.add(box(0.185, 0.17, 0.014, tray, x, 0.12, 0.588), box(0.012, 0.13, 0.016, latch, x + 0.075, 0.12, 0.592), box(0.014, 0.014, 0.004, l, x - 0.07, 0.185, 0.597));
    leds.push(l);
  }
  const hot = new THREE.MeshBasicMaterial({ color: 0x040506 });
  for (let i = 0; i < 5; i++) u.add(box(0.012, 0.13, 0.004, hot, 0.86 + i * 0.018, 0.12, 0.585));
  u.position.z = 0.12;
  group.add(u);
  return { group, ...addMonitor(group), update(ind) { for (const l of leds) lampColor(l, ind.ready); heatColor(hot.color, ind.ready ? ind.tempC : null); } };
}

// A virtual machine has no body, so it is a block of glass with its load inside.
function buildVm() {
  const group = new THREE.Group();
  const glass = new THREE.Mesh(roundedSlab(1.0, 0.8, 0.34, 0.06, 0.02), mat(0x9fe8ff, { transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.1, depthWrite: false }));
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial({ color: 0x050607 }));
  glass.position.z = core.position.z = 0.25; core.position.y = 0.18;
  group.add(core, glass);
  return { group, ...addMonitor(group), update(ind) { lampColor(core.material, ind.ready); core.scale.setScalar(ind.ready && ind.cpu != null ? 0.6 + ind.cpu * 0.6 : 0.5); } };
}

// An unrecognised device is shown as a laptop: that is what a homelab node
// most likely is.
export const BUILDERS = { laptop: buildLaptop, generic: buildLaptop, minipc: buildMiniPc, sbc: buildSbc, server: buildServer, vm: buildVm };

// ---- deck furniture ----------------------------------------------------------------

// The switch every running machine is wired to.
export function buildSwitch(ports) {
  const g = new THREE.Group(), W = Math.max(1.5, ports * 0.17 + 0.5);
  g.add(new THREE.Mesh(roundedSlab(W, 0.5, 0.17, 0.03, 0.01), mat(0x2b3442, { metalness: 0.75, roughness: 0.3 })));
  const black = mat(0x040506, { roughness: 0.8 }), steel = mat(0xaeb4bd, { metalness: 0.95, roughness: 0.25 }), leds = [], at = [];
  for (let i = 0; i < ports; i++) {
    const x = (i - (ports - 1) / 2) * 0.17, m = new THREE.MeshBasicMaterial({ color: 0x050607 });
    g.add(box(0.125, 0.085, 0.01, steel, x, 0.07, 0.262), box(0.10, 0.062, 0.012, black, x, 0.07, 0.263), box(0.05, 0.012, 0.006, m, x, 0.135, 0.263));
    leds.push(m); at.push(x);
  }
  return { group: g, leds, at, half: W / 2 };
}

// The step a raised arc stands on.
export function buildStep(w, h, d) {
  return new THREE.Mesh(roundedSlab(w, d, h, 0.35, 0.02), mat(0x14181e, { metalness: 0.3, roughness: 0.34 }));
}

// Where machines that are switched off for now are kept: a low plinth with
// steel rails, one slot each.
export const RACK_TOP = 0.46;
export function buildRack(count, pitch) {
  const g = new THREE.Group(), W = count * pitch + 1.1;
  const steel = mat(0x2a2e35, { metalness: 0.8, roughness: 0.35 });
  const foot = new THREE.Mesh(roundedSlab(W, 1.62, RACK_TOP, 0.08, 0.014), mat(0x14171c, { metalness: 0.35, roughness: 0.38 }));
  g.add(foot);
  for (const z of [-0.45, 0.45]) {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, W - 0.16, 10), mat(0xaeb4bd, { metalness: 0.95, roughness: 0.25 }));
    rail.rotation.z = Math.PI / 2; rail.position.set(0, RACK_TOP + 0.17, z);
    g.add(rail);
    for (const x of [-1, 1]) g.add(box(0.035, 0.2, 0.035, steel, x * (W / 2 - 0.1), RACK_TOP + 0.09, z));
  }
  return g;
}

// A name set in a bar of dark glass. Redrawn only when something on it changes.
export function makePlate(w, h, px) {
  const c = document.createElement("canvas");
  c.width = px; c.height = Math.round(px * h / w);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  let key = "";
  return {
    mesh,
    set(name, right, color, dim, force) {
      const now = [name, right, color, dim].join("\n");
      if (now === key && !force) return;
      key = now;
      const x = c.getContext("2d"), H = c.height;
      x.clearRect(0, 0, c.width, H);
      x.fillStyle = dim ? "rgba(8,12,17,.9)" : "rgba(7,12,17,.86)";
      x.beginPath(); x.roundRect(0, 0, c.width, H, H * 0.24); x.fill();
      x.textBaseline = "middle";
      x.font = `600 ${H * 0.58}px ${FONT}`;
      if (dim) { x.textAlign = "center"; x.fillStyle = "#93a3af"; x.fillText(name, c.width / 2, H * 0.54, c.width * 0.88); }
      else {
        x.fillStyle = color; x.beginPath(); x.arc(H * 0.52, H / 2, H * 0.13, 0, 7); x.fill();
        x.textAlign = "left"; x.fillStyle = "#ffffff"; x.fillText(name, H * 0.9, H * 0.54, c.width * 0.55);
        x.font = `500 ${H * 0.44}px ${FONT}`;
        x.textAlign = "right"; x.fillStyle = color; x.fillText(right, c.width - H * 0.45, H * 0.54, c.width * 0.4);
      }
      tex.needsUpdate = true;
    },
  };
}

export function podTiles(count) {
  const mesh = new THREE.InstancedMesh(roundedSlab(0.088, 0.088, 0.012, 0.018, 0.003), new THREE.MeshBasicMaterial({ color: 0xffffff }), count);
  mesh.layers.set(1);
  return mesh;
}
