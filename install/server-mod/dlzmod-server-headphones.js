// The profile lives in a single hub key so a restart never combines half of two curves.
// Like the ducking settings, these go into the two global defaults tables, outside mix snapshots.
// Per jack: live is [enabled, trim dB, ...ten (Hz, dB, Q) triples] as JSON, "" means bypass.
// Slots 1..4 hold [name, values] each. The server owns the transition even when a browser leaves.
var DLZMOD_hpJobs;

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

// A mix recall must never switch a listener's correction or overwrite named profiles.
function DLZMOD_hpSnapshot(snap) {
  for (const key of Object.keys(snap)) if (key.startsWith("dlzmod.hp.")) delete snap[key];
}

function DLZMOD_hpDefaults(data) {
  Object.assign(data, DLZMOD_hpKeys());
}

// A power cut during a transition may have saved an intermediate attenuation.
function DLZMOD_hpStart(get = globalThis.getDataKey, set = globalThis.setDataKey) {
  for (let i = 0; i < 4; i++) {
    const key = "dlzmod.hp." + i + ".fade";
    if (typeof get === "function" && typeof set === "function" && get(key)) set(key, 0);
  }
}

function DLZMOD_hpValid(v) {
  if (!Array.isArray(v) || v.length !== 32 || !v.every(Number.isFinite)) return false;
  if ((v[0] !== 1 && v[0] !== 0) || v[1] < -30 || v[1] > 0) return false;
  for (let k = 2; k < 32; k += 3) {
    if (v[k] < 20 || v[k] > 20000 || Math.abs(v[k + 1]) > 6 || v[k + 2] < 0.1 || v[k + 2] > 15) return false;
  }
  return true;
}

function DLZMOD_hpSlot(args, base, set) {
  if (!Number.isInteger(args.slot) || args.slot < 1 || args.slot > 4) return;
  if (typeof args.name !== "string" || !args.name.trim() || args.name.length > 18) return;
  if (Array.from(args.name).some((c) => c.charCodeAt(0) < 32)) return;
  set(base + args.slot, JSON.stringify([args.name.trim(), args.values]));
}

// Slot names stay on the mixer. Only the validated, bounded numbers enter the DSP profile.
function DLZMOD_hpChange(args, get = globalThis.getDataKey, set = globalThis.setDataKey,
  lite = globalThis.isDLZLite, later = setTimeout) {
  if (!args || !Number.isInteger(args.jack) || args.jack < 0 || args.jack >= (lite ? 2 : 4)) return;
  if (!DLZMOD_hpValid(args.values)) return;
  const base = "dlzmod.hp." + args.jack + ".";
  if (args.slot !== undefined) return DLZMOD_hpSlot(args, base, set);
  DLZMOD_hpQueue(base, args.values, get, set, later);
}

function DLZMOD_hpQueue(base, values, get, set, later) {
  const target = JSON.stringify(values);
  const jobs = DLZMOD_hpJobs || (DLZMOD_hpJobs = {});
  if (jobs[base]) {
    jobs[base].next = target;
    return;
  }
  if (get(base + "live") === target) return;
  if (!values[0] && !DLZMOD_hpOn(get(base + "live"))) return set(base + "live", target);
  jobs[base] = {};
  DLZMOD_hpRamp(base, target, set, later);
}

function DLZMOD_hpOn(raw) {
  try {
    const v = JSON.parse(raw || "[]");
    return DLZMOD_hpValid(v) && v[0];
  } catch (e) {
    return false;   // a corrupt curve is already bypassed in the graph
  }
}

// Gain steps at the end of this jack only. Let the filters settle before raising the output.
// Every step runs on the hub timer, outside the audio callback.
function DLZMOD_hpRamp(base, target, set, later) {
  const steps = [-2, -5, -10, -18, -32, -60, -90, target, -60, -32, -18, -10, -5, -2, 0];
  function advance() {
    const value = steps.shift();
    try {
      set(base + (typeof value === "string" ? "live" : "fade"), value);
      if (steps.length) later(advance, typeof value === "string" ? 45 : 8);
      else {
        const next = DLZMOD_hpJobs[base].next;
        if (next && next !== target) {
          DLZMOD_hpJobs[base] = {};
          DLZMOD_hpRamp(base, next, set, later);
        } else delete DLZMOD_hpJobs[base];
      }
    } catch (e) {
      delete DLZMOD_hpJobs[base];
      console.error("dlzmod: headphone change:", e.message);
      try {
        set(base + "fade", 0);
      } catch (err) {
        console.error("dlzmod: headphone level:", err.message);
      }
    }
  }
  advance();
}
