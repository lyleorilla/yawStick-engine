import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import test from 'node:test';
import { resolveFfmpeg } from '../src/core/ffmpeg.js';

test('resolveFfmpeg finds executable ffmpeg and ffprobe in PATH', () => {
  const { ffmpeg, ffprobe } = resolveFfmpeg();
  accessSync(ffmpeg, constants.X_OK);
  accessSync(ffprobe, constants.X_OK);
  assert.equal(path.basename(ffmpeg), 'ffmpeg');
  assert.equal(path.basename(ffprobe), 'ffprobe');
});

test('ffmpeg -hide_banner -filters lists astats, apad and anullsrc (Phase 7 needs them)', () => {
  const { ffmpeg } = resolveFfmpeg();
  const res = spawnSync(ffmpeg, ['-hide_banner', '-filters'], { encoding: 'utf8' });
  assert.equal(res.status, 0);
  const out = res.stdout ?? '';
  const found = ['astats', 'apad', 'anullsrc'].filter((f) => new RegExp(`\\b${f}\\b`).test(out));
  console.log('ffmpeg filter check (Phase 7 needs all three):', found.join(', '));
  assert.deepEqual(found, ['astats', 'apad', 'anullsrc']);
});

test('ffmpeg spawned with piped stdin reads frames and exits cleanly', async () => {
  const { ffmpeg } = resolveFfmpeg();
  const enc = spawn(
    ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=5', '-t', '0.4', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const dec = spawn(
    ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '5', '-i', 'pipe:0', '-f', 'null', '-'],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  );
  if (!enc.stdout || !dec.stdin) throw new Error('stdio pipes missing');
  let decErr = '';
  dec.stderr?.on('data', (d: Buffer) => {
    decErr += d.toString();
  });
  enc.stdout.pipe(dec.stdin);
  const [encCode] = await once(enc, 'close');
  const [decCode] = await once(dec, 'close');
  assert.equal(encCode, 0, `encoder exited ${encCode}`);
  assert.equal(decCode, 0, `decoder exited ${decCode}; stderr: ${decErr}`);
});
