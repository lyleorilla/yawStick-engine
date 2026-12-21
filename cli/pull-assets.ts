import path from 'node:path';
import { pullAssets } from '../src/core/library.js';
import { resolveEpisodeDir, resolveWorkspace, repoRoot } from '../src/core/workspace.js';

const arg = process.argv[2];
if (!arg) {
  console.error('usage: node dist/cli/pull-assets.js <episode-slug-or-abs-path>');
  process.exitCode = 1;
} else {
  try {
    const root = repoRoot();
    const ws = resolveWorkspace(root);
    const ep = resolveEpisodeDir(root, ws, arg);
    const lock = pullAssets({ repoRoot: root, episodeDir: ep });
    console.log(`pulled ${lock.entries.length} file(s) into ${path.join(ep, 'assets')}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
