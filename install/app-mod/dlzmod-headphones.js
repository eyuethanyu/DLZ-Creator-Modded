// Corrections belong to the physical listener, so the editor uses the headphone index fixed
// when it opens. A draft (including a recalled slot) never changes a live jack until Apply.
// Global settings like ducking: see the server's DLZMOD_hpKeys, outside mix snapshots.
function DLZMOD_hpKeys() {
  const keys = {};
  for (let i = 0; i < 4; i++) {
    const base = "dlzmod.hp." + i + ".";
    keys[base + "live"] = "";
    keys[base + "fade"] = 0;
    for (let n = 1; n <= 4; n++) keys[base + n] = "";
  }
  return keys;
}

function DLZMOD_hpFlat() {
  const values = [0, 0];
  for (const f of [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]) values.push(f, 0, 1);
  return values;
}

function DLZMOD_hpValid(v) {
  if (!Array.isArray(v) || v.length !== 32 || !v.every(Number.isFinite)) return false;
  if ((v[0] !== 1 && v[0] !== 0) || v[1] < -30 || v[1] > 0) return false;
  for (let k = 2; k < 32; k += 3) {
    if (v[k] < 20 || v[k] > 20000 || Math.abs(v[k + 1]) > 6 || v[k + 2] < 0.1 || v[k + 2] > 15) return false;
  }
  return true;
}

// Both the screen and the DSP revert the whole curve to flat bypass on a corrupt live key.
// A bad saved slot stays empty, so it cannot replace a good live profile.
function DLZMOD_hpRead(jack, slot = "live") {
  const raw = Data.get("dlzmod.hp." + jack + "." + slot);
  const fallback = slot === "live" ? DLZMOD_hpFlat() : null;
  if (!raw || typeof raw !== "string" || raw.length > 1024) return fallback;
  try {
    const v = JSON.parse(raw);
    if (slot === "live") return DLZMOD_hpValid(v) ? v : fallback;
    if (Array.isArray(v) && typeof v[0] === "string" && v[0].trim() && v[0].length <= 18 &&
        !Array.from(v[0]).some((c) => c.charCodeAt(0) < 32) && DLZMOD_hpValid(v[1])) return v;
  } catch (e) {
    console.error("dlzmod: invalid headphone profile for jack", jack + 1);
  }
  return fallback;
}

// Only the graph that matched every jack advertises this VU group. A missing group or
// a stale connection must not leave a usable-looking Apply button for a skipped chain.
var DLZMOD_hpSeen;
function DLZMOD_hpVu(t, now = Date.now()) {
  if (t && typeof t["dlzmod.hp"] === "string" && t["dlzmod.hp"]) DLZMOD_hpSeen = now;
}

function DLZMOD_hpReady(now = Date.now()) {
  if (Number.isFinite(DLZMOD_hpSeen) && now >= DLZMOD_hpSeen && now - DLZMOD_hpSeen < 3000) return true;
  showToast("Headphone EQ unavailable. Check the audio graph and connection.");
  return false;
}

// Split the Hear Solo row between its switch and this entry. The page sets its prefix
// on selection, including when a browser changes headphone without closing PageAux.
function DLZMOD_hpButton(page, x) {
  return new E1Button(page, {
    anchors: [x, DLZMOD_hpSoloY()], size: [44, 40], text: "EQ", jack: 0,
    textStyle: { font: Font.font(500, "13pt") },
    onPress: () => DLZMOD_hpReady() && DLZMOD_hpOpen(page.dlzmodEq.jack),
  });
}

var DLZMOD_hpEditor;

function DLZMOD_hpOpen(jack, draft = DLZMOD_hpRead(jack), slot = 1, band = 0) {
  return new PopupWindow(app, {
    w: 744, h: 438, bgColor: Color.bgPopup, jack, draft, slot, band,
    initWidgets: function () {
      const button = (x, y, width, text, action) => new E1Button(this, {
        anchors: [x, y], size: [width, 48], text, textStyle: { font: Font.font(500, "13pt") },
        onPress: () => { action(); this.refresh(); },
      });
      this.enabledButton = button(20, 52, 132, "", () => { draft[0] = 1 - draft[0]; });
      button(162, 52, 110, "Flat", () => {
        const end = 2 + DLZMOD_eqCount() * 3;
        draft.splice(0, end, ...DLZMOD_hpFlat().slice(0, end));
      });
      button(286, 52, 52, "−", () => { draft[1] = Math.max(-30, draft[1] - 1); });
      this.trim = button(346, 52, 178, "", () => this.edit(1, -30, 0));
      button(532, 52, 52, "+", () => { draft[1] = Math.min(0, draft[1] + 1); });
      button(596, 52, 128, "Apply", () => this.applyCurve());
      DLZMOD_hpEditor = this;
      this.tabs = Array.from({ length: 10 }, (_, i) => button(20 + 71 * i, 112, 65, "", () => { this.band = i; }));
      this.controls = DLZMOD_hpRows(this, button);
      button(20, 330, 54, "<", () => { this.slot = this.slot === 1 ? 4 : this.slot - 1; });
      this.nameField = button(81, 330, 272, "", () => this.recall());
      button(360, 330, 54, ">", () => { this.slot = this.slot % 4 + 1; });
      button(424, 330, 145, "Save as…", () => this.saveProfile());
      button(579, 330, 145, "Recall", () => this.recall());
      button(574, 386, 150, "Close", () => this.close());
      this.refresh();
    },
    refresh: function () { if (!this.leaving) DLZMOD_hpRefresh(this); },
    edit: function (index, min, max) { DLZMOD_hpEdit(this, index, min, max); },
    applyCurve: function () {
      if (!DLZMOD_hpReady()) return;
      $NET.cmd("DLZMOD_HP_EQ", { jack, values: draft.slice() });
      this.close();
    },
    saveProfile: function () { DLZMOD_hpSave(this); },
    recall: function () {
      const saved = DLZMOD_hpRead(jack, this.slot);
      if (saved) draft.splice(0, 32, ...saved[1]);
      else showToast("Choose a saved profile");
    },
    paint: function (t) {
      PopupWindow.prototype.paint.call(this, t);
      const label = { font: Font.font(600, "16pt"), color: Color.white, align: "center", valign: "middle" };
      t.drawText("Headphone " + (jack + 1) + "   /   Stereo EQ", 372, 26, label);
      t.drawText(this.warning, 20, 410, { font: Font.font(500, "12pt"), color: Color.white, align: "left", valign: "middle" });
    },
    onDestroy: function () {
      this.leaving = true;
      if (DLZMOD_hpEditor === this) DLZMOD_hpEditor = null;
      PopupWindow.prototype.onDestroy.call(this);
      DLZMOD_repaintSoon();
    },
  });
}

// Tapping a value opens the keyboard for exact entries. Group the small and large steps
// separately so every band can be set on either model without borrowing channel controls.
function DLZMOD_hpRows(p, button) {
  const rows = [[20, 20000, 1, 100], [-6, 6, 0.5, 2], [0.1, 15, 0.1, 1]];
  return rows.map(([min, max, small, large], n) => {
    const y = 168 + n * 53, index = () => 2 + 3 * p.band + n;
    [-large, -small, small, large].forEach((step, i) => {
      button([20, 123, 526, 629][i], y, 95, (step > 0 ? "+" : "") + step, () => {
        const value = Math.round((p.draft[index()] + step) * 100) / 100;
        p.draft[index()] = Math.max(min, Math.min(max, value));
      });
    });
    return button(226, y, 292, "", () => p.edit(index(), min, max));
  });
}

function DLZMOD_hpRefresh(p) {
  const count = DLZMOD_eqCount();
  p.band = Math.min(p.band, count - 1);
  const values = p.draft, k = 2 + 3 * p.band;
  p.enabledButton.text = values[0] ? "EQ on" : "Bypassed";
  p.trim.text = "Preamp " + values[1] + " dB";
  p.tabs.forEach((b, i) => {
    b.setVisible(i < count);
    b.text = (i === p.band ? "• " : "") + (i + 1);
  });
  p.controls[0].text = "Frequency  " + values[k] + " Hz";
  p.controls[1].text = "Gain  " + values[k + 1] + " dB";
  p.controls[2].text = "Q  " + values[k + 2];
  const saved = DLZMOD_hpRead(p.jack, p.slot);
  p.nameField.text = p.slot + "   " + (saved ? saved[0] : "Empty");
  let boost = values[1];
  for (let i = 3; i <= 3 * count; i += 3) boost += Math.max(0, values[i]);
  p.warning = boost > 0 ? "Boosts can add up and clip. Lower the preamp before Apply."
    : "Apply to hear changes. Start with the headphone level down.";
  p.update();
}

function DLZMOD_hpEdit(p, i, min, max) {
  const reopen = () => DLZMOD_hpOpen(p.jack, p.draft, p.slot, p.band);
  p.close();
  DLZMOD_askPassword("Enter a number from " + min + " to " + max, (raw) => {
    const v = typeof raw === "string" ? Number(raw) : NaN;
    if (i >= 2 + DLZMOD_eqCount() * 3) showToast("Band is hidden");
    else if (typeof raw === "string" && raw.trim() && Number.isFinite(v) && v >= min && v <= max) {
      p.draft[i] = Math.round(v * 100) / 100;
    } else showToast("Value out of range");
    reopen();
  }, 8, String(p.draft[i]), reopen);
}

function DLZMOD_hpSave(p) {
  const saved = DLZMOD_hpRead(p.jack, p.slot);
  const reopen = () => DLZMOD_hpOpen(p.jack, p.draft, p.slot, p.band);
  p.close();
  DLZMOD_askPassword("Headphone " + (p.jack + 1) + " • Name for slot " + p.slot, (name) => {
    if (typeof name === "string" && name.trim() && name.length <= 18 &&
        !Array.from(name).some((c) => c.charCodeAt(0) < 32)) {
      $NET.cmd("DLZMOD_HP_EQ", { jack: p.jack, values: p.draft.slice(), slot: p.slot, name: name.trim() });
    } else showToast("Use 1 to 18 characters");
    reopen();
  }, 18, saved ? saved[0] : "", reopen);
}
