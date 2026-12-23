// A flow with a `shell:` step gets no page unless it asks for one. The Flownet CLI (up to 1.71.0) tells by the
// words of the bundler that a page cannot be built from this package; other words stop the build of the flow.
// Run after `fnode build`, on what will be published.
import { test, expect } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertLocalEndTree } from './helpers/assert-local-end-tree.js';

const WORKSPACE = path.resolve(import.meta.dir, '..', '.workspace');
await assertLocalEndTree({ fromFile: path.join(WORKSPACE, 'dist', 'default', 'esm', 'index.js') });

test('a page build of the published file says "Node.js builtin", and nothing else', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-flow-page-'));
  try {
    const entry = path.join(dir, 'page.js');
    fs.writeFileSync(entry, `import run from ${JSON.stringify(path.join(WORKSPACE, 'dist', 'default', 'esm', 'index.js'))}; console.log(run);`);
    let logs;
    try {
      ({ logs } = await Bun.build({ entrypoints: [entry], target: 'browser' }));
    } catch (error) {
      logs = error.errors ?? [error];
    }
    const said = logs.map((log) => String(log?.message ?? log));
    expect(said.length).toBeGreaterThan(0);
    expect(said.filter((one) => !/Node\.js builtin/.test(one))).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
