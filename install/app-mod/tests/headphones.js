const assert = require("assert");
const { test, ctx, ui, plain, reset, settings, withGlobals, modText, APP_DIR } = require("./harness");
const vm = require("vm");
const fs = require("fs");
const path = require("path");

test("headphones: screen and hub initialize the same keys, a broken curve reads as bypass, a broken slot stays empty", () => {
  reset();
  settings();
  ctx.DLZMOD_initKeys();
  const source = modText(path.join(APP_DIR, "..", "server-mod"));
  const keys = /function DLZMOD_hpKeys\(\) \{[\s\S]*?\n\}/.exec(source);
  assert.deepStrictEqual(plain(ctx.DLZMOD_hpKeys()), plain(vm.runInNewContext(keys[0] + "\nDLZMOD_hpKeys()")));
  const flat = plain(ctx.DLZMOD_hpFlat());
  assert.deepStrictEqual(plain(ctx.DLZMOD_hpRead(3)), flat);
  assert.strictEqual(flat.length, 32);
  assert.deepStrictEqual(flat.slice(0, 2), [0, 0]);
  for (const raw of ["", "x", "[]", "x".repeat(1025), "[1,2]", null, 50, JSON.stringify([1, 100, ...flat.slice(2)])]) {
    settings({ "dlzmod.hp.3.live": raw, "dlzmod.hp.3.1": raw });
    assert.deepStrictEqual(plain(ctx.DLZMOD_hpRead(3)), flat);
    assert.strictEqual(ctx.DLZMOD_hpRead(3, 1), null);
  }
  const changed = flat.slice();
  changed[0] = 1;
  changed[3] = -6;
  settings({ "dlzmod.hp.3.live": JSON.stringify(changed), "dlzmod.hp.3.1": JSON.stringify(["Mine", changed]) });
  assert.deepStrictEqual(plain(ctx.DLZMOD_hpRead(3)), changed);
  assert.deepStrictEqual(plain(ctx.DLZMOD_hpRead(3, 1)), ["Mine", changed]);
});

test("headphones: open the page's jack, ten selectable bands, a staged recall, reset and Apply", () => {
  reset();
  settings();
  withGlobals({ app: {} }, () => {
    const page = {};
    page.dlzmodEq = ctx.DLZMOD_hpButton(page, 815);
    page.dlzmodEq.jack = 3;
    ctx.DLZMOD_hpSeen = 0;
    page.dlzmodEq.onPress();
    assert.strictEqual(ui.windows.length, 0);
    assert.match(ui.toasts.at(-1), /unavailable/);
    ctx.DLZMOD_hpVu({ "dlzmod.hp": "AA==" }, 100);
    assert.strictEqual(ctx.DLZMOD_hpReady(3100), false);
    ctx.DLZMOD_hpVu({ "dlzmod.hp": "AA==" });
    page.dlzmodEq.onPress();
    const p = ui.windows.at(-1);
    assert.strictEqual(p.jack, 3);
    assert.strictEqual(p.tabs.length, 10);
    const press = (label) => ui.widgets.find((w) => w.parent === p && w.text === label).onPress();
    press("Bypassed");
    press("−");
    p.tabs[9].onPress();
    press("+100");
    const fine = ui.widgets.filter((w) => w.parent === p && w.text === "+0.5")[0];
    fine.onPress();
    press("+0.1");
    assert.deepStrictEqual(plain(p.draft.slice(29)), [16100, 0.5, 1.1]);
    assert.deepStrictEqual(plain(p.draft.slice(0, 2)), [1, -1]);
    assert.strictEqual(ui.cmds.length, 0);
    press("Flat");
    assert.deepStrictEqual(plain(p.draft), plain(ctx.DLZMOD_hpFlat()));
    const curve = plain(ctx.DLZMOD_hpFlat());
    curve[0] = 1;
    curve[3] = 3;
    ctx.Data.data["dlzmod.hp.3.2"] = JSON.stringify(["Travel", curve]);
    press(">");
    press("Recall");
    assert.deepStrictEqual(plain(p.draft), curve);
    assert.ok(p.warning.includes("clip"));
    assert.strictEqual(ui.cmds.length, 0, "recall is staged");
    ctx.DLZMOD_hpSeen = 0;
    press("Apply");
    assert.strictEqual(ui.cmds.length, 0, "the graph cannot be confirmed during a disconnect");
    ctx.DLZMOD_hpVu({ "dlzmod.hp": "AA==" });
    press("Apply");
    assert.deepStrictEqual(ui.cmds, [["DLZMOD_HP_EQ", { jack: 3, values: curve }]]);
  });
});

test("headphones: exact number entry and local name keep the selected jack and slot", () => {
  reset();
  settings();
  withGlobals({ app: {}, DLZMOD_askPassword: (title, submit) => submit(title.startsWith("Enter") ? "1000" : "Pair A") }, () => {
    const p = ctx.DLZMOD_hpOpen(1, ctx.DLZMOD_hpFlat(), 4, 9);
    p.edit(29, 20, 20000);
    assert.strictEqual(p.draft[29], 1000);
    ui.windows.at(-1).saveProfile();
    assert.deepStrictEqual(ui.cmds, [["DLZMOD_HP_EQ", { jack: 1, slot: 4, name: "Pair A", values: plain(p.draft) }]]);
    assert.strictEqual(ui.windows.at(-1).band, 9);
  });
});

// Stand-ins for both target models, with the solo point nested inside the physical buffer.
test("headphones: both models add a linked chain per side only at the physical output, bypass is flat", () => {
  const g = vm.createContext({ T_PEAK: 0 });
  vm.runInContext(fs.readFileSync(path.join(APP_DIR, "..", "graph-mod", "dlzmod-graph.js"), "utf8"), g);
  const outs = Array.from({ length: 32 }, (_, id) => ({ id }));
  const graph = [];
  const flat = plain(ctx.DLZMOD_hpFlat());
  for (let jack = 0; jack < 4; jack++) {
    for (const side of [0, 4]) {
      graph.push([outs[8 * jack + side], [{ type: "CopyFrom", src: "@a." + jack + ".dlzmodSolo" }],
        { type: "CopyTo", dest: "usb" }, { type: "CopyTo", dest: "ndi" }]);
    }
    if (jack !== 1 && jack !== 3) continue;
    const chains = g.DLZMOD_hpFinish(graph, outs);
    assert.deepStrictEqual(plain(g.DLZMOD_hpStatus()), { "dlzmod.hp": ["dlzmodLimIn"] });
    assert.strictEqual(chains.length, 2 * (jack + 1));
    chains.forEach((chain, side) => {
      const j = side >> 1;
      assert.strictEqual(chain[0], outs[j * 8 + side % 2 * 4]);
      assert.strictEqual(chain.length, 13);
      assert.strictEqual(chain[1].gain, "DLZMOD_hpValue(@dlzmod.hp." + j + ".live," + j + ",1)");
      assert.strictEqual(chain[12].gain, "DLZMOD_hpFade(@dlzmod.hp." + j + ".fade)");
      assert.deepStrictEqual(plain(chain.slice(1)), plain(chains[side ^ 1].slice(1)));
      assert.ok(chain.slice(2, 12).every((b) => b.type === "EqBand" && b.kind === 0));
    });
  }
  const wrong = outs.slice();
  wrong[0] = { id: "usb" };
  assert.strictEqual(g.DLZMOD_hpFinish(graph, wrong).length, 0);
  assert.deepStrictEqual(plain(g.DLZMOD_hpStatus()), {});
  const v = flat.slice();
  v[0] = 1;
  v[1] = -5;
  v[2] = 1000;
  v[3] = -6;
  for (const raw of ["", "{", "x".repeat(1100), JSON.stringify(flat), JSON.stringify(v.slice(1))]) {
    assert.deepStrictEqual([0, 1, 2, 3, 4].map((n) => g.DLZMOD_hpValue(raw, 0, n)), [0, 0, 1000, 0, 1]);
  }
  const raw = JSON.stringify(v);
  assert.deepStrictEqual(v.map((value, n) => g.DLZMOD_hpValue(raw, 1, n)), v);
  assert.deepStrictEqual([-91, -30, 1, NaN, -90].map((x) => g.DLZMOD_hpFade(x)), [0, -30, 0, 0, -90]);
});

// A host routing fixture, not a DSP measurement. At a peak's centre its stated dB is the
// response. Keep one peak active per linked pair, model each incoming sample as a level,
// and run the generated parameter expressions on the real, nested output lists.
test("headphones: follow, pre/post, solo, mute, intercom and setup tone feed just the selected jack's chain", () => {
  const g = vm.createContext({ T_PEAK: 0 });
  vm.runInContext(fs.readFileSync(path.join(APP_DIR, "..", "graph-mod", "dlzmod-graph.js"), "utf8"), g);
  const outs = Array.from({ length: 32 }, (_, id) => ({ id }));
  const graph = [], state = {};
  const input = [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45];
  const digital = {}, peak = plain(ctx.DLZMOD_hpFlat());
  Object.assign(peak, { 0: 1, 1: -3, 2: 1000, 3: -6 });
  for (let i = 0; i < 8; i++) {
    const jack = i >> 1, side = i % 2;
    graph.push([outs[8 * jack + 4 * side], { type: "CopyFrom", src: "@a." + jack + ".dlzmodSolo" },
      { type: "CopyTo", dest: "usb" + i }, { type: "CopyTo", dest: "ndi" + i }, { type: "CopyTo", dest: "record" + i }]);
    state["dlzmod.hp." + jack + ".live"] = jack === 2 ? JSON.stringify(peak) : "";
    state["dlzmod.hp." + jack + ".fade"] = 0;
  }
  const chains = g.DLZMOD_hpFinish(graph, outs);
  const resolve = (expr) => vm.runInContext(expr.replace(/@([a-z0-9.]+)/g, (_, k) => JSON.stringify(state[k])), g);
  const level = (chain, signal) => {
    let db = 0;
    for (const b of chain.slice(1)) {
      if (b.type === "EqBand" && resolve(b.bypass)) continue;
      if (b.type === "EqBand") assert.strictEqual(resolve(b.freq), 1000);
      db += resolve(b.gain);
    }
    return signal * (10 ** (db / 20));
  };
  const routes = { master: 1, pre: 0.75, post: 0.55, intercom: 0.3, setup: 0.25 };
  for (const [mix, amount] of Object.entries(routes)) {
    for (const [solo, mute] of [[false, false], [true, false], [false, true], [true, true]]) {
      const select = (i) => mute ? 0 : input[i] * (solo ? 0.45 : amount);
      const main = input.slice(0, 2), before = input.map((_, i) => select(i));
      for (const [i, branch] of graph.entries()) {
        branch[0].level = before[i];
        for (const tap of branch.slice(2)) digital[tap.dest] = before[i];
      }
      for (const chain of chains) chain[0].level = level(chain, chain[0].level);
      for (const [i, branch] of graph.entries()) {
        const expected = before[i] * (i >> 1 === 2 ? 10 ** (-9 / 20) : 1);
        assert.ok(Math.abs(branch[0].level - expected) < 1e-9, mix + " side " + i);
        for (const tap of branch.slice(2)) assert.strictEqual(digital[tap.dest], before[i]);
      }
      assert.deepStrictEqual(main, [0.1, 0.15]);
    }
  }
});

test("EQ graph: XS and full-size skip every higher filter, preserving active boosts at all counts", () => {
  for (const lite of [true, false]) {
    const g = vm.createContext({ T_PEAK: 0 });
    vm.runInContext(fs.readFileSync(path.join(APP_DIR, "..", "graph-mod", "dlzmod-graph.js"), "utf8"), g);
    g.DLZMOD_rtaPairs = new Map();
    const strips = lite ? ["i.0", "i.1", "p.0", "p.1", "v.0", "v.1", "s"] :
      ["i.0", "i.1", "i.2", "i.3", "p.0", "p.1", "p.2", "s"];
    const paths = strips.flatMap((s) => s.startsWith("i.") ? [s] : [s, s]).concat(Array(6).fill("m"));
    const graph = paths.map((strip) => {
      const prefix = strip + ".";
      return [{}, Array.from({ length: 10 }, (_, i) => ({
        type: "EqBand", freq: "@" + prefix + "eq.b" + (i + 1) + ".freq",
        bypass: "!@enabled || !@gain",
      }))];
    });
    g.DLZMOD_rtaPre(graph);
    const live = JSON.stringify([1, -6, ...Array(10).fill([1000, 1, 1]).flat()]);
    for (let jack = 0; jack < (lite ? 2 : 4); jack++) {
      const chain = g.DLZMOD_hpChain({}, jack);
      graph.push([chain[0], chain.slice(2, 12)]);
    }
    for (const [, filters] of graph) {
      for (const [i, b] of filters.entries()) {
        const expr = b.bypass.replace(/@dlzmod\.hp\.\d\.live/g, "live").replace(/@dlzmod\.eqBands/g, "count")
          .replace(/@enabled/g, "enabled").replace(/@gain/g, "gain");
        for (const count of [3, 4, 5, 6, 7, 8, 9, 10, undefined, 2, 3.2, "4"]) {
          Object.assign(g, { count, live, enabled: 1, gain: -2 });
          const limit = Number.isInteger(count) && count >= 3 ? count : 10;
          assert.strictEqual(Boolean(vm.runInContext(expr, g)), i >= limit);
          Object.assign(g, { gain: 0, live: JSON.stringify([1, -6, ...Array(10).fill([1000, 0, 1]).flat()]) });
          assert.ok(vm.runInContext(expr, g), "flat gain stays bypassed");
          Object.assign(g, { enabled: 0, gain: 2, live: "" });
          assert.ok(vm.runInContext(expr, g));
        }
      }
    }
  }
});
