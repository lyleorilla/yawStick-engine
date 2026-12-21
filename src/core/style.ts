import type { PartKind } from './catalog.js';
import type { RigJoint } from './rig.js';

export const COLOR_NAMES = {
  black: '#141414',
  white: '#f5f5f2',
  gray: '#8a8a8a',
  light_gray: '#c2c2c2',
  dark_gray: '#4a4a4a',
  red: '#c93b3b',
  orange: '#d97b38',
  yellow: '#e0b63a',
  green: '#3f8f4f',
  dark_green: '#2c5f38',
  blue: '#3b62c9',
  navy: '#26324f',
  sky: '#7fb3d5',
  purple: '#7b4fb0',
  pink: '#d984a8',
  brown: '#7a5a3a',
  tan: '#c2a06a',
  skin: '#e8b98a',
} as const;

export type ColorName = keyof typeof COLOR_NAMES;

const HEX_RE = /^#[0-9a-f]{6}$/;

export function resolveColor(value: string): string {
  if (HEX_RE.test(value)) return value;
  const named = (COLOR_NAMES as Record<string, string>)[value];
  if (named) return named;
  throw new Error(`unknown colour "${value}" (expected a palette name from style.ts or a #rrggbb hex)`);
}

export type CharacterColors = {
  skin: string;
  primary: string;
  secondary: string;
};

export function resolveCharacterColors(colors: Partial<CharacterColors>): CharacterColors {
  try {
    return {
      skin: resolveColor(colors.skin ?? 'skin'),
      primary: resolveColor(colors.primary ?? 'blue'),
      secondary: resolveColor(colors.secondary ?? 'white'),
    };
  } catch (err) {
    throw new Error(`character colours: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export const STICK = {
  radius: 0.035,
  jointBallRadius: 0.045,
  headRadius: 0.15,
  roughness: 0.65,
  metalness: 0.0,
};

export const HEAD_WEARABLE_RADIUS = 0.15;

export const LIGHTING_PRESETS = {
  day: { sky: '#9fc4e8', sun: '#fff6e0', sunIntensity: 1.35, ambient: '#cfd8e3', ambientIntensity: 0.55, ground: '#b8b4a8' },
  golden: { sky: '#e8b98a', sun: '#ffd9a0', sunIntensity: 1.5, ambient: '#e0c3a8', ambientIntensity: 0.5, ground: '#a89070' },
  night: { sky: '#1c2333', sun: '#8ea6c9', sunIntensity: 0.55, ambient: '#2a3348', ambientIntensity: 0.35, ground: '#3a3f4a' },
} as const;

export type LightName = keyof typeof LIGHTING_PRESETS;

export type ResolvedPartShape = {
  kind: PartKind;
  size: [number, number, number];
  pos: [number, number, number];
  rot: [number, number, number];
  color: string;
  fit?: 'bone';
  anchor?: RigJoint;
};