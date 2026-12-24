// Commands that start side by side start in the order in which they are written, also when one of them stands
// deeper: the output of short ones then comes in that order. It did so from the beginning.
import { test, expect } from 'bun:test';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { assertLocalEndTree } from './helpers/assert-local-end-tree.js';

const SHELL_FLOW = path.resolve(import.meta.dir, '..', 'src', 'index.js');
await assertLocalEndTree({ fromFile: SHELL_FLOW });

test('parallel: commands start in the order in which they are written', () => {
  const script = `import { ChildProcess } from 'node:child_process'; import run from ${JSON.stringify(SHELL_FLOW)};
    const started = []; const { spawn } = ChildProcess.prototype;
    ChildProcess.prototype.spawn = function (options) { started.push(String(options.args.at(-1)).replace(/^"|"$/g, '')); return spawn.call(this, options); };
    await run({ commands: [{ parallel: [{ steps: [': one', ': later'] }, { steps: [{ steps: [': two'] }] }, ': three', { fork: [': four'] }] }] });
    console.log(started.filter((one) => one !== ': later').join());`;
  for (let i = 0; i < 5; i++) expect(spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 20_000 }).stdout.trim()).toBe(': one,: two,: three,: four');
}, 60_000);
