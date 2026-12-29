// Tests for knobs on the mod's own pages (dlzmod-header.js).
const assert = require("assert");
const { test, ctx, ui } = require("./harness");

test("EQ: missing bands are flat in both forms, on Data.apply's dB scale", () => {
  const { DLZMOD_eqOld: old, Data } = ctx;
  assert.strictEqual(old(null), null);
  const comp = { thresh: -30 };
  assert.strictEqual(old(comp), comp);
  const flat = Object.fromEntries(Array.from({ length: 7 }, (_, i) => ["b" + (i + 4) + ".gain", 0]));
  const eq = { "b1.gain": 2 };
  assert.deepStrictEqual({ ...old(eq) }, { ...eq, ...flat });
  assert.deepStrictEqual({ ...eq }, { "b1.gain": 2 }, "the saved preset stays as it is");
  const channel = old({ "eq.b1.gain": 2, "eq.b4.gain": -3, "eq.b4.freq": 10000, "eq.b4.q": 1,
    "eq.b5.gain": null, "eq.b10.gain": "oops" });
  assert.strictEqual(channel["eq.b4.gain"], -3);
  for (let n = 5; n <= 10; n++) assert.strictEqual(channel["eq.b" + n + ".gain"], 0);
  const broken = old({ "b1.gain": 0, "b9.gain": 4, "b9.q": -0.1, "b10.gain": 2, "b10.freq": null });
  assert.strictEqual(broken["b9.gain"], 0);
  assert.strictEqual(broken["b10.gain"], 0);
  assert.ok(!("b9.q" in broken) && !("b10.freq" in broken));
  ui.applied = [];
  Data.apply("i.0.eq.", eq);
  assert.deepStrictEqual({ ...ui.applied.pop()[1] }, { ...eq, ...flat });
  Data.apply("i.0.eq.", eq, [], 0);
  assert.strictEqual(ui.applied.pop()[1], eq, "raw 0-1 values: no dB value goes in");
  const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => ["b" + (i + 1) + ".gain", i - 5]));
  for (let i = 1; i <= 10; i++) {
    ten["b" + i + ".freq"] = i * 200;
    ten["b" + i + ".q"] = i;
  }
  Data.apply("m.eq.", JSON.parse(JSON.stringify(ten)));
  assert.deepStrictEqual({ ...ui.applied.pop()[1] }, ten);
});

test("EQ: only complete filters within the stock control ranges can change a preset's response", () => {
  for (const prefix of ["", "eq."]) {
    const recall = (gain, freq, q) => {
      const v = { [prefix + "b1.gain"]: 2, [prefix + "b10.gain"]: gain };
      if (freq !== undefined) v[prefix + "b10.freq"] = freq;
      if (q !== undefined) v[prefix + "b10.q"] = q;
      const loaded = ctx.DLZMOD_eqOld(v);
      assert.strictEqual(loaded[prefix + "b1.gain"], 2);
      return loaded[prefix + "b10.gain"];
    };
    assert.strictEqual(recall(-15, 20, 0.1), -15);
    assert.strictEqual(recall(15, 20000, 15), 15);
    for (const gain of [-15.01, 15.01, 10000, Infinity]) assert.strictEqual(recall(gain, 100, 1), 0);
    for (const hz of [19.99, 20000.01, 98000, undefined]) assert.strictEqual(recall(5, hz, 1), 0);
    for (const q of [0.099, 15.01, 888, undefined]) assert.strictEqual(recall(5, 100, q), 0);
  }
});

test("EQ: touch can pick every band even when all nodes coincide", () => {
  const { DLZMOD_eqPicker: picker, DLZMOD_eqSelected: selected, Data } = ctx;
  const button = picker({});
  for (let n = 1; n <= 10; n++) {
    const at = ui.widgets.length;
    button.onPress();
    const popup = ui.windows.pop();
    const band = ui.widgets.slice(at).find((w) => w.parent === popup && w.text === "B" + n);
    band.onPress();
    assert.strictEqual(popup.closed, true);
    assert.strictEqual(selected(Data.get("eqBand")), n);
  }
  assert.strictEqual(selected(0), 1);
  assert.strictEqual(selected(1), 10);
  assert.strictEqual(selected(undefined), 1);
  const colors = ["hp", "a", "b", "c", "d"];
  for (let i = 3; i <= 10; i++) assert.ok(ctx.DLZMOD_eqColor(colors, i));
  assert.strictEqual(new Set(colors).size, 11);
});

test("EQ: only the selected band's frequency, gain and Q move on the stand-ins", () => {
  const { DLZMOD_eqKnobs: knobs, DLZMOD_knobState: state, DLZMOD_knobStep: step, Data } = ctx;
  const panel = () => ["eq.hp.freq", "eq.bX.freq", "eq.bX.gain", "eq.bX.q", "eqBand"].map((key) => ({ control: { key } }));
  for (const n of [4, 5, 6, 7, 8, 9, 10, 9, 10, 4]) {
    const keys = knobs(panel(), "i.1.", "b" + n);
    const standIns = ["eq.hp.freq", "a.1.pan", "f.0.pan", "f.1.pan", "eqBand"];
    assert.deepStrictEqual(Array.from(keys, (e) => e.control.key), standIns);
    const expected = ["freq", "gain", "q"].map((k) => "i.1.eq.b" + n + "." + k);
    assert.deepStrictEqual(Array.from(state.steps).slice(1), expected);
    assert.strictEqual(0 in state.steps, false);
    for (const key of expected) Data.data[key] = 0.5;
    const start = ui.sets.length;
    for (let knob = 0; knob <= 4; knob++) step({ knob, steps: 1 });
    assert.deepStrictEqual(ui.sets.slice(start), expected.map((k) => [k, 0.5125]));
  }
  const b3 = knobs(panel(), "i.1.", "b3");
  assert.deepStrictEqual(Array.from(b3, (e) => e.control.key), panel().map((e) => e.control.key));
  assert.strictEqual(state.steps.length, 0);
});

test("knobs: a panel entry with stepKey sits on the stand-in of its place, the steps move the setting", () => {
  const { DLZMOD_knobs: knobs, DLZMOD_knobStep: step, Data } = ctx;
  const mine = { title: "Ceiling", stepKey: "dlzmod.x", control: { key: "dlzmod.x", color: "c" } };
  const stock = { title: "HP", control: { key: "i.0.eq.hp.freq", color: "d" } };
  const list = knobs([stock, mine, mine, null, mine]);
  assert.strictEqual(list[0], stock, "Mackie's own entry as it was");
  assert.strictEqual(list[1].control.key, "a.1.pan");
  assert.strictEqual(list[1].control.color, "c");
  assert.strictEqual(list[2].control.key, "f.0.pan");
  assert.strictEqual(list[3], null);
  assert.strictEqual(list[4], mine, "no stand-in for the fifth");
  assert.strictEqual(mine.control.key, "dlzmod.x", "the page's own list stays");
  Data.data["dlzmod.x"] = 0.5;
  step({ knob: 1, steps: 4 });
  assert.strictEqual(Data.data["dlzmod.x"], 0.55);
  step({ knob: 1, steps: -100 });
  assert.strictEqual(Data.data["dlzmod.x"], 0, "stops at the end of the range");
  step({ knob: 1, steps: 200 });
  assert.strictEqual(Data.data["dlzmod.x"], 1);
  const before = ui.sets.length;
  step({ knob: 0, steps: 1 });
  step({ knob: 3, steps: 1 });
  step(null);
  assert.strictEqual(ui.sets.length, before, "a knob without a setting moves nothing");
  knobs([stock]);
  step({ knob: 1, steps: 1 });
  assert.strictEqual(ui.sets.length, before, "the next page's panel replaces them");
});

test("EQ: live count clips the curve and touch list, clamps controls and retains all ten preset bands", () => {
  const { Data, DLZMOD_eqPosition: pos, DLZMOD_eqSelected: selected } = ctx;
  Data.data["dlzmod.eqBands"] = 10;
  const bands = Array.from({ length: 11 }, (_, n) => ({ n }));
  bands[10].position = pos(10);
  const page = {
    eq: { bands }, syncBandSelection() { this.active = selected(Data.get("eqBand")); },
    sync() { this.knob = this.eq.bands[this.active]; }, update() { this.drawn = this.eq.bands.length; },
  };
  page.dlzmodEqPick = ctx.DLZMOD_eqPicker(page);
  ctx.DLZMOD_rtaState.page = page;
  for (const n of [3, 6, 5, 9, 10]) {
    Data.data.eqBand = bands[10].position;
    Data.data["dlzmod.eqBands"] = n;
    ctx.DLZMOD_eqChanged(page);
    assert.strictEqual(Data.get("eqBand"), bands[10].position, "a repaint sends no stale clamp to the hub");
    assert.strictEqual(page.drawn, n + 1, "including the high-pass");
    assert.strictEqual(page.knob, bands[n]);
    page.eq.setPrefix = function (prefix) { this.bands.forEach((b) => { b.prefix = prefix; }); };
    ctx.DLZMOD_eqPrefix(page, "m.");
    assert.strictEqual(bands[10].prefix, "m.");
    assert.strictEqual(page.eq.bands.length, n + 1);
    assert.strictEqual(selected(pos(10)), n);
    assert.ok(page.dlzmodEqPick.text.endsWith("-" + n));
    const from = ui.widgets.length;
    page.dlzmodEqPick.onPress();
    const popup = ui.windows.pop();
    assert.strictEqual(ui.widgets.slice(from).filter((w) => /^B\d+$/.test(w.text)).length, n);
    popup.close();
  }
  assert.strictEqual(page.eq.bands, bands);
  ctx.DLZMOD_rtaState.page = null;
  Data.data["dlzmod.eqBands"] = 3;
  const cleared = ctx.DLZMOD_eqReset({ "b3.gain": 0, "b4.gain": 0, "b10.freq": 16000, "b10.bypass": 0 });
  Data.apply("m.eq.", { "b1.gain": 0, ...cleared });
  assert.deepStrictEqual(Object.keys(ui.applied.pop()[1]), ["b1.gain", "b3.gain"]);
  const preset = { "b1.gain": 2, "b10.gain": 5, "b10.freq": 12000, "b10.q": 2, "b10.bypass": 1 };
  Data.apply("m.eq.", JSON.parse(JSON.stringify(preset)));
  const out = ui.applied.pop()[1];
  for (const k of Object.keys(preset)) assert.strictEqual(out[k], preset[k]);
  const panel = Array.from({ length: 5 }, () => ({ control: {} }));
  assert.strictEqual(ctx.DLZMOD_eqKnobs(panel, "i.1.", "b10")[2], null);
  ctx.DLZMOD_knobState.steps = [null, "i.1.eq.b10.freq"];
  Data.data["i.1.eq.b10.freq"] = 0.5;
  ctx.DLZMOD_knobStep({ knob: 1, steps: 2 });
  assert.strictEqual(Data.get("i.1.eq.b10.freq"), 0.5, "late knob step");
  delete Data.data["dlzmod.eqBands"];
});
