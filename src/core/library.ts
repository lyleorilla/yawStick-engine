import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { collectReferencedIds } from './refs.js';

export type LockEntry = {
  kind: 'asset' | 'wearable';
  id: string;
  sha256: string;
  libraryVersion: string;
};

export type AssetsLock = {
  entries: LockEntry[];
};

const ID_RE = /^[a-z0-9_]{1,64}$/;

function readPackageVersion(repoRootDir: string): string {
  const pkg = JSON.parse(readFileSync(path.join(repoRootDir, 'package.json'), 'utf8')) as { version?: unknown };
  if (typeof pkg.version !== 'string' || pkg.version === '') {
    throw new Error(`package.json has no version field: ${repoRootDir}`);
  }
  return pkg.version;
}

function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function libraryFile(repoRootDir: string, kind: 'asset' | 'wearable', id: string): string {
  if (!ID_RE.test(id)) throw new Error(`invalid library id: ${JSON.stringify(id)}`);
  return path.join(repoRootDir, 'library', kind === 'asset' ? 'assets' : 'wearables', `${id}.json`);
}

export function pullAssets(opts: { repoRoot: string; episodeDir: string }): AssetsLock {
  const { repoRoot: root, episodeDir } = opts;
  const version = readPackageVersion(root);
  const refs = collectReferencedIds(episodeDir);

  const wanted: { kind: 'asset' | 'wearable'; id: string }[] = [
    ...refs.assets.map((id) => ({ kind: 'asset' as const, id })),
    ...refs.wearables.map((id) => ({ kind: 'wearable' as const, id })),
  ];

  const seen = new Set<string>();
  for (const w of wanted) {
    if (seen.has(w.id)) throw new Error(`asset and wearable id collision: ${w.id}`);
    seen.add(w.id);
  }

  const lockPath = path.join(episodeDir, 'assets.lock.json');
  const trackedIds = new Set<string>();
  if (existsSync(lockPath)) {
    const raw = JSON.parse(readFileSync(lockPath, 'utf8')) as AssetsLock;
    if (!Array.isArray(raw.entries)) throw new Error(`corrupt assets.lock.json: ${lockPath}`);
    for (const entry of raw.entries) trackedIds.add(entry.id);
  }

  const assetsDir = path.join(episodeDir, 'assets');
  const missing = wanted.filter((w) => {
    if (existsSync(libraryFile(root, w.kind, w.id))) return false;
    const localFile = path.join(assetsDir, `${w.id}.json`);
    return !existsSync(localFile) || trackedIds.has(w.id);
  });
  if (missing.length > 0) {
    throw new Error(
      `missing library files: ${missing.map((m) => `${m.kind === 'asset' ? 'assets' : 'wearables'}/${m.id}`).join(', ')}`,
    );
  }

  mkdirSync(assetsDir, { recursive: true });

  const entries: LockEntry[] = [];
  for (const w of wanted) {
    const src = libraryFile(root, w.kind, w.id);
    if (!existsSync(src)) continue;
    copyFileSync(src, path.join(assetsDir, `${w.id}.json`));
    entries.push({ kind: w.kind, id: w.id, sha256: sha256File(src), libraryVersion: version });
  }

  const lock: AssetsLock = { entries };
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
  return lock;
}

export function pruneAssets(opts: { repoRoot: string; episodeDir: string }): { removed: string[] } {
  const { episodeDir } = opts;
  const lockPath = path.join(episodeDir, 'assets.lock.json');
  if (!existsSync(lockPath)) return { removed: [] };

  const refs = collectReferencedIds(episodeDir);
  const referenced = new Set([...refs.assets, ...refs.wearables]);

  const raw = JSON.parse(readFileSync(lockPath, 'utf8')) as AssetsLock;
  if (!Array.isArray(raw.entries)) throw new Error(`corrupt assets.lock.json: ${lockPath}`);

  const assetsDir = path.join(episodeDir, 'assets');
  const removed: string[] = [];
  const kept: LockEntry[] = [];
  for (const entry of raw.entries) {
    if (referenced.has(entry.id)) {
      kept.push(entry);
      continue;
    }
    const file = path.join(assetsDir, `${entry.id}.json`);
    if (existsSync(file)) {
      rmSync(file);
      removed.push(entry.id);
    }
  }
  writeFileSync(lockPath, JSON.stringify({ entries: kept }, null, 2) + '\n');
  return { removed };
}
