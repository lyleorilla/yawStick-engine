import assert from 'node:assert/strict';
import test from 'node:test';
import { countSyllables, talkOpenness, talkTiming } from '../src/core/mouth.js';

test('Tagalog counting: each vowel letter is a pulse, only identical doubles merge', () => {
  assert.equal(countSyllables('Magandang umaga po'), 7);
  assert.equal(countSyllables('ako'), 2);
  assert.equal(countSyllables('buo'), 2);
});

test('English counting handles identical doubles as one pulse', () => {
  assert.equal(countSyllables('I see the moon'), 4);
  assert.equal(countSyllables('Hello there, friend!'), 6);
  assert.equal(countSyllables('book keeper'), 3);
});

test('pulses per second come from syllables over duration, clamped 2..8', () => {
  const tagalog = talkTiming('Magandang umaga po', 2.0);
  assert.equal(tagalog.syllables, 7);
  assert.ok(Math.abs(tagalog.pulsesPerSecond - 3.5) <= 1);
  const fast = talkTiming('Magandang umaga po', 0.5);
  assert.equal(fast.pulsesPerSecond, 8);
  const slow = talkTiming('hi', 10);
  assert.equal(slow.pulsesPerSecond, 2);
});

test('no line means a default seeded rate of about 4 pulses per second', () => {
  const t = talkTiming('', 2.0);
  assert.equal(t.syllables, 0);
  assert.equal(t.pulsesPerSecond, 4);
});

test('openness is a 0..1 curve that starts and ends closed per pulse', () => {
  const timing = talkTiming('a', 1);
  assert.equal(talkOpenness(0, timing), 0);
  assert.ok(talkOpenness(0.25, timing) > 0.9, `mid pulse should be near open: ${talkOpenness(0.25, timing)}`);
  assert.ok(talkOpenness(0.5, timing) < 0.01);
  for (let i = 0; i <= 100; i++) {
    const v = talkOpenness(i / 97, timing);
    assert.ok(v >= 0 && v <= 1, `openness ${v} out of range`);
    assert.ok(Number.isFinite(v));
  }
});
