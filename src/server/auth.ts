import { randomBytes } from 'node:crypto';

export const TOKEN_HEADER = 'x-stickman-token';
export const TOKEN_PLACEHOLDER = '__STICKMAN_TOKEN__';

export type RequestLike = {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
};

export function newSessionToken(): string {
  return randomBytes(16).toString('hex');
}

export function hostAllowed(host: string | string[] | undefined, port: number): boolean {
  if (typeof host !== 'string') return false;
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

export function tokenOk(req: RequestLike, token: string): boolean {
  const header = req.headers[TOKEN_HEADER];
  return typeof header === 'string' && header === token;
}

export function originOk(req: RequestLike, port: number): boolean {
  const origin = req.headers['origin'];
  if (origin === undefined) return true;
  if (typeof origin !== 'string') return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const host = url.hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') return false;
  return url.port === '' || Number(url.port) === port;
}

export function isMutating(method: string | undefined): boolean {
  return method === 'POST' || method === 'PUT' || method === 'DELETE';
}

export function injectToken(html: string, token: string): string {
  return html.replaceAll(TOKEN_PLACEHOLDER, token);
}
