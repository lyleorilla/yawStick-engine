import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildEncodeArgs, buildProbeArgs, parseProbeVideo, resolveFfmpeg } from '../src/core/ffmpeg.js';
import { PREVIEW_FPS, PREVIEW_HEIGHT, PREVIEW_WIDTH } from '../src/core/preview.js';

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

test('buildEncodeArgs uses the agreed encoder settings', () => {
  const args = buildEncodeArgs(360, 640, 15, '/tmp/out.mp4');
  assert.deepEqual(args, [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', '15', '-i', 'pipe:0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an',
    '-y', '/tmp/out.mp4',
  ]);
});

test('parseProbeVideo extracts dimensions, fps, frames and duration', () => {
  const json = JSON.stringify({
    streams: [{ codec_type: 'video', width: 360, height: 640, avg_frame_rate: '15/1', nb_frames: '38', duration: '2.533333' }],
    format: { duration: '2.533333' },
  });
  assert.deepEqual(parseProbeVideo(json), { width: 360, height: 640, fps: 15, frames: 38, duration: 2.533333 });
  assert.equal(parseProbeVideo('not json'), null);
  assert.equal(parseProbeVideo('{"streams":[{"codec_type":"audio"}]}'), null);
  assert.equal(parseProbeVideo('{"streams":[{"codec_type":"video","width":360}]}'), null);
});

// The real encode path: 12 testsrc JPEG frames (the same stream shape the
// browser uploads, minus the length prefixes which the server strips) piped
// through buildEncodeArgs, then verified with ffprobe.
test('testsrc JPEG frames encode to a 360x640 15 fps MP4 verified by ffprobe', async () => {
  const { ffmpeg, ffprobe } = resolveFfmpeg();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'stickman-encode-test-'));
  const outPath = path.join(dir, 'out.mp4');
  try {
    const enc = spawn(
      ffmpeg,
      ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc=size=${PREVIEW_WIDTH}x${PREVIEW_HEIGHT}:rate=${PREVIEW_FPS}`, '-t', '0.8', '-frames:v', '12', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const encOut: Buffer[] = [];
    enc.stdout?.on('data', (d: Buffer) => encOut.push(d));
    const [encCode] = await once(enc, 'close');
    assert.equal(encCode, 0, 'testsrc mjpeg encode failed');
    const jpegStream = Buffer.concat(encOut);
    assert.ok(jpegStream.length > 12 * 500, `suspiciously small JPEG stream: ${jpegStream.length} bytes`);

    const writer = spawn(ffmpeg, buildEncodeArgs(PREVIEW_WIDTH, PREVIEW_HEIGHT, PREVIEW_FPS, outPath), {
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let encErr = '';
    writer.stderr?.on('data', (d: Buffer) => {
      encErr += d.toString();
    });
    writer.stdin?.end(jpegStream);
    const [writerCode] = await once(writer, 'close');
    assert.equal(writerCode, 0, `encode failed: ${encErr}`);

    const probe = spawn(ffprobe, buildProbeArgs(outPath), { stdio: ['ignore', 'pipe', 'pipe'] });
    let probeOut = '';
    probe.stdout?.on('data', (d: Buffer) => {
      probeOut += d.toString();
    });
    const [probeCode] = await once(probe, 'close');
    assert.equal(probeCode, 0, 'ffprobe failed');
    const parsed = parseProbeVideo(probeOut);
    assert.ok(parsed, 'ffprobe output did not parse');
    assert.equal(parsed?.width, 360);
    assert.equal(parsed?.height, 640);
    assert.equal(parsed?.fps, 15);
    assert.equal(parsed?.frames, 12);
    assert.ok(Math.abs(parsed!.duration - 0.8) < 0.1, `duration ${parsed?.duration} not ~0.8`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writeFileSync+renameSync remains the atomic replace pattern (temp never equals final)', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'stickman-atomic-test-'));
  const temp = path.join(dir, '.x.tmp.mp4');
  const final = path.join(dir, 'x.mp4');
  try {
    writeFileSync(temp, Buffer.from([1, 2, 3]));
    renameSync(temp, final);
    assert.equal(existsSync(temp), false, 'temp must be gone after rename');
    assert.equal(readFileSync(final).length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
