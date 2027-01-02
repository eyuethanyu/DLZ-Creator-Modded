// A test signal belongs to one visit to the local screen. A hub key would survive a restart.
var DLZMOD_toneHub;
function DLZMOD_toneState() {
  if (!DLZMOD_toneHub) DLZMOD_toneHub = { engine: null, seen: null, owner: null, live: null, timer: null };
  return DLZMOD_toneHub;
}

// dspserver and faderlink share a loopback transport, User-Agent and INIT.
// Only the host bench can supply a known DSP connection. The card passes no identity.
function DLZMOD_toneWatch(socket, conn, verifiedDsp = null) {
  try {
    if (conn !== verifiedDsp || !DLZMOD_ctlLocalSio(conn) || conn === DLZMOD_ctlFader) return;
    const send = conn.send;
    socket.once("disconnect", () => DLZMOD_toneLost(send));
    const s = DLZMOD_toneState();
    DLZMOD_toneHalt(s);
    s.engine = send;
    s.seen = null;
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
    s.seen = null;
  }
}

// Only accepted commands reach this hook. A VU frame can refresh a known engine,
// never identify one or move its route to a different socket.
function DLZMOD_toneObserve(msg, conn) {
  const s = DLZMOD_toneHub;
  if (!s || !s.engine || !msg || typeof msg.cmd !== "string") return;
  try {
    if (msg.cmd === "VU" || msg.cmd === "INIT") {
      if (!conn || conn.send !== s.engine) return;
      DLZMOD_toneMeter(s, msg.cmd === "VU" ? msg.args || msg.data : null);
    } else if (s.live && /^(SNAP_LOAD|SNAP_DEFAULT_LOAD|RESET|FACTORY_RESET|RESTART_GUI)$/.test(msg.cmd)) {
      DLZMOD_toneHalt(s);
    }
  } catch (e) {
    console.error("dlzmod: oscillator:", e.message);
    DLZMOD_toneHalt(s);
    s.seen = null;
  }
}

function DLZMOD_toneMeter(s, vu) {
  const field = vu && vu["dlzmod.tone.sine"];
  const sine = typeof field === "string" && field.length > 0;
  const now = DLZMOD_monoNow();
  if (!sine || s.seen === null || now < s.seen || now - s.seen >= 1200) {
    DLZMOD_toneHalt(s);
    if (sine) DLZMOD_toneWrite(s, null);
  }
  s.seen = sine ? now : null;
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
  if (!s.engine || s.seen === null || now < s.seen || now - s.seen >= 1200 || DLZMOD_sleepState().on ||
      (DLZMOD_settingsState && (DLZMOD_settingsState.loading || DLZMOD_settingsState.setting))) {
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

function DLZMOD_toneTarget(a, lite) {
  if (![0, 1, true, false].includes(lite)) return null;
  if (a.signal !== "sine" || !Number.isFinite(a.gain) || a.gain < -80 || a.gain > -20 ||
      !Number.isFinite(a.frequency) || a.frequency < 20 || a.frequency > 20000 ||
      !Number.isInteger(a.outputs) || a.outputs < 1 || a.outputs >= (lite ? 8 : 32)) return null;
  const levels = Array.from({ length: lite ? 3 : 5 }, (_, i) => a.outputs & (1 << i) ? a.gain : -80);
  return { signal: a.signal, frequency: a.frequency, gain: a.gain, outputs: a.outputs, levels };
}

// Ramp only the jacks changing level.
// Confirm the engine interpolates each step inside a DSP block before enabling the graph.
function DLZMOD_toneRamp(s, goal) {
  clearTimeout(s.ramp);
  s.goal = goal;
  const from = s.live || { ...goal, levels: goal.levels.map(() => -80) };
  let step = 0;
  function advance() {
    if (s.goal !== goal || !DLZMOD_toneCurrent(s)) return;
    const fraction = ++step / 4;
    const levels = goal.levels.map((level, i) => from.levels[i] + (level - from.levels[i]) * fraction);
    const outputs = levels.reduce((mask, db, i) => db > -80 ? mask | (1 << i) : mask, goal.outputs);
    const frame = { ...goal, outputs, levels, gain: Math.max(...levels) };
    if (fraction < 1 && from.frequency !== goal.frequency) {
      frame.frequency = from.frequency * (goal.frequency / from.frequency) ** fraction;
    }
    if (!DLZMOD_toneWrite(s, frame)) return DLZMOD_toneHalt(s);
    if (fraction < 1) s.ramp = setTimeout(advance, 8);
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
  const goal = DLZMOD_toneTarget(a, globalThis.isDLZLite);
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
    const data = { available, running: !!s.owner, sources: available ? ["sine"] : [] };
    send({ cmd: "DLZMOD_TONE_STATE", id: 0, data });
  } catch (e) {
    DLZMOD_toneHalt(s);
    console.error("dlzmod: oscillator command:", e.message);
  }
}
