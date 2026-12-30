// Pure preview. Supply a bounded, decoded string from either source. No preset or live-state access.
function DLZMOD_eqImport(name, text, target) {
  if (!["channel", "master", "headphones"].includes(target)) throw Error("Unknown destination");
  if (typeof text !== "string" || text.length > 65536 || Buffer.byteLength(text) > 65536) {
    throw Error("Provide a file up to 64 KiB");
  }
  const leaf = DLZMOD_eqImportName(name);
  const input = text.replace(/^\uFEFF/, "");
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(input)) throw Error("Unexpected control character");
  const raw = /\.csv$/i.test(name) || /^(?:GraphicEQ\s*:|(?:\d+(?:\.\d+)?|freq\w*|hz)\s*[,;])/i.test(input.trim());
  if (raw) throw Error("Use Squiglink Equalizer parametric Export instead of CSV or GraphicEQ");
  if (/\.json$/i.test(name)) return DLZMOD_eqImportNative(leaf, input, target);
  if (!/\.txt$/i.test(name)) throw Error("Expected .txt or .json");
  const { bands, preamp, disabled } = DLZMOD_eqImportText(input);
  if (bands.length > 10) throw Error("Too many active bands. Re-export with Max Filters set to 10.");
  if (!bands.length) throw Error("No active filters");
  const converted = target === "headphones" ? DLZMOD_eqImportPhones(bands) : DLZMOD_eqImportFlat(bands);
  return DLZMOD_eqImportPreview(leaf, target, converted, preamp, bands, disabled);
}

function DLZMOD_eqImportName(name, rename = false) {
  if (typeof name !== "string" || !name.includes(".") || name.length > (rename ? 105 : 100) ||
      /[\\/:*?"<>|\x00-\x1F\x7F]/.test(name)) throw Error("Invalid filename");
  if (Buffer.from(name).toString("utf8") !== name) throw Error("Invalid filename encoding");
  const leaf = name.slice(0, name.lastIndexOf("."));
  if (Buffer.byteLength(name) > 255) throw Error("Filename is too long");
  if (!leaf || leaf.startsWith(".") || leaf.endsWith(".") || leaf.trim() !== leaf ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) throw Error("Invalid filename");
  return leaf;
}

function DLZMOD_eqImportBand(freq, gain, q, label) {
  if (!Number.isFinite(freq) || freq < 20 || freq > 20000) throw Error(label + ": frequency must be 20 to 20000 Hz");
  if (!Number.isFinite(gain) || Math.abs(gain) > 15) throw Error(label + ": gain must be -15 to +15 dB");
  if (!Number.isFinite(q) || q < 0.1 || q > 15) throw Error(label + ": Q must be 0.1 to 15");
  return { freq, gain, q };
}

function DLZMOD_eqImportText(text) {
  let preamp = null;
  const bands = [], disabled = [], ids = new Set();
  const num = "([+-]?(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+))";
  const trim = new RegExp("^Preamp:\\s*" + num + "\\s*dB$", "i");
  const peak = new RegExp("^PK\\s+Fc\\s+" + num + "\\s*Hz\\s+Gain\\s+" + num + "\\s*dB\\s+Q\\s+" + num + "$", "i");
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const at = "Line " + (index + 1);
    const pre = trim.exec(line);
    if (pre) {
      if (preamp !== null || !Number.isFinite(Number(pre[1]))) throw Error(at + ": invalid or duplicate preamp");
      preamp = Number(pre[1]);
      continue;
    }
    const entry = /^Filter\s+([1-9][0-9]{0,3}):\s*(ON|OFF)\s+(.+)$/i.exec(line);
    if (!entry) throw Error(at + ": expected Preamp or Filter");
    if (ids.has(entry[1])) throw Error(at + ": duplicate filter " + entry[1]);
    ids.add(entry[1]);
    const on = entry[2].toUpperCase() === "ON";
    if (!on) disabled.push(Number(entry[1]));
    // Squiglink pads a short curve with disabled, zero-frequency placeholder rows.
    if (!on && /^(None|PK\s+Fc\s+0(?:\.0+)?\s*Hz\s+Gain\s+[+-]?0(?:\.0+)?\s*dB\s+Q\s+0(?:\.0+)?)$/i.test(entry[3])) {
      continue;
    }
    const fields = peak.exec(entry[3]);
    if (!fields) throw Error(at + ": unsupported or malformed filter. Use PK (bell) with Fc, Gain and Q.");
    const band = DLZMOD_eqImportBand(Number(fields[1]), Number(fields[2]), Number(fields[3]), at);
    if (on) bands.push(band);
  }
  return { bands, preamp, disabled };
}

// A native preset is represented here only by the relative keys evidenced by the preset recall hook.
// Reject duplicates before JSON.parse would replace the first value, including escaped key aliases.
function DLZMOD_eqNativeRows(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    throw Error("Malformed native EQ JSON");
  }
  if (!obj || Array.isArray(obj) || typeof obj !== "object") throw Error("Expected a flat EQ object");
  const fields = Object.keys(obj);
  const labels = text.match(/"(?:[^"\\]|\\.){1,64}"\s*:/g) || [];
  if (labels.length !== fields.length) throw Error("Nested or duplicate fields");
  const rows = new Map();
  for (const key of fields) {
    const m = /^b([1-9]|10)\.(freq|gain|q|type|bypass|slope)$/.exec(key);
    if (!m) throw Error("Unknown EQ field. Use only band settings.");
    const index = Number(m[1]);
    if (!rows.has(index)) rows.set(index, {});
    rows.get(index)[m[2]] = obj[key];
  }
  if (!rows.size) throw Error("Missing bands");
  return rows;
}

function DLZMOD_eqImportNative(name, text, target) {
  if (target === "headphones") throw Error("Native EQ files require a channel or master destination");
  const rows = DLZMOD_eqNativeRows(text);
  const values = DLZMOD_eqImportFlat([]);
  const filters = [], disabled = [];
  for (const [index, row] of rows) {
    const key = "b" + index + ".";
    const band = DLZMOD_eqImportBand(row.freq, row.gain, row.q, key);
    if ("type" in row && row.type !== "bell") throw Error(key + "type: only bell is supported");
    if ("bypass" in row && ![0, 1].includes(row.bypass)) throw Error(key + "bypass must be 0 or 1");
    // The stock graph skips only zero gain. A bypass flag alone would still sound on recall.
    if (row.bypass && row.gain !== 0) throw Error(key + "bypass: flatten the disabled band to 0 dB first");
    if ("slope" in row && row.slope !== 12) throw Error(key + "slope must be 12");
    for (const [field, value] of Object.entries(row)) values[key + field] = value;
    if (row.bypass) disabled.push(index);
    else if (row.gain !== 0) filters.push(band);
  }
  return DLZMOD_eqImportPreview(name, target, values, null, filters, disabled);
}

function DLZMOD_eqImportFlat(bands) {
  const values = {};
  const defaults = [200, 1000, 5000, 10000, 50, 100, 400, 2000, 3200, 16000];
  for (const [i, freq] of defaults.entries()) {
    const b = bands[i] || { freq, gain: 0, q: 1 };
    const key = "b" + (i + 1) + ".";
    values[key + "freq"] = b.freq;
    values[key + "gain"] = b.gain;
    values[key + "q"] = b.q;
    values[key + "bypass"] = 0;
    values[key + "type"] = "bell";
    values[key + "slope"] = 12;
  }
  return values;
}

function DLZMOD_eqImportPhones(bands) {
  const v = [1, 0];  // Enable on explicit recall. Import itself never touches the live curve.
  const defaults = [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  for (const [i, freq] of defaults.entries()) {
    const b = bands[i] || { freq, gain: 0, q: 1 };
    if (Math.abs(b.gain) > 6) throw Error("Headphone filter " + (i + 1) + ": gain must be -6 to +6 dB");
    v.push(b.freq, b.gain, b.q);
  }
  return v;
}

function DLZMOD_eqImportPreview(name, target, values, preamp, filters, disabled) {
  const phones = target === "headphones";
  const includeTrim = phones && preamp !== null && preamp >= -30 && preamp <= 0;
  if (includeTrim) values[1] = preamp;
  const warning = preamp !== null && preamp !== 0 && !includeTrim
    ? "Cannot store this preamp. Omitting attenuation reduces headroom; boosts may clip. Confirm filters only." : "";
  const active = filters.length;
  return {
    name, target, preamp, active, disabled, warning, filters,
    convert(allowFiltersOnly = false) {
      if (warning && allowFiltersOnly !== true) throw Error("Please confirm filters only");
      return phones ? values.slice() : { ...values };
    },
  };
}
