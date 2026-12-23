// Phase 4b tests: frame plan, cache, auth, ordering, size caps, inactivity
// kill, and one real end-to-end render through ffmpeg. All preview routes run
// against a throwaway episode inside a temp workspace, so the repo fixture and
// the real preview cache are never touched.
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { TOKEN_HEADER } from '../src/server/auth.js';
import { createPreviewServer } from '../src/server/main.js';
import { abortPreviewSession, parseFrameChunk, previewTimings } from '../src/server/preview.js';
import { packFrames, PREVIEW_CHUNK, PREVIEW_FPS, previewFramePlan } from '../src/core/preview.js';
import { resolveFfmpeg, type FfmpegPaths } from '../src/core/ffmpeg.js';
import { repoRoot } from '../src/core/workspace.js';

// Isolated workspace for this test file (set before the server starts).
const TMP_WS = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'stickman-preview-ws-')));
process.env.STICKMAN_PRODUCTIONS_DIR = TMP_WS;

const srv = createPreviewServer(0);
await new Promise<void>((resolve) => srv.server.once('listening', resolve));
const port = (srv.server.address() as AddressInfo).port;

const ROOT = repoRoot();
const FFMPEG: FfmpegPaths = resolveFfmpeg();
const SLUG = 'preview-test';
const EPISODE_DIR = path.join(TMP_WS, 'episodes', SLUG);
const PREVIEWS_DIR = path.join(EPISODE_DIR, 'previews');
const SHOT_001_SRC = path.join(ROOT, 'fixtures', 'sample-episode', 'shots', '001.json');

// One-shot episode setup: the fixture shot 001 copied into the temp episode.
mkdirSync(path.join(EPISODE_DIR, 'shots'), { recursive: true });
writeFileSync(path.join(EPISODE_DIR, 'shots', '001.json'), readFileSync(SHOT_001_SRC));

test.after(() => {
  srv.server.close();
  rmSync(TMP_WS, { recursive: true, force: true });
});

function raw(
  method: string,
  urlPath: string,
  headers: Record<string, string> = {},
  body?: Buffer,
): Promise<{ status: number; body: string; contentType: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: urlPath, headers: { host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: data, contentType: String(res.headers['content-type'] ?? '') }),
        );
      },
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function authed(): Record<string, string> {
  return { [TOKEN_HEADER]: srv.token, origin: `http://127.0.0.1:${port}` };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// Every preview test starts from an empty cache and leaves nothing behind.
function cleanPreviews(): void {
  abortPreviewSession(EPISODE_DIR, '001');
  if (existsSync(PREVIEWS_DIR)) rmSync(PREVIEWS_DIR, { recursive: true, force: true });
}

function startUrl(action: string): string {
  return `/api/episode/${SLUG}/preview/001/${action}`;
}

let jpegFrame: Buffer | null = null;
function testJpeg(): Buffer {
  if (jpegFrame === null) {
    const res = spawnSync(
      FFMPEG.ffmpeg,
      ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=15', '-frames:v', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'],
      { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 },
    );
    assert.equal(res.status, 0, `testsrc frame generation failed: ${res.stderr?.toString()}`);
    const buf = res.stdout as Buffer;
    assert.ok(buf[0] === 0xff && buf[1] === 0xd8, 'testsrc output is not a JPEG');
    jpegFrame = buf;
  }
  return jpegFrame;
}

test.afterEach(() => {
  cleanPreviews();
});

// --- pure helpers -----------------------------------------------------------

test('previewFramePlan: count is ceil(duration_s * fps) and timestamps are i / fps', () => {
  const plan = previewFramePlan(2.5);
  assert.equal(plan.count, 38);
  assert.equal(plan.timestamps.length, 38);
  assert.equal(plan.timestamps[0], 0);
  assert.equal(plan.timestamps[37], 37 / 15);
  for (let i = 0; i < plan.count; i++) assert.equal(plan.timestamps[i], i / PREVIEW_FPS);
  assert.equal(previewFramePlan(2).count, 30);
  assert.equal(previewFramePlan(0.8).count, 12);
  assert.equal(previewFramePlan(10).count, 150);
  assert.throws(() => previewFramePlan(0), /duration_s/);
  assert.throws(() => previewFramePlan(-1), /duration_s/);
  assert.throws(() => previewFramePlan(Number.NaN), /duration_s/);
});

test('packFrames/parseFrameChunk round-trip; only JPEG payloads pass the parser', () => {
  const a = Buffer.from([0xff, 0xd8, 0x01, 0x02]);
  const b = Buffer.from([0xff, 0xd8, 0x03]);
  const parsed = parseFrameChunk(Buffer.from(packFrames([a, b])));
  assert.ok(parsed.ok);
  if (parsed.ok) {
    assert.equal(parsed.frames.length, 2);
    assert.deepEqual([...parsed.frames[0]], [...a]);
    assert.deepEqual([...parsed.frames[1]], [...b]);
  }
  assert.equal(parseFrameChunk(Buffer.from([0, 0])).ok, false, 'truncated prefix rejected');
  assert.equal(parseFrameChunk(Buffer.from([0, 0, 0, 5, 0xff, 0xd8])).ok, false, 'overlong frame rejected');
  assert.equal(parseFrameChunk(Buffer.from([0, 0, 0, 2, 0x12, 0x34])).ok, false, 'non-SOI payload rejected');
  assert.equal(parseFrameChunk(Buffer.alloc(0)).ok, false, 'empty chunk rejected');
});

// --- auth and routing -------------------------------------------------------

test('preview start requires the session token', async () => {
  assert.equal((await raw('POST', startUrl('start'))).status, 403);
  assert.equal(
    (await raw('POST', startUrl('start'), { [TOKEN_HEADER]: 'deadbeef', origin: `http://127.0.0.1:${port}` })).status,
    403,
  );
});

test('preview frames requires the session token', async () => {
  assert.equal((await raw('POST', startUrl('frames'), { 'x-frame-index': '0' })).status, 403);
});

test('preview routes 404 on unknown episodes/shots and invalid slugs', async () => {
  for (const url of [
    '/api/episode/no-such-episode/preview/001/start',
    '/api/episode/preview-test/preview/999/start',
    '/api/episode/../etc/preview/001/start',
    '/api/episode/preview-test/preview/../x/start',
  ]) {
    const res = await raw('POST', url, authed());
    assert.equal(res.status, 404, `${url} -> ${res.status}`);
  }
  assert.equal((await raw('GET', '/api/episode/preview-test/preview/999/mp4')).status, 404);
});

test('GET mp4 before any render is 404', async () => {
  assert.equal((await raw('GET', startUrl('mp4'))).status, 404);
});

// --- cache ------------------------------------------------------------------

test('cache hit requires a matching sha256 AND an existing MP4 file', async () => {
  mkdirSync(PREVIEWS_DIR, { recursive: true });
  const hash = createHash('sha256').update(readFileSync(path.join(EPISODE_DIR, 'shots', '001.json'))).digest('hex');
  writeFileSync(
    path.join(PREVIEWS_DIR, 'index.json'),
    JSON.stringify(
      { '001': { hash, frames: 38, fps: 15, width: 360, height: 640, duration: 38 / 15, mp4: '001.mp4', renderedAt: new Date().toISOString() } },
      null,
      2,
    ),
  );

  // Index entry but no file -> no cache hit.
  const stale = await raw('POST', startUrl('start'), authed());
  assert.equal(stale.status, 200);
  assert.equal((JSON.parse(stale.body) as { status: string }).status, 'render');
  abortPreviewSession(EPISODE_DIR, '001');

  // With the file present -> cache hit.
  writeFileSync(path.join(PREVIEWS_DIR, '001.mp4'), Buffer.from([0, 0, 0, 24]));
  const hit = await raw('POST', startUrl('start'), authed());
  assert.equal(hit.status, 200);
  assert.equal((JSON.parse(hit.body) as { status: string }).status, 'cached');

  // A changed shot file invalidates the cache even with the file present.
  const shotPath = path.join(EPISODE_DIR, 'shots', '001.json');
  const shotBefore = readFileSync(shotPath, 'utf8');
  writeFileSync(shotPath, shotBefore.replace('"duration_s": 2.5', '"duration_s": 2.6'));
  try {
    const miss = await raw('POST', startUrl('start'), authed());
    assert.equal(miss.status, 200);
    assert.equal((JSON.parse(miss.body) as { status: string }).status, 'render');
  } finally {
    writeFileSync(shotPath, shotBefore);
  }
});

// --- encoder lifecycle ------------------------------------------------------

test('a second start while rendering conflicts with 409; wrong chunk index is 409', async () => {
  const first = await raw('POST', startUrl('start'), authed());
  assert.equal(first.status, 200);
  assert.equal((JSON.parse(first.body) as { status: string }).status, 'render');
  const second = await raw('POST', startUrl('start'), authed());
  assert.equal(second.status, 409);
  const body = JSON.parse(second.body) as { error: string; received: number; expected: number };
  assert.match(body.error, /already rendering/);
  assert.equal(body.received, 0);
  assert.equal(body.expected, 38);
  const outOfOrder = await raw('POST', startUrl('frames'), { ...authed(), 'x-frame-index': '12' }, Buffer.from(packFrames([testJpeg()])));
  assert.equal(outOfOrder.status, 409);
  assert.match((JSON.parse(outOfOrder.body) as { error: string }).error, /out of order/);
});

test('oversized chunks are rejected with 413 without buffering', async () => {
  const start = await raw('POST', startUrl('start'), authed());
  assert.equal(start.status, 200);
  const big = Buffer.alloc(9 * 1024 * 1024, 0x41);
  const res = await raw('POST', startUrl('frames'), { ...authed(), 'x-frame-index': '0' }, big);
  assert.equal(res.status, 413);
  // the encoder died with the bad chunk; a fresh start is allowed again
  const again = await raw('POST', startUrl('start'), authed());
  assert.equal(again.status, 200);
});

test('garbage frames are rejected with 422 and leave no cache entry', async () => {
  const start = await raw('POST', startUrl('start'), authed());
  assert.equal(start.status, 200);
  const res = await raw(
    'POST',
    startUrl('frames'),
    { ...authed(), 'x-frame-index': '0' },
    Buffer.from(packFrames([Buffer.from([0x12, 0x34, 0x56])])),
  );
  assert.equal(res.status, 422);
  assert.match((JSON.parse(res.body) as { error: string }).error, /SOI/);
  assert.equal(existsSync(path.join(PREVIEWS_DIR, 'index.json')), false, 'no cache entry after failure');
});

test('the inactivity timer kills an idle encoder; later chunks are 409', async () => {
  previewTimings.inactivityMs = 300;
  try {
    const start = await raw('POST', startUrl('start'), authed());
    assert.equal(start.status, 200);
    await sleep(900);
    const late = await raw('POST', startUrl('frames'), { ...authed(), 'x-frame-index': '0' }, Buffer.from(packFrames([testJpeg()])));
    assert.equal(late.status, 409);
    assert.match((JSON.parse(late.body) as { error: string }).error, /no active render/);
  } finally {
    previewTimings.inactivityMs = 90_000;
  }
});

test('a valid chunk resets the inactivity timer', async () => {
  previewTimings.inactivityMs = 400;
  try {
    const start = await raw('POST', startUrl('start'), authed());
    assert.equal(start.status, 200);
    const frame = testJpeg();
    // Gaps of 300 ms each: without the reset the timer (400 ms from the
    // spawn) would already have killed the session before the third chunk.
    const c1 = await raw('POST', startUrl('frames'), { ...authed(), 'x-frame-index': '0' }, Buffer.from(packFrames([frame])));
    assert.equal(c1.status, 200, c1.body);
    await sleep(300);
    const c2 = await raw('POST', startUrl('frames'), { ...authed(), 'x-frame-index': '1' }, Buffer.from(packFrames([frame])));
    assert.equal(c2.status, 200, c2.body);
    await sleep(300);
    const c3 = await raw('POST', startUrl('frames'), { ...authed(), 'x-frame-index': '2' }, Buffer.from(packFrames([frame])));
    assert.equal(c3.status, 200, c3.body); // alive only because each chunk re-armed the timer
    assert.equal(existsSync(path.join(PREVIEWS_DIR, 'index.json')), false);
  } finally {
    previewTimings.inactivityMs = 90_000;
  }
});

// --- real end-to-end render through ffmpeg ----------------------------------

test('end-to-end: 38 testsrc frames render shot 001 into a verified 360x640 15 fps MP4', async () => {
  const t0 = Date.now();
  const start = await raw('POST', startUrl('start'), authed());
  assert.equal(start.status, 200, start.body);
  const started = JSON.parse(start.body) as { status: string; frames: number; fps: number; chunkSize: number };
  assert.equal(started.status, 'render');
  assert.equal(started.frames, 38);
  assert.equal(started.fps, PREVIEW_FPS);
  assert.equal(started.chunkSize, PREVIEW_CHUNK);

  // 38 testsrc JPEG frames written as individual files (exact boundaries),
  // then uploaded length-prefixed in 12-frame chunks: 12, 12, 12, 2.
  const frameDir = mkdtempSync(path.join(os.tmpdir(), 'stickman-e2e-frames-'));
  const gen = spawnSync(
    FFMPEG.ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=15', '-frames:v', '38', '-f', 'image2', `${frameDir}/f%03d.jpg`],
    { encoding: 'utf8' },
  );
  assert.equal(gen.status, 0, gen.stderr);
  const frameFiles = readdirSync(frameDir).sort();
  assert.equal(frameFiles.length, 38);
  const frames = frameFiles.map((f) => readFileSync(path.join(frameDir, f)));

  type ChunkResponse = { received: number; done: boolean; encodeMs?: number; frames?: number; duration?: number; mp4Url?: string };
  let last: ChunkResponse | null = null;
  for (let c = 0; c < frames.length; c += PREVIEW_CHUNK) {
    const res = await raw(
      'POST',
      startUrl('frames'),
      { ...authed(), 'x-frame-index': String(c), 'content-type': 'application/octet-stream' },
      Buffer.from(packFrames(frames.slice(c, c + PREVIEW_CHUNK))),
    );
    assert.equal(res.status, 200, res.body);
    const parsed: ChunkResponse = JSON.parse(res.body);
    last = parsed;
    if (!parsed.done) assert.equal(parsed.received, Math.min(c + PREVIEW_CHUNK, 38));
  }
  const wallMs = Date.now() - t0;
  rmSync(frameDir, { recursive: true, force: true });
  const finalChunk: ChunkResponse = last as ChunkResponse;
  assert.ok(finalChunk, 'no final chunk response');
  assert.equal(finalChunk.done, true);
  assert.equal(finalChunk.frames, 38);
  assert.ok(finalChunk.encodeMs !== undefined && finalChunk.encodeMs > 0, `encodeMs ${finalChunk.encodeMs}`);
  assert.ok(Math.abs(finalChunk.duration! - 38 / 15) < 0.05, `duration ${finalChunk.duration} not ~${(38 / 15).toFixed(3)}`);

  const mp4 = await raw('GET', startUrl('mp4'));
  assert.equal(mp4.status, 200);
  assert.equal(mp4.contentType, 'video/mp4');

  // verify the actual file with ffprobe: h264, 360x640, 15 fps, 38 frames
  const probe = spawnSync(
    FFMPEG.ffprobe,
    ['-hide_banner', '-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path.join(PREVIEWS_DIR, '001.mp4')],
    { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
  );
  assert.equal(probe.status, 0, probe.stderr);
  const video = (JSON.parse(probe.stdout).streams as Array<Record<string, unknown>>).find((s) => s.codec_type === 'video');
  assert.ok(video);
  assert.equal(video.codec_name, 'h264');
  assert.equal(Number(video.width), 360);
  assert.equal(Number(video.height), 640);
  const [rateNum, rateDen] = String(video.avg_frame_rate).split('/').map(Number);
  assert.equal(rateNum / rateDen, 15);
  assert.equal(Number(video.nb_frames), 38);
  assert.ok(Math.abs(Number(video.duration) - 38 / 15) < 0.05, `probed duration ${video.duration}`);

  // cache index written with the exact shot sha256
  const index = JSON.parse(readFileSync(path.join(PREVIEWS_DIR, 'index.json'), 'utf8')) as Record<string, { hash: string; frames: number }>;
  assert.equal(index['001'].hash, createHash('sha256').update(readFileSync(path.join(EPISODE_DIR, 'shots', '001.json'))).digest('hex'));
  assert.equal(index['001'].frames, 38);

  // no temp files left behind after the atomic replace
  assert.deepEqual(readdirSync(PREVIEWS_DIR).filter((f) => f.startsWith('.')), []);

  // re-start -> cache hit, no re-encode
  const cached = await raw('POST', startUrl('start'), authed());
  assert.equal(cached.status, 200);
  const cachedBody = JSON.parse(cached.body) as { status: string; frames: number; mp4Url: string };
  assert.equal(cachedBody.status, 'cached');
  assert.equal(cachedBody.frames, 38);
  assert.equal(cachedBody.mp4Url, `/api/episode/${SLUG}/preview/001/mp4`);

  console.log(
    `e2e: 38 frames uploaded+encoded in ${wallMs} ms (pipeline ${(38 / (wallMs / 1000)).toFixed(1)} fps), server encode ${finalChunk.encodeMs} ms`,
  );
});
