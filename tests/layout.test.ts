import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { repoRoot } from '../src/core/workspace.js';

function listTestSources(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) listTestSources(p, out);
    else if (entry.name.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

test('tests/ stays flat and every source test file has a compiled counterpart', () => {
  const root = repoRoot();
  const srcTests = listTestSources(path.join(root, 'tests'));
  const srcNames = srcTests.map((p) => path.basename(p).replace(/\.ts$/, '')).sort();
  const topLevelNames = fs
    .readdirSync(path.join(root, 'tests'))
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => f.replace(/\.ts$/, ''))
    .sort();
  assert.deepEqual(srcNames, topLevelNames);
  const compiledNames = fs
    .readdirSync(path.join(root, 'dist', 'tests'))
    .filter((f) => f.endsWith('.test.js'))
    .map((f) => f.replace(/\.js$/, ''))
    .sort();
  assert.deepEqual(compiledNames, srcNames);
});
