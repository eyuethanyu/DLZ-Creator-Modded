// A page-local draft so a scene cannot store or start a test signal. Only the hub confirms playback.
// The first three side knobs use DLZMOD_knobs' stand-ins without putting oscillator values in Data.
function DLZMOD_toneDefaults() {
  return { wave: 0, gain: -80, pitch: 0, outputs: 0, active: false, running: false, available: false,
    message: "Waiting for audio routing...", timer: null, heard: 0, seen: null, watch: null, sources: 0, confirmed: 0 };
}

// The graph advertises a source only after checking the physical routes. Require a fresh
// advertisement on each visit and a reply from the hub before Start becomes available.
const DLZMOD_TONE_WAVES = ["sine", "pink", "white"];
function DLZMOD_toneVu(data, now = DLZMOD_frameNow()) {
  const pg = typeof app !== "undefined" && app && DLZMOD_page(), p = pg && pg.osc;
  if (!data || !DLZMOD_toneHere(p)) return;
  let mask = 0;
  for (let i = 0; i < DLZMOD_TONE_WAVES.length; i++) {
    const field = data["dlzmod.tone." + DLZMOD_TONE_WAVES[i]];
    if (typeof field === "string" && field) mask |= 1 << i;
  }
  if (!mask) return;   // an unrelated VU group cannot keep the page armed
  const s = p.session;
  const stale = s.seen === null || now < s.seen || now - s.seen >= 2000;
  s.seen = now;
  if (!stale && mask === s.sources) return;
  clearTimeout(s.watch);
  s.watch = setTimeout(() => DLZMOD_toneWatch(p, s), 2000);
  DLZMOD_toneSources(p, mask);
}

function DLZMOD_toneWatch(p, s) {
  if (s !== p.session || s.seen === null) return;
  if (!DLZMOD_toneHere(p)) return DLZMOD_toneLeave(p);
  const age = DLZMOD_frameNow() - s.seen;
  if (age >= 0 && age < 2000) {
    s.watch = setTimeout(() => DLZMOD_toneWatch(p, s), 2000 - age);
    return;
  }
  s.seen = null;
  DLZMOD_toneSources(p, 0);
}

function DLZMOD_toneSources(p, mask) {
  const s = p.session;
  if (s.active) DLZMOD_toneStop(s);
  s.confirmed = 0;
  s.sources = mask;
  s.available = false;
  s.message = mask ? "Checking oscillator..." : "Unavailable: no verified audio route";
  $NET.cmd("DLZMOD_TONE", { op: "status", sources: DLZMOD_TONE_WAVES.filter((name, i) => mask & (1 << i)) });
  p.update();
}

function DLZMOD_toneReady(s) {
  return !!(s.available && (s.confirmed & (1 << s.wave)));
}

// Forty steps per decade, centred on 1 kHz. Pin the ends: 50 and 20 are not powers of ten.
function DLZMOD_toneHz(pitch) {
  if (pitch <= -68) return 20;
  if (pitch >= 52) return 20000;
  return Math.round(1000 * 10 ** (pitch / 40));
}

function DLZMOD_toneLabels(s) {
  const hz = DLZMOD_toneHz(s.pitch);
  return [["Sine", "Pink Noise", "White Noise"][s.wave], s.gain === -80 ? "Silent" : s.gain + " dB",
    s.wave ? "Off" : hz >= 1000 ? hz / 1000 + " kHz" : hz + " Hz"];
}

function DLZMOD_toneControls(p) {
  const s = p.session;
  return DLZMOD_knobs(["Signal", "Gain", "Frequency"].map((name, i) => {
    const color = Color.knobs[i];
    return {
      title: () => "Oscillator", subTitle: () => name, color: () => color, control: { color }, keys: [],
      value: () => [s.wave / 2, (s.gain + 80) / 60, s.wave ? 0 : (s.pitch + 68) / 120][i],
      valueText: () => s.labels[i], stepKey: (steps) => DLZMOD_toneTurn(p, i, steps),
    };
  }));
}

function DLZMOD_toneHere(p) {
  return !!(p && p.session && p.globalVisible() && !DLZMOD_external() && !Data.get("dlzmod.sleep"));
}

function DLZMOD_toneTurn(p, n, steps) {
  if (!DLZMOD_toneHere(p) || !Number.isInteger(steps) || !steps || Math.abs(steps) > 24) return;
  const s = p.session;
  if (!app.panel || app.panel.data !== s.knobs || (n === 2 && s.wave)) return;
  if (n === 0) s.wave = Math.min(2, Math.max(0, s.wave + steps));
  if (n === 1) s.gain = Math.min(-20, Math.max(-80, s.gain + steps));
  if (n === 2) s.pitch = Math.min(52, Math.max(-68, s.pitch + steps));
  s.labels = DLZMOD_toneLabels(s);
  app.panel.update();
  DLZMOD_toneChanged(p);
}

function DLZMOD_toneEnter(p) {
  if (!p || p.session || !p.globalVisible() || DLZMOD_external() || Data.get("dlzmod.sleep")) return;
  const s = p.session = DLZMOD_toneDefaults();
  s.labels = DLZMOD_toneLabels(s);
  s.knobs = DLZMOD_toneControls(p);
  s.steps = DLZMOD_knobState.steps;
  SET_KNOBS(s.knobs);
  DLZMOD_toneSources(p, 0);
}

function DLZMOD_toneLeave(p) {
  const s = p && p.session;
  if (!s) return;
  p.session = null;
  clearTimeout(s.watch);
  if (s.active) DLZMOD_toneStop(s);
  if (DLZMOD_knobState.steps === s.steps) DLZMOD_knobState.steps = [];
  // A page that has already installed its list owns the knobs now.
  if (app.panel && app.panel.data === s.knobs && app.pageSettings && app.pageSettings.setKnobs) {
    app.pageSettings.setKnobs();
  }
}

// Losing the socket or entering sleep cancels this session. A new one always starts at silence.
function DLZMOD_toneReconnect() {
  const pg = DLZMOD_page(), p = pg && pg.osc;
  if (!p) return;
  DLZMOD_toneLeave(p);
  DLZMOD_toneEnter(p);
}

function DLZMOD_toneSend(s, op) {
  $NET.cmd("DLZMOD_TONE", { op, signal: DLZMOD_TONE_WAVES[s.wave], gain: s.gain,
    frequency: DLZMOD_toneHz(s.pitch), outputs: s.outputs });
}

function DLZMOD_toneStop(s) {
  clearInterval(s.timer);
  s.timer = null;
  s.active = false;
  s.running = false;
  s.available = false;
  s.message = "Stopping...";
  $NET.cmd("DLZMOD_TONE", { op: "stop" });
}

function DLZMOD_toneChanged(p) {
  const s = p.session;
  if (s.active) {
    if (s.outputs && DLZMOD_toneReady(s)) DLZMOD_toneSend(s, "change");
    else DLZMOD_toneStop(s);
  }
  p.update();
}

function DLZMOD_toneRoute(p, bit) {
  if (!DLZMOD_toneHere(p)) return;
  p.session.outputs ^= bit;
  DLZMOD_toneChanged(p);
}

function DLZMOD_toneToggle(p) {
  if (!DLZMOD_toneHere(p)) return;
  const s = p.session;
  if (s.active) DLZMOD_toneStop(s);
  else {
    if (!DLZMOD_toneReady(s) || !s.outputs) return;
    if (DLZMOD_frameNow() - s.seen >= 2000) return DLZMOD_toneWatch(p, s);
    s.active = true;
    s.heard = DLZMOD_frameNow();
    s.message = "Starting...";
    s.timer = setInterval(() => DLZMOD_toneLease(p, s), 400);
    DLZMOD_toneSend(s, "start");
  }
  p.update();
}

// The hub's short lease needs a live page. Never renew across a lost connection or a page switch.
function DLZMOD_toneLease(p, s) {
  if (s !== p.session || !s.active) return;
  if (!DLZMOD_toneHere(p)) return DLZMOD_toneLeave(p);
  const now = DLZMOD_frameNow();
  if (now < s.seen || now - s.seen >= 2000) return DLZMOD_toneWatch(p, s);
  const age = now - s.heard;
  if (age < 0 || age >= 1200) {
    DLZMOD_toneStop(s);
    s.message = "No reply from audio engine";
    p.update();
  } else if (s.running) $NET.cmd("DLZMOD_TONE", { op: "ping" });
}

function DLZMOD_toneStatus(reply) {
  const pg = DLZMOD_page(), p = pg && pg.osc;
  if (!DLZMOD_toneHere(p)) return;
  const s = p.session;
  const available = !!reply && reply.available === true && typeof reply.running === "boolean";
  DLZMOD_toneReply(s, reply, available);
  p.update();
}

function DLZMOD_toneReply(s, reply, available) {
  const sources = available && Array.isArray(reply.sources) ? reply.sources : [];
  s.confirmed = DLZMOD_TONE_WAVES.reduce((mask, name, i) => sources.includes(name) ? mask | (1 << i) : mask, 0)
    & s.sources;
  const running = available && reply.running && !reply.error && (s.confirmed & (1 << s.wave)) !== 0;
  if (reply && reply.running && (!s.active || !running)) {
    // Stop may have overtaken the first status. Only a Start tap can arm the generator.
    DLZMOD_toneStop(s);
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
function DLZMOD_tonePanel(parent, y, w) {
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
        onToggleON: () => DLZMOD_toneRoute(this, 1 << i), onToggleOFF: () => DLZMOD_toneRoute(this, 1 << i),
        getVal: () => !!(this.session && (this.session.outputs & (1 << i))),
      }));
      this.play = new E1Button(this, {
        anchors: [w - 234, 294], size: [210, 70], text: "Start", enabled: false, triggerOnUp: true,
        textStyle: { font: Font.font(600, "20pt") }, onPress: () => DLZMOD_toneToggle(this),
        getState: function () {
          const s = this.parent.session;
          this.enabled = !!(s && (s.active || DLZMOD_toneReady(s) && s.outputs));
          this.text = s && s.active ? "Stop" : "Start";
          this.colors = s && s.active ? [Color.deny, Color.red] : [Color.confirm, Color.main];
        },
      });
    },
    paint: function (t) { if (this.session) DLZMOD_tonePaint(this.session, t); },
    onHide: function () { DLZMOD_toneLeave(this); },
  });
}

function DLZMOD_tonePaint(s, t) {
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
  const info = s.available && !DLZMOD_toneReady(s) ? s.labels[0] + " unavailable. Turn knob 1." : s.message;
  t.drawText(info, 24, 312, { ...left, color: DLZMOD_toneReady(s) ? Color.white : DLZMOD_accent(), max: 620 });
  const hint = s.running ? "Leaving this page stops the signal." : "Turn output levels down before starting.";
  t.drawText(hint, 24, 347, small);
}
