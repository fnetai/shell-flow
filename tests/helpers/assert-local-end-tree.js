import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Fails hard if `@fnet/end-tree` resolves into Bun's npm cache or lacks the
 * local 0.3.0 exports. Prevents a test suite from silently passing against a
 * published npm copy when verifying local worktrees.
 */
export async function assertLocalEndTree({
  fromFile = path.resolve(import.meta.dir, '..', '..', 'src', 'index.js'),
} = {}) {
  const resolvedUrl = import.meta.resolve('@fnet/end-tree', pathToFileURL(fromFile).href);
  const resolvedPath = resolvedUrl.startsWith('file:') ? fileURLToPath(resolvedUrl) : resolvedUrl;
  const realPath = fs.existsSync(resolvedPath) ? fs.realpathSync(resolvedPath) : resolvedPath;
  const norm = realPath.replaceAll('\\', '/');
  if (norm.includes('/.bun/install/cache/')) {
    throw new Error(
      `Refusing to run against npm-cached @fnet/end-tree resolved from ${fromFile}:\n  ${realPath}\n` +
      `Link node_modules/@fnet/end-tree to the local @fnet/end-tree/.workspace build first.`
    );
  }
  const mod = await import(resolvedUrl);
  if (typeof mod.armRoot !== 'function' || typeof mod.selectDescendants !== 'function') {
    throw new Error(
      `Resolved @fnet/end-tree from ${fromFile} does not export local 0.3.0 symbols (armRoot, selectDescendants):\n  ${realPath}`
    );
  }
  return realPath;
}
