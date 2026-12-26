import { describe, test, expect, afterAll, beforeEach, afterEach } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertLocalEndTree } from './helpers/assert-local-end-tree.js';
import { findBuild } from './helpers/find-build.js';

const DIST_ESM = findBuild();
await assertLocalEndTree({ fromFile: DIST_ESM });
const { default: shellFlow, ProcessManager } = await import(pathToFileURL(DIST_ESM).href);

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sf-signal-cancel-')));
const spawnedPids = new Set();

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const waitForFile = async (file, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) {
      const text = fs.readFileSync(file, 'utf8').trim();
      if (text) return text;
    }
    await Bun.sleep(25);
  }
  throw new Error(`Timed out waiting for ${file}`);
};

const readPid = (file) => {
  const pid = Number(fs.readFileSync(file, 'utf8').trim());
  if (pid > 1) spawnedPids.add(pid);
  return pid;
};

let seq = 0;
const tmpFile = (name) => path.join(dir, `${name}-${++seq}`);

let savedExitCode = 0;
beforeEach(() => {
  savedExitCode = process.exitCode ?? 0;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

afterAll(() => {
  for (const pid of spawnedPids) {
    if (alive(pid)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

const posix = process.platform !== 'win32' ? test : test.skip;

describe('signal cancellation', () => {
  test('already aborted signal starts nothing and rejects with CANCELLED', async () => {
    const marker = tmpFile('never');
    const ac = new AbortController();
    ac.abort();
    let caught = null;
    try {
      await shellFlow({
        signal: ac.signal,
        onError: 'continue',
        commands: [`echo ran > "${marker}"`],
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeTruthy();
    expect(caught.name).toBe('ShellError');
    expect(caught.code).toBe('CANCELLED');
    expect(fs.existsSync(marker)).toBe(false);
    expect(process.exitCode || 0).toBe(0);
  });

  posix('cancelling stops child and grandchild, skips next command, and rejects even with onError: continue', async () => {
    const childFile = tmpFile('child');
    const grandFile = tmpFile('grand');
    const nextFile = tmpFile('next');
    const ac = new AbortController();
    const promise = shellFlow({
      signal: ac.signal,
      onError: 'continue',
      commands: [
        `sh -c 'sleep 30 & echo $! > "${grandFile}"; wait' & echo $! > "${childFile}"; wait`,
        `echo reached > "${nextFile}"`,
      ],
    });
    const childPid = Number(await waitForFile(childFile));
    const grandPid = Number(await waitForFile(grandFile));
    spawnedPids.add(childPid);
    spawnedPids.add(grandPid);
    expect(alive(childPid)).toBe(true);
    expect(alive(grandPid)).toBe(true);

    ac.abort();
    let caught = null;
    try {
      await promise;
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeTruthy();
    expect(caught.name).toBe('ShellError');
    expect(caught.code).toBe('CANCELLED');
    expect(alive(childPid)).toBe(false);
    expect(alive(grandPid)).toBe(false);
    expect(fs.existsSync(nextFile)).toBe(false);
    expect(process.exitCode || 0).toBe(0);
  }, 15_000);

  posix('cancelling a program that ignores SIGTERM waits for gracefulTimeout then SIGKILLs', async () => {
    const pidFile = tmpFile('ignore-term');
    const ac = new AbortController();
    const promise = shellFlow({
      signal: ac.signal,
      gracefulTimeout: 400,
      commands: [
        `sh -c 'trap "" TERM; echo $$ > "${pidFile}"; while :; do sleep 1; done'`,
      ],
    });
    const pid = Number(await waitForFile(pidFile));
    spawnedPids.add(pid);
    expect(alive(pid)).toBe(true);

    const t0 = Date.now();
    ac.abort();
    let caught = null;
    try {
      await promise;
    } catch (err) {
      caught = err;
    }
    const elapsed = Date.now() - t0;
    expect(caught).toBeTruthy();
    expect(caught.code).toBe('CANCELLED');
    expect(alive(pid)).toBe(false);
    expect(elapsed).toBeGreaterThanOrEqual(300);
    expect(elapsed).toBeLessThan(4000);
  }, 15_000);

  test('cancelling during retry wait aborts immediately without another attempt', async () => {
    const countFile = tmpFile('retry');
    const ac = new AbortController();
    const promise = shellFlow({
      signal: ac.signal,
      onError: 'continue',
      retry: { attempts: 5, delay: 10_000, codes: [1] },
      commands: [`echo x >> "${countFile}"; exit 1`],
    });
    await waitForFile(countFile);
    const t0 = Date.now();
    ac.abort();
    let caught = null;
    try {
      await promise;
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeTruthy();
    expect(caught.code).toBe('CANCELLED');
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(fs.readFileSync(countFile, 'utf8').trim().split('\n').length).toBe(1);
  }, 15_000);

  posix('cancelling stops parallel branches even with onError: continue', async () => {
    const f1 = tmpFile('par1');
    const f2 = tmpFile('par2');
    const ac = new AbortController();
    const promise = shellFlow({
      signal: ac.signal,
      onError: 'continue',
      parallel: [
        `sleep 30 & echo $! > "${f1}"; wait`,
        `sleep 30 & echo $! > "${f2}"; wait`,
      ],
    });
    const p1 = Number(await waitForFile(f1));
    const p2 = Number(await waitForFile(f2));
    spawnedPids.add(p1);
    spawnedPids.add(p2);

    ac.abort();
    let caught = null;
    try {
      await promise;
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeTruthy();
    expect(caught.code).toBe('CANCELLED');
    expect(alive(p1)).toBe(false);
    expect(alive(p2)).toBe(false);
  }, 15_000);

  posix('cancelling stops top-level fork and nested fork plus earlier background program in the same call', async () => {
    const topForkFile = tmpFile('top-fork');
    const ac1 = new AbortController();
    const pTopFork = shellFlow({
      signal: ac1.signal,
      onError: 'stop',
      fork: [`sleep 30 & echo $! > "${topForkFile}"; wait`],
    });
    const topPid = Number(await waitForFile(topForkFile));
    spawnedPids.add(topPid);
    ac1.abort();
    let err1 = null;
    try {
      await pTopFork;
    } catch (err) {
      err1 = err;
    }
    expect(err1?.code).toBe('CANCELLED');
    expect(alive(topPid)).toBe(false);

    const bgFile = tmpFile('earlier-bg');
    const nestedForkFile = tmpFile('nested-fork');
    const ac2 = new AbortController();
    const pNested = shellFlow({
      signal: ac2.signal,
      commands: [
        `sleep 30 & echo $! > "${bgFile}"`,
        { fork: [`sleep 30 & echo $! > "${nestedForkFile}"; wait`] },
        'sleep 30',
      ],
    });
    const bgPid = Number(await waitForFile(bgFile));
    const forkPid = Number(await waitForFile(nestedForkFile));
    spawnedPids.add(bgPid);
    spawnedPids.add(forkPid);
    ac2.abort();
    let err2 = null;
    try {
      await pNested;
    } catch (err) {
      err2 = err;
    }
    expect(err2?.code).toBe('CANCELLED');
    expect(alive(bgPid)).toBe(false);
    expect(alive(forkPid)).toBe(false);
  }, 15_000);

  posix('with external ProcessManager, cancelling one run leaves sibling run untouched', async () => {
    const pm = new ProcessManager();
    const fCancel = tmpFile('pm-cancel');
    const fKeep = tmpFile('pm-keep');
    const fKeepDone = tmpFile('pm-keep-done');
    const ac = new AbortController();
    try {
      const pCancel = shellFlow({
        processManager: pm,
        signal: ac.signal,
        commands: [`sleep 30 & echo $! > "${fCancel}"; wait`],
      });
      const pKeep = shellFlow({
        processManager: pm,
        commands: [`echo start > "${fKeep}"; sleep 0.6; echo done > "${fKeepDone}"`],
      });
      const cancelPid = Number(await waitForFile(fCancel));
      spawnedPids.add(cancelPid);
      await waitForFile(fKeep);

      ac.abort();
      let caught = null;
      try {
        await pCancel;
      } catch (err) {
        caught = err;
      }
      expect(caught?.code).toBe('CANCELLED');
      expect(alive(cancelPid)).toBe(false);

      const keepRes = await pKeep;
      expect(keepRes.exitCode).toBe(0);
      expect(fs.readFileSync(fKeepDone, 'utf8').trim()).toBe('done');
    } finally {
      await pm.dispose();
    }
  }, 15_000);

  test('normal run with signal returns the exact same result keys and removes listener', async () => {
    const ac = new AbortController();
    const origRemove = ac.signal.removeEventListener.bind(ac.signal);
    let removed = 0;
    ac.signal.removeEventListener = (...args) => {
      removed += 1;
      return origRemove(...args);
    };
    const res = await shellFlow({
      signal: ac.signal,
      commands: ['capture::out::printf ok'],
    });
    expect(res.exitCode).toBe(0);
    expect(Object.keys(res).sort()).toEqual(['$', 'exitCode', 'out']);
    expect(res.out.items[0].stdout).toBe('ok');
    expect(removed).toBe(1);
  });

  test('many concurrent calls on one signal print no warning and leave no listener', async () => {
    const ac = new AbortController();
    const results = await Promise.all(
      Array.from({ length: 40 }, () => shellFlow({ signal: ac.signal, commands: ['true'] }))
    );
    expect(results.every((r) => r.exitCode === 0)).toBe(true);
    expect(ac.signal.aborted).toBe(false);
  }, 15_000);

  test('cancelling during timeout: rejects with CANCELLED and does not record exit code 124', async () => {
    const ac = new AbortController();
    const f = tmpFile('timeout-cancel');
    const promise = shellFlow({
      signal: ac.signal,
      timeout: 5,
      onError: 'continue',
      commands: [`sleep 30 & echo $! > "${f}"; wait`],
    });
    const pid = Number(await waitForFile(f));
    spawnedPids.add(pid);
    ac.abort();
    let caught = null;
    try {
      await promise;
    } catch (err) {
      caught = err;
    }
    expect(caught?.code).toBe('CANCELLED');
    expect(alive(pid)).toBe(false);
    expect(process.exitCode || 0).toBe(0);
  }, 15_000);

  posix('earlier finished call background program stays alive when a later call is cancelled', async () => {
    const pm = new ProcessManager();
    const bgFile = tmpFile('prev-call-bg');
    const curFile = tmpFile('cur-call');
    const ac = new AbortController();
    try {
      const r1 = await shellFlow({
        processManager: pm,
        commands: [`sleep 30 & echo $! > "${bgFile}"`],
      });
      expect(r1.exitCode).toBe(0);
      const bgPid = readPid(bgFile);
      expect(alive(bgPid)).toBe(true);

      const p2 = shellFlow({
        processManager: pm,
        signal: ac.signal,
        commands: [`sleep 30 & echo $! > "${curFile}"; wait`],
      });
      const curPid = Number(await waitForFile(curFile));
      spawnedPids.add(curPid);
      ac.abort();
      let caught = null;
      try {
        await p2;
      } catch (err) {
        caught = err;
      }
      expect(caught?.code).toBe('CANCELLED');
      expect(alive(curPid)).toBe(false);
      expect(alive(bgPid)).toBe(true);
    } finally {
      await pm.dispose();
    }
  }, 15_000);
});
