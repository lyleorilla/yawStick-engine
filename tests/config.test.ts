import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_CONFIG, readConfig, writeConfig } from '../src/core/config.js';

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'stickman-config-test-'));
}

test('readConfig returns defaults when config.json is missing', () => {
  const ws = tmp();
  assert.deepEqual(readConfig(ws), DEFAULT_CONFIG);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('writeConfig creates the file at mode 600 and round-trips the key', () => {
  const ws = tmp();
  const cfg = { baseUrl: 'http://localhost:9999/v1', apiKey: 'sk-secret', model: 'test-model' };
  writeConfig(ws, cfg);
  const p = path.join(ws, 'config.json');
  assert.equal(fs.statSync(p).mode & 0o777, 0o600);
  assert.deepEqual(readConfig(ws), cfg);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('writeConfig on an existing world-readable file restores mode 600', () => {
  const ws = tmp();
  const p = path.join(ws, 'config.json');
  fs.writeFileSync(p, '{}', { mode: 0o644 });
  writeConfig(ws, { ...DEFAULT_CONFIG, model: 'm' });
  assert.equal(fs.statSync(p).mode & 0o777, 0o600);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('readConfig falls back to defaults for an invalid baseUrl or blank model', () => {
  const ws = tmp();
  fs.writeFileSync(path.join(ws, 'config.json'), JSON.stringify({ baseUrl: 'ftp://x', model: '' }));
  const cfg = readConfig(ws);
  assert.equal(cfg.baseUrl, DEFAULT_CONFIG.baseUrl);
  assert.equal(cfg.model, DEFAULT_CONFIG.model);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('writeConfig rejects a non-http baseUrl', () => {
  const ws = tmp();
  assert.throws(() => writeConfig(ws, { ...DEFAULT_CONFIG, baseUrl: 'nope' }), /http\(s\)/);
  fs.rmSync(ws, { recursive: true, force: true });
});
