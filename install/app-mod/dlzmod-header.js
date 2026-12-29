// Knobs on the mod's own pages, the mod's keys at the start, Hide header and its message bar.

// A knob panel for a page with the mod's own settings: an entry with stepKey (that setting) has its
// knob on the stand-in key of its place in the list (the server's DLZMOD_KNOB_KEYS), and
// DLZMOD_knobStep moves the setting as faderlink moves a listed key: 1/80 of its range per step.
// Goes through SET_KNOBS as any panel; entries without stepKey stay as they are.
const DLZMOD_KNOB_KEYS = ["a.0.pan", "a.1.pan", "f.0.pan", "f.1.pan"];
// steps: the setting each knob of the panel on screen moves, by its place (null: none yet)
var DLZMOD_knobState = { steps: null };
function DLZMOD_knobs(list) {
  DLZMOD_knobState.steps = [];
  return list.map((e, n) => {
    if (!e || !e.stepKey || !DLZMOD_KNOB_KEYS[n]) return e;
    DLZMOD_knobState.steps[n] = e.stepKey;
    return Object.assign({}, e, { control: Object.assign({}, e.control, { key: DLZMOD_KNOB_KEYS[n] }) });
  });
}

// PageEQ's knobs (patch.py; knob 1 the HP filter, 2-4 frequency, gain and Q of the selected
// band): faderlink's table stops at b3. Other bands need three stand-ins.
function DLZMOD_eqKnobs(list, prefix, band) {
  if (!/^b(?:[4-9]|10)$/.test(band)) return DLZMOD_knobs(list);
  if (Number(band.slice(1)) > DLZMOD_eqCount()) return DLZMOD_knobs([list[0], null, null, null, list[4]]);
  const on = { 1: "freq", 2: "gain", 3: "q" };
  const key = prefix + "eq." + band + ".";
  return DLZMOD_knobs(list.map((e, n) => (e && on[n] ? Object.assign({}, e, { stepKey: key + on[n] }) : e)));
}

function DLZMOD_knobStep(t) {
  const key = t && (DLZMOD_knobState.steps || [])[t.knob];
  if (!key || DLZMOD_external()) return;
  const band = /\.eq\.b(\d+)\./.exec(key);
  if (band && Number(band[1]) > DLZMOD_eqCount()) return;
  const v = Number(Data.get(key));
  if (!Number.isFinite(v)) return;
  Data.set(key, Math.min(1, Math.max(0, v + t.steps * 0.0125)));
}

// Use the same palette for the curve, touch targets and the panel that follows the selected band.
function DLZMOD_eqColor(colors, n) {
  if (n >= 5) colors[n] = ["#66d9ef", "#ef83d1", "#e5bd57", "#98da88", "#c5a9ff", "#fa9871"][n - 5];
  return colors[n];
}

// Keep every selection strictly inside faderlink's 0.1333..0.8667 stops so a click in either
// direction is observable even on the outer bands. DLZMOD_eqTurn uses the same centres in the hub.
function DLZMOD_eqPosition(n) {
  return 0.1625 + (Math.max(1, Math.min(DLZMOD_eqCount(), n)) - 1) * 0.075;
}

function DLZMOD_eqSelected(value) {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(DLZMOD_eqCount(), 1 + Math.round((value - 0.1625) / 0.075)));
}

// Page Reset passes relative keys through the same path as presets. A symbol travels through
// the spread but cannot come from a preset, so omission means "keep" here and "flat" on recall.
function DLZMOD_eqReset(filters) {
  const count = DLZMOD_eqCount();
  for (const key of Object.keys(filters)) {
    const m = /^b(\d+)\./.exec(key);
    if (m && Number(m[1]) > count) delete filters[key];
  }
  filters[Symbol.for("dlzmod.eqReset")] = true;
  return filters;
}

function DLZMOD_eqCount() {
  const n = Data.has("dlzmod.eqBands") ? Data.get("dlzmod.eqBands") : 10;
  return Number.isInteger(n) && n >= 3 && n <= 10 ? n : 10;
}

// PageEQ uses one array for touch and the combined curve. Keep the original objects, including
// index zero (the high-pass), so restoring a band uses its current strip and recalled values.
function DLZMOD_eqView(page, count) {
  const eq = page.eq;
  if (!eq || !Array.isArray(eq.bands)) return;
  if (eq.bands.length === 11) eq.dlzmodBands = eq.bands;
  if (!eq.dlzmodBands || eq.bands.length === count + 1) return;
  eq.bands = count === 10 ? eq.dlzmodBands : eq.dlzmodBands.slice(0, count + 1);
}

// Rebind hidden bands too. A channel switch can happen without leaving the page.
function DLZMOD_eqPrefix(page, prefix) {
  DLZMOD_eqView(page, 10);
  try {
    return page.eq.setPrefix(prefix);
  } finally {
    if (DLZMOD_rtaState.page === page) DLZMOD_eqView(page, DLZMOD_eqCount());
  }
}

// Faderlink's next click is relative to its last received position. Clamp the hub as well
// as the displayed index so the first click back moves a band even after a change by browser.
function DLZMOD_eqClamp() {
  const count = DLZMOD_eqCount();
  if (count === 10 || DLZMOD_external()) return;
  const at = Data.get("eqBand");
  const stop = DLZMOD_eqPosition(count);
  if (Number.isFinite(at) && at > stop + 0.0001) Data.set("eqBand", stop);
}

function DLZMOD_eqChanged(page) {
  const count = DLZMOD_eqCount();
  if (page.dlzmodEqPick) page.dlzmodEqPick.text = "EQ  1-" + count;
  if (page.dlzmodChoices) page.dlzmodChoices.close();
  if (DLZMOD_rtaState.page === page) {
    DLZMOD_eqView(page, count);
    DLZMOD_eqClamp();
    if (typeof page.syncBandSelection === "function") page.syncBandSelection(true);
    page.sync(true);
    page.update();
  }
}

// A picker in the EQ switch's label space keeps coincident nodes reachable on the XS and full-size.
function DLZMOD_eqPicker(page) {
  Data.regWidget("dlzmod.eqBands", () => {
    try {
      DLZMOD_eqChanged(page);
    } catch (e) {
      DLZMOD_eqView(page, 10);
      console.error("dlzmod: EQ view:", e.message);
    }
  });
  return new Button(page, {
    anchors: [18, 22], size: [90, 48], round: 6, text: "EQ  1-" + DLZMOD_eqCount(), triggerOnUp: true,
    colors: [Color.buttonBg, Color.main50], textColor: Color.white, textStyle: { font: Font.font(500, "13pt") },
    onPress: () => DLZMOD_eqChoices(page),
  });
}

function DLZMOD_eqChoices(page) {
  const selected = DLZMOD_eqSelected(Data.get("eqBand"));
  return new PopupWindow(app, {
    w: 432, h: 220, bgColor: Color.bgPopup,
    initWidgets: function () {
      page.dlzmodChoices = this;
      for (let n = 1; n <= DLZMOD_eqCount(); n++) {
        new Button(this, {
          anchors: [16 + (n - 1) % 5 * 80, 66 + (n > 5 ? 72 : 0)], size: [74, 64], round: 6,
          text: "B" + n, colors: [n === selected ? Color.main : Color.buttonBgPopup, Color.main50],
          textColor: Color.white, textStyle: { font: Font.font(500, "15pt") }, triggerOnUp: true,
          onPress: () => {
            this.close();
            Data.set("eqBand", DLZMOD_eqPosition(n));
          },
        });
      }
      new Button(this, {
        anchors: [null, 8, 8], size: [48, 48], text: $FA.times, triggerOnUp: true,
        colors: [Color.bgPopup, Color.buttonBg],
        textColor: Color.white, textStyle: { font: Font.fa("26px") }, onPress: () => this.close(),
      });
    },
    onDestroy: function () {
      if (page.dlzmodChoices === this) page.dlzmodChoices = null;
      PopupWindow.prototype.onDestroy.call(this);
      DLZMOD_repaintSoon();
    },
    paint: function (t) {
      PopupWindow.prototype.paint.call(this, t);
      t.drawText("EQ", 216, 32,
        { color: Color.main, font: Font.font(600, "17pt"), align: "center", valign: "middle" });
    },
  });
}

// DLZ Creator manual p. 43. Use the same physical units on the screen and in the hub.
// An incomplete filter with gain would reuse the preceding mix's frequency or Q.
function DLZMOD_eqValid(values, key) {
  const gain = values[key + "gain"], freq = values[key + "freq"], q = values[key + "q"];
  return Number.isFinite(gain) && Math.abs(gain) <= 15 && Number.isFinite(freq) && freq >= 20 && freq <= 20000
    && Number.isFinite(q) && q >= 0.1 && q <= 15;
}

// Presets come through Data.apply in dB. Omitted gains must not carry over from the last EQ.
// Cover both a dedicated EQ preset (b1.gain) and a channel preset (eq.b1.gain).
function DLZMOD_eqOld(v) {
  if (!v || typeof v !== "object") return v;
  const reset = Symbol.for("dlzmod.eqReset");
  if (v[reset]) {
    delete v[reset];
    return v;
  }
  const first = Object.keys(v).find((k) => /^(eq\.)?b([1-9]|10)\.(gain|freq|q)$/.test(k));
  if (!first) return v;
  const p = first.startsWith("eq.") ? "eq." : "";
  const out = { ...v };
  delete out["dlzmod.eqBands"];
  delete out["eqBand"];
  for (let n = 4; n <= 10; n++) {
    const key = p + "b" + n + ".";
    if (DLZMOD_eqValid(out, key)) continue;
    delete out[key + "freq"];
    delete out[key + "q"];
    out[key + "gain"] = 0;
  }
  return out;
}

// wrapped once, at load: every preset passes Data.apply
{
  const apply = Data.apply;
  if (typeof apply === "function") Data.apply = function (t, e, i = [], s = 1) {
    return apply.call(this, t, s ? DLZMOD_eqOld(e) : e, i, s);
  };
}

// DLZMOD_keys stays plain JSON: install/apply-mod.sh reads it as such into srv_data.json. The
// ducking keys come from the server's own defaults (patch.py) and are added here for the app
function DLZMOD_initKeys() {
  DLZMOD_limConv();
  const defaults = Object.assign({}, DLZMOD_keys(), DLZMOD_duckKeys(), DLZMOD_hpKeys(), { "dlzmod.eqBands": 10 });
  Object.entries(defaults).forEach(([k, v]) => {
    if (Data.has(k)) return;
    const conv = Data.convIn && Data.convIn[k];   // the hub's unit -> the screen's 0..1
    Data.data[k] = conv ? conv(v) : v;
  });
}

function DLZMOD_headerHidden() {
  return !!Data.get("dlzmod.hideHeader");
}

// messagesHooked: TopBar.showMessage wrapped (DLZMOD_hookMessages); bar: the message bar on screen
// (DLZMOD_messageBar), or null
var DLZMOD_headerState = { messagesHooked: false, bar: null };

// Header (TopBar: status icons, pad indicators, messages). app.setPage shows it on every page switch
// (patched to ask DLZMOD_headerHidden); this applies a change right away. Full-screen pages
// (assistant, keyboard, language, ...) hide the nav bar as well: leave those alone.
function DLZMOD_applyHeader() {
  if (typeof app === "undefined" || !app.topBar || !app.navBar.visible) return;
  if (DLZMOD_headerState.bar) DLZMOD_headerState.bar.destroy();   // its place moves with the header
  app.topBar.setVisible(!DLZMOD_headerHidden());
  app.updateGeometry();
  app.update();
}

// With the header hidden, Mackie's messages still show (showToast: "Saved: ...", "Loaded: ...",
// "Renamed", ..., each right after something the owner did). The header keeps them as in stock
// (shown again within their time: there); while it is hidden, DLZMOD_messageBar shows them as well.
function DLZMOD_hookMessages() {
  if (DLZMOD_headerState.messagesHooked) return;
  DLZMOD_headerState.messagesHooked = true;
  const show = TopBar.prototype.showMessage;
  TopBar.prototype.showMessage = function (text, color = Color.main, time = 3e3) {
    show.call(this, text, color, time);
    if (DLZMOD_headerHidden() && !this.visible && app.navBar.visible) DLZMOD_messageBar(text, color, time);
  };
}

// A bar in the header's look over the tab bar, up to the gear, for the message's time; a new message
// takes its place. It draws on the foreground layer like popups, so nothing moves, but is no modal
// widget: app.setPage, Escape and a tap beside one close those (a snapshot load shows "Loaded: ..." and
// switches page at once). A tap on it reaches the tab below; on a full-screen page it draws nothing. On
// the device a closed overlay stays drawn until what is below draws again, and closing one clears the
// whole foreground layer (DLZMOD_repaintSoon): so the tab bar draws again, and so does an open popup.
function DLZMOD_messageBar(text, color, time) {
  if (DLZMOD_headerState.bar) DLZMOD_headerState.bar.destroy();
  const nav = app.navBar, top = app.topBar;
  const bar = DLZMOD_headerState.bar = new Widget(app, {
    anchors: [nav.globalX(), nav.globalY()],
    size: [nav.w, top.h],
    ignoreEvents: true,
    paint: function (t) {
      if (!nav.visible) return;
      t.fillStyle = top.bgColor;
      t.fillRect(0, 0, this.w, this.h);
      t.fRect(Color.menuSeparator, 0, this.h - 1, this.w, 1);
      t.drawText(text, this.w / 2 | 0, 16, { color: color, font: Font.font(600, "13pt"), align: "center", valign: "middle" });
    },
    onDestroy: function () {
      if (DLZMOD_headerState.bar === this) DLZMOD_headerState.bar = null;
      setTimeout(() => {
        nav.update();
        if (app.mWidgets.length) app.drawAllFg();
      }, 0);
    },
  });
  bar.setOverlay(true, true);   // the foreground layer without joining the modal widgets
  bar.update();
  setTimeout(() => DLZMOD_headerState.bar === bar && bar.destroy(), time);
}

