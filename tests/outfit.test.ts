import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveOutfit, loadCharacter, DEFAULT_OUTFITS, type CharacterDef } from '../src/core/outfit.js';
import { loadWearable } from '../src/core/catalog.js';
import { resolveCharacterColors } from '../src/core/style.js';
import { repoRoot } from '../src/core/workspace.js';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = repoRoot();

function character(partial: Partial<CharacterDef>): CharacterDef {
  const merged: CharacterDef = {
    id: 'test',
    base: 'female',
    colors: { skin: '#e8b98a', primary: '#3b62c9', secondary: '#f5f5f2' },
    seed: 7,
    outfit: {
      hair: 'girl_hair',
      hat: 'empty',
      top: 'tshirt',
      bottom: 'skirt',
      shoes: 'sneakers',
      accessory: 'empty',
    },
    ...partial,
  };
  merged.colors = resolveCharacterColors(merged.colors);
  return merged;
}

test('a hat over long hair keeps the back parts and hides only the crown', () => {
  const long = resolveOutfit(root, character({ outfit: { hair: 'long_hair', hat: 'hat', top: 'tshirt', bottom: 'skirt', shoes: 'sneakers', accessory: 'empty' } }));
  const longBack = long.parts.filter((p) => p.wearableId === 'long_hair');
  assert.equal(longBack.length, 1, 'the back box must survive');
  assert.equal(longBack[0].pos[2] < 0, true, 'surviving part must be the back one');
  const girl = resolveOutfit(root, character({ outfit: { hair: 'girl_hair', hat: 'hat', top: 'tshirt', bottom: 'skirt', shoes: 'sneakers', accessory: 'empty' } }));
  const girlBack = girl.parts.filter((p) => p.wearableId === 'girl_hair');
  assert.equal(girlBack.length, 2, 'both back twin cylinders must survive');
  assert.deepEqual(long.hidden, []);
});

test('a hat over mohawk hides it fully', () => {
  const resolved = resolveOutfit(root, character({ outfit: { hair: 'mohawk', hat: 'hat', top: 'tshirt', bottom: 'skirt', shoes: 'sneakers', accessory: 'empty' } }));
  assert.equal(resolved.parts.some((p) => p.wearableId === 'mohawk'), false);
  assert.deepEqual(resolved.hidden, ['mohawk']);
});

test('a dress hides the bottom slot', () => {
  const resolved = resolveOutfit(root, character({ outfit: { hair: 'girl_hair', hat: 'empty', top: 'dress', bottom: 'skirt', shoes: 'sneakers', accessory: 'empty' } }));
  assert.equal(resolved.parts.some((p) => p.slot === 'bottom'), false);
  assert.deepEqual(resolved.hidden, ['skirt']);
  assert.ok(resolved.parts.some((p) => p.wearableId === 'dress'));
});

test('resolved colors come from the character palette and unknown names fail clearly', () => {
  const resolved = resolveOutfit(root, character({ colors: { skin: '#e8b98a', primary: 'red', secondary: 'white' } }));
  const top = resolved.parts.find((p) => p.wearableId === 'tshirt')!;
  assert.equal(top.color, '#c93b3b');
  assert.throws(() => resolveOutfit(root, character({ colors: { skin: 'sparkle', primary: 'red', secondary: 'white' } })), /unknown colour "sparkle"/);
});

test('outfit parts carry per-part anchors and mirror to the right twin implicitly', () => {
  const resolved = resolveOutfit(root, character({ outfit: { hair: 'girl_hair', hat: 'empty', top: 'tshirt', bottom: 'pants', shoes: 'sneakers', accessory: 'empty' } }));
  const pants = resolved.parts.filter((p) => p.wearableId === 'pants');
  const anchors = new Set(pants.map((p) => p.anchor));
  assert.deepEqual([...anchors].sort(), ['lower_leg_l', 'upper_leg_l']);
});

test('defaults fill unset slots per base kind', () => {
  assert.equal(DEFAULT_OUTFITS.male.hair, 'boy_hair');
  assert.equal(DEFAULT_OUTFITS.female.bottom, 'skirt');
  assert.equal(DEFAULT_OUTFITS.child.bottom, 'shorts');
});

test('loadCharacter validates ids, colours and wearable slots', () => {
  const dir = path.join(os.tmpdir(), `stickman-outfit-test-${process.pid}`);
  mkdirSync(path.join(dir, 'characters'), { recursive: true });
  try {
    writeFileSync(path.join(dir, 'characters', 'joey.json'), JSON.stringify({
      id: 'joey', base: 'male', seed: 3,
      colors: { skin: 'tan', primary: 'navy', secondary: 'white' },
      outfit: { hat: 'cap', top: 'jacket' },
    }));
    const def = loadCharacter(root, dir, 'joey');
    assert.equal(def.outfit.hair, 'boy_hair');
    assert.equal(def.outfit.hat, 'cap');
    assert.equal(def.outfit.top, 'jacket');
    assert.equal(def.colors.primary, '#26324f');
    assert.throws(() => loadCharacter(root, dir, 'nobody'), /ENOENT|no such file|failed/i);
    writeFileSync(path.join(dir, 'characters', 'bad.json'), JSON.stringify({ id: 'bad', base: 'robot', seed: 1 }));
    assert.throws(() => loadCharacter(root, dir, 'bad'), /base must be/);
    writeFileSync(path.join(dir, 'characters', 'bad2.json'), JSON.stringify({ id: 'bad2', base: 'male', seed: 1, outfit: { top: 'mohawk' } }));
    assert.throws(() => loadCharacter(root, dir, 'bad2'), /not a wearable in the top slot/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
