import { describe, test, expect } from 'bun:test';
import { findBuild } from './helpers/find-build.js';

const DIST_ESM = findBuild();
const isWin = process.platform === 'win32';

const readEnvCmd = (name) =>
  `${JSON.stringify(process.execPath)} -e "console.log(JSON.stringify(Object.prototype.hasOwnProperty.call(process.env, '${name}') ? process.env['${name}'] : null))"`;

const exitCmd = (code) =>
  `${JSON.stringify(process.execPath)} -e "process.exit(${code})"`;

async function runSnippet(code, { env } = {}) {
  const proc = Bun.spawn([process.execPath, '-e', code], {
    env: env ? { ...process.env, ...env } : process.env,
    stdin: 'ignore',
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

describe('#27: per-run environment overlay', () => {
  test('isolates concurrent env::set runs and leaves host process.env untouched', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      delete process.env.FNET_TEST_ENV_RACE;
      const [a, b] = await Promise.all([
        shellFlow({
          commands: [
            { 'env::set::s': ['FNET_TEST_ENV_RACE', 'fromA'] },
            { sleep: 0.05 },
            { 'env::get::g': 'FNET_TEST_ENV_RACE' },
          ],
        }),
        shellFlow({
          commands: [
            { sleep: 0.02 },
            { 'env::set::s': ['FNET_TEST_ENV_RACE', 'fromB'] },
          ],
        }),
      ]);
      console.log(JSON.stringify({
        runA_got: a.$.g,
        runB_set: b.$.s,
        proc_env: process.env.FNET_TEST_ENV_RACE ?? null,
      }));
    `);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout.trim())).toEqual({
      runA_got: 'fromA',
      runB_set: { name: 'FNET_TEST_ENV_RACE', value: 'fromB', set: true },
      proc_env: null,
    });
  });

  test('isolates concurrent env::set and env::delete runs', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      delete process.env.FNET_TEST_ENV_RACE;
      const [c, d] = await Promise.all([
        shellFlow({
          commands: [
            { 'env::set::s': ['FNET_TEST_ENV_RACE', 'fromC'] },
            { sleep: 0.05 },
            { 'env::get::g': 'FNET_TEST_ENV_RACE' },
          ],
        }),
        shellFlow({
          commands: [
            { sleep: 0.02 },
            { 'env::delete::d': 'FNET_TEST_ENV_RACE' },
          ],
        }),
      ]);
      console.log(JSON.stringify({
        runC_got: c.$.g,
        runD_del: d.$.d,
        proc_env: process.env.FNET_TEST_ENV_RACE ?? null,
      }));
    `);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout.trim())).toEqual({
      runC_got: 'fromC',
      runD_del: { name: 'FNET_TEST_ENV_RACE', deleted: false },
      proc_env: null,
    });
  });

  test('propagates env::set and env::delete to shell commands, echo, and useScript steps', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      process.env.FNET_HOST_HIDE = 'host_value';
      const res = await shellFlow({
        commands: [
          { 'env::set::s': ['FNET_CHILD_SET', 'overlay_val'] },
          { 'capture::cmdSet': ${JSON.stringify(readEnvCmd('FNET_CHILD_SET'))} },
          {
            useScript: true,
            captureName: 'scriptSet',
            steps: [${JSON.stringify(readEnvCmd('FNET_CHILD_SET'))}],
          },
          ${isWin ? "{ 'capture::echoSet': 'echo SKIP' }" : "{ echo: 'ECHO_SET=$FNET_CHILD_SET' }"},
          { 'env::delete::d': 'FNET_HOST_HIDE' },
          { 'env::get::getDeleted': 'FNET_HOST_HIDE' },
          { 'env::exists::existsDeleted': 'FNET_HOST_HIDE' },
          { 'env::list::listHost': 'FNET_HOST_*' },
          { 'capture::cmdDeleted': ${JSON.stringify(readEnvCmd('FNET_HOST_HIDE'))} },
          {
            useScript: true,
            captureName: 'scriptDeleted',
            steps: [${JSON.stringify(readEnvCmd('FNET_HOST_HIDE'))}],
          },
        ],
      });
      console.log(JSON.stringify({
        cmdSet: JSON.parse(res.cmdSet.items[0].stdout.trim()),
        scriptSet: JSON.parse(res.scriptSet.stdout.trim()),
        getDeleted: res.$.getDeleted,
        existsDeleted: res.$.existsDeleted,
        listHost: res.$.listHost,
        cmdDeleted: JSON.parse(res.cmdDeleted.items[0].stdout.trim()),
        scriptDeleted: JSON.parse(res.scriptDeleted.stdout.trim()),
        hostStillSet: process.env.FNET_HOST_HIDE,
      }));
    `);
    expect(r.status, r.stderr).toBe(0);
    if (!isWin) {
      expect(r.stdout).toContain('ECHO_SET=overlay_val');
    }
    const jsonLine = r.stdout.trim().split('\n').pop();
    expect(JSON.parse(jsonLine)).toEqual({
      cmdSet: 'overlay_val',
      scriptSet: 'overlay_val',
      getDeleted: null,
      existsDeleted: false,
      listHost: {},
      cmdDeleted: null,
      scriptDeleted: null,
      hostStillSet: 'host_value',
    });
  });

  test('seeds run-level env, scopes block-level env, and lets env::set override block env', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const res = await shellFlow({
        env: { FNET_SEEDED: 'init', FNET_TO_DEL: 'gone' },
        commands: [
          { 'env::get::g0': 'FNET_SEEDED' },
          { 'env::exists::e0': 'FNET_SEEDED' },
          { 'env::list::l0': 'FNET_SEEDED' },
          { 'env::set::s0': ['FNET_SEEDED', 'updated'] },
          { 'env::delete::d0': 'FNET_TO_DEL' },
          { 'capture::afterDel': ${JSON.stringify(readEnvCmd('FNET_TO_DEL'))} },
          {
            env: { FNET_BLOCK: 'blk_init', FNET_SCOPED: 'only_inside' },
            steps: [
              { 'env::get::b0': 'FNET_BLOCK' },
              { 'env::set::bs': ['FNET_BLOCK', 'blk_override'] },
              { 'capture::bChild': ${JSON.stringify(readEnvCmd('FNET_BLOCK'))} },
              { 'capture::sInside': ${JSON.stringify(readEnvCmd('FNET_SCOPED'))} },
            ],
          },
          { 'env::get::afterBlk': 'FNET_BLOCK' },
          { 'env::exists::scopedOutside': 'FNET_SCOPED' },
          { 'capture::afterScoped': ${JSON.stringify(readEnvCmd('FNET_SCOPED'))} },
        ],
      });
      console.log(JSON.stringify({
        g0: res.$.g0,
        e0: res.$.e0,
        l0: res.$.l0,
        d0: res.$.d0,
        afterDel: JSON.parse(res.afterDel.items[0].stdout.trim()),
        b0: res.$.b0,
        bChild: JSON.parse(res.bChild.items[0].stdout.trim()),
        sInside: JSON.parse(res.sInside.items[0].stdout.trim()),
        afterBlk: res.$.afterBlk,
        scopedOutside: res.$.scopedOutside,
        afterScoped: JSON.parse(res.afterScoped.items[0].stdout.trim()),
        hostSeeded: process.env.FNET_SEEDED ?? null,
        hostBlock: process.env.FNET_BLOCK ?? null,
      }));
    `);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout.trim())).toEqual({
      g0: 'init',
      e0: true,
      l0: { FNET_SEEDED: 'init' },
      d0: { name: 'FNET_TO_DEL', deleted: true },
      afterDel: null,
      b0: 'blk_init',
      bChild: 'blk_override',
      sInside: 'only_inside',
      afterBlk: 'blk_override',
      scopedOutside: false,
      afterScoped: null,
      hostSeeded: null,
      hostBlock: null,
    });
  });

  test('preserves FNET_RUNS for child processes even after env::delete FNET_RUNS', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const res = await shellFlow({
        commands: [
          { 'env::delete::d': 'FNET_RUNS' },
          { 'capture::runs': ${JSON.stringify(readEnvCmd('FNET_RUNS'))} },
        ],
      });
      console.log(JSON.stringify({ runs: JSON.parse(res.runs.items[0].stdout.trim()) }));
    `);
    expect(r.status, r.stderr).toBe(0);
    const { runs } = JSON.parse(r.stdout.trim());
    expect(typeof runs).toBe('string');
    expect(runs.length).toBeGreaterThan(0);
  });

  test('null and undefined unset vars in run, group, command, and useScript while empty string stays present', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      process.env.FNET_NULL_HOST = 'from_host';
      const hasCmd = ${JSON.stringify(`${JSON.stringify(process.execPath)} -e "console.log(JSON.stringify({has:Object.prototype.hasOwnProperty.call(process.env,'FNET_NULL_HOST'),val:process.env.FNET_NULL_HOST??null}))"`)};
      const hasNoHostCmd = ${JSON.stringify(`${JSON.stringify(process.execPath)} -e "console.log(JSON.stringify({has:Object.prototype.hasOwnProperty.call(process.env,'FNET_NULL_NOHOST'),val:process.env.FNET_NULL_NOHOST??null}))"`)};
      const emptyCmd = ${JSON.stringify(`${JSON.stringify(process.execPath)} -e "console.log(JSON.stringify({has:Object.prototype.hasOwnProperty.call(process.env,'FNET_EMPTY_TEST'),val:process.env.FNET_EMPTY_TEST??null}))"`)};

      // 1. Run-level null unsets host var; inner group sets it again; outer unset returns after inner group
      const rRun = await shellFlow({
        env: { FNET_NULL_HOST: null, FNET_NULL_NOHOST: null, FNET_EMPTY_TEST: '' },
        commands: [
          { 'capture::runHost': hasCmd },
          { 'capture::runNoHost': hasNoHostCmd },
          { 'capture::emptyRun': emptyCmd },
          { 'env::get::gRun': 'FNET_NULL_HOST' },
          { 'env::exists::eRun': 'FNET_NULL_HOST' },
          { 'env::list::lRun': 'FNET_NULL_*' },
          {
            env: { FNET_NULL_HOST: 'inner_set', FNET_NULL_NOHOST: 'inner_nohost', FNET_EMPTY_TEST: '{{missing}}' },
            steps: [
              { 'capture::innerHost': hasCmd },
              { 'capture::innerNoHost': hasNoHostCmd },
              { 'capture::emptyTmpl': emptyCmd },
            ],
          },
          { 'capture::afterInner': hasCmd },
        ],
      });

      // 2. Group-level null unsets outer/host var inside group, useScript, and command; outer value returns after
      const rGrp = await shellFlow({
        env: { FNET_NULL_HOST: 'outer_val' },
        commands: [
          {
            env: { FNET_NULL_HOST: null, FNET_NULL_NOHOST: null },
            steps: [
              { 'capture::grpHost': hasCmd },
              { 'env::get::gGrp': 'FNET_NULL_HOST' },
              { 'env::exists::eGrp': 'FNET_NULL_HOST' },
              { 'env::list::lGrp': 'FNET_NULL_*' },
              { useScript: true, captureName: 'scriptHost', steps: [hasCmd] },
            ],
          },
          { 'capture::afterGrp': hasCmd },
          { command: hasCmd, env: { FNET_NULL_HOST: null }, captureName: 'cmdUnset' },
          {
            env: { FNET_NULL_HOST: null },
            steps: [{ 'env::delete::dGrp': 'FNET_NULL_HOST' }],
          },
          {
            env: { FNET_NULL_HOST: null },
            steps: [
              { 'env::set::sOverNull': ['FNET_NULL_HOST', 'won_over_null'] },
              { 'capture::afterSetOverNull': hasCmd },
              { 'env::exists::eAfterSet': 'FNET_NULL_HOST' },
            ],
          },
        ],
      });

      // 3. undefined also unsets; host process.env remains intact
      const rUndef = await shellFlow({
        env: { FNET_NULL_HOST: undefined },
        commands: [{ 'capture::uHost': hasCmd }],
      });

      console.log(JSON.stringify({
        runHost: JSON.parse(rRun.runHost.items[0].stdout.trim()),
        runNoHost: JSON.parse(rRun.runNoHost.items[0].stdout.trim()),
        emptyRun: JSON.parse(rRun.emptyRun.items[0].stdout.trim()),
        emptyTmpl: JSON.parse(rRun.emptyTmpl.items[0].stdout.trim()),
        gRun: rRun.$.gRun,
        eRun: rRun.$.eRun,
        lRun: rRun.$.lRun,
        innerHost: JSON.parse(rRun.innerHost.items[0].stdout.trim()),
        innerNoHost: JSON.parse(rRun.innerNoHost.items[0].stdout.trim()),
        afterInner: JSON.parse(rRun.afterInner.items[0].stdout.trim()),
        grpHost: JSON.parse(rGrp.grpHost.items[0].stdout.trim()),
        gGrp: rGrp.$.gGrp,
        eGrp: rGrp.$.eGrp,
        lGrp: rGrp.$.lGrp,
        dGrp: rGrp.$.dGrp,
        scriptHost: JSON.parse(rGrp.scriptHost.stdout.trim()),
        afterGrp: JSON.parse(rGrp.afterGrp.items[0].stdout.trim()),
        cmdUnset: JSON.parse(rGrp.cmdUnset.items[0].stdout.trim()),
        afterSetOverNull: JSON.parse(rGrp.afterSetOverNull.items[0].stdout.trim()),
        eAfterSet: rGrp.$.eAfterSet,
        uHost: JSON.parse(rUndef.uHost.items[0].stdout.trim()),
        hostStillSet: process.env.FNET_NULL_HOST,
      }));
    `);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout.trim())).toEqual({
      runHost: { has: false, val: null },
      runNoHost: { has: false, val: null },
      emptyRun: { has: true, val: '' },
      emptyTmpl: { has: true, val: '' },
      gRun: null,
      eRun: false,
      lRun: {},
      innerHost: { has: true, val: 'inner_set' },
      innerNoHost: { has: true, val: 'inner_nohost' },
      afterInner: { has: false, val: null },
      grpHost: { has: false, val: null },
      gGrp: null,
      eGrp: false,
      lGrp: {},
      dGrp: { name: 'FNET_NULL_HOST', deleted: false },
      scriptHost: { has: false, val: null },
      afterGrp: { has: true, val: 'outer_val' },
      cmdUnset: { has: false, val: null },
      afterSetOverNull: { has: true, val: 'won_over_null' },
      eAfterSet: true,
      uHost: { has: false, val: null },
      hostStillSet: 'from_host',
    });
  });
});

describe('#28.1: per-run exitCode and first-failure process.exitCode', () => {
  test('true, false, true returns exitCode 0, 1, 0 and process exits with 1', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const codes = [];
      for (const command of [${JSON.stringify(exitCmd(0))}, ${JSON.stringify(exitCmd(1))}, ${JSON.stringify(exitCmd(0))}]) {
        codes.push((await shellFlow({ commands: [command] })).exitCode);
      }
      console.log(JSON.stringify(codes));
    `);
    expect(r.status).toBe(1);
    expect(JSON.parse(r.stdout.trim())).toEqual([0, 1, 0]);
  });

  test('keeps first non-zero process.exitCode across multiple failures', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const codes = [];
      for (const command of [${JSON.stringify(exitCmd(2))}, ${JSON.stringify(exitCmd(3))}, ${JSON.stringify(exitCmd(0))}]) {
        codes.push((await shellFlow({ commands: [command] })).exitCode);
      }
      console.log(JSON.stringify(codes));
    `);
    expect(r.status).toBe(2);
    expect(JSON.parse(r.stdout.trim())).toEqual([2, 3, 0]);
  });

  test('pre-set process.exitCode does not taint a successful run', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      process.exitCode = 5;
      const res = await shellFlow({ commands: [${JSON.stringify(exitCmd(0))}] });
      console.log(JSON.stringify({ exitCode: res.exitCode, procExitCode: process.exitCode }));
    `);
    expect(r.status).toBe(5);
    expect(JSON.parse(r.stdout.trim())).toEqual({ exitCode: 0, procExitCode: 5 });
  });

  test('top-level timeout sets run exitCode 124 without tainting a later run', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const timed = await shellFlow({ timeout: '100ms', commands: [{ sleep: 5 }] });
      const ok = await shellFlow({ commands: [${JSON.stringify(exitCmd(0))}] });
      console.log(JSON.stringify({ timed: timed.exitCode, ok: ok.exitCode }));
    `);
    expect(r.status).toBe(124);
    expect(JSON.parse(r.stdout.trim())).toEqual({ timed: 124, ok: 0 });
  });
});

describe('#28.2: numeric parsing in time::add and time::diff', () => {
  test('adds numerically from templates, negative/zero amounts, and epoch 0', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const res = await shellFlow({
        context: { delta: '30' },
        commands: [
          { 'time::now::now': '' },
          { 'time::add::later': { timestamp: '{{$.now}}', amount: 1, unit: 'hours' } },
          { 'time::add::fromTmpl': { timestamp: '{{$.now}}', amount: '{{delta}}', unit: 'minutes' } },
          { 'time::add::neg': { timestamp: 10000, amount: -5, unit: 'seconds' } },
          { 'time::add::zeroAmt': { timestamp: 10000, amount: 0, unit: 'seconds' } },
          { 'time::add::epoch0': { timestamp: 0, amount: 2, unit: 'seconds' } },
          { 'time::diff::fromZero': { from: 0, to: 5000, unit: 'seconds' } },
        ],
      });
      console.log(JSON.stringify({
        exitCode: res.exitCode,
        laterDiff: res.$.later - res.$.now,
        fromTmplDiff: res.$.fromTmpl - res.$.now,
        neg: res.$.neg,
        zeroAmt: res.$.zeroAmt,
        epoch0: res.$.epoch0,
        fromZero: res.$.fromZero,
      }));
    `);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout.trim())).toEqual({
      exitCode: 0,
      laterDiff: 3_600_000,
      fromTmplDiff: 1_800_000,
      neg: 5000,
      zeroAmt: 10000,
      epoch0: 2000,
      fromZero: 5,
    });
  });

  test('fails with a clear message on non-numeric or missing time::add and time::diff values', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const cases = [
        { 'time::add::x': { timestamp: 'not-a-number', amount: 1, unit: 'hours' } },
        { 'time::add::x': { timestamp: '', amount: 1, unit: 'hours' } },
        { 'time::add::x': { timestamp: '{{$.missing}}', amount: 1, unit: 'hours' } },
        { 'time::add::x': { timestamp: 1000, amount: 'abc', unit: 'seconds' } },
        { 'time::diff::x': { from: 'bad', to: 1000 } },
        { 'time::diff::x': { from: 0, to: 'bad' } },
      ];
      const out = [];
      for (const step of cases) {
        const res = await shellFlow({ commands: [step] });
        out.push({ exitCode: res.exitCode, message: res.error?.message || '' });
      }
      console.log(JSON.stringify(out));
    `);
    const out = JSON.parse(r.stdout.trim());
    expect(out.length).toBe(6);
    for (const entry of out) {
      expect(entry.exitCode).toBe(1);
      expect(entry.message).toMatch(/Time (add|diff) failed:/);
    }
    expect(out[0].message).toContain('Invalid timestamp');
    expect(out[3].message).toContain('Invalid amount');
    expect(out[4].message).toContain('Invalid from');
    expect(out[5].message).toContain('Invalid to');
  });
});

describe('#28.3: raw {{$.path}} resolution in txt::join', () => {
  test('joins array produced by txt::split, nested json::parse path, and literal template array', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const res = await shellFlow({
        context: { v: 'B' },
        commands: [
          { 'txt::split::a': { input: 'x,y,z' } },
          { 'txt::join::j': { input: '{{$.a}}', delimiter: '-' } },
          { 'json::parse::parsed': '{"items":["one","two","three"]}' },
          { 'txt::trim::sep': ' | ' },
          { 'txt::join::nested': { input: '{{$.parsed.items}}', delimiter: '{{$.sep}}' } },
          { 'txt::join::literal': { input: ['A', '{{v}}', 'C'], delimiter: ':' } },
        ],
      });
      console.log(JSON.stringify({
        exitCode: res.exitCode,
        j: res.$.j,
        nested: res.$.nested,
        literal: res.$.literal,
      }));
    `);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout.trim())).toEqual({
      exitCode: 0,
      j: 'x-y-z',
      nested: 'one|two|three',
      literal: 'A:B:C',
    });
  });

  test('fails with Join requires: input (array) for non-array and missing paths', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const badStr = await shellFlow({
        commands: [
          { 'txt::trim::str': 'hello' },
          { 'txt::join::j': { input: '{{$.str}}', delimiter: '-' } },
        ],
      });
      const badMissing = await shellFlow({
        commands: [
          { 'txt::join::j': { input: '{{$.missing}}', delimiter: '-' } },
        ],
      });
      console.log(JSON.stringify({
        badStr: { exitCode: badStr.exitCode, message: badStr.error?.message },
        badMissing: { exitCode: badMissing.exitCode, message: badMissing.error?.message },
      }));
    `);
    expect(JSON.parse(r.stdout.trim())).toEqual({
      badStr: { exitCode: 1, message: 'Text join failed: Join requires: input (array)' },
      badMissing: { exitCode: 1, message: 'Text join failed: Join requires: input (array)' },
    });
  });
});

describe('pipe:: first-step tracking and json::get path validation', () => {
  test('passes null and undefined through pipe:: without substituting step text', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const rNull = await shellFlow({
        commands: [{ 'pipe::out': ['echo null', 'json::parse::j', 'txt::upper::u'] }],
      });
      const rUndef = await shellFlow({
        commands: [
          { 'json::parse::o': '{"a":1}' },
          { 'pipe::out': ['echo $.o.no', 'json::get::g', 'txt::upper::u'] },
        ],
      });
      const rFirst = await shellFlow({
        commands: [{ 'pipe::out': ['txt::upper::u'] }],
      });
      console.log(JSON.stringify({
        nullOut: rNull.$,
        undefOut: { u: rUndef.$.u, out: rUndef.$.out },
        firstOut: rFirst.$,
      }));
    `);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout.trim())).toEqual({
      nullOut: { j: null, u: 'NULL', out: 'NULL' },
      undefOut: { u: 'UNDEFINED', out: 'UNDEFINED' },
      firstOut: { u: 'TXT::UPPER::U', out: 'TXT::UPPER::U' },
    });
  });

  test('json::get rejects non-string paths cleanly', async () => {
    const r = await runSnippet(`
      import shellFlow from ${JSON.stringify(DIST_ESM)};
      const out = [];
      for (const badPath of [5, null, { a: 1 }]) {
        const res = await shellFlow({ commands: [{ 'json::get::x': badPath }] });
        out.push({ exitCode: res.exitCode, message: res.error?.message || '' });
      }
      console.log(JSON.stringify(out));
    `);
    expect(JSON.parse(r.stdout.trim())).toEqual([
      { exitCode: 1, message: 'JSON get failed: Path must be a string' },
      { exitCode: 1, message: 'JSON get failed: Path must be a string' },
      { exitCode: 1, message: 'JSON get failed: Path must be a string' },
    ]);
  });
});
