import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { computeEndState } from '../src/core/endstate.js';
import { shotAssetDefs } from '../src/core/loader.js';
import { loadCharacter } from '../src/core/outfit-load.js';
import type { Shot } from '../src/core/render.js';
import { repoRoot, resolveEpisodeDir, resolveWorkspace } from '../src/core/workspace.js';

function main(): void {
  const [episodeArg, shotId] = process.argv.slice(2);
  if (!episodeArg || !shotId) {
    console.error('usage: node dist/cli/save-endstate.js <episode-slug-or-abs-path> <shot-id>');
    process.exitCode = 1;
    return;
  }
  const root = repoRoot();
  const ws = resolveWorkspace(root);
  const ep = resolveEpisodeDir(root, ws, episodeArg);
  const shot = JSON.parse(readFileSync(path.join(ep, 'shots', `${shotId}.json`), 'utf8')) as Shot;
  const charDir = path.join(ep, 'characters');
  const castSeeds: Record<string, number> = {};
  for (const f of readdirSync(charDir).sort()) {
    if (!f.endsWith('.json')) continue;
    const def = loadCharacter(root, ep, f.replace(/\.json$/, ''));
    castSeeds[def.id] = def.seed;
  }
  const endState = computeEndState(shot, { assets: shotAssetDefs(root, shot), castSeeds });
  const out = path.join(ep, 'state.json');
  writeFileSync(out, `${JSON.stringify(endState, null, 2)}\n`);
  console.log(`wrote ${out}`);
}

main();