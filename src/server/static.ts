import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

export type Mount = { prefix: string; dir: string };

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
};

export const WEB_ALIASES: Record<string, string> = {
  '/gallery': 'gallery.html',
  '/gallery.js': 'gallery.js',
  '/gallery-slots.js': 'gallery-slots.js',
  '/preview': 'preview.html',
};

export type StaticResult = { file: string; mime: string } | { status: 403 | 404 };

export function staticMounts(repo: string): Mount[] {
  return [
    { prefix: '/core/', dir: path.join(repo, 'dist', 'src', 'core') },
    { prefix: '/view/', dir: path.join(repo, 'dist', 'src', 'view') },
    { prefix: '/three/build/', dir: path.join(repo, 'node_modules', 'three', 'build') },
    { prefix: '/web/', dir: path.join(repo, 'src', 'web') },
  ];
}

export function resolveStatic(repo: string, urlPath: string): StaticResult {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return { status: 403 };
  }
  if (decoded.includes('\0')) return { status: 403 };
  const segments = decoded.split('/').filter((s) => s.length > 0);
  if (segments.some((s) => s.startsWith('.'))) return { status: 403 };

  let base: string;
  let rel: string;
  const alias = WEB_ALIASES[decoded];
  if (alias !== undefined) {
    base = path.join(repo, 'src', 'web');
    rel = alias;
  } else {
    const mount = staticMounts(repo).find((m) => decoded.startsWith(m.prefix));
    if (!mount) return { status: 404 };
    base = mount.dir;
    rel = decoded.slice(mount.prefix.length);
    if (mount.prefix === '/three/build/' && !/^three[\w.-]*\.js$/.test(rel)) return { status: 404 };
  }
  if (rel === '' || rel.endsWith('/')) return { status: 404 };

  const resolvedBase = path.resolve(base);
  const target = path.resolve(resolvedBase, rel);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) return { status: 403 };
  if (!existsSync(target)) return { status: 404 };
  const st = statSync(target);
  if (st.isDirectory()) return { status: 404 };
  return { file: target, mime: MIME[path.extname(target)] ?? 'application/octet-stream' };
}
