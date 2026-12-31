// Add a Beat: every sound, made here from plain waves and noise. No recordings, nothing loaded.
// makeBand(context) works on a live AudioContext and on an OfflineAudioContext (the tests measure loudness with that).

import { INSTRUMENTS, accent, noteOf, voicing } from './song.js';

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

export function makeBand(ac, destination = ac.destination) {
  // ---------- the mixing desk: everything -> glue -> limiter. The kick pushes the rest down for a moment (pump).
  const master = ac.createGain();
  master.gain.value = 0.66;
  const glue = ac.createDynamicsCompressor();
  glue.threshold.value = -16; glue.ratio.value = 3; glue.attack.value = 0.006; glue.release.value = 0.16; glue.knee.value = 10;
  const limit = ac.createDynamicsCompressor();
  limit.threshold.value = -4; limit.ratio.value = 20; limit.attack.value = 0.001; limit.release.value = 0.08; limit.knee.value = 0;
  const out = ac.createGain();
  out.gain.value = 0.72;
  const sweep = ac.createBiquadFilter(); // closed for a moment before the drop
  sweep.type = 'lowpass'; sweep.frequency.value = 20000; sweep.Q.value = 0.5;
  master.connect(sweep).connect(glue).connect(limit).connect(out).connect(destination);
  const beat = ac.createGain(); beat.connect(master);
  const pump = ac.createGain(); pump.connect(master);

  // A small room: fading noise, darker as it fades.
  const room = ac.createConvolver();
  const size = Math.floor(ac.sampleRate * 1.5);
  const air = ac.createBuffer(2, size, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = air.getChannelData(c);
    let low = 0;
    for (let i = 0; i < size; i++) {
      const k = i / size;
      low += (Math.random() * 2 - 1 - low) * (0.75 - 0.6 * k);
      d[i] = low * (1 - k) ** 3;
    }
  }
  room.buffer = air;
  const roomIn = ac.createBiquadFilter(); roomIn.type = 'highpass'; roomIn.frequency.value = 260;
  const roomOut = ac.createGain(); roomOut.gain.value = 0.5;
  roomIn.connect(room).connect(roomOut).connect(pump);

  // An echo for bells and voices.
  const echo = ac.createDelay(1);
  echo.delayTime.value = 0.36;
  const echoBack = ac.createGain(); echoBack.gain.value = 0.32;
  const echoTone = ac.createBiquadFilter(); echoTone.type = 'lowpass'; echoTone.frequency.value = 2600;
  echo.connect(echoTone).connect(echoBack).connect(echo);
  echoTone.connect(pump);

  const noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  // ---------- building blocks
  /** A volume that rises, then fades: 0 -> peak in `up` seconds -> silent at `len`. Panned, with room and echo sends. */
  function voice(t, len, peak, { up = 0.004, hold = 0, pan = 0, wet = 0, dly = 0, to = pump } = {}) {
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + up);
    if (hold) g.gain.setValueAtTime(peak, t + up + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(len, up + hold + 0.01));
    let end = g;
    if (pan && ac.createStereoPanner) { end = ac.createStereoPanner(); end.pan.value = pan; g.connect(end); }
    end.connect(to);
    if (wet) { const s = ac.createGain(); s.gain.value = wet; end.connect(s).connect(roomIn); }
    if (dly) { const s = ac.createGain(); s.gain.value = dly; end.connect(s).connect(echo); }
    return g;
  }
  function wave(type, freq, t, len, into, detune = 0) {
    const o = ac.createOscillator();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.detune.value = detune;
    o.connect(into); o.start(t); o.stop(t + len + 0.03);
    return o;
  }
  function hiss(t, len, into, type, freq, q = 0.8) {
    const s = ac.createBufferSource(); s.buffer = noise; s.loop = true;
    const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    s.connect(f).connect(into); s.start(t, Math.random() * 0.5); s.stop(t + len + 0.03);
    return f;
  }
  const filter = (type, freq, into, q = 0.7) => {
    const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; f.connect(into); return f;
  };

  function duck(t, depth = 0.45) {
    pump.gain.setTargetAtTime(depth, t, 0.008);
    pump.gain.setTargetAtTime(1, t + 0.06, 0.08);
  }

  // ---------- the instruments
  const kick = (t, v) => {
    const g = voice(t, 0.34, 0.95 * v, { up: 0.002, to: beat });
    const o = wave('sine', 150, t, 0.36, g);
    o.frequency.exponentialRampToValueAtTime(52, t + 0.09);
    o.frequency.exponentialRampToValueAtTime(43, t + 0.32);
    hiss(t, 0.02, voice(t, 0.02, 0.2 * v, { up: 0.001, to: beat }), 'highpass', 2500);
    duck(t);
  };
  const snap = (t, v) => {
    hiss(t, 0.2, voice(t, 0.19, 0.9 * v, { up: 0.001, wet: 0.35, to: beat }), 'bandpass', 2100, 0.6);
    const o = wave('triangle', 235, t, 0.1, voice(t, 0.1, 0.7 * v, { up: 0.001, to: beat }));
    o.frequency.exponentialRampToValueAtTime(165, t + 0.08);
  };
  const hat = (t, v) => hiss(t, 0.06, voice(t, 0.055, 0.66 * v, { up: 0.001, pan: 0.18, to: beat }), 'highpass', 7600);
  const tom = (t, v) => {
    const o = wave('sine', 200, t, 0.3, voice(t, 0.3, 0.75 * v, { up: 0.002, pan: -0.2, wet: 0.25, to: beat }));
    o.frequency.exponentialRampToValueAtTime(92, t + 0.22);
  };
  const shake = (t, v) => hiss(t, 0.09, voice(t, 0.085, 0.85 * v, { up: 0.022, pan: -0.3 }), 'bandpass', 6200, 1.1);
  const clap = (t, v) => {
    for (const d of [0, 0.011, 0.023]) hiss(t + d, 0.03, voice(t + d, 0.022, 0.95 * v, { up: 0.001 }), 'bandpass', 1500, 1.1);
    hiss(t + 0.03, 0.16, voice(t + 0.03, 0.15, 0.8 * v, { up: 0.001, wet: 0.5 }), 'bandpass', 1350, 0.8);
  };
  const wood = (t, v) => {
    wave('sine', 820, t, 0.07, voice(t, 0.07, 0.75 * v, { up: 0.001, pan: 0.35, wet: 0.25 }));
    wave('triangle', 1230, t, 0.04, voice(t, 0.035, 0.34 * v, { up: 0.001, pan: 0.35 }));
  };
  const ting = (t, v) => {
    const g = voice(t, 0.7, 0.1 * v, { up: 0.001, pan: -0.4, wet: 0.5 });
    for (const f of [2637, 3951, 5274]) wave('sine', f, t, 0.7, g);
  };
  const bass = (t, v, notes, len) => {
    notes.forEach((n, i) => {
      const at = t + i * len * 0.5;
      const l = notes.length > 1 ? len * 0.5 : len;
      const g = voice(at, l, 0.21 * v, { up: 0.006, hold: l * 0.45 });
      const f = filter('lowpass', 240, g, 3);
      f.frequency.setValueAtTime(950, at);
      f.frequency.exponentialRampToValueAtTime(260, at + 0.16);
      wave('sawtooth', hz(n), at, l, f);
      wave('square', hz(n), at, l, f, -6);
      // A phone's speaker cannot play the low note itself, so its octave carries the tune there.
      wave('triangle', hz(n + 12), at, l, voice(at, l, 0.09 * v, { up: 0.006, hold: l * 0.3 }));
    });
  };
  const keys = (t, v, notes, pad, step) => {
    const len = [1.5, 1, 0.8, 0.26][pad];
    notes.forEach((n, i) => {
      const at = t + (pad === 2 ? i * step : i * 0.006);
      const g = voice(at, len, (pad === 3 ? 0.15 : 0.13) * v, { up: 0.004, pan: (i - 1) * 0.22, wet: 0.3 });
      wave('sine', hz(n), at, len, g);
      wave('triangle', hz(n), at, len, g, 5);
      const shine = voice(at, len * 0.35, 0.05 * v, { up: 0.002, pan: (i - 1) * 0.22 });
      wave('sine', hz(n) * (pad === 1 ? 4 : 2), at, len * 0.35, shine);
    });
  };
  const bells = (t, v, notes) => notes.forEach((n) => {
    const g = voice(t, 1.1, 0.34 * v, { up: 0.002, wet: 0.35, dly: 0.35, pan: 0.12 });
    const o = wave('sine', hz(n), t, 1.1, g);
    const m = wave('sine', hz(n) * 3.01, t, 0.4, ac.createGain());
    const depth = ac.createGain();
    depth.gain.setValueAtTime(hz(n) * 1.3, t);
    depth.gain.exponentialRampToValueAtTime(1, t + 0.3);
    m.connect(depth).connect(o.frequency);
  });
  // Mouth shapes: the two loudest places in a sung vowel.
  const MOUTH = [[330, 850], [760, 1250], [540, 1850], [430, 1050]];
  const voices = (t, v, notes, pad) => {
    const len = [1.15, 0.95, 0.26, 0.34][pad];
    for (const n of notes) {
      const g = voice(t, len, ([0.42, 0.55, 0.34, 0.45][pad]) * v, { up: pad < 2 ? 0.05 : 0.014, hold: len * 0.4, wet: 0.5, dly: 0.16 });
      const [a, b] = MOUTH[pad];
      const f1 = filter('bandpass', a, g, 5);
      const second = ac.createGain(); second.gain.value = 0.55; second.connect(g);
      const f2 = filter('bandpass', b, second, 8);
      if (pad >= 2) { f1.frequency.setValueAtTime(a * 0.6, t); f1.frequency.exponentialRampToValueAtTime(a, t + 0.07); }
      const body = ac.createGain(); body.gain.value = 0.16; body.connect(filter('lowpass', 900, g));
      for (const d of [-9, 8]) {
        const o = wave('sawtooth', hz(n), t, len, f1, d);
        o.connect(f2); o.connect(body);
        if (pad < 2) {
          const sway = ac.createOscillator(); sway.frequency.value = 5.2;
          const deep = ac.createGain(); deep.gain.setValueAtTime(0, t); deep.gain.linearRampToValueAtTime(9, t + 0.45);
          sway.connect(deep).connect(o.detune); sway.start(t); sway.stop(t + len);
        }
      }
    }
  };

  /** One tap of a pad at time t. `step` counts from the start of the song (it picks the chord). */
  function play(mood, inst, pad, step, t, volume = 1) {
    const v = volume * accent(step);
    const s = 60 / mood.bpm / 4;
    const notes = noteOf(mood, inst, pad, step);
    switch (INSTRUMENTS[inst].id) {
      case 'drums': [kick, snap, hat, tom][pad](t, v); break;
      case 'shakes': [shake, clap, wood, ting][pad](t, v); break;
      case 'bass': bass(t, v, notes, s * (pad === 0 ? 3.4 : pad === 3 ? 2 : 2.4)); break;
      case 'keys': keys(t, v, notes, pad, s); break;
      case 'bells': bells(t, v, notes); break;
      case 'voices': voices(t, v, notes, pad); break;
      default:
    }
  }

  /** The soft band behind every song, so even the first tap has music under it. Called once a step. */
  function behind(mood, step, t, { kicks, ticks }) {
    if (step % 16 === 0) {
      const len = (60 / mood.bpm) * 4;
      voicing(mood, step, 55).forEach((n, i) => {
        const g = voice(t, len * 1.08, 0.042, { up: 0.22, hold: len * 0.6, pan: (i - 1) * 0.5, wet: 0.4 });
        const f = filter('lowpass', mood.pad === 'triangle' ? 2200 : 850, g);
        for (const d of [-7, 7]) wave(mood.pad, hz(n), t, len * 1.08, f, d);
      });
    }
    if (kicks && step % 8 === 0) kick(t, 0.5);
    if (ticks && step % 4 === 2) hat(t, 0.42);
  }

  /** A rising rush of air over `len` seconds, while the song goes quiet and dull, then everything opens at t + len. */
  function rise(t, len) {
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + len * 0.96);
    g.gain.linearRampToValueAtTime(0.0001, t + len);
    g.connect(limit);
    const f = hiss(t, len, g, 'bandpass', 500, 1.2);
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(6500, t + len);
    sweep.frequency.setValueAtTime(20000, t);
    sweep.frequency.exponentialRampToValueAtTime(320, t + len * 0.94);
    sweep.frequency.setValueAtTime(20000, t + len);
  }
  /** The hit when the whole song lands. */
  function crash(t) {
    hiss(t, 1.6, voice(t, 1.6, 0.22, { up: 0.002, wet: 0.4, to: beat }), 'highpass', 4200);
    kick(t, 1);
  }

  return {
    play, behind, rise, crash,
    setMood: (mood) => { echo.delayTime.value = (60 / mood.bpm / 4) * 3; },
    /** Loudness of the whole band, 0 to 1, moved without a click. */
    volume: (v, t = ac.currentTime) => out.gain.setTargetAtTime(0.72 * v, t, 0.02),
  };
}
