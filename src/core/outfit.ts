import { EMPTY_WEARABLE_ID, SLOTS } from './slots.js';
import { resolveColor, type CharacterColors } from './style.js';
import type { WearableDef } from './catalog.js';
import type { RigJoint } from './rig.js';

export type WearSlot = (typeof SLOTS)[number];

export type BaseKind = 'male' | 'female' | 'child';

export type OutfitSlots = Record<WearSlot, string>;

export type SlotColors = Partial<Record<WearSlot, string>>;

export type CharacterDef = {
  id: string;
  base: BaseKind;
  colors: CharacterColors;
  slotColors: SlotColors;
  seed: number;
  outfit: OutfitSlots;
};

export type ResolvedOutfitPart = {
  wearableId: string;
  slot: WearSlot;
  anchor: RigJoint;
  kind: 'box' | 'cylinder' | 'cone' | 'icosahedron';
  size: [number, number, number];
  pos: [number, number, number];
  rot: [number, number, number];
  color: string;
  fit?: 'bone';
};

export type ResolvedOutfit = {
  worn: WearableDef[];
  hidden: string[];
  parts: ResolvedOutfitPart[];
};

export const DEFAULT_OUTFITS: Record<BaseKind, Partial<OutfitSlots>> = {
  male: { hair: 'boy_hair', top: 'tshirt', bottom: 'pants', shoes: 'sneakers' },
  female: { hair: 'girl_hair', top: 'tshirt', bottom: 'skirt', shoes: 'sneakers' },
  child: { hair: 'boy_hair', top: 'tshirt', bottom: 'shorts', shoes: 'sneakers' },
};

function fail(file: string, msg: string): never {
  throw new Error(`${file}: ${msg}`);
}

const COLOR_KEYS = new Set<string>(['skin', 'primary', 'secondary', ...SLOTS]);

export function resolveSlotColors(rawColors: unknown): SlotColors {
  const out: SlotColors = {};
  if (rawColors === undefined) return out;
  if (typeof rawColors !== 'object' || rawColors === null) fail('colors', 'must be an object');
  for (const key of Object.keys(rawColors as Record<string, unknown>)) {
    if (!COLOR_KEYS.has(key)) fail(`colors`, `unexpected key "${key}"`);
    if (key === 'skin' || key === 'primary' || key === 'secondary') continue;
    const value = (rawColors as Record<string, unknown>)[key];
    if (typeof value !== 'string') fail(`colors.${key}`, 'must be a colour name or #rrggbb hex');
    try {
      out[key as WearSlot] = resolveColor(value);
    } catch (err) {
      fail(`colors.${key}`, err instanceof Error ? err.message : String(err));
    }
  }
  return out;
}

export function resolveOutfit(character: CharacterDef, wearables: WearableDef[]): ResolvedOutfit {
  const byId = new Map(wearables.map((w) => [w.id, w]));
  const worn: WearableDef[] = [];
  for (const slot of SLOTS) {
    const id = character.outfit[slot];
    if (id === EMPTY_WEARABLE_ID) continue;
    const def = byId.get(id);
    if (!def) fail(id, 'wearable definition was not provided to resolveOutfit');
    worn.push(def);
  }
  const hiddenWhole = new Set<string>();
  const hiddenTagged = new Set<string>();
  const hiddenReport = new Set<string>();
  for (const w of worn) {
    for (const h of w.hides) {
      if (h.includes(':')) {
        hiddenTagged.add(h);
      } else if ((SLOTS as readonly string[]).includes(h)) {
        for (const other of worn) {
          if (other.slot === h) hiddenWhole.add(other.id);
        }
      } else {
        hiddenWhole.add(h);
      }
    }
  }
  const parts: ResolvedOutfitPart[] = [];
  for (const w of worn) {
    if (hiddenWhole.has(w.id)) {
      hiddenReport.add(w.id);
      continue;
    }
    let anyVisible = false;
    for (const p of w.parts) {
      if (p.tag && hiddenTagged.has(`${w.slot}:${p.tag}`)) continue;
      anyVisible = true;
      parts.push({
        wearableId: w.id,
        slot: w.slot,
        anchor: p.anchor ?? w.anchor,
        kind: p.kind,
        size: p.size,
        pos: p.pos,
        rot: p.rot,
        color: resolvePartColor(p.color, character, w.slot),
        ...(p.fit ? { fit: p.fit } : {}),
      });
    }
    if (!anyVisible) hiddenReport.add(w.id);
  }
  return { worn, hidden: [...hiddenReport].sort(), parts };
}

function resolvePartColor(color: string, character: CharacterDef, slot: WearSlot): string {
  const colors = character.colors;
  if (color === 'primary') return character.slotColors[slot] ?? colors.primary;
  if (color === 'secondary') return colors.secondary;
  try {
    return resolveColor(color);
  } catch (err) {
    throw new Error(`part colour: ${err instanceof Error ? err.message : String(err)}`);
  }
}