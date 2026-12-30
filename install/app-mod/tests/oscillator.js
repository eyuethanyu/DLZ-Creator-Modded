const assert = require("assert");
const { ctx, test, reset, settings, plain, ui, settingsPage, withGlobals, fakeTimers, canvasLog, textsOf } =
  require("./harness");

const command = (op, args = {}) => ["DLZMOD_TONE", { op, ...args }];
const sources = ["sine", "pink", "white"];
const vu = { "dlzmod.tone.sine": "AA==", "dlzmod.tone.pink": "AA==", "dlzmod.tone.white": "AA==" };
const stopped = { running: false, available: true, sources };
const playing = { running: true, available: true, sources };
const press = (btn) => btn.getVal() ? btn.onToggleOFF() : btn.onToggleON();
const turn = (knob, steps) => ctx.DLZMOD_knobStep({ knob, steps });

function localPage(xs, fn) {
  reset();
  settings();
  const old = ctx.DLZMOD_knobState.steps, f = fakeTimers(), panel = { update() {}, data: null };
  const set = (list) => { panel.data = list; };
  const pageSettings = { setKnobs: () => set(ctx.DLZMOD_brightKnobs([{}, {}, {}])) };
  const app = { panel, pageSettings };
  try {
    const Color = { ...ctx.Color, knobs: ["knob1", "knob2", "knob3", "knob4"] };
    withGlobals({ LITE_MODE: Number(xs), app, SET_KNOBS: set, Color }, () => {
      const pg = pageSettings.dlzmod = settingsPage();
      pg.tabs[5].onToggleON();
      try {
        fn(pg, pg.oscillator, panel, f);
      } finally {
        pg.onHide();
      }
    });
  } finally {
    f.restore();
    ctx.DLZMOD_knobState.steps = old;
  }
}

test("oscillator: no tab, hardware binding or command from the browser, including a direct tab request", () => {
  reset();
  settings();
  withGlobals({ EXTERNAL: true }, () => {
    const pg = settingsPage();
    assert.strictEqual(pg.oscillator, null);
    pg.setSub(6);
    assert.strictEqual(pg.sub, 0);
    assert.ok(!pg.tabs.some((t) => t.text === "Oscillator"));
    ctx.DLZMOD_toneStatus(playing);
    ctx.DLZMOD_toneVu(vu);
    assert.deepStrictEqual(ui.cmds, []);
  });
});

test("oscillator: default settings, physical routes, knob order and the update dot on both layouts", () => {
  for (const xs of [true, false]) localPage(xs, (pg, p, panel) => {
    const out = xs ? ["Main", "HP 1", "HP 2"] : ["Main", "HP 1", "HP 2", "HP 3", "HP 4"];
    assert.strictEqual(pg.tabs[6].anchors[0] + pg.tabs[6].w, 914);
    assert.strictEqual(ctx.DLZMOD_releaseState.dots.at(-1).parent, pg.tabs[6]);
    assert.ok(pg.tabs[5].getVal());
    assert.deepStrictEqual(plain(p.routes.map((b) => b.text)), out);
    assert.ok(p.routes.every((b) => !b.getVal()));
    assert.deepStrictEqual(ui.cmds, [command("status", { sources: [] })]);
    p.play.getState();
    assert.ok(!p.play.enabled);
    const controls = panel.data;
    assert.deepStrictEqual(plain(controls.map((e) => e.control.key)), ["a.0.pan", "a.1.pan", "f.0.pan"]);
    assert.deepStrictEqual(plain(controls.map((e) => e.subTitle())), ["Signal", "Gain", "Frequency"]);
    assert.deepStrictEqual(plain(controls.map((e) => e.valueText(e.value()))), ["Sine", "Silent", "1 kHz"]);
    assert.ok(controls.every((e) => e.title() === "Oscillator" && e.color() === e.control.color));
    assert.strictEqual(ctx.DLZMOD_brightKnobs([{}, {}, {}]), controls, "Settings onShow keeps the panel");
    const canvas = canvasLog();
    p.paint(canvas);
    assert.ok(textsOf(canvas).includes("Knob 3    Frequency"));
    assert.ok(textsOf(canvas).includes("1 kHz"));
    assert.ok(!ui.sets.length);
  });
});

test("oscillator: logarithmic steps, gain limits and all three modes without any hub key writes", () => {
  localPage(false, (pg, p, panel) => {
    const log = () => plain(panel.data.map((e) => e.valueText()));
    const n = ui.sets.length;
    for (let i = 0; i < 5; i++) turn(2, -20);
    assert.strictEqual(log()[2], "20 Hz");
    for (const step of [20, 20, 20, 8]) turn(2, step);
    assert.strictEqual(log()[2], "1 kHz");
    turn(2, 20);
    assert.strictEqual(log()[2], "3.162 kHz");
    for (let i = 0; i < 2; i++) turn(2, 20);
    assert.strictEqual(log()[2], "20 kHz");
    turn(2, -12);
    assert.strictEqual(log()[2], "10 kHz");
    turn(0, 1);
    assert.deepStrictEqual(log(), ["Pink Noise", "Silent", "Off"]);
    turn(2, 16);
    turn(0, 1);
    turn(2, -18);
    turn(0, 1);
    assert.strictEqual(log()[0], "White Noise");
    turn(0, -2);
    assert.strictEqual(log()[2], "10 kHz", "retains the last sine pitch across both noise modes");
    for (let i = 0; i < 4; i++) turn(1, 17);
    assert.strictEqual(log()[1], "-20 dB");
    for (const steps of [Infinity, NaN, "5", undefined, 2.3, -42, 0]) turn(1, steps);
    assert.strictEqual(log()[1], "-20 dB");
    for (let i = 0; i < 4; i++) turn(1, -20);
    assert.strictEqual(log()[1], "Silent");
    assert.strictEqual(ui.sets.length, n);
    assert.deepStrictEqual(ui.cmds, [command("status", { sources: [] })], "changes before Start are local only");
  });
});

test("oscillator: Start requires a confirmed engine and a route, Stop works even while starting", () => {
  localPage(true, (pg, p, panel, f) => {
    const play = p.play;
    press(p.routes[1]);
    play.onPress();
    ctx.DLZMOD_toneVu(vu);
    ctx.DLZMOD_toneStatus({ running: false, available: false });
    play.getState();
    assert.ok(!play.enabled && p.session.message.includes("unavailable"));
    play.onPress();
    ctx.DLZMOD_toneStatus(stopped);
    press(p.routes[1]);
    play.onPress();
    assert.deepStrictEqual(ui.cmds, [command("status", { sources: [] }), command("status", { sources })]);
    press(p.routes[2]);
    play.onPress();
    play.getState();
    assert.strictEqual(play.text, "Stop");
    assert.ok(play.enabled && !p.session.running, "no playback indicator before the acknowledgement");
    assert.deepStrictEqual(ui.cmds.at(-1),
      command("start", { signal: "sine", gain: -80, frequency: 1000, outputs: 4 }));
    const timer = f.intervals.at(-1);
    timer.fn();
    assert.strictEqual(ui.cmds.length, 3, "no ping before the first acknowledgement");
    play.onPress();
    assert.deepStrictEqual(ui.cmds.at(-1), command("stop"));
    ctx.DLZMOD_toneStatus(playing);
    assert.deepStrictEqual(ui.cmds.at(-1), command("stop"), "a late ack does not reactivate sound");
    ctx.DLZMOD_toneStatus(stopped);
    play.getState();
    assert.strictEqual(play.text, "Start");
    assert.ok(!p.session.active);
    timer.fn();
    assert.strictEqual(ui.cmds.length, 5);
  });
});

test("oscillator: live changes use a single bit per jack and deselecting the last one stops", () => {
  for (const xs of [false, true]) localPage(xs, (pg, p, panel, timers) => {
    ctx.DLZMOD_toneVu(vu);
    ctx.DLZMOD_toneStatus(stopped);
    p.routes.forEach(press);
    assert.ok(p.routes.every((b) => b.getVal()));
    turn(1, 20);
    p.play.onPress();
    const mask = xs ? 7 : 31;
    const values = { signal: "sine", gain: -60, frequency: 1000, outputs: mask };
    assert.deepStrictEqual(ui.cmds.at(-1), command("start", values));
    ctx.DLZMOD_toneStatus(playing);
    assert.ok(p.session.running);
    const timer = timers.intervals.at(-1);
    assert.strictEqual(timer.ms, 400);
    timer.fn();
    assert.deepStrictEqual(ui.cmds.at(-1), command("ping"));
    press(p.routes[0]);
    values.outputs = mask ^ 1;
    assert.deepStrictEqual(ui.cmds.at(-1), command("change", values));
    turn(0, 1);
    values.signal = "pink";
    assert.deepStrictEqual(ui.cmds.at(-1), command("change", values));
    turn(1, 8);
    values.gain = -52;
    assert.deepStrictEqual(ui.cmds.at(-1), command("change", values));
    turn(0, -1);
    turn(2, 1);
    values.signal = "sine";
    values.frequency = 1059;
    assert.deepStrictEqual(ui.cmds.at(-1), command("change", values));
    p.routes.slice(1).forEach(press);
    assert.deepStrictEqual(ui.cmds.at(-1), command("stop"));
    assert.ok(!p.session.active && !p.session.outputs);
    const count = ui.cmds.length;
    timer.fn();
    assert.strictEqual(ui.cmds.length, count, "no lease after the last route is removed");
  });
});

test("oscillator: knob ownership follows visibility and Stock takes back Settings when needed", () => {
  localPage(false, (pg, p, panel, timers) => {
    ctx.DLZMOD_toneVu(vu);
    ctx.DLZMOD_toneStatus(stopped);
    press(p.routes[0]);
    p.play.onPress();
    const old = panel.data;
    pg.setSub(0);
    assert.ok(!p.session);
    assert.deepStrictEqual(ui.cmds.at(-1), command("stop"));
    assert.strictEqual(panel.data[3].stepKey, "dlzmod.button");
    const writes = ui.sets.length;
    old[1].stepKey(8);
    turn(1, 9);
    assert.strictEqual(ui.sets.length, writes, "a queued knob turn no longer moves the generator");
    pg.tabs[5].onToggleON();
    assert.deepStrictEqual(plain(p.session.labels), ["Sine", "Silent", "1 kHz"]);
    assert.strictEqual(p.session.outputs, 0);
    ctx.DLZMOD_toneVu(vu);
    ctx.DLZMOD_toneStatus(stopped);
    press(p.routes[1]);
    p.play.onPress();
    ctx.DLZMOD_toneStatus(playing);
    const timer = timers.intervals.at(-1);
    panel.data = ["another page"];
    pg.onHide();
    assert.strictEqual(panel.data[0], "another page");
    assert.deepStrictEqual(ui.cmds.at(-1), command("stop"));
    const count = ui.cmds.length;
    timer.fn();
    turn(2, 12);
    assert.strictEqual(ui.cmds.length, count);
    pg.onShow();
    assert.ok(p.session && !p.session.active && !p.session.outputs && p.session.gain === -80);
  });
});

test("oscillator: lost engine, scene recall, sleep or reconnection all require a new Start", () => {
  localPage(false, (pg, p, panel, timers) => {
    const start = () => {
      ctx.DLZMOD_toneVu(vu);
      ctx.DLZMOD_toneStatus(stopped);
      press(p.routes[1]);
      p.play.onPress();
      ctx.DLZMOD_toneStatus(playing);
      assert.ok(p.session.active);
    };
    start();
    ctx.DLZMOD_toneStatus(stopped);
    assert.ok(!p.session.running && !p.session.active);
    ctx.DLZMOD_toneStatus({ available: false, running: false, error: "Audio engine restarted" });
    assert.ok(!p.session.available);
    ctx.DLZMOD_connected();
    assert.strictEqual(p.session.outputs, 0);
    start();
    ctx.Data.data["dlzmod.sleep"] = 1;
    ctx.DLZMOD_toneReconnect();
    assert.strictEqual(p.session, null);
    assert.deepStrictEqual(ui.cmds.at(-1), command("stop"));
    ctx.Data.data["dlzmod.sleep"] = 0;
    ctx.DLZMOD_toneReconnect();
    start();
    const timer = timers.intervals.at(-1);
    p.session.heard -= 1400;
    timer.fn();
    assert.deepStrictEqual(ui.cmds.at(-1), command("stop"));
    assert.match(p.session.message, /No reply/);
    assert.ok(!p.session.active && !p.session.available);
    ctx.DLZMOD_toneStatus(null);
    assert.ok(!p.session.available);
    pg.visible = false;
    pg.onHide();
    assert.strictEqual(p.session, null);
  });
});

test("oscillator: advertise only fresh graph sources and refuse an unsupported mode even with a hub reply", () => {
  localPage(true, (pg, p, panel, timers) => {
    const status = (names) => command("status", { sources: names });
    const sine = { "dlzmod.tone.sine": "AA==", "dlzmod.tone.pink": "", "dlzmod.tone.white": 1 };
    ctx.DLZMOD_toneVu(null);
    ctx.DLZMOD_toneVu({ "dlzmod.hp": "AA==" });
    assert.deepStrictEqual(ui.cmds, [status([])]);
    press(p.routes[1]);
    ctx.DLZMOD_toneStatus(stopped);
    p.play.onPress();
    assert.strictEqual(ui.cmds.length, 1, "older engine: no VU for this page");
    ctx.DLZMOD_toneVu(sine);
    ctx.DLZMOD_toneVu(sine);
    assert.deepStrictEqual(ui.cmds, [status([]), status(["sine"])], "announce once per change");
    p.play.onPress();
    assert.strictEqual(ui.cmds.length, 2, "no acknowledgement");
    ctx.DLZMOD_toneStatus(stopped);
    turn(0, 1);
    p.play.getState();
    assert.ok(!p.play.enabled);
    p.play.onPress();
    const canvas = canvasLog();
    p.paint(canvas);
    assert.ok(textsOf(canvas).some((s) => /Pink Noise unavailable/.test(s)));
    turn(0, -1);
    p.play.onPress();
    assert.strictEqual(ui.cmds.at(-1)[1].op, "start");
    ctx.DLZMOD_toneStatus(playing);
    ctx.DLZMOD_toneVu(vu);
    assert.deepStrictEqual(ui.cmds.slice(-2), [command("stop"), status(sources)], "graph changed");
    assert.ok(!p.session.active);
    ctx.DLZMOD_toneStatus({ ...stopped, sources: ["white"] });
    p.play.getState();
    assert.ok(!p.play.enabled, "the hub can further restrict the graph");
    turn(0, 2);
    p.play.getState();
    assert.ok(p.play.enabled);
    p.play.onPress();
    ctx.DLZMOD_toneStatus(playing);
    turn(0, -1);
    ctx.DLZMOD_toneVu(sine);
    assert.ok(!p.session.active && timers.timeouts.at(-1).ms === 2000);
  });
});

test("oscillator: the VU watchdog fails silent at 2 s, even if only other groups are still arriving", () => {
  localPage(false, (pg, p, panel, timers) => {
    let now = 13;
    withGlobals({ performance: { timeOrigin: 1000, now: () => now } }, () => {
      ctx.DLZMOD_toneVu(vu);
      ctx.DLZMOD_toneStatus(stopped);
      press(p.routes[0]);
      p.play.onPress();
      ctx.DLZMOD_toneStatus(playing);
      const old = timers.timeouts.at(-1);
      now += 1800;
      ctx.DLZMOD_toneVu(vu);
      now += 200;
      old.fn();
      assert.strictEqual(timers.timeouts.at(-1).ms, 1800);
      now += 1800;
      ctx.DLZMOD_toneVu({ "dlzmod.hp": "AA==" });
      timers.timeouts.at(-1).fn();
      assert.ok(!p.session.active && !p.session.available);
      assert.deepStrictEqual(ui.cmds.slice(-2), [command("stop"), command("status", { sources: [] })]);
      ctx.DLZMOD_toneStatus(stopped);
      p.play.onPress();
      assert.ok(!p.session.active, "a stale acknowledgement cannot bypass a missing VU");
      pg.setSub(0);
      const n = ui.cmds.length;
      ctx.DLZMOD_toneVu(vu);
      ctx.DLZMOD_toneStatus(playing);
      old.fn();
      assert.strictEqual(ui.cmds.length, n);
    });
  });
});

test("oscillator: stalled timers, sleep and a hidden parent cannot renew or start an old lease", () => {
  localPage(true, (pg, p, panel, timers) => {
    ctx.DLZMOD_toneVu(vu);
    ctx.DLZMOD_toneStatus(stopped);
    press(p.routes[1]);
    p.session.seen -= 2001;
    p.play.onPress();
    assert.deepStrictEqual(ui.cmds.at(-1), command("status", { sources: [] }));
    assert.ok(!p.session.active);
    ctx.DLZMOD_toneVu(vu);
    ctx.DLZMOD_toneStatus(stopped);
    p.play.onPress();
    ctx.DLZMOD_toneStatus(playing);
    const timer = timers.intervals.at(-1);
    p.session.seen -= 2020;
    timer.fn();
    assert.deepStrictEqual(ui.cmds.slice(-2), [command("stop"), command("status", { sources: [] })]);
    ctx.DLZMOD_toneVu(vu);
    ctx.DLZMOD_toneStatus(stopped);
    p.play.onPress();
    ctx.DLZMOD_toneStatus(playing);
    pg.visible = false;
    timers.intervals.at(-1).fn();
    assert.deepStrictEqual(ui.cmds.at(-1), command("stop"));
    assert.strictEqual(p.session, null);
    pg.onHide();
    ctx.DLZMOD_connected();
    assert.strictEqual(p.session, null);
  });
});
