// A test signal belongs to one visit to the local screen. Send only to the
// engine that advertised the physical routes. A hub key would survive a restart.
var DLZMOD_toneHub;
function DLZMOD_toneState() {
  if (!DLZMOD_toneHub) DLZMOD_toneHub = { engine: null, sources: [], seen: 0, owner: null, live: null, timer: null };
  return DLZMOD_toneHub;
}

function DLZMOD_toneWatch(socket, conn) {
  try {
    if (!DLZMOD_ctlLocalSio(conn)) return;
    socket.on("disconnect", () => DLZMOD_toneLost(conn.send));
  } catch (e) {
    console.error("dlzmod: oscillator watch:", e.message);
  }
}

function DLZMOD_toneLost(send) {
  const s = DLZMOD_toneHub;
  if (!s || !send) return;
  if (send === s.owner) DLZMOD_toneHalt(s);
  if (send === s.engine) {
    DLZMOD_toneHalt(s);
    s.engine = null;
    s.sources = [];
  }
}

// [guess] The local DSP client's VU command carries the same map as the screen receives.
// Ignore the screen's own capability list: only the graph can authorize a physical route.
// A VU frame is hot, so inspect three named properties without collecting its other keys.
function DLZMOD_toneObserve(msg, conn) {
  try {
    if (!msg || typeof msg.cmd !== "string") return;
    if (msg.cmd === "VU" && DLZMOD_ctlLocalSio(conn)) {
      DLZMOD_toneMeter(conn.send, msg.args || msg.data);
    } else if (DLZMOD_toneHub && DLZMOD_toneHub.live && DLZMOD_toneReset(msg.cmd, conn)) {
      DLZMOD_toneHalt(DLZMOD_toneHub);
    }
  } catch (e) {
    console.error("dlzmod: oscillator:", e.message);
    if (DLZMOD_toneHub) DLZMOD_toneHalt(DLZMOD_toneHub);
  }
}

function DLZMOD_toneReset(cmd, conn) {
  if (cmd === "INIT") return conn && conn.send === DLZMOD_toneHub.engine;
  return /^(SNAP_LOAD|SNAP_DEFAULT_LOAD|RESET|FACTORY_RESET|RESTART_GUI|DLZMOD_SETTINGS_LOAD)$/.test(cmd);
}

function DLZMOD_toneMask(vu) {
  if (!vu || typeof vu !== "object") return 0;
  const tone = vu["dlzmod.tone.sine"];
  const noise = globalThis.DLZMOD_toneNoiseReady === true;
  const pink = noise && vu["dlzmod.tone.pink"];
  const white = noise && vu["dlzmod.tone.white"];
  return (typeof tone === "string" && tone ? 1 : 0) | (typeof pink === "string" && pink ? 2 : 0) |
    (typeof white === "string" && white ? 4 : 0);
}

function DLZMOD_toneMeter(send, vu) {
  const mask = DLZMOD_toneMask(vu);
  if (!mask && !DLZMOD_toneHub) return;
  const s = DLZMOD_toneState();
  if (!mask && send !== s.engine) return;
  const now = DLZMOD_monoNow();
  if (send !== s.engine || mask !== s.mask || now - s.seen >= 1200) {
    DLZMOD_toneHalt(s);
    s.mask = mask;
    s.sources = ["sine", "pink", "white"].filter((_, i) => mask & (1 << i));
    s.engine = mask ? send : null;
    if (s.engine) DLZMOD_toneWrite(s, null);
  }
  s.seen = now;
}

// The socket is dedicated to dspserver. Sending directly keeps the command out of
// browsers, snapshot saves, settings exports and the state broadcast on reconnect.
function DLZMOD_toneWrite(s, value) {
  try {
    if (!s.engine) return false;
    const frame = value && { ...value, expires: Date.now() + 1200 };
    s.engine({ "dlzmod.tone": frame ? JSON.stringify(frame) : "" });
    s.live = value;
    return true;
  } catch (e) {
    console.error("dlzmod: oscillator route:", e.message);
    s.engine = null;
    s.sources = [];
    return false;
  }
}

function DLZMOD_toneHalt(s) {
  clearTimeout(s.timer);
  clearTimeout(s.ramp);
  s.timer = s.ramp = null;
  s.owner = s.goal = null;
  if (s.live) DLZMOD_toneWrite(s, null);
  s.live = null;
}

// Page pings arrive every 400 ms. Do not let a delayed ping bridge a hung hub or stalled DSP.
function DLZMOD_toneCurrent(s) {
  const now = DLZMOD_monoNow();
  if (s.owner && (now >= s.until || s.owner !== DLZMOD_noteState.screen)) DLZMOD_toneHalt(s);
  if (!s.engine || now < s.seen || now - s.seen >= 1200 || DLZMOD_sleepState().on ||
      (DLZMOD_settingsState && DLZMOD_settingsState.setting)) {
    DLZMOD_toneHalt(s);
    return false;
  }
  return true;
}

function DLZMOD_toneRenew(s) {
  clearTimeout(s.timer);
  s.until = DLZMOD_monoNow() + 1200;
  const timer = setTimeout(() => {
    if (s.timer === timer) DLZMOD_toneHalt(s);
  }, 1200);
  s.timer = timer;
}

function DLZMOD_toneTarget(a, sources, lite) {
  if (![0, 1, true, false].includes(lite)) return null;
  if (!sources.includes(a.signal) || !Number.isFinite(a.gain) || a.gain < -80 || a.gain > -20 ||
      !Number.isFinite(a.frequency) || a.frequency < 20 || a.frequency > 20000 ||
      !Number.isInteger(a.outputs) || a.outputs < 1 || a.outputs >= (lite ? 8 : 32)) return null;
  const levels = Array.from({ length: lite ? 3 : 5 }, (_, i) => a.outputs & (1 << i) ? a.gain : -80);
  return { signal: a.signal, frequency: a.frequency, gain: a.gain, outputs: a.outputs, levels };
}

// Ramp only the jacks changing level. A wave switch takes every route through silence.
// Confirm the engine interpolates each step inside a DSP block before enabling the graph.
function DLZMOD_toneRamp(s, goal) {
  clearTimeout(s.ramp);
  s.goal = goal;
  const from = s.live || { ...goal, levels: goal.levels.map(() => -80) };
  const swap = from.signal !== goal.signal;
  let step = 0;
  function advance() {
    if (s.goal !== goal || !DLZMOD_toneCurrent(s)) return;
    const down = swap && step < 4;
    step++;
    const fraction = (step - (swap && !down ? 4 : 0)) / 4;
    const levels = goal.levels.map((level, i) => {
      const start = swap && !down ? -80 : from.levels[i];
      return start + ((down ? -80 : level) - start) * fraction;
    });
    const outputs = levels.reduce((mask, db, i) => db > -80 ? mask | (1 << i) : mask, goal.outputs);
    const frame = { ...(down ? from : goal), outputs, levels, gain: Math.max(...levels) };
    if (!swap && fraction < 1 && goal.signal === "sine" && from.frequency !== goal.frequency) {
      frame.frequency = from.frequency * (goal.frequency / from.frequency) ** fraction;
    }
    if (!DLZMOD_toneWrite(s, frame)) return DLZMOD_toneHalt(s);
    if (fraction < 1 || down) s.ramp = setTimeout(advance, 8);
    else if (!s.owner) DLZMOD_toneHalt(s);
  }
  advance();
}

function DLZMOD_tonePing(s, send) {
  if (s.owner !== send || !s.live || !DLZMOD_toneWrite(s, s.live)) return DLZMOD_toneHalt(s);
  DLZMOD_toneRenew(s);
}

function DLZMOD_toneApply(s, a, send) {
  if (a.op === "stop" || (a.op === "change" && a.outputs === 0)) {
    if (s.live && s.owner) {
      s.owner = null;
      DLZMOD_toneRamp(s, { ...s.live, gain: -80, levels: s.live.levels.map(() => -80) });
    }
    return;
  }
  if (a.op === "status") return DLZMOD_toneHalt(s);
  if (a.op === "ping") return DLZMOD_tonePing(s, send);
  const begin = a.op === "start" && !s.owner;
  const change = a.op === "change" && s.owner === send;
  const goal = DLZMOD_toneTarget(a, s.sources, globalThis.isDLZLite);
  if (!(begin || change) || !goal) return DLZMOD_toneHalt(s);
  s.owner = send;
  DLZMOD_toneRenew(s);
  DLZMOD_toneRamp(s, goal);
}

function DLZMOD_toneCommand(args, send) {
  if (!send || send.dlzmodLocal !== true || send.dlzmodSio || send !== DLZMOD_noteState.screen) return;
  const s = DLZMOD_toneState();
  try {
    if (DLZMOD_toneCurrent(s)) DLZMOD_toneApply(s, args || {}, send);
    const available = DLZMOD_toneCurrent(s);
    const data = { available, running: !!s.owner, sources: available ? s.sources : [] };
    send({ cmd: "DLZMOD_TONE_STATE", id: 0, data });
  } catch (e) {
    DLZMOD_toneHalt(s);
    console.error("dlzmod: oscillator command:", e.message);
  }
}
