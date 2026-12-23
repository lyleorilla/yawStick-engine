import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assetCatalog, loadAsset, loadWearable, wearableCatalog } from '../core/catalog.js';
import { computeEndState } from '../core/endstate.js';
import { shotAssetDefs } from '../core/loader.js';
import { loadCharacter } from '../core/outfit-load.js';
import type { Shot } from '../core/render.js';
import { EMPTY_WEARABLE_ID } from '../core/slots.js';
import { validateShot } from '../core/shot.js';
import { isSlug, resolveEpisodeDir } from '../core/workspace.js';

export type ApiCtx = { root: string; workspace: string };
export type ApiResponse = { status: number; body: unknown };

function jsonFile(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function episodeDir(ctx: ApiCtx, slug: string): string | null {
  if (!isSlug(slug)) return null;
  if (existsSync(path.join(ctx.workspace, 'episodes', slug))) {
    return resolveEpisodeDir(ctx.root, ctx.workspace, slug);
  }
  if (existsSync(path.join(ctx.root, 'fixtures', slug))) {
    return resolveEpisodeDir(ctx.root, ctx.workspace, path.join(ctx.root, 'fixtures', slug));
  }
  return null;
}

function libraryBody(ctx: ApiCtx): unknown {
  const assets = assetCatalog(ctx.root);
  const wearables = wearableCatalog(ctx.root);
  const assetDefs: Record<string, unknown> = {};
  for (const entry of assets) assetDefs[entry.id] = loadAsset(ctx.root, entry.id);
  const wearableDefs: Record<string, unknown> = {};
  for (const ids of Object.values(wearables)) {
    for (const id of ids) {
      if (id === EMPTY_WEARABLE_ID) continue;
      wearableDefs[id] = loadWearable(ctx.root, id);
    }
  }
  return { assets: assets.map((e) => e.id), wearables, assetDefs, wearableDefs };
}

function shotIds(ep: string): string[] {
  const dir = path.join(ep, 'shots');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace(/\.json$/, ''))
    .sort();
}

export function apiGet(pathname: string, ctx: ApiCtx): ApiResponse | null {
  if (pathname === '/api/library') return { status: 200, body: libraryBody(ctx) };

  const ep = pathname.match(/^\/api\/episode\/([^/]+)(?:\/(plan|shots|characters)(?:\/([^/]+))?)?$/);
  if (!ep) return null;
  const dir = episodeDir(ctx, ep[1]);
  if (dir === null) return { status: 404, body: { error: 'unknown episode or invalid slug' } };
  const section = ep[2];
  const itemId = ep[3];

  if (!section) {
    const planPath = path.join(dir, 'plan.json');
    const shots = shotIds(dir).map((id) => ({ id, json: jsonFile(path.join(dir, 'shots', `${id}.json`)) }));
    const charDir = path.join(dir, 'characters');
    const characters = existsSync(charDir)
      ? readdirSync(charDir)
          .filter((f) => f.endsWith('.json'))
          .map((f) => jsonFile(path.join(charDir, f)))
      : [];
    return {
      status: 200,
      body: { slug: ep[1], plan: existsSync(planPath) ? jsonFile(planPath) : null, characters, shots },
    };
  }
  if (section === 'plan') {
    const planPath = path.join(dir, 'plan.json');
    if (!existsSync(planPath)) return { status: 404, body: { error: 'no plan.json' } };
    return { status: 200, body: jsonFile(planPath) };
  }
  if (!itemId || !isSlug(itemId)) return { status: 404, body: { error: 'invalid item id' } };
  const file = path.join(dir, section === 'shots' ? 'shots' : 'characters', `${itemId}.json`);
  if (!existsSync(file)) return { status: 404, body: { error: 'not found' } };
  return { status: 200, body: jsonFile(file) };
}

export function apiPost(pathname: string, ctx: ApiCtx): ApiResponse | null {
  const ep = pathname.match(/^\/api\/episode\/([^/]+)\/endstate\/([^/]+)$/);
  if (!ep) return null;
  const dir = episodeDir(ctx, ep[1]);
  if (dir === null || !isSlug(ep[2])) return { status: 404, body: { error: 'unknown episode or invalid ids' } };
  const shotPath = path.join(dir, 'shots', `${ep[2]}.json`);
  if (!existsSync(shotPath)) return { status: 404, body: { error: 'shot not found' } };
  const shot = jsonFile(shotPath) as Shot;
  const castIds = existsSync(path.join(dir, 'characters'))
    ? readdirSync(path.join(dir, 'characters'))
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.replace(/\.json$/, ''))
    : [];
  const validation = validateShot(shot, { cast: castIds, assets: assetCatalog(ctx.root).map((e) => e.id) });
  if (!validation.ok) return { status: 422, body: { errors: validation.errors } };
  const castSeeds: Record<string, number> = {};
  for (const id of castIds) castSeeds[id] = loadCharacter(ctx.root, dir, id).seed;
  const endState = computeEndState(shot, { assets: shotAssetDefs(ctx.root, shot), castSeeds });
  const out = path.join(dir, 'state.json');
  writeFileSync(out, `${JSON.stringify(endState, null, 2)}\n`);
  return { status: 200, body: { wrote: out, shot: endState.shot } };
}
