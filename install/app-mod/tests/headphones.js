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
