import http from 'node:http';
import { readFileSync } from 'node:fs';
import { repoRoot, resolveWorkspace } from '../core/workspace.js';
import { apiGet, apiPost } from './api.js';
import { hostAllowed, injectToken, isMutating, newSessionToken, originOk, tokenOk } from './auth.js';
import { handlePreviewGet, handlePreviewPost, shutdownAllPreviews } from './preview.js';
import { resolveStatic } from './static.js';

export type PreviewServer = {
  server: http.Server;
  token: string;
  port: number;
};

export function createPreviewServer(port: number): PreviewServer {
  const root = repoRoot();
  const workspace = resolveWorkspace(root);
  const token = newSessionToken();

  const server = http.createServer((req, res) => {
    const method = req.method ?? 'GET';
    const addr = server.address();
    const bound = addr && typeof addr === 'object' ? addr.port : port;
    const send = (status: number, body: unknown, headers: Record<string, string> = {}): void => {
      const data = JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
      res.end(method === 'HEAD' ? undefined : data);
    };

    try {
    if (!hostAllowed(req.headers.host, bound)) {
      send(403, { error: 'forbidden host' });
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://127.0.0.1:${bound}`);
    } catch {
      send(400, { error: 'bad request' });
      return;
    }

    if (isMutating(method)) {
      if (!url.pathname.startsWith('/api/')) {
        send(405, { error: 'method not allowed' });
        return;
      }
      if (!tokenOk(req, token) || !originOk(req, bound)) {
        send(403, { error: 'invalid or missing token' });
        return;
      }
      if (handlePreviewPost(req, res, url, { root, workspace })) return;
      const apiRes = apiPost(url.pathname, { root, workspace });
      if (apiRes === null) send(404, { error: 'not found' });
      else send(apiRes.status, apiRes.body);
      return;
    }

    if (method === 'GET' || method === 'HEAD') {
      if (url.pathname.startsWith('/api/')) {
        if (handlePreviewGet(req, res, url, { root, workspace })) return;
        const apiRes = apiGet(url.pathname, { root, workspace });
        if (apiRes === null) send(404, { error: 'not found' });
        else send(apiRes.status, apiRes.body);
        return;
      }
      const st = resolveStatic(root, url.pathname);
      if ('status' in st) {
        send(st.status, { error: st.status === 403 ? 'forbidden' : 'not found' });
        return;
      }
      const body = readFileSync(st.file);
      const out = st.mime.startsWith('text/html') ? injectToken(body.toString('utf8'), token) : body;
      res.writeHead(200, { 'content-type': st.mime });
      res.end(method === 'HEAD' ? undefined : out);
      return;
    }

    send(405, { error: 'method not allowed' });
    } catch (err) {
      send(500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  server.listen(port, '127.0.0.1');
  // Kill any live preview encoder when the server stops (no orphans).
  server.on('close', () => shutdownAllPreviews());
  return { server, token, port };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.STICKMAN_PORT ?? 8787);
  const { server } = createPreviewServer(port);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      shutdownAllPreviews();
      process.exit(0);
    });
  }
  server.on('error', (err) => {
    console.error(`stickman preview server failed: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  });
  server.on('listening', () => {
    console.log(`Stickman Studio preview: http://127.0.0.1:${port}/gallery`);
  });
}
