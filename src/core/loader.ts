import { loadAsset, type AssetDef } from './catalog.js';

export function loadAssetDefs(root: string, ids: Iterable<string>): Record<string, AssetDef> {
  const out: Record<string, AssetDef> = {};
  for (const id of new Set(ids)) out[id] = loadAsset(root, id);
  return out;
}

export function shotAssetDefs(root: string, shot: { place: Array<{ asset: string }> }): Record<string, AssetDef> {
  return loadAssetDefs(root, shot.place.map((p) => p.asset));
}
