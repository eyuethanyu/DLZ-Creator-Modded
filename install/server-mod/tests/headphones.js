const assert = require("assert");
const { test, ctx, plain } = require("./harness");

test("headphones: flat defaults, saved curves outside snapshots, no client can write the internal keys", () => {
  const d = { mix: 1 };
  ctx.DLZMOD_hpDefaults(d);
  const snap = { ...d };
  ctx.DLZMOD_snapEq(snap);
  assert.deepStrictEqual(snap, { mix: 1 });
  for (let i = 0; i < 4; i++) {
    const prefix = "dlzmod.hp." + i + ".";
    assert.strictEqual(d[prefix + "live"], "");
    assert.strictEqual(d[prefix + "fade"], 0);
    assert.strictEqual(ctx.DLZMOD_keyAllowed(prefix + "live", "{}", Object.assign(() => {}, { dlzmodLocal: true })), false);
    assert.strictEqual(ctx.DLZMOD_settingsMomentary(prefix + "fade"), true);
    assert.strictEqual(ctx.DLZMOD_settingsMomentary(prefix + "live"), false);
    d[prefix + "fade"] = -60;
  }
  ctx.DLZMOD_hpStart((k) => d[k], (k, v) => { d[k] = v; });
  assert.strictEqual(d["dlzmod.hp.3.fade"], 0);
});

test("headphones: four jacks or two, save two profiles, ramp through a single switch per jack and reset", () => {
  const d = {}, queue = [], writes = [];
  ctx.DLZMOD_hpDefaults(d);
  const apply = (args, lite = false) => ctx.DLZMOD_hpChange(args, (k) => d[k], (k, v) => {
    d[k] = v;
    writes.push([k, v]);
  }, lite, (f) => queue.push(f));
  const drain = () => { while (queue.length) queue.shift()(); };
  const flat = [0, 0, ...Array(10).fill([1000, 0, 1]).flat()];
  const a = flat.slice(), b = flat.slice();
  a[0] = b[0] = 1;
  a[3] = -6;
  b[2] = 3600;
  b[3] = 4;
  b[1] = -8;
  apply({ jack: 3, values: a }, true);
  assert.strictEqual(writes.length, 0);
  apply({ jack: 3, values: a, slot: 1, name: "Studio" });
  apply({ jack: 3, values: b, slot: 2, name: "Travel" });
  assert.deepStrictEqual(JSON.parse(d["dlzmod.hp.3.1"]), ["Studio", a]);
  assert.deepStrictEqual(JSON.parse(d["dlzmod.hp.3.2"]), ["Travel", b]);
  assert.strictEqual(d["dlzmod.hp.3.live"], "");
  apply({ jack: 3, values: a });
  apply({ jack: 3, values: b });
  apply({ jack: 3, values: a });   // the last request wins while the previous change is settling
  assert.strictEqual(d["dlzmod.hp.3.live"], "", "the old curve until the jack is down");
  drain();
  assert.deepStrictEqual(JSON.parse(d["dlzmod.hp.3.live"]), a);
  const key = "dlzmod.hp.3.";
  const i = writes.findIndex(([k]) => k === key + "live");
  assert.deepStrictEqual(writes[i - 1], [key + "fade", -90]);
  assert.deepStrictEqual(writes.at(-1), [key + "fade", 0]);
  apply({ jack: 0, values: a }, true);
  apply({ jack: 3, values: JSON.parse(d[key + "2"])[1] });
  drain();
  assert.deepStrictEqual(JSON.parse(d[key + "live"]), b);
  apply({ jack: 3, values: flat });
  drain();
  assert.deepStrictEqual(JSON.parse(d[key + "live"]), flat);
  assert.deepStrictEqual(JSON.parse(d["dlzmod.hp.0.live"]), a);
  assert.strictEqual(d["dlzmod.hp.1.live"], "");
  assert.strictEqual(d["dlzmod.hp.2.live"], "");
  const restart = Object.assign(plain(ctx.DLZMOD_hpKeys()), JSON.parse(JSON.stringify(d)));
  assert.deepStrictEqual(restart, d);
});

test("headphones: reject incomplete, nonnumeric and out of range curves, bad slots, names and jacks", () => {
  const v = [1, 0, ...Array(10).fill([1000, 0, 1]).flat()];
  const bad = [null, "[]", {}, [], v.slice(1), v.concat(1)];
  for (const [i, value] of [[0, 2], [1, 0.1], [1, -31], [2, 10], [29, 20001], [3, NaN], [3, "0"], [4, -1], [31, 16]]) {
    const a = v.slice();
    a[i] = value;
    bad.push(a);
  }
  const changes = [];
  const options = [null, {}, ...bad.map((values) => ({ jack: 1, values })),
    ...[-1, 4, "1", 0.5].map((jack) => ({ jack, values: v })),
    ...["", "\n", "x".repeat(19), 10].map((name) => ({ jack: 2, slot: 1, values: v, name })),
    { jack: 1, slot: 5, values: v, name: "Studio" }];
  for (const args of options) ctx.DLZMOD_hpChange(args, () => "", (...args) => changes.push(args), false);
  assert.deepStrictEqual(changes, []);
  assert.strictEqual(ctx.DLZMOD_hpOn("broken"), false);
  assert.strictEqual(ctx.DLZMOD_hpOn(JSON.stringify(v)), 1);
  v[0] = 0;
  ctx.DLZMOD_hpChange({ jack: 1, values: v }, () => "bad", (k, x) => changes.push([k, x]), false);
  assert.deepStrictEqual(changes, [["dlzmod.hp.1.live", JSON.stringify(v)]]);
});
