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
  // Use Bun.resolveSync on directory path: on Windows Bun 1.5.0, import.meta.resolve(pkg, fileURL)
  // fails on file:///C:/... URLs and silently falls back to .bun/install/cache.
  const resolvedPath = globalThis.Bun
    ? Bun.resolveSync('@fnet/end-tree', path.dirname(fromFile))
    : fileURLToPath(import.meta.resolve('@fnet/end-tree', pathToFileURL(fromFile).href));
  const realPath = fs.existsSync(resolvedPath) ? fs.realpathSync(resolvedPath) : resolvedPath;
  console.log(`[shell-flow test] @fnet/end-tree resolved from: ${realPath}`);
  const norm = realPath.replaceAll('\\', '/');
  if (process.env.FNET_REQUIRE_LOCAL_END_TREE === '1' && norm.includes('/.bun/install/cache/')) {
    throw new Error(
      `Refusing to run against npm-cached @fnet/end-tree resolved from ${fromFile}:\n  ${realPath}\n` +
      `Link node_modules/@fnet/end-tree to the local @fnet/end-tree/.workspace build first.`
    );
  }
  const mod = await import(pathToFileURL(resolvedPath).href);
  if (typeof mod.armRoot !== 'function' || typeof mod.selectDescendants !== 'function') {
    throw new Error(
      `Resolved @fnet/end-tree from ${fromFile} does not export local 0.3.0 symbols (armRoot, selectDescendants):\n  ${realPath}`
    );
  }
  return realPath;
}
