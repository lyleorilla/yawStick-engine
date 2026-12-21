import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SLUG_RE = /^[a-z0-9][a-z0-9_-]*$/;

export function isSlug(s: string): boolean {
  return SLUG_RE.test(s);
}

export function repoRootFromImportMeta(importMetaUrl: string): string {
  let dir = path.dirname(fileURLToPath(importMetaUrl));
  for (;;) {
    if (existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`repo root not found (no package.json) above ${importMetaUrl}`);
    dir = parent;
  }
}

export function repoRoot(): string {
  return repoRootFromImportMeta(import.meta.url);
}

export function defaultWorkspacePath(home: string = homedir()): string {
  return path.join(home, 'Stickman Productions');
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isStrictlyInside(parent: string, child: string): boolean {
  return child !== parent && isInside(parent, child);
}

function realpathBest(p: string): string {
  const rest: string[] = [];
  let cur = p;
  while (!existsSync(cur)) {
    rest.unshift(path.basename(cur));
    const parent = path.dirname(cur);
    if (parent === cur) return p;
    cur = parent;
  }
  return path.join(realpathSync(cur), ...rest);
}

export function resolveWorkspace(
  repoRootDir: string,
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): string {
  const configured = env.STICKMAN_PRODUCTIONS_DIR?.trim();
  const ws = configured ? configured : defaultWorkspacePath(home);
  if (!path.isAbsolute(ws)) throw new Error(`workspace must be an absolute path: ${ws}`);
  if (!existsSync(ws)) throw new Error(`workspace does not exist: ${ws}`);
  const real = realpathSync(ws);
  const repoReal = realpathSync(repoRootDir);
  if (isInside(repoReal, real)) throw new Error(`workspace must be outside the repo: ${real}`);
  mkdirSync(path.join(real, 'episodes'), { recursive: true });
  return real;
}

export function resolveEpisodeDir(repoRootDir: string, workspace: string, arg: string): string {
  let target: string;
  if (SLUG_RE.test(arg)) {
    target = path.join(workspace, 'episodes', arg);
  } else if (path.isAbsolute(arg)) {
    target = path.normalize(arg);
  } else {
    throw new Error(`episode must be a slug or an absolute path: ${JSON.stringify(arg)}`);
  }
  const repoReal = realpathSync(repoRootDir);
  const probe = realpathBest(target);
  if (isStrictlyInside(path.join(repoReal, 'fixtures'), probe)) return probe;
  if (isInside(repoReal, probe)) throw new Error(`episode path inside the repo outside fixtures/ is not allowed: ${probe}`);
  if (isStrictlyInside(path.join(realpathSync(workspace), 'episodes'), probe)) return probe;
  throw new Error(`episode must live in <workspace>/episodes/ or the repo's fixtures/: ${probe}`);
}
