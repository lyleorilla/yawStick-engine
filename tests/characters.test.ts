import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { validateCharacter } from '../src/core/shot.js';
import { loadCharacter } from '../src/core/outfit-load.js';
import { collectReferencedIds } from '../src/core/refs.js';
import { repoRoot } from '../src/core/workspace.js';

const root = repoRoot();

const VALID = {
  id: 'joey',
  name: 'Joey',
  base: 'male',
  seed: 3,
  colors: { skin: 'skin', primary: '#e0603a', secondary: '#ffffff', hair: '#5a3a1a' },
  outfit: { hair: 'boy_hair', hat: 'empty', top: 'tshirt', bottom: 'pants', shoes: 'sneakers', accessory: 'empty' },
};

test('a character with base validates against the character schema', () => {
  const result = validateCharacter(VALID);
  assert.equal(result.ok, true, result.errors.join(' | '));
  assert.deepEqual(result.errors, []);
});

test('base outside male, female, child names the allowed values', () => {
  const result = validateCharacter({ ...VALID, base: 'robot' });
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1, result.errors.join(' | '));
  assert.equal(result.errors[0], 'base: must be one of male, female, child');
});

test('an unexpected key in a character is named', () => {
  const result = validateCharacter({ ...VALID, wings: 'feathers' });
  assert.equal(result.errors.length, 1, result.errors.join(' | '));
  assert.equal(result.errors[0], 'unexpected key "wings"');
  const badOutfit = validateCharacter({ ...VALID, outfit: { ...VALID.outfit, cape: 'cape' } });
  assert.equal(badOutfit.errors.length, 1, badOutfit.errors.join(' | '));
  assert.equal(badOutfit.errors[0], 'outfit: unexpected key "cape"');
  const badColorKey = validateCharacter({ ...VALID, colors: { ...VALID.colors, primarry: 'red' } });
  assert.equal(badColorKey.errors.length, 1, badColorKey.errors.join(' | '));
  assert.equal(badColorKey.errors[0], 'colors: unexpected key "primarry"');
});

test('base and seed are required and the id pattern is enforced', () => {
  const noBase = validateCharacter({ id: 'joey', seed: 1 });
  assert.equal(noBase.errors.length, 1, noBase.errors.join(' | '));
  assert.ok(noBase.errors[0].includes("required property 'base'"), noBase.errors[0]);
  const badId = validateCharacter({ ...VALID, id: 'Joey Two' });
  assert.equal(badId.errors.length, 1, badId.errors.join(' | '));
});

test('loadCharacter accepts the documented cast format', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stickman-cast-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'characters'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'characters', 'joey.json'), JSON.stringify(VALID));
    const def = loadCharacter(root, dir, 'joey');
    assert.equal(def.base, 'male');
    assert.equal(def.seed, 3);
    assert.equal(def.outfit.bottom, 'pants');
    assert.equal(def.colors.primary, '#e0603a');
    assert.deepEqual(validateCharacter(JSON.parse(fs.readFileSync(path.join(dir, 'characters', 'joey.json'), 'utf8'))).errors, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('collectReferencedIds gathers wearables from the outfit format and skips empty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stickman-refs-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'characters'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'characters', 'mia.json'),
      JSON.stringify({ ...VALID, id: 'mia', base: 'female', outfit: { hair: 'long_hair', hat: 'empty', top: 'dress', bottom: 'skirt', shoes: 'boots', accessory: 'glasses' } }),
    );
    fs.writeFileSync(path.join(dir, 'shots', '001.json'), JSON.stringify({ id: '001', place: [{ id: 'b', asset: 'bench', pos: [0, 0, -2] }] }));
    const refs = collectReferencedIds(dir);
    assert.deepEqual(refs.assets, ['bench']);
    assert.deepEqual(refs.wearables, ['boots', 'dress', 'glasses', 'long_hair', 'skirt']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
