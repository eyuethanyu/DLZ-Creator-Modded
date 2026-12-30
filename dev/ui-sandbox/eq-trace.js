// Opt-in on the PC only. shim.js puts this function into the sandbox page. Do not dump entire
// messages: presets and even unrelated commands can contain private settings.
'use strict';

function traceEq(net, data) {
  function report(stage, record) {
    try {
      const body = record && record.data && typeof record.data === 'object' ? record.data : record;
      const db = body && typeof body === 'object' ? body['b1.gain'] : undefined;
      const label = db === 0 || db === 6 || db === -3 ? db + ' dB' : db === undefined ? 'absent' : 'other';
      const flag = typeof record === 'boolean' ? String(record) : typeof record;
      console.info('[EQTest]', stage, flag, 'b1.gain', label);
    } catch (err) {
      console.warn('[EQTest] unreadable message');
    }
  }

  const cmd = net.cmd;
  const apply = data.apply;
  if (typeof cmd !== 'function' || typeof apply !== 'function') {
    console.warn('[EQTest] trace unavailable');
    return;
  }
  function observe(op, argsList) {
    const args = argsList[1];
    if ((op !== 'PRESET_WRITE' && op !== 'PRESET_READ') || !args || args.type !== 'eq') return;
    if (args.name !== 'EQTest') return console.info('[EQTest]', op, 'different name');
    report(op, args.data);
    // Only decorate an existing reply callback. Adding one would change the request.
    const index = argsList.findIndex((arg) => typeof arg === 'function');
    if (index < 2) return;
    const fn = argsList[index];
    argsList[index] = function (...values) {
      report(op + ' reply', values[0]);
      return fn.apply(this, values);
    };
  }
  net.cmd = function (...argsList) {
    try {
      observe(argsList[0], argsList);
    } catch (err) {
      console.warn('[EQTest] command trace unavailable');
    }
    return cmd.apply(this, argsList);
  };
  data.apply = function (prefix, values) {
    if (prefix === 'i.0.eq.') report('apply', values);
    return apply.apply(this, arguments);
  };
  console.info('[EQTest] tracing EQ commands and channel 1 recall');
}

// Read one fixed synthetic preset from this checkout's private copy. No file route in the sandbox.
function snapshot(repo, model) {
  const fs = require('fs');
  const path = require('path');
  if (model !== 'full' && model !== 'xs') throw Error('Choose full or xs.');
  function label(gain) {
    if (gain === 0 || gain === 6 || gain === -3) return gain + ' dB';
    return gain === undefined ? 'absent' : 'other';
  }
  let folder = repo;
  try {
    for (const part of ['dumps', model === 'full' ? 'sandbox-full' : 'sandbox', 'srv', 'presets', 'eq']) {
      folder = path.join(folder, part);
      if (!fs.lstatSync(folder).isDirectory()) return 'Refused non-directory or link';
    }
    const files = fs.readdirSync(folder).filter((f) => /^EQTest.*\.json$/i.test(f));
    if (files.length !== 1 || files[0] !== 'EQTest.json') {
      return files.length + ' matching files, check the name';
    }
    const file = path.join(folder, 'EQTest.json');
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536) return 'Refused link or oversized file';
    const preset = JSON.parse(fs.readFileSync(file, 'utf8'));
    const gain = preset && typeof preset === 'object' ? preset['b1.gain'] : undefined;
    return 'One EQTest.json, b1.gain ' + label(gain);
  } catch (err) {
    if (err.code === 'ENOENT') return 'Missing sandbox, EQ folder or test file';
    if (err instanceof SyntaxError) return 'Invalid JSON';
    return 'Could not read the test file';
  }
}

module.exports = { traceEq, snapshot };
if (require.main === module) console.log(snapshot(require('path').resolve(__dirname, '../..'), process.argv[2]));
