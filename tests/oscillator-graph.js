// Host-only mixer graph harness. Feed synthetic block descriptors, never vendor code or real audio.
// Run: node --test tests/oscillator-graph.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const script = fs.readFileSync(path.join(__dirname, "../install/graph-mod/dlzmod-graph.js"), "utf8");
const raw = (options = {}) => JSON.stringify({ signal: "sine", gain: -40, frequency: 1000, outputs: 1, expires: Date.now() + 1200, ...options });

// Exercise both models' real addressing rules. The synthetic sources are deliberately
// strict examples of a possible descriptor shape, never evidence of a device match.
function board(jacks) {
  const buf = (name) => ({ name });
  const createBuffer = (names) => Array.isArray(names) ? names.map(buf) : buf(names);
  const bank = (tag, n) => Array.from({ length: n }, (_, i) => buf(tag + i));
  const aout = bank("aout", 32), cout = bank("cout", 4), pair = bank("master", 2);
  const main = jacks === 2 ? [aout[16], aout[20]] : cout.slice(0, 2);
  const ctx = vm.createContext({ createBuffer, zero: buf("zero"), VU_THRESHOLD: 1, T_PEAK: 0 });
  vm.runInContext(script, ctx);
  const tone = { type: "SineGen", freq: 1000, gain: -20, enable: "@censorBleep" };
  const player = { type: "StereoPlayer", file: "/srv/bankPlayer/default/Mackie After Dark.wav", right: buf("setupR"),
    play: "@ez.hp.play", loop: 1 };
  const graph = [
    [buf("pad"), tone], [buf("setupL"), player],
    [pair[0], { type: "Gain", gain: "@m.mix", mute: "@m.mute", right: pair[1] }],
    [main[0], { type: "CopyFrom", src: pair[0] }, main[1], { type: "CopyFrom", src: pair[1] },
      ctx.DLZMOD_limiter(main)],
    [buf("record"), { type: "CopyFrom", src: pair[0] }],
    [buf("digital"), { type: "CopyFrom", src: pair[1] }],
  ];
  const pairs = [main];
  for (let n = 0; n < jacks; n++) {
    const hp = [aout[8 * n], aout[8 * n + 4]];
    pairs.push(hp);
    for (const [side, out] of hp.entries()) {
      graph.push([out, [{ type: "CopyFrom", src: `@a.${n}.dlzmodSolo ? solo : master` }],
        { type: "Gain", gain: `@a.${n}.mix`, mute: `@a.${n}.mute` },
        { type: "CopyTo", dest: buf("usb" + n + side) }, { type: "CopyTo", dest: buf("ndi" + n + side) }]);
    }
  }
  function attach() {
    graph.push(ctx.DLZMOD_hpFinish(graph, aout));
    graph.push(ctx.DLZMOD_toneFinish(graph, aout, main, cout));
    return Object.keys(ctx.DLZMOD_toneStatus()).sort();
  }
  return { ctx, graph, pairs, main, aout, cout, tone, player, attach };
}

function run(ctx, expr, rawState, faders = {}) {
  const js = expr.replace(/@([A-Za-z0-9_.]+)/g, (_, key) => {
    if (key === "dlzmod.tone") return JSON.stringify(rawState);
    if (Object.hasOwn(faders, key)) return JSON.stringify(faders[key]);
    return "0";
  });
  return vm.runInContext(js, ctx);
}

for (const jacks of [2, 4]) {
  test(`${jacks} jacks: every selection goes only to its physical stereo destinations`, () => {
    const { ctx, graph, attach, pairs, tone, player } = board(jacks);
    const original = JSON.stringify([tone, player]);
    assert.deepEqual(attach(), ["dlzmod.tone.pink", "dlzmod.tone.sine", "dlzmod.tone.white"]);
    assert.equal(JSON.stringify([tone, player]), original, "censor and setup controls unchanged");
    const blocks = graph.flat(Infinity);
    const routes = blocks.filter((b) => b.type === "GainWithLinMixTo");
    assert.equal(routes.length, 2 * (1 + jacks));
    const limiter = blocks.findIndex((b) => b.vu === "dlzmodLimIn");
    const tap = blocks.findLastIndex((b) => b.type === "CopyTo");
    assert.ok(blocks.indexOf(routes[1]) < limiter);
    assert.ok(blocks.indexOf(routes[2]) > tap);
    const signals = { sine: "dlzmodOscSin", pink: "dlzmodOscPink", white: "dlzmodOscWhite" };
    for (const [signal, name] of Object.entries(signals)) {
      for (let outputs = 0; outputs < 2 ** (1 + jacks); outputs++) {
        const msg = raw({ signal, outputs });
        for (const [i, mix] of routes.entries()) {
          const jack = Math.floor(i / 2), active = !!(outputs & (1 << jack));
          const dest = run(ctx, mix.dest, msg);
          assert.equal(dest, active ? pairs[jack][i % 2] : ctx.DLZMOD_toneMap.silence);
          assert.equal(run(ctx, mix.src, msg).name, outputs ? name : "zero");
          assert.equal(run(ctx, mix.mute, msg), !active);
          assert.equal(run(ctx, mix.gain, msg), active ? (signal === "sine" ? -20 : -40) : -200);
        }
      }
    }
  });

  test(`${jacks} jacks: level, mute and silent minimum by jack, online and on reconnect`, () => {
    const { ctx, graph, attach, pairs } = board(jacks);
    attach();
    const routes = graph.flat(Infinity).filter((b) => b.type === "GainWithLinMixTo");
    const all = (1 << (jacks + 1)) - 1;
    const live = raw({ outputs: all, gain: -20 });
    for (const [i, mix] of routes.entries()) {
      const bit = i >> 1;
      const name = bit ? "a." + (bit - 1) : "m";
      const mute = { [name + ".mute"]: 1 };
      assert.equal(run(ctx, mix.gain, live, { [name + ".mix"]: -30 }), -30);
      assert.equal(run(ctx, mix.gain, live, { [name + ".mix"]: 10 }), 0);
      assert.equal(run(ctx, mix.gain, live, mute), -200);
      assert.equal(run(ctx, mix.dest, live, mute), ctx.DLZMOD_toneMap.silence);
      assert.equal(run(ctx, mix.dest, live, { [name + ".mix"]: -200 }), ctx.DLZMOD_toneMap.silence);
      assert.equal(run(ctx, mix.dest, live), pairs[bit][i % 2]);
    }
    const levels = [-40, -60, -80, -30, -20].slice(0, pairs.length);
    const ramp = raw({ outputs: all, gain: -20, levels });
    for (const [i, mix] of routes.entries()) {
      const level = levels[i >> 1];
      assert.equal(run(ctx, mix.gain, ramp), level === -80 ? -200 : level + 20);
    }
    const bad = [raw({ levels: [8] }), raw({ levels: null }), raw({ levels: levels.map(() => -15) }),
      raw({ levels: levels.map(() => -40) }),"", null, undefined, "{}", false, true, "null", 1, 0, "no", "[]", "x".repeat(260),
      raw({ gain: -80 }), raw({ gain: -19 }), raw({ outputs: -1 }), raw({ outputs: all + 1 }),
      raw({ outputs: 1.5 }), raw({ outputs: "1" }), raw({ frequency: 19 }), raw({ frequency: 20001 }),
      raw({ frequency: "1000" }), raw({ signal: "constructor" }), raw({ gain: "0" })];
    for (const value of bad) {
      assert.equal(ctx.DLZMOD_toneState(value), null);
      assert.equal(ctx.DLZMOD_toneSource(value), ctx.zero);
      for (const mix of routes) assert.equal(run(ctx, mix.dest, value), ctx.DLZMOD_toneMap.silence);
    }
  });
}

test("source bindings: private sweep, noise controls and retained sine value", () => {
  const { ctx, graph, attach, tone, player } = board(4);
  attach();
  const blocks = graph.flat(Infinity);
  const sine = blocks.find((b) => b.type === "SineGen" && b !== tone);
  const noise = blocks.find((b) => b.type === "StereoPlayer" && b !== player);
  assert.equal(noise.file, "/run/dlzmod-osc/noise.wav");
  assert.equal(noise.buf, ctx.DLZMOD_toneMap.waves.pink);
  assert.equal(noise.right, ctx.DLZMOD_toneMap.waves.white);
  assert.notEqual(noise.right, player.right);
  assert.equal(sine.gain, -20);
  for (const frequency of [20, 20.5, 1000, 20000]) {
    const msg = raw({ frequency });
    assert.equal(run(ctx, sine.freq, msg), frequency);
    assert.equal(run(ctx, sine.enable, msg), true);
    assert.equal(run(ctx, noise.play, msg), false);
  }
  for (const signal of ["pink", "white"]) {
    assert.equal(run(ctx, noise.play, raw({ signal })), true);
    assert.equal(run(ctx, sine.enable, raw({ signal })), false);
  }
  assert.equal(run(ctx, noise.play, ""), false);
  assert.equal(run(ctx, sine.enable, ""), false);
});

test("fail silent: unknown physical wiring, a send after Main, ambiguous or unproved control", () => {
  for (const change of [
    r => { r.aout[0] = r.aout[2]; },
    r => { r.aout[1] = r.aout[0]; },
    r => { r.main[0] = r.aout[3]; },
    r => { r.graph[3][3].src = r.graph[3][1].src; },
    r => { r.graph[3][1].src = r.aout[0]; r.graph[2][0] = r.aout[0]; },
    r => { r.graph[3][4][7].type = "CopyTo"; },
    r => { r.graph[3][4][5].right = r.aout[0]; },
    r => { r.graph[3][4][5].vu = "other"; },
    r => { r.graph[2][1].mute = "@a.0.mute"; },
    r => { r.graph[6][1][0].src = "@a.1.dlzmodSolo ? solo : master"; },
    r => { r.graph[6][2].mute = "@m.mute"; },
    r => { r.graph.push([r.main[0], { type: "CopyTo", dest: r.aout[2] }]); },
    r => { r.graph.push([r.aout[2], { type: "CopyFrom", src: r.main[0] }]); },
    r => { r.graph.push([r.aout[2], { type: "CopyFrom", src: "@switch ? masterOuts[1] : temp" }]); },
    r => { r.tone.dest = r.main[0]; r.player.id = "shared"; },
    r => { r.tone.freq = 500; r.player.file = "/srv/private.wav"; },
  ]) {
    const r = board(2);
    change(r);
    assert.deepEqual(r.attach(), []);
    assert.ok(!JSON.stringify(r.graph).includes("@dlzmod.tone"));
    assert.equal(r.ctx.DLZMOD_toneState(raw()), null);
  }
});

test("a stalled hub cannot renew a cached command on the next graph evaluation", () => {
  const r = board(4);
  r.attach();
  let now = 10000;
  r.ctx.Date = { now: () => now };
  const packet = raw({ expires: now + 1200 });
  assert.equal(r.ctx.DLZMOD_tonePlay(packet, true), true);
  now += 1200;
  assert.equal(r.ctx.DLZMOD_tonePlay(packet, true), false);
  now -= 1200;
  assert.equal(r.ctx.DLZMOD_tonePlay(packet, true), false);
  assert.equal(r.ctx.DLZMOD_tonePlay(raw({ expires: now + 2000 }), true), false);
  assert.equal(r.ctx.DLZMOD_tonePlay(raw({ expires: null }), true), false);
});

test("offer only recognized sources; no name or control shared with a stock plugin", () => {
  const t = board(2);
  t.player.loop = false;
  delete t.tone.enable;
  t.tone.bypass = "!@censorBleep";
  assert.deepEqual(t.attach(), ["dlzmod.tone.sine"]);
  assert.equal(t.ctx.DLZMOD_toneSource(raw({ signal: "pink" })), t.ctx.zero);
  const p = board(4);
  p.tone.freq = "@other";
  assert.deepEqual(p.attach(), ["dlzmod.tone.pink", "dlzmod.tone.white"]);
  assert.equal(p.ctx.DLZMOD_toneSource(raw()), p.ctx.zero);
});
