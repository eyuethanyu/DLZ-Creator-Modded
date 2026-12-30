// The paired browser can stage profiles. Only the mixer can preview a card file or authorize a save.
var DLZMOD_eqFiles = { input: null, sending: false, popup: null, seq: 0 };

function DLZMOD_eqPick() {
  const s = DLZMOD_eqFiles;
  if (!DLZMOD_external() || s.sending) return;
  if (s.input) s.input.remove();
  const input = (s.input = document.createElement("input"));
  input.hidden = true;
  input.type = "file";
  input.accept = ".txt,.json";
  input.multiple = true;
  input.onchange = () => {
    const files = Array.from(input.files || []);
    input.remove();
    s.input = null;
    if (files.length) DLZMOD_eqUpload(files);
  };
  document.body.appendChild(input);
  input.click();
}

// One bounded request at a time. A rejected file leaves the other files in the selection usable.
async function DLZMOD_eqUpload(files) {
  const s = DLZMOD_eqFiles, title = "Upload EQ Presets";
  if (!DLZMOD_external() || s.sending) return;
  if (files.length > 32) return showMessage("Select up to 32 files at a time.", { title });
  s.sending = true;
  let sent = 0;
  const errors = [];
  try {
    for (const f of files) {
      try {
        if (!f.size || f.size > 65536) throw Error("Choose a nonempty file up to 64 KiB.");
        const r = await fetch("/dlzmod-eq-upload?name=" + encodeURIComponent(f.name), {
          method: "POST", cache: "no-store", body: f, headers: { "Content-Type": "application/octet-stream" },
        });
        if (!r.ok) throw Error(DLZMOD_uploadReply(r, await r.text()));
        sent++;
      } catch (err) {
        errors.push(f.name + ": " + err.message);
      }
    }
    const message = [sent + " of " + files.length + " uploaded to EQ Presets."];
    if (sent) message.push("On the mixer, select Import EQ Presets to review and save.");
    showMessage(message.concat(errors.slice(0, 3), errors.length > 3 ? ["More files failed. Try those separately."] : [])
      .join("\n"), { title, w: 840 });
  } finally {
    s.sending = false;
  }
}

function DLZMOD_eqFilesOpen(files = [], index = 0, dest = 0, slot = 1, name = "") {
  if (DLZMOD_external() || DLZMOD_eqFiles.popup) return;
  const p = new PopupWindow(app, {
    w: 884, h: 492, bgColor: Color.bgPopup, files, index, dest, slot, name,
    initWidgets: function () {
      DLZMOD_eqFileButtons(this);
    },
    onDestroy: function () {
      clearTimeout(this.timer);
      if (DLZMOD_eqFiles.popup === this) DLZMOD_eqFiles.popup = null;
      PopupWindow.prototype.onDestroy.call(this);
      DLZMOD_repaintSoon();
    },
    paint: function (t) {
      PopupWindow.prototype.paint.call(this, t);
      DLZMOD_eqFilePaint(this, t);
    },
  });
  DLZMOD_eqFiles.popup = p;
  DLZMOD_eqFileRequest(p, files.length ? "preview" : "list");
  return p;
}

// Move between files without applying a preset. Reset the name on file changes, preserve the destination.
function DLZMOD_eqNext(p, step) {
  if (p.busy || !p.files.length) return;
  p.index = (p.index + step + p.files.length) % p.files.length;
  p.name = "";
  DLZMOD_eqFileRequest(p, "preview");
}

function DLZMOD_eqFileButtons(p) {
  const add = (x, y, w, text, fn) => new E1Button(p, {
    anchors: [x, y], size: [w, 48], text, textStyle: { font: Font.font(500, "14pt") },
    onPress: () => { if (!p.busy) fn(); },
    getState: function () { this.enabled = !p.busy; },
  });
  add(20, 58, 64, "<", () => DLZMOD_eqNext(p, -1));
  add(662, 58, 64, ">", () => DLZMOD_eqNext(p, 1));
  add(734, 58, 130, "Refresh", () => DLZMOD_eqFileRequest(p, "list"));
  const dests = ["Channel", "Master", "HP 1", "HP 2", "HP 3", "HP 4"].slice(0, LITE_MODE ? 4 : 6);
  p.targets = dests.map((label, n) => add(20 + n * 113, 116, 107, label, () => {
    p.dest = n;
    if (p.files.length) DLZMOD_eqFileRequest(p, "preview");
    else p.update();
  }));
  p.slots = add(702, 116, 162, "", () => {
    if (p.dest < 2) return;
    p.slot = p.slot % 4 + 1;
    if (p.files.length) DLZMOD_eqFileRequest(p, "preview");
  });
  add(20, 424, 124, "Close", () => p.close());
  add(154, 424, 144, "Skip", () => DLZMOD_eqNext(p, 1));
  p.rename = add(310, 424, 162, "Rename...", () => DLZMOD_eqFileRename(p));
  p.save = add(484, 424, 380, "Save Preset", () => DLZMOD_eqFileConfirm(p));
}

function DLZMOD_eqFileArgs(p, op) {
  const a = { op, id: ++DLZMOD_eqFiles.seq };
  if (op === "list") return a;
  a.file = p.files[p.index];
  a.target = ["channel", "master"][p.dest] || "headphones";
  if (p.dest >= 2) Object.assign(a, { jack: p.dest - 2, slot: p.slot });
  if (p.name) a.name = p.name;
  if (op === "save") {
    const v = p.preview;
    Object.assign(a, { name: v.name, token: v.token, replace: !!v.conflict, filtersOnly: !!v.warning });
  }
  return a;
}

// A slow response after closing, navigating or a timeout must not authorize a different selection.
function DLZMOD_eqFileRequest(p, op) {
  if (p.busy || DLZMOD_external()) return;
  const args = DLZMOD_eqFileArgs(p, op);
  p.busy = op;
  p.id = args.id;
  p.preview = null;
  p.info = op === "save" ? "Saving…" : "Reading EQ Presets…";
  DLZMOD_eqFileRefresh(p);
  p.timer = setTimeout(() => DLZMOD_eqFileResult({
    id: args.id, op, ok: false,
    text: op === "save" ? "No answer. Check the preset before retrying." : "No answer. Refresh to retry.",
  }), 12000);
  $NET.cmd("DLZMOD_EQ_IMPORT", args);
}

function DLZMOD_eqFileResult(r) {
  const p = DLZMOD_eqFiles.popup;
  if (!p || !p.busy || !r || r.id !== p.id || p.busy !== r.op) return;
  clearTimeout(p.timer);
  p.busy = "";
  p.info = r.text || "";
  if (r.ok && r.op === "list") {
    p.files = r.files;
    p.index = 0;
    p.name = "";
    if (p.files.length) return DLZMOD_eqFileRequest(p, "preview");
    p.info = "Put .txt or .json files in DLZDATA/EQ Presets, then tap Refresh.";
  }
  if (r.ok && r.op === "preview") p.preview = r;
  if (r.ok && r.op === "save") {
    p.info = "Saved " + r.name + ". Recall it to hear the preset.";
    showToast(p.info);
  }
  DLZMOD_eqFileRefresh(p);
}

function DLZMOD_eqFileRefresh(p) {
  p.targets.forEach((b, n) => DLZMOD_aboutSetText(b, (p.dest === n ? "• " : "") + b.text.replace(/^• /, "")));
  p.slots.setVisible(p.dest >= 2);
  DLZMOD_aboutSetText(p.slots, "Slot " + p.slot + " of 4  >");
  const v = p.preview;
  p.rename.setVisible(!!v);
  p.save.setVisible(!!(v && v.token && !v.nameError));
  DLZMOD_aboutSetText(p.save, v && v.conflict ? "Review Replacement..." : "Save Preset...");
  p.update();
}

function DLZMOD_eqFileRename(p) {
  if (!p.preview) return;
  const reopen = (name) => DLZMOD_eqFilesOpen(p.files, p.index, p.dest, p.slot, name);
  const current = p.preview.name;
  p.close();
  DLZMOD_askPassword("Name the imported EQ preset", (value) => {
    if (typeof value !== "string" || !value.trim()) showToast("Enter a name");
    reopen(typeof value === "string" && value.trim() ? value.trim() : current);
  }, p.dest >= 2 ? 18 : 84, current, () => reopen(current));
}

function DLZMOD_eqFileConfirm(p) {
  const v = p.preview;
  if (!v || !v.token || v.nameError || p.busy) return;
  const lines = [v.conflict ? "Replace " + v.existing + " with " + v.name + "?" : "Save " + v.name + "?"];
  if (v.warning) lines.push("Import filters only, without " + v.preamp + " dB preamp?\nBoosts may clip.");
  lines.push(v.target === "headphones" ? "Recall and Apply enables this profile." : "Channel and Master share one EQ library.");
  lines.push("The live EQ stays as it is.");
  askConfirm(lines.join("\n"), { title: "Import EQ Presets", w: 808 }, () => {
    if (p === DLZMOD_eqFiles.popup && p.preview === v) DLZMOD_eqFileRequest(p, "save");
  });
}

function DLZMOD_eqFilePaint(p, t) {
  const draw = (text, x, y, size = 14, color = Color.white, max = 840) => t.drawText(text, x, y,
    { color, font: Font.font(500, size + "pt"), align: "left", valign: "middle", max });
  draw("Import EQ Presets", 20, 29, 19);
  draw("Preview only  /  Recall a saved preset to change the sound", 313, 29, 13, Color.text, 550);
  const file = p.files[p.index];
  if (file) draw((p.index + 1) + " / " + p.files.length + "    " + file, 98, 82, 15, Color.main, 548);
  const v = p.preview;
  if (!v) return draw(p.info, 24, 262);
  draw("Save as   " + v.name, 24, 194, 16, Color.main, 488);
  draw(v.active + " active   /   Preamp " + (v.preamp === null ? "none" : v.preamp + " dB"), 530, 194, 14);
  v.filters.forEach((band, i) => {
    const x = i < 5 ? 24 : 448;
    const label = (i + 1) + ".    " + band.freq + " Hz      " + band.gain + " dB      Q " + band.q;
    draw(label, x, 231 + (i % 5) * 27, 13, Color.white, 405);
  });
  const duplicate = v.conflict ? "Name in use: " + v.existing + ". Rename or confirm replacement." : "";
  const note = v.nameError || v.warning || duplicate;
  if (v.disabled && v.disabled.length) draw("Off: " + v.disabled.join(", "), 24, 371, 12, Color.text, 298);
  if (v.conflict) draw("In use: " + v.existing, 335, 371, 12, Color.red2, 523);
  if (note) draw(note, 24, 398, 13, Color.red2);
}
