// A page-local draft so a scene cannot store or start a test signal. Only the hub confirms playback.
// The first three side knobs use DLZMOD_knobs' stand-ins without putting oscillator values in Data.
function DLZMOD_oscDefaults() {
  return { wave: 0, gain: -80, pitch: 0, outputs: 0, active: false, running: false, available: false,
    message: "Waiting for audio routing...", timer: null, heard: 0, seen: null, watch: null, sources: 0, confirmed: 0 };
}

// The graph advertises a source only after checking the physical routes. Require a fresh
// advertisement on each visit and a reply from the hub before Start becomes available.
const DLZMOD_OSC_WAVES = ["sine", "pink", "white"];
function DLZMOD_oscVu(data, now = DLZMOD_frameNow()) {
  const pg = typeof app !== "undefined" && app && DLZMOD_page(), p = pg && pg.osc;
  if (!data || !DLZMOD_oscHere(p)) return;
  let mask = 0;
  for (let i = 0; i < DLZMOD_OSC_WAVES.length; i++) {
    const field = data["dlzmod.osc." + DLZMOD_OSC_WAVES[i]];
    if (typeof field === "string" && field) mask |= 1 << i;
  }
  if (!mask) return;   // an unrelated VU group cannot keep the page armed
  const s = p.session;
  const stale = s.seen === null || now < s.seen || now - s.seen >= 2000;
  s.seen = now;
  if (!stale && mask === s.sources) return;
  clearTimeout(s.watch);
  s.watch = setTimeout(() => DLZMOD_oscWatch(p, s), 2000);
  DLZMOD_oscSources(p, mask);
}

function DLZMOD_oscWatch(p, s) {
  if (s !== p.session || s.seen === null) return;
  if (!DLZMOD_oscHere(p)) return DLZMOD_oscLeave(p);
  const age = DLZMOD_frameNow() - s.seen;
  if (age >= 0 && age < 2000) {
    s.watch = setTimeout(() => DLZMOD_oscWatch(p, s), 2000 - age);
    return;
  }
  s.seen = null;
  DLZMOD_oscSources(p, 0);
}

function DLZMOD_oscSources(p, mask) {
  const s = p.session;
  if (s.active) DLZMOD_oscStop(s);
  s.confirmed = 0;
  s.sources = mask;
  s.available = false;
  s.message = mask ? "Checking oscillator..." : "Unavailable: no verified audio route";
  $NET.cmd("DLZMOD_OSC", { op: "status", sources: DLZMOD_OSC_WAVES.filter((name, i) => mask & (1 << i)) });
  p.update();
}

function DLZMOD_oscReady(s) {
  return !!(s.available && (s.confirmed & (1 << s.wave)));
}

// Forty steps per decade, centred on 1 kHz. Pin the ends: 50 and 20 are not powers of ten.
function DLZMOD_oscHz(pitch) {
  if (pitch <= -68) return 20;
  if (pitch >= 52) return 20000;
  return Math.round(1000 * 10 ** (pitch / 40));
}

function DLZMOD_oscLabels(s) {
  const hz = DLZMOD_oscHz(s.pitch);
  return [["Sine", "Pink Noise", "White Noise"][s.wave], s.gain === -80 ? "Silent" : s.gain + " dB",
    s.wave ? "Off" : hz >= 1000 ? hz / 1000 + " kHz" : hz + " Hz"];
}

function DLZMOD_oscControls(p) {
  const s = p.session;
  return DLZMOD_knobs(["Signal", "Gain", "Frequency"].map((name, i) => {
    const color = Color.knobs[i];
    return {
      title: () => "Oscillator", subTitle: () => name, color: () => color, control: { color }, keys: [],
      value: () => [s.wave / 2, (s.gain + 80) / 60, s.wave ? 0 : (s.pitch + 68) / 120][i],
      valueText: () => s.labels[i], stepKey: (steps) => DLZMOD_oscTurn(p, i, steps),
    };
  }));
}

function DLZMOD_oscHere(p) {
  return !!(p && p.session && p.globalVisible() && !DLZMOD_external() && !Data.get("dlzmod.sleep"));
}

function DLZMOD_oscTurn(p, n, steps) {
  if (!DLZMOD_oscHere(p) || !Number.isInteger(steps) || !steps || Math.abs(steps) > 24) return;
  const s = p.session;
  if (!app.panel || app.panel.data !== s.knobs || (n === 2 && s.wave)) return;
  if (n === 0) s.wave = Math.min(2, Math.max(0, s.wave + steps));
  if (n === 1) s.gain = Math.min(-20, Math.max(-80, s.gain + steps));
  if (n === 2) s.pitch = Math.min(52, Math.max(-68, s.pitch + steps));
  s.labels = DLZMOD_oscLabels(s);
  app.panel.update();
  DLZMOD_oscChanged(p);
}

function DLZMOD_oscEnter(p) {
  if (!p || p.session || !p.globalVisible() || DLZMOD_external() || Data.get("dlzmod.sleep")) return;
  const s = p.session = DLZMOD_oscDefaults();
  s.labels = DLZMOD_oscLabels(s);
  s.knobs = DLZMOD_oscControls(p);
  s.steps = DLZMOD_knobState.steps;
  SET_KNOBS(s.knobs);
  DLZMOD_oscSources(p, 0);
}

function DLZMOD_oscLeave(p) {
  const s = p && p.session;
  if (!s) return;
  p.session = null;
  clearTimeout(s.watch);
  if (s.active) DLZMOD_oscStop(s);
  if (DLZMOD_knobState.steps === s.steps) DLZMOD_knobState.steps = [];
  // A page that has already installed its list owns the knobs now.
  if (app.panel && app.panel.data === s.knobs && app.pageSettings && app.pageSettings.setKnobs) {
    app.pageSettings.setKnobs();
  }
}

// Losing the socket or entering sleep cancels this session. A new one always starts at silence.
function DLZMOD_oscReconnect() {
  const pg = DLZMOD_page(), p = pg && pg.osc;
  if (!p) return;
  DLZMOD_oscLeave(p);
  DLZMOD_oscEnter(p);
}

function DLZMOD_oscSend(s, op) {
  $NET.cmd("DLZMOD_OSC", { op, signal: DLZMOD_OSC_WAVES[s.wave], gain: s.gain,
    frequency: DLZMOD_oscHz(s.pitch), outputs: s.outputs });
}

function DLZMOD_oscStop(s) {
  clearInterval(s.timer);
  s.timer = null;
  s.active = false;
  s.running = false;
  s.available = false;
  s.message = "Stopping...";
  $NET.cmd("DLZMOD_OSC", { op: "stop" });
}

function DLZMOD_oscChanged(p) {
  const s = p.session;
  if (s.active) {
    if (s.outputs && DLZMOD_oscReady(s)) DLZMOD_oscSend(s, "change");
    else DLZMOD_oscStop(s);
  }
  p.update();
}

function DLZMOD_oscRoute(p, bit) {
  if (!DLZMOD_oscHere(p)) return;
  p.session.outputs ^= bit;
  DLZMOD_oscChanged(p);
}

function DLZMOD_oscToggle(p) {
  if (!DLZMOD_oscHere(p)) return;
  const s = p.session;
  if (s.active) DLZMOD_oscStop(s);
  else {
    if (!DLZMOD_oscReady(s) || !s.outputs) return;
    if (DLZMOD_frameNow() - s.seen >= 2000) return DLZMOD_oscWatch(p, s);
    s.active = true;
    s.heard = DLZMOD_frameNow();
    s.message = "Starting...";
    s.timer = setInterval(() => DLZMOD_oscLease(p, s), 400);
    DLZMOD_oscSend(s, "start");
  }
  p.update();
}

// The hub's short lease needs a live page. Never renew across a lost connection or a page switch.
function DLZMOD_oscLease(p, s) {
  if (s !== p.session || !s.active) return;
  if (!DLZMOD_oscHere(p)) return DLZMOD_oscLeave(p);
  const now = DLZMOD_frameNow();
  if (now < s.seen || now - s.seen >= 2000) return DLZMOD_oscWatch(p, s);
  const age = now - s.heard;
  if (age < 0 || age >= 1200) {
    DLZMOD_oscStop(s);
    s.message = "No reply from audio engine";
    p.update();
  } else if (s.running) $NET.cmd("DLZMOD_OSC", { op: "ping" });
}

function DLZMOD_oscStatus(reply) {
  const pg = DLZMOD_page(), p = pg && pg.osc;
  if (!DLZMOD_oscHere(p)) return;
  const s = p.session;
  const available = !!reply && reply.available === true && typeof reply.running === "boolean";
  DLZMOD_oscReply(s, reply, available);
  p.update();
}

function DLZMOD_oscReply(s, reply, available) {
  const sources = available && Array.isArray(reply.sources) ? reply.sources : [];
  s.confirmed = DLZMOD_OSC_WAVES.reduce((mask, name, i) => sources.includes(name) ? mask | (1 << i) : mask, 0)
    & s.sources;
  const running = available && reply.running && !reply.error && (s.confirmed & (1 << s.wave)) !== 0;
  if (reply && reply.running && (!s.active || !running)) {
    // Stop may have overtaken the first status. Only a Start tap can arm the generator.
    DLZMOD_oscStop(s);
  } else {
    s.heard = DLZMOD_frameNow();
    if (!running) {
      clearInterval(s.timer);
      s.timer = null;
      s.active = false;
    }
    s.running = running;
    s.available = available && !reply.error && s.confirmed !== 0;
    s.message = !s.available ? "Oscillator unavailable. Check audio routing." : running ? "Playing" : "Stopped";
  }
}

// Labels follow the three encoders in panel order; the bottom row never moves when the list of jacks changes.
function DLZMOD_oscPanel(parent, y, w) {
  const labels = typeof LITE_MODE !== "undefined" && LITE_MODE ? ["Main", "HP 1", "HP 2"]
    : ["Main", "HP 1", "HP 2", "HP 3", "HP 4"];
  const gap = 12, width = Math.floor((w - 48 + gap) / labels.length) - gap;
  return new Widget(parent, {
    anchors: [0, y], size: [w, DLZMOD_panelH()], bgColor: Color.bgDark,
    _constructor: function () {
      this.routes = labels.map((name, i) => new ToggleButton(this, {
        anchors: [24 + i * (width + gap), 207], w: width, h: 60, text: name,
        textStyle: { font: Font.font(600, "16pt"), align: "center", valign: "middle", offsetX: 0, offsetY: 0 },
        colors: [Color.buttonBg, DLZMOD_accent()], textColor: Color.white, textColorON: Color.black,
        onToggleON: () => DLZMOD_oscRoute(this, 1 << i), onToggleOFF: () => DLZMOD_oscRoute(this, 1 << i),
        getVal: () => !!(this.session && (this.session.outputs & (1 << i))),
      }));
      this.play = new E1Button(this, {
        anchors: [w - 234, 294], size: [210, 70], text: "Start", enabled: false, triggerOnUp: true,
        textStyle: { font: Font.font(600, "20pt") }, onPress: () => DLZMOD_oscToggle(this),
        getState: function () {
          const s = this.parent.session;
          this.enabled = !!(s && (s.active || DLZMOD_oscReady(s) && s.outputs));
          this.text = s && s.active ? "Stop" : "Start";
          this.colors = s && s.active ? [Color.deny, Color.red] : [Color.confirm, Color.main];
        },
      });
    },
    paint: function (t) { if (this.session) DLZMOD_oscPaint(this.session, t); },
    onHide: function () { DLZMOD_oscLeave(this); },
  });
}

function DLZMOD_oscPaint(s, t) {
  const left = { color: Color.white, align: "left", valign: "middle", font: Font.font(500, "16pt") };
  const small = { ...left, font: Font.font(500, "13pt"), color: "#bdbdbd" };
  t.fRect(DLZMOD_accent(), 0, 0, 914, 4);
  t.drawText("Oscillator", 24, 35, { ...left, font: Font.font(600, "20pt") });
  t.drawText(s.running ? "Playing" : "Stopped", 890, 35,
    { ...left, align: "right", color: s.running ? Color.green : small.color });
  ["Signal", "Gain", "Frequency"].forEach((name, i) => {
    const x = 24 + i * 292, dim = i === 2 && s.wave;
    const color = dim ? "#888888" : Color.knobs[i];
    t.fRect(Color.buttonBg, x, 68, 280, 90);
    t.fRect(color, x, 68, 4, 90);
    t.drawText("Knob " + (i + 1) + "    " + name, x + 18, 93, { ...small, color: dim ? color : small.color });
    t.drawText(s.labels[i], x + 18, 129, { ...left, font: Font.font(600, "19pt"), color: dim ? color : Color.white });
  });
  t.drawText("Outputs", 24, 184, left);
  t.drawText("Choose one or more", 130, 184, small);
  t.fRect(Color.menuSeparator, 24, 281, 866, 1);
  const info = s.available && !DLZMOD_oscReady(s) ? s.labels[0] + " unavailable. Turn knob 1." : s.message;
  t.drawText(info, 24, 312, { ...left, color: DLZMOD_oscReady(s) ? Color.white : DLZMOD_accent(), max: 620 });
  const hint = s.running ? "Leaving this page stops the signal." : "Turn output levels down before starting.";
  t.drawText(hint, 24, 347, small);
}
