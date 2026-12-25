// Design I proof tests for @fnet/shell-flow (fnetai/cli#531).
// Written alongside the implementation; run ONCE after maintainer review.
import { describe, test, expect, afterAll, beforeEach, afterEach } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { assertLocalEndTree } from './helpers/assert-local-end-tree.js';
import { findBuild } from './helpers/find-build.js';

const DIST_ESM = findBuild();
await assertLocalEndTree({ fromFile: DIST_ESM });
const { default: shellFlow, ProcessManager } = await import(pathToFileURL(DIST_ESM).href);

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sf-design-i-')));
const spawnedPids = new Set();
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

let savedExitCode = 0;
beforeEach(() => {
  savedExitCode = process.exitCode ?? 0;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

afterAll(() => {
  for (const pid of spawnedPids) if (alive(pid)) try { process.kill(pid, 'SIGKILL'); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
});

let seq = 0;
const pidFile = (name) => path.join(dir, `${name}-${++seq}.pid`);
const readPid = (file) => {
  if (!fs.existsSync(file)) return 0;
  const pid = Number(fs.readFileSync(file, 'utf8').trim());
  if (pid > 1) spawnedPids.add(pid);
  return pid;
};

const posix = process.platform !== 'win32' ? test : test.skip;

describe('Design I — Group Scope & Timeouts (G6, G8, G10)', () => {
  posix('timeout stops mid-command child, sweeps orphan left by exited command, and skips next command', async () => {
    const orphanFile = pidFile('orphan');
    const nextFile = pidFile('next');
    const pm = new ProcessManager();
    try {
      await shellFlow({
        processManager: pm,
        onError: 'continue',
        commands: [
          {
            timeout: 0.5,
            steps: [
              `sleep 25 & echo $! > "${orphanFile}"; sleep 0.2`,
              'sleep 25',
              `echo reached > "${nextFile}"`,
            ],
          },
        ],
      });
      const pid = readPid(orphanFile);
      expect(pid).toBeGreaterThan(1);
      expect(alive(pid)).toBe(false);
      expect(fs.existsSync(nextFile)).toBe(false);
      expect(process.exitCode || 0).toBe(0);
    } finally {
      await pm.dispose();
    }
  }, 15_000);

  test.skipIf(process.platform !== 'darwin')('macOS: timeout between commands sweeps SIP-hidden /bin/sleep orphan via starts', async () => {
    const sleepPidFile = pidFile('sip-sleep');
    const pm = new ProcessManager();
    try {
      await shellFlow({
        processManager: pm,
        onError: 'continue',
        commands: [
          {
            timeout: 0.6,
            steps: [
              // The shell stays until the copy of it has become /bin/sleep: macOS forgets the origin of one
              // whose shell ends before that (fnetai/end-tree#7), and this test is about `starts`.
              `/bin/sleep 25 & echo $! > "${sleepPidFile}"; /bin/sleep 0.2`,
              'sleep 25',
            ],
          },
        ],
      });
      const pid = readPid(sleepPidFile);
      expect(pid).toBeGreaterThan(1);
      expect(alive(pid)).toBe(false);
    } finally {
      await pm.dispose();
    }
  }, 15_000);

  test('timeout during retry sleep aborts immediately without running another attempt', async () => {
    const countFile = pidFile('retry-count');
    const t0 = Date.now();
    await shellFlow({
      onError: 'continue',
      commands: [
        {
          timeout: 0.5,
          retry: { attempts: 5, delay: 10_000, codes: [1, 124] },
          steps: [`echo x >> "${countFile}"; exit 1`],
        },
      ],
    });
    const elapsed = Date.now() - t0;
    const tries = fs.readFileSync(countFile, 'utf8').trim().split('\n').length;
    expect(tries).toBe(1);
    expect(elapsed).toBeLessThan(3000);
    expect(process.exitCode || 0).toBe(0);
  }, 15_000);

  test('timeout inside runAlone (sleep:) stops sleep and returns 124 on stop', async () => {
    const t0 = Date.now();
    const res = await shellFlow({
      onError: 'stop',
      commands: [
        { timeout: 0.4, steps: [{ sleep: 25 }] },
      ],
    });
    expect(res.exitCode).toBe(124);
    expect(Date.now() - t0).toBeLessThan(4000);
  }, 15_000);

  test('timeout on pause: stops waiting cleanly with 124', async () => {
    const { spawn } = await import('node:child_process');
    const t0 = Date.now();
    const code = `
      import run from ${JSON.stringify(DIST_ESM)};
      const res = await run({ onError: 'stop', commands: [{ timeout: 0.4, steps: [{ pause: 'waiting...' }] }] });
      process.exit(res.exitCode);
    `;
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', code], { stdio: ['pipe', 'pipe', 'pipe'] });
      child.once('error', (err) => { child.stdin.destroy(); reject(err); });
      child.once('exit', (c) => { child.stdin.destroy(); resolve(c); });
    });
    expect(exitCode).toBe(124);
    expect(Date.now() - t0).toBeLessThan(4000);
  }, 15_000);

  test('timeout aborts http::get cleanly via AbortSignal', async () => {
    const server = http.createServer(() => { /* never responds */ });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const t0 = Date.now();
    try {
      const res = await shellFlow({
        onError: 'stop',
        commands: [
          { timeout: 0.4, steps: [{ 'http::get::slow': `http://127.0.0.1:${port}/hang` }] },
        ],
      });
      expect(res.exitCode).toBe(124);
      expect(Date.now() - t0).toBeLessThan(4000);
    } finally {
      server.close();
    }
  }, 15_000);

  posix('timeout on captured command whose pipe is held by setsid survivor does not hang', async () => {
    const survivorFile = pidFile('setsid');
    const t0 = Date.now();
    const res = await shellFlow({
      onError: 'stop',
      commands: [
        {
          timeout: 0.5,
          steps: [
            {
              'capture::held': `setsid sh -c 'echo $$ > "${survivorFile}"; sleep 25' & sleep 25`,
            },
          ],
        },
      ],
    });
    expect(res.exitCode).toBe(124);
    expect(Date.now() - t0).toBeLessThan(8000);
    const pid = readPid(survivorFile);
    if (pid > 1) try { process.kill(-pid, 'SIGKILL'); } catch {}
  }, 15_000);

  posix('nested parallel branch timeout isolates sibling; outer parallel timeout cascades', async () => {
    const siblingFile = pidFile('sibling');
    await shellFlow({
      onError: 'continue',
      commands: [
        {
          parallel: [
            { timeout: 0.4, steps: ['sleep 25'], onError: 'continue' },
            `sleep 0.8 && echo ok > "${siblingFile}"`,
          ],
        },
      ],
    });
    expect(fs.existsSync(siblingFile)).toBe(true);

    const aFile = pidFile('outer-a');
    const bFile = pidFile('outer-b');
    await shellFlow({
      onError: 'continue',
      commands: [
        {
          timeout: 0.5,
          parallel: [
            `sleep 25 & echo $! > "${aFile}"; sleep 25`,
            `sleep 25 & echo $! > "${bFile}"; sleep 25`,
          ],
        },
      ],
    });
    expect(alive(readPid(aFile))).toBe(false);
    expect(alive(readPid(bFile))).toBe(false);
  }, 15_000);

  posix('top-level timeout and { command:, timeout: } use seconds (reversing #512)', async () => {
    const topRes = await shellFlow({
      timeout: 0.4,
      onError: 'stop',
      commands: ['sleep 25'],
    });
    expect(topRes.exitCode).toBe(124);

    const cmdRes = await shellFlow({
      onError: 'stop',
      commands: [{ command: 'sleep 25', timeout: 0.4 }],
    });
    expect(cmdRes.exitCode).toBe(124);
  }, 15_000);

  test('fork: with timeout: emits a warning', async () => {
    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      await shellFlow({
        commands: [{ timeout: 1, fork: ['true'] }],
      });
    } finally {
      console.warn = origWarn;
    }
    expect(warnings.some((w) => w.includes('fork:') && w.includes('timeout:'))).toBe(true);
  }, 15_000);

  posix('normal dispose() ending a live fork: exits with 0, not 143', async () => {
    const forkFile = pidFile('live-fork');
    const res = await shellFlow({
      commands: [
        { fork: [`sleep 25 & echo $! > "${forkFile}"; sleep 25`] },
        'sleep 0.2',
      ],
    });
    expect(res.exitCode).toBe(0);
    expect(alive(readPid(forkFile))).toBe(false);
  }, 15_000);

  posix('gracefulTimeout > 5 s is honored even with external ProcessManager', async () => {
    const pm = new ProcessManager({ gracefulTimeout: 5000 });
    const script = path.join(dir, `grace-${++seq}.mjs`);
    fs.writeFileSync(script, `
      process.on('SIGTERM', () => setTimeout(() => process.exit(0), 6500));
      setTimeout(() => process.exit(0), 25000);
    `);
    const t0 = Date.now();
    try {
      await shellFlow({
        processManager: pm,
        gracefulTimeout: 9000,
        onError: 'continue',
        commands: [{ timeout: 0.3, steps: [`"${process.execPath}" "${script}"`] }],
      });
      const elapsed = Date.now() - t0;
      expect(elapsed).toBeGreaterThanOrEqual(6200);
    } finally {
      await pm.dispose();
    }
  }, 20_000);

  posix('fork: between two commands: local PM ends it on return; external PM (frun) keeps it until idle or dispose', async () => {
    const localAfter = pidFile('fork-after-local');
    await shellFlow({
      commands: [
        { fork: [{ steps: ['sleep 0.5', `echo leaked > "${localAfter}"`] }] },
        'sleep 0.1',
      ],
    });
    await Bun.sleep(700);
    expect(fs.existsSync(localAfter)).toBe(false);

    // External PM (like frun): fork survives normal return until idle; dispose() cancels between commands.
    const extAllowed = pidFile('fork-ext-allowed');
    const pm1 = new ProcessManager();
    try {
      await shellFlow({
        processManager: pm1,
        commands: [
          { fork: [{ steps: ['sleep 0.4', `echo ok > "${extAllowed}"`] }] },
          'true',
        ],
      });
      await Bun.sleep(700);
      expect(fs.existsSync(extAllowed)).toBe(true);
    } finally {
      await pm1.dispose();
    }

    const extCancelled = pidFile('fork-ext-cancelled');
    const pm2 = new ProcessManager();
    await shellFlow({
      processManager: pm2,
      commands: [
        { fork: [{ steps: ['sleep 0.6', `echo leaked > "${extCancelled}"`] }] },
        'true',
      ],
    });
    await pm2.dispose();
    await Bun.sleep(800);
    expect(fs.existsSync(extCancelled)).toBe(false);
  }, 15_000);

  test('dispose() while fork: waits in retry delay cancels without running second attempt', async () => {
    const attemptFile = pidFile('fork-retry-attempt');
    const pm = new ProcessManager();
    await shellFlow({
      processManager: pm,
      commands: [
        {
          fork: [
            {
              retry: { attempts: 2, delay: 1200, codes: [1] },
              steps: [`echo a >> "${attemptFile}"; exit 1`],
            },
          ],
        },
        'sleep 0.25',
      ],
    });
    await pm.dispose();
    await Bun.sleep(1500);
    const lines = fs.readFileSync(attemptFile, 'utf8').trim().split('\n');
    expect(lines.length).toBe(1);
  }, 15_000);

  posix('server & with live fork in step 1 survives for step 2', async () => {
    const srvFile = pidFile('srv-lives');
    const forkFile = pidFile('srv-fork');
    // Run with the run's OWN manager (no processManager) so we actually exercise dispose() at return.
    await shellFlow({
      commands: [
        `sleep 25 & echo $! > "${srvFile}"`,
        { fork: [`sleep 25 & echo $! > "${forkFile}"; sleep 25`] },
        'sleep 0.2',
      ],
    });
    const srvPid = readPid(srvFile);
    const forkPid = readPid(forkFile);
    try {
      expect(srvPid).toBeGreaterThan(1);
      expect(forkPid).toBeGreaterThan(1);
      expect(alive(srvPid)).toBe(true);
      expect(alive(forkPid)).toBe(false);
    } finally {
      if (srvPid > 1 && alive(srvPid)) try { process.kill(srvPid, 'SIGKILL'); } catch {}
      if (forkPid > 1 && alive(forkPid)) try { process.kill(forkPid, 'SIGKILL'); } catch {}
    }
  }, 15_000);

  test('fork: below a timed parallel branch stays attached so enclosing timeout cancels it and sweeps starts', async () => {
    const forkChildFile = pidFile('fork-below-timed');
    const forkAfterFile = pidFile('fork-below-after');
    await shellFlow({
      onError: 'continue',
      commands: [
        {
          timeout: 0.6,
          parallel: [
            {
              steps: [
                {
                  fork: [
                    {
                      steps: [
                        `sleep 25 & echo $! > "${forkChildFile}"; sleep 25`,
                        `echo leaked > "${forkAfterFile}"`,
                      ],
                    },
                  ],
                },
                'true',
              ],
            },
            'sleep 25',
          ],
        },
      ],
    });
    await Bun.sleep(300);
    expect(alive(readPid(forkChildFile))).toBe(false);
    expect(fs.existsSync(forkAfterFile)).toBe(false);
  }, 15_000);

  test('short custom gracefulTimeout is honored on SIGTERM-ignoring child (Bug C / G8)', async () => {
    const script = path.join(dir, `short-grace-${++seq}.mjs`);
    fs.writeFileSync(script, `
      process.on('SIGTERM', () => {});
      setTimeout(() => process.exit(0), 25000);
    `);
    const t0 = Date.now();
    await shellFlow({
      gracefulTimeout: 600,
      onError: 'continue',
      commands: [{ timeout: 0.3, steps: [`"${process.execPath}" "${script}"`] }],
    });
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(3500);
  }, 15_000);
});
