import test from "node:test";
import assert from "node:assert/strict";
import { modelFor, nodeIndicators, podsByNode, roomAlert, layoutStage, cpuHistory, STAGE_PITCH, STAGE_ROW } from "./room3d-logic.js";

test("modelFor maps every device class the backend emits", () => {
  const want = { laptop: "laptop", tablet: "laptop", desktop: "minipc", "all-in-one": "minipc",
    "mini-pc": "minipc", "stick-pc": "minipc", sbc: "sbc", embedded: "sbc", server: "server", vm: "vm" };
  for (const [k, v] of Object.entries(want)) assert.equal(modelFor(k), v, k);
});

test("modelFor falls back to generic for null, empty, unknown and non-strings", () => {
  for (const v of [null, undefined, "", "toaster", 7, {}]) assert.equal(modelFor(v), "generic");
});

test("nodeIndicators keeps null as null, never 0", () => {
  const i = nodeIndicators({ ready: true, cpuPercent: null, memPercent: null, diskPercent: null, tempC: null, battery: null });
  assert.deepEqual(i, { ready: true, cpu: null, mem: null, disk: null, tempC: null, battery: null, charging: null });
});

test("nodeIndicators handles an entirely empty or missing node", () => {
  assert.equal(nodeIndicators(undefined).cpu, null);
  assert.equal(nodeIndicators({}).ready, false);
});

test("nodeIndicators clamps and rejects NaN/Infinity", () => {
  const i = nodeIndicators({ cpuPercent: 250, memPercent: -5, diskPercent: NaN, tempC: Infinity });
  assert.equal(i.cpu, 1);
  assert.equal(i.mem, 0);
  assert.equal(i.disk, null);
  assert.equal(i.tempC, null);
});

test("nodeIndicators reads battery and charging", () => {
  const a = nodeIndicators({ battery: { percent: 80, status: "Charging", acOnline: true } });
  assert.equal(a.battery, 0.8); assert.equal(a.charging, true);
  const b = nodeIndicators({ battery: { percent: 20, status: "Discharging", acOnline: false } });
  assert.equal(b.charging, false);
  const c = nodeIndicators({ battery: { percent: null, status: null, acOnline: null } });
  assert.equal(c.battery, null); assert.equal(c.charging, null);
});

test("podsByNode groups, counts unhealthy, skips unscheduled", () => {
  const m = podsByNode({ pods: [
    { node: "a", namespace: "x", name: "p1", healthy: true, restarts: 0 },
    { node: "a", namespace: "x", name: "p2", healthy: false, restarts: 3 },
    { node: "", namespace: "x", name: "p3", healthy: false },
    { node: "b", namespace: "y", name: "p4", healthy: true },
  ]});
  assert.equal(m.get("a").total, 2);
  assert.equal(m.get("a").unhealthy, 1);
  assert.equal(m.get("b").total, 1);
  assert.equal(m.size, 2);
});

test("podsByNode tolerates empty / missing snapshot", () => {
  assert.equal(podsByNode(null).size, 0);
  assert.equal(podsByNode({}).size, 0);
});

test("roomAlert", () => {
  assert.equal(roomAlert({}), "ok");
  assert.equal(roomAlert({ nodes: [{ ready: true }], pods: [], events: [] }), "ok");
  assert.equal(roomAlert({ nodes: [{ ready: false }] }), "bad");
  assert.equal(roomAlert({ workloads: [{ healthy: false }] }), "warn");
  assert.equal(roomAlert({ events: [{}] }), "warn");
});

const on = (name, extra) => ({ name, ready: true, ...extra });
const off = name => ({ name, ready: false, shutdown: true });

test("layoutStage is deterministic and order independent", () => {
  const nodes = [on("wk3"), on("wk10"), on("wk", { controlPlane: true }), on("wk1"), off("wk2")];
  assert.deepEqual(layoutStage(nodes), layoutStage([...nodes].reverse()));
});

test("layoutStage puts the control plane in the middle of the front row, others in numeric order", () => {
  const { slots } = layoutStage([on("wk10"), on("wk0", { controlPlane: true }), on("wk2"), on("wk1"), on("wk3")]);
  const row = slots.filter(s => s.row === 0).sort((a, b) => a.x - b.x);
  assert.deepEqual(row.map(s => s.name), ["wk1", "wk2", "wk0", "wk3", "wk10"]);
  assert.equal(row[2].x, 0);
  assert.ok(Math.abs(row[1].x - row[0].x - STAGE_PITCH) < 1e-9);
  assert.ok(Math.abs(row.reduce((a, s) => a + s.x, 0)) < 1e-9, "centred");
});

test("layoutStage racks planned shutdowns behind the stage but keeps failures on it", () => {
  const r = layoutStage([on("a"), { name: "b", ready: false }, off("c"), off("d")]);
  assert.equal(r.awake, 2);
  assert.equal(r.asleep, 2);
  const at = n => r.slots.find(s => s.name === n);
  assert.equal(at("b").asleep, false);
  assert.ok(at("c").asleep && at("c").z < at("a").z);
  assert.ok(Math.abs(at("c").x + at("d").x) < 1e-9);
  assert.ok(r.back < at("c").z);
});

test("layoutStage starts another arc, and gives every machine its own place", () => {
  const r = layoutStage(Array.from({ length: STAGE_ROW + 2 }, (_, i) => on("n" + i)));
  assert.equal(r.rows, 2);
  assert.equal(new Set(r.slots.map(s => s.x + ":" + s.z)).size, STAGE_ROW + 2);
  assert.deepEqual(r.arcs, [3, 4]);
  assert.ok(r.slots.filter(s => s.row === 1).every(s => s.y > 0), "the back arc is raised");
});

test("layoutStage balances six machines and keeps the control plane front and centre", () => {
  const r = layoutStage(["wk", "wk1", "wk2", "wk4", "wk5"].map(n => on(n)).concat(on("wk0", { controlPlane: true }), off("wk3")));
  assert.deepEqual(r.arcs, [3, 3]);
  const cp = r.slots.find(s => s.name === "wk0");
  assert.deepEqual([cp.row, cp.x, cp.y], [0, 0, 0]);
  assert.ok(r.slots.find(s => s.name === "wk3").y >= r.slots.find(s => s.name === "wk5").y);
});

test("layoutStage with no nodes, or only sleeping ones", () => {
  assert.deepEqual(layoutStage([]).slots, []);
  assert.deepEqual(layoutStage(undefined).slots, []);
  assert.equal(layoutStage([off("a")]).slots[0].x, 0);
});

test("cpuHistory averages reporting nodes, aligns newest samples and keeps gaps null", () => {
  const s = cpuPercent => ({ series: { cpuPercent } });
  assert.deepEqual(cpuHistory({ nodes: [s([10, 20, null, 40]), s([null, 40, null, 80])] }, 4).map(v => v && +v.toFixed(2)), [0.1, 0.3, null, 0.6]);
  assert.deepEqual(cpuHistory({ nodes: [s([0, 0, 50, 50]), s([100, 100])] }, 4), [0, 0, 0.75, 0.75]);
  assert.deepEqual(cpuHistory({ nodes: [{ ...s([50, 50]), shutdown: true }] }, 2), [null, null]);
  assert.deepEqual(cpuHistory(null, 2), [null, null]);
});

test("planned shutdown is neutral without hiding an active failure", () => {
  const snapshot = { nodes: [{ ready: false, shutdown: true }, { ready: true }],
    pods: [{ node: "off", shutdown: true, healthy: false }] };
  assert.equal(roomAlert(snapshot), "ok");
  assert.equal(podsByNode(snapshot).size, 0);
  snapshot.nodes[1].ready = false;
  assert.equal(roomAlert(snapshot), "bad");
});
