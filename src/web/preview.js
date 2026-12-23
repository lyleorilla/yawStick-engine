// Phase 4b preview page: deterministic frame stepping + chunked JPEG upload.
// Sequencing is purely awaited responses: no timers, no requestAnimationFrame.
import { renderFrame } from '/core/render.js';
import { renderStickmanFrame } from '/view/stickman.js';
import { DEFAULT_OUTFITS, resolveOutfit } from '/core/outfit.js';
import { resolveCharacterColors } from '/core/style.js';
import { packFrames, PREVIEW_CHUNK, previewFramePlan } from '/core/preview.js';

const TOKEN = window.STICKMAN_TOKEN;
const TOKEN_HEADER = 'x-stickman-token';
const EPISODE = 'sample-episode';
const EMPTY_OUTFIT = { hair: 'empty', hat: 'empty', top: 'empty', bottom: 'empty', shoes: 'empty', accessory: 'empty' };

const glLine = document.getElementById('glLine');
const statusEl = document.getElementById('status');
const shotNav = document.getElementById('shotNav');
const player = document.getElementById('player');
const logEl = document.getElementById('log');

function log(line) {
  logEl.textContent = `${logEl.textContent}${logEl.textContent ? '\n' : ''}${line}`;
}

function checkWebGL2() {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2'));
  } catch {
    return false;
  }
}

function showWebGL2() {
  const ok = checkWebGL2();
  glLine.textContent = ok
    ? 'WebGL2: available'
    : 'WebGL2: NOT available — previews need Safari 15.2+ or Chrome on this Mac';
  glLine.className = ok ? 'ok' : 'bad';
  return ok;
}

function authHeaders(extra = {}) {
  return { [TOKEN_HEADER]: TOKEN, ...extra };
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
}

// Same character resolution the gallery uses for cast tiles, built on the
// fs-free core modules so the browser and Node agree on every pixel.
function buildVisuals(characters, wearableDefs, castSeeds) {
  const wearables = Object.values(wearableDefs);
  const visuals = {};
  for (const def of characters) {
    castSeeds[def.id] = def.seed ?? 1;
    visuals[def.id] = {
      skin: resolveCharacterColors(def.colors ?? {}).skin,
      outfit: resolveOutfit(
        {
          ...def,
          colors: resolveCharacterColors(def.colors ?? {}),
          slotColors: def.slotColors ?? {},
          outfit: { ...EMPTY_OUTFIT, ...(DEFAULT_OUTFITS[def.base] ?? {}), ...def.outfit },
        },
        wearables,
      ),
    };
  }
  return visuals;
}

function toJpeg(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('canvas.toBlob returned no blob'))),
      'image/jpeg',
      0.7,
    );
  });
}

async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

async function postChunk(url, frameIndex, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: authHeaders({ 'content-type': 'application/octet-stream', 'x-frame-index': String(frameIndex) }),
    body,
  });
  if (!res.ok) throw new Error(`frame upload -> ${res.status} ${await res.text()}`);
  return res.json();
}

async function renderShot(library, visuals, castSeeds, shot, canvas, assetsCtx) {
  const started = performance.now();
  const plan = previewFramePlan(shot.duration_s);
  const framesUrl = `/api/episode/${EPISODE}/preview/${shot.id}/frames`;

  const startRes = await postJson(`/api/episode/${EPISODE}/preview/${shot.id}/start`, {});
  if (startRes.status === 409) throw new Error(`another render is in progress: ${startRes.json.error}`);
  if (startRes.status !== 200) throw new Error(`start failed: ${JSON.stringify(startRes.json)}`);
  if (startRes.json.status === 'cached') {
    statusEl.textContent = `shot ${shot.id}: cached, ${startRes.json.frames} frames (shot JSON unchanged)`;
    log(`${shot.id}: cached (${startRes.json.frames} frames, sha256 unchanged)`);
    return { cached: true, mp4Url: startRes.json.mp4Url, frames: startRes.json.frames };
  }

  const expected = startRes.json.frames;
  if (expected !== plan.count) throw new Error(`frame plan mismatch: server ${expected}, plan ${plan.count}`);
  log(`${shot.id}: rendering ${expected} frames at 15 fps (${PREVIEW_CHUNK}-frame chunks)…`);

  let uploaded = 0;
  for (let c = 0; c < expected; c += PREVIEW_CHUNK) {
    const end = Math.min(c + PREVIEW_CHUNK, expected);
    const frames = [];
    for (let i = c; i < end; i++) {
      const frame = renderFrame(shot, plan.timestamps[i], assetsCtx);
      renderStickmanFrame(canvas, frame, { assetDefs: library.assetDefs, visuals });
      const blob = await toJpeg(canvas);
      frames.push(new Uint8Array(await blob.arrayBuffer()));
    }
    const chunk = await postChunk(framesUrl, c, packFrames(frames));
    if (chunk.done) {
      const elapsed = (performance.now() - started) / 1000;
      statusEl.textContent = `shot ${shot.id}: encoded ${chunk.frames} frames in ${elapsed.toFixed(1)} s (pipeline ${(chunk.frames / elapsed).toFixed(1)} fps, encode ${chunk.encodeMs} ms)`;
      log(`${shot.id}: encoded ${chunk.width}x${chunk.height}, ${chunk.frames} frames, ${(chunk.duration).toFixed(3)} s, encode ${chunk.encodeMs} ms`);
      return { cached: false, mp4Url: chunk.mp4Url, frames: chunk.frames };
    }
    uploaded = chunk.received;
    statusEl.textContent = `shot ${shot.id}: uploaded ${uploaded} / ${expected} frames…`;
  }
  throw new Error(`upload ended without done at ${uploaded} / ${expected} frames`);
}

async function main() {
  if (!showWebGL2()) {
    statusEl.textContent = 'WebGL2 is required to render previews.';
    return;
  }
  const [library, episode] = await Promise.all([
    fetchJson('/api/library'),
    fetchJson(`/api/episode/${EPISODE}`),
  ]);
  const castSeeds = {};
  const visuals = buildVisuals(episode.characters ?? [], library.wearableDefs, castSeeds);
  const assetsCtx = { assets: library.assetDefs, castSeeds };

  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 640;

  const buttons = new Map();
  shotNav.innerHTML = '';
  for (const shot of episode.shots) {
    const btn = document.createElement('button');
    btn.textContent = `${shot.id} (${shot.json.duration_s}s)`;
    shotNav.append(btn);
    buttons.set(shot.id, btn);
  }
  statusEl.textContent = `${episode.shots.length} shots ready — pick one to render its 360x640 preview`;

  async function renderShotById(id) {
    for (const [, b] of buttons) b.disabled = true;
    buttons.get(id).classList.add('active');
    player.removeAttribute('src');
    statusEl.textContent = `shot ${id}: starting…`;
    try {
      const shot = episode.shots.find((s) => s.id === id).json;
      const result = await renderShot(library, visuals, castSeeds, shot, canvas, assetsCtx);
      player.src = `${result.mp4Url}?v=${Date.now()}`;
      player.play().catch(() => {});
    } catch (err) {
      statusEl.textContent = `shot ${id} failed: ${err instanceof Error ? err.message : String(err)}`;
      log(`ERROR ${id}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      for (const [, b] of buttons) b.disabled = false;
    }
  }

  for (const [id, btn] of buttons) btn.onclick = () => renderShotById(id);
}

main().catch((err) => {
  statusEl.textContent = `preview failed: ${err instanceof Error ? err.message : String(err)}`;
});
