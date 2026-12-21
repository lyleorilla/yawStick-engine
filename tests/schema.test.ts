import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { talkMismatch, validateShot, type ValidationResult } from '../src/core/shot.js';
import { assetCatalog } from '../src/core/catalog.js';
import { repoRoot } from '../src/core/workspace.js';

const root = repoRoot();
const ASSETS = assetCatalog(root).map((e) => e.id);

function extractSkillShotExample(): Record<string, unknown> {
  const md = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8');
  const start = md.indexOf('## Shot schema');
  assert.notEqual(start, -1, 'SKILL.md must have a Shot schema section');
  const fenceStart = md.indexOf('```', start);
  const fenceEnd = md.indexOf('```', fenceStart + 3);
  assert.notEqual(fenceStart, -1);
  assert.notEqual(fenceEnd, -1);
  const body = md.slice(fenceStart + 3, fenceEnd);
  return JSON.parse(body.replace(/\n/g, '')) as Record<string, unknown>;
}

function skillExample(): Record<string, unknown> {
  const shot = extractSkillShotExample();
  assert.ok(shot, 'SKILL.md example must be valid JSON');
  return shot;
}

function errorsOf(shot: unknown, cast = ['joey'], assets = ASSETS): string[] {
  const result: ValidationResult = validateShot(shot, { cast, assets });
  return result.errors;
}

function withChanges(shot: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  return { ...shot, ...patch };
}

test('the SKILL.md fenced shot example validates with zero errors', () => {
  const errors = errorsOf(skillExample());
  assert.deepEqual(errors, [], `SKILL.md example errors: ${errors.join(' | ')}`);
});

test('the SKILL.md talk does not trigger talk_mismatch', () => {
  assert.deepEqual(talkMismatch(skillExample()), []);
});

test('fixtures/skill-extra-actions.json validates with zero errors', () => {
  const shot = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'skill-extra-actions.json'), 'utf8')) as Record<string, unknown>;
  const errors = errorsOf(shot, ['joey', 'mia']);
  assert.deepEqual(errors, [], `fixture errors: ${errors.join(' | ')}`);
  assert.deepEqual(talkMismatch(shot), []);
});

test('a typo action name produces a message listing the allowed actions', () => {
  const shot = withChanges(skillExample(), {
    actions: [{ t: 0, actor: 'joey', do: 'wakl', dur: 1.0, to: [2, 0, 0] }],
  });
  const errors = errorsOf(shot);
  assert.equal(errors.length, 1, errors.join(' | '));
  assert.ok(errors[0].startsWith('actions/0/do'), errors[0]);
  assert.ok(errors[0].includes('must be one of'), errors[0]);
  assert.ok(errors[0].includes('walk') && errors[0].includes('run') && errors[0].includes('turn'), errors[0]);
});

test('an unexpected key is named in the error message', () => {
  const shot = withChanges(skillExample(), { flavor: 1 });
  const errors = errorsOf(shot);
  assert.equal(errors.length, 1, errors.join(' | '));
  assert.equal(errors[0], 'unexpected key "flavor"');
  const nested = withChanges(skillExample(), {
    place: [{ id: 'h1', asset: 'house_small', pos: [0, 0, -6], colour: 'red' }],
  });
  const nestedErrors = errorsOf(nested);
  assert.equal(nestedErrors.length, 1, nestedErrors.join(' | '));
  assert.equal(nestedErrors[0], 'place/0: unexpected key "colour"');
});

test('a camera keyframe below the 0.3 m floor is rejected by the schema', () => {
  const shot = withChanges(skillExample(), {
    camera: [{ t: 0, pos: [0, -1, 6], look: [0, 1, 0], fov: 40 }],
  });
  const errors = errorsOf(shot);
  assert.equal(errors.length, 1, errors.join(' | '));
  assert.ok(errors[0].startsWith('camera/0/pos/1'), errors[0]);
  assert.ok(errors[0].includes('0.3'), errors[0]);
});

test('duration below 2 s is rejected with the bound named', () => {
  const shot = withChanges(skillExample(), { duration_s: 1.5 });
  const errors = errorsOf(shot);
  assert.equal(errors.length, 1, errors.join(' | '));
  assert.ok(errors[0].startsWith('duration_s'), errors[0]);
});

test('light outside the enum names the allowed values', () => {
  const shot = withChanges(skillExample(), { light: 'dusk' });
  const errors = errorsOf(shot);
  assert.equal(errors.length, 1, errors.join(' | '));
  assert.equal(errors[0], 'light: must be one of day, golden, night');
});

test('an unknown asset triggers exactly one semantic error naming the catalog', () => {
  const shot = withChanges(skillExample(), {
    place: [{ id: 'h1', asset: 'moon_base', pos: [0, 0, -6] }],
  });
  const errors = errorsOf(shot);
  assert.equal(errors.length, 1, errors.join(' | '));
  assert.ok(errors[0].startsWith('place/0/asset'), errors[0]);
  assert.ok(errors[0].includes('moon_base'), errors[0]);
  assert.ok(errors[0].includes('ground'), 'must list the asset catalog');
});

test('an actor whose character is not in CAST triggers exactly one error', () => {
  const shot = withChanges(skillExample(), {
    actors: [{ id: 'joey', character: 'nobody', pos: [-1, 0, 0] }],
  });
  const errors = errorsOf(shot);
  assert.equal(errors.length, 1, errors.join(' | '));
  assert.ok(errors[0].startsWith('actors/0/character'), errors[0]);
  assert.ok(errors[0].includes('nobody'), errors[0]);
});

test('action references to actors must resolve to an actor id or a point', () => {
  const badActor = withChanges(skillExample(), {
    actions: [{ t: 0, actor: 'ghost', do: 'wave', dur: 1.0 }],
  });
  const e1 = errorsOf(badActor);
  assert.equal(e1.length, 1, e1.join(' | '));
  assert.ok(e1[0].startsWith('actions/0/actor'), e1[0]);
  const badAt = withChanges(skillExample(), {
    actions: [{ t: 0, actor: 'joey', do: 'look', dur: 1.0, at: 'ghost' }],
  });
  const e2 = errorsOf(badAt);
  assert.equal(e2.length, 1, e2.join(' | '));
  assert.ok(e2[0].startsWith('actions/0/at'), e2[0]);
  assert.ok(e2[0].includes('unknown actor or place'), e2[0]);
  const goodPointAt = withChanges(skillExample(), {
    actions: [{ t: 0, actor: 'joey', do: 'look', dur: 1.0, at: [1, 1, -3] }],
  });
  assert.deepEqual(errorsOf(goodPointAt), []);
});

test('at and face_toward may reference place ids', () => {
  const base = withChanges(skillExample(), {
    place: [
      { id: 'h1', asset: 'house_small', pos: [0, 0, -6] },
      { id: 'lamp', asset: 'lamp_post', pos: [1.5, 0, -4] },
    ],
  });
  const point = withChanges(base, {
    actions: [{ t: 0, actor: 'joey', do: 'point', dur: 1.0, at: 'lamp' }],
  });
  assert.deepEqual(errorsOf(point), []);
  const turn = withChanges(base, {
    actions: [{ t: 0, actor: 'joey', do: 'turn', dur: 0.7, face_toward: 'lamp' }],
  });
  assert.deepEqual(errorsOf(turn), []);
  const unknown = withChanges(base, {
    actions: [{ t: 0, actor: 'joey', do: 'look', dur: 0.6, at: 'bus_stop' }],
  });
  const errors = errorsOf(unknown);
  assert.equal(errors.length, 1, errors.join(' | '));
  assert.ok(errors[0].includes('bus_stop') && errors[0].includes('lamp'), errors[0]);
});

test('a camera keyframe past duration_s triggers exactly one semantic error', () => {
  const shot = withChanges(skillExample(), {
    camera: [
      { t: 0, pos: [0, 1.6, 6], look: [0, 1, 0], fov: 40 },
      { t: 5.5, pos: [0, 1.6, 4.8], look: [0, 1, 0], fov: 40 },
    ],
  });
  const errors = errorsOf(shot);
  assert.equal(errors.length, 1, errors.join(' | '));
  assert.equal(errors[0], 'camera/1/t: must not be past duration_s (4.5)');
});

test('per-action required fields are enforced semantically', () => {
  const cases: Array<{ do: string; extra: Record<string, unknown>; fragment: string }> = [
    { do: 'walk', extra: {}, fragment: 'walk needs "to"' },
    { do: 'run', extra: {}, fragment: 'run needs "to"' },
    { do: 'turn', extra: {}, fragment: 'turn needs "face_toward"' },
    { do: 'look', extra: {}, fragment: 'look needs "at"' },
    { do: 'point', extra: {}, fragment: 'point needs "at"' },
    { do: 'emote', extra: {}, fragment: 'emote needs "face"' },
  ];
  for (const c of cases) {
    const shot = withChanges(skillExample(), {
      actions: [{ t: 0, actor: 'joey', do: c.do, dur: 1.0, ...c.extra }],
    });
    const errors = errorsOf(shot);
    assert.equal(errors.length, 1, `${c.do}: ${errors.join(' | ')}`);
    assert.ok(errors[0].includes(c.fragment), `${c.do}: ${errors[0]}`);
  }
});

test('camera keyframes must start at t=0 and strictly increase', () => {
  const lateStart = withChanges(skillExample(), {
    camera: [{ t: 0.5, pos: [0, 1.6, 6], look: [0, 1, 0], fov: 40 }],
  });
  const e1 = errorsOf(lateStart);
  assert.equal(e1.length, 1, e1.join(' | '));
  assert.ok(e1[0].startsWith('camera/0/t'), e1[0]);
  const notIncreasing = withChanges(skillExample(), {
    camera: [
      { t: 0, pos: [0, 1.6, 6], look: [0, 1, 0], fov: 40 },
      { t: 4.0, pos: [0, 1.6, 5], look: [0, 1, 0], fov: 40 },
      { t: 3.0, pos: [0, 1.6, 4], look: [0, 1, 0], fov: 40 },
    ],
  });
  const e2 = errorsOf(notIncreasing);
  assert.equal(e2.length, 1, e2.join(' | '));
  assert.ok(e2[0].startsWith('camera/2/t'), e2[0]);
});

test('duplicate actor ids and duplicate place ids are caught', () => {
  const dupActor = withChanges(skillExample(), {
    actors: [
      { id: 'joey', character: 'joey', pos: [-1, 0, 0] },
      { id: 'joey', character: 'joey', pos: [1, 0, 0] },
    ],
  });
  const e1 = errorsOf(dupActor);
  assert.equal(e1.length, 1, e1.join(' | '));
  assert.ok(e1[0].includes('duplicate actor id "joey"'), e1[0]);
  const dupPlace = withChanges(skillExample(), {
    place: [
      { id: 'h1', asset: 'house_small', pos: [0, 0, -6] },
      { id: 'h1', asset: 'tree_lowpoly', pos: [3, 0, -8] },
    ],
  });
  const e2 = errorsOf(dupPlace);
  assert.equal(e2.length, 1, e2.join(' | '));
  assert.ok(e2[0].includes('duplicate place id "h1"'), e2[0]);
});

test('action t below zero is rejected', () => {
  const shot = withChanges(skillExample(), {
    actions: [{ t: -0.5, actor: 'joey', do: 'wave', dur: 1.0 }],
  });
  const errors = errorsOf(shot);
  assert.equal(errors.length, 1, errors.join(' | '));
  assert.ok(errors[0].startsWith('actions/0/t'), errors[0]);
});

test('talk_mismatch: bounds are words x 0.25 to max(words x 0.5, 1.5); no line is never checked', () => {
  const oneWordShortDur = {
    actions: [{ t: 0, actor: 'joey', do: 'talk', dur: 0.1, line: 'Hello!' }],
  };
  assert.equal(talkMismatch(oneWordShortDur).length, 1);
  const oneWordOneSecond = {
    actions: [{ t: 0, actor: 'joey', do: 'talk', dur: 1.0, line: 'Hello!' }],
  };
  assert.deepEqual(talkMismatch(oneWordOneSecond), []);
  const oneWordLong = {
    actions: [{ t: 0, actor: 'joey', do: 'talk', dur: 2.0, line: 'Hello!' }],
  };
  assert.equal(talkMismatch(oneWordLong).length, 1);
  const fourWords = {
    actions: [{ t: 0, actor: 'joey', do: 'talk', dur: 4.0, line: 'This is a line' }],
  };
  const fired = talkMismatch(fourWords);
  assert.equal(fired.length, 1, fired.join(' | '));
  assert.ok(fired[0].includes('expected 1s to 2s'), fired[0]);
  const noLine = { actions: [{ t: 0, actor: 'joey', do: 'talk', dur: 6.0 }] };
  assert.deepEqual(talkMismatch(noLine), []);
  const emptyLine = { actions: [{ t: 0, actor: 'joey', do: 'talk', dur: 6.0, line: '   ' }] };
  assert.deepEqual(talkMismatch(emptyLine), []);
});
