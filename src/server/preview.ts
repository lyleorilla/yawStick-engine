// Phase 4b preview pipeline (server side): browser frame chunks -> ffmpeg
// stdin -> previews/<shot>.mp4, cached by the sha256 of the shot JSON.
//
// Protocol (all routes behind the existing token/Origin/Host mutation gate):
//   POST /api/episode/:slug/preview/:shot/start   -> {status:'cached'|'render',...}
//   POST /api/episode/:slug/preview/:shot/frames  -> binary chunks, up to 12
//      frames, each frame a 4-byte BE length prefix + JPEG bytes; only the
//      JPEG payload is written to ffmpeg stdin. Chunks must arrive in order
//      (x-frame-index header) and await the previous response (browser side).
//   GET  /api/episode/:slug/preview/:shot/mp4     -> the cached MP4.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Writable } from 'node:stream';
import { createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  buildEncodeArgs,
  buildProbeArgs,
  parseProbeVideo,
  resolveFfmpeg,
  type FfmpegPaths,
  type ProbeResult,
} from '../core/ffmpeg.js';
import { PREVIEW_CHUNK, PREVIEW_FPS, PREVIEW_HEIGHT, PREVIEW_WIDTH, previewFramePlan } from '../core/preview.js';
import type { ApiCtx } from './api.js';
import { episodeDir } from './api.js';
import { isSlug } from '../core/workspace.js';

// Mutable so tests can shorten the guards; the browser never sees these.
export const previewTimings = {
  inactivityMs: 90_000, // encoder killed when no valid chunk arrives in time
  encodeTimeoutMs: 60_000, // hard cap on the final ffmpeg flush
};

// 12 frames of 360x640 JPEG stay far below this; the cap is enforced against
// Content-Length before buffering and during accumulation.
const CHUNK_CAP = 8 * 1024 * 1024;

type IndexEntry = {
  hash: string;
  frames: number;
  fps: number;
  width: number;
  height: number;
  duration: number;
  mp4: string;
  renderedAt: string;
};

type PreviewSession = {
  key: string;
  epDir: string;
  shotId: string;
  shotHash: string;
  expected: number;
  received: number;
  child: ChildProcess;
  stdin: Writable | null;
  tempPath: string;
  finalPath: string;
  stderr: string;
  spawnError: string | null;
  closed: Promise<number>;
  resolveClosed: (code: number) => void;
  closedDone: boolean;
  succeeded: boolean;
  killed: boolean;
  timer: NodeJS.Timeout | null;
};

const sessions = new Map<string, PreviewSession>();

let ffmpegPaths: FfmpegPaths | null = null;
function paths(): FfmpegPaths {
  if (ffmpegPaths === null) ffmpegPaths = resolveFfmpeg();
  return ffmpegPaths;
}

function previewsDir(epDir: string): string {
  return path.join(epDir, 'previews');
}

function readIndex(epDir: string): Record<string, IndexEntry> {
  try {
    const parsed = JSON.parse(readFileSync(path.join(previewsDir(epDir), 'index.json'), 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, IndexEntry>) : {};
  } catch {
    return {};
  }
}

function writeIndex(epDir: string, index: Record<string, IndexEntry>): void {
  writeFileSync(path.join(previewsDir(epDir), 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
}

function previewUrl(slug: string, shotId: string): string {
  return `/api/episode/${slug}/preview/${shotId}/mp4`;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  if (!res.headersSent) res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

// Returns true when the request was handled (route matched and answered).
export function handlePreviewPost(req: IncomingMessage, res: ServerResponse, url: URL, ctx: ApiCtx): boolean {
  const match = url.pathname.match(/^\/api\/episode\/([^/]+)\/preview\/([^/]+)\/(start|frames)$/);
  if (!match) return false;
  const [, slug, shotId, action] = match;
  if (!isSlug(slug) || !isSlug(shotId)) {
    sendJson(res, 404, { error: 'unknown episode or invalid slug' });
    return true;
  }
  const dir = episodeDir(ctx, slug);
  if (dir === null) {
    sendJson(res, 404, { error: 'unknown episode or invalid slug' });
    return true;
  }
  if (action === 'start') {
    handleStart(req, res, dir, slug, shotId);
  } else {
    handleFrames(req, res, dir, slug, shotId);
  }
  return true;
}

function handleStart(req: IncomingMessage, res: ServerResponse, epDir: string, slug: string, shotId: string): void {
  const shotPath = path.join(epDir, 'shots', `${shotId}.json`);
  if (!existsSync(shotPath)) {
    sendJson(res, 404, { error: 'shot not found' });
    return;
  }
  const shotBytes = readFileSync(shotPath);
  const hash = createHash('sha256').update(shotBytes).digest('hex');
  let durationS: number;
  try {
    durationS = (JSON.parse(shotBytes.toString('utf8')) as { duration_s: number }).duration_s;
  } catch {
    sendJson(res, 422, { error: 'shot JSON is not parseable' });
    return;
  }
  let plan;
  try {
    plan = previewFramePlan(durationS);
  } catch (err) {
    sendJson(res, 422, { error: err instanceof Error ? err.message : String(err) });
    return;
  }

  // Cache hit only when the hash matches AND the MP4 still exists on disk.
  const entry = readIndex(epDir)[shotId];
  if (entry && entry.hash === hash && existsSync(path.join(previewsDir(epDir), entry.mp4))) {
    sendJson(res, 200, {
      status: 'cached',
      mp4Url: previewUrl(slug, shotId),
      frames: entry.frames,
      fps: entry.fps,
      width: entry.width,
      height: entry.height,
      duration: entry.duration,
    });
    return;
  }

  const key = `${epDir}|${shotId}`;
  const active = sessions.get(key);
  if (active) {
    sendJson(res, 409, { error: 'preview already rendering', received: active.received, expected: active.expected });
    return;
  }

  let ffmpeg: string;
  try {
    ffmpeg = paths().ffmpeg;
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    return;
  }
  mkdirSync(previewsDir(epDir), { recursive: true });

  const tempPath = path.join(previewsDir(epDir), `.${shotId}.${process.pid}.tmp.mp4`);
  if (existsSync(tempPath)) {
    try {
      rmSync(tempPath);
    } catch {}
  }
  const child = spawn(ffmpeg, buildEncodeArgs(PREVIEW_WIDTH, PREVIEW_HEIGHT, PREVIEW_FPS, tempPath), {
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  const session: PreviewSession = {
    key,
    epDir,
    shotId,
    shotHash: hash,
    expected: plan.count,
    received: 0,
    child,
    stdin: child.stdin,
    tempPath,
    finalPath: path.join(previewsDir(epDir), `${shotId}.mp4`),
    stderr: '',
    spawnError: null,
    closed: null as unknown as Promise<number>,
    resolveClosed: () => {},
    closedDone: false,
    succeeded: false,
    killed: false,
    timer: null,
  };
  session.closed = new Promise<number>((resolve) => {
    session.resolveClosed = (code) => {
      session.closedDone = true;
      resolve(code);
    };
  });
  child.stderr?.on('data', (d: Buffer) => {
    // ffmpeg stderr carries no secrets; keep only a small tail for errors.
    session.stderr = (session.stderr + d.toString()).slice(-4096);
  });
  child.on('error', (err) => {
    session.spawnError = err.message;
    session.resolveClosed(-1);
  });
  child.on('close', (code) => {
    session.resolveClosed(code ?? -1);
    if (session.killed && !session.succeeded) removeTemp(session);
  });
  session.timer = setTimeout(() => killSession(session), previewTimings.inactivityMs);
  if (typeof session.timer.unref === 'function') session.timer.unref();
  sessions.set(key, session);

  // Only a request that ended BEFORE its body completed counts as a client
  // disconnect; a normally completed request must never kill the encoder
  // (its response may still be in flight). Afterwards the inactivity timer
  // is the safety net for a vanished browser.
  req.resume(); // discard any start body so the request completes cleanly
  req.on('close', () => {
    if (!req.complete && sessions.get(key) === session) killSession(session);
  });

  sendJson(res, 200, { status: 'render', frames: plan.count, fps: PREVIEW_FPS, chunkSize: PREVIEW_CHUNK });
}

type BodyResult = { ok: true; body: Buffer } | { ok: false; reason: 'too-large' | 'aborted' };

function readBody(req: IncomingMessage, cap: number): Promise<BodyResult> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (r: BodyResult) => {
      if (!settled) {
        settled = true;
        resolve(r);
      }
    };
    // Reject from the declared length before buffering anything.
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > cap) {
      req.resume(); // discard the oversized body instead of buffering it
      settle({ ok: false, reason: 'too-large' });
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (c: Buffer) => {
      size += c.length;
      if (size > cap) {
        req.removeListener('data', onData);
        req.resume(); // drain the rest, never buffer it
        settle({ ok: false, reason: 'too-large' });
        return;
      }
      chunks.push(c);
    };
    req.on('data', onData);
    req.on('end', () => settle({ ok: true, body: Buffer.concat(chunks) }));
    req.on('error', () => settle({ ok: false, reason: 'aborted' }));
  });
}

// Parse one chunk body into its JPEG frames. The 4-byte BE prefixes stay
// here and never reach the encoder.
export function parseFrameChunk(body: Buffer): { ok: true; frames: Buffer[] } | { ok: false; reason: string } {
  const frames: Buffer[] = [];
  let o = 0;
  while (o < body.length) {
    if (body.length - o < 4) return { ok: false, reason: 'truncated length prefix' };
    const n = body.readUInt32BE(o);
    o += 4;
    if (n < 2 || o + n > body.length) return { ok: false, reason: 'bad frame length' };
    const frame = body.subarray(o, o + n);
    o += n;
    if (frame[0] !== 0xff || frame[1] !== 0xd8) return { ok: false, reason: 'not a JPEG (missing SOI marker)' };
    frames.push(frame);
  }
  if (frames.length === 0) return { ok: false, reason: 'empty chunk' };
  return { ok: true, frames };
}

function handleFrames(req: IncomingMessage, res: ServerResponse, epDir: string, slug: string, shotId: string): void {
  const key = `${epDir}|${shotId}`;
  const session = sessions.get(key);
  if (!session) {
    sendJson(res, 409, { error: 'no active render for this shot' });
    return;
  }
  const index = Number(req.headers['x-frame-index']);
  if (!Number.isInteger(index) || index !== session.received) {
    sendJson(res, 409, { error: 'frame chunk out of order', expected: session.received });
    return;
  }

  // If the browser dies mid-upload, kill its encoder immediately.
  req.on('close', () => {
    if (!req.complete && sessions.get(key) === session) killSession(session);
  });

  void (async () => {
    const body = await readBody(req, CHUNK_CAP);
    if (!body.ok) {
      if (body.reason === 'too-large') {
        if (sessions.get(key) === session) killSession(session);
        sendJson(res, 413, { error: 'frame chunk too large' });
      } else if (sessions.get(key) === session) {
        killSession(session);
      }
      return;
    }
    if (sessions.get(key) !== session) {
      sendJson(res, 409, { error: 'render was cancelled' });
      return;
    }

    const parsed = parseFrameChunk(body.body);
    if (!parsed.ok) {
      failSession(session);
      sendJson(res, 422, { error: parsed.reason });
      return;
    }
    if (session.received + parsed.frames.length > session.expected) {
      failSession(session);
      sendJson(res, 409, { error: 'more frames than expected', expected: session.expected });
      return;
    }
    if (session.spawnError !== null || session.closedDone) {
      failSession(session);
      sendJson(res, 500, { error: `ffmpeg failed: ${session.spawnError ?? tail(session.stderr)}` });
      return;
    }

    // Write ONLY the JPEG payloads; the length prefixes never reach ffmpeg.
    try {
      for (const frame of parsed.frames) await writeFrame(session.stdin, frame);
    } catch (err) {
      failSession(session);
      sendJson(res, 500, { error: `writing to ffmpeg failed: ${err instanceof Error ? err.message : String(err)}` });
      return;
    }
    if (sessions.get(key) !== session) return;
    session.received += parsed.frames.length;
    resetInactivity(session); // a valid chunk resets the 90 s timer

    if (session.received < session.expected) {
      sendJson(res, 200, { received: session.received, done: false, expected: session.expected });
      return;
    }

    const finished = await finishEncoding(session);
    if (finished.ok) {
      sendJson(res, 200, {
        received: session.received,
        done: true,
        mp4Url: previewUrl(slug, shotId),
        frames: finished.probe.frames,
        duration: finished.probe.duration,
        width: finished.probe.width,
        height: finished.probe.height,
        fps: finished.probe.fps,
        encodeMs: finished.encodeMs,
      });
    } else {
      sendJson(res, 500, { error: finished.error });
    }
  })().catch((err) => {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  });
}

function writeFrame(stdin: Writable | null, frame: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!stdin) {
      reject(new Error('ffmpeg stdin is closed'));
      return;
    }
    stdin.write(frame, (err) => (err ? reject(err) : resolve()));
  });
}

type FinishResult = { ok: true; probe: ProbeResult; encodeMs: number } | { ok: false; error: string };

function finishEncoding(session: PreviewSession): Promise<FinishResult> {
  const started = Date.now();
  // End the input so ffmpeg flushes and finalizes the MP4.
  try {
    session.child.stdin?.end();
  } catch {}
  return new Promise((resolve) => {
    const done = (r: FinishResult) => resolve(r);
    const timeout = setTimeout(() => {
      try {
        session.child.kill('SIGKILL');
      } catch {}
    }, previewTimings.encodeTimeoutMs);
    session.closed.then(async (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        const error = `ffmpeg exited with code ${code}: ${tail(session.stderr)}`;
        failSession(session);
        done({ ok: false, error });
        return;
      }
      let probe: ProbeResult | null = null;
      try {
        probe = await probeFile(session.tempPath);
      } catch {}
      if (
        probe === null ||
        probe.frames !== session.expected ||
        probe.width !== PREVIEW_WIDTH ||
        probe.height !== PREVIEW_HEIGHT ||
        Math.abs(probe.fps - PREVIEW_FPS) > 0.01
      ) {
        // A failed encode never reaches the cache: no index entry, temp gone.
        const error =
          probe === null
            ? 'ffprobe could not verify the encoded preview'
            : `encoded preview mismatch: ${probe.width}x${probe.height}, ${probe.frames} frames at ${probe.fps} fps (expected ${session.expected} at ${PREVIEW_FPS})`;
        failSession(session);
        done({ ok: false, error });
        return;
      }
      // Only after a fully verified encode: atomic replace + cache entry.
      try {
        renameSync(session.tempPath, session.finalPath);
      } catch (err) {
        const error = `could not move the encoded preview: ${err instanceof Error ? err.message : String(err)}`;
        failSession(session);
        done({ ok: false, error });
        return;
      }
      session.succeeded = true;
      const index = readIndex(session.epDir);
      index[session.shotId] = {
        hash: session.shotHash,
        frames: probe.frames,
        fps: probe.fps,
        width: probe.width,
        height: probe.height,
        duration: probe.duration,
        mp4: path.basename(session.finalPath),
        renderedAt: new Date().toISOString(),
      };
      writeIndex(session.epDir, index);
      sessions.delete(session.key);
      if (session.timer) clearTimeout(session.timer);
      done({ ok: true, probe, encodeMs: Date.now() - started });
    });
  });
}

async function probeFile(file: string): Promise<ProbeResult | null> {
  return new Promise((resolve) => {
    let ffprobe: string;
    try {
      ffprobe = paths().ffprobe;
    } catch {
      resolve(null);
      return;
    }
    const child = spawn(ffprobe, buildProbeArgs(file), { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout?.on('data', (d: Buffer) => {
      out += d.toString();
    });
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code === 0 ? parseProbeVideo(out) : null));
  });
}

function tail(stderr: string): string {
  const lines = stderr.trim().split('\n').filter((l) => l.length > 0);
  return lines.length > 0 ? lines[lines.length - 1].slice(0, 300) : 'no stderr output';
}

function removeTemp(session: PreviewSession): void {
  try {
    if (existsSync(session.tempPath)) rmSync(session.tempPath);
  } catch {}
}

// Drop a session without writing any cache entry: kill the encoder, remove
// the temp output, clear the timer.
function failSession(session: PreviewSession): void {
  killSession(session);
  if (session.closedDone) removeTemp(session);
}

function killSession(session: PreviewSession): void {
  if (session.killed) return;
  session.killed = true;
  if (session.timer) {
    clearTimeout(session.timer);
    session.timer = null;
  }
  if (sessions.get(session.key) === session) sessions.delete(session.key);
  try {
    session.child.stdin?.destroy();
  } catch {}
  try {
    session.child.kill('SIGKILL');
  } catch {}
  if (session.closedDone) removeTemp(session);
}

function resetInactivity(session: PreviewSession): void {
  if (session.timer) clearTimeout(session.timer);
  session.timer = setTimeout(() => killSession(session), previewTimings.inactivityMs);
  if (typeof session.timer.unref === 'function') session.timer.unref();
}

export function handlePreviewGet(req: IncomingMessage, res: ServerResponse, url: URL, ctx: ApiCtx): boolean {
  const match = url.pathname.match(/^\/api\/episode\/([^/]+)\/preview\/([^/]+)\/mp4$/);
  if (!match) return false;
  const [, slug, shotId] = match;
  if (!isSlug(slug) || !isSlug(shotId)) {
    sendJson(res, 404, { error: 'unknown episode or invalid slug' });
    return true;
  }
  try {
    const dir = episodeDir(ctx, slug);
    if (dir === null) {
      sendJson(res, 404, { error: 'unknown episode or invalid slug' });
      return true;
    }
    const entry = readIndex(dir)[shotId];
    const file = entry ? path.join(dir, 'previews', entry.mp4) : '';
    if (!entry || !existsSync(file) || statSync(file).size === 0) {
      sendJson(res, 404, { error: 'no cached preview for this shot' });
      return true;
    }
    res.writeHead(200, {
      'content-type': 'video/mp4',
      'content-length': String(statSync(file).size),
      'cache-control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
  return true;
}

// Kill every live encoder (server shutdown) — prevents orphaned ffmpeg
// processes when the preview server stops.
export function shutdownAllPreviews(): void {
  for (const session of [...sessions.values()]) killSession(session);
}

// Deterministically drop the live encoder for one shot (used by tests and
// available for a future cancel route). Returns true if one was killed.
export function abortPreviewSession(epDir: string, shotId: string): boolean {
  const session = sessions.get(`${epDir}|${shotId}`);
  if (!session) return false;
  killSession(session);
  return true;
}
