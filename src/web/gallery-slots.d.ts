export const MANNEQUIN_OUTFIT: Record<string, string>;
export const EMOTE_FACES: string[];
export const CLIP_SPECS: Array<{
  action: string;
  params: Record<string, unknown>;
  follow?: number[];
}>;
export function buildGallerySlots(library: unknown, episode: unknown): GallerySlot[];
export interface GallerySlot {
  label: string;
  shot: Shot;
  t: number;
  cast?: boolean;
  outfitOverride?: Record<string, string>;
  override?: Record<string, unknown>;
  hideHairHat?: boolean;
}
import { Shot } from '../core/render.js';