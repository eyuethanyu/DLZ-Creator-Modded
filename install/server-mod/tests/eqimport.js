// Import EQ Presets. All reads, card writes, hub keys, and remount checks use stand-ins.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const { ctx, test, plain, sendTo, paired, HOST, pairIn, pairOne, cookie, upMedia, recRes, ls } = require("./harness");

const parse = (text, target = "channel", file = "Profile.txt") => ctx.DLZMOD_eqImport(file, text, target);
const one = "Filter 1: ON PK Fc 120 Hz Gain 2.5 dB Q 0.700";
const two = "Preamp: -4.0 dB\n" + one + "\nFilter 2: ON PK Fc 3100 Hz Gain -3.0 dB Q 1.200\n";

function eqCard() {
  const o = upMedia();
  o.dir = path.join(o.root, "EQ Presets");
  fs.mkdirSync(o.dir);
  o.presets = path.join(o.state, "presets");
  o.factory = path.join(o.state, "factory");
  o.user = path.join(o.presets, "eq");
  o.keys = {};
  o.save = async () => true;
  o.get = (k) => o.keys[k];
  o.set = (k, v) => (o.keys[k] = v);
  o.file = "Channel.txt";
  fs.writeFileSync(path.join(o.dir, o.file), two);
  o.message = async (args, sender = sendTo) => {
    const replies = [];
    await ctx.DLZMOD_eqImportCommand({ id: 9, file: o.file, target: "channel", ...args },
      sender(replies), () => o.root, o);
    if (!replies.length) return null;
    assert.strictEqual(replies.length, 1);
    assert.strictEqual(replies[0].cmd, "DLZMOD_EQ_IMPORT_RESULT");
    assert.strictEqual(replies[0].data.id, 9);
    return replies[0].data;
  };
  return o;
}

test("EQ import: ten native bell bands without applying, explicit preamp omission and no stale boosts", () => {
  for (const target of ["channel", "master"]) {
    const v = parse(two, target);
    assert.strictEqual(v.active, 2);
    assert.strictEqual(v.preamp, -4);
    assert.match(v.warning, /headroom/);
    assert.throws(() => v.convert(), /confirm/);
    assert.throws(() => v.convert("yes"), /confirm/);
    const saved = v.convert(true);
    for (let i = 1; i <= 10; i++) {
      const k = "b" + i + ".";
      assert.ok(ctx.DLZMOD_eqValid(saved, k));
      assert.strictEqual(saved[k + "type"], "bell");
      if (i > 2) assert.strictEqual(saved[k + "gain"], 0);
    }
    assert.strictEqual(Object.keys(saved).length, 60);
    assert.strictEqual(saved["b1.gain"], 2.5);
    assert.strictEqual(saved["b1.q"], 0.7);
    assert.strictEqual(saved["b2.freq"], 3100);
    assert.deepStrictEqual(plain(saved), plain(parse(two.replaceAll("\n", "\r\n"), target).convert(true)));
    assert.deepStrictEqual(plain(saved), plain(parse(JSON.stringify(saved), target, "Backup.json").convert()));
  }
});

test("EQ import: synthetic parametric export with disabled zero placeholders and precise decimal Q", () => {
  const file = [
    "Preamp: -2.7 dB",
    "Filter 1: ON PK Fc 85 Hz Gain 3.2 dB Q 0.650",
    "Filter 2: ON PK Fc 175 Hz Gain -2.5 dB Q 4.120",
    "Filter 3: ON PK Fc 555 Hz Gain 0.7 dB Q 1.240",
    "Filter 4: ON PK Fc 1500 Hz Gain 2.5 dB Q 3.000",
    "Filter 5: ON PK Fc 3400 Hz Gain -2.3 dB Q 2.150",
    "Filter 6: ON PK Fc 5500 Hz Gain -1.1 dB Q 9.630",
    "Filter 7: ON PK Fc 10500 Hz Gain -2.2 dB Q 4.725",
    ...[8, 9, 10].map((i) => "Filter " + i + ": OFF PK Fc 0 Hz Gain 0.0 dB Q 0.000"),
  ].join("\r\n");
  const preview = parse("\uFEFF" + file, "headphones");
  assert.strictEqual(preview.active, 7);
  assert.deepStrictEqual(plain(preview.disabled), [8, 9, 10]);
  assert.strictEqual(preview.preamp, -2.7);
  const v = preview.convert();
  assert.ok(ctx.DLZMOD_hpValid(v));
  assert.strictEqual(v[1], -2.7);
  assert.deepStrictEqual(plain(v.slice(2, 5)), [85, 3.2, 0.65]);
  assert.deepStrictEqual(plain(v.slice(17, 20)), [5500, -1.1, 9.63]);
  assert.deepStrictEqual(plain(v.slice(20, 23)), [10500, -2.2, 4.725]);
  for (let i = 7; i < 10; i++) assert.strictEqual(v[3 + i * 3], 0);
  assert.throws(() => parse(file.replace("OFF", "ON")), /frequency/);
  const phones = parse(file.replace("-2.7", "-31"), "headphones");
  assert.throws(() => phones.convert(), /confirm/);
  assert.strictEqual(phones.convert(true)[1], 0);
  assert.throws(() => parse(file.replace("3.2 dB Q", "6.1 dB Q"), "headphones"), /headphone/i);
});

test("EQ import: strict text, unsupported formats, count and bounds on the active bands", () => {
  const ten = Array.from({ length: 10 }, (_, i) => one.replace("1:", (i + 1) + ":")).join("\n");
  assert.strictEqual(parse(ten).convert()["b10.gain"], 2.5);
  assert.throws(() => parse(ten + "\n" + one.replace("1:", "11:")), /Filters.*10/i);
  assert.deepStrictEqual(plain(parse("# input\n" + one + "\nFilter 2: OFF None").disabled), [2]);
  for (const input of ["", one + "\n" + one, one + "\ntruncated", one + "\0", "x".repeat(65537),
    one.replace("ON", "OFF"), one.replace("PK", "LS"), one.replace("PK", "HS"), one.replace("120", "19.99"),
    one.replace("120", "20001"), one.replace("2.5", "15.01"), one.replace("2.5", "-15.01"), one.replace("120", "NaN"),
    one.replace("120", "Infinity"), one.replace("120", "120.1x"), one.replace("0.700", "0.099"),
    one.replace("0.700", "15.001"), "Preamp: +2.5 dB\n" + two, "Preamp: 1e34 dB\n" + one]) {
    assert.throws(() => parse(input), undefined, input.slice(0, 40));
  }
  assert.throws(() => parse("GraphicEQ: 120 4; 300 -3"), /parametric/i);
  assert.throws(() => parse("Freq,Level\n120,3", "master", "Raw.csv"), /parametric/i);
  assert.throws(() => parse("250,3\n1300,2"), /parametric/i);
  assert.throws(() => parse(one, "invalid"), /destination/);
  assert.strictEqual(parse(one.replace("120", "20").replace("2.5", "-15").replace("0.700", ".1")).active, 1);
  assert.strictEqual(parse(one.replace("120", "20000").replace("2.5", "+15").replace("0.700", "15")).active, 1);
});

test("EQ import: only safe native keys, check every tuple, flatten all missing bands", () => {
  const json = '{"b1.freq":125,"b1.gain":-2,"b1.q":0.75,"b1.type":"bell","b1.bypass":0,"b1.slope":12}';
  const out = parse(json, "channel", "Old.json").convert();
  assert.strictEqual(out["b1.freq"], 125);
  assert.strictEqual(out["b10.gain"], 0);
  const off = json.replace('bypass":0', 'bypass":1');
  assert.throws(() => parse(off, "master", "Off.json"), /flatten/);
  const flat = parse(off.replace("-2,", "0,"), "master", "Off.json");
  assert.strictEqual(flat.active, 0);
  assert.strictEqual(flat.convert()["b1.gain"], 0);
  assert.throws(() => parse(json, "headphones", "Test.json"), /channel/);
  for (const bad of ["null", "[]", "{}", "broken", '{"b1.freq":1e999}', json.replace("125", '"125"'),
    json.replace("bell", "shelf"), json.replace('bypass":0', 'bypass":7'), json.replace('slope":12', 'slope":48'),
    json.replaceAll("b1.", "eq.b1."), json.replace("125", '125,"b1.freq":500'),
    json.replace("125", '125,"b1.\\u0066req":500'), json.replace("125", '125,"input.trim":1'),
    json.replace("125", '125,"__proto__":{}'), json.replace("125", '125,"b2.q":1'), json.replaceAll("b1.", "b11.")]) {
    assert.throws(() => parse(bad, "channel", "Import.json"), undefined, bad);
  }
});

test("EQ import: reject paths and names incompatible with the card and settings backups", () => {
  for (const file of [null, "a", "..", ".txt", "x.exe", "a.txt.", "c:a.txt", "dir/x.txt", "a\\b.txt", ".a.txt",
    "NUL.txt", "../x.txt", "name .txt", "a\n.txt", "x".repeat(101) + ".txt", "\u4e00".repeat(85) + ".txt"]) {
    assert.throws(() => parse(one, "channel", file), undefined, file || "missing");
  }
  assert.ok(ctx.DLZMOD_settingsEntryKind("presets/eq/" + parse(one, "channel", "A".repeat(84) + ".txt").name + ".json"));
});

test("EQ import: local only, no media or recording reads, bounded list, errors returned to the sender", async () => {
  const card = eqCard();
  const ask = card.message;
  assert.strictEqual(await ask({ op: "list" }, paired), null);
  assert.strictEqual(await ask({ op: "list" }, () => () => {}), null);
  assert.deepStrictEqual((await ask({ op: "list" })).files, [card.file]);
  assert.match((await ask({ op: "delete" })).text, /Unknown/);
  assert.strictEqual((await ask({ op: "save" })).ok, false, "no token");
  const root = card.root;
  card.root = "-";
  assert.match((await ask({ op: "preview" })).text, /DLZDATA/);
  card.root = root;
  const mounts = fs.readFileSync(card.mounts);
  fs.writeFileSync(card.mounts, "");
  assert.match((await ask({ op: "list" })).text, /DLZDATA/);
  fs.writeFileSync(card.mounts, mounts);
  const get = ctx.getDataKey;
  try {
    ctx.getDataKey = (k) => k === "hw_rec";
    assert.match((await ask({ op: "list" })).text, /record/);
    ctx.getDataKey = get;
    ctx.DLZMOD_updateWrite.running = true;
    assert.match((await ask({ op: "preview" })).text, /transfer/);
    assert.ok(ctx.DLZMOD_updateWrite.running, "did not steal another transfer's lock");
  } finally {
    ctx.DLZMOD_updateWrite.running = false;
    ctx.getDataKey = get;
  }
  assert.deepStrictEqual(ls(card.presets), []);
  fs.rmSync(card.dir, { recursive: true });
  assert.deepStrictEqual((await ask({ op: "list" })).files, []);
  fs.mkdirSync(card.dir);
  for (let n = 0; n < 129; n++) fs.writeFileSync(path.join(card.dir, n + ".txt"), one);
  assert.match((await ask({ op: "list" })).text, /128/);
});

test("EQ import: reject folders, invalid UTF-8, oversize and links at either end", async () => {
  const card = eqCard();
  const ask = (file) => card.message({ op: "preview", file });
  fs.writeFileSync(path.join(card.dir, "bad.txt"), Buffer.from([0xff, 0xc0]));
  fs.writeFileSync(path.join(card.dir, "large.txt"), Buffer.alloc(65537));
  fs.writeFileSync(path.join(card.dir, "empty.txt"), "");
  fs.mkdirSync(path.join(card.dir, "dir.txt"));
  fs.writeFileSync(path.join(card.dir, "plot.csv"), "100,3");
  fs.writeFileSync(path.join(card.dir, "._Curve.txt"), "hidden");
  for (const file of ["bad.txt", "empty.txt", "dir.txt", "large.txt", "../Channels.txt", "plot.csv", "missing.txt"]) {
    assert.strictEqual((await ask(file)).ok, false, file);
  }
  const list = (await card.message({ op: "list" })).files;
  assert.deepStrictEqual(list.sort(), [card.file, "bad.txt", "empty.txt", "large.txt", "plot.csv"].sort());
  assert.match((await ask("plot.csv")).text, /parametric/);
  fs.mkdirSync(path.join(card.factory, "eq"), { recursive: true });
  fs.writeFileSync(path.join(card.factory, "eq", "CHANNEL.json"), "{}");
  assert.match((await ask(card.file)).nameError, /Factory/);
  if (process.platform !== "win32") {
    fs.symlinkSync(path.join(card.dir, card.file), path.join(card.dir, "link.txt"));
    assert.strictEqual((await ask("link.txt")).ok, false);
    fs.symlinkSync(card.dir, card.presets);
    const r = await card.message({ op: "preview", name: "Listen" });
    assert.strictEqual(r.ok, false, "no symlink in preset destination");
    fs.renameSync(card.dir, card.dir + "-real");
    fs.symlinkSync(card.dir + "-real", card.dir);
    assert.strictEqual((await ask(card.file)).ok, false);
  }
});

test("EQ import: preview and save native relative keys without applying, re-read from a fresh listing", async () => {
  for (const lite of [true, false]) {
    const p = eqCard();
    p.lite = lite;
    const view = await p.message({ op: "preview" });
    assert.ok(view.ok, view.text);
    assert.strictEqual(view.name, "Channel");
    assert.strictEqual(view.active, 2);
    assert.deepStrictEqual(view.filters, [{ freq: 120, gain: 2.5, q: 0.7 }, { freq: 3100, gain: -3, q: 1.2 }]);
    assert.ok(view.token && !view.conflict);
    assert.deepStrictEqual(ls(p.presets), [], "no preset on preview");
    const save = { op: "save", name: view.name, token: view.token };
    assert.match((await p.message(save)).text, /confirm/);
    assert.deepStrictEqual(ls(p.presets), []);
    save.filtersOnly = true;
    assert.match((await p.message({ ...save, name: "New name" })).text, /preview/);
    assert.strictEqual((await p.message({ ...save, target: "master" })).ok, false);
    assert.ok((await p.message(save)).ok);
    const written = await ctx.DLZMOD_eqRead(p.user, "Channel.json");
    assert.deepStrictEqual(JSON.parse(written), plain(parse(two).convert(true)));
    const backup = await ctx.DLZMOD_settingsFiles({ presets: p.presets }, []);
    assert.deepStrictEqual(plain(backup.map((e) => e.name)), ["presets/eq/Channel.json"]);
    fs.writeFileSync(path.join(p.dir, "Archive.json"), written);
    const restored = await p.message({ op: "preview", target: "master", file: "Archive.json" });
    assert.strictEqual(restored.active, 2);
    assert.ok((await p.message({ op: "save", file: "Archive.json", target: "master", token: restored.token })).ok);
    assert.deepStrictEqual(ls(p.user), ["Archive.json", "Channel.json"]);
    assert.strictEqual(fs.readFileSync(path.join(p.user, "Archive.json"), "utf8"), written);
    assert.deepStrictEqual(p.keys, {}, "no live keys updated on either model");
  }
});

test("EQ import: stale source and stale or unconfirmed destination cannot overwrite a preset", async () => {
  const p = eqCard();
  fs.mkdirSync(p.user, { recursive: true });
  const file = path.join(p.user, "CHANNEL.json");
  const before = JSON.stringify({ "b1.gain": 0 });
  fs.writeFileSync(file, before);
  const args = { op: "preview" };
  let view = await p.message(args);
  assert.ok(view.conflict);
  assert.strictEqual(view.existing, "CHANNEL");
  const save = () => p.message({ ...args, op: "save", token: view.token, replace: true, filtersOnly: true });
  assert.match((await p.message({ op: "save", token: view.token, filtersOnly: true })).text, /Replace/);
  assert.strictEqual(fs.readFileSync(file, "utf8"), before);
  fs.writeFileSync(path.join(p.dir, p.file), two.replace("2.5", "6.0"));
  assert.match((await save()).text, /preview/i);
  assert.strictEqual(fs.readFileSync(file, "utf8"), before);
  view = await p.message(args);
  fs.writeFileSync(file, '{"b1.gain":-3}');
  assert.match((await save()).text, /preview/i);
  assert.strictEqual(JSON.parse(fs.readFileSync(file, "utf8"))["b1.gain"], -3);
  view = await p.message(args);
  assert.ok((await save()).ok);
  assert.deepStrictEqual(ls(p.user), ["CHANNEL.json"]);
  assert.strictEqual(JSON.parse(fs.readFileSync(file, "utf8"))["b1.gain"], 6);
  args.name = "Renamed";
  view = await p.message(args);
  assert.ok(!view.conflict);
  assert.ok((await save()).ok);
  assert.deepStrictEqual(ls(p.user), ["CHANNEL.json", "Renamed.json"]);
  const invalid = await p.message({ ...args, name: "../Danger" });
  assert.ok(invalid.nameError && !invalid.token);
  assert.strictEqual((await p.message({ ...args, name: "../Danger", op: "save" })).ok, false);
});

test("EQ import: rename a long source and refuse concurrent stock EQ edits while publishing", async () => {
  const p = eqCard();
  const file = "x".repeat(85) + ".txt";
  fs.writeFileSync(path.join(p.dir, file), one);
  assert.match((await p.message({ op: "preview", file })).nameError, /Rename/);
  const view = await p.message({ op: "preview", file, name: "Short" });
  assert.ok(view.token);
  const full = path.join(p.user, "Short.json");
  fs.mkdirSync(p.user, { recursive: true });
  fs.writeFileSync(full, "new stock bytes");
  assert.throws(() => ctx.DLZMOD_eqCheckReplace({ before: "old stock bytes" }, full), /changed/);
  const edit = ctx.DLZMOD_cmdArgsRefusal;
  ctx.DLZMOD_eqPublishing = true;
  try {
    for (const cmd of ["PRESET_WRITE", "PRESET_RENAME", "PRESET_DELETE"]) {
      assert.match(edit(cmd, { type: "eq", name: "Short", newName: "A" }, true, []), /in progress/);
    }
    assert.strictEqual(edit("PRESET_READ", { type: "eq", name: "Short" }, true, []), "");
    assert.strictEqual(edit("PRESET_WRITE", { type: "gate" }, true, []), "");
  } finally {
    ctx.DLZMOD_eqPublishing = false;
  }
  assert.strictEqual(fs.readFileSync(full, "utf8"), "new stock bytes");
  assert.strictEqual(edit("PRESET_WRITE", { type: "eq" }, true, []), "");
});

test("EQ import: interrupted temp write and failed final recall leave the previous user preset intact", async () => {
  const p = eqCard();
  fs.mkdirSync(p.user, { recursive: true });
  const file = path.join(p.user, "Channel.json");
  fs.writeFileSync(file, '{"b1.gain":6}');
  const view = await p.message({ op: "preview" });
  const save = () => p.message({ op: "save", token: view.token, filtersOnly: true, replace: true });
  const write = ctx.DLZMOD_writeAll;
  const read = ctx.DLZMOD_eqRead;
  try {
    ctx.DLZMOD_writeAll = async (h) => {
      await h.write(Buffer.from("incomplete"));
      throw Error("Out of space");
    };
    assert.match((await save()).text, /space/);
    assert.strictEqual(fs.readFileSync(file, "utf8"), '{"b1.gain":6}');
    ctx.DLZMOD_writeAll = write;
    const sync = ctx.DLZMOD_syncDir;
    try {
      ctx.DLZMOD_syncDir = (dir, strict) => {
        if (strict) throw Error("Directory flush failed");
      };
      assert.match((await save()).text, /flush failed/);
      assert.strictEqual(fs.readFileSync(file, "utf8"), '{"b1.gain":6}');
    } finally {
      ctx.DLZMOD_syncDir = sync;
    }
    let reads = 0;
    ctx.DLZMOD_eqRead = async (dir, leaf) => {
      if (path.resolve(dir) === path.resolve(p.user) && leaf === "Channel.json" && ++reads === 3) return "bad";
      return read(dir, leaf);
    };
    const result = await save();
    assert.match(result.text, /verify/);
    assert.strictEqual(fs.readFileSync(file, "utf8"), '{"b1.gain":6}');
    assert.deepStrictEqual(ls(p.user), ["Channel.json"]);
  } finally {
    ctx.DLZMOD_writeAll = write;
    ctx.DLZMOD_eqRead = read;
  }
});

test("EQ import: headphones use only the confirmed named slot on both models, with trim preserved", async () => {
  for (const lite of [true, false]) {
    const p = eqCard();
    p.lite = lite;
    const target = "headphones";
    const preview = (jack, slot, name) => p.message({ op: "preview", target, jack, slot, name });
    const saves = [];
    for (let jack = 0; jack < (lite ? 2 : 4); jack++) {
      const active = "dlzmod.hp." + jack + ".live";
      p.keys[active] = "unchanged";
      for (let slot = 1; slot <= 4; slot++) {
        const name = "Test " + slot;
        const v = await preview(jack, slot, name);
        assert.ok(v.ok, v.text);
        assert.ok(!v.warning && !v.conflict);
        const save = { op: "save", target, jack, slot, name, token: v.token };
        assert.ok((await p.message(save)).ok);
        const id = "dlzmod.hp." + jack + "." + slot;
        const [savedName, values] = JSON.parse(p.keys[id]);
        assert.strictEqual(savedName, name);
        assert.deepStrictEqual(values.slice(0, 5), [1, -4, 120, 2.5, 0.7]);
        assert.ok(ctx.DLZMOD_hpSetting(id, p.keys[id]));
        assert.ok((await preview(jack, slot, name)).conflict);
        assert.strictEqual((await p.message(save)).ok, false);
        saves.push(id);
      }
      assert.strictEqual(p.keys[active], "unchanged");
      assert.match((await preview(jack, 4, "Test 1")).nameError, /slot 1/);
    }
    const long = await preview(0, 1, "A long name exceeding the limit");
    assert.ok(long.nameError && !long.token);
    assert.strictEqual((await preview(lite ? 2 : 4, 1, "Test")).ok, false);
    assert.strictEqual((await preview(0, 5, "Test")).ok, false);
    const v = await preview(0, 2, "Alternate");
    assert.strictEqual(v.existing, "Test 2");
    const slot = saves[1];
    const old = p.keys[slot];
    const save = { op: "save", target, slot: 2, jack: 0, name: "Alternate", token: v.token, replace: true };
    p.set = () => {};
    assert.match((await p.message(save)).text, /verified/);
    assert.strictEqual(p.keys[slot], old);
    p.set = (k, val) => (p.keys[k] = val);
    let disk = old, attempts = 0;
    p.save = async () => {
      disk = p.keys[slot];  // Simulate a completed rename followed by a failed sync.
      return ++attempts === 2;
    };
    assert.match((await p.message(save)).text, /busy or failed/);
    assert.strictEqual(disk, old);
    assert.strictEqual(attempts, 2);
    p.save = async () => false;
    assert.match((await p.message(save)).text, /uncertain/);
    assert.strictEqual(p.keys[slot], old);
    p.save = async () => {
      p.keys[slot] = "another editor";
      return false;
    };
    assert.strictEqual((await p.message(save)).ok, false);
    assert.strictEqual(p.keys[slot], "another editor");
    p.keys[slot] = old;
    p.save = async () => true;
    assert.ok((await p.message(save)).ok);
    assert.strictEqual(JSON.parse(p.keys[slot])[0], "Alternate");
    assert.strictEqual(p.keys["dlzmod.hp.0.live"], "unchanged");
    assert.deepStrictEqual(ls(p.presets), []);
  }
});

function eqBrowser() {
  const c = eqCard();
  pairIn("eq");
  ctx.DLZMOD_pairSet(true);
  const h = { host: HOST, origin: "http://" + HOST, cookie: cookie(pairOne()),
    "content-type": "application/octet-stream" };
  c.post = async (name, s, o = {}) => {
    const bytes = Buffer.from(s);
    const req = Object.assign(Readable.from([bytes], { objectMode: false }), {
      path: "/dlzmod-eq-upload", query: { name }, method: o.method || "POST",
      headers: { ...h, "content-length": String(bytes.length), ...o.headers },
    });
    const res = recRes();
    try {
      await ctx.DLZMOD_eqUpload(c.root, req, res, c.mounts);
      return await res.done;
    } finally {
      clearTimeout(ctx.DLZMOD_media().timer);
    }
  };
  return c;
}

test("EQ import: paired upload only to the card, bounded names, body and origin, no clobbering", async () => {
  const c = eqBrowser();
  for (const [status, opt] of [[405, { method: "GET" }], [403, { headers: { cookie: "" } }],
    [403, { headers: { origin: "http://unrelated.example" } }], [415, { headers: { "content-type": "text/plain" } }],
    [413, { headers: { "content-length": "-1" } }], [413, { headers: { "content-length": "65537" } }],
    [400, { headers: { "content-length": "65536" } }], [400, { headers: { "content-length": "10" } }]]) {
    assert.strictEqual((await c.post("Test.txt", one, opt)).status, status);
  }
  for (const name of [null, ["file.txt"], "folder/test.txt", "../a.json", "..\\evil.txt", "run.exe", "preset.csv"]) {
    assert.strictEqual((await c.post(name, one)).status, 400, String(name));
  }
  assert.strictEqual((await c.post("Text.txt", "not parametric")).status, 400);
  assert.strictEqual((await c.post("Text.txt", Buffer.from([0xff]))).status, 400);
  assert.deepStrictEqual(c.remounts, [], "invalid requests never start writing");
  assert.strictEqual((await c.post("Profile.txt", one)).status, 200);
  assert.match((await c.post("PROFILE.txt", two)).body, /exists/);
  assert.deepStrictEqual(ls(c.dir), ["Channel.txt", "Profile.txt"]);
  assert.strictEqual(fs.readFileSync(path.join(c.dir, "Profile.txt"), "utf8"), one);
  assert.ok((await c.message({ op: "preview", file: "Profile.txt" })).ok);
  assert.deepStrictEqual(ls(c.presets), [], "upload cannot save or apply");
  assert.deepStrictEqual(c.keys, {});
  assert.ok(!ctx.DLZMOD_updateWrite.running);
});

test("EQ import: production mount check refuses another disk and internal storage", async () => {
  const io = fs.promises;
  const read = io.readFile;
  const valid = () => ctx.DLZMOD_eqInputDir("/tmp/mnt/mmcblk8p2", "/proc/mounts");
  const real = ctx.DLZMOD_recReal;
  const files = {
    "/proc/mounts": "/dev/mmcblk8p2 /tmp/mnt/mmcblk8p2 vfat ro 0 0\n",
    "/sys/block/mmcblk8/device/type": "SD\n",
    "/sys/block/mmcblk8/mmcblk8p1/dev": "179:65\n",
    "/proc/self/mountinfo": "23 1 179:65 / / rw - ext4 /dev/mmcblk8p1 rw\n",
  };
  try {
    ctx.DLZMOD_recReal = () => true;
    io.readFile = async (p) => files[p];
    assert.strictEqual(await valid(), "/tmp/mnt/mmcblk8p2/EQ Presets");
    files["/sys/block/mmcblk8/device/type"] = "MMC\n";
    await assert.rejects(valid, /boot SD/);
    files["/sys/block/mmcblk8/device/type"] = "SD\n";
    files["/sys/block/mmcblk8/mmcblk8p1/dev"] = "179:1";
    await assert.rejects(valid, /boot SD/);
  } finally {
    ctx.DLZMOD_recReal = real;
    io.readFile = read;
  }
});

test("EQ import: staging preserves unrelated files and reports a failed flush after publication", async () => {
  const c = eqBrowser();
  const mine = path.join(c.dir, ".eq-upload.part");
  fs.writeFileSync(mine, "existing");
  const sync = ctx.DLZMOD_syncFile;
  try {
    ctx.DLZMOD_syncFile = async () => { throw Error("failed sync"); };
    assert.match((await c.post("Staged.txt", one)).body, /before retrying/);
    assert.strictEqual(fs.readFileSync(path.join(c.dir, "Staged.txt"), "utf8"), one);
    assert.strictEqual(fs.readFileSync(mine, "utf8"), "existing");
  } finally {
    ctx.DLZMOD_syncFile = sync;
  }
  const table = fs.readFileSync(c.mounts, "utf8");
  fs.writeFileSync(c.mounts, table.replace("mmcblk0p2", "mmcblk0p1"));
  assert.strictEqual((await c.post("Wrong.txt", one)).status, 400);
  assert.ok(!fs.existsSync(path.join(c.dir, "Wrong.txt")));
});

test("EQ import: upload rejects unmounted storage, loss of pairing, malformed bytes and disconnected writers", async () => {
  const c = eqBrowser();
  const original = ctx.DLZMOD_uploadPrepare;
  try {
    ctx.DLZMOD_uploadPrepare = async (...args) => {
      await original(...args);
      ctx.DLZMOD_pairSet(false);
    };
    assert.match((await c.post("Discard.txt", one)).body, /Pair/);
    assert.deepStrictEqual(ls(c.dir), [c.file]);
  } finally {
    ctx.DLZMOD_uploadPrepare = original;
  }
  const d = eqBrowser();
  const get = ctx.getDataKey;
  try {
    ctx.getDataKey = (k) => k === "hw_rec";
    assert.match((await d.post("Wait.txt", one)).body, /record/);
    ctx.getDataKey = get;
    fs.writeFileSync(d.mounts, "");
    assert.strictEqual((await d.post("Absent.txt", one)).status, 400);
    assert.deepStrictEqual(ls(d.dir), [d.file]);
    assert.strictEqual(d.remounts.length, 0);
  } finally {
    ctx.getDataKey = get;
  }
});
