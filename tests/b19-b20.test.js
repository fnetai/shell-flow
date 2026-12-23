import { describe, test, expect } from 'bun:test';
import { findBuild } from './helpers/find-build.js';

const DIST_ESM = findBuild();

async function runSnippet(code, { stdin } = {}) {
  const proc = Bun.spawn([process.execPath, '-e', code], {
    stdin: stdin !== undefined ? new TextEncoder().encode(stdin) : 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [status, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { status, stdout, stderr };
}

describe('B19 & B20: unknown step key warnings & cross-platform builtins', () => {
  test('B19: warns with key name ONLY on identifier keys and redacts map-form command keys', async () => {
    const sentinel = 'TOP_SECRET_VALUE_999';
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      await shellFlow({
        commands: [{ echo: 'ok', bogusFlag: ${JSON.stringify(sentinel)} }],
      });
    `);
    expect(r.stderr).toContain('bogusFlag');
    expect(r.stderr).not.toContain(sentinel);

    const keySentinel = 'TOP_SECRET_KEY_777';
    const rMap = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      await shellFlow({
        commands: [{ 'mysql -p${keySentinel} -e "select 1 as a': 'b"' }],
      });
    `);
    expect(rMap.stderr).toContain('is a map, not a command');
    expect(rMap.stderr).not.toContain(keySentinel);
  });

  test('B20: sleep uses scope-cancellable JS timer on all OSes (including > 24.8 days)', async () => {
    const t0 = Date.now();
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      await shellFlow({
        timeout: '150ms',
        onError: 'continue',
        commands: [{ sleep: 10 }],
      });
    `);
    const elapsed = Date.now() - t0;
    expect(r.status).toBe(0);
    expect(elapsed).toBeLessThan(3000);

    const t1 = Date.now();
    const rLong = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      await shellFlow({
        timeout: '150ms',
        onError: 'continue',
        commands: [{ sleep: 3000000 }],
      });
    `);
    const elapsedLong = Date.now() - t1;
    expect(rLong.status).toBe(0);
    expect(elapsedLong).toBeGreaterThanOrEqual(100);
    expect(elapsedLong).toBeLessThan(3000);
    expect(rLong.stderr).not.toContain('TimeoutOverflowWarning');
  });

  test('C: StepFormError prints message even under onError: stop', async () => {
    for (const badStep of [{ echo: 'x', captureName: 'c' }, { echo: 'x', when: true }]) {
      const r = await runSnippet(`
        import shellFlow from ${JSON.stringify(DIST_ESM)};
        await shellFlow({
          onError: 'stop',
          commands: [${JSON.stringify(badStep)}],
        });
      `);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('Echo command object must contain only the "echo" key');
    }
  });

  test('B20: echo preserves shell expansion on POSIX and writes directly on Windows', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      await shellFlow({
        commands: [{ echo: 'sum=$((2+3))' }],
      });
    `);
    expect(r.status).toBe(0);
    if (process.platform === 'win32') {
      expect(r.stdout).toContain('sum=$((2+3))');
    } else {
      expect(r.stdout).toContain('sum=5');
    }
  });

  test('B20: pause prints message once and completes on newline', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      await shellFlow({
        commands: [{ pause: 'Press-Enter-Test-Msg' }],
      });
    `, { stdin: '\n' });
    expect(r.status).toBe(0);
    const occurrences = r.stdout.split('Press-Enter-Test-Msg').length - 1;
    expect(occurrences).toBe(1);
  });

  test('B20: pause fails clearly on EOF without unsettled await', async () => {
    const rStop = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const res = await shellFlow({
        onError: 'stop',
        commands: [{ pause: 'EOF-Pause-Prompt' }, 'echo SHOULD_NOT_REACH'],
      });
      console.log('__ERR__=' + JSON.stringify(res.error?.message || ''));
    `, { stdin: '' });
    expect(rStop.status).toBe(1);
    expect(rStop.stdout.split('EOF-Pause-Prompt').length - 1).toBe(1);
    expect(rStop.stdout).not.toContain('SHOULD_NOT_REACH');
    expect(rStop.stdout).toContain('__ERR__="Pause operation failed: the input ended before Enter was pressed"');
    expect(rStop.stderr).not.toContain('unsettled');

    const rThrow = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      try {
        await shellFlow({
          onError: 'throw',
          commands: [{ pause: 'EOF-Throw-Prompt' }, 'echo SHOULD_NOT_REACH'],
        });
        console.log('DID_NOT_THROW');
      } catch (e) {
        console.log('CAUGHT:' + e.message);
        process.exit(7);
      }
    `, { stdin: '' });
    expect(rThrow.status).toBe(7);
    expect(rThrow.stdout.split('EOF-Throw-Prompt').length - 1).toBe(1);
    expect(rThrow.stdout).toContain('CAUGHT:Pause operation failed: the input ended before Enter was pressed');
    expect(rThrow.stdout).not.toContain('SHOULD_NOT_REACH');
    expect(rThrow.stdout).not.toContain('DID_NOT_THROW');
    expect(rThrow.stderr).not.toContain('unsettled');
  });

  const posix = process.platform !== 'win32' ? test : test.skip;

  posix('B20: pause preserves Ctrl+C SIGINT, typed-ahead Enters, remaining stdin for cat, and $VAR expansion in PTY', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { spawnSync } = await import('node:child_process');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-pause-pty-'));
    try {
      const driver = path.join(tmp, 'drive.py');
      const one = path.join(tmp, 'one.mjs');
      fs.writeFileSync(
        one,
        `const run = (await import(${JSON.stringify(DIST_ESM)})).default;\n` +
          `process.on('exit', (c) => console.log('[exit]', c));\n` +
          `await run({ commands: JSON.parse(process.argv[2]) });\n` +
          `console.log('[done]');\n`,
        'utf8'
      );
      fs.writeFileSync(
        driver,
        `import pty, os, sys, time, select, signal, json\n` +
          `def go(cmds, actions, limit=6):\n` +
          `    pid, fd = pty.fork()\n` +
          `    if pid == 0:\n` +
          `        os.environ['PZ'] = 'expanded'\n` +
          `        os.execvp(sys.argv[1], [sys.argv[1], sys.argv[2], json.dumps(cmds)])\n` +
          `    t = time.time(); out = b''; acts = list(actions); st = None\n` +
          `    while time.time() - t < limit:\n` +
          `        if acts and time.time() - t > acts[0][0]:\n` +
          `            os.write(fd, acts.pop(0)[1])\n` +
          `        r, _, _ = select.select([fd], [], [], 0.05)\n` +
          `        if r:\n` +
          `            try: d = os.read(fd, 4096)\n` +
          `            except OSError: d = b''\n` +
          `            if d: out += d\n` +
          `        p, s = os.waitpid(pid, os.WNOHANG)\n` +
          `        if p: st = s; break\n` +
          `    if st is None:\n` +
          `        os.kill(pid, signal.SIGKILL); os.waitpid(pid, 0)\n` +
          `        res = 'HUNG'\n` +
          `    elif os.WIFSIGNALED(st):\n` +
          `        res = f'signal:{os.WTERMSIG(st)}'\n` +
          `    else:\n` +
          `        res = f'exit:{os.WEXITSTATUS(st)}'\n` +
          `    os.close(fd)\n` +
          `    return {'res': res, 'out': out.decode(errors='replace')}\n` +
          `print(json.dumps({\n` +
          `    'expand': go([{'pause': 'go $PZ?'}, 'echo after'], [(0.6, b'\\n')]),\n` +
          `    'ctrlc': go([{'pause': 'go?'}, 'echo after'], [(0.6, b'\\x03')]),\n` +
          `    'two': go([{'pause': 'p1'}, {'pause': 'p2'}, 'echo after'], [(0.6, b'\\n\\n')]),\n` +
          `}))\n`,
        'utf8'
      );
      const ptyRes = spawnSync('python3', [driver, process.execPath, one], { encoding: 'utf8', timeout: 30_000 });
      expect(ptyRes.status, ptyRes.stderr + ptyRes.stdout).toBe(0);
      const data = JSON.parse(ptyRes.stdout.trim());

      expect(data.expand.res).toBe('exit:0');
      expect(data.expand.out).toContain('go expanded?');
      expect(data.expand.out).toContain('[done]');

      expect(['signal:2', 'exit:130']).toContain(data.ctrlc.res);
      expect(data.ctrlc.out).not.toContain('unsettled');
      expect(data.ctrlc.out).not.toContain('[done]');

      expect(data.two.res).toBe('exit:0');
      expect(data.two.out).toContain('p1');
      expect(data.two.out).toContain('p2');
      expect(data.two.out).toContain('[done]');

      // Remaining piped stdin after two pauses stays intact for `cat`
      const pipeRes = await runSnippet(`
        import shellFlow from ${JSON.stringify(DIST_ESM)};
        await shellFlow({
          commands: [{ pause: 'first' }, { pause: 'second' }, 'cat'],
        });
      `, { stdin: 'l1\nl2\nrest\n' });
      expect(pipeRes.status).toBe(0);
      expect(pipeRes.stdout).toContain('rest');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 60_000);
});
