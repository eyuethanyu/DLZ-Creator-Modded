// DLZ Creator Modded additions to Mackie's mixergraph-dlzlite.js (XS) and mixergraph.js (full-size),
// the audio graph dspserver runs in its QuickJS, appended by install/patch.py. Only function
// declarations: they are hoisted, so the patched lines above can call them. The file calls
// compileGraph(graph) itself, above this part, so what goes into the graph is patched in before that
// call (DLZMOD_rtaAnalyser too), never pushed here.

// The sound behind the EQ curve. The channel whose EQ page the mixer's screen shows (hub key
// dlzmod.rta, the codes in DLZMOD_rtaTap's callers; 0 = no EQ page open) is mixed into one mono
// buffer of the mod's own, before or after its complete EQ; at the end of
// the graph one band-pass (DLZMOD_rtaAnalyser) and one meter per half octave report it as the VU group
// "dlzmod.rta". The taps only read the channel's buffer and write the mod's own, each in a nested
// list (flattenGraph keeps the current buffer of the list around it), so Mackie's audio path stays
// as it is. With Spectrum off or no EQ page open the taps and the band-passes are bypassed.

// the bands' centres in Hz; app-mod/dlzmod.js has the same list (DLZMOD_rtaFreqs)
function DLZMOD_rtaFreqs() {
  return [22.4, 31.5, 45, 63, 90, 125, 180, 250, 355, 500, 710, 1000, 1400, 2000, 2800, 4000, 5600, 8000, 11200, 16000]
}

// the mono buffer the open EQ page's channel is mixed into, made on first use (the first use is the
// Clear at the start of each cycle, before any tap)
function DLZMOD_rtaBuf() {
  if (!globalThis.DLZMOD_rtaBuffer) globalThis.DLZMOD_rtaBuffer = createBuffer('dlzmodRta')
  return globalThis.DLZMOD_rtaBuffer
}

// the channels' dlzmod.rta values; app-mod/dlzmod.js has the same numbers (DLZMOD_rtaCode). The XS's
// channels come first, the full-size's mics 3 and 4 and player 3 after them
function DLZMOD_rtaMicCode(i) {
  return i < 2 ? 1 + i : 7 + i
}

function DLZMOD_rtaPlayerCode(i) {
  return i < 2 ? 3 + i : 9 + i
}

// the meters, for configureVU
function DLZMOD_rtaMeters() {
  return stringRange(DLZMOD_rtaFreqs().length, 'dlzmodRta#')
}

// The post tap sits after the dynamics input meter. Pair each side with its pre tap at graph
// construction time, before compileGraph. Only the hub code changes at run time.
function DLZMOD_rtaTap(code, bufs) {
  if (!globalThis.DLZMOD_rtaPairs) globalThis.DLZMOD_rtaPairs = new Map()
  return bufs.map(src => {
    const post = {
      type: 'GainWithLinMixTo',
      src,
      gain: bufs.length > 1 ? -6 : 0,
      bypass: `@dlzmod.rta != ${code}`,
      dest: DLZMOD_rtaBuf(),
    }
    globalThis.DLZMOD_rtaPairs.set(post, {...post, bypass: `@dlzmod.rta != ${code + 16}`})
    return post
  })
}

// Follow flattenGraph's buffer scope. Only a buffer read by a post tap gets a pre tap, so the
// master's extra mix-minus EQs never feed the analyser. The first EQ block includes the HPF
// wherever it occurs in the chain. A nested list leaves the surrounding current buffer alone.
function DLZMOD_rtaPre(graph) {
  const pairs = globalThis.DLZMOD_rtaPairs
  const sources = new Set([...pairs.keys()].map(tap => tap.src))
  const first = new Map()
  function visit(list, current) {
    list.forEach((item, i) => {
      if (Array.isArray(item)) return visit(item, current)
      if (!item.type || sources.has(item)) {
        current = item
        return
      }
      if (item.type === 'EqBand' && String(item.freq).includes('.eq.')) {
        const buf = item.buf || current
        if (sources.has(buf) && !first.has(buf)) first.set(buf, {list, i})
      }
      const pre = pairs.get(item)
      if (!pre) return
      const at = first.get(item.src)
      if (at) at.list[at.i] = [pre, at.list[at.i]]
      first.delete(item.src)
    })
  }
  visit(graph, null)
  pairs.clear()
}

// per band a half octave wide band-pass and a meter, each on a copy of the tapped buffer. The band-pass
// is a high-pass a quarter octave below the centre and a low-pass a quarter octave above (EqBand's T_HP
// and T_LP, as Mackie's telephone effect uses them), not EqBand's own T_BP: Mackie never uses that,
// and with it every band read silence on the mixer, with the tap's channel at -10 dB [device].
function DLZMOD_rtaAnalyser() {
  let band = createBuffer('dlzmodRtaBand')
  let meters = DLZMOD_rtaMeters()
  return [band, ...DLZMOD_rtaFreqs().map((f, k) => [
    {type: 'CopyFrom', src: DLZMOD_rtaBuf()},
    {type: 'EqBand', bypass: `!@dlzmod.rta`, kind: T_HP, freq: f / 2 ** 0.25, q: 0.707, gain: 0.0},
    {type: 'EqBand', bypass: `!@dlzmod.rta`, kind: T_LP, freq: Math.min(20000, f * 2 ** 0.25), q: 0.707, gain: 0.0},
    {type: 'MaxMeter', vu: meters[k], threshold: VU_THRESHOLD},
  ])]
}

// Robot voice on the pads: stock's Robot choice (fx.voice.mode T_ROBOT, the size as fx.voice.ch.pitch)
// only shifted the pitch. The mod adds a comb filter on the shifted voice, a short FeedbackDelay
// mixed back onto it, so the voice rings, metallic, and stays intelligible (notes/mod.md, "Robot
// voice on the pads"). Per size: the pitch the server sets, the delay (a shorter one rings higher)
// and a feedback that gives each the same ~180 ms ring (fb = 10^(-3 ms / 180)), well below the
// block's 1, so the loop always dies out.
function DLZMOD_robotSizes() {
  return [
    {name: 'Small', pitch: 7, ms: 5, feedback: 0.82},
    {name: 'Medium', pitch: 2, ms: 8, feedback: 0.74},
    {name: 'Large', pitch: -6, ms: 12, feedback: 0.63},
  ]
}

// the trim in dB for a feedback, on the voice and the echo alike: voice + echo raise white noise by
// 1 + 1 / (1 - fb^2) in power, a voice about as much; the trim takes that off and 3 dB more, so the
// robot sits a little under the dry voice and a tone right on the ring at most ~7 dB over it. No
// block of this chain can cap a level itself.
function DLZMOD_robotTrim(feedback) {
  return Math.round((-10 * Math.log10(1 + 1 / (1 - feedback * feedback)) - 3) * 10) / 10
}

// a value per size in a binding, by the pitch the server set: > 4 Small, < -2 Large, else Medium
function DLZMOD_robotBySize(values) {
  return `(@fx.voice.ch.pitch > 4 ? ${values[0]} : @fx.voice.ch.pitch < -2 ? ${values[2]} : ${values[1]})`
}

// the echo's buffer, the mod's own, made on first use (one for all mics: each mic's blocks fill it
// before they read it)
function DLZMOD_robotBuf() {
  if (!globalThis.DLZMOD_robotBuffer) globalThis.DLZMOD_robotBuffer = createBuffer('dlzmodRobot')
  return globalThis.DLZMOD_robotBuffer
}

// mic i's robot, right after Mackie's voice effect has put the shifted voice into workBuf: the echo
// alone (FeedbackDelay outputs only the delayed signal [static]) is made on the mod's buffer and
// added to the trimmed voice. Off, the delay is fed silence with no feedback; its time follows the
// pitch anyway, as a new time silences its echo for ~88 ms [static] and so does that while it is
// silent, not at the start of a robot. The echo is added at -200 dB, as in Mackie's own delay effect. Never bypassed, so no old echo is left in the line. Around the comb, in robot
// mode only: a high-pass at 150 Hz before it, so low rumble does not set off the ring (Large's rings
// at 83 Hz), and a -6 dB high shelf at 3.5 kHz after it for a softer top, chosen by ear (notes/mod.md).
// Both only cut, so the trim still bounds the level. A nested list: flattenGraph keeps the current
// buffer of the list around it
function DLZMOD_robotVoice(i) {
  let on = `@fx.ch == ${i} && @fx.voice.enabled && @fx.voice.mode == ${T_ROBOT}`
  let sizes = DLZMOD_robotSizes()
  let trim = DLZMOD_robotBySize(sizes.map(s => DLZMOD_robotTrim(s.feedback)))
  return [
    workBuf,
    {type: 'EqBand', bypass: `!(${on})`, kind: T_HP, freq: 150, q: 0.707, gain: 0.0},
    DLZMOD_robotBuf(),
    {type: 'DCFilter', src: `(${on}) ? workBuf : zero`},
    {
      type: 'FeedbackDelay',
      time: DLZMOD_robotBySize(sizes.map(s => s.ms)),
      feedback: `!(${on}) ? 0.0 : ${DLZMOD_robotBySize(sizes.map(s => s.feedback))}`,
    },
    workBuf,
    {type: 'Gain', gain: `!(${on}) ? 0.0 : ${trim}`},
    {type: 'GainWithLinMixTo', src: DLZMOD_robotBuf(), gain: `!(${on}) ? -200 : ${trim}`, dest: workBuf},
    {type: 'EqBand', bypass: `!(${on})`, kind: T_HIGHSHELF, freq: 3500, q: 0.707, gain: -6.0},
  ]
}

// a headphone's computer send (a.N.send2usb) on the USB pair chosen for it (a.N.dlzmodUsb: 0 = USB
// 3/4 .. 3 = 9/10; anything else counts as the default, headphone N's own pair N). ch 0 left, 1 right;
// the index into the graph's usbOuts. Outside "record to computer" (the send's other condition)
// Mackie's strips write silence on these slots earlier in each cycle, so a pair no send uses is
// silent. Two sends on one pair would overwrite each other: the server keeps the pairs apart
// (dlzmod-server-headphone-usb.js). app-mod/dlzmod-audio.js names the pairs (DLZMOD_hpUsbName)
function DLZMOD_hpUsbOut(hp, ch, pair) {
  return 2 + 2 * ([0, 1, 2, 3].includes(pair) ? pair : hp) + ch
}

// Ducking (the pad editor's Ducking page, app-mod/dlzmod.js DLZMOD_duck*). Stock, mic 1 is the
// trigger (an AutoDuckSource on its own buffer) and the rest is ducked. dspserver's AutoDuckSource
// writes its group's flag (level above the threshold or not) on every cycle, so a second source in
// the group would overwrite the first [static]: instead every trigger mic is mixed into one buffer of
// the mod's own, cleared each cycle, and one AutoDuckSource after the mics reads that. A mic ducked
// by it (one that is not a trigger) runs before that source and so follows the cycle before, a few
// samples. The keys are global settings (dlzmod-server.js DLZMOD_duckDefaults); their stock values
// give stock's ducking: mic 1 the trigger, -25 dB, everything else ducked by -15 dB at stock's speed.

// the buffer the trigger mics are mixed into, made on first use (the Clear at the start of each cycle)
function DLZMOD_duckBuf() {
  if (!globalThis.DLZMOD_duckBuffer) globalThis.DLZMOD_duckBuffer = createBuffer('dlzmodDuckKey')
  return globalThis.DLZMOD_duckBuffer
}

// mic i into the trigger buffer, where stock's AutoDuckSource sat (after the fader and auto mix)
function DLZMOD_duckTap(i) {
  return {
    type: 'GainWithLinMixTo',
    src: workBuf,
    gain: 0,
    bypass: `!@autoDucking || !@dlzmod.duck.src.${i}`,
    dest: DLZMOD_duckBuf(),
  }
}

// the one trigger, after all mics
function DLZMOD_duckSource() {
  return [DLZMOD_duckBuf(), {
    type: 'AutoDuckSource',
    enable: `@autoDucking`,
    threshold: `DLZMOD_duckThreshold(@dlzmod.duck.threshold)`,
  }]
}

// the slider values (0..1) in dB; app-mod/dlzmod.js shows the same (DLZMOD_duckDb). Depth -30..-5 dB
// (0.6 = stock's -15), threshold -45..-5 dB (0.5 = stock's -25). A value from elsewhere (a browser)
// is held to 0..1, and one that is not a number counts as stock's
function DLZMOD_duckUnit(v, stock) {
  v = Number(v)
  return isFinite(v) ? Math.min(1, Math.max(0, v)) : stock
}

function DLZMOD_duckDepth(v) {
  return -30 + 25 * DLZMOD_duckUnit(v, 0.6)
}

function DLZMOD_duckThreshold(v) {
  return -45 + 40 * DLZMOD_duckUnit(v, 0.5)
}

// attack, release, hold (what: 0, 1, 2) in ms for speed 0 slow, 1 stock, 2 fast; stock = the value
// Mackie gives that block (mics 500, 500, 250; the others the plugin's 1000, 1000, 1000). A hub value
// may be a string or null: compared as == does, so null is not 0 (though Number(null) is)
function DLZMOD_duckTime(speed, what, stock) {
  if (speed !== null && Number(speed) === 0) return [1000, 2000, 1500][what]
  if (Number(speed) === 2) return [50, 250, 250][what]
  return stock
}

// a ducked strip's AutoDuck: key = its hub prefix ('p.0', 's'), ms = stock's attack, release, hold;
// a mic is never ducked while it is a trigger itself (stock: mic 1)
function DLZMOD_duck(key, ms, mic) {
  const notSrc = mic === undefined ? '' : ` && !@dlzmod.duck.src.${mic}`
  return {
    type: 'AutoDuck',
    enable: `@autoDucking && @dlzmod.duck.on.${key}${notSrc}`,
    atten: `DLZMOD_duckDepth(@dlzmod.duck.depth)`,
    attack: `DLZMOD_duckTime(@dlzmod.duck.speed, 0, ${ms[0]})`,
    release: `DLZMOD_duckTime(@dlzmod.duck.speed, 1, ${ms[1]})`,
    hold: `DLZMOD_duckTime(@dlzmod.duck.speed, 2, ${ms[2]})`,
  }
}

// Any source on any stereo strip (the Setup page's source list, app-mod/dlzmod.js DLZMOD_src*).
// Stock, each strip has 2 or 3 sources of its own (playerInSource, virtualInSource, by its src key),
// and the mix-minus and intercom rules test those src values strip by strip. Both models have the same
// 7 stereo sources, so the mod gives every strip all of them: the key <strip>.dlzmodSrc holds a pool
// id (DLZMOD_srcPool) and -1, its default, means "as Mackie's src key says". The screen sets src for a
// choice stock has on that strip and dlzmodSrc only for one it has not, so stock's graph (after an
// undo of the mod) or an older snapshot still finds a valid stock src. Mackie's rules are rewritten on
// the kind of the source, not the strip: what stock does for its Bluetooth strip is done for any
// strip on Bluetooth, the same for USB and NDI. tests/graph-check.js checks that every rewritten
// expression gives stock's value for every stock choice, and the same as the stock strip with that
// source for every other.

// the 7 sources, [left, right] each; app-mod/dlzmod.js lists them in the same order (DLZMOD_srcIds):
// the first line input (XS 3/4, full-size 5/6), the second (5/6, 7/8), USB 1/2, USB 3/4, the media
// player, Bluetooth, NDI. Two strips on one source both get it. Made once: the buffers are fixed
function DLZMOD_srcPool() {
  if (!globalThis.DLZMOD_srcPoolList) {
    globalThis.DLZMOD_srcPoolList = [lineIn[0], lineIn[1], usbIn[0], usbIn[1], [mediaPlayer, mediaPlayerR], btIn, [ndiL, ndiR]]
  }
  return globalThis.DLZMOD_srcPoolList
}

// The media player and the NDI receiver fill their buffers during the cycle (cleared at its start),
// the line, USB and Bluetooth inputs are there from its start. A strip that reads its input before
// that block has run (the pads on both models, the XS's players for NDI) would get silence: it reads
// a copy of the cycle before instead, made at the end of each cycle (DLZMOD_srcHold), a few ms later.
// Which reader needs it is decided while the graph is built, by the blocks pushed so far
function DLZMOD_srcHeldBufs() {
  if (!globalThis.DLZMOD_srcHeldBuffers) {
    globalThis.DLZMOD_srcHeldBuffers = createBuffer(['dlzmodHeldMediaL', 'dlzmodHeldMediaR', 'dlzmodHeldNdiL', 'dlzmodHeldNdiR'])
  }
  return globalThis.DLZMOD_srcHeldBuffers
}

// the copies, at the end of the graph (after every block of Mackie's)
function DLZMOD_srcHold() {
  let h = DLZMOD_srcHeldBufs()
  return [[mediaPlayer, mediaPlayerR, ndiL, ndiR].map((b, n) => [h[n], {type: 'CopyFrom', src: b}])]
}

// while the graph is built: what a reader pushed now must take from the copies (1: the media player,
// 2: NDI), as their blocks are not in the graph yet
function DLZMOD_srcHeldNow() {
  let has = (g, type) => g.some(x => Array.isArray(x) ? has(x, type) : !!x && x.type === type)
  return (has(graph, 'StereoPlayer') ? 0 : 1) | (has(graph, 'NDIInputStereo') ? 0 : 2)
}

// a source's kind: '' a local one (line inputs, the media player), 'b' Bluetooth, 'u' USB, 'n' NDI,
// as the letters of Mackie's intercom keys (ctrl.intercom.<dest>.<src>.enable)
function DLZMOD_srcKind(id) {
  return ['', '', 'u', 'u', '', 'b', 'n'][id] || ''
}

// the stereo strips this model has: [virt, i], players then virtual channels (the XS's)
function DLZMOD_srcStrips() {
  let s = []
  for (let i = 0; i < NPL; i++) s.push([0, i])
  if (typeof NVIRT !== 'undefined') for (let i = 0; i < NVIRT; i++) s.push([1, i])
  return s
}

// at run time: the strip's pool id, from the mod's key when it holds one, else from Mackie's src
// through the strip's own stock table (an unknown src counts as its first source, as 0)
function DLZMOD_src(virt, i, src, mod) {
  let pool = DLZMOD_srcPool()
  mod = Number(mod)
  if (mod >= 0 && mod < pool.length) return Math.floor(mod)
  let row = (virt ? virtualInSource : playerInSource)[i] || []
  let entry = row[src] || row[0]
  let k = entry ? pool.findIndex(p => p[0] === entry[0]) : -1
  return k < 0 ? 0 : k
}

// the expression for a strip's pool id (its two keys)
function DLZMOD_srcExpr(virt, i) {
  let p = (virt ? 'v.' : 'p.') + i
  return `DLZMOD_src(${virt}, ${i}, @${p}.src, @${p}.dlzmodSrc)`
}

// the strip's input buffer (ch 'L' or 'R'): silence on Bluetooth while nothing is connected, as stock
// for its Bluetooth strip
function DLZMOD_srcBufExpr(virt, i, ch) {
  return `DLZMOD_srcBuf(${DLZMOD_srcExpr(virt, i)}, ${ch === 'L' ? 0 : 1}, @btStatus, ${DLZMOD_srcHeldNow()})`
}

// held: DLZMOD_srcHeldNow() where the reader sits
function DLZMOD_srcBuf(id, side, bt, held) {
  if (DLZMOD_srcKind(id) === 'b' && bt !== null && Number(bt) === 0) return zero
  let b = DLZMOD_srcPool()[id], h = DLZMOD_srcHeldBufs()
  if (b[0] === mediaPlayer && (held & 1)) return h[side]
  if (b[0] === ndiL && (held & 2)) return h[2 + side]
  return b[side]
}

// Mackie's global mix-minus flags (btMixMinus, usbMixMinus, ndiMixMinus): some strip on a source of
// that kind with its mix-minus on. In parentheses, as the graph puts them inside other expressions
function DLZMOD_mixMinusExpr(kind) {
  return '(' + DLZMOD_srcStrips().map(([v, i]) =>
    `DLZMOD_srcIs('${kind}', ${DLZMOD_srcExpr(v, i)}, @${v ? 'v' : 'p'}.${i}.mixminus)`)
    .concat(`DLZMOD_srcIs('${kind}', ${DLZMOD_padSrcExpr()}, @s.mixminus)`).join(' || ') + ')'
}

// the NDI receiver runs while some strip is on NDI, the pads' source included
function DLZMOD_srcAnyExpr(kind) {
  return '(' + DLZMOD_srcStrips().map(([v, i]) => `DLZMOD_srcIs('${kind}', ${DLZMOD_srcExpr(v, i)}, 1)`)
    .concat(`DLZMOD_srcIs('${kind}', ${DLZMOD_padSrcExpr()}, 1)`).join(' || ') + ')'
}

function DLZMOD_srcIs(kind, id, on) {
  return DLZMOD_srcKind(id) === kind && !!on
}

// a strip's send muted: what = 'b', 'u', 'n' (the Bluetooth, USB, NDI out), 'm' the main mix, 'fx'
// the reverb and delay sends, 'aux' headphone auxIdx's mix
function DLZMOD_muteExpr(what, virt, i, auxIdx) {
  let p = `@${virt ? 'v' : 'p'}.${i}.`, s = DLZMOD_srcExpr(virt, i)
  let ic = (d, x) => `@ctrl.intercom.${d}.${x}.enable`
  let mm = `${p}mixminus`, own = `${ic('b', 'b')}, ${ic('u', 'u')}, ${ic('n', 'n')}`
  if (what === 'm') return `DLZMOD_muteMain(${s}, ${own})`
  if (what === 'fx') return `DLZMOD_muteFx(${s}, ${mm}, ${own})`
  if (what === 'aux') {
    let d = auxIdx + 1, full = typeof NVIRT === 'undefined' ? 1 : 0
    return `DLZMOD_muteAux(${s}, ${full}, ${ic(d, d)}, ${ic(d, 'b')}, ${ic(d, 'u')}, ${ic(d, 'n')}, `
      + `@a.${auxIdx}.auxMixMode, ${p}aux.${auxIdx}.mute)`
  }
  return `DLZMOD_muteOut('${what}', ${s}, ${mm}, ${ic(what, what)}, ${ic(what, 'b')}, ${ic(what, 'u')}, ${ic(what, 'n')})`
}

// the Bluetooth, USB or NDI out (x): normally only a strip on that same out's source with its
// mix-minus on is kept out (the caller does not hear themselves); in intercom mode for that out
// (xx) it hears its own source unless mix-minus is on, the other remote sources it is given (xb, xu,
// xn), and nothing local
function DLZMOD_muteOut(x, id, mm, xx, xb, xu, xn) {
  let k = DLZMOD_srcKind(id)
  if (!xx) return k === x && !!mm
  if (k === x) return !!mm
  return k ? !{b: xb, u: xu, n: xn}[k] : true
}

// the main mix: a remote source is off it while its own out is in intercom mode
function DLZMOD_muteMain(id, bb, uu, nn) {
  let k = DLZMOD_srcKind(id)
  return !!k && !!{b: bb, u: uu, n: nn}[k]
}

// the reverb and delay sends: a remote source, while its out is in intercom mode or its mix-minus is on
function DLZMOD_muteFx(id, mm, bb, uu, nn) {
  let k = DLZMOD_srcKind(id)
  return !!k && (!!{b: bb, u: uu, n: nn}[k] || !!mm)
}

// a headphone's own mix: in intercom mode (dd) it hears the remote sources it is given (db, du, dn).
// Local ones: the XS mutes them there, the full-size does not, and the full-size's NDI strip neither
// (each model's stock rule, kept); otherwise stock's own mute of the strip in that mix
function DLZMOD_muteAux(id, full, dd, db, du, dn, mode, auxMute) {
  if (!dd) return (mode === null || Number(mode) !== 0) && !!auxMute
  let k = DLZMOD_srcKind(id)
  if (full && (k === '' || k === 'n')) return false
  return k ? !{b: db, u: du, n: dn}[k] : true
}

// The pads channel (samples, 's'): its pads, plus one of the 7 sources when s.dlzmodSrc holds a
// pool id (-1, its default: the pads only). With s.dlzmodPads off (Keep Pads, on by default) the
// source plays alone, the pads silenced, except while the censor bleep runs (Bleep.sample.mute, the
// 1 kHz censorBleep: both play on the pads' buffer), so a bleep is still heard. Mixed in right after
// the pads, before the channel's EQ, so the source shares their processing, fader, sends and ducking;
// through a DC filter of its own (as every stereo strip's input), at the channel's own trim (s.trim, a
// key the mod adds: stock's pads channel has none), and muted while the censor bleep runs (which
// silences the other pads and mutes every other strip). Its sends follow the source's kind
// (DLZMOD_padMuteExpr), with a mix-minus of its own (s.mixminus); the NDI receiver runs for it too.

// the source's buffers, made once
function DLZMOD_padSrcBufs() {
  if (!globalThis.DLZMOD_padSrcBuffers) globalThis.DLZMOD_padSrcBuffers = createBuffer(['dlzmodPadSrcL', 'dlzmodPadSrcR'])
  return globalThis.DLZMOD_padSrcBuffers
}

// at run time: the pads' source buffer, silence while it holds none
function DLZMOD_padSrcIn(mod, side, bt, held) {
  let id = DLZMOD_padSrcId(mod)
  return id < 0 ? zero : DLZMOD_srcBuf(id, side, bt, held)
}

// the pads' pool id: their source, -1 for none (the kind of none is a local one: stock's rules)
function DLZMOD_padSrcId(mod) {
  mod = Number(mod)
  return mod >= 0 && mod < DLZMOD_srcPool().length ? Math.floor(mod) : -1
}

function DLZMOD_padSrcExpr() {
  return `DLZMOD_padSrcId(@s.dlzmodSrc)`
}

// a send of the pads channel muted, as a stereo strip's by the kind of its source (DLZMOD_muteExpr),
// mix-minus on s.mixminus; with no source or a local one each rule gives stock's pads channel (its
// outs off in their own intercom mode, the headphones' intercom off). Mix-minus keeps the whole
// channel, pads too, out of the caller's return
function DLZMOD_padMuteExpr(what, auxIdx) {
  let s = DLZMOD_padSrcExpr(), ic = (d, x) => `@ctrl.intercom.${d}.${x}.enable`
  let own = `${ic('b', 'b')}, ${ic('u', 'u')}, ${ic('n', 'n')}`
  if (what === 'm') return `DLZMOD_muteMain(${s}, ${own})`
  if (what === 'fx') return `DLZMOD_muteFx(${s}, @s.mixminus, ${own})`
  if (what === 'aux') {
    let d = auxIdx + 1, full = typeof NVIRT === 'undefined' ? 1 : 0
    return `DLZMOD_muteAuxPads(${s}, ${full}, ${ic(d, d)}, ${ic(d, 'b')}, ${ic(d, 'u')}, ${ic(d, 'n')}, `
      + `@a.${auxIdx}.auxMixMode, @s.aux.${auxIdx}.mute)`
  }
  return `DLZMOD_muteOut('${what}', ${s}, @s.mixminus, ${ic(what, what)}, ${ic(what, 'b')}, ${ic(what, 'u')}, ${ic(what, 'n')})`
}

// a headphone's intercom mix and the pads channel: the pads and a local source off (stock's pads
// rule on both models), a remote source as a stereo strip on it (DLZMOD_muteAux)
function DLZMOD_muteAuxPads(id, full, dd, db, du, dn, mode, auxMute) {
  if (!dd) return (mode === null || Number(mode) !== 0) && !!auxMute
  if (DLZMOD_srcKind(id) === '') return true
  return DLZMOD_muteAux(id, full, dd, db, du, dn, mode, auxMute)
}

// the pads channel as it is right after its source is mixed in (and the pads silenced by Keep Pads),
// before any processing: what its track records with "record unprocessed" (settings.rec.bypassProc),
// where stock's reads the pads' own buffers (sampleL/R) and so would miss the source; the stereo
// strips' own copy (origSrc) is after their input and trim too
function DLZMOD_padRawBufs() {
  if (!globalThis.DLZMOD_padRawBuffers) globalThis.DLZMOD_padRawBuffers = createBuffer(['dlzmodPadRawL', 'dlzmodPadRawR'])
  return globalThis.DLZMOD_padRawBuffers
}

// at run time: the pads silenced (a source set, Keep Pads off, no bleep)
function DLZMOD_padsOff(mod, keep, bleep, tone) {
  return DLZMOD_padSrcId(mod) >= 0 && !keep && !bleep && !tone
}

// the pads' source level after its trim, as the VU group smp.gain: app.js shows a channel's "gain"
// group on the Setup page's trim meter, and stock's pads have none
function DLZMOD_padSrcMeters() {
  return ['vuSmpGainL', 'vuSmpGainR']
}

// the pads' source on one side (ch 'L' or 'R'), mixed into the channel's buffer; a list of its own
function DLZMOD_padSrc(ch) {
  let side = ch === 'L' ? 0 : 1, buf = DLZMOD_padSrcBufs()[side]
  // the list starts on the channel's buffer (its parent's current one): the gate works on that
  return [
    {
      type: 'Gain',
      gain: 0,
      mute: `DLZMOD_padsOff(@s.dlzmodSrc, @s.dlzmodPads, @Bleep.sample.mute, @censorBleep)`,
    },
    buf,
    {type: 'DCFilter', src: `DLZMOD_padSrcIn(@s.dlzmodSrc, ${side}, @btStatus, ${DLZMOD_srcHeldNow()})`},
    {type: 'Gain', gain: `@s.trim`},
    {type: 'MaxMeter', vu: DLZMOD_padSrcMeters()[side], threshold: VU_THRESHOLD},
    {
      type: 'GainWithLinMixTo',
      src: buf,
      gain: 0,
      bypass: `DLZMOD_padSrcId(@s.dlzmodSrc) < 0`,
      mute: `@Bleep.sample.mute`,
      dest: side ? workBufR : workBuf,
    },
    DLZMOD_padRawBufs()[side],
    {type: 'CopyFrom', src: side ? workBufR : workBuf},
  ]
}

// The limiter on the main out: a compressor at ratio 20 with a 1 ms attack on the master out's own
// buffers (masterOuts, right after Mackie copies the mix into them), so only the speakers' out is
// limited (headphones, USB, NDI and recordings take the mix before that). Stereo linked (one detector
// for both sides). Its settings are hub keys of the mod's own (dlzmod.lim.*, in dB and ms like
// Mackie's; DLZMOD_keys in app-mod/dlzmod.js has their defaults: off (bypass 1), ceiling -1 dB).
// A binding applies only once all of its keys have a value, until then the block keeps its own
// default (thresh -20 dB, ratio 1): the ratio needs both keys, so with any of them missing the
// block keeps ratio 1 and does nothing, never limiting at -20 dB (a threshold above 0 dB, which the
// screen never sends, also means off).

// the meters around it, as the VU group dlzmod.lim: in, gain reduction, out; two meters of one name
// (left and right) give the louder side, as Mackie's vuMasterDynIn
function DLZMOD_limMeters() {
  return ['dlzmodLimIn', 'dlzmodLimGr', 'dlzmodLimOut']
}

function DLZMOD_limiter(outs) {
  return [
    outs[0], {type: 'MaxMeter', vu: 'dlzmodLimIn', threshold: VU_THRESHOLD},
    outs[1], {type: 'MaxMeter', vu: 'dlzmodLimIn', threshold: VU_THRESHOLD},
    outs[0],
    {
      type: 'Compressor',
      bypass: `@dlzmod.lim.bypass`,
      thresh: `@dlzmod.lim.thresh`,
      ratio: `(@dlzmod.lim.bypass || @dlzmod.lim.thresh > 0) ? 1 : 20`,
      attack: 1,
      release: `@dlzmod.lim.release`,
      knee: 0,
      vu: 'dlzmodLimGr',
      right: outs[1],
    },
    outs[0], {type: 'MaxMeter', vu: 'dlzmodLimOut', threshold: VU_THRESHOLD},
    outs[1], {type: 'MaxMeter', vu: 'dlzmodLimOut', threshold: VU_THRESHOLD},
  ]
}

// A physical headphone's left and right converters have their own TDM slots. Identify the jack
// from the mod's Hear Solo copy in the headphone loop, before adding any blocks. The XS uses two
// pairs, the full-size four (its master is on cout). Require an exact match on both sides so a
// graph revision cannot send the filters to a shared work buffer or a digital output.
function DLZMOD_hpFinish(list, outs) {
  globalThis.DLZMOD_hpMapped = false
  if (!Array.isArray(outs)) return []
  const found = []
  function visit(items, current) {
    for (const b of items) {
      if (Array.isArray(b)) visit(b, current)
      else if (b && !b.type) current = b
      else if (b && b.type === 'CopyFrom') {
        const match = /@a\.([0-3])\.dlzmodSolo/.exec(b.src)
        if (match) found.push([Number(match[1]), b.buf || current])
      }
    }
  }
  visit(list, null)
  if (found.length !== 4 && found.length !== 8) return []
  const result = []
  for (let n = 0; n < found.length; n++) {
    const [jack, output] = found[n]
    if (jack !== Math.floor(n / 2) || !output || output !== outs[8 * jack + 4 * (n % 2)]) return []
    result.push(DLZMOD_hpChain(output, jack))
  }
  globalThis.DLZMOD_hpMapped = true
  return result
}

// Hand the screen a positive indication that this graph really installed the correction.
// Reuse an existing meter. Sending an extra VU group costs no extra block or audio tap.
function DLZMOD_hpStatus() {
  return globalThis.DLZMOD_hpMapped ? {'dlzmod.hp': ['dlzmodLimIn']} : {}
}

// The whole graph has already made the USB, NDI and recording copies. Only this side's
// physical output is current in the nested list, with the same bindings as its other side.
function DLZMOD_hpChain(out, jack) {
  const key = '@dlzmod.hp.' + jack + '.'
  const param = n => `DLZMOD_hpValue(${key}live,${jack},${n})`
  const blocks = [out, {type: 'Gain', gain: param(1)}]
  for (let i = 2; i < 32; i += 3) {
    blocks.push({
      type: 'EqBand', kind: T_PEAK, bypass: `!${param(0)} || !${param(i + 1)}`,
      freq: param(i), gain: param(i + 1), q: param(i + 2),
    })
  }
  blocks.push({type: 'Gain', gain: `DLZMOD_hpFade(${key}fade)`})
  return blocks
}

// Parse once per change, outside the audio loop. Reject the whole curve if any value is
// missing or outside the UI range. A broken profile must also bypass the preamp.
function DLZMOD_hpValue(raw, jack, index) {
  const cache = globalThis.DLZMOD_hpCache || (globalThis.DLZMOD_hpCache = [])
  if (!cache[jack] || cache[jack].raw !== raw) {
    let values = null
    if (typeof raw === 'string' && raw.length <= 1024 && raw) {
      try {
        const v = JSON.parse(raw)
        if (DLZMOD_hpValid(v) && v[0]) values = v
      } catch (e) {
        // Invalid JSON from a saved state means bypass.
      }
    }
    cache[jack] = {raw, values}
  }
  const v = cache[jack].values
  if (v) return v[index]
  if (index < 2) return 0
  return [1000, 0, 1][(index - 2) % 3]
}

function DLZMOD_hpValid(v) {
  if (!Array.isArray(v) || v.length !== 32 || !v.every(Number.isFinite)) return false
  if ((v[0] !== 1 && v[0] !== 0) || v[1] < -30 || v[1] > 0) return false
  for (let k = 2; k < 32; k += 3) {
    if (v[k] < 20 || v[k] > 20000 || Math.abs(v[k + 1]) > 6 || v[k + 2] < 0.1 || v[k + 2] > 15) return false
  }
  return true
}

function DLZMOD_hpFade(value) {
  return Number.isFinite(value) && value <= 0 && value >= -90 ? value : 0
}

// The engine has no JS sample callback. Read the configured blocks at graph build
// time. Decline an unknown generator, a player with shared controls or a jack we
// cannot identify: a tone must never land on a guessed slot. No changes to the
// bleep, setup player, shared sends or their controls.
function DLZMOD_toneFinish(list, outs, main, codec) {
  globalThis.DLZMOD_toneMap = null
  if (!Array.isArray(list) || !globalThis.DLZMOD_hpMapped) return []
  const flat = []
  function visit(items, current) {
    items.forEach((b, at) => {
      if (Array.isArray(b)) visit(b, current)
      else if (b && !b.type) current = b
      else if (b) flat.push({b, out: b.buf || current, items, at})
    })
  }
  visit(list, null)
  const bus = DLZMOD_toneOutputs(flat, outs, main, codec)
  if (!bus) return []
  const tone = DLZMOD_toneTone(flat)
  const player = DLZMOD_tonePlayer(flat)
  if (!tone && !player) return []
  const [silence, sine, pink, white] = createBuffer([
    'dlzmodOscOff', 'dlzmodOscSin', 'dlzmodOscPink', 'dlzmodOscWhite',
  ])
  const sources = [silence, {type: 'Clear'}]
  const waves = {}
  if (tone) {
    sources.push(sine, {type: 'Clear'}, {...tone, buf: sine})
    waves.sine = sine
  }
  if (player) {
    sources.push(pink, {type: 'Clear'}, white, {type: 'Clear'}, pink, {...player, buf: pink, right: white})
    waves.pink = pink
    waves.white = white
  }
  globalThis.DLZMOD_toneMap = {waves, silence, pairs: bus.pairs, raw: null, live: null}
  // Main has its own physical copy. Preserve its limiter, and add the phones
  // after all stock sends so a jack following Main never inherits its tone.
  const tap = bus.meters[0]
  tap.items.splice(tap.at, 0, [sources, DLZMOD_toneMix(bus.pairs[0], 0, silence)])
  return bus.pairs.slice(1).map((pair, i) => DLZMOD_toneMix(pair, i + 1, silence))
}

function DLZMOD_toneStatus() {
  const map = globalThis.DLZMOD_toneMap
  const status = {}
  if (map) {
    for (const name of Object.keys(map.waves)) status['dlzmod.tone.' + name] = ['dlzmodLimIn']
  }
  return status
}

// A stock fader's own dB and mute keys have to be present on the matching
// pair. Don't assume the XS main, which shares its indices with HP3 on a
// full-size, means the same thing in both graphs.
function DLZMOD_toneOutputs(flat, outs, main, codec) {
  if (![outs, codec, main].every(Array.isArray)) return null
  const meters = flat.filter(({b}) => b.type === 'MaxMeter' && b.vu === 'dlzmodLimIn')
  const jacks = flat.filter(({b}) => b.type === 'CopyFrom' && /@a\.[0-3]\.dlzmodSolo/.test(b.src))
  if (meters.length !== 2 || ![4, 8].includes(jacks.length)) return null
  const master = jacks.length === 4 ? [outs[16], outs[20]] : [codec[0], codec[1]]
  if (main.length && (main.length !== 2 || main.some((out, i) => out !== master[i]))) return null
  const pairs = [master]
  for (let i = 0; i < jacks.length; i += 2) pairs.push([outs[4 * i], outs[4 * i + 4]])
  if (!DLZMOD_tonePhysical(pairs, outs, codec) || !DLZMOD_toneMaster(flat, meters, master, outs.concat(codec))) {
    return null
  }
  if (!DLZMOD_toneJacks(jacks, pairs, flat)) return null
  return {meters, pairs}
}

function DLZMOD_toneJacks(jacks, pairs, flat) {
  for (const [n, side] of jacks.entries()) {
    const jack = Math.floor(n / 2)
    if (side.out !== pairs[jack + 1][n % 2] || !side.b.src.includes(`@a.${jack}.dlzmodSolo`)) return null
  }
  for (let j = 1; j < pairs.length; j++) {
    if (!DLZMOD_toneLevelKeys(flat, pairs[j], j)) return null
  }
  return true
}

function DLZMOD_tonePhysical(pairs, outs, codec) {
  const slots = outs.concat(codec)
  const analog = pairs.flat()
  return new Set(analog).size === analog.length && analog.every(out =>
    out && typeof out === 'object' && slots.indexOf(out) === slots.lastIndexOf(out))
}

// Refuse any later reader (a revision with a digital tap after the copy)
// or a later writer to Main. Its own limiter alone may touch those buffers.
function DLZMOD_toneMaster(flat, meters, master, slots) {
  const first = flat.indexOf(meters[0])
  if (first < 2 || first + 4 >= flat.length || flat[first + 1] !== meters[1]) return false
  const limiter = flat[first + 2]
  if (limiter.b.type !== 'Compressor' || limiter.b.vu !== 'dlzmodLimGr' ||
      limiter.out !== master[0] || limiter.b.right !== master[1]) return false
  const from = DLZMOD_toneFeed(flat, first, master, meters, slots)
  if (!from || from[0] === from[1] || !DLZMOD_toneLevelKeys(flat.slice(0, first - 2), from, 0)) return false
  return flat.slice(first + 5).every(({b, out}) => !master.includes(out) &&
    !Object.values(b).some(v => master.includes(v) || (typeof v === 'string' && /\b(masterOuts|aout|cout)\b/.test(v))))
}

function DLZMOD_toneFeed(flat, first, master, meters, slots) {
  const from = []
  for (let s = 0; s < 2; s++) {
    const side = flat[first - 2 + s]
    if (side.b.type !== 'CopyFrom' || side.out !== master[s] || meters[s].out !== master[s]) return null
    if (!side.b.src || typeof side.b.src !== 'object' || slots.includes(side.b.src)) return null
    const post = flat[first + 3 + s]
    if (post.b.type !== 'MaxMeter' || post.b.vu !== 'dlzmodLimOut' || post.out !== master[s]) return null
    from.push(side.b.src)
  }
  return from
}

function DLZMOD_toneLevelKeys(flat, pair, id) {
  const k = id === 0 ? '@m.' : '@a.' + (id - 1) + '.'
  return pair.every(out => flat.some(({b, out: current}) =>
    b.type === 'Gain' && b.gain === k + 'mix' && b.mute === k + 'mute' &&
    (out === current || out === b.right) && !b.bypass))
}

// Require a real 1 kHz, -20 dB censor descriptor with separate frequency,
// level and trigger. Reject a shared name, dynamic destination or other
// plugin parameter. The original block still owns its own state and buffer.
function DLZMOD_toneTone(flat) {
  const tones = flat.filter(({b}) => b.type === 'SineGen')
  if (tones.length !== 1) return null
  const block = tones[0].b
  const freq = Object.keys(block).find(k => /^(freq|frequency)$/.test(k) && block[k] === 1000)
  const level = Object.keys(block).find(k => /^(level|gain)$/.test(k) && block[k] === -20)
  if (!freq || !level) return null
  const keys = Object.keys(block).filter(k => !['type', 'buf', freq, level].includes(k))
  const on = 'DLZMOD_tonePlay(@dlzmod.tone,1)'
  const copy = {...block, [freq]: 'DLZMOD_toneFrequency(@dlzmod.tone)'}
  if (keys.length === 1 && keys[0] === 'enable' && block.enable === '@censorBleep') copy.enable = on
  else if (keys.length === 1 && keys[0] === 'bypass' && block.bypass === '!@censorBleep') copy.bypass = '!' + on
  else return null
  return copy
}

// A separate instance only for a loop player whose path, switch and second
// buffer are explicit. Never reuse the samples, media decoder or setup bus.
function DLZMOD_tonePlayer(flat) {
  const players = flat.filter(({b}) => b.type === 'StereoPlayer' && b.play === '@ez.hp.play')
  if (players.length !== 1) return null
  const block = players[0].b
  const {type, buf, right, loop, file} = block
  const known = ['type', 'buf', 'right', 'loop', 'play', 'file']
  if (Object.keys(block).some(k => !known.includes(k)) || !right || typeof right !== 'object' ||
      right === (buf || players[0].out) || !(loop === true || loop === 1)) {
    return null
  }
  if (file !== '/srv/bankPlayer/default/Mackie After Dark.wav') return null
  return {type, loop, file: '/run/dlzmod-osc/noise.wav', play: 'DLZMOD_tonePlay(@dlzmod.tone,0)'}
}

// The current buffer here is *always* private silence. Until every key is
// bound, even a default 0 dB gain has no physical output. Never select a
// destination through a saved scene key or an unvalidated hub string.
function DLZMOD_toneMix(pair, jack, silence) {
  const strip = jack ? 'a.' + (jack - 1) : 'm'
  const args = `@dlzmod.tone,${jack},@${strip}.mix,@${strip}.mute`
  return [silence, ...pair.map((_, side) => ({
    type: 'GainWithLinMixTo',
    src: 'DLZMOD_toneSource(@dlzmod.tone)',
    dest: `DLZMOD_toneDest(${args},${side})`,
    gain: `DLZMOD_toneLevel(${args})`,
    mute: `DLZMOD_toneLevel(${args}) <= -200`,
  }))]
}

// The hub sends one short-lived command. Even if a stale controller sends
// an invalid knob, an XS-only mask error or a bad JSON string, disconnect
// every route together. Parse only when control data changes.
function DLZMOD_toneState(raw) {
  const map = globalThis.DLZMOD_toneMap
  if (!map || typeof raw !== 'string' || !raw || raw.length > 256) return null
  if (raw !== map.raw) {
    map.raw = raw
    map.live = null
    try {
      const v = JSON.parse(raw)
      if (DLZMOD_toneValid(v, map)) map.live = v
    } catch (e) {
      // A torn packet must silence the previous selection.
    }
  }
  // The host check deliberately reevaluates the same binding with a dead hub.
  // Physical use also needs proof that the native engine schedules that reevaluation.
  if (!map.live || !Number.isSafeInteger(map.live.expires) || typeof Date === 'undefined') return null
  const left = map.live.expires - Date.now()
  if (!(left > 0 && left <= 1200)) map.live = null
  return map.live
}

function DLZMOD_toneValid(v, map) {
  return !!v && typeof v.signal === 'string' && Object.prototype.hasOwnProperty.call(map.waves, v.signal) &&
    Number.isFinite(v.frequency) && v.frequency >= 20 && v.frequency <= 20000 &&
    Number.isFinite(v.gain) && v.gain > -80 && v.gain <= -20 &&
    Number.isInteger(v.outputs) && v.outputs > 0 && v.outputs < 2 ** map.pairs.length &&
    DLZMOD_toneLevelsValid(v, map)
}

function DLZMOD_toneLevelsValid(v, map) {
  return v.levels === undefined || (Array.isArray(v.levels) && v.levels.length === map.pairs.length &&
      v.levels.every((db, i) => Number.isFinite(db) && db >= -80 && db <= v.gain && ((v.outputs & (1 << i)) || db === -80)))
}

function DLZMOD_tonePlay(raw, tone) {
  const state = DLZMOD_toneState(raw)
  return !!state && (state.signal === 'sine') === !!tone
}

function DLZMOD_toneFrequency(raw) {
  const state = DLZMOD_toneState(raw)
  return state && state.signal === 'sine' ? state.frequency : 1000
}

function DLZMOD_toneSource(raw) {
  const state = DLZMOD_toneState(raw)
  return state ? globalThis.DLZMOD_toneMap.waves[state.signal] : zero
}

// Preserve physical faders and mutes with their real dB bindings. The bleep
// generator is already at -20 dB. The private noise file peaks at most at 0
// dBFS. Limit the test level even when the output fader is above unity.
function DLZMOD_toneLevel(raw, jack, mix, mute) {
  const state = DLZMOD_toneState(raw)
  if (!state || !(state.outputs & (1 << jack)) || mute !== 0 || !Number.isFinite(mix) || mix <= -80) return -200
  const db = state.levels ? state.levels[jack] : state.gain
  if (!Number.isFinite(db) || db <= -80) return -200
  return db + Math.min(0, mix) + (state.signal === 'sine' ? 20 : 0)
}

function DLZMOD_toneDest(raw, jack, mix, mute, side) {
  const map = globalThis.DLZMOD_toneMap
  return DLZMOD_toneLevel(raw, jack, mix, mute) > -200 ? map.pairs[jack][side] : map.silence
}
