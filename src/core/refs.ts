import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const SLOTS = ['hair', 'hat', 'top', 'bottom', 'shoes', 'accessory'] as const;

export const EMPTY_WEARABLE_ID = 'empty';

export type Refs = {
  assets: string[];
  wearables: string[];
};

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`failed to parse ${file}: ${msg}`);
  }
}

function collectWearableIds(character: unknown, out: Set<string>): void {
  if (typeof character !== 'object' || character === null) return;
  const rec = character as Record<string, unknown>;
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value !== EMPTY_WEARABLE_ID) out.add(value);
  };
  const outfit = rec.outfit;
  if (typeof outfit === 'object' && outfit !== null) {
    for (const slot of SLOTS) add((outfit as Record<string, unknown>)[slot]);
  }
  for (const slot of SLOTS) {
    const w = rec[slot];
    if (typeof w === 'object' && w !== null && typeof (w as Record<string, unknown>).id === 'string') {
      add((w as Record<string, unknown>).id);
    }
  }
}

function collectAssetIds(shot: unknown, out: Set<string>): void {
  if (typeof shot !== 'object' || shot === null) return;
  const place = (shot as Record<string, unknown>).place;
  if (!Array.isArray(place)) return;
  for (const p of place) {
    if (typeof p === 'object' && p !== null && typeof (p as Record<string, unknown>).asset === 'string') {
      out.add((p as Record<string, unknown>).asset as string);
    }
  }
}

export function collectReferencedIds(episodeDir: string): Refs {
  const assets = new Set<string>();
  const wearables = new Set<string>();

  const charDir = path.join(episodeDir, 'characters');
  if (existsSync(charDir)) {
    for (const f of readdirSync(charDir).filter((f) => f.endsWith('.json')).sort()) {
      collectWearableIds(readJson(path.join(charDir, f)), wearables);
    }
  }

  const planPath = path.join(episodeDir, 'plan.json');
  if (existsSync(planPath)) {
    const cast = (readJson(planPath) as { cast?: unknown }).cast;
    if (Array.isArray(cast)) for (const ch of cast) collectWearableIds(ch, wearables);
  }

  const shotsDir = path.join(episodeDir, 'shots');
  if (existsSync(shotsDir)) {
    for (const f of readdirSync(shotsDir).filter((f) => f.endsWith('.json')).sort()) {
      collectAssetIds(readJson(path.join(shotsDir, f)), assets);
    }
  }

  return { assets: [...assets].sort(), wearables: [...wearables].sort() };
}
