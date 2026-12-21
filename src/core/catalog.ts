import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { EMPTY_WEARABLE_ID, SLOTS } from './slots.js';
import { mirrorJoint, RIG_JOINTS, type RigJoint, type Vec3 } from './rig.js';

export type PartKind = 'box' | 'cylinder' | 'cone' | 'icosahedron';

export type AssetPart = {
  kind: PartKind;
  size: Vec3;
  pos: Vec3;
  rot: Vec3;
  color: string;
  fit?: 'bone';
  anchor?: RigJoint;
  tag?: string;
};

export type AssetDef = {
  id: string;
  bbox: Vec3;
  walkable: boolean;
  parts: AssetPart[];
};

export type WearableDef = {
  id: string;
  slot: (typeof SLOTS)[number];
  anchor: (typeof RIG_JOINTS)[number];
  parts: AssetPart[];
  hides: string[];
};

const ID_RE = /^[a-z0-9_]{1,64}$/;
const TAG_RE = /^[a-z0-9_-]{1,32}$/;
const HIDES_ENTRY_RE = /^[a-z0-9_]{1,64}(:[a-z0-9_-]{1,32})?$/;
const HEX_RE = /^#[0-9a-f]{6}$/;
const PART_KINDS: readonly PartKind[] = ['box', 'cylinder', 'cone', 'icosahedron'];
const MAX_ASSET_PARTS = 24;
const MAX_WEARABLE_PARTS = 12;

function fail(file: string, msg: string): never {
  throw new Error(`${file}: ${msg}`);
}

function isVec3(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function checkVec3(file: string, v: unknown, what: string, positive = false): Vec3 {
  if (!isVec3(v)) fail(file, `${what} must be 3 finite numbers`);
  if (positive && !(v as Vec3).every((n) => n > 0)) fail(file, `${what} must be positive`);
  return v as Vec3;
}

function checkColor(file: string, c: unknown): string {
  if (c === 'primary' || c === 'secondary') return c;
  if (typeof c === 'string' && HEX_RE.test(c)) return c;
  fail(file, 'color must be primary, secondary or #rrggbb');
}

function checkPart(file: string, raw: unknown, allowFit: boolean): AssetPart {
  if (typeof raw !== 'object' || raw === null) fail(file, 'part must be an object');
  const p = raw as Record<string, unknown>;
  if (!PART_KINDS.includes(p.kind as PartKind)) fail(file, `part.kind must be one of ${PART_KINDS.join(', ')}`);
  const size = checkVec3(file, p.size, 'part.size', true);
  const pos = checkVec3(file, p.pos, 'part.pos');
  const rot = p.rot === undefined ? ([0, 0, 0] as Vec3) : checkVec3(file, p.rot, 'part.rot');
  const color = checkColor(file, p.color);
  if (p.fit !== undefined && p.fit !== 'bone') fail(file, 'part.fit must be "bone"');
  if (p.fit === 'bone' && !allowFit) fail(file, 'part.fit is only allowed on wearables');
  const part: AssetPart = { kind: p.kind as PartKind, size, pos, rot, color };
  if (p.fit === 'bone') part.fit = 'bone';
  if (p.anchor !== undefined) {
    if (typeof p.anchor !== 'string' || !(RIG_JOINTS as readonly string[]).includes(p.anchor)) {
      fail(file, `part.anchor must be one of ${RIG_JOINTS.join(', ')}`);
    }
    part.anchor = p.anchor as RigJoint;
  }
  if (p.tag !== undefined) {
    if (typeof p.tag !== 'string' || !TAG_RE.test(p.tag)) fail(file, 'part.tag must match ^[a-z0-9_-]{1,32}$');
    part.tag = p.tag;
  }
  return part;
}

function checkParts(file: string, raw: unknown, max: number, allowFit: boolean): AssetPart[] {
  if (!Array.isArray(raw) || raw.length < 1) fail(file, 'parts must be a non-empty array');
  if (raw.length > max) fail(file, `parts must have at most ${max} entries`);
  return raw.map((p) => checkPart(file, p, allowFit));
}

export function loadAsset(repoRoot: string, id: string): AssetDef {
  if (!ID_RE.test(id)) fail(id, 'invalid asset id');
  const file = path.join(repoRoot, 'library', 'assets', `${id}.json`);
  const def = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  if (def.id !== id) fail(file, `id must match the filename (${id})`);
  const bbox = checkVec3(file, def.bbox, 'bbox', true);
  if (typeof def.walkable !== 'boolean') fail(file, 'walkable must be a boolean');
  const parts = checkParts(file, def.parts, MAX_ASSET_PARTS, false);
  return { id, bbox, walkable: def.walkable, parts };
}

export function loadWearable(repoRoot: string, id: string): WearableDef {
  if (!ID_RE.test(id)) fail(id, 'invalid wearable id');
  const file = path.join(repoRoot, 'library', 'wearables', `${id}.json`);
  const def = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  if (def.id !== id) fail(file, `id must match the filename (${id})`);
  if (typeof def.slot !== 'string' || !(SLOTS as readonly string[]).includes(def.slot)) {
    fail(file, `slot must be one of ${SLOTS.join(', ')}`);
  }
  if (typeof def.anchor !== 'string' || !(RIG_JOINTS as readonly string[]).includes(def.anchor)) {
    fail(file, `anchor must be one of ${RIG_JOINTS.join(', ')}`);
  }
  const parts = checkParts(file, def.parts, MAX_WEARABLE_PARTS, true);
  if (
    !Array.isArray(def.hides) ||
    !def.hides.every((h) => typeof h === 'string' && (HIDES_ENTRY_RE.test(h) || (SLOTS as readonly string[]).includes(h)))
  ) {
    fail(file, 'hides entries must be wearable ids, or a slot, or slot:tag');
  }
  return {
    id,
    slot: def.slot as WearableDef['slot'],
    anchor: def.anchor as WearableDef['anchor'],
    parts,
    hides: def.hides as string[],
  };
}

export type AssetCatalogEntry = {
  id: string;
  size: Vec3;
};

export function bonesCovered(w: WearableDef): RigJoint[] {
  const out = new Set<RigJoint>();
  for (const p of w.parts) {
    const anchor = p.anchor ?? w.anchor;
    out.add(anchor);
    const mirrored = mirrorJoint(anchor);
    if (mirrored !== anchor) out.add(mirrored);
  }
  return [...out].sort();
}

export function assetCatalog(repoRoot: string): AssetCatalogEntry[] {
  const dir = path.join(repoRoot, 'library', 'assets');
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const id = f.replace(/\.json$/, '');
      return { id, size: loadAsset(repoRoot, id).bbox };
    });
}

export function wearableCatalog(repoRoot: string): Record<(typeof SLOTS)[number], string[]> {
  const dir = path.join(repoRoot, 'library', 'wearables');
  const out: Record<(typeof SLOTS)[number], string[]> = { hair: [], hat: [], top: [], bottom: [], shoes: [], accessory: [] };
  for (const slot of SLOTS) out[slot].push(EMPTY_WEARABLE_ID);
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const id = f.replace(/\.json$/, '');
    out[loadWearable(repoRoot, id).slot].push(id);
  }
  for (const slot of SLOTS) out[slot].sort();
  return out;
}

function rotMatrix(deg: Vec3): number[][] {
  const rx = (deg[0] * Math.PI) / 180;
  const ry = (deg[1] * Math.PI) / 180;
  const rz = (deg[2] * Math.PI) / 180;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  return [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ];
}

export function partAabb(part: AssetPart): { min: Vec3; max: Vec3 } {
  const r = rotMatrix(part.rot);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const cx of [-1, 1]) {
    for (const cy of [-1, 1]) {
      for (const cz of [-1, 1]) {
        const v = [(cx * part.size[0]) / 2, (cy * part.size[1]) / 2, (cz * part.size[2]) / 2];
        for (let i = 0; i < 3; i++) {
          const w = r[i][0] * v[0] + r[i][1] * v[1] + r[i][2] * v[2];
          min[i] = Math.min(min[i], w);
          max[i] = Math.max(max[i], w);
        }
      }
    }
  }
  return {
    min: [min[0] + part.pos[0], min[1] + part.pos[1], min[2] + part.pos[2]],
    max: [max[0] + part.pos[0], max[1] + part.pos[1], max[2] + part.pos[2]],
  };
}
