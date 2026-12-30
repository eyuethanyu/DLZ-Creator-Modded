// This part: the keys a snapshot or an older state lacks, filled in as stock's behaviour.
// A snapshot sets only the keys it contains. Missing EQ bands mean flat on each included channel,
// even if the current channel has those bands boosted. Snapshot values are in dB.
// A headphone without Hear Solo (a.N.dlzmodSolo) gets stock solo, on headphone 1 only. For a stereo
// strip's own source (<strip>.dlzmodSrc): without it the strip takes the snapshot's src, as Mackie's
// (-1); the pads their pads only, Keep Pads on (found by s.pan: Mackie's SNAP_SAVE leaves every *.mix
// out of a snapshot), and not muted (stock's hub keeps no mute of the pads from the screen).
function DLZMOD_snapEq(snap) {
  if (DLZMOD_toneHub) DLZMOD_toneHalt(DLZMOD_toneHub);
  delete snap["dlzmod.tone"];
  DLZMOD_hpSnapshot(snap);
  DLZMOD_eqFill(snap);
  for (const k of Object.keys(snap)) {
    if (DLZMOD_eqHeld(k)) delete snap[k];
    const a = /^a\.(\d+)\.send2usb$/.exec(k);
    if (a && !(`a.${a[1]}.dlzmodSolo` in snap)) snap[`a.${a[1]}.dlzmodSolo`] = a[1] === "0" ? 1 : 0;
    const s = /^([pv]\.\d+\.)src$/.exec(k) || /^(s\.)pan$/.exec(k);
    if (s && !(s[1] + "dlzmodSrc" in snap)) snap[s[1] + "dlzmodSrc"] = -1;
    if (k === "s.pan" && !("s.dlzmodPads" in snap)) snap["s.dlzmodPads"] = 1;
    if (k === "s.pan" && !("s.mute" in snap)) snap["s.mute"] = 0;
  }
}

// A validated import owns its explicitly supplied filters through the last gain step.
// Scene reads can finish after the message loop checked their command.
function DLZMOD_eqHeld(key) {
  const recall = DLZMOD_settingsState && DLZMOD_settingsState.eqRecall;
  if (!recall) return false;
  return key === "dlzmod.eqBands" || (DLZMOD_stripEq(key) && Object.hasOwn(recall, key));
}

// DLZ Creator manual p. 43. Use the same physical units on the screen and in the hub.
// An incomplete filter with gain would reuse the preceding mix's frequency or Q.
function DLZMOD_eqValid(values, key) {
  const gain = values[key + "gain"], freq = values[key + "freq"], q = values[key + "q"];
  return Number.isFinite(gain) && Math.abs(gain) <= 15 && Number.isFinite(freq) && freq >= 20 && freq <= 20000
    && Number.isFinite(q) && q >= 0.1 && q <= 15;
}

// A legacy EQ has band 1 but no upper bands. A partial import can also contain just one
// added filter. Check its complete tuple before touching any of the live settings.
function DLZMOD_eqFill(values, base = null) {
  const strips = new Set();
  for (const k of Object.keys(values)) {
    const m = /^((?:[ipv]\.\d+\.|[sm]\.)eq\.)b([1-9]|10)\.(gain|freq|q)$/.exec(k);
    if (m) strips.add(m[1]);
  }
  for (const prefix of strips) {
    for (let n = 4; n <= 10; n++) {
      const key = prefix + "b" + n + ".";
      const gain = key + "gain", freq = key + "freq", q = key + "q";
      if (!(prefix + "b1.gain" in values || gain in values || freq in values || q in values)) continue;
      if (base && !(gain in base)) continue;
      if (DLZMOD_eqValid(values, key) && (!base || [gain, freq, q].every(
        (k) => Object.hasOwn(base, k) && DLZMOD_settingsFits(k, base[k], values[k])))) continue;
      delete values[freq];
      delete values[q];
      values[gain] = 0;
    }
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

