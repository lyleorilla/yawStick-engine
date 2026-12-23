// Shared preview constants and frame plan. Pure module: imported by the
// browser stepper (/core/preview.js from dist), the server and the tests,
// so the frame count and timestamps have exactly one source of truth.

export const PREVIEW_WIDTH = 360;
export const PREVIEW_HEIGHT = 640;
export const PREVIEW_FPS = 15;
export const PREVIEW_CHUNK = 12;

export type PreviewFramePlan = { count: number; timestamps: number[] };

// Deterministic plan: ceil(duration_s * fps) frames at t = i / fps, so a
// 2.5 s shot encodes 38 frames (0 .. 37/15 s) and never drops content.
export function previewFramePlan(durationS: number, fps: number = PREVIEW_FPS): PreviewFramePlan {
  if (!Number.isFinite(durationS) || durationS <= 0) {
    throw new Error(`duration_s must be a positive number: ${durationS}`);
  }
  const count = Math.ceil(durationS * fps);
  const timestamps = Array.from({ length: count }, (_, i) => i / fps);
  return { count, timestamps };
}

// Chunk wire format: 4-byte big-endian length prefix + JPEG bytes, repeated.
// The server parses the prefix and forwards only the JPEG payload to
// ffmpeg's image2pipe input — prefixes never reach the encoder.
export function packFrames(frames: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const f of frames) total += 4 + f.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let o = 0;
  for (const f of frames) {
    view.setUint32(o, f.length, false);
    out.set(f, o + 4);
    o += 4 + f.length;
  }
  return out;
}
