const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { ctx, test, plain, HANDLERS, ROOTS, INSTALL } = require("./harness");

const tone = { op: "start", signal: "sine", gain: -30, frequency: 1000, outputs: 1 };
const vu = { "dlzmod.tone.sine": "AA" };

function bench(fn, lite = false, trusted = true) {
  const jobs = new Map(), frames = [], replies = [], screen = new EventEmitter();
  const old = { setTimeout: ctx.setTimeout, clearTimeout: ctx.clearTimeout, isDLZLite: ctx.isDLZLite,
    DLZMOD_monoNow: ctx.DLZMOD_monoNow, DLZMOD_sleepStore: ctx.DLZMOD_sleepStore };
  const previous = ctx.DLZMOD_noteState.screen;
  let now = 0, id = 0;
  ctx.DLZMOD_sleepStore = null;
  ctx.DLZMOD_toneHub = null;
  ctx.isDLZLite = lite;
  ctx.DLZMOD_monoNow = () => now;
  ctx.setTimeout = (callback, ms) => {
    jobs.set(++id, { callback, at: now + ms });
    return id;
  };
  ctx.clearTimeout = (key) => jobs.delete(key);
  const advance = (ms) => {
    const end = now + ms;
    for (;;) {
      const next = [...jobs.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      jobs.delete(next[0]);
      now = next[1].at;
      next[1].callback();
    }
    now = end;
  };
  const send = Object.assign((msg) => replies.push(plain(msg)), { dlzmodLocal: true });
  const engine = Object.assign((msg) => {
    assert.deepEqual(Object.keys(msg), ["dlzmod.tone"]);
    frames.push(msg["dlzmod.tone"] ? JSON.parse(msg["dlzmod.tone"]) : null);
  }, { dlzmodLocal: true, dlzmodSio: true });
  const conn = { send: engine };
  const socket = new EventEmitter();
  const observe = (args = vu, client = conn) => ctx.DLZMOD_toneObserve({ cmd: "VU", args }, client);
  const ask = (a) => {
    ctx.DLZMOD_toneCommand(a, send);
    const reply = replies.at(-1);
    assert.strictEqual(reply.cmd, "DLZMOD_TONE_STATE");
    return reply.data;
  };
  try {
    ctx.DLZMOD_screenConnect(send, screen);
    if (trusted) ctx.DLZMOD_toneWatch(socket, conn, conn);
    else ctx.DLZMOD_toneWatch(socket, conn);
    fn({ send, engine, conn, socket, screen, ask, observe, frames, advance, jobs, replies });
  } finally {
    screen.emit("close");
    socket.emit("disconnect");
    ctx.DLZMOD_toneHub = null;
    ctx.DLZMOD_noteState.screen = previous;
    Object.assign(ctx, old);
  }
}

test("oscillator: loopback Socket.IO and a claimed sine group cannot identify the DSP", () => {
  for (const lite of [true, false]) bench(({ ask, conn, frames, observe }) => {
    ctx.DLZMOD_toneObserve({ cmd: "INIT" }, conn);
    observe();
    assert.equal(ask(tone).available, false);
    assert.deepEqual(frames, []);
  }, lite, false);
});

test("oscillator: a second local peer cannot hijack or renew an active route", () => {
  for (const lite of [true, false]) bench(({ ask, conn, frames, observe, advance, socket }) => {
    const diverted = [];
    const peer = { send: Object.assign((msg) => diverted.push(msg), conn.send) };
    const other = new EventEmitter();
    ctx.DLZMOD_toneWatch(other, peer);
    observe();
    assert.ok(ask(tone).running);
    advance(800);
    ctx.DLZMOD_toneObserve({ cmd: "INIT" }, peer);
    observe({}, peer);
    observe(vu, peer);
    assert.ok(ask({ op: "ping" }).running);
    advance(400);
    assert.equal(ask({ op: "ping" }).available, false);
    assert.equal(frames.at(-1), null);
    socket.emit("disconnect");
    observe();
    observe(vu, peer);
    assert.equal(ask(tone).available, false);
    assert.deepEqual(diverted, []);
  }, lite);
});

// Exercise the actual dispatch prefix so moving observation ahead of refusal breaks the test.
test("oscillator: refused commands cannot cancel a ramp, accepted resets and scene loads do", () => {
  const src = fs.readFileSync(path.join(INSTALL, "patch.py"), "utf8");
  const hook = /'(let a=e\.cmd;[^'\r\n]+)'\s*'([^'\r\n]+)'\s*'([^'\r\n]+)'/.exec(src);
  assert.ok(hook);
  const dispatch = vm.runInContext("(e,t,pa,ce,console)=>{" + hook.slice(1).join("") + "return;return true}", ctx);
  const phone = Object.assign(() => {}, { dlzmodPaired: true });
  const sendCommand = (send, cmd, args) => dispatch({ cmd, args }, { send }, HANDLERS, () => "-", { error() {} });
  for (const lite of [true, false]) bench(({ ask, observe, frames, send, advance }) => {
    observe();
    assert.ok(ask(tone).running);
    for (const cmd of ["RESET", "FACTORY_RESET", "RESTART_GUI", "DLZMOD_SETTINGS_LOAD"]) {
      assert.equal(sendCommand(phone, cmd, {}), undefined, cmd);
    }
    assert.equal(sendCommand(phone, "SNAP_LOAD", { name: "../scene" }), undefined);
    assert.equal(sendCommand(send, "DLZMOD_SETTINGS_LOAD", { op: [] }), undefined);
    assert.ok(sendCommand(send, "DLZMOD_SETTINGS_LOAD", { id: "stale", load: true }));
    advance(32);
    assert.ok(ask({ op: "ping" }).running);
    assert.equal(frames.at(-1).gain, tone.gain);
    assert.ok(sendCommand(phone, "SNAP_LOAD", { name: "Show" }));
    assert.equal(frames.at(-1), null);
    assert.ok(ask(tone).running);
    assert.ok(sendCommand(send, "RESET", {}));
    assert.equal(frames.at(-1), null);
  }, lite);
});

test("oscillator: only the latest screen and the local engine with current VU groups can arm a route", () => {
  bench(({ ask, engine, send, observe, frames, replies, advance }) => {
    const phone = Object.assign(() => assert.fail("remote reply"), { dlzmodPaired: true });
    const loopback = Object.assign(() => assert.fail("wrong screen"), { dlzmodLocal: true });
    assert.ok(ctx.DLZMOD_cmdAllowed(HANDLERS, "DLZMOD_TONE", tone, phone, ROOTS));
    assert.equal(ctx.DLZMOD_cmdAllowed(HANDLERS, "DLZMOD_TONE", tone, send, ROOTS), "");
    observe({ "dlzmod.tone.pink": "AA", "dlzmod.tone.white": "AA" });
    for (const other of [send, phone, loopback]) ctx.DLZMOD_toneObserve({ cmd: "VU", args: vu }, { send: other });
    assert.equal(ask({ op: "status", sources: ["sine"] }).available, false);
    observe();
    assert.deepEqual(frames, [null]);
    for (const other of [phone, loopback, engine]) ctx.DLZMOD_toneCommand(tone, other);
    assert.deepEqual(frames, [null]);
    assert.deepEqual(ask({ op: "status" }), { available: true, running: false, sources: ["sine"] });
    assert.equal(ask({ ...tone, signal: "pink" }).running, false);
    assert.equal(ask(tone).running, true);
    advance(30);
    assert.equal(replies.at(-1).data.running, true);
    observe({});
    assert.equal(frames.at(-1), null);
    assert.equal(ask(tone).available, false);
  });
});

test("oscillator: every model mask and the hard limits including a silent Start", () => {
  for (const lite of [true, false]) bench(({ ask, observe, frames, advance }) => {
    const count = lite ? 3 : 5;
    observe();
    for (let outputs = 1; outputs < (1 << count); outputs++) {
      const silent = { ...tone, outputs, gain: -80, frequency: 20 };
      assert.ok(ask(silent).running);
      advance(25);
      assert.deepEqual(frames.at(-1).levels, Array(count).fill(-80));
      assert.ok(ask({ ...silent, op: "change", frequency: 20000, gain: -20 }).running);
      advance(25);
      assert.equal(frames.at(-1).frequency, 20000);
      for (let i = 0; i < count; i++) assert.equal(frames.at(-1).levels[i], outputs & (1 << i) ? -20 : -80);
      assert.equal(ask({ ...tone, op: "change", outputs: 0 }).running, false);
      advance(32);
      assert.equal(frames.at(-1), null);
      observe();
    }
    for (const bad of [{ signal: "square" }, { gain: -19.99 }, { gain: -81 }, { gain: NaN }, { outputs: 1 << count },
      { frequency: 19 }, { frequency: 20001 }, { outputs: 1.25 }, { outputs: 0 }, { outputs: -1 }]) {
      assert.equal(ask({ ...tone, ...bad }).running, false);
    }
  }, lite);
});

test("oscillator: jack changes preserve the other feeds and Stop cancels a pending ramp", () => {
  bench(({ ask, observe, advance, frames, jobs }) => {
    observe();
    assert.deepEqual(ask({ op: "status" }).sources, ["sine"]);
    ask(tone);
    advance(32);
    const sweep = frames.length;
    ask({ ...tone, op: "change", frequency: 16000 });
    advance(32);
    assert.deepEqual(frames.slice(sweep).map((v) => v.frequency), [2000, 4000, 8000, 16000]);
    const before = frames.length;
    ask({ ...tone, op: "change", outputs: 3 });
    advance(32);
    assert.equal(frames.length - before, 4);
    for (const frame of frames.slice(before)) assert.equal(frame.levels[0], -30);
    ask({ ...tone, op: "change", outputs: 2 });
    const stale = jobs.get(ctx.DLZMOD_toneHub.ramp);
    assert.equal(ask({ op: "stop" }).running, false);
    advance(32);
    stale.callback();
    assert.equal(frames.at(-1), null);
    assert.equal(jobs.size, 0);
    assert.equal(ask({ op: "ping" }).running, false);
  });
});

test("oscillator: live VU and screen pings needed independently, reconnect requires another Start", () => {
  bench(({ ask, observe, frames, advance, jobs }) => {
    observe();
    ask(tone);
    const stale = jobs.get(ctx.DLZMOD_toneHub.timer);
    advance(400);
    observe();
    assert.ok(ask({ op: "ping" }).running);
    stale.callback();
    advance(850);
    assert.ok(frames.at(-1));
    advance(350);
    assert.equal(frames.at(-1), null);
    observe();
    assert.equal(ask({ op: "ping" }).running, false);
    ask(tone);
    for (let i = 0; i < 2; i++) {
      advance(400);
      assert.equal(ask({ op: "ping" }).running, true);
    }
    advance(400);
    assert.equal(ask({ op: "ping" }).running, false);
    assert.equal(frames.at(-1), null);
    observe();
    assert.equal(ask({ ...tone, op: "change" }).running, false);
  });
});

test("oscillator: disconnect, recall, sleep, GUI reset and audio engine replacement cancel pending frames", () => {
  for (const action of ["close", "disconnect", "SNAP_LOAD", "SNAP_DEFAULT_LOAD", "INIT", "RESTART_GUI",
    "RESET", "FACTORY_RESET", "sleep", "replace"]) {
    bench(({ conn, screen, socket, frames, ask, observe, advance, jobs }) => {
      observe();
      ask(tone);
      if (action === "close") screen.emit("close");
      else if (action === "disconnect") socket.emit("disconnect");
      else if (action === "replace") {
        const replacement = { send: Object.assign(() => {}, conn.send) };
        ctx.DLZMOD_toneWatch(new EventEmitter(), replacement, replacement);
        observe(vu, replacement);
      } else if (action === "sleep") {
        ctx.DLZMOD_sleepState().on = true;
        ask({ op: "ping" });
      } else ctx.DLZMOD_toneObserve({ cmd: action }, conn);
      advance(50);
      assert.equal(frames.at(-1), null, action);
      assert.equal(jobs.size, 0, action);
    });
  }
});

test("oscillator: changing the local screen, applying settings or pressing sleep revokes a ramp", () => {
  for (const cause of ["screen", "loading", "setting", "sleep"]) {
    bench(({ ask, frames, observe, advance }) => {
      observe();
      assert.ok(ask(tone).running);
      if (cause === "screen") {
        const socket = new EventEmitter();
        ctx.DLZMOD_screenConnect(Object.assign(() => {}, { dlzmodLocal: true }), socket);
        socket.emit("close");
      } else if (cause === "loading" || cause === "setting") {
        const old = ctx.DLZMOD_settingsState;
        try {
          ctx.DLZMOD_settingsState = { [cause]: true };
          assert.equal(ask({ op: "ping" }).running, false);
          assert.equal(ask(tone).available, false);
        } finally {
          ctx.DLZMOD_settingsState = old;
        }
      } else {
        const old = ctx.DLZMOD_ctlFader;
        try {
          ctx.DLZMOD_ctlFader = { send() {} };
          ctx.DLZMOD_sleepSet(true, () => 0, () => {}, false, () => {});
        } finally {
          ctx.DLZMOD_ctlFader = old;
        }
      }
      advance(64);
      assert.equal(frames.at(-1), null, cause);
      assert.equal(ask({ op: "ping" }).running, false);
    });
  }
});

test("oscillator: raw messages, imported settings and scene data cannot restore playback", () => {
  const snap = { "dlzmod.tone": "foo" };
  assert.ok(ctx.DLZMOD_settingsMomentary("dlzmod.tone"));
  assert.ok(ctx.DLZMOD_keyRefusal("dlzmod.tone", "foo", true));
  assert.ok(ctx.DLZMOD_keyRefusal("dlzmod.tone", "foo", false));
  ctx.DLZMOD_snapEq(snap);
  assert.equal(snap["dlzmod.tone"], undefined);
  bench(({ ask, observe, engine, frames, advance }) => {
    observe();
    assert.ok(ask(tone).running);
    ctx.DLZMOD_toneHub.engine = Object.assign(() => { throw Error("closed"); }, engine);
    advance(32);
    assert.equal(ask({ op: "ping" }).running, false);
    assert.equal(ctx.DLZMOD_toneHub.engine, null);
    assert.equal(frames.length, 2);
  });
});
