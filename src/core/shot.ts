import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import { repoRoot } from './workspace.js';

export type ValidationResult = {
  ok: boolean;
  errors: string[];
};

export type ShotContext = {
  cast?: string[];
  assets?: string[];
};

type AnyRec = Record<string, unknown>;

let cache: { shot?: ValidateFunction; character?: ValidateFunction } = {};

function compile(file: string): ValidateFunction {
  const schema = JSON.parse(readFileSync(path.join(repoRoot(), 'schema', file), 'utf8'));
  return new Ajv({ allErrors: true }).compile(schema);
}

function validators(): { shot: ValidateFunction; character: ValidateFunction } {
  if (!cache.shot) {
    cache = { shot: compile('shot.schema.json'), character: compile('character.schema.json') };
  }
  return cache as { shot: ValidateFunction; character: ValidateFunction };
}

export function formatSchemaError(err: ErrorObject): string {
  const p = err.instancePath.startsWith('/') ? err.instancePath.slice(1) : err.instancePath;
  const prefix = p === '' ? '' : `${p}: `;
  if (err.keyword === 'enum') {
    const values = (err.params as { allowedValues: unknown[] }).allowedValues ?? [];
    return `${prefix}must be one of ${values.join(', ')}`;
  }
  if (err.keyword === 'additionalProperties') {
    const key = (err.params as { additionalProperty: string }).additionalProperty;
    return `${prefix}unexpected key "${key}"`;
  }
  return `${prefix}${err.message ?? 'is invalid'}`;
}

export function validateCharacter(character: unknown): ValidationResult {
  const v = validators().character;
  const ok = v(character) as boolean;
  return { ok, errors: ok ? [] : (v.errors ?? []).map(formatSchemaError) };
}

export function validateShot(shot: unknown, ctx: ShotContext = {}): ValidationResult {
  const v = validators().shot;
  const schemaOk = v(shot) as boolean;
  if (!schemaOk) {
    return { ok: false, errors: (v.errors ?? []).map(formatSchemaError) };
  }
  const errors = semanticShotErrors(shot as AnyRec, ctx);
  return { ok: errors.length === 0, errors };
}

function isPoint3(value: unknown): boolean {
  return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function semanticShotErrors(shot: AnyRec, ctx: ShotContext): string[] {
  const errors: string[] = [];
  const actors = (Array.isArray(shot.actors) ? shot.actors : []) as AnyRec[];
  const actorIds = actors.map((a) => String(a.id));
  const actorSet = new Set(actorIds);
  const actorList = [...actorSet].join(', ');
  const seenActors = new Set<string>();
  for (const id of actorIds) {
    if (seenActors.has(id)) errors.push(`actors: duplicate actor id "${id}"`);
    seenActors.add(id);
  }
  if (ctx.cast) {
    for (const [i, a] of actors.entries()) {
      const c = String(a.character);
      if (!ctx.cast.includes(c)) {
        errors.push(`actors/${i}/character: unknown character "${c}" (cast: ${ctx.cast.join(', ')})`);
      }
    }
  }
  const place = (Array.isArray(shot.place) ? shot.place : []) as AnyRec[];
  const seenPlace = new Set<string>();
  const placeIds: string[] = [];
  for (const [i, p] of place.entries()) {
    const pid = String(p.id);
    if (seenPlace.has(pid)) errors.push(`place: duplicate place id "${pid}"`);
    seenPlace.add(pid);
    placeIds.push(pid);
    if (ctx.assets) {
      const asset = String(p.asset);
      if (!ctx.assets.includes(asset)) {
        errors.push(`place/${i}/asset: unknown asset "${asset}" (assets: ${ctx.assets.join(', ')})`);
      }
    }
  }
  const actions = (Array.isArray(shot.actions) ? shot.actions : []) as AnyRec[];
  for (const [i, a] of actions.entries()) {
    const where = `actions/${i}`;
    const actorId = String(a.actor);
    if (!actorSet.has(actorId)) {
      errors.push(`${where}/actor: unknown actor "${actorId}" (actors: ${actorList})`);
    }
    for (const key of ['at', 'face_toward'] as const) {
      const value = a[key];
      if (typeof value === 'string' && !actorSet.has(value) && !seenPlace.has(value)) {
        errors.push(`${where}/${key}: unknown actor or place "${value}" (actors: ${actorList}; places: ${placeIds.join(', ')})`);
      }
    }
    const action = String(a['do']);
    if ((action === 'walk' || action === 'run') && !isPoint3(a.to)) {
      errors.push(`${where}: ${action} needs "to" [x,y,z]`);
    }
    if (action === 'turn' && a.face_toward === undefined) {
      errors.push(`${where}: turn needs "face_toward" (a point or actor id)`);
    }
    if ((action === 'look' || action === 'point') && a.at === undefined) {
      errors.push(`${where}: ${action} needs "at" (a point or actor id)`);
    }
    if (action === 'emote' && typeof a.face !== 'string') {
      errors.push(`${where}: emote needs "face" (happy, sad, angry, shock, neutral)`);
    }
  }
  const camera = (Array.isArray(shot.camera) ? shot.camera : []) as AnyRec[];
  const duration = shot.duration_s;
  if (camera.length > 0) {
    const first = camera[0].t;
    if (first !== 0) {
      errors.push(`camera/0/t: first camera keyframe must be at t=0 (got ${String(first)})`);
    }
    for (let i = 1; i < camera.length; i++) {
      const t = camera[i].t;
      const prev = camera[i - 1].t;
      if (!(typeof t === 'number' && typeof prev === 'number' && t > prev)) {
        errors.push(`camera/${i}/t: must be greater than the previous keyframe (${String(prev)})`);
      }
    }
    if (typeof duration === 'number') {
      for (const [i, c] of camera.entries()) {
        const t = c.t;
        if (typeof t === 'number' && t > duration) {
          errors.push(`camera/${i}/t: must not be past duration_s (${duration})`);
        }
      }
    }
  }
  return errors;
}

export function talkMismatch(shot: AnyRec): string[] {
  const out: string[] = [];
  const actions = (Array.isArray(shot.actions) ? shot.actions : []) as AnyRec[];
  for (const [i, a] of actions.entries()) {
    if (a['do'] !== 'talk') continue;
    const line = a.line;
    if (typeof line !== 'string') continue;
    const words = line.trim().split(/\s+/).filter((w) => w.length > 0).length;
    if (words === 0) continue;
    const dur = a.dur;
    if (typeof dur !== 'number') continue;
    const lo = words * 0.25;
    const hi = Math.max(words * 0.5, 1.5);
    if (dur < lo || dur > hi) {
      out.push(`actions/${i}: talk dur ${dur}s is far from the line length (${words} word${words === 1 ? '' : 's'}: expected ${lo}s to ${hi}s)`);
    }
  }
  return out;
}
