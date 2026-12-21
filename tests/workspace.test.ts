import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  defaultWorkspacePath,
  repoRoot,
  repoRootFromImportMeta,
  resolveEpisodeDir,
  resolveWorkspace,
} from '../src/core/workspace.js';

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'stickman-ws-test-'));
}

test('repoRootFromImportMeta walks up to the package.json directory', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'a', 'b', 'c'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  const fakeUrl = pathToFileURL(path.join(dir, 'a', 'b', 'c', 'x.js')).href;
  assert.equal(repoRootFromImportMeta(fakeUrl), dir);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('repoRootFromImportMeta throws when no package.json is above', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'a'), { recursive: true });
  const fakeUrl = pathToFileURL(path.join(dir, 'a', 'x.js')).href;
  assert.throws(() => repoRootFromImportMeta(fakeUrl), /repo root not found/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('repoRoot() resolves this repo without using cwd', () => {
  const root = repoRoot();
  assert.equal(fs.existsSync(path.join(root, 'package.json')), true);
  assert.equal(fs.existsSync(path.join(root, 'BUILD_PROMPT.md')), true);
  assert.equal(fs.existsSync(path.join(root, 'SKILL.md')), true);
});

test('defaultWorkspacePath is ~/Stickman Productions', () => {
  assert.equal(defaultWorkspacePath('/home/u'), path.join('/home/u', 'Stickman Productions'));
});

test('resolveWorkspace honours an absolute env override and creates episodes/ only', () => {
  const ws = tmp();
  const resolved = resolveWorkspace(repoRoot(), { STICKMAN_PRODUCTIONS_DIR: ws });
  assert.equal(fs.existsSync(path.join(ws, 'episodes')), true);
  assert.equal(path.isAbsolute(resolved), true);
  assert.equal(resolved, fs.realpathSync(ws));
  fs.rmSync(ws, { recursive: true, force: true });
});

test('resolveWorkspace falls back to the default path under an injected home', () => {
  const home = tmp();
  fs.mkdirSync(path.join(home, 'Stickman Productions'), { recursive: true });
  const resolved = resolveWorkspace(repoRoot(), {}, home);
  assert.equal(resolved, fs.realpathSync(path.join(home, 'Stickman Productions')));
  assert.equal(fs.existsSync(path.join(home, 'Stickman Productions', 'episodes')), true);
  fs.rmSync(home, { recursive: true, force: true });
});

test('resolveWorkspace rejects a relative env override', () => {
  assert.throws(() => resolveWorkspace(repoRoot(), { STICKMAN_PRODUCTIONS_DIR: 'relative/ws' }), /absolute/);
});

test('resolveWorkspace rejects a nonexistent workspace', () => {
  const missing = path.join(tmp(), 'does-not-exist');
  assert.throws(() => resolveWorkspace(repoRoot(), { STICKMAN_PRODUCTIONS_DIR: missing }), /does not exist/);
});

test('resolveWorkspace rejects a workspace inside the repo (git guard)', () => {
  const inside = path.join(repoRoot(), 'must-not-exist-ws');
  fs.mkdirSync(inside, { recursive: true });
  try {
    assert.throws(
      () => resolveWorkspace(repoRoot(), { STICKMAN_PRODUCTIONS_DIR: inside }),
      /outside the repo/,
    );
  } finally {
    fs.rmSync(inside, { recursive: true, force: true });
  }
});

test('resolveEpisodeDir accepts a slug into workspace episodes', () => {
  const ws = tmp();
  assert.equal(resolveEpisodeDir(repoRoot(), ws, 'demo'), path.join(fs.realpathSync(ws), 'episodes', 'demo'));
  fs.rmSync(ws, { recursive: true, force: true });
});

test('resolveEpisodeDir accepts an absolute path inside workspace episodes, .. staying inside is fine', () => {
  const ws = tmp();
  const ep = path.join(ws, 'episodes', 'demo');
  fs.mkdirSync(ep, { recursive: true });
  assert.equal(resolveEpisodeDir(repoRoot(), ws, ep), fs.realpathSync(ep));
  assert.equal(
    resolveEpisodeDir(repoRoot(), ws, path.join(ws, 'episodes', 'demo', '..', 'demo2')),
    path.join(fs.realpathSync(ws), 'episodes', 'demo2'),
  );
  fs.rmSync(ws, { recursive: true, force: true });
});

test('resolveEpisodeDir allows fixtures/sample-episode and rejects other repo paths', () => {
  const ws = tmp();
  const root = repoRoot();
  const fx = resolveEpisodeDir(root, ws, path.join(root, 'fixtures', 'sample-episode'));
  assert.equal(fx, path.join(root, 'fixtures', 'sample-episode'));
  assert.throws(() => resolveEpisodeDir(root, ws, path.join(root, 'evil-episode')), /inside the repo/);
  assert.throws(() => resolveEpisodeDir(root, ws, path.join(root, 'src', 'core')), /inside the repo/);
  assert.throws(() => resolveEpisodeDir(root, ws, root), /inside the repo/);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('resolveEpisodeDir rejects slug traversal (no separators, no ..)', () => {
  const ws = tmp();
  assert.throws(() => resolveEpisodeDir(repoRoot(), ws, '../escape'));
  assert.throws(() => resolveEpisodeDir(repoRoot(), ws, 'a/b'));
  assert.throws(() => resolveEpisodeDir(repoRoot(), ws, '..'));
  fs.rmSync(ws, { recursive: true, force: true });
});

test('resolveEpisodeDir rejects an absolute path that escapes workspace episodes via ..', () => {
  const ws = tmp();
  const escape = path.join(ws, 'episodes', 'x', '..', '..', '..', 'escape');
  assert.throws(() => resolveEpisodeDir(repoRoot(), ws, escape));
  const repoEscape = path.join(repoRoot(), 'fixtures', '..', 'evil');
  assert.throws(() => resolveEpisodeDir(repoRoot(), ws, repoEscape), /inside the repo/);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('resolveEpisodeDir rejects relative and malformed arguments', () => {
  const ws = tmp();
  assert.throws(() => resolveEpisodeDir(repoRoot(), ws, 'Bad Slug'));
  assert.throws(() => resolveEpisodeDir(repoRoot(), ws, ''));
  assert.throws(() => resolveEpisodeDir(repoRoot(), ws, os.tmpdir()));
  fs.rmSync(ws, { recursive: true, force: true });
});
