import path from 'node:path';
import { pruneAssets } from '../src/core/library.js';
import { resolveEpisodeDir, resolveWorkspace, repoRoot } from '../src/core/workspace.js';

const arg = process.argv[2];
if (!arg) {
  console.error('usage: node dist/cli/prune-assets.js <episode-slug-or-abs-path>');
  process.exitCode = 1;
} else {
  try {
    const root = repoRoot();
    const ws = resolveWorkspace(root);
    const ep = resolveEpisodeDir(root, ws, arg);
    const { removed } = pruneAssets({ repoRoot: root, episodeDir: ep });
    console.log(removed.length > 0 ? `pruned ${removed.length}: ${removed.join(', ')}` : 'nothing to prune');
    console.log(`episode: ${path.join(ep, 'assets')}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
