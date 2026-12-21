import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { repoRoot } from '../src/core/workspace.js';

const ROOTS = ['src/core/render.js', 'src/core/report.js', 'src/core/outfit.js'];

const BUILTINS = new Set([
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto',
  'dgram', 'diagnostics_channel', 'dns', 'domain', 'events', 'fs', 'http', 'http2', 'https',
  'inspector', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'punycode', 'querystring',
  'readline', 'repl', 'sqlite', 'stream', 'string_decoder', 'sys', 'test_runner', 'timers', 'tls',
  'trace_events', 'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
]);

const IMPORT_RE = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g;

function importsOf(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = IMPORT_RE.exec(source))) out.push(m[1]);
  return out;
}

function offending(spec: string): string | null {
  if (spec.startsWith('node:')) return spec;
  if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/')) return null;
  const base = spec.split('/')[0];
  if (BUILTINS.has(base)) return spec;
  return spec;
}

test('browser core import graph (render, report, outfit + transitive) has no node: or bare imports', () => {
  const dist = path.join(repoRoot(), 'dist');
  const seen = new Set<string>();
  const queue = ROOTS.map((r) => path.join(dist, r));
  const offenders: string[] = [];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    assert.ok(existsSync(file), `missing compiled core file ${path.relative(repoRoot(), file)} — run tsc`);
    for (const spec of importsOf(file)) {
      const bad = offending(spec);
      if (bad !== null) {
        offenders.push(`${path.relative(repoRoot(), file)} imports ${bad}`);
        continue;
      }
      queue.push(path.resolve(path.dirname(file), spec));
    }
  }
  assert.deepEqual(offenders, [], 'browser-loaded core must be pure; data comes in via ctx');
  assert.ok(seen.size >= 8, `scan traversed only ${seen.size} files — expected the full core graph`);
});

test('render/report/outfit receive all filesystem data via arguments, not internal reads', () => {
  const dist = path.join(repoRoot(), 'dist', 'src', 'core');
  for (const name of ['render.js', 'report.js', 'outfit.js']) {
    const source = readFileSync(path.join(dist, name), 'utf8');
    assert.ok(!/\breadFileSync\b|\bwriteFileSync\b|\breaddirSync\b|\bexistsSync\b/.test(source), `${name} performs its own filesystem access`);
  }
});
