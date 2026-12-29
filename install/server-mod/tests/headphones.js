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

test("EQ recall: every hardware jack is down during the shared switch, independent of file order", async () => {
  const curve = (db) => JSON.stringify([1, -10, ...Array(9).fill([2000, 0, 1]).flat(), 12000, db, 2]);
  for (const lite of [true, false]) for (const count of [3, 10]) {
    const previous = count === 3 ? 10 : 3;
    const key = "dlzmod.eqBands", strip = "m.eq.b10.gain";
    const state = { [key]: previous, [strip]: previous === 3 ? 15 : 0 };
    const jacks = Array.from({ length: lite ? 2 : 4 }, (_, i) => "dlzmod.hp." + i + ".");
    for (let j = 0; j < 4; j++) {
      const base = "dlzmod.hp." + j + ".";
      state[base + "live"] = curve(previous === 3 ? 6 : 0);
      state[base + "fade"] = 0;
      state[base + "1"] = "";
    }
    const p = jacks.at(-1), raw = curve(count === 3 ? 6 : 0);
    const mix = { [strip]: count === 3 ? 15 : 0, [key]: count, [p + "live"]: raw,
      [p + "1"]: JSON.stringify(["New", JSON.parse(raw)]), "m.eq.b10.freq": 12000, "m.eq.b10.q": 2 };
    if (lite) mix["dlzmod.hp.2.live"] = raw;
    state["m.eq.b10.freq"] = 1000;
    state["m.eq.b10.q"] = 1;
    const timers = [], writes = [], saves = [];
    const set = (k, v) => {
      state[k] = v;
      writes.push({ k, ...state });
    };
    const io = { state: () => state, seed() {}, pad() {}, save: () => saves.push({ ...state }) };
    ctx.isDLZLite = lite;
    const merged = ctx.DLZMOD_settingsMerge(state, mix);
    const load = ctx.DLZMOD_settingsApplySaved(io, merged.state, set, (f) => timers.push(f), merged.headphones);
    while (timers.length) timers.shift()();
    await load;
    for (const step of writes) {
      if (step.k === key || step.k.endsWith(".live") || step.k.endsWith(".1")) {
        assert.ok(jacks.every((jack) => step[jack + "fade"] === -90));
      }
      if (step[key] === 10) assert.strictEqual(step[strip], 0, "a hidden master gain never goes live");
      if (step[key] === 10) assert.strictEqual(JSON.parse(step[p + "live"])[30], 0);
      assert.ok(!step.k.startsWith("dlzmod.hp.2.") || !lite);
    }
    assert.strictEqual(saves.length, 1);
    assert.strictEqual(saves[0][key], count);
    assert.strictEqual(saves[0][p + "live"], raw);
    assert.strictEqual(saves[0][p + "1"], mix[p + "1"]);
    for (const jack of jacks) assert.strictEqual(saves[0][jack + "fade"], 0);
    delete ctx.isDLZLite;
  }
});

test("EQ settings: a count edit holds an in-flight Apply and coalesces later requests at low level", async () => {
  const key = "dlzmod.eqBands", base = "dlzmod.hp.0.", other = "dlzmod.hp.1.";
  const curve = (gain) => [1, -2, ...Array(9).fill([1000, 0, 1]).flat(), 12000, gain, 1];
  const initial = JSON.stringify(curve(6));
  const state = { [key]: 3, [base + "live"]: initial, [other + "live"]: initial,
    [base + "fade"]: 0, [other + "fade"]: 0 };
  const timers = [], log = [];
  const read = (k) => state[k];
  const write = (k, v) => { state[k] = v; log.push({ k, ...state }); };
  const later = (fn) => timers.push(fn);
  ctx.DLZMOD_hpChange({ jack: 0, values: curve(-1) }, read, write, true, later);
  assert.ok(ctx.DLZMOD_hpCountEdit(10, read, write, later));
  ctx.DLZMOD_hpChange({ jack: 0, values: curve(-3) }, read, write, true, later);
  ctx.DLZMOD_hpCountEdit(7, read, write, later);
  ctx.DLZMOD_hpCountEdit(10, read, write, later);
  const done = ctx.DLZMOD_hpBatch.done;
  assert.ok(ctx.DLZMOD_hpBusy());
  while (timers.length) timers.shift()();
  assert.ok(await done);
  for (const step of log) {
    if (step.k === key || step.k.endsWith(".live")) {
      assert.strictEqual(step[base + "fade"], -90);
      assert.strictEqual(step[other + "fade"], -90);
    }
    if (step[key] === 10) assert.strictEqual(JSON.parse(step[base + "live"])[30], -3);
  }
  assert.strictEqual(state[key], 10);
  assert.strictEqual(state[base + "fade"], 0);
  assert.strictEqual(state[other + "fade"], 0);
  assert.strictEqual(ctx.DLZMOD_hpBusy(), false);
});

test("EQ recall: failed switch or curve writes restore the old pair before any gain returns", async () => {
  const key = "dlzmod.eqBands", base = "dlzmod.hp.0.", live = base + "live", fade = base + "fade";
  const curve = (gain) => JSON.stringify([1, 0, ...Array(9).fill([200, 0, 1]).flat(), 12000, gain, 1]);
  for (const [start, fail] of [[10, key], [3, key], [10, live], [3, live], [10, base + "1"]]) {
    const old = { [key]: start, [live]: curve(start === 3 ? 6 : 0), [fade]: 0, [base + "1"]: "" };
    const state = { ...old }, timers = [], views = [];
    const set = (k, v) => {
      state[k] = v;
      views.push({ ...state });
      if (k === fail && v !== old[k]) throw new Error("write failed after publish");
    };
    const wanted = { [key]: start === 3 ? 10 : 3, [live]: curve(start === 3 ? 0 : 6),
      [base + "1"]: JSON.stringify(["Loaded", JSON.parse(curve(4))]) };
    const result = ctx.DLZMOD_hpRestore({ state: () => state }, wanted, set, (fn) => timers.push(fn));
    while (timers.length) timers.shift()();
    await assert.rejects(result, /headphone EQ change failed/);
    assert.deepStrictEqual(state, old);
    for (const step of views) {
      if (step[fade] <= -90) continue;
      assert.strictEqual(step[key], start);
      assert.strictEqual(step[live], old[live]);
    }
    assert.strictEqual(ctx.DLZMOD_hpBusy(), false);
  }
});

test("EQ recall: a failed rollback holds the output down until a new request completes", async () => {
  const key = "dlzmod.eqBands", live = "dlzmod.hp.0.live", fade = "dlzmod.hp.0.fade";
  const old = JSON.stringify([1, 0, ...Array(10).fill([500, 1, 1]).flat()]);
  const reduced = JSON.stringify([1, -4, ...Array(10).fill([500, 2, 1]).flat()]);
  const state = { [key]: 3, [live]: old, [fade]: 0 }, timers = [];
  const io = { state: () => state }, later = (fn) => timers.push(fn);
  const set = (k, v) => { state[k] = v; };
  const change = ctx.DLZMOD_hpRestore(io, { [key]: 10, [live]: reduced }, (k, v) => {
    if (k === key || (k === live && v === old)) throw new Error("cannot restore");
    set(k, v);
  }, later);
  while (timers.length) timers.shift()();
  await assert.rejects(change, /headphone EQ change failed/);
  assert.strictEqual(state[fade], -90);
  assert.ok(ctx.DLZMOD_saveDeferred(), "a partial pair cannot become the restart state");
  const retry = ctx.DLZMOD_hpRestore(io, { [key]: 3 }, set, later);
  assert.strictEqual(state[fade], -90);
  while (timers.length) timers.shift()();
  await retry;
  assert.strictEqual(state[fade], 0);
  assert.strictEqual(state[live], old);
});

test("EQ recall: a filter equal at merge is rechecked at switch, unrelated live changes stay", async () => {
  const key = "dlzmod.eqBands", profile = "dlzmod.hp.0.live", fade = "dlzmod.hp.0.fade";
  const master = "m.eq.b10.", boost = master + "gain", unrelated = "i.1.eq.b9.gain";
  const live = JSON.stringify([1, -12, ...Array(10).fill([500, 0, 1]).flat()]);
  const state = { [key]: 3, [profile]: live, [fade]: 0, [boost]: 0, [master + "freq"]: 1000, [master + "q"]: 1,
    [unrelated]: 1, "m.name": "mix" };
  const file = { [key]: 10, [boost]: 0, [master + "freq"]: 1000, [master + "q"]: 1 };
  const timers = [], writes = [], saved = [];
  const io = { state: () => state, seed() {}, pad() {}, save: () => saved.push({ ...state }) };
  const merged = ctx.DLZMOD_settingsMerge(state, file);
  const load = ctx.DLZMOD_settingsApplySaved(io, merged.state, (k, v) => {
    state[k] = v;
    writes.push({ k, ...state });
  }, (fn) => timers.push(fn), merged.headphones);
  assert.strictEqual(state[fade], -2);
  const local = { dlzmodLocal: true };
  assert.strictEqual(ctx.DLZMOD_keyAllowed(boost, 15, local), false);
  assert.strictEqual(ctx.DLZMOD_keyAllowed(master + "freq", 5000, {}), false);
  assert.strictEqual(ctx.DLZMOD_keyAllowed(unrelated, -2, local), true);
  assert.strictEqual(ctx.DLZMOD_keyAllowed("m.name", "new", local), true);
  assert.ok(ctx.DLZMOD_cmdAllowed({ SNAP_LOAD: true }, "SNAP_LOAD", { name: "Mix" }, local));
  const pending = { [boost]: 15, [master + "freq"]: 1000, [master + "q"]: 1, "m.name": "late" };
  ctx.DLZMOD_snapEq(pending);
  assert.deepStrictEqual(pending, { "m.name": "late" });
  state[boost] = 15;
  state[unrelated] = -2;
  state["m.name"] = "new";
  while (timers.length) timers.shift()();
  await load;
  for (const step of writes) if (step[key] === 10) assert.strictEqual(step[boost], 0);
  assert.strictEqual(saved[0][boost], 0);
  assert.strictEqual(saved[0][unrelated], -2);
  assert.strictEqual(saved[0]["m.name"], "new");
  assert.strictEqual(ctx.DLZMOD_keyAllowed(boost, 15, local), true);
  assert.strictEqual(ctx.DLZMOD_cmdAllowed({ SNAP_LOAD: true }, "SNAP_LOAD", { name: "Mix" }, local), "");
});

test("EQ recall: an ignored master filter cannot expose a hidden boost", async () => {
  const key = "dlzmod.eqBands", gain = "m.eq.b10.gain";
  const state = { [key]: 3, [gain]: 15 };
  const timers = [], counts = [];
  const set = (k, v) => {
    if (k === gain) return;
    if (k === key) counts.push(v);
    state[k] = v;
  };
  const load = ctx.DLZMOD_hpRestore({ state: () => state }, { [key]: 10 }, set, (fn) => timers.push(fn), { [gain]: 0 });
  while (timers.length) timers.shift()();
  await assert.rejects(load, /headphone EQ change failed/);
  assert.deepStrictEqual(counts, []);
  assert.strictEqual(state[key], 3);
  assert.strictEqual(state[gain], 15);
});

test("EQ recall: a failed fade-in blocks saving and permits both same-count and identical Apply retries", async () => {
  const key = "dlzmod.eqBands", profile = "dlzmod.hp.0.live", fade = "dlzmod.hp.0.fade";
  const curve = [1, -10, ...Array(10).fill([200, -1, 2]).flat()];
  for (const retry of ["count", "profile"]) {
    const state = { [key]: 3, [profile]: JSON.stringify(curve), [fade]: 0 };
    const timers = [], later = (fn) => timers.push(fn);
    const get = (k) => state[k], set = (k, v) => { state[k] = v; };
    let switched = false;
    const recovering = ctx.DLZMOD_hpRestore({ state: () => state }, { [key]: 10 }, (k, v) => {
      if (k === key && v === 10) switched = true;
      if (k === fade && v === -60 && switched) throw new Error("stuck level");
      set(k, v);
    }, later);
    while (timers.length) timers.shift()();
    await assert.rejects(recovering, /headphone EQ change failed/);
    assert.strictEqual(state[fade], -90);
    assert.ok(ctx.DLZMOD_saveDeferred());
    if (retry === "count") assert.ok(ctx.DLZMOD_hpCountEdit(10, get, set, later));
    else ctx.DLZMOD_hpChange({ jack: 0, values: curve }, get, set, false, later);
    assert.strictEqual(state[fade], -90);
    assert.ok(ctx.DLZMOD_saveDeferred());
    while (timers.length) timers.shift()();
    assert.strictEqual(state[fade], 0);
    assert.strictEqual(ctx.DLZMOD_saveDeferred(), false);
  }
});

test("EQ recovery: a second failed recall retains new safe strip and jack baselines for retry", async () => {
  const key = "dlzmod.eqBands", base = "dlzmod.hp.0.", live = base + "live", fade = base + "fade";
  const gain = "m.eq.b10.gain", slot = base + "1";
  const profile = (db) => JSON.stringify([1, -20, ...Array(9).fill([500, 0, 1]).flat(), 1000, db, 1]);
  for (const filter of [gain, live]) {
    const state = { [key]: 3, [live]: profile(0), [gain]: 0, [fade]: 0, [slot]: "" };
    const timers = [], writes = [];
    const later = (fn) => timers.push(fn), io = { state: () => state };
    const set = (k, v) => { state[k] = v; writes.push({ ...state }); };
    const drain = () => { while (timers.length) timers.shift()(); };
    let switched = false;
    const apply = ctx.DLZMOD_hpRestore(io, { [key]: 10 }, (k, v) => {
      if (k === key && v === 10) switched = true;
      if (k === fade && switched && v === -60) throw new Error("fade failure");
      set(k, v);
    }, later);
    drain();
    await assert.rejects(apply, /headphone EQ change failed/);
    assert.ok(ctx.DLZMOD_saveDeferred());
    const boost = filter === gain ? 15 : profile(6);
    const imported = { [key]: 3 };
    if (filter === live) imported[live] = boost;
    imported[slot] = JSON.stringify(["Late", JSON.parse(profile(1))]);
    const strips = filter === gain ? { [gain]: boost } : {};
    const error = ctx.DLZMOD_hpRestore(io, imported, (k, v) => {
      if (k === slot || (k === filter && v !== boost)) throw new Error("slot or rollback failure");
      set(k, v);
    }, later, strips);
    drain();
    await assert.rejects(error, /headphone EQ change failed/);
    assert.ok(ctx.DLZMOD_saveDeferred());
    assert.strictEqual(state[fade], -90);
    assert.strictEqual(state[key], 3, "count after " + filter + " failed");
    assert.strictEqual(state[filter], boost, "the rollback write was refused");
    assert.ok(ctx.DLZMOD_hpCountEdit(10, (k) => state[k], set, later));
    drain();
    assert.strictEqual(state[key], 10);
    assert.strictEqual(state[fade], 0);
    assert.strictEqual(state[slot], "");
    assert.strictEqual(ctx.DLZMOD_saveDeferred(), false);
    for (const step of writes) {
      if (step[key] !== 10) continue;
      assert.strictEqual(step[gain], 0);
      assert.strictEqual(step[live], profile(0));
    }
  }
});

test("EQ recall: two failed fade-ups and a failed second import never arm a rejected boost on retry", async () => {
  const key = "dlzmod.eqBands", gain = "m.eq.b10.gain", prefix = "dlzmod.hp.0.";
  const curve = (db) => JSON.stringify([1, -5, ...Array(9).fill([1000, 0, 1]).flat(), 15000, db, 1]);
  for (const first of [3, 10]) for (const stuck of [-60, -18]) {
    const state = { [key]: first, [gain]: 0, "m.eq.b10.freq": 15000, "m.eq.b10.q": 1 };
    const bases = [prefix, "dlzmod.hp.1."];
    for (const base of bases) {
      state[base + "live"] = curve(0);
      state[base + "fade"] = 0;
    }
    const timers = [], saves = [], events = [];
    const io = { state: () => state, seed() {}, pad() {}, save: () => saves.push({ ...state }) };
    const set = (k, v) => { state[k] = v; events.push({ k, ...state }); };
    const later = (fn) => timers.push(fn);
    const flush = () => { while (timers.length) timers.shift()(); };
    const fail = async (file) => {
      const merged = ctx.DLZMOD_settingsMerge(state, file);
      const load = ctx.DLZMOD_settingsApplySaved(io, merged.state, (k, v) => {
        if (k === bases[1] + "fade" && v === stuck && state[k] < v) throw new Error("return stuck");
        set(k, v);
      }, later, merged.headphones);
      flush();
      await assert.rejects(load, /headphone EQ change failed/);
      assert.ok(bases.every((base) => state[base + "fade"] === -90));
      assert.ok(ctx.DLZMOD_saveDeferred());
      assert.strictEqual(saves.length, 0);
    };
    if (first === 3) await fail({ [key]: 10 });
    await fail({ [key]: 3, [gain]: 15, "m.eq.b10.freq": 15000, "m.eq.b10.q": 1, [prefix + "live"]: curve(6) });
    assert.ok(ctx.DLZMOD_hpCountEdit(10, (k) => state[k], set, later));
    flush();
    assert.strictEqual(state[key], 10);
    assert.strictEqual(state[gain], 0);
    assert.strictEqual(state[prefix + "live"], curve(0));
    assert.ok(bases.every((base) => state[base + "fade"] === 0));
    assert.strictEqual(ctx.DLZMOD_saveDeferred(), false);
    for (const step of events) {
      if (step[key] === 10) assert.strictEqual(step[gain], 0);
      if (step[key] === 10) assert.strictEqual(step[prefix + "live"], curve(0));
      const rollback = step.k === gain || step.k === prefix + "live" || step.k === key;
      if (rollback) assert.ok(bases.every((base) => step[base + "fade"] === -90));
    }
  }
});
