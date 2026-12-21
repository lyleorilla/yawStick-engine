import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadWearable } from './catalog.js';
import { EMPTY_WEARABLE_ID, SLOTS } from './slots.js';
import { resolveCharacterColors, type CharacterColors } from './style.js';
import {
  DEFAULT_OUTFITS,
  resolveOutfit,
  resolveSlotColors,
  type CharacterDef,
  type OutfitSlots,
  type ResolvedOutfit,
  type WearSlot,
} from './outfit.js';

function fail(file: string, msg: string): never {
  throw new Error(`${file}: ${msg}`);
}

export function wearablesBySlot(repoRoot: string): Record<WearSlot, string[]> {
  const dir = path.join(repoRoot, 'library', 'wearables');
  const out = { hair: [], hat: [], top: [], bottom: [], shoes: [], accessory: [] } as Record<WearSlot, string[]>;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const id = f.replace(/\.json$/, '');
    out[loadWearable(repoRoot, id).slot].push(id);
  }
  return out;
}

export function loadCharacter(repoRoot: string, episodeDir: string, id: string): CharacterDef {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(id)) fail(id, 'invalid character id');
  const file = path.join(episodeDir, 'characters', `${id}.json`);
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch (err) {
    fail(file, err instanceof Error ? err.message : String(err));
  }
  if (raw.id !== id) fail(file, `id must match the filename (${id})`);
  if (raw.base !== 'male' && raw.base !== 'female' && raw.base !== 'child') {
    fail(file, 'base must be male, female or child');
  }
  const colors = resolveCharacterColors((raw.colors ?? {}) as Partial<CharacterColors>);
  const slotColors = resolveSlotColors(raw.colors);
  const seed = raw.seed;
  if (typeof seed !== 'number' || !Number.isFinite(seed)) fail(file, 'seed must be a finite number');
  const outfit = {} as OutfitSlots;
  const cat = wearablesBySlot(repoRoot);
  for (const slot of SLOTS) {
    const value = (raw.outfit as Record<string, unknown> | undefined)?.[slot];
    if (value === undefined) {
      outfit[slot] = DEFAULT_OUTFITS[raw.base][slot] ?? EMPTY_WEARABLE_ID;
      continue;
    }
    if (typeof value !== 'string') fail(file, `outfit.${slot} must be a wearable id`);
    if (value !== EMPTY_WEARABLE_ID && !cat[slot].includes(value)) {
      fail(file, `outfit.${slot}: "${value}" is not a wearable in the ${slot} slot`);
    }
    outfit[slot] = value;
  }
  return { id, base: raw.base, colors, slotColors, seed, outfit };
}

export function resolveOutfitOnDisk(repoRoot: string, character: CharacterDef): ResolvedOutfit {
  const ids = SLOTS.map((slot) => character.outfit[slot]).filter((id) => id !== EMPTY_WEARABLE_ID);
  return resolveOutfit(character, ids.map((id) => loadWearable(repoRoot, id)));
}
