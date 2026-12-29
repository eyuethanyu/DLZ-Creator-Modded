const assert = require("assert");
const { test, ctx, plain } = require("./harness");

test("headphones: a four-band mix recall leaves jack profiles alone and flattens bands 5 to 10", () => {
  const curve = [1, -6, ...Array(10).fill([1000, -1, 1]).flat()];
  const jack = { "dlzmod.hp.0.live": JSON.stringify(curve), "dlzmod.hp.3.2": JSON.stringify(["Studio", curve]) };
  const legacy = { "i.0.mix": 0.5 };
  for (let n = 1; n <= 4; n++) {
    const band = "i.0.eq.b" + n + ".";
    legacy[band + "gain"] = -n;
    legacy[band + "freq"] = 250 * n;
    legacy[band + "q"] = 1;
  }
  const snap = { ...legacy, ...jack };
  ctx.DLZMOD_snapEq(snap);
  const expected = { ...legacy };
  for (let n = 5; n <= 10; n++) expected["i.0.eq.b" + n + ".gain"] = 0;
  assert.deepStrictEqual(snap, expected, "only the strip EQ is recalled, preserving the four complete bands");
});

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
  b[30] = -6;
  d["dlzmod.eqBands"] = 3;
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
  assert.strictEqual(d["dlzmod.eqBands"], 3, "slot recall keeps the count");
  d["dlzmod.eqBands"] = 10;
  assert.strictEqual(JSON.parse(d[key + "live"])[30], -6, "the tenth boost/cut survives the change");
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

test("headphones: a settings import validates slots and live curves before touching an attenuated jack", async () => {
  const k = "dlzmod.hp.0.", liveKey = k + "live", fade = k + "fade";
  const active = [1, -30, ...Array(10).fill([1000, 0, 1]).flat()];
  const now = { [liveKey]: JSON.stringify(active), [fade]: 0, [k + "1"]: JSON.stringify(["Original", active]) };
  const wanted = active.slice();
  wanted[3] = 6;
  const raw = JSON.stringify(wanted), slot = JSON.stringify(["Stage", wanted]);
  const bad = ["{", "[1]", JSON.stringify([1, 25, ...active.slice(2)]), JSON.stringify([1, 0, ...active.slice(2, -1)])];
  for (const v of bad) {
    const r = ctx.DLZMOD_settingsMerge(now, { [liveKey]: v, [fade]: -90, [k + "1"]: v });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(r.state)), now);
  }
  const badSlot = JSON.stringify(["bad\nname", active]);
  assert.strictEqual(ctx.DLZMOD_hpSetting(k + "1", badSlot), false);
  const live = { state: () => now, seed: () => {}, pad: () => {} };
  const writes = [], timers = [];
  const set = (key, val) => { writes.push([key, val]); now[key] = val; };
  await ctx.DLZMOD_settingsApply(live, { [liveKey]: "{", [fade]: 0 }, set);
  assert.deepStrictEqual(writes, []);
  const merged = ctx.DLZMOD_settingsMerge(now, { [liveKey]: raw, [k + "1"]: slot });
  const done = ctx.DLZMOD_settingsApply(live, merged.state, set, (fn) => timers.push(fn));
  assert.strictEqual(now[liveKey], JSON.stringify(active));
  assert.ok(now[fade] < 0);
  while (timers.length) timers.shift()();
  await done;
  assert.strictEqual(now[k + "1"], slot);
  assert.strictEqual(now[liveKey], raw);
  assert.strictEqual(now[fade], 0);
  const i = writes.findIndex(([key]) => key === liveKey);
  assert.deepStrictEqual(writes[i - 1], [fade, -90]);
});

test("headphones: only a valid explicit live key may supersede an in-flight Apply during settings restore", async () => {
  const key = "dlzmod.hp.0.live", fade = "dlzmod.hp.0.fade";
  const active = [1, -20, ...Array(10).fill([1000, 0, 1]).flat()];
  const pending = active.slice();
  pending[1] = -24;
  const old = JSON.stringify(active), target = JSON.stringify(pending);
  const other = { "settings.rec.onetap": 1 };
  for (const [file, curves] of [[other, [target]], [{ ...other, [key]: "{" }, [target]],
    [{ ...other, [key]: old }, [target, old]]]) {
    const state = { [key]: old, [fade]: 0, "settings.rec.onetap": 0 };
    const timers = [], writes = [], saved = [];
    const later = (fn) => timers.push(fn);
    const set = (k, v) => { state[k] = v; if (k === key) writes.push(v); };
    const io = { state: () => state, seed: () => {}, pad: () => {}, save: () => saved.push({ ...state }) };
    ctx.DLZMOD_hpChange({ jack: 0, values: pending }, (k) => state[k], set, false, later);
    const merged = ctx.DLZMOD_settingsMerge(state, file);
    assert.strictEqual(merged.state[key], old, "same pre-ramp state for all files");
    assert.strictEqual(merged.headphones[key], curves.length === 2 ? old : undefined);
    const loaded = ctx.DLZMOD_settingsApplySaved(io, merged.state, set, later, merged.headphones);
    await Promise.resolve();
    assert.deepStrictEqual(saved, [], "no state saved before draining the jack queue");
    while (timers.length) timers.shift()();
    await loaded;
    assert.deepStrictEqual(writes, curves);
    assert.strictEqual(saved.length, 1);
    assert.strictEqual(saved[0][key], curves.at(-1));
    assert.strictEqual(saved[0][fade], 0);
    assert.strictEqual(saved[0]["settings.rec.onetap"], 1);
    assert.strictEqual(ctx.DLZMOD_hpBusy(), false);
  }
});

test("headphones: settings import after Apply finishes last, save waits for the jack to come back", async () => {
  const pk = "dlzmod.hp.0.", liveKey = pk + "live";
  const old = [1, -30, ...Array(10).fill([1000, 0, 1]).flat()];
  const curve = old.slice(), imported = old.slice();
  curve[1] = -15;
  imported[1] = 0;
  imported[2] = 1500;
  const state = { [liveKey]: JSON.stringify(old), [pk + "fade"]: 0 }, timers = [], saved = [];
  const read = (k) => state[k], write = (k, v) => { state[k] = v; }, later = (fn) => timers.push(fn);
  const io = { state: () => state, seed: () => {}, pad: () => {}, save: () => saved.push({ ...state }) };
  ctx.DLZMOD_hpChange({ jack: 0, values: curve }, read, write, false, later);
  assert.strictEqual(ctx.DLZMOD_hpBusy(), true);
  assert.strictEqual(await ctx.DLZMOD_save(false, {}), false);
  const loading = ctx.DLZMOD_settingsApplySaved(io, { [liveKey]: JSON.stringify(imported) }, write, later);
  assert.strictEqual(ctx.DLZMOD_settingsState.setting, true);
  ctx.DLZMOD_hpChange({ jack: 0, values: curve }, read, write, false, later);
  assert.deepStrictEqual(saved, []);
  while (timers.length) timers.shift()();
  await loading;
  assert.deepStrictEqual(saved, [{ [liveKey]: JSON.stringify(imported), [pk + "fade"]: 0 }]);
  assert.strictEqual(timers.length, 0);
  assert.strictEqual(ctx.DLZMOD_hpBusy(), false);
  assert.strictEqual(ctx.DLZMOD_settingsState.setting, false);
});
