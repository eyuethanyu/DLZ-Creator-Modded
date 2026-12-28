// This part: the keys a snapshot or an older state lacks, filled in as stock's behaviour.
// A snapshot sets only the keys it contains. Missing EQ bands mean flat on each included channel,
// even if the current channel has those bands boosted. Snapshot values are in dB.
// A headphone without Hear Solo (a.N.dlzmodSolo) gets stock solo, on headphone 1 only. For a stereo
// strip's own source (<strip>.dlzmodSrc): without it the strip takes the snapshot's src, as Mackie's
// (-1); the pads their pads only, Keep Pads on (found by s.pan: Mackie's SNAP_SAVE leaves every *.mix
// out of a snapshot), and not muted (stock's hub keeps no mute of the pads from the screen).
function DLZMOD_snapEq(snap) {
  for (const k of Object.keys(snap)) {
    const m = /^((?:[ipv]\.\d+\.|[sm]\.)eq\.)b1\.gain$/.exec(k);
    if (m) DLZMOD_eqFill(snap, m[1]);
    const a = /^a\.(\d+)\.send2usb$/.exec(k);
    if (a && !(`a.${a[1]}.dlzmodSolo` in snap)) snap[`a.${a[1]}.dlzmodSolo`] = a[1] === "0" ? 1 : 0;
    const s = /^([pv]\.\d+\.)src$/.exec(k) || /^(s\.)pan$/.exec(k);
    if (s && !(s[1] + "dlzmodSrc" in snap)) snap[s[1] + "dlzmodSrc"] = -1;
    if (k === "s.pan" && !("s.dlzmodPads" in snap)) snap["s.dlzmodPads"] = 1;
    if (k === "s.pan" && !("s.mute" in snap)) snap["s.mute"] = 0;
  }
}

// Only touch a strip whose first gain is present. Missing controls are left at the existing safe
// setting. Drop corrupt values before the hub tries to convert them, and keep the filter flat.
function DLZMOD_eqFill(values, prefix) {
  for (let n = 4; n <= 10; n++) {
    const key = prefix + "b" + n + ".";
    for (const part of ["freq", "q"]) {
      const v = values[key + part];
      if (v !== undefined && !(Number.isFinite(v) && v > 0)) {
        delete values[key + part];
        values[key + "gain"] = 0;
      }
    }
    if (!Number.isFinite(values[key + "gain"])) values[key + "gain"] = 0;
  }
}

// Ducking's settings (the pad editor's Ducking page; graph-mod/dlzmod-graph.js reads them),
// global like settings.rec.autoDucking: put into Mackie's defaults next to that key (patch.py), so
// they are in the state from the start (a graph binding with a key not set would never apply, and
// the strips would never duck), out of snapshots, and set back by a factory reset. Stock's values:
// mic 1 the trigger at -25 dB (threshold 0.5), every strip ducked by -15 dB (depth 0.6) at stock's
// speed (1). Both models' strips: the keys of a strip a model has not are never read.
// app-mod/dlzmod.js has the same list (DLZMOD_duckKeys; test-dlzmod.js checks they match)
function DLZMOD_duckKeys() {
  const k = { "dlzmod.duck.depth": 0.6, "dlzmod.duck.threshold": 0.5, "dlzmod.duck.speed": 1 };
  for (let i = 0; i < 4; i++) k[`dlzmod.duck.src.${i}`] = i === 0 ? 1 : 0;
  for (const s of ["i.0", "i.1", "i.2", "i.3", "p.0", "p.1", "p.2", "v.0", "v.1", "s"]) k[`dlzmod.duck.on.${s}`] = 1;
  return k;
}

function DLZMOD_duckDefaults(data) {
  Object.assign(data, DLZMOD_duckKeys());
}

