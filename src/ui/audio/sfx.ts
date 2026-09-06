/**
 * Spot SFX synthesized on the fly with WebAudio — no audio files, so no assets to fetch, license,
 * or ship. Short "stingers" (oscillator blips + a noise burst) in the same flat, graphic spirit
 * as the rest of the UI rather than realistic foley. Silently no-ops where WebAudio is
 * unavailable (SSR, some test environments, older browsers).
 *
 * Browsers gate audio on a user gesture — call {@link unlockAudio} from any click handler (done
 * once, globally, in App.tsx) before the first sound plays.
 *
 * @module ui/audio/sfx
 */

let ctx: AudioContext | null = null;
let muted = false;

try {
  muted = typeof localStorage !== 'undefined' && localStorage.getItem('gt-muted') === '1';
} catch {
  /* no localStorage available — default unmuted */
}

function ensureCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Call from any user-gesture handler to unlock/create the AudioContext ahead of the first cue. */
export function unlockAudio(): void {
  ensureCtx();
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(v: boolean): void {
  muted = v;
  try {
    localStorage.setItem('gt-muted', v ? '1' : '0');
  } catch {
    /* ignore */
  }
}

/** A short pitched blip. `slideTo`, when set, glides the frequency over the note's duration. */
function tone(
  freq: number,
  dur: number,
  opts: { type?: OscillatorType; gain?: number; slideTo?: number; delay?: number } = {},
): void {
  if (muted) return;
  const c = ensureCtx();
  if (!c) return;
  const start = c.currentTime + (opts.delay ?? 0);
  const jittered = freq * (0.94 + Math.random() * 0.12); // ±6% so repeats don't feel mechanical
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = opts.type ?? 'square';
  osc.frequency.setValueAtTime(jittered, start);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.slideTo), start + dur);
  gain.gain.setValueAtTime(opts.gain ?? 0.06, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(c.destination);
  osc.start(start);
  osc.stop(start + dur);
}

/** A short burst of filtered noise — the "impact" layered under a tone. */
function noise(dur: number, gainAmt = 0.05): void {
  if (muted) return;
  const c = ensureCtx();
  if (!c) return;
  const n = Math.max(1, Math.floor(c.sampleRate * dur));
  const buffer = c.createBuffer(1, n, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = c.createBufferSource();
  src.buffer = buffer;
  const gain = c.createGain();
  gain.gain.setValueAtTime(gainAmt, c.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
  src.connect(gain).connect(c.destination);
  src.start();
}

export function sfxHit(): void {
  tone(150, 0.11, { type: 'square', gain: 0.08, slideTo: 85 });
  noise(0.06, 0.03);
}
export function sfxCrit(): void {
  tone(240, 0.05, { type: 'sawtooth', gain: 0.09 });
  tone(440, 0.16, { type: 'square', gain: 0.08, slideTo: 700, delay: 0.04 });
  noise(0.09, 0.05);
}
export function sfxMiss(): void {
  tone(560, 0.07, { type: 'triangle', gain: 0.035, slideTo: 260 });
}
export function sfxHeal(): void {
  tone(520, 0.09, { type: 'sine', gain: 0.06, slideTo: 760 });
  tone(760, 0.15, { type: 'sine', gain: 0.045, delay: 0.05 });
}
export function sfxDown(): void {
  tone(170, 0.32, { type: 'sawtooth', gain: 0.07, slideTo: 38 });
}
export function sfxVictory(): void {
  tone(520, 0.09, { gain: 0.05 });
  tone(660, 0.09, { gain: 0.05, delay: 0.08 });
  tone(880, 0.16, { gain: 0.05, delay: 0.16 });
}
export function sfxDefeat(): void {
  tone(220, 0.24, { type: 'sawtooth', gain: 0.05, slideTo: 60, delay: 0 });
  tone(160, 0.3, { type: 'sawtooth', gain: 0.05, slideTo: 40, delay: 0.14 });
}
export function sfxDoor(): void {
  tone(95, 0.16, { type: 'square', gain: 0.045, slideTo: 55 });
}
export function sfxCoin(): void {
  tone(880, 0.05, { type: 'square', gain: 0.045 });
  tone(1320, 0.08, { type: 'square', gain: 0.045, delay: 0.05 });
}
