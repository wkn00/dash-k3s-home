// Pure logic for the 3D room: no WebGL, no DOM, so plain `node` can test it.
// The one rule carried over from the cards: unknown stays unknown. A null
// reading comes out as null, never as 0, so the renderer can draw "no data"
// instead of a confident empty bar.

const MODELS = {
  laptop: "laptop", tablet: "laptop",
  desktop: "minipc", "all-in-one": "minipc", "mini-pc": "minipc", "stick-pc": "minipc",
  sbc: "sbc", embedded: "sbc",
  server: "server",
  vm: "vm",
};

export function modelFor(deviceClass) {
  if (typeof deviceClass !== "string") return "generic";
  return MODELS[deviceClass.toLowerCase()] || "generic";
}

// Percent (0..100, possibly absurd) -> fraction 0..1, or null if unknown.
function fraction(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return Math.min(1, Math.max(0, v / 100));
}

export function nodeIndicators(node) {
  const n = node || {};
  const bat = n.battery || null;
  const temp = typeof n.tempC === "number" && Number.isFinite(n.tempC) ? n.tempC : null;
  const status = bat && typeof bat.status === "string" ? bat.status.toLowerCase() : null;
  return {
    ready: n.ready === true,
    cpu: fraction(n.cpuPercent),
    mem: fraction(n.memPercent),
    disk: fraction(n.diskPercent),
    tempC: temp,
    battery: bat ? fraction(bat.percent) : null,
    charging: bat ? (status ? status === "charging" : (typeof bat.acOnline === "boolean" ? bat.acOnline : null)) : null,
  };
}

// Pods grouped by node name. Pods with no node (Pending, unscheduled) are
// left out: there is nowhere in the room to put them.
export function podsByNode(snapshot) {
  const out = new Map();
  for (const p of (snapshot && snapshot.pods) || []) {
    if (!p || !p.node || p.shutdown) continue;
    let g = out.get(p.node);
    if (!g) { g = { total: 0, unhealthy: 0, pods: [] }; out.set(p.node, g); }
    g.total++;
    if (!p.healthy) g.unhealthy++;
    g.pods.push({ namespace: p.namespace, name: p.name, healthy: !!p.healthy, restarts: p.restarts || 0 });
  }
  return out;
}

// "bad" if a node is down, "warn" if anything is unhealthy or warning, else "ok".
export function roomAlert(snapshot) {
  const s = snapshot || {};
  if ((s.nodes || []).some(n => n && n.ready === false && !n.shutdown)) return "bad";
  const unhealthy = (s.workloads || []).some(w => w && w.healthy === false) ||
    (s.pods || []).some(p => p && !p.shutdown && p.healthy === false);
  if (unhealthy || (s.events || []).length > 0) return "warn";
  return "ok";
}

// ---- the stage -----------------------------------------------------------
// Machines that are on stand open on a deck, in shallow arcs facing the
// viewer, with the control plane in the middle of the front row. Machines
// that are off for a planned shutdown sleep on edge in a rack behind them.
// A machine that is down without being planned stays on stage: it is news.
export const STAGE_ROW = 5;       // most machines in one arc
export const STAGE_PITCH = 3.0;   // distance between neighbours in an arc
export const STAGE_GAP = 3.6;     // distance between arcs
export const STAGE_RISE = 1.05;   // each arc stands this much higher than the one in front
export const RACK_ROW = 14;       // sleeping machines per rack
export const RACK_PITCH = 0.62;
export const RACK_GAP = 1.9;

const byName = (a, b) => String(a.name).localeCompare(String(b.name), "en", { numeric: true });

// Deterministic and independent of input order.
export function layoutStage(nodes) {
  const sorted = [...(nodes || [])].sort(byName);
  const awake = sorted.filter(n => !n.shutdown), asleep = sorted.filter(n => n.shutdown);
  // the control plane leads, so it always lands in the front row
  const lead = awake.filter(n => n.controlPlane), rest = awake.filter(n => !n.controlPlane);
  const queue = [...lead, ...rest];
  const rows = Math.ceil(queue.length / STAGE_ROW);
  const slots = [], arcs = [];
  // as even as it goes, any extra to the back: six are three and three, not
  // five and one hidden behind them
  for (let r = 0, from = 0; r < rows; r++) {
    const size = Math.floor((queue.length + r) / rows);
    const row = queue.slice(from, from += size);
    arcs.push(size);
    // the first of the row takes the middle, the others keep name order around it
    const [first, ...others] = row;
    const mid = Math.floor((row.length - 1) / 2);
    others.splice(mid, 0, first);
    others.forEach((n, i) => {
      const x = (i - (row.length - 1) / 2) * STAGE_PITCH;
      slots.push({ name: n.name, asleep: false, row: r, x, y: r * STAGE_RISE, z: -r * STAGE_GAP + x * x * 0.035, yaw: -x * 0.075 || 0 });
    });
  }
  const backZ = -Math.max(0, rows - 1) * STAGE_GAP;
  const rackZ = rows ? backZ - 2.9 : 0;
  asleep.forEach((n, i) => {
    const r = Math.floor(i / RACK_ROW), inRow = Math.min(RACK_ROW, asleep.length - r * RACK_ROW);
    slots.push({ name: n.name, asleep: true, row: r, x: ((i % RACK_ROW) - (inRow - 1) / 2) * RACK_PITCH, y: Math.max(0, rows - 1) * STAGE_RISE, z: rackZ - r * RACK_GAP, yaw: 0 });
  });
  const racks = Math.ceil(asleep.length / RACK_ROW);
  const widest = Math.max(1, ...arcs);
  const rackHalf = asleep.length ? (Math.min(RACK_ROW, asleep.length) - 1) / 2 * RACK_PITCH + 0.9 : 0;
  return {
    slots, awake: awake.length, asleep: asleep.length, rows, arcs, racks, backZ, rackZ, rackHalf,
    half: Math.max((widest - 1) / 2 * STAGE_PITCH + 1.5, rackHalf),
    back: racks ? rackZ - (racks - 1) * RACK_GAP - 1.0 : backZ - 1.8,
  };
}

// The aurora is drawn from the cluster's recent CPU: the mean over the nodes
// that reported at each moment, resampled to `n` points, oldest first. A
// moment nobody reported stays null.
export function cpuHistory(snapshot, n = 64) {
  const all = ((snapshot && snapshot.nodes) || [])
    .filter(x => x && !x.shutdown && x.series && Array.isArray(x.series.cpuPercent) && x.series.cpuPercent.length)
    .map(x => x.series.cpuPercent);
  const longest = Math.max(0, ...all.map(s => s.length));
  return Array.from({ length: n }, (_, i) => {
    let sum = 0, count = 0;
    for (const s of all) {
      // series are aligned at their newest sample
      const from = Math.floor(i * longest / n) - (longest - s.length);
      const to = Math.max(from + 1, Math.floor((i + 1) * longest / n) - (longest - s.length));
      for (let k = Math.max(0, from); k < to && k < s.length; k++) {
        const v = fraction(s[k]);
        if (v != null) { sum += v; count++; }
      }
    }
    return count ? sum / count : null;
  });
}
