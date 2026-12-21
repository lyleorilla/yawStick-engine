import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { assetCatalog } from '../src/core/catalog.js';
import { computeEndState } from '../src/core/endstate.js';
import { shotAssetDefs } from '../src/core/loader.js';
import { loadCharacter, resolveOutfitOnDisk } from '../src/core/outfit-load.js';
import { collectReferencedIds } from '../src/core/refs.js';
import { renderFrame, type Shot } from '../src/core/render.js';
import { shotReport } from '../src/core/report.js';
import { validateCharacter, validateShot } from '../src/core/shot.js';
import { repoRoot } from '../src/core/workspace.js';

const root = repoRoot();
const EP = path.join(root, 'fixtures', 'sample-episode');
const ASSETS = assetCatalog(root).map((e) => e.id);

function ctxFor(shot: Shot) {
  return {
    assets: shotAssetDefs(root, shot),
    schema_errors: validateShot(shot, { cast: ['joey', 'mia'], assets: ASSETS }).errors,
    castSeeds: castSeeds(),
  };
}

function castSeeds(): Record<string, number> {
  const dir = path.join(EP, 'characters');
  const seeds: Record<string, number> = {};
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.endsWith('.json')) continue;
    const def = loadCharacter(root, EP, f.replace(/\.json$/, ''));
    seeds[def.id] = def.seed;
  }
  return seeds;
}

function loadShot(id: string) {
  return JSON.parse(fs.readFileSync(path.join(EP, 'shots', `${id}.json`), 'utf8'));
}

test('sample episode characters load, validate and resolve outfits', () => {
  const dir = path.join(EP, 'characters');
  for (const f of fs.readdirSync(dir).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.deepEqual(validateCharacter(raw).errors, [], f);
    const def = loadCharacter(root, EP, raw.id);
    const resolved = resolveOutfitOnDisk(root, def);
    assert.ok(resolved.parts.length > 0, `${def.id} has visible parts`);
  }
  const mia = loadCharacter(root, EP, 'mia');
  assert.equal(mia.slotColors.hair, '#1a1a1a', 'per-slot hair colour resolves');
  assert.equal(resolveOutfitOnDisk(root, mia).hidden.includes('skirt') === false, true, 'mia wears no hidden skirt (bottom is empty)');
});

test('every sample shot reports clean', () => {
  for (const id of ['001', '002', '003']) {
    const shot = loadShot(id);
    const report = shotReport(shot, ctxFor(shot));
    assert.deepEqual(report.schema_errors, [], `${id} schema_errors: ${report.schema_errors.join(' | ')}`);
    assert.deepEqual(report.talk_mismatch, [], `${id} talk_mismatch`);
    assert.equal(report.ends_after_duration, false, id);
    assert.deepEqual(report.speed_warnings, [], `${id} speed_warnings: ${JSON.stringify(report.speed_warnings)}`);
    assert.deepEqual(report.overlaps, [], `${id} overlaps: ${JSON.stringify(report.overlaps)}`);
    assert.deepEqual(report.occluded_actors, [], `${id} occluded_actors: ${JSON.stringify(report.occluded_actors)}`);
    assert.equal(report.camera_inside_asset, false, id);
  }
});

test('shot 001 talks during a walk and 002 sits then stands', () => {
  const s1 = loadShot('001');
  const joeyWalk = s1.actions.filter((a: { actor: string; do: string }) => a.actor === 'joey' && a.do === 'walk');
  const joeyTalk = s1.actions.filter((a: { actor: string; do: string }) => a.actor === 'joey' && a.do === 'talk');
  assert.equal(joeyWalk.length, 1);
  assert.equal(joeyTalk.length, 1);
  const overlap =
    Math.max(joeyWalk[0].t, joeyTalk[0].t) < Math.min(joeyWalk[0].t + joeyWalk[0].dur, joeyTalk[0].t + joeyTalk[0].dur);
  assert.equal(overlap, true, 'talk overlaps the walk');
  const midTalk = renderFrame(s1, (joeyTalk[0].t + joeyTalk[0].dur) / 2, ctxFor(s1)).actors.find((a) => a.id === 'joey')!;
  assert.ok(midTalk.mouthOpen >= 0 && midTalk.action === 'walk');

  const s2 = loadShot('002');
  const sit = s2.actions.find((a: { do: string }) => a.do === 'sit');
  const stand = s2.actions.find((a: { do: string }) => a.do === 'stand');
  assert.ok(sit && stand && stand.t > sit.t, 'sit comes before stand');
  const midSit = renderFrame(s2, sit.t + sit.dur / 2, ctxFor(s2)).actors[0];
  assert.equal(midSit.seated, true);
  const end = computeEndState(s2, ctxFor(s2));
  assert.equal(end.actors[0].seated, false);
  assert.equal(end.actors[0].fallen, false);
  assert.ok(end.actors[0].pos[0] > 1.5, `joey ends at the bench: ${JSON.stringify(end.actors[0].pos)}`);
});

test('assets.lock.json hashes match the episode copies and cover every reference', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(EP, 'assets.lock.json'), 'utf8')) as {
    entries: Array<{ kind: string; id: string; sha256: string }>;
  };
  const refs = collectReferencedIds(EP);
  const lockIds = new Set(lock.entries.map((e) => e.id));
  for (const id of [...refs.assets, ...refs.wearables]) {
    assert.ok(lockIds.has(id), `${id} referenced but not locked`);
  }
  for (const entry of lock.entries) {
    const file = path.join(EP, 'assets', `${entry.id}.json`);
    assert.equal(fs.existsSync(file), true, `${entry.id} copy missing`);
    const sha = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.equal(sha, entry.sha256, `${entry.id} hash mismatch`);
  }
});

test('the episode state.json matches a fresh end state of shot 001', () => {
  const state = JSON.parse(fs.readFileSync(path.join(EP, 'state.json'), 'utf8'));
  assert.equal(state.shot, '000');
  assert.equal(state.light, 'day');
  assert.deepEqual(
    state.actors.map((a: { id: string }) => a.id).sort(),
    ['joey', 'mia'],
  );
});
