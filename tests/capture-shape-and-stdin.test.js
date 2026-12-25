import { describe, test, expect } from 'bun:test';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { findBuild } from './helpers/find-build.js';

const ROOT = path.resolve(import.meta.dir, '..');
const BUILT = findBuild();

describe('capture item shape and empty stdin (#36)', () => {
  test('capture items have exactly stdout, stderr, and code (no signal property)', async () => {
    const { default: sf } = await import(BUILT);
    const res = await sf({
      commands: [
        'capture::x::printf hi',
      ],
    });
    expect(res.exitCode).toBe(0);
    expect(Object.keys(res.x.items[0]).sort()).toEqual(['code', 'stderr', 'stdout']);
    expect(res.x.items[0]).toEqual({ stdout: 'hi', stderr: '', code: 0 });
    expect(Object.keys(res.$.x.items[0]).sort()).toEqual(['code', 'stderr', 'stdout']);
    expect(res.$.x.items[0]).toEqual({ stdout: 'hi', stderr: '', code: 0 });
  });

  test('capture::r::cat gets an empty stdin and finishes immediately', () => {
    const r = spawnSync(
      'bun',
      [
        '-e',
        `import sf from ${JSON.stringify(BUILT)};
         const res = await sf({ commands: ['capture::r::cat'] });
         console.log('__JSON__:' + JSON.stringify(res));`,
      ],
      {
        cwd: ROOT,
        input: 'should-not-be-read\n',
        encoding: 'utf8',
        timeout: 5_000,
      }
    );
    if (r.status !== 0) {
      throw new Error(`cat capture failed (status=${r.status}):\n${r.stdout}\n${r.stderr}`);
    }
    const out = JSON.parse(r.stdout.split('__JSON__:').pop().trim());
    expect(out.exitCode).toBe(0);
    expect(Object.keys(out.r.items[0]).sort()).toEqual(['code', 'stderr', 'stdout']);
    expect(out.r.items[0]).toEqual({ stdout: '', stderr: '', code: 0 });
    expect(Object.keys(out.$.r.items[0]).sort()).toEqual(['code', 'stderr', 'stdout']);
    expect(out.$.r.items[0]).toEqual({ stdout: '', stderr: '', code: 0 });
  });
});
