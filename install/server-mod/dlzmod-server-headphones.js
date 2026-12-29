// The profile lives in a single hub key so a restart never combines half of two curves.
// Like the ducking settings, these go into the two global defaults tables, outside mix snapshots.
// Per jack: live is [enabled, trim dB, ...ten (Hz, dB, Q) triples] as JSON, "" means bypass.
// Slots 1..4 hold [name, values] each. The server owns the transition even when a browser leaves.
var DLZMOD_hpJobs;
var DLZMOD_hpBatch;
var DLZMOD_hpUnsettled;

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
  DLZMOD_eqLimitChange(DLZMOD_eqCount(count), get, set);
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
  return !!DLZMOD_hpUnsettled || !!DLZMOD_hpBatch || (!!DLZMOD_hpJobs && Object.keys(DLZMOD_hpJobs).length > 0);
}

function DLZMOD_hpEdits(state, strips) {
  const edits = Object.assign({}, strips);
  for (const [k, v] of Object.entries(state)) {
    if (globalThis.isDLZLite && /^dlzmod\.hp\.[23]\./.test(k)) continue;
    if (k.startsWith("dlzmod.hp.") && DLZMOD_hpSetting(k, v)) edits[k] = v;
  }
  return edits;
}

// A settings load holds off new edits. For each jack an older ramp must also finish before
// reporting success. Even an explicit return to the current curve supersedes a pending Apply.
async function DLZMOD_hpRestore(live, state, set, later = setTimeout, strips = {}) {
  const read = (k) => live.state()[k];
  const edits = DLZMOD_hpEdits(state, strips);
  if (DLZMOD_hpBatch || DLZMOD_hpUnsettled || Object.hasOwn(state, "dlzmod.eqBands")) {
    const ok = await DLZMOD_hpTogether(state["dlzmod.eqBands"], edits, read, set, later);
    if (!ok) throw new Error("headphone EQ change failed");
    return;
  }
  const wait = new Set(Object.values(DLZMOD_hpJobs || {}).map((job) => job.done));
  for (const [k, value] of Object.entries(edits)) {
    if (k.endsWith(".live")) {
      const done = DLZMOD_hpQueue(k.slice(0, -4), value, read, set, later);
      if (done) wait.add(done);
    } else if (value !== read(k)) set(k, value);
  }
  const ok = await Promise.all(wait);
  if (ok.includes(false)) throw new Error("headphone EQ change failed");
}

function DLZMOD_hpQueue(base, target, get, set, later) {
  if (DLZMOD_hpBatch || DLZMOD_hpUnsettled) {
    return DLZMOD_hpTogether(undefined, { [base + "live"]: target }, get, set, later);
  }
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
  const job = jobs[base] = { target };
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
  job.target = target;
  function advance() {
    if (DLZMOD_hpJobs[base] !== job) return;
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

// A direct settings write passes the same validation as any other key before the hub
// hands it here. Only the final count chosen during a transition should reach the graph.
function DLZMOD_hpCountEdit(count, get, set, later = setTimeout) {
  if (DLZMOD_settingsState && DLZMOD_settingsState.setting) return true;
  if (count === get("dlzmod.eqBands") && !DLZMOD_hpBatch && !DLZMOD_hpUnsettled) return false;
  DLZMOD_hpTogether(count, {}, get, set, later);
  return true;
}

// The count changes the inputs of every filter chain, including jacks whose profile is
// unchanged. Absorb outstanding Apply targets before their next timer can raise a jack.
function DLZMOD_hpTogether(count, edits, get, set, later, lite = globalThis.isDLZLite) {
  const job = DLZMOD_hpBatch || { edits: {}, finish: [] };
  if (!job.done) {
    job.done = new Promise((resolve) => { job.finish.push(resolve); });
    if (DLZMOD_hpUnsettled) {
      Object.assign(job.edits, DLZMOD_hpUnsettled);
      job.count = job.edits["dlzmod.eqBands"];
      delete job.edits["dlzmod.eqBands"];
    }
    for (const [base, prior] of Object.entries(DLZMOD_hpJobs || {})) {
      job.edits[base + "live"] = prior.next ?? prior.target;
      job.finish.push(prior.finish);
      delete DLZMOD_hpJobs[base];
    }
  }
  Object.assign(job.edits, edits);
  if (count !== undefined) job.count = DLZMOD_eqCount(count);
  job.jacks = [];
  for (let i = 0; i < (lite ? 2 : 4); i++) {
    const base = "dlzmod.hp." + i + ".";
    if (get(base + "fade") || DLZMOD_hpOn(get(base + "live")) || DLZMOD_hpOn(job.edits[base + "live"])) {
      job.jacks.push(base);
    }
  }
  DLZMOD_hpBatch = job;
  job.serial = (job.serial || 0) + 1;
  DLZMOD_hpTogetherRamp(job, get, set, later);
  return job.done;
}

// Live controller values can change while the jacks ramp down. Compare the accepted file
// against the hub at the switch, including filters which matched when the file was opened.
function DLZMOD_hpBind(edits, get, set) {
  for (const [key, value] of Object.entries(edits)) if (get(key) !== value) set(key, value);
  if (Object.entries(edits).some(([k, v]) => get(k) !== v)) throw new Error("incomplete EQ profile");
}

// Contract before a recall writes high filters. Expand only after every strip has
// its new parameters. No intermediate count or placeholder gain enters saved state.
function DLZMOD_hpSwitch(job, get, set) {
  if (job.jacks.some((base) => get(base + "fade") !== -90)) throw new Error("headphone fade failed");
  const before = DLZMOD_eqCount(get("dlzmod.eqBands"));
  const change = () => {
    DLZMOD_eqLimitChange(job.count, get, set);
    set("dlzmod.eqBands", job.count);
    if (get("dlzmod.eqBands") !== job.count) throw new Error("EQ count not applied");
  };
  const touched = ["dlzmod.eqBands", ...Object.keys(job.edits)];
  // Values touched by an incomplete rollback are not a safe baseline for a later import.
  job.original = Object.assign(Object.fromEntries(touched.map((k) => [k, get(k)])), job.original, DLZMOD_hpUnsettled);
  if (job.count < before) change();
  DLZMOD_hpBind(job.edits, get, set);
  if (job.count > before) change();
  job.edits = {};
}

// A setter can fail before or after publishing. Restore the complete previous binding while
// quiet. If that cannot be verified, keep the output down until an explicit retry.
function DLZMOD_hpUndo(job, get, set) {
  const old = job.original;
  if (!old) return true;
  const key = "dlzmod.eqBands";
  const keys = Object.keys(old).filter((k) => k !== key);
  if (old[key] < get(key)) keys.unshift(key);
  else keys.push(key);
  for (const k of keys) {
    try {
      if (k === key && get(k) !== old[k]) DLZMOD_eqLimitChange(old[k], get, set);
      if (get(k) !== old[k]) set(k, old[k]);
      if (get(k) !== old[k]) return false;
    } catch (err) {
      console.error("dlzmod: EQ rollback:", err.message);
      return false;
    }
  }
  return true;
}

// A fade-up failure can leave other jacks partway back. Re-establish the barrier
// before restoring any filter and retain the baseline until the last gain is verified.
function DLZMOD_hpRecover(job, get, set) {
  if (job.original) {
    try {
      for (const base of job.jacks) if (get(base + "fade") !== -90) set(base + "fade", -90);
      if (job.jacks.some((base) => get(base + "fade") !== -90)) return false;
    } catch (err) {
      console.error("dlzmod: EQ recovery attenuation:", err.message);
      return false;
    }
  }
  return DLZMOD_hpUndo(job, get, set);
}

function DLZMOD_hpComplete(job, success) {
  DLZMOD_hpBatch = null;
  if (success) DLZMOD_hpUnsettled = null;
  else if (job.unresolved) DLZMOD_hpUnsettled = Object.assign({}, job.original, DLZMOD_hpUnsettled);
  for (const done of job.finish) done(success);
}

// A fresh request cancels the previous timer. A jack already down stays at its quieter
// level until every active output has reached the same depth and all bindings have settled.
function DLZMOD_hpTogetherRamp(job, get, set, later) {
  const serial = job.serial;
  const down = [-2, -5, -10, -18, -32, -60, -90];
  const steps = [...down, null, ...down.slice(0, -1).reverse(), 0];
  let recovering = false;
  function advance() {
    if (job !== DLZMOD_hpBatch || serial !== job.serial) return;
    const level = steps.shift();
    try {
      if (level === null) DLZMOD_hpSwitch(job, get, set);
      else for (const base of job.jacks) {
        const key = base + "fade";
        if (steps.length < down.length || get(key) > level) set(key, level);
      }
      if (steps.length) return later(advance, level === null ? 45 : 8);
      const failed = job.jacks.some((base) => get(base + "fade") !== 0);
      if (failed) throw new Error("headphone gain not restored");
      DLZMOD_hpComplete(job, !recovering);
    } catch (e) {
      console.error("dlzmod: shared EQ change:", e.message);
      if (!DLZMOD_hpRecover(job, get, set) || recovering || DLZMOD_hpUnsettled) {
        job.unresolved = true;
        return DLZMOD_hpComplete(job, false);
      }
      recovering = true;
      job.edits = {};
      job.count = get("dlzmod.eqBands");
      steps.splice(0, steps.length, ...down.slice().reverse(), 0);
      later(advance, 45);
    }
  }
  if (job.jacks.length === 0) steps.splice(0, steps.length, null);
  advance();
}
