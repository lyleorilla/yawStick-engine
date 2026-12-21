import assert from 'node:assert/strict';
import test from 'node:test';
import { assetCatalog, loadAsset, loadWearable, partAabb, wearableCatalog } from '../src/core/catalog.js';
import { SLOTS } from '../src/core/refs.js';
import { HEAD_BBOX, RIG_JOINTS } from '../src/core/rig.js';
import { repoRoot } from '../src/core/workspace.js';

const root = repoRoot();

const ASSET_IDS = ['bench', 'fence', 'ground', 'house_small', 'lamp_post', 'road_straight', 'tree_lowpoly'];
const WALKABLE = new Set(['ground', 'road_straight']);

function insideBounds(min: number[], max: number[], lo: number[], hi: number[]): boolean {
  return lo.every((v, i) => min[i] >= v - 1e-9) && hi.every((v, i) => max[i] <= v + 1e-9);
}

test('every library asset loads with parts inside its declared bbox and palette-safe colours', () => {
  assert.deepEqual(assetCatalog(root).map((e) => e.id), ASSET_IDS);
  for (const id of ASSET_IDS) {
    const def = loadAsset(root, id);
    assert.equal(def.id, id);
    const [w, h, d] = def.bbox;
    assert.equal(def.parts.length >= 1 && def.parts.length <= 24, true, id);
    for (const part of def.parts) {
      const { min, max } = partAabb(part);
      assert.equal(insideBounds(min, max, [-w / 2, 0, -d / 2], [w / 2, h, d / 2]), true, `${id}: part outside bbox`);
      assert.notEqual(part.color, undefined, id);
    }
  }
});

test('only ground and road_straight are walkable', () => {
  for (const id of ASSET_IDS) {
    assert.equal(loadAsset(root, id).walkable, WALKABLE.has(id), id);
  }
});

test('every wearable loads with a valid slot, anchor, non-empty parts and resolvable hides', () => {
  const cat = wearableCatalog(root);
  const fileIds: string[] = [];
  for (const slot of SLOTS) {
    for (const id of cat[slot]) {
      if (id !== 'empty') fileIds.push(id);
    }
  }
  for (const id of fileIds) {
    const def = loadWearable(root, id);
    assert.equal(def.id, id);
    assert.equal((SLOTS as readonly string[]).includes(def.slot), true, id);
    assert.equal((RIG_JOINTS as readonly string[]).includes(def.anchor), true, id);
    assert.equal(def.parts.length >= 1 && def.parts.length <= 12, true, id);
    for (const h of def.hides) {
      const ok = (SLOTS as readonly string[]).includes(h) || fileIds.includes(h) || h === 'empty';
      assert.equal(ok, true, `${id}: hides entry ${h} is neither a slot nor a wearable id`);
    }
  }
});

test('every hat hides the hair slot', () => {
  for (const id of wearableCatalog(root).hat) {
    if (id === 'empty') continue;
    assert.equal(loadWearable(root, id).hides.includes('hair'), true, id);
  }
});

test('dress hides the bottom slot', () => {
  assert.equal(loadWearable(root, 'dress').hides.includes('bottom'), true);
});

test('limb wearables anchor on the left twin and wrap bones via fit where needed', () => {
  assert.equal(loadWearable(root, 'pants').anchor, 'upper_leg_l');
  assert.equal(loadWearable(root, 'pants').parts.some((p) => p.fit === 'bone'), true);
  assert.equal(loadWearable(root, 'shorts').anchor, 'upper_leg_l');
  assert.equal(loadWearable(root, 'shorts').parts.some((p) => p.fit === 'bone'), true);
  assert.equal(loadWearable(root, 'sneakers').anchor, 'foot_l');
  assert.equal(loadWearable(root, 'boots').anchor, 'foot_l');
  assert.equal(loadWearable(root, 'skirt').anchor, 'hips');
});

test('hair and hat parts stay inside the standard head bbox', () => {
  const [cx, cy, cz] = HEAD_BBOX.center;
  const [w, h, d] = HEAD_BBOX.size;
  for (const slot of ['hair', 'hat'] as const) {
    for (const id of wearableCatalog(root)[slot]) {
      if (id === 'empty') continue;
      for (const part of loadWearable(root, id).parts) {
        const { min, max } = partAabb(part);
        const ok = insideBounds(min, max, [cx - w / 2, cy - h / 2, cz - d / 2], [cx + w / 2, cy + h / 2, cz + d / 2]);
        assert.equal(ok, true, `${id}: part outside the standard head bbox`);
      }
    }
  }
});

test('catalogs list the full starting set with the virtual empty id per slot', () => {
  assert.deepEqual(wearableCatalog(root), {
    hair: ['boy_hair', 'empty', 'girl_hair', 'long_hair', 'mohawk'],
    hat: ['beanie', 'cap', 'cowboy_hat', 'empty', 'hat'],
    top: ['dress', 'empty', 'jacket', 'tshirt'],
    bottom: ['empty', 'pants', 'shorts', 'skirt'],
    shoes: ['boots', 'empty', 'sneakers'],
    accessory: ['backpack', 'empty', 'glasses', 'scarf'],
  });
});
