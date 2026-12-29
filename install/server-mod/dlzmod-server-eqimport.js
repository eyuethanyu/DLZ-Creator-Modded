// Preview and save only on the mixer. Keep one operation in flight across all clients, so no
// concurrent media upload or settings restore can replace the file or the preset directory.
var DLZMOD_eqPublishing;

function DLZMOD_eqEditRefusal(cmd, a) {
  if (DLZMOD_eqPublishing && a.type === "eq" && /^PRESET_(WRITE|RENAME|DELETE)$/.test(cmd)) {
    return "EQ import in progress";
  }
  return "";
}

async function DLZMOD_eqImportCommand(args, send, root, o = {}) {
  if (!send || send.dlzmodLocal !== true) return;
  const a = args && typeof args === "object" ? args : {};
  const reply = DLZMOD_updateReply(send);
  const answer = (ok, text, extra) => {
    const id = Number.isSafeInteger(a.id) ? a.id : 0;
    reply("DLZMOD_EQ_IMPORT_RESULT", { id, op: a.op, ok, text, ...extra });
  };
  let held = false;
  try {
    DLZMOD_eqBusy();
    DLZMOD_updateWrite.running = held = true;
    const dir = await DLZMOD_eqInputDir(root(), o.mounts || "/proc/mounts");
    if (a.op === "list") return answer(true, "", { files: await DLZMOD_eqInputList(dir) });
    if (a.op !== "preview" && a.op !== "save") throw Error("Unknown EQ action.");
    DLZMOD_eqPublishing = a.op === "save";
    const item = await DLZMOD_eqPreview(dir, a, o);
    if (a.op === "preview") return answer(true, "", item.preview);
    const saved = await DLZMOD_eqSave(a, item, o);
    answer(true, "Saved. Open the preset list to recall it.", { name: saved });
  } catch (e) {
    if (e.code) console.error("dlzmod: EQ import:", e.code);
    answer(false, e.code ? "Cannot access the preset. Check the card and free space." : e.message);
  } finally {
    if (held) {
      DLZMOD_eqPublishing = false;
      DLZMOD_updateWrite.running = false;
    }
  }
}

// Bind the source and destination to what the user actually saw. Changing a name, slot,
// source or existing preset between preview and confirmation requires another preview.
async function DLZMOD_eqPreview(dir, args, o) {
  const file = DLZMOD_eqInputName(args.file);
  const source = await DLZMOD_eqRead(dir, file);
  const parsed = DLZMOD_eqImport(file, source, args.target);
  const { target, preamp, filters, warning, disabled, active } = parsed;
  const name = args.name === undefined ? parsed.name : args.name;
  const preview = { name, target, preamp, filters, warning, disabled, active, conflict: false, existing: "", token: "" };
  try {
    DLZMOD_eqImportName(typeof name === "string" ? name + ".json" : null, true);
  } catch (e) {
    if (typeof name !== "string") throw e;
    preview.name = parsed.name;
    preview.nameError = "Invalid preset name. Rename it before saving.";
    return { preview };
  }
  if (Buffer.byteLength("presets/eq/" + name + ".json") > 100) {
    preview.nameError = "Preset name is too long. Rename it before saving.";
    return { preview };
  }
  if (target === "headphones" && !DLZMOD_hpName(name)) {
    preview.nameError = "Shorten the profile name to 18 characters.";
    return { preview };
  }
  const dest = target === "headphones" ? DLZMOD_eqPhoneDest(args, name, o)
    : await DLZMOD_eqUserDest(name, o);
  if (dest.nameError) {
    preview.nameError = dest.nameError;
    return { preview };
  }
  preview.conflict = dest.before !== null;
  preview.existing = dest.existing;
  const crypto = require("crypto");
  preview.token = crypto.createHash("sha256").update(JSON.stringify([file, source, target, name, dest])).digest("hex");
  return { preview, dest, parsed };
}

function DLZMOD_eqPhoneDest(a, name, o) {
  const get = o.get || globalThis.getDataKey;
  const lite = o.lite === undefined ? globalThis.isDLZLite : o.lite;
  if (!Number.isInteger(a.jack) || a.jack < 0 || a.jack >= (lite ? 2 : 4) ||
      !Number.isInteger(a.slot) || a.slot < 1 || a.slot > 4) throw Error("Choose an available headphone and slot.");
  const base = "dlzmod.hp." + a.jack + ".";
  const key = base + a.slot;
  const before = get(key) || "";
  if (!DLZMOD_hpSetting(key, before)) throw Error("Select another slot. This profile is damaged.");
  const existing = before ? JSON.parse(before)[0] : "";
  const nameError = DLZMOD_eqSlotConflict(base, a.slot, name, get);
  return { before: before || null, existing, key, nameError };
}

function DLZMOD_eqSlotConflict(base, slot, name, get) {
  for (let s = 1; s <= 4; s++) {
    const value = get(base + s);
    if (!value || s === slot || !DLZMOD_hpSetting(base + s, value)) continue;
    if (JSON.parse(value)[0].toLowerCase() === name.toLowerCase()) {
      return "Name in slot " + s + ". Choose that slot or rename the profile.";
    }
  }
  return "";
}

// Only the mixer's user EQ folder. Do not shadow a factory curve or rely on the host's
// case sensitivity: the menu should never show two indistinguishable names.
async function DLZMOD_eqUserDest(name, o) {
  const fsp = require("fs").promises;
  const user = o.presets || "/srv/presets";
  const factory = o.factory || "/srv/presets_factory";
  const match = async (root) => {
    const dir = root + "/eq";
    for (const p of [root, dir]) {
      const st = await DLZMOD_eqStat(p);
      if (!st) return "";
      if (!st.isDirectory()) throw Error("Invalid EQ preset folder.");
    }
    const found = [];
    for await (const entry of await fsp.opendir(dir)) {
      if (entry.name.toLowerCase() === name.toLowerCase() + ".json") found.push(entry.name);
    }
    if (found.length > 1) throw Error("Ambiguous names. Rename this preset.");
    return found[0] || "";
  };
  if (await match(factory)) return { nameError: "Factory preset. Choose another name." };
  const leaf = await match(user);
  const dir = user + "/eq";
  const before = leaf ? await DLZMOD_eqRead(dir, leaf) : null;
  return { dir, leaf: leaf || name + ".json", before, existing: leaf.slice(0, -5) };
}

async function DLZMOD_eqStat(path) {
  const fsp = require("fs").promises;
  try {
    return await fsp.lstat(path);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

async function DLZMOD_eqSave(a, item, o) {
  const { preview, parsed, dest } = item;
  if (!preview.token || preview.token !== a.token) throw Error("Changed since preview. Check the file and name again.");
  if (preview.conflict && a.replace !== true) throw Error("Choose Rename or confirm Replace.");
  const values = parsed.convert(a.filtersOnly);
  if (DLZMOD_recNoRead()) throw Error("Stop recording before importing.");
  if (dest.key) {
    await DLZMOD_eqSaveSlot(dest, a, preview.name, values, o);
  } else {
    await DLZMOD_eqSavePreset(dest, values, o);
  }
  return dest.existing && !dest.key ? dest.existing : preview.name;
}

// As in the headphone editor, change the named slot only. A paired editor could have saved
// another curve while the SD card was read; repeat the slot check without yielding to it.
async function DLZMOD_eqSaveSlot(dest, a, name, values, o) {
  const get = o.get || globalThis.getDataKey;
  const set = o.set || globalThis.setDataKey;
  const current = DLZMOD_eqPhoneDest(a, name, o);
  if (current.nameError || current.before !== dest.before) throw Error("Slot changed. Preview again.");
  const raw = JSON.stringify([name, values]);
  if (!DLZMOD_hpSetting(dest.key, raw)) throw Error("Invalid headphone profile");
  try {
    set(dest.key, raw);
    if (get(dest.key) !== raw) throw Error("The headphone profile could not be verified.");
    if (!o.save || !(await o.save())) throw Error("Settings save busy or failed. Verify the slot before retrying.");
    if (get(dest.key) !== raw) throw Error("Slot changed while saving. Check the profile.");
  } catch (e) {
    // The hub may have renamed its state before a failed flush. Persist the
    // prior slot again, unless another editor already owns the new value.
    if (get(dest.key) === raw) {
      set(dest.key, dest.before || "");
      if (!o.save || !(await o.save())) throw Error("Save busy or failed. Restart value uncertain. Check the slot.");
    }
    throw e;
  }
}

// A fully synced, non-JSON file first. Keep the old bytes reachable until readback by
// the user preset name succeeds. Never truncate the destination, even on explicit Replace.
async function DLZMOD_eqSavePreset(dest, values, o) {
  const path = require("path");
  const fsp = require("fs").promises;
  const root = path.dirname(dest.dir);
  if (await fsp.mkdir(dest.dir, { recursive: true })) {
    DLZMOD_syncDir(path.dirname(root), true);
    DLZMOD_syncDir(root, true);
  }
  const crypto = require("crypto");
  const stem = ".dlzmod-eq-" + crypto.randomBytes(10).toString("hex");
  const part = dest.dir + "/" + stem + ".part";
  const text = JSON.stringify(values);
  const h = await fsp.open(part, "wx", 0o644);
  try {
    try {
      await DLZMOD_writeAll(h, Buffer.from(text));
      await h.sync();
    } finally {
      await h.close();
    }
    if (await DLZMOD_eqRead(dest.dir, stem + ".part") !== text) throw Error("Preset check failed. Try again.");
    const current = await DLZMOD_eqUserDest(dest.leaf.slice(0, -5), o);
    if (current.leaf !== dest.leaf || current.before !== dest.before) throw Error("Preset changed. Preview again.");
    const final = dest.dir + "/" + dest.leaf;
    if (DLZMOD_recNoRead()) throw Error("The mixer started recording. Try again later.");
    await DLZMOD_eqPublish(part, final, dest, text);
  } finally {
    await DLZMOD_eqCleanup(part);
  }
}

// A private leftover cannot invalidate an already verified and synced save.
async function DLZMOD_eqCleanup(file) {
  try {
    await require("fs").promises.rm(file, { force: true });
  } catch (e) {
    console.error("dlzmod: EQ temporary file cleanup:", e.code);
  }
}

function DLZMOD_eqCheckReplace(dest, file) {
  const fs = require("fs");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    const expected = Buffer.from(dest.before);
    const data = Buffer.alloc(expected.length + 1);
    if (!stat.isFile() || stat.size !== expected.length ||
        fs.readSync(fd, data, 0, data.length, 0) !== expected.length ||
        !data.subarray(0, expected.length).equals(expected)) throw Error("Preset changed. Preview again.");
  } finally {
    fs.closeSync(fd);
  }
}

async function DLZMOD_eqPublish(part, file, dest, text) {
  const fsp = require("fs").promises;
  const fs = require("fs");
  const undo = part + ".old";
  const replacing = dest.before !== null;
  if (replacing) {
    // Preserve the old preset on filesystems that refuse hard links in restricted host tests.
    if (process.platform === "win32") await fsp.copyFile(file, undo, fs.constants.COPYFILE_EXCL);
    else await fsp.link(file, undo);
  }
  let keepUndo = false;
  try {
    // The card's ext4 link fails atomically if stock created a preset since the last check.
    if (!replacing && process.platform !== "win32") await fsp.link(part, file);
    else {
      if (replacing) DLZMOD_eqCheckReplace(dest, file);
      // The last check and rename are one turn of the hub. The command gate
      // excludes stock writes throughout the readback and possible rollback.
      fs.renameSync(part, file);
    }
    try {
      DLZMOD_syncDir(dest.dir, true);
      const stored = await DLZMOD_eqRead(dest.dir, dest.leaf);
      if (stored !== text) throw Error("Cannot verify the saved preset.");
    } catch (e) {
      if (replacing) {
        keepUndo = true; // Keep the old bytes even if the rollback itself fails.
        await fsp.rename(undo, file);
      } else await fsp.unlink(file);
      DLZMOD_syncDir(dest.dir, true);
      throw e;
    }
  } finally {
    if (replacing && !keepUndo) await DLZMOD_eqCleanup(undo);
    DLZMOD_syncDir(dest.dir);
  }
}
