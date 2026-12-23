import { accessSync, constants } from 'node:fs';
import path from 'node:path';

function findInPath(name: string, env: Record<string, string | undefined>): string {
  const dirs = (env.PATH ?? '').split(path.delimiter).filter((d) => d !== '');
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error(`${name} not found in PATH`);
}

export type FfmpegPaths = {
  ffmpeg: string;
  ffprobe: string;
};

export function resolveFfmpeg(env: Record<string, string | undefined> = process.env): FfmpegPaths {
  return { ffmpeg: findInPath('ffmpeg', env), ffprobe: findInPath('ffprobe', env) };
}

// JPEG frames arrive on stdin (image2pipe auto-detects size from the first
// frame); ultrafast + crf 28 keeps encoding light for the 2012 MacBook Pro,
// yuv420p makes the MP4 playable in Safari, faststart front-loads the moov
// atom so the browser can start playback immediately.
export function buildEncodeArgs(width: number, height: number, fps: number, outPath: string): string[] {
  return [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(fps), '-i', 'pipe:0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an',
    '-y', outPath,
  ];
}

export function buildProbeArgs(file: string): string[] {
  return ['-hide_banner', '-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file];
}

export type ProbeResult = { width: number; height: number; fps: number; frames: number; duration: number };

function parseRate(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const [num, den] = value.split('/');
  const n = Number(num);
  const d = den === undefined ? 1 : Number(den);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return null;
  return n / d;
}

// Parse ffprobe -print_format json output into the numbers the preview
// pipeline verifies: dimensions, frame rate, frame count and duration.
export function parseProbeVideo(json: string): ProbeResult | null {
  let data: { streams?: Array<Record<string, unknown>>; format?: Record<string, unknown> };
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const video = (data.streams ?? []).find((s) => s.codec_type === 'video');
  if (!video) return null;
  const width = Number(video.width);
  const height = Number(video.height);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  const fps = parseRate(video.avg_frame_rate) ?? parseRate(video.r_frame_rate);
  if (fps === null || !(fps > 0)) return null;
  const formatDuration = typeof data.format?.duration === 'string' ? Number(data.format.duration) : NaN;
  const duration = Number(video.duration);
  const dur = Number.isFinite(duration) ? duration : formatDuration;
  const nbFrames = Number(video.nb_frames);
  const frames = Number.isFinite(nbFrames) && nbFrames > 0 ? nbFrames : Math.round(dur * fps);
  if (!Number.isFinite(frames) || frames <= 0) return null;
  return { width, height, fps, frames, duration: Number.isFinite(dur) ? dur : frames / fps };
}
