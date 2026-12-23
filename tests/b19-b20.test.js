import { describe, test, expect } from 'bun:test';
import path from 'node:path';

const DIST_ESM = path.resolve(import.meta.dir, '..', '.workspace', 'bun', 'dist', 'default', 'esm', 'index.js');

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
});
