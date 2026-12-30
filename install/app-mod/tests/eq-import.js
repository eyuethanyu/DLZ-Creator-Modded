const assert = require("node:assert/strict");
const { ctx, ui, test, reset, settings, settingsPage, tick, keyboard, fakeTimers } = require("./harness");

const latest = () => ui.cmds.at(-1)[1];
const respond = (data, args = latest()) => ctx.DLZMOD_eqFileResult({ id: args.id, op: args.op, ok: true, ...data });
const button = (p, text) => ui.buttons.find((b) => b.parent === p && b.text === text);
const paint = (p) => {
  const words = [];
  p.paint({ drawText: (t) => words.push(t) });
  return words.join("\n");
};

function openImport(lite = false) {
  reset();
  settings();
  ctx.app = {};
  ctx.LITE_MODE = lite;
  const page = settingsPage();
  assert.match(page.about.eqImport.text, /^Import EQ Presets/);
  page.about.eqImport.onPress();
  const p = ui.windows.at(-1);
  assert.strictEqual(p.targets.length, lite ? 4 : 6);
  assert.strictEqual(latest().op, "list");
  return p;
}

const preview = { name: "Test", active: 1, preamp: -3.2, disabled: [8, 9, 10],
  filters: [{ freq: 6100, gain: -1.9, q: 9.63 }], warning: "Confirm filters only", token: "one" };

test("EQ import: reject stale replies, skip a bad file, preview and authorize each overwrite", () => {
  const p = openImport();
  try {
    respond({ files: ["Bad.txt", "Test.txt"] });
    const bad = latest();
    assert.strictEqual(bad.file, "Bad.txt");
    assert.strictEqual(bad.target, "channel");
    button(p, "Skip").onPress();
    assert.strictEqual(latest(), bad);
    respond({ ok: false, text: "Filter 2: unsupported shelf." });
    assert.match(paint(p), /unsupported shelf/);
    assert.strictEqual(p.save.visible, false);
    button(p, "Skip").onPress();
    assert.strictEqual(latest().file, "Test.txt");
    respond(preview, bad);
    assert.strictEqual(p.preview, null);
    respond({ ...preview, conflict: true, existing: "TEST" });
    const lines = paint(p);
    for (const word of ["6100 Hz", "Q 9.63", "Off: 8, 9, 10", "-3.2 dB", "TEST"]) assert.ok(lines.includes(word), word);
    assert.strictEqual(p.slots.visible, false);
    p.save.onPress();
    const confirm = ui.popups.at(-1);
    assert.match(confirm.text, /Replace TEST/);
    assert.match(confirm.text, /filters only/);
    assert.strictEqual(latest().op, "preview");
    confirm.yes();
    assert.deepStrictEqual(latest(), { op: "save", id: p.id, file: "Test.txt", target: "channel",
      name: "Test", token: "one", replace: true, filtersOnly: true });
    respond({ name: "Test" });
    assert.match(paint(p), /Saved Test/);
    assert.strictEqual(p.save.visible, false);
    assert.strictEqual(ui.sets.length, 0);
    const count = ui.cmds.length;
    confirm.yes();
    assert.strictEqual(ui.cmds.length, count);
    button(p, "<").onPress();
    assert.strictEqual(latest().file, "Bad.txt");
  } finally {
    p.close();
  }
});

test("EQ import: destinations follow the model, slot and user rename, timeout revokes preview", async () => {
  for (const lite of [false, true]) {
    const p = openImport(lite);
    respond({ files: [] });
    assert.match(paint(p), /EQ Presets/);
    button(p, "Refresh").onPress();
    respond({ files: ["EQ.txt"] });
    respond(preview);
    p.targets[1].onPress();
    assert.strictEqual(latest().target, "master");
    respond(preview);
    p.targets.at(-1).onPress();
    assert.strictEqual(latest().target, "headphones");
    assert.strictEqual(latest().jack, lite ? 1 : 3);
    assert.strictEqual(p.slots.visible, true);
    respond({ ...preview, nameError: "Invalid preset name. Rename it before saving.", token: "" });
    assert.strictEqual(p.rename.visible, true);
    assert.strictEqual(p.save.visible, false);
    p.slots.onPress();
    assert.strictEqual(latest().slot, 2);
    respond({ ...preview, warning: "", preamp: -3.2 });
    keyboard();
    p.rename.onPress();
    ui.inputs.at(-1).accept("Short");
    await tick(10);
    assert.strictEqual(latest().name, "Short");
    const next = ui.windows.at(-1);
    respond({ ...preview, name: "Short", warning: "" });
    next.save.onPress();
    const stale = ui.popups.at(-1);
    const f = fakeTimers();
    try {
      next.targets[0].onPress();
      f.flush();
      assert.match(next.info, /No answer/);
      respond(preview);
      stale.yes();
      assert.strictEqual(next.preview, null);
      assert.strictEqual(latest().op, "preview");
    } finally {
      f.restore();
      next.close();
    }
    assert.strictEqual(ctx.DLZMOD_eqFiles.popup, null);
  }
});

test("EQ import: paired browser stages only, with encoded names and a separate result for each file", async () => {
  reset();
  settings();
  ctx.DLZMOD_eqPick();
  assert.strictEqual(ui.pickers.length, 0);
  ctx.EXTERNAL = true;
  const orig = ctx.fetch;
  try {
    assert.strictEqual(ctx.DLZMOD_eqFilesOpen(), undefined);
    const pg = settingsPage();
    assert.match(pg.about.eqImport.text, /^Upload EQ/);
    ctx.fetch = async (url, opts) => {
      ui.fetches.push({ url, opts });
      return { ok: ui.fetches.length === 1, status: 403, text: async () => "Rejected" };
    };
    pg.about.eqImport.onPress();
    const input = ui.pickers.at(-1);
    input.files = [{ name: "A + B.txt", size: 537 }, { name: "Bad.txt", size: 0 }, { name: "C.json", size: 67 }];
    input.onchange();
    await tick(15);
    assert.strictEqual(ui.fetches.length, 2);
    assert.strictEqual(ui.fetches[0].url, "/dlzmod-eq-upload?name=A%20%2B%20B.txt");
    assert.strictEqual(ui.fetches[0].opts.body, input.files[0]);
    assert.match(ui.popups.at(-1).text, /1 of 3/);
    assert.match(ui.popups.at(-1).text, /64 KiB/);
    assert.match(ui.popups.at(-1).text, /pair/);
    assert.strictEqual(ctx.DLZMOD_eqFiles.sending, false);
    assert.strictEqual(ui.cmds.some(([c]) => c === "DLZMOD_EQ_IMPORT"), false);
  } finally {
    ctx.fetch = orig;
    ctx.EXTERNAL = false;
  }
});
