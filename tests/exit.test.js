import { describe, test, expect } from 'bun:test';
import { spawn } from 'node:child_process';
import path from 'node:path';

const isWin = process.platform === 'win32';
const DIST_ESM = path.resolve(import.meta.dir, '..', '.workspace', 'dist', 'default', 'esm', 'index.js');
const sleepCmd = (ms) => `${JSON.stringify(process.execPath)} -e "setTimeout(function(){}, ${ms})"`;
const SLEEP_CMD = sleepCmd(2000);
const FAIL_CMD = `${JSON.stringify(process.execPath)} -e "process.exit(1)"`;

function runFlow(commands, { onError = 'throw', timeoutMs = 15_000, onSpawn } = {}) {
  const code = `
    import shellFlow from ${JSON.stringify(DIST_ESM)};
    console.log('START');
    try {
      await shellFlow({ commands: ${JSON.stringify(commands)}, onError: ${JSON.stringify(onError)} });
      console.log('RESOLVED');
    } catch (err) {
      console.log('REJECTED:' + err.message);
      process.exit(9);
    }
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error(`timed out after ${timeoutMs}ms\nstdout=${stdout}\nstderr=${stderr}`));
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    if (onSpawn) onSpawn(child);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('shell-flow exit: across fork, parallel, retry, timeout, and signals', () => {
  const CASES = [
    ['main line', [{ exit: 4 }, SLEEP_CMD]],
    ['inside steps:', [{ steps: [{ exit: 4 }, SLEEP_CMD] }]],
    ['fork beside a command', [{ fork: [{ exit: 4 }] }, SLEEP_CMD]],
    ['fork beside sleep:', [{ fork: [{ exit: 4 }] }, { sleep: 2 }]],
    ['fork beside retry delay', [{ fork: [{ exit: 4 }] }, { command: FAIL_CMD, retry: { attempts: 3, delay: 2000, codes: [1] } }]],
    ['fork beside group with timeout', [{ fork: [{ exit: 4 }] }, { steps: [SLEEP_CMD], timeout: 5 }]],
    ['fork with onError continue', [{ fork: [{ exit: 4 }] }, SLEEP_CMD], 'continue'],
    ['fork with onError throw', [{ fork: [{ exit: 4 }] }, SLEEP_CMD], 'throw'],
    ['top parallel', [{ parallel: [{ steps: [sleepCmd(100), { exit: 4 }] }, SLEEP_CMD] }]],
    ['inner parallel', [{ steps: [{ parallel: [{ steps: [sleepCmd(100), { exit: 4 }] }, SLEEP_CMD] }] }]],
  ];

  for (const [label, commands, onError = 'throw'] of CASES) {
    test(`exit: 4 in ${label} exits with 4 and no ProcessManager disposed`, async () => {
      const res = await runFlow(commands, { onError });
      expect(res.stderr).not.toContain('ProcessManager disposed');
      expect(res.stdout).not.toContain('RESOLVED');
      expect(res.stdout).not.toContain('REJECTED:');
      expect(res.code).toBe(4);
      expect(res.signal).toBeNull();
    }, 20_000);
  }

  test('first exit: wins when two branches call exit:', async () => {
    const res = await runFlow([
      {
        parallel: [
          { steps: [sleepCmd(50), { exit: 4 }] },
          { steps: [sleepCmd(250), { exit: 7 }] },
        ],
      },
    ]);
    expect(res.code).toBe(4);
    expect(res.signal).toBeNull();
  }, 20_000);

  test.skipIf(isWin)('SIGTERM arriving during exit: ends by SIGTERM', async () => {
    const code = `
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      console.log('READY');
      await shellFlow({ commands: [{ fork: [{ steps: [{ sleep: 0.1 }, { exit: 4 }] }] }, 'sleep 3; true'] });
    `;
    const res = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(new Error('timeout')); }, 15_000);
      child.stdout.on('data', (d) => {
        stdout += d;
        if (String(d).includes('READY')) setTimeout(() => child.kill('SIGTERM'), 180);
      });
      child.stderr.on('data', (d) => { stderr += d; });
      child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr }); });
    });
    expect(res.signal).toBe('SIGTERM');
  }, 20_000);

  test.skipIf(isWin)('staying program with own SIGTERM listener rejects exit: instead of hanging', async () => {
    const code = `
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      process.on('SIGTERM', () => { console.log('OWN_TERM'); });
      console.log('READY');
      try {
        await shellFlow({ commands: [{ fork: [{ steps: [{ sleep: 0.25 }, { exit: 4 }] }] }, 'sleep 2; true'], onError: 'throw' });
        console.log('RESOLVED');
      } catch (err) {
        console.log('CAUGHT:' + err.message);
        process.exit(9);
      }
    `;
    const res = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(new Error('timeout')); }, 15_000);
      child.stdout.on('data', (d) => {
        stdout += d;
        if (String(d).includes('READY')) setTimeout(() => child.kill('SIGTERM'), 80);
      });
      child.stderr.on('data', (d) => { stderr += d; });
      child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr }); });
    });
    expect(res.stdout).toContain('OWN_TERM');
    expect(res.stdout).toContain('CAUGHT:The run was ended by SIGTERM.');
    expect(res.code).toBe(9);
  }, 20_000);
});
