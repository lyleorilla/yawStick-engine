import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pruneAssets, pullAssets } from '../src/core/library.js';
import { collectReferencedIds } from '../src/core/refs.js';

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'stickman-assets-test-'));
}

function sha256File(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

type Fixture = {
  root: string;
  ws: string;
  ep: string;
};

function makeFixture(): Fixture {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'fake-repo', version: '3.2.1' }));
  fs.mkdirSync(path.join(root, 'library', 'assets'), { recursive: true });
  fs.mkdirSync(path.join(root, 'library', 'wearables'), { recursive: true });
  for (const id of ['house_small', 'tree_lowpoly']) {
    fs.writeFileSync(path.join(root, 'library', 'assets', `${id}.json`), JSON.stringify({ id }));
  }
  for (const id of ['boy_hair', 'girl_hair', 'tshirt', 'jacket']) {
    fs.writeFileSync(path.join(root, 'library', 'wearables', `${id}.json`), JSON.stringify({ id }));
  }
  const ws = tmp();
  fs.mkdirSync(path.join(ws, 'episodes', 'demo', 'characters'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'episodes', 'demo', 'shots'), { recursive: true });
  const ep = path.join(ws, 'episodes', 'demo');
  fs.writeFileSync(
    path.join(ep, 'characters', 'joey.json'),
    JSON.stringify({
      id: 'joey',
      body: '#2b2b2b',
      hair: { id: 'boy_hair', color: '#5a3a1a' },
      hat: { id: 'empty' },
      top: { id: 'tshirt', color: '#e0603a' },
      bottom: { id: 'empty' },
      shoes: { id: 'empty' },
      accessory: { id: 'empty' },
    }),
  );
  fs.writeFileSync(
    path.join(ep, 'characters', 'mae.json'),
    JSON.stringify({
      id: 'mae',
      body: '#444444',
      hair: { id: 'girl_hair', color: '#111111' },
      hat: { id: 'empty' },
      top: { id: 'jacket', color: '#3a5ae0' },
      bottom: { id: 'empty' },
      shoes: { id: 'empty' },
      accessory: { id: 'empty' },
    }),
  );
  fs.writeFileSync(
    path.join(ep, 'shots', '001.json'),
    JSON.stringify({
      id: '001',
      place: [
        { id: 'h1', asset: 'house_small', pos: [0, 0, -6] },
        { id: 't1', asset: 'tree_lowpoly', pos: [3, 0, -8] },
      ],
      actors: [{ id: 'joey', character: 'joey' }],
    }),
  );
  fs.writeFileSync(
    path.join(ep, 'shots', '002.json'),
    JSON.stringify({ id: '002', place: [{ id: 'h1', asset: 'house_small', pos: [0, 0, -6] }] }),
  );
  return { root, ws, ep };
}

test('collectReferencedIds gathers shot assets and character wearables, skipping the virtual empty id', () => {
  const fx = makeFixture();
  const refs = collectReferencedIds(fx.ep);
  assert.deepEqual(refs.assets, ['house_small', 'tree_lowpoly']);
  assert.deepEqual(refs.wearables, ['boy_hair', 'girl_hair', 'jacket', 'tshirt']);
  fs.rmSync(fx.root, { recursive: true, force: true });
  fs.rmSync(fx.ws, { recursive: true, force: true });
});

test('pullAssets copies exactly the referenced ids and records matching hashes and version', () => {
  const fx = makeFixture();
  const lock = pullAssets({ repoRoot: fx.root, episodeDir: fx.ep });
  const files = fs.readdirSync(path.join(fx.ep, 'assets')).sort();
  assert.deepEqual(files, [
    'boy_hair.json',
    'girl_hair.json',
    'house_small.json',
    'jacket.json',
    'tree_lowpoly.json',
    'tshirt.json',
  ]);
  assert.equal(lock.entries.length, 6);
  for (const entry of lock.entries) {
    assert.equal(entry.libraryVersion, '3.2.1');
    const episodeFile = path.join(fx.ep, 'assets', `${entry.id}.json`);
    const libraryFile = path.join(fx.root, 'library', entry.kind === 'asset' ? 'assets' : 'wearables', `${entry.id}.json`);
    assert.equal(entry.sha256, sha256File(episodeFile));
    assert.equal(entry.sha256, sha256File(libraryFile));
  }
  const onDisk = JSON.parse(fs.readFileSync(path.join(fx.ep, 'assets.lock.json'), 'utf8'));
  assert.deepEqual(onDisk, lock);
  fs.rmSync(fx.root, { recursive: true, force: true });
  fs.rmSync(fx.ws, { recursive: true, force: true });
});

test('pruneAssets removes only lock-tracked copies that are no longer referenced', () => {
  const fx = makeFixture();
  pullAssets({ repoRoot: fx.root, episodeDir: fx.ep });
  fs.rmSync(path.join(fx.ep, 'characters', 'mae.json'));
  fs.rmSync(path.join(fx.ep, 'shots', '002.json'));
  const stray = path.join(fx.ep, 'assets', 'third_party_prop.json');
  fs.writeFileSync(stray, JSON.stringify({ note: 'downloaded by hand, not a library copy' }));
  const { removed } = pruneAssets({ repoRoot: fx.root, episodeDir: fx.ep });
  assert.deepEqual(removed, ['girl_hair', 'jacket']);
  const files = fs.readdirSync(path.join(fx.ep, 'assets')).sort();
  assert.deepEqual(files, ['boy_hair.json', 'house_small.json', 'third_party_prop.json', 'tree_lowpoly.json', 'tshirt.json']);
  const lock = JSON.parse(fs.readFileSync(path.join(fx.ep, 'assets.lock.json'), 'utf8'));
  assert.deepEqual(
    lock.entries.map((e: { id: string }) => e.id).sort(),
    ['boy_hair', 'house_small', 'tree_lowpoly', 'tshirt'],
  );
  fs.rmSync(fx.root, { recursive: true, force: true });
  fs.rmSync(fx.ws, { recursive: true, force: true });
});

test('pullAssets treats an existing untracked episode file as satisfied', () => {
  const fx = makeFixture();
  fs.writeFileSync(
    path.join(fx.ep, 'characters', 'local.json'),
    JSON.stringify({ id: 'local', accessory: { id: 'custom_cape' } }),
  );
  const localFile = path.join(fx.ep, 'assets', 'custom_cape.json');
  fs.mkdirSync(path.join(fx.ep, 'assets'), { recursive: true });
  fs.writeFileSync(localFile, JSON.stringify({ id: 'custom_cape', note: 'episode-local, not from the library' }));
  const lock = pullAssets({ repoRoot: fx.root, episodeDir: fx.ep });
  assert.equal(lock.entries.some((e) => e.id === 'custom_cape'), false);
  assert.equal(fs.readFileSync(localFile, 'utf8').includes('episode-local'), true);
  fs.rmSync(fx.root, { recursive: true, force: true });
  fs.rmSync(fx.ws, { recursive: true, force: true });
});

test('pullAssets still fails when a lock-tracked id has no library file', () => {
  const fx = makeFixture();
  pullAssets({ repoRoot: fx.root, episodeDir: fx.ep });
  fs.rmSync(path.join(fx.root, 'library', 'wearables', 'tshirt.json'));
  assert.throws(() => pullAssets({ repoRoot: fx.root, episodeDir: fx.ep }), /missing library files: wearables\/tshirt/);
  fs.rmSync(fx.root, { recursive: true, force: true });
  fs.rmSync(fx.ws, { recursive: true, force: true });
});

test('pullAssets fails loudly listing every missing library file', () => {
  const fx = makeFixture();
  fs.rmSync(path.join(fx.root, 'library', 'wearables', 'jacket.json'));
  assert.throws(() => pullAssets({ repoRoot: fx.root, episodeDir: fx.ep }), /missing library files: wearables\/jacket/);
  fs.rmSync(fx.root, { recursive: true, force: true });
  fs.rmSync(fx.ws, { recursive: true, force: true });
});

test('pullAssets rejects an asset and wearable id collision', () => {
  const fx = makeFixture();
  fs.writeFileSync(path.join(fx.root, 'library', 'assets', 'dup.json'), JSON.stringify({ id: 'dup' }));
  fs.writeFileSync(path.join(fx.root, 'library', 'wearables', 'dup.json'), JSON.stringify({ id: 'dup' }));
  fs.writeFileSync(
    path.join(fx.ep, 'shots', '003.json'),
    JSON.stringify({ id: '003', place: [{ id: 'd', asset: 'dup', pos: [0, 0, -6] }] }),
  );
  fs.writeFileSync(
    path.join(fx.ep, 'characters', 'dupe.json'),
    JSON.stringify({ id: 'dupe', hair: { id: 'dup' } }),
  );
  assert.throws(() => pullAssets({ repoRoot: fx.root, episodeDir: fx.ep }), /collision: dup/);
  fs.rmSync(fx.root, { recursive: true, force: true });
  fs.rmSync(fx.ws, { recursive: true, force: true });
});

test('pullAssets rejects ids that could escape the library directory', () => {
  const fx = makeFixture();
  fs.writeFileSync(
    path.join(fx.ep, 'shots', '004.json'),
    JSON.stringify({ id: '004', place: [{ id: 'e', asset: '../../evil', pos: [0, 0, -6] }] }),
  );
  assert.throws(() => pullAssets({ repoRoot: fx.root, episodeDir: fx.ep }), /invalid library id/);
  fs.rmSync(fx.root, { recursive: true, force: true });
  fs.rmSync(fx.ws, { recursive: true, force: true });
});
