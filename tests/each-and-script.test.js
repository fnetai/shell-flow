import { describe, test, expect } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SRC_INDEX = path.resolve(import.meta.dir, '..', 'src', 'index.js');
const SRC_SCRIPT = path.resolve(import.meta.dir, '..', 'src', 'executors', 'executeStepsWithScript.js');
const SRC_CORE = path.resolve(import.meta.dir, '..', 'src', 'core', 'index.js');

function runShellFlow(spec, { capture = false } = {}) {
  const script = `
    import shellFlow from ${JSON.stringify(SRC_INDEX)};
    const spec = ${JSON.stringify(spec)};
    const res = await shellFlow(spec);
    if (${capture}) console.log('__RES__=' + JSON.stringify(res));
  `;
  return spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env },
  });
}

function stripQuotes(lines) {
  return lines
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
}

describe('shell-flow each:: nesting, StepFormError, and Windows useScript', () => {
  test('all 5 each:: forms resolve loop variables at every depth', () => {
    const cases = [
      {
        name: 'commands',
        spec: {
          context: { xs: [1, 2] },
          commands: [{ 'each::it::xs': ['echo "item [{{it}}]"'] }],
          onError: 'stop',
        },
        expected: ['item [1]', 'item [2]'],
        sort: false,
      },
      {
        name: 'steps',
        spec: {
          context: { xs: [1, 2] },
          commands: [{ steps: [{ 'each::it::xs': ['echo "item [{{it}}]"'] }] }],
          onError: 'stop',
        },
        expected: ['item [1]', 'item [2]'],
        sort: false,
      },
      {
        name: 'parallel',
        spec: {
          context: { xs: [1, 2] },
          commands: [{ parallel: [{ 'each::it::xs': ['echo "item [{{it}}]"'] }] }],
          onError: 'stop',
        },
        expected: ['item [1]', 'item [2]'],
        sort: true,
      },
      {
        name: 'nested',
        spec: {
          context: { xs: [1, 2] },
          commands: [{ 'each::o::xs': [{ 'each::it::xs': ['echo "[{{o}}{{it}}]"'] }] }],
          onError: 'stop',
        },
        expected: ['[11]', '[12]', '[21]', '[22]'],
        sort: false,
      },
      {
        name: 'strict',
        spec: {
          context: { xs: [1, 2] },
          commands: [{ 'each::it::xs': ['echo "{{it!}}"'] }],
          onError: 'stop',
        },
        expected: ['1', '2'],
        sort: false,
      },
    ];

    for (const c of cases) {
      const r = runShellFlow(c.spec);
      expect(r.status, `${c.name}: stderr=${r.stderr} stdout=${r.stdout}`).toBe(0);
      const got = stripQuotes(r.stdout);
      expect(c.sort ? [...got].sort() : got, c.name).toEqual(c.sort ? [...c.expected].sort() : c.expected);
    }
  });

  test('outer object context survives into nested steps and each:: body', () => {
    const r = runShellFlow({
      context: { xs: [1, 2] },
      commands: [
        {
          context: { prefix: 'PRE' },
          steps: [{ 'each::it::xs': ['echo "{{prefix}}-{{it}}"'] }],
        },
      ],
      onError: 'stop',
    });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(stripQuotes(r.stdout)).toEqual(['PRE-1', 'PRE-2']);
  });

  test('missing strict template variable prints Required template variable not found via StepFormError', () => {
    const r = runShellFlow({
      context: { a: 1 },
      commands: ['echo "{{missing!}}"'],
      onError: 'stop',
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('Required template variable not found: missing');
  });

  test('useScript: true runs batch/shell commands without hanging, emits no command echo, propagates failure, and removes temp script', () => {
    const ok = runShellFlow({
      commands: [
        {
          steps: ['echo SCRIPT_RAN_OK', 'echo SECOND_LINE'],
          useScript: true,
        },
      ],
      onError: 'stop',
    });
    expect(ok.status, ok.stderr + ok.stdout).toBe(0);
    expect(stripQuotes(ok.stdout)).toEqual(['SCRIPT_RAN_OK', 'SECOND_LINE']);

    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sf-script-space dir-')));
    try {
      const failCmd = process.platform === 'win32' ? 'exit /b 7' : 'exit 7';
      const checkScript = `
        import fs from 'node:fs';
        import executeStepsWithScript from ${JSON.stringify(SRC_SCRIPT)};
        import { Run, ProcessManager } from ${JSON.stringify(SRC_CORE)};
        const pm = new ProcessManager();
        const run = new Run(pm);
        const cap = {};
        let caught = null;
        try {
          await executeStepsWithScript(['echo ONE', ${JSON.stringify(failCmd)}], process.env, ${JSON.stringify(tmp)}, 'c', cap, run, null);
        } catch (e) {
          caught = { message: e.message, code: e.code };
        }
        console.log(JSON.stringify({ cap: cap.c, caught }));
      `;
      const bad = spawnSync(process.execPath, ['-e', checkScript], {
        encoding: 'utf8',
        timeout: 15_000,
      });
      expect(bad.status, bad.stderr + bad.stdout).toBe(0);
      const parsed = JSON.parse(bad.stdout.trim());
      expect(parsed.cap.stdout.replace(/\r\n/g, '\n').trim()).toBe('ONE');
      expect(parsed.caught?.code).toBe(7);

      // Spaced TEMP/TMP with captureName: entire captured stdout must be exact (no @echo / command text leaked).
      const spacedTmp = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'temp with space-')));
      const spacedRun = spawnSync(
        process.execPath,
        [
          '-e',
          `import shellFlow from ${JSON.stringify(SRC_INDEX)}; const res = await shellFlow({ commands: [{ steps: ['echo SPACED_TMP_OK'], useScript: true, captureName: 'scriptCap' }], onError: 'stop' }); console.log(JSON.stringify(res.scriptCap?.stdout ?? ''));`,
        ],
        {
          encoding: 'utf8',
          timeout: 15_000,
          env: { ...process.env, TEMP: spacedTmp, TMP: spacedTmp, TMPDIR: spacedTmp },
        }
      );
      expect(spacedRun.status, spacedRun.stderr + spacedRun.stdout).toBe(0);
      expect(JSON.parse(spacedRun.stdout.trim()).replace(/\r\n/g, '\n').trim()).toBe('SPACED_TMP_OK');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('warns on unknown/mistyped when: guards without printing values, once per run in loops, and keeps existing behavior', () => {
    const cases = [
      { when: { equals: ['SECRET_VAL', '2'] }, ran: true, expectWarn: 'when: does not know "equals"' },
      { when: { exist: '/nope-secret-path' }, ran: true, expectWarn: 'when: does not know "exist"' },
      { when: [{ equal: ['1', '2'] }], ran: true, expectWarn: 'when: does not take a list' },
      { when: { equal: ['1', '1'], exits: '/nope-secret-path' }, ran: true, expectWarn: 'multiple keys' },
      { when: { not: { equal: ['1', '1'] } }, ran: false, expectWarn: '"not" does not take an object or list' },
    ];
    for (const c of cases) {
      const r = runShellFlow({
        commands: [{ when: c.when, command: 'echo RAN' }],
        onError: 'stop',
      });
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(r.stdout.includes('RAN'), JSON.stringify(c.when)).toBe(c.ran);
      expect(r.stderr, JSON.stringify(c.when)).toContain(c.expectWarn);
      expect(r.stderr).toContain('Known: equal, not, contains, gt, gte, lt, lte, exists.');
      expect(r.stderr).not.toContain('SECRET_VAL');
      expect(r.stderr).not.toContain('/nope-secret-path');
    }

    // In a 3-item each:: loop, each warning text prints exactly once per run.
    const loopRun = runShellFlow({
      context: { xs: [1, 2, 3] },
      commands: [
        {
          'each::it::xs': [
            { when: { equals: ['1', '2'] }, command: 'echo L{{it}}', comands: ['nope'] },
          ],
        },
      ],
      onError: 'stop',
    });
    expect(loopRun.status, loopRun.stderr + loopRun.stdout).toBe(0);
    expect(stripQuotes(loopRun.stdout)).toEqual(['L1', 'L2', 'L3']);
    const whenMatches = loopRun.stderr.match(/Warning: when: does not know "equals"/g) || [];
    const keyMatches = loopRun.stderr.match(/Warning: Unknown step key "comands" is ignored\./g) || [];
    expect(whenMatches).toHaveLength(1);
    expect(keyMatches).toHaveLength(1);
  });
});
