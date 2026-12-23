import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..', '..');
const CANDIDATES = [
  path.join(ROOT, '.workspace', 'bun', 'dist', 'default', 'esm', 'index.js'),
  path.join(ROOT, '.workspace', 'dist', 'default', 'esm', 'index.js'),
];

/**
 * Finds the built `@fnet/shell-flow` ESM entry: prefers the nested
 * `.workspace/bun/dist/...` layout (Flownet CLI 1.73+), then falls back to
 * the flat `.workspace/dist/...` layout (Flownet CLI 1.72.0).
 */
export function findBuild() {
  for (const candidate of CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Could not find a built @fnet/shell-flow bundle. Looked in:\n` +
      CANDIDATES.map((p) => `  - ${p}`).join('\n') +
      `\nRun \`fnode build\` first.`
  );
}
