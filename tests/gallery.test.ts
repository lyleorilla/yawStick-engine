import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { assetCatalog, loadAsset, wearableCatalog } from '../src/core/catalog.js';
import { renderFrame, type Shot } from '../src/core/render.js';
import { repoRoot } from '../src/core/workspace.js';

const root = repoRoot();
const slotsModule = (await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href)) as {
  buildGallerySlots: (library: unknown, episode: unknown) => GallerySlot[];
};

type GallerySlot = {
  label: string;
  shot: Shot;
  t: number;
  cast?: boolean;
};

const library = {
  assets: assetCatalog(root).map((e) => e.id),
  wearables: wearableCatalog(root),
  assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
  wearableDefs: Object.fromEntries(
    Object.values(wearableCatalog(root))
      .flat()
      .filter((id) => id !== 'empty')
      .map((id) => [id, JSON.parse(readFileSync(path.join(root, 'library', 'wearables', `${id}.json`), 'utf8'))]),
  ),
};

const epDir = path.join(root, 'fixtures', 'sample-episode');
const episode = {
  slug: 'sample-episode',
  characters: ['joey', 'mia'].map((id) => JSON.parse(readFileSync(path.join(epDir, 'characters', `${id}.json`), 'utf8'))),
  shots: ['001', '002', '003'].map((id) => ({
    id,
    json: JSON.parse(readFileSync(path.join(epDir, 'shots', `${id}.json`), 'utf8')) as Shot,
  })),
};

const slots = slotsModule.buildGallerySlots(library, episode);

test('gallery-slots.js is a standalone browser module with no imports', () => {
  const source = readFileSync(path.join(root, 'src', 'web', 'gallery-slots.js'), 'utf8');
  assert.ok(!/\bimport\b|\brequire\b/.test(source), 'slot builders must not import anything');
});

test('slot inventory matches the agreed gallery spec', () => {
  const byKind = (prefix: string) => slots.filter((s) => s.label.startsWith(prefix)).length;
  assert.equal(slots.length, 7 + 2 + 19 + 3 + 22 + 5 + 3 + 120 + 9, 'total tiles');
  assert.equal(byKind('asset '), 7);
  assert.equal(byKind('scale '), 2);
  assert.equal(byKind('wearable '), 19);
  assert.equal(byKind('hat over '), 3);
  assert.equal(byKind('head '), 22);
  assert.equal(byKind('face '), 5);
  assert.equal(byKind('mouth '), 3);
  assert.equal(byKind('clip '), 12 * 5 * 2);
  assert.equal(byKind('sample shot '), 9);
  const labels = new Set(slots.map((s) => s.label));
  assert.equal(labels.size, slots.length, 'labels unique');
  for (const slot of slots) {
    assert.ok(slot.label.length > 0, 'every tile carries a visible id label');
    assert.ok(Number.isFinite(slot.t) && slot.t >= 0 && slot.t < slot.shot.duration_s, slot.label);
  }
});

test('every wearable appears alone on the mannequin', () => {
  const wearableIds = new Set(Object.values(wearableCatalog(root)).flat().filter((id) => id !== 'empty'));
  assert.equal(wearableIds.size, 19);
  for (const id of wearableIds) {
    assert.ok(slots.some((s) => s.label === `wearable ${id}`), `${id} has a solo tile`);
  }
});

test('every slot renders a finite frame through the browser core', () => {
  const ctx = { assets: Object.fromEntries(Object.entries(library.assetDefs)) };
  for (const slot of slots) {
    const frame = renderFrame(slot.shot, slot.t, ctx);
    assert.ok(Number.isFinite(frame.camera.pos[0] + frame.camera.pos[1] + frame.camera.pos[2]), slot.label);
    for (const actor of frame.actors) {
      for (const joint of Object.values(actor.positions)) {
        for (const value of joint) {
          assert.ok(Number.isFinite(value), `${slot.label}: non-finite joint position`);
        }
      }
    }
  }
});

test('sample tiles reuse the real fixture shots and mark themselves as cast', () => {
  const samples = slots.filter((s) => s.label.startsWith('sample shot '));
  assert.equal(samples.every((s) => s.cast === true), true);
  assert.equal(samples.every((s) => episode.shots.some((e) => e.json === s.shot)), true, 'no copied shots');
});
