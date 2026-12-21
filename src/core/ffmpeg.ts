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
