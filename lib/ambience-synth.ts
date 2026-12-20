/**
 * Procedural ambience: every soundscape is synthesized live with the Web Audio
 * API. No audio files ship with the app, so there is nothing to download,
 * nothing to license, and every session sounds slightly different.
 *
 * Each generator returns an `output` node and a `stop()` that tears down its
 * sources and timers. The engine in lib/audio.ts owns volume and fading.
 */
import type { AmbienceId } from "./themes";

export type Voice = { output: GainNode; stop: () => void };

let shared: AudioContext | null = null;

export function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!shared) {
    const Ctor =
      window.AudioContext ||
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    shared = new Ctor();
  }
  return shared;
}

/* ---------- noise sources ---------- */

const bufferCache = new Map<string, AudioBuffer>();

/** A few seconds of white, pink or brown noise, generated once and looped. */
function noiseBuffer(ctx: AudioContext, color: "white" | "pink" | "brown", seconds = 4): AudioBuffer {
  const key = `${color}-${seconds}-${ctx.sampleRate}`;
  const cached = bufferCache.get(key);
  if (cached) return cached;
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (color === "white") {
        data[i] = white * 0.5;
      } else if (color === "pink") {
        // Paul Kellet's refined pink-noise filter.
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      } else {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      }
    }
    // Crossfade the loop point so the seam is inaudible.
    const fade = Math.floor(ctx.sampleRate * 0.05);
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      data[length - fade + i] = data[length - fade + i] * (1 - t) + data[i] * t;
    }
  }
  bufferCache.set(key, buffer);
  return buffer;
}

function loopNoise(ctx: AudioContext, color: "white" | "pink" | "brown"): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, color);
  src.loop = true;
  // Start at a random offset so two layers of the same colour never phase.
  src.start(0, Math.random() * 3);
  return src;
}

function filter(ctx: AudioContext, type: BiquadFilterType, frequency: number, q = 0.7): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = frequency;
  f.Q.value = q;
  return f;
}

/** Slow random drift on an AudioParam, so textures breathe instead of droning. */
function drift(ctx: AudioContext, param: AudioParam, min: number, max: number, everyMs: number): number {
  const tick = () => param.setTargetAtTime(min + Math.random() * (max - min), ctx.currentTime, everyMs / 3000);
  tick();
  return window.setInterval(tick, everyMs);
}

/** Schedule short events at random intervals (raindrops, crackles, key presses). */
function scatter(meanMs: number, fire: () => void): { stop: () => void } {
  let timer = 0;
  let alive = true;
  const next = () => {
    if (!alive) return;
    fire();
    // Exponential gaps sound natural; clamp the tail so it never goes silent long.
    const gap = Math.min(meanMs * 4, -Math.log(1 - Math.random()) * meanMs);
    timer = window.setTimeout(next, gap);
  };
  timer = window.setTimeout(next, Math.random() * meanMs);
  return { stop: () => { alive = false; window.clearTimeout(timer); } };
}

/** A short filtered noise burst: the building block of drops, clicks and crackles. */
function burst(ctx: AudioContext, dest: AudioNode, opts: { freq: number; q: number; gain: number; decay: number; pan?: number }) {
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, "white", 1);
  const bp = filter(ctx, "bandpass", opts.freq, opts.q);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(opts.gain, t);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + opts.decay);
  const pan = ctx.createStereoPanner();
  pan.pan.value = opts.pan ?? Math.random() * 1.6 - 0.8;
  src.connect(bp).connect(amp).connect(pan).connect(dest);
  src.start(t, Math.random() * 0.8);
  src.stop(t + opts.decay + 0.05);
}

/* ---------- soundscapes ---------- */

function rain(ctx: AudioContext, out: GainNode): () => void {
  // Body: pink noise through a band-pass whose centre wanders like gusts.
  const body = loopNoise(ctx, "pink");
  const bp = filter(ctx, "bandpass", 1800, 0.4);
  const bodyGain = ctx.createGain();
  bodyGain.gain.value = 0.9;
  body.connect(bp).connect(bodyGain).connect(out);
  // Low rumble on rooftops.
  const low = loopNoise(ctx, "brown");
  const lp = filter(ctx, "lowpass", 350);
  const lowGain = ctx.createGain();
  lowGain.gain.value = 0.35;
  low.connect(lp).connect(lowGain).connect(out);
  const timers = [drift(ctx, bp.frequency, 1200, 2600, 4000), drift(ctx, bodyGain.gain, 0.7, 1.0, 5000)];
  // Individual drops hitting nearby surfaces.
  const drops = scatter(70, () =>
    burst(ctx, out, { freq: 2500 + Math.random() * 4000, q: 6, gain: 0.05 + Math.random() * 0.08, decay: 0.03 + Math.random() * 0.05 }),
  );
  return () => { body.stop(); low.stop(); drops.stop(); timers.forEach(clearInterval); };
}

function noise(ctx: AudioContext, out: GainNode): () => void {
  // Brown noise with gentle high cut: the classic "focus" noise, softer than white.
  const src = loopNoise(ctx, "brown");
  const lp = filter(ctx, "lowpass", 900);
  const g = ctx.createGain();
  g.gain.value = 0.5;
  src.connect(lp).connect(g).connect(out);
  return () => src.stop();
}

function fire(ctx: AudioContext, out: GainNode): () => void {
  // The roar: low brown noise with a flickering level.
  const roar = loopNoise(ctx, "brown");
  const lp = filter(ctx, "lowpass", 500);
  const roarGain = ctx.createGain();
  roarGain.gain.value = 0.6;
  roar.connect(lp).connect(roarGain).connect(out);
  const timer = drift(ctx, roarGain.gain, 0.4, 0.8, 900);
  // Crackles and the occasional pop.
  const crackle = scatter(140, () =>
    burst(ctx, out, { freq: 1500 + Math.random() * 3500, q: 1.5, gain: 0.08 + Math.random() * 0.25, decay: 0.01 + Math.random() * 0.03 }),
  );
  const pops = scatter(2500, () => burst(ctx, out, { freq: 700, q: 2, gain: 0.35, decay: 0.08 }));
  return () => { roar.stop(); crackle.stop(); pops.stop(); clearInterval(timer); };
}

function cafe(ctx: AudioContext, out: GainNode): () => void {
  // Murmur: pink noise shaped into the speech band, with slow swells of conversation.
  const murmur = loopNoise(ctx, "pink");
  const bp = filter(ctx, "bandpass", 500, 0.8);
  const formant = filter(ctx, "peaking", 1100, 1.2);
  formant.gain.value = 5;
  const g = ctx.createGain();
  g.gain.value = 0.7;
  murmur.connect(bp).connect(formant).connect(g).connect(out);
  const timers = [drift(ctx, g.gain, 0.45, 0.85, 1800), drift(ctx, bp.frequency, 380, 700, 2500)];
  // Cups and spoons: short, bright, inharmonic rings.
  const clinks = scatter(3500, () => {
    const t = ctx.currentTime;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(out);
    const base = 2200 + Math.random() * 1800;
    [1, 2.76, 5.4].forEach((ratio, i) => {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.frequency.value = base * ratio;
      amp.gain.setValueAtTime(0.05 / (i + 1), t);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.35 / (i + 1));
      osc.connect(amp).connect(pan);
      osc.start(t);
      osc.stop(t + 0.4);
    });
  });
  return () => { murmur.stop(); clinks.stop(); timers.forEach(clearInterval); };
}

function keys(ctx: AudioContext, out: GainNode): () => void {
  // Typing comes in bursts: a word's worth of keys, then a pause.
  let alive = true;
  let timer = 0;
  const pan = Math.random() * 0.6 - 0.3;
  const word = () => {
    if (!alive) return;
    const n = 3 + Math.floor(Math.random() * 8);
    for (let i = 0; i < n; i++) {
      window.setTimeout(() => {
        if (!alive) return;
        const space = i === n - 1;
        burst(ctx, out, { freq: space ? 1200 : 2500 + Math.random() * 2000, q: 3, gain: space ? 0.8 : 0.55 + Math.random() * 0.25, decay: space ? 0.05 : 0.025, pan });
      }, i * (70 + Math.random() * 70));
    }
    timer = window.setTimeout(word, n * 110 + 150 + Math.random() * (Math.random() < 0.15 ? 2500 : 500));
  };
  word();
  return () => { alive = false; window.clearTimeout(timer); };
}

/** Generative lofi: jazzy seventh chords on a soft electric-piano tone, a lazy beat and vinyl hiss. */
function lofi(ctx: AudioContext, out: GainNode): () => void {
  const bpm = 72 + Math.floor(Math.random() * 10);
  const beat = 60 / bpm;
  // ii–V–I–vi style progressions, in semitones from the key root.
  const progressions = [
    [[2, 5, 9, 12], [7, 11, 14, 17], [0, 4, 7, 11], [9, 12, 16, 19]],
    [[0, 4, 7, 11], [9, 12, 16, 19], [5, 9, 12, 16], [7, 11, 14, 17]],
    [[5, 9, 12, 16], [4, 7, 11, 14], [2, 5, 9, 12], [0, 4, 7, 11]],
  ];
  const chords = progressions[Math.floor(Math.random() * progressions.length)];
  const root = 48 + Math.floor(Math.random() * 7); // C3..F#3
  const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

  const warm = filter(ctx, "lowpass", 1400);
  const bus = ctx.createGain();
  bus.gain.value = 1.6;
  warm.connect(bus).connect(out);
  // Tape wobble on the piano bus.
  const wobble = ctx.createDelay(0.05);
  wobble.delayTime.value = 0.012;
  const lfo = ctx.createOscillator();
  const lfoAmt = ctx.createGain();
  lfo.frequency.value = 0.4;
  lfoAmt.gain.value = 0.0015;
  lfo.connect(lfoAmt).connect(wobble.delayTime);
  lfo.start();
  const pianoIn = ctx.createGain();
  pianoIn.connect(wobble).connect(warm);

  // Vinyl: quiet hiss and sparse crackle.
  const hiss = loopNoise(ctx, "white");
  const hissHp = filter(ctx, "highpass", 4000);
  const hissGain = ctx.createGain();
  hissGain.gain.value = 0.025;
  hiss.connect(hissHp).connect(hissGain).connect(out);
  const crackle = scatter(400, () => burst(ctx, out, { freq: 3000, q: 1, gain: 0.03 + Math.random() * 0.04, decay: 0.006 }));

  const note = (freq: number, at: number, dur: number, vel: number) => {
    // Electric-piano-ish: sine + quiet bell partial with a fast decay.
    [[1, vel], [3.01, vel * 0.12]].forEach(([ratio, g]) => {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.frequency.value = freq * ratio;
      amp.gain.setValueAtTime(0.0001, at);
      amp.gain.exponentialRampToValueAtTime(g, at + 0.015);
      amp.gain.exponentialRampToValueAtTime(g * 0.35, at + 0.4);
      amp.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(amp).connect(pianoIn);
      osc.start(at);
      osc.stop(at + dur + 0.05);
    });
  };
  const kick = (at: number) => {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.frequency.setValueAtTime(110, at);
    osc.frequency.exponentialRampToValueAtTime(45, at + 0.12);
    amp.gain.setValueAtTime(0.5, at);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
    osc.connect(amp).connect(warm);
    osc.start(at);
    osc.stop(at + 0.3);
  };
  const hat = (at: number, g: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, "white", 1);
    const hp = filter(ctx, "highpass", 7000);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(g, at);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
    src.connect(hp).connect(amp).connect(out);
    src.start(at, Math.random() * 0.5);
    src.stop(at + 0.06);
  };
  const snare = (at: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, "white", 1);
    const bp = filter(ctx, "bandpass", 1800, 0.8);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.18, at);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
    src.connect(bp).connect(amp).connect(warm);
    src.start(at, Math.random() * 0.5);
    src.stop(at + 0.2);
  };

  // Look-ahead scheduler: queue one bar at a time, slightly ahead of the clock.
  let bar = 0;
  let nextBar = ctx.currentTime + 0.1;
  const swing = beat * 0.16;
  const schedule = () => {
    while (nextBar < ctx.currentTime + 1.5) {
      const chord = chords[bar % chords.length];
      const t = nextBar;
      chord.forEach((n, i) => note(hz(root + n), t + i * 0.012, beat * 3.6, 0.07));
      note(hz(root + chord[0] - 12), t, beat * 1.8, 0.11); // bass
      if (Math.random() < 0.6) note(hz(root + chord[1 + Math.floor(Math.random() * 3)] + 12), t + beat * 2.5 + swing, beat, 0.035);
      for (let b = 0; b < 4; b++) {
        const on = t + b * beat;
        if (b === 0 || (b === 2 && Math.random() < 0.5)) kick(on);
        if (b === 2 && Math.random() < 0.25) kick(on + beat / 2 + swing);
        if (b === 1 || b === 3) snare(on);
        hat(on, 0.05);
        hat(on + beat / 2 + swing, 0.03);
      }
      bar++;
      nextBar += beat * 4;
    }
  };
  schedule();
  const timer = window.setInterval(schedule, 400);
  return () => { clearInterval(timer); hiss.stop(); crackle.stop(); lfo.stop(); };
}

const GENERATORS: Record<AmbienceId, (ctx: AudioContext, out: GainNode) => () => void> = {
  lofi, rain, cafe, fire, keys, noise,
};

export function startAmbience(id: AmbienceId): Voice | null {
  const ctx = audioContext();
  if (!ctx) return null;
  const output = ctx.createGain();
  output.gain.value = 0;
  output.connect(ctx.destination);
  const stopSources = GENERATORS[id](ctx, output);
  return {
    output,
    stop: () => {
      stopSources();
      window.setTimeout(() => output.disconnect(), 200);
    },
  };
}

/** A soft mechanical tick for the focus timer. */
export function tick(volume = 0.15) {
  const ctx = audioContext();
  if (!ctx || ctx.state !== "running") return;
  burst(ctx, ctx.destination, { freq: 3200, q: 4, gain: volume, decay: 0.02, pan: 0 });
}
