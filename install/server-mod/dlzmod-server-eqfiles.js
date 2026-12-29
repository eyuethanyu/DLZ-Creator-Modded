// Both sources go through the same bounded reader and parser. Keep uploads on DLZDATA until
// somebody at the mixer explicitly chooses a file and confirms the preview.
function DLZMOD_eqInputName(name) {
  DLZMOD_eqImportName(name);
  if (/\.csv$/i.test(name)) throw Error("Export parametric EQ instead of a measurement CSV.");
  if (!/\.(txt|json)$/i.test(name)) throw Error("Use a parametric .txt or native EQ .json file.");
  return name;
}

function DLZMOD_eqInputText(bytes) {
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) throw Error("Save the preset as UTF-8.");
  return text;
}

// A pulled card may leave a normal folder behind in RAM. The root comes from stock's SD lookup.
// No import follows a symlink. The mod card supports FAT and exFAT here.
async function DLZMOD_eqInputDir(root, mounts) {
  const fsp = require("fs").promises;
  const text = await fsp.readFile(mounts, "utf8");
  const path = require("path");
  const decode = (s) => s.replace(/\\([0-7]{3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
  const matches = text.split("\n").map((line) => line.split(" ")).filter((v) => v[1] && decode(v[1]) === root);
  const card = matches.length === 1 && /^\/dev\/(mmcblk\d+)p2$/.exec(matches[0][0]);
  if (!card || !DLZMOD_uploadMounted(text, root, true) || !(await DLZMOD_recReal(root))) {
    throw Error("DLZDATA is missing. Check the SD card.");
  }
  if (mounts === "/proc/mounts") {
    // Require the card holding the running root. Never infer the internal card from a disk number.
    const disk = "/sys/block/" + card[1];
    const type = await fsp.readFile(disk + "/device/type", "utf8");
    const first = await fsp.readFile(disk + "/" + card[1] + "p1/dev", "utf8");
    const mounted = await fsp.readFile("/proc/self/mountinfo", "utf8");
    if (type.trim() !== "SD" || !mounted.split("\n").some((line) => {
      const fields = line.split(" ");
      return fields[4] === "/" && fields[2] === first.trim();
    }) || path.posix.resolve(root) !== root) throw Error("Use the data partition of the boot SD card.");
  }
  return root + "/EQ Presets";
}

// Keep the directory walk and the reply small even for a card full of unrelated files.
async function DLZMOD_eqInputList(dir) {
  const fsp = require("fs").promises;
  const names = [];
  let seen = 0;
  if (!(await DLZMOD_recReal(dir))) return names;
  for await (const entry of await fsp.opendir(dir)) {
    if (++seen > 512 || names.length > 128) throw Error("Keep up to 128 profiles in EQ Presets.");
    if (!entry.isFile() || !/\.(txt|json|csv)$/i.test(entry.name)) continue;
    if (DLZMOD_settingsLeafOk(entry.name) && entry.name.length <= 100) names.push(entry.name);
  }
  if (names.length > 128) throw Error("Keep up to 128 profiles in EQ Presets.");
  return names.sort();
}

// Check the descriptor too: the card can vanish after the list appeared. Reading one byte over
// the bound detects a changed size without trusting a length taken before opening.
async function DLZMOD_eqRead(dir, file) {
  const fs = require("fs");
  const f = dir + "/" + file;
  if (!(await DLZMOD_recReal(dir, f))) throw Error("Choose a plain file in EQ Presets.");
  const h = await fs.promises.open(f, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = await h.stat();
    if (!st.isFile() || !st.size || st.size > 65536) throw Error("Provide a file from 1 byte to 64 KiB.");
    const buf = Buffer.alloc(st.size + 1);
    let n = 0;
    while (n < buf.length) {
      const { bytesRead } = await h.read(buf, n, buf.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    if (n !== st.size) throw Error("The file changed. Preview it again.");
    return DLZMOD_eqInputText(buf.subarray(0, n));
  } finally {
    await h.close();
  }
}

function DLZMOD_eqBusy() {
  if (DLZMOD_updateWrite.running || DLZMOD_settingsState.loading) {
    throw Error("Another transfer is in progress. Try again later.");
  }
  if (DLZMOD_recNoRead()) throw Error("Wait until recording has finished.");
}

// Read before remounting. One small request at a time, with a deadline even if a sender stalls.
async function DLZMOD_eqBody(req, size) {
  const body = Buffer.alloc(size);
  let got = 0;
  const limit = setTimeout(() => req.destroy(), 30000);
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      if (got + chunk.length > size) throw Error("Upload too large.");
      chunk.copy(body, got);
      got += chunk.length;
    }
    if (got !== size) throw Error("The upload was cut short.");
    return body;
  } finally {
    clearTimeout(limit);
  }
}

function DLZMOD_eqUploadCheck(req, h) {
  if (req.method !== "POST") return [405, "Choose a file to send."];
  if (!DLZMOD_pairValid(h.cookie) || !DLZMOD_originOk(h)) return [403, "Pair this browser first."];
  if (h["content-type"] !== "application/octet-stream") return [415, "Send a single file."];
  const size = DLZMOD_uploadLength(h);
  if (size < 1 || size > 65536) return [413, "Send one file up to 64 KiB."];
  try {
    DLZMOD_eqInputName(req.query && req.query.name);
    DLZMOD_eqBusy();
  } catch (e) {
    return [400, e.message];
  }
  return null;
}

// POST after the pairing gate. Recheck the cookie when the body finishes too: a device may
// have been unpaired while it was sending its file.
async function DLZMOD_eqUpload(root, req, res, mounts = "/proc/mounts") {
  const h = req.headers || {};
  const invalid = DLZMOD_eqUploadCheck(req, h);
  if (invalid) {
    req.resume();
    return DLZMOD_uploadAnswer(res, invalid[0], invalid[1], true);
  }
  DLZMOD_updateWrite.running = true;
  try {
    const bytes = await DLZMOD_eqBody(req, DLZMOD_uploadLength(h));
    if (!DLZMOD_pairValid(h.cookie)) throw Error("Pair this browser again.");
    const file = req.query.name;
    DLZMOD_eqImport(file, DLZMOD_eqInputText(bytes), "channel");
    const dir = await DLZMOD_eqInputDir(root, mounts);
    await DLZMOD_eqStage(root, dir, mounts, file, bytes, h.cookie);
    DLZMOD_uploadAnswer(res, 200, "Sent to EQ Presets. Preview and save it on the mixer.");
  } catch (e) {
    const message = e.code ? "Cannot store the file. Check the card and free space." : e.message;
    DLZMOD_uploadAnswer(res, 400, message, true);
  } finally {
    DLZMOD_updateWrite.running = false;
    DLZMOD_roLater();
  }
}

// Paired clients can add a source file but never replace one or write to a live preset.
// The global transfer lock also excludes Load Settings and other mod uploads during this rename.
async function DLZMOD_eqStage(root, dir, mounts, file, bytes, cookie) {
  const fsp = require("fs").promises;
  const part = dir + "/.eq-" + require("crypto").randomBytes(12).toString("hex") + ".part";
  const dest = dir + "/" + file;
  if (DLZMOD_recNoRead()) throw Error("Stop recording before uploading.");
  await DLZMOD_uploadPrepare(root, dir, mounts, []);
  await DLZMOD_eqInputDir(root, mounts);
  const names = await DLZMOD_eqInputList(dir);
  if (names.length >= 128) throw Error("The EQ Presets folder already has 128 files.");
  if (names.some((n) => n.toLowerCase() === file.toLowerCase())) throw Error("File exists. Rename it before upload.");
  const fh = await fsp.open(part, "wx");
  try {
    try {
      await DLZMOD_writeAll(fh, bytes);
      await fh.sync();
    } finally {
      await fh.close();
    }
    if (DLZMOD_recNoRead()) throw Error("The mixer started recording. Try again later.");
    if (!DLZMOD_pairValid(cookie)) throw Error("Pair this browser again.");
    const existing = await fsp.lstat(dest).catch((e) => e.code === "ENOENT" ? null : Promise.reject(e));
    if (existing) throw Error("File exists. Rename it before upload.");
    await DLZMOD_eqInputDir(root, mounts);
    await fsp.rename(part, dest);
  } catch (e) {
    await fsp.rm(part, { force: true });
    throw e;
  }
  try {
    await DLZMOD_syncFile(dest);
    DLZMOD_syncDir(dir, true);
    DLZMOD_syncDir(root, true);
    if (await DLZMOD_eqRead(dir, file) !== bytes.toString("utf8")) throw Error("Readback differs");
  } catch (e) {
    throw Error("Upload reached the folder but verification failed. Check the card before retrying.");
  }
}
