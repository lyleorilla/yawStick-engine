import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { TOKEN_HEADER } from '../src/server/auth.js';
import { createPreviewServer } from '../src/server/main.js';
import { repoRoot } from '../src/core/workspace.js';

const srv = createPreviewServer(0);
await new Promise<void>((resolve) => srv.server.once('listening', resolve));
const port = (srv.server.address() as AddressInfo).port;

test.after(() => {
  srv.server.close();
});

function raw(method: string, urlPath: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('serves the gallery page with the session token injected, placeholder gone', async () => {
  const res = await raw('GET', '/gallery');
  assert.equal(res.status, 200);
  assert.match(res.body, /text\/html|gallery/);
  assert.ok(res.body.includes(srv.token), 'token injected');
  assert.ok(!res.body.includes('__STICKMAN_TOKEN__'), 'placeholder replaced');
});

test('serves allowlisted modules and nothing else', async () => {
  for (const [url, ok] of [
    ['/core/render.js', true],
    ['/core/outfit.js', true],
    ['/view/stickman.js', true],
    ['/three/build/three.module.js', true],
    ['/three/build/three.core.js', true],
    ['/three/build/three.cjs', false],
    ['/three/build/package.json', false],
    ['/web/gallery.js', true],
    ['/api/library', true],
    ['/package.json', false],
    ['/src/server/main.js', false],
    ['/web/', false],
    ['/web', false],
  ] as const) {
    const res = await raw('GET', url);
    assert.equal(res.status === 200, ok, `${url} -> ${res.status}`);
  }
});

test('directory paths never list contents', async () => {
  const res = await raw('GET', '/web/');
  assert.equal(res.status, 404);
  assert.ok(!res.body.includes('gallery-slots.js'), 'no directory listing');
});

test('rejects hosts other than 127.0.0.1/localhost on the bound port', async () => {
  for (const host of [`127.0.0.1:${port + 1}`, 'evil.example.com', `localhost:${port + 5}`, '10.0.0.1']) {
    const res = await raw('GET', '/gallery', { host });
    assert.equal(res.status, 403, `host ${host}`);
  }
  const ok = await raw('GET', '/gallery', { host: `localhost:${port}` });
  assert.equal(ok.status, 200);
});

test('dotfiles and traversal are blocked with 403, encoded traversal included', async () => {
  assert.equal((await raw('GET', '/web/.hidden')).status, 403);
  assert.equal((await raw('GET', '/core/%2e%2e%2fpackage.json')).status, 403);
  assert.equal((await raw('GET', '/core/..%2fpackage.json')).status, 403);
});

test('mutations require the session token and a matching Origin when present', async () => {
  const apiPath = '/api/episode/sample-episode/endstate/001';
  const noToken = await raw('POST', apiPath, { host: `127.0.0.1:${port}` });
  assert.equal(noToken.status, 403);

  const cookieOnly = await raw('POST', apiPath, { host: `127.0.0.1:${port}`, cookie: `stickman_session=${srv.token}` });
  assert.equal(cookieOnly.status, 403, 'a cookie copy of the token must not authenticate');

  const wrongOrigin = await raw('POST', apiPath, {
    host: `127.0.0.1:${port}`,
    [TOKEN_HEADER]: srv.token,
    origin: `http://127.0.0.1:${port + 1}`,
  });
  assert.equal(wrongOrigin.status, 403);

  const evilOrigin = await raw('POST', apiPath, {
    host: `127.0.0.1:${port}`,
    [TOKEN_HEADER]: srv.token,
    origin: 'http://evil.example.com',
  });
  assert.equal(evilOrigin.status, 403);

  const wrongToken = await raw('POST', apiPath, {
    host: `127.0.0.1:${port}`,
    [TOKEN_HEADER]: 'deadbeef',
    origin: `http://127.0.0.1:${port}`,
  });
  assert.equal(wrongToken.status, 403);
});

test('a valid token mutation reaches the API (404 for a missing shot, not 403)', async () => {
  const res = await raw('POST', '/api/episode/sample-episode/endstate/999', {
    host: `127.0.0.1:${port}`,
    [TOKEN_HEADER]: srv.token,
    origin: `http://127.0.0.1:${port}`,
  });
  assert.equal(res.status, 404);
});

test('mutations on static paths are 405, HEAD is allowed', async () => {
  const post = await raw('POST', '/gallery', { host: `127.0.0.1:${port}`, [TOKEN_HEADER]: srv.token });
  assert.equal(post.status, 405);
  const del = await raw('DELETE', '/core/render.js', { host: `127.0.0.1:${port}`, [TOKEN_HEADER]: srv.token });
  assert.equal(del.status, 405);
  const head = await new Promise<number>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'HEAD', path: '/gallery' }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(head, 200);
});

test('GET api returns the library and the sample episode', async () => {
  const library = JSON.parse((await raw('GET', '/api/library')).body);
  assert.equal(library.assets.length, 7);
  assert.ok(library.assetDefs.house_small);
  assert.ok(Object.values(library.wearables).flat().includes('mohawk'));
  const episode = JSON.parse((await raw('GET', '/api/episode/sample-episode')).body);
  assert.deepEqual(episode.shots.map((s: { id: string }) => s.id), ['001', '002', '003']);
  assert.equal(episode.characters.length, 2);
});

test('tokened endstate write works and the fixture state is restored', () => {
  const statePath = path.join(repoRoot(), 'fixtures', 'sample-episode', 'state.json');
  const before = readFileSync(statePath, 'utf8');
  return new Promise<void>((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/api/episode/sample-episode/endstate/001',
        headers: { host: `127.0.0.1:${port}`, [TOKEN_HEADER]: srv.token, origin: `http://127.0.0.1:${port}` },
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          try {
            assert.equal(res.statusCode, 200, body);
            const after = JSON.parse(readFileSync(statePath, 'utf8'));
            assert.equal(after.shot, '001');
          } finally {
            writeFileSync(statePath, before);
          }
          resolve();
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
});
