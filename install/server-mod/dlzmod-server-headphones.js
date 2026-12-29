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
  delete snap["dlzmod.eqBands"];
  for (const key of Object.keys(snap)) if (key.startsWith("dlzmod.hp.")) delete snap[key];
}

function DLZMOD_hpDefaults(data) {
  Object.assign(data, DLZMOD_hpKeys(), { "dlzmod.eqBands": 10 });
}

// Normalize the shared EQ count before the graph needs its first binding. A power cut during
// a headphone transition may also have saved an intermediate attenuation.
function DLZMOD_hpStart(get = globalThis.getDataKey, set = globalThis.setDataKey) {
  if (typeof get !== "function" || typeof set !== "function") return;
  const count = get("dlzmod.eqBands");
  if (DLZMOD_eqCount(count) !== count) set("dlzmod.eqBands", 10);
  for (let i = 0; i < 4; i++) {
    const key = "dlzmod.hp." + i + ".fade";
    if (get(key)) set(key, 0);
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

function DLZMOD_hpName(name) {
  return typeof name === "string" && name.trim() && name.length <= 18 &&
    !Array.from(name).some((c) => c.charCodeAt(0) < 32);
}

// Settings imports reach the state without a screen command. Reject bad curves in full,
// including a damaged profile under a valid name. Empty keys explicitly clear a slot.
function DLZMOD_hpSetting(key, raw) {
  const m = /^dlzmod\.hp\.[0-3]\.(live|[1-4])$/.exec(key);
  if (!m || typeof raw !== "string" || raw.length > 1024) return false;
  if (!raw) return true;
  try {
    const v = JSON.parse(raw);
    if (m[1] === "live") return DLZMOD_hpValid(v);
    return Array.isArray(v) && v.length === 2 && DLZMOD_hpName(v[0]) && DLZMOD_hpValid(v[1]);
  } catch (e) {
    return false;   // keep the listener's current settings
  }
}

function DLZMOD_hpSlot(args, base, set) {
  if (!Number.isInteger(args.slot) || args.slot < 1 || args.slot > 4) return;
  if (!DLZMOD_hpName(args.name)) return;
  set(base + args.slot, JSON.stringify([args.name.trim(), args.values]));
}

// Slot names stay on the mixer. Only the validated, bounded numbers enter the DSP profile.
function DLZMOD_hpChange(args, get = globalThis.getDataKey, set = globalThis.setDataKey,
  lite = globalThis.isDLZLite, later = setTimeout) {
  if (!args || !Number.isInteger(args.jack) || args.jack < 0 || args.jack >= (lite ? 2 : 4)) return;
  if (DLZMOD_settingsState && DLZMOD_settingsState.setting) return;
  if (!DLZMOD_hpValid(args.values)) return;
  const base = "dlzmod.hp." + args.jack + ".";
  if (args.slot !== undefined) return DLZMOD_hpSlot(args, base, set);
  DLZMOD_hpQueue(base, JSON.stringify(args.values), get, set, later);
}

function DLZMOD_hpBusy() {
  return !!DLZMOD_hpJobs && Object.keys(DLZMOD_hpJobs).length > 0;
}

// A settings load holds off new edits. For each jack an older ramp must also finish before
// reporting success. Even an explicit return to the current curve supersedes a pending Apply.
async function DLZMOD_hpRestore(live, state, set, later = setTimeout) {
  const wait = new Set(Object.values(DLZMOD_hpJobs || {}).map((job) => job.done));
  const get = (key) => live.state()[key];
  for (const [k, value] of Object.entries(state)) {
    if (!k.startsWith("dlzmod.hp.") || !DLZMOD_hpSetting(k, value)) continue;
    if (k.endsWith(".live")) {
      const done = DLZMOD_hpQueue(k.slice(0, -4), value, get, set, later);
      if (done) wait.add(done);
    } else if (value !== get(k)) set(k, value);
  }
  const ok = await Promise.all(wait);
  if (ok.includes(false)) throw new Error("headphone EQ change failed");
}

function DLZMOD_hpQueue(base, target, get, set, later) {
  const jobs = DLZMOD_hpJobs || (DLZMOD_hpJobs = {});
  if (jobs[base]) {
    jobs[base].next = target;
    return jobs[base].done;
  }
  if (get(base + "live") === target) return;
  if (!DLZMOD_hpOn(target) && !DLZMOD_hpOn(get(base + "live"))) {
    set(base + "live", target);
    return;
  }
  const job = jobs[base] = {};
  job.done = new Promise((resolve) => { job.finish = resolve; });
  DLZMOD_hpRamp(base, target, set, later);
  return job.done;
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
  const job = DLZMOD_hpJobs[base];
  function advance() {
    const value = steps.shift();
    try {
      set(base + (typeof value === "string" ? "live" : "fade"), value);
      if (steps.length) later(advance, typeof value === "string" ? 45 : 8);
      else {
        const next = job.next;
        if (next !== undefined && next !== target) {
          delete job.next;
          DLZMOD_hpRamp(base, next, set, later);
        } else {
          delete DLZMOD_hpJobs[base];
          job.finish(true);
        }
      }
    } catch (e) {
      delete DLZMOD_hpJobs[base];
      job.finish(false);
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
