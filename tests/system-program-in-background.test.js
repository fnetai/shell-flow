// macOS: a system program (/bin/sleep, ssh) that a shell leaves in the background as its last act can lose its
// parent and its origin in the same moment, and macOS hides its environment. It is found by the pipe that
// `startIn()` of @fnet/end-tree gives to each command (fnetai/end-tree#7).
import { afterAll, describe, test, expect } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findBuild } from './helpers/find-build.js';

// A run that fails sets the exit code of the program it lives in, here the test program.
afterAll(() => {
  process.exitCode = 0;
});

const { default: sf } = await import(findBuild());
const MAC = process.platform === 'darwin';

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe.skipIf(process.platform === 'win32')('a system program left in the background', () => {
  test('a command knows its pipe, on macOS only', async () => {
    const res = await sf({ commands: ['capture::one::echo "${FNET_RUN_FDS:-none}"'] });
    if (MAC) expect(res.one.items[0].stdout.trim()).toMatch(/^\d+=/);
    else expect(res.one.items[0].stdout.trim()).toBe('none');
  });

  test('a script knows its pipe, on macOS only', async () => {
    const res = await sf({ commands: [{ useScript: true, captureName: 'one', steps: ['echo "${FNET_RUN_FDS:-none}"'] }] });
    if (MAC) expect(res.one.stdout.trim()).toMatch(/^\d+=/);
    else expect(res.one.stdout.trim()).toBe('none');
  });

  test('ends when the time of its group is over', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-flow-bg-'));
    const files = Array.from({ length: 12 }, (_, i) => path.join(dir, String(i)));
    try {
      await Promise.all(files.map((file) => sf({
        commands: [{
          timeout: 1,
          onError: 'continue',
          steps: [`/bin/sleep 47 & echo $! > ${file}`, 'sleep 25'],
        }],
      })));
      const pids = files.map((file) => Number(fs.readFileSync(file, 'utf8')));
      expect(pids.filter((pid) => !(pid > 0))).toEqual([]);
      const left = pids.filter(isAlive);
      for (const pid of left) process.kill(pid, 'SIGKILL');
      expect(left).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
