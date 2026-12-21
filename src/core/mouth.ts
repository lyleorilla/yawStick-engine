import { clamp01, mulberry32, type Seed } from './life.js';

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

export function countSyllables(line: string): number {
  let count = 0;
  for (const word of line.toLowerCase().split(/\s+/)) {
    let i = 0;
    while (i < word.length) {
      const ch = word[i];
      if (VOWELS.has(ch)) {
        count++;
        i++;
        while (i < word.length && word[i] === ch) i++;
      } else {
        i++;
      }
    }
  }
  return count;
}

export type TalkTiming = {
  syllables: number;
  pulsesPerSecond: number;
};

export function talkTiming(line: string, duration: number): TalkTiming {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(`talkTiming: duration must be positive, got ${duration}`);
  const syllables = countSyllables(line);
  const pulsesPerSecond = syllables > 0 ? Math.min(8, Math.max(2, syllables / duration)) : 4;
  return { syllables, pulsesPerSecond };
}

export function talkOpenness(t: number, timing: TalkTiming, seed: Seed = 0): number {
  if (!Number.isFinite(t) || t < 0) return 0;
  const rng = mulberry32((seed ^ 0x5bf03635) >>> 0);
  const jitter = 0.85 + rng() * 0.3;
  const cycle = 1 / timing.pulsesPerSecond;
  const phase = (t % cycle) / cycle;
  const openness = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
  return clamp01(openness * jitter);
}

type AnyRec = Record<string, unknown>;

export function talkMismatch(shot: AnyRec): string[] {
  const out: string[] = [];
  const actions = (Array.isArray(shot.actions) ? shot.actions : []) as AnyRec[];
  for (const [i, a] of actions.entries()) {
    if (a['do'] !== 'talk') continue;
    const line = a.line;
    if (typeof line !== 'string') continue;
    const words = line.trim().split(/\s+/).filter((w) => w.length > 0).length;
    if (words === 0) continue;
    const dur = a.dur;
    if (typeof dur !== 'number') continue;
    const lo = words * 0.25;
    const hi = Math.max(words * 0.5, 1.5);
    if (dur < lo || dur > hi) {
      out.push(`actions/${i}: talk dur ${dur}s is far from the line length (${words} word${words === 1 ? '' : 's'}: expected ${lo}s to ${hi}s)`);
    }
  }
  return out;
}