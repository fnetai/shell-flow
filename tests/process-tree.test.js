// How a run ends, and that nothing of it is left. Run with: bun test tests/process-tree.test.js
// The rules are those of fnetai/cli#515, "ending on a signal".
import { describe, test, expect, afterAll } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { assertLocalEndTree } from './helpers/assert-local-end-tree.js';

const SHELL_FLOW = path.resolve(import.meta.dir, '..', 'src', 'index.js');
await assertLocalEndTree({ fromFile: SHELL_FLOW });
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shell-flow-end-')));
const started = new Set();
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
afterAll(() => {
  for (const pid of started) if (alive(pid)) process.kill(pid, 'SIGKILL');
  fs.rmSync(dir, { recursive: true, force: true });
});

// A program that writes its number, each signal it hears, and "tidy" when it has ended in order.
//   ignores     hears signals and goes on
//   <ms>        needs so long to end after the first signal, and ends at once, untidy, on a second one
//   helper      runs a command of half a second to clean up, and is tidy when that was not cut off
fs.writeFileSync(path.join(dir, 'program.mjs'), `
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const [said, how] = process.argv.slice(2);
const say = (text) => fs.appendFileSync(said, text + ' ');
let heard = 0;
const end = (name) => {
  say(name);
  if (how === 'ignores') return;
  if (heard++) process.exit(1);
  if (how === 'helper') spawn('sleep', ['0.5']).on('exit', (code) => { if (code === 0) say('tidy'); process.exit(0); });
  else setTimeout(() => { say('tidy'); process.exit(0); }, Number(how));
};
process.on('SIGTERM', () => end('TERM'));
process.on('SIGINT', () => end('INT'));
say(process.pid);
setTimeout(() => process.exit(0), 25000);
`);

let n = 0;
/** A program of the kind above: its command, and what it said. */
function program(how) {
  const said = path.join(dir, `said-${++n}`);
  const words = () => (fs.existsSync(said) ? fs.readFileSync(said, 'utf8').trim().split(' ').filter(Boolean) : []);
  return {
    command: `"${process.execPath}" "${path.join(dir, 'program.mjs')}" "${said}" ${how}`,
    pid: () => Number(words()[0]),
    heard: () => words().slice(1),
    async up() {
      for (let i = 0; i < 200 && words().length === 0; i++) await Bun.sleep(25);
      const pid = Number(words()[0]);
      expect(pid).toBeGreaterThan(1);
      started.add(pid);
    },
  };
}

// `; true` keeps the shell and the program two processes, as dash (Debian, Ubuntu) always has them.
const inAShell = (command) => `${command}; true`;
const flow = (options) => `import run, { ProcessManager } from ${JSON.stringify(SHELL_FLOW)};\n${options}`;
const runs = (options) => flow(`const { exitCode } = await run(${JSON.stringify(options)}); process.exit(exitCode);`);

/** Runs a script, waits for its programs, does something to it, and says how it ended. */
async function ends(script, programs, act, env = {}) {
  const file = path.join(dir, `flow-${++n}.mjs`);
  fs.writeFileSync(file, script);
  const child = spawn(process.execPath, [file], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...env }, detached: true });
  let err = '';
  child.stderr.on('data', (data) => { err += data; });
  const over = new Promise((resolve) => child.once('exit', (code, signal) => resolve(signal ?? code)));
  for (const one of programs) await one.up();
  const began = Date.now();
  await act(child);
  const by = await over;
  const ms = Date.now() - began;
  await Bun.sleep(150);
  return { by, ms, err, left: programs.filter((one) => alive(one.pid())).length };
}
const kill = (name) => (child) => child.kill(name);
const killGroup = (name) => (child) => process.kill(-child.pid, name);

describe.skipIf(process.platform === 'win32')('a run that is told to end', () => {
  const shapes = {
    'a command': (command) => ({ commands: [command] }),
    'a command below a shell': (command) => ({ commands: [inAShell(command)] }),
    'the second command': (command) => ({ commands: ['true', inAShell(command)] }),
    'a script': (command) => ({ commands: [{ steps: [command, 'true'], useScript: true }] }),
    'a fork beside a command': (command) => ({ commands: [{ fork: [inAShell(command)] }, 'sleep 20'] }),
  };
  for (const [name, shape] of Object.entries(shapes)) {
    test(`${name}: has the time it needs, is told once, and is waited for`, async () => {
      const one = program(1500);
      const { by, left } = await ends(runs(shape(one.command)), [one], kill('SIGTERM'));
      expect({ by, left, heard: one.heard() }).toEqual({ by: 'SIGTERM', left: 0, heard: ['TERM', 'tidy'] });
    }, 30_000);

    test(`${name}: is killed when it ignores that, after gracefulTimeout`, async () => {
      const one = program('ignores');
      const { by, ms, left } = await ends(runs({ ...shape(one.command), gracefulTimeout: 1500 }), [one], kill('SIGTERM'));
      expect({ by, left }).toEqual({ by: 'SIGTERM', left: 0 });
      expect(ms).toBeGreaterThan(1400);
      expect(ms).toBeLessThan(4500);
    }, 30_000);
  }

  test('runs side by side end together, and the program ends when the last is done', async () => {
    const [short, long] = [program(200), program(1800)];
    const both = flow(`await Promise.all([run({ commands: [${JSON.stringify(inAShell(short.command))}] }), run({ commands: [${JSON.stringify(inAShell(long.command))}] })]);`);
    const { by, left } = await ends(both, [short, long], kill('SIGTERM'));
    expect({ by, left, short: short.heard(), long: long.heard() }).toEqual({ by: 'SIGTERM', left: 0, short: ['TERM', 'tidy'], long: ['TERM', 'tidy'] });
  }, 30_000);

  test('no further command starts, also with onError: continue', async () => {
    const one = program(300);
    const late = path.join(dir, 'late');
    const { by, left } = await ends(runs({ commands: [inAShell(one.command), `touch "${late}"`], onError: 'continue' }), [one], kill('SIGTERM'));
    expect({ by, left, late: fs.existsSync(late) }).toEqual({ by: 'SIGTERM', left: 0, late: false });
  }, 30_000);

  test('a command that a program runs to clean up is not cut off', async () => {
    const one = program('helper');
    const { by, left } = await ends(runs({ commands: [inAShell(one.command)] }), [one], kill('SIGTERM'));
    expect({ by, left, heard: one.heard() }).toEqual({ by: 'SIGTERM', left: 0, heard: ['TERM', 'tidy'] });
  }, 30_000);

  test('told while it ends by exit: nothing is left, and it waits for both', async () => {
    const one = program('ignores');
    const { left } = await ends(runs({ commands: [{ fork: [inAShell(one.command)] }, 'sleep 1', { exit: 3 }], gracefulTimeout: 2000 }), [one], async (child) => {
      await Bun.sleep(1500);
      child.kill('SIGTERM');
    });
    expect(left).toBe(0);
  }, 30_000);

  test('the script file of useScript is gone', async () => {
    const one = program(100);
    const temp = fs.mkdtempSync(path.join(dir, 'temp-'));
    await ends(runs({ commands: [{ steps: [one.command, 'true'], useScript: true }] }), [one], kill('SIGTERM'), { TMPDIR: temp });
    expect(fs.readdirSync(temp)).toEqual([]);
  }, 30_000);

  test('an error nobody caught: said, everything ended, exit 1', async () => {
    const one = program(300);
    const script = flow(`setTimeout(() => { throw new Error('nobody caught me'); }, 1500); await run({ commands: ['true', ${JSON.stringify(inAShell(one.command))}] });`);
    const { by, left, err } = await ends(script, [one], () => {});
    expect({ by, left, heard: one.heard() }).toEqual({ by: 1, left: 0, heard: ['TERM', 'tidy'] });
    expect(err).toContain('nobody caught me');
  }, 30_000);
});

describe.skipIf(process.platform === 'win32')('the program is the root', () => {
  test('what a command put into the background lives on for the next ones, and ends with the program, in order', async () => {
    const one = program(700);
    const check = `kill -0 $(cut -d" " -f1 "${/"([^"]*said-\d+)"/.exec(one.command)[1]}") && echo there >&2`;
    const { by, left, err } = await ends(runs({ commands: [`${one.command} & sleep 0.6`, check] }), [], () => {});
    expect({ by, left, err: err.trim(), alive: alive(one.pid()), heard: one.heard() }).toEqual({ by: 0, left: 0, err: 'there', alive: false, heard: ['TERM', 'tidy'] });
  }, 30_000);

  test('a captured command waits for what its background jobs write, however long they are silent', async () => {
    const { by, err } = await ends(flow(`const { got } = await run({ commands: [{ 'capture::got': 'for i in 1 2; do (sleep 5.5; echo done $i) & done' }] }); console.error(got.items[0].stdout.trim().split('\\n').sort().join());`), [], () => {});
    expect({ by, err: err.trim() }).toEqual({ by: 0, err: 'done 1,done 2' });
  }, 30_000);
});

describe.skipIf(process.platform === 'win32')('gracefulTimeout', () => {
  test('as text is a number; a duration says nothing, and the five seconds count', async () => {
    const [text, duration] = [program('ignores'), program('ignores')];
    const [a, b] = await Promise.all([[text, '900'], [duration, '300ms']].map(([one, gracefulTimeout]) => ends(runs({ commands: [inAShell(one.command)], gracefulTimeout }), [one], kill('SIGTERM'))));
    expect([a.left, b.left]).toEqual([0, 0]);
    expect(a.ms).toBeLessThan(2500);
    expect(b.ms).toBeGreaterThan(4800);
    expect(b.ms).toBeLessThan(7500);
  }, 30_000);
});

describe.skipIf(process.platform === 'win32')('a run that ends by itself', () => {
  test('ends its forks, gives them their time, and has its own exit code', async () => {
    const [one, two] = [program(900), program(900)];
    const normal = await ends(runs({ commands: [{ fork: [inAShell(one.command)] }, 'sleep 1'] }), [one], () => {});
    expect({ by: normal.by, left: normal.left, heard: one.heard() }).toEqual({ by: 0, left: 0, heard: ['TERM', 'tidy'] });
    const exit = await ends(runs({ commands: [{ fork: [inAShell(two.command)] }, 'sleep 1', { exit: 3 }] }), [two], () => {});
    expect({ by: exit.by, left: exit.left, heard: two.heard() }).toEqual({ by: 3, left: 0, heard: ['TERM', 'tidy'] });
  }, 30_000);

  test('is not slower, and leaves no listener', async () => {
    const script = flow(`const count = () => ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection'].map((name) => process.listenerCount(name));
      const before = count(); for (let i = 0; i < 20; i++) await run({ commands: ['true', { echo: 'x' }] });
      await Promise.all(Array.from({ length: 15 }, () => run({ commands: ['true'] }))); await Bun.sleep(300);
      console.error(JSON.stringify([before, count()]));`);
    const { by, err } = await ends(script, [], () => {});
    expect(by).toBe(0);
    expect(err.trim()).toBe('[[0,0,0,0],[0,0,0,0]]'); // and no warning of too many listeners
  }, 30_000);
});

describe.skipIf(process.platform === 'win32')('Ctrl+C', () => {
  const inner = (command) => {
    const file = path.join(dir, `inner-${++n}.mjs`);
    fs.writeFileSync(file, runs({ commands: [inAShell(command)] }));
    return `"${process.execPath}" "${file}"`;
  };

  const HAS_PYTHON3 = spawnSync('python3', ['--version'], { stdio: 'ignore', timeout: 20_000 }).status === 0;

  async function endsInPty(script, programs, { sendSigtermAfterMs = null } = {}) {
    const file = path.join(dir, `flow-pty-${++n}.mjs`);
    const pidFile = path.join(dir, `flow-pty-${n}.pid`);
    const rcFile = path.join(dir, `flow-pty-${n}.rc`);
    const saidFile = /"([^"]*said-\d+)"/.exec(programs[0].command)[1];
    fs.writeFileSync(
      file,
      `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));\n${script}`
    );
    const python = `
import errno, fcntl, os, pty, select, shlex, signal, subprocess, sys, time
exe, script_path, pid_file, ready_file, rc_file, sigterm_ms = sys.argv[1:7]
sigterm_ms = int(sigterm_ms)
master, slave = pty.openpty()
env = dict(os.environ)
env["PS1"] = "__READY__\\n"
env["HISTFILE"] = "/dev/null"
proc = subprocess.Popen(["bash", "--norc", "--noprofile", "-i"], stdin=slave, stdout=slave, stderr=slave, env=env, start_new_session=True, close_fds=True)
os.close(slave)
fcntl.fcntl(master, fcntl.F_SETFL, fcntl.fcntl(master, fcntl.F_GETFL) | os.O_NONBLOCK)
buf = b""
def drain(dur=0.05):
    global buf
    end = time.monotonic() + dur
    while time.monotonic() < end:
        r, _, _ = select.select([master], [], [], 0.02)
        if not r:
            continue
        try:
            d = os.read(master, 65536)
            if not d:
                break
            buf += d
        except OSError as e:
            if e.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                continue
            break
t0 = time.monotonic()
while b"__READY__" not in buf and time.monotonic() - t0 < 5.0:
    drain(0.05)
os.write(master, f"set -m; PROMPT_COMMAND='__rc=$?; if [ -f {shlex.quote(rc_file)}.go ]; then printf %d $__rc > {shlex.quote(rc_file)}; fi'\\n".encode())
drain(0.15)
os.write(master, f"touch {shlex.quote(rc_file)}.go; {shlex.quote(exe)} {shlex.quote(script_path)}\\n".encode())
t_ready = time.monotonic()
while not (os.path.exists(ready_file) and os.path.getsize(ready_file) > 0 and os.path.exists(pid_file)) and time.monotonic() - t_ready < 10.0:
    drain(0.05)
time.sleep(0.2)
t_sig = time.monotonic()
os.write(master, b"\\x03")
if sigterm_ms >= 0:
    time.sleep(sigterm_ms / 1000.0)
    try:
        os.kill(int(open(pid_file).read().strip()), signal.SIGTERM)
    except OSError:
        pass
while not os.path.exists(rc_file) and time.monotonic() - t_sig < 10.0:
    drain(0.05)
elapsed = int((time.monotonic() - t_sig) * 1000)
rc = int(open(rc_file).read().strip()) if os.path.exists(rc_file) else -1
os.write(master, b"exit\\n")
try:
    proc.wait(timeout=2)
except subprocess.TimeoutExpired:
    proc.kill()
os.close(master)
print(f"{rc} {elapsed}")
`;
    const run = spawnSync(
      'python3',
      ['-c', python, process.execPath, file, pidFile, saidFile, rcFile, String(sendSigtermAfterMs ?? -1)],
      { encoding: 'utf8', timeout: 30_000 }
    );
    expect(run.status, run.stderr || run.stdout).toBe(0);
    const [rcStr, msStr] = run.stdout.trim().split(/\s+/);
    const code = Number(rcStr);
    const by = code === 130 ? 'SIGINT' : code;
    const ms = Number(msStr);
    for (const one of programs) {
      const pid = one.pid();
      if (pid > 1) started.add(pid);
    }
    await Bun.sleep(150);
    return { code, by, ms, left: programs.filter((one) => alive(one.pid())).length };
  }

  test.skipIf(!HAS_PYTHON3)('is heard once: a program that ends in order on SIGINT is not told again before half of its time', async () => {
    const one = program(2000);
    const { by, left } = await endsInPty(runs({ commands: [inAShell(one.command)] }), [one]);
    expect({ by, left, heard: one.heard() }).toEqual({ by: 'SIGINT', left: 0, heard: ['INT', 'tidy'] });
  }, 30_000);

  for (const levels of [2, 3]) {
    test(`a program ${levels} runs deep has its time, and nobody takes one Ctrl+C for two`, async () => {
      // Longer than half of the time, when those above tell everybody who was not told.
      const one = program(3500);
      let command = one.command;
      for (let i = 1; i < levels; i++) command = inner(command);
      const { by, left } = await ends(runs({ commands: [inAShell(command)] }), [one], kill('SIGTERM'));
      expect({ by, left, heard: one.heard() }).toEqual({ by: 'SIGTERM', left: 0, heard: ['TERM', 'tidy'] });
    }, 30_000);
  }

  test.skipIf(!HAS_PYTHON3)('a second one after half a second ends everything now, a faster one does not', async () => {
    const [one, two] = [program('ignores'), program(700)];
    const now = await ends(runs({ commands: [inAShell(one.command)] }), [one], async (child) => {
      child.kill('SIGINT');
      await Bun.sleep(700);
      child.kill('SIGINT');
    });
    expect({ by: now.by, left: now.left }).toEqual({ by: 'SIGINT', left: 0 });
    expect(now.ms).toBeLessThan(2000);
    const same = await endsInPty(runs({ commands: [inAShell(two.command)] }), [two], { sendSigtermAfterMs: 50 });
    expect({ by: same.by, left: same.left, heard: two.heard() }).toEqual({ by: 'SIGINT', left: 0, heard: ['INT', 'tidy'] });
  }, 30_000);

  test('without a terminal, group SIGINT on a 700 ms child hits documented limit: INT then TERM, nothing left, exit 130', async () => {
    const one = program(700);
    const file = path.join(dir, `flow-nottysig-${++n}.mjs`);
    const rcFile = path.join(dir, `flow-nottysig-${n}.rc`);
    fs.writeFileSync(file, runs({ commands: [inAShell(one.command)] }));
    const child = spawn('/bin/sh', ['-c', `trap '' INT; "${process.execPath}" "${file}"; echo $? > "${rcFile}"`], { stdio: 'ignore', detached: true });
    const over = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
    await one.up();
    process.kill(-child.pid, 'SIGINT');
    await over;
    await Bun.sleep(150);
    const code = Number(fs.readFileSync(rcFile, 'utf8').trim());
    expect({ code, left: alive(one.pid()) ? 1 : 0, heard: one.heard() }).toEqual({
      code: 130,
      left: 0,
      heard: ['INT', 'TERM'],
    });
  }, 30_000);

  test.skipIf(!HAS_PYTHON3)('in a terminal, a program that a command put into the background ends too', async () => {
    const one = program('ignores');
    const file = path.join(dir, 'terminal.mjs');
    fs.writeFileSync(file, runs({ commands: ['true', `${one.command} & wait`], gracefulTimeout: 1500 }));
    // A shell owns the terminal and stays, as at a desk: the run is its foreground job.
    const python = `
import os, pty, sys, time, select
pid, fd = pty.fork()
if pid == 0: os.execvp("bash", ["bash", "--norc", "--noprofile", "-i"])
def wait(until, s):
    end = time.time() + s
    while time.time() < end and not until():
        if select.select([fd], [], [], 0.05)[0]:
            try: os.read(fd, 65536)
            except OSError: pass
wait(lambda: False, 0.5)
os.write(fd, ("%s %s\\n" % (sys.argv[1], sys.argv[2])).encode())
wait(lambda: os.path.exists(sys.argv[3]) and os.path.getsize(sys.argv[3]), 10)
wait(lambda: False, 0.4)
os.write(fd, b"\\x03")
wait(lambda: False, 3.5)
try:
    os.kill(int(open(sys.argv[3]).read().split()[0]), 0); print("left")
except OSError: print("gone")
os.kill(pid, 9)
`;
    const said = /"([^"]*said-\d+)"/.exec(one.command)[1];
    const run = spawnSync('python3', ['-c', python, process.execPath, file, said], { encoding: 'utf8', timeout: 25_000 });
    started.add(one.pid());
    expect(run.stdout.trim()).toBe('gone');
  }, 40_000);
});

describe.skipIf(process.platform === 'win32')('programs of others', () => {
  // In a script that is told to end all programs lose their parent, and they are in the same group as we are.
  test('that a script started beside us are left alone', async () => {
    const [ours, other, daemon] = [program(300), program('ignores'), program('ignores')];
    const file = path.join(dir, `beside-${++n}.mjs`);
    fs.writeFileSync(file, runs({ commands: ['sleep 0.3', inAShell(ours.command)], gracefulTimeout: 1500 }));
    const script = spawn('/bin/sh', ['-c', `"${process.execPath}" "${file}" & echo $!; sleep 1.2; ${other.command} & (nohup ${daemon.command} >/dev/null 2>&1 &) ; wait`], { stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    let out = '';
    script.stdout.on('data', (data) => { out += data; });
    for (const one of [ours, other, daemon]) await one.up();
    const run = Number(out.trim());
    process.kill(-script.pid, 'SIGINT');
    for (let i = 0; i < 100 && alive(run); i++) await Bun.sleep(50);
    await Bun.sleep(2000);
    expect({ run: alive(run), ours: alive(ours.pid()), other: other.heard(), otherLives: alive(other.pid()), daemon: daemon.heard(), daemonLives: alive(daemon.pid()) })
      .toEqual({ run: false, ours: false, other: ['INT'], otherLives: true, daemon: ['INT'], daemonLives: true });
  }, 30_000);
});

describe.skipIf(process.platform === 'win32')('SIGTERM to the whole group', () => {
  test('as timeout(1) and a service manager send it: the shell is gone at once, the program is found', async () => {
    const [one, two] = [program(1200), program('ignores')];
    const tidy = await ends(runs({ commands: ['true', inAShell(one.command)] }), [one], killGroup('SIGTERM'));
    expect({ by: tidy.by, left: tidy.left, last: one.heard().at(-1) }).toEqual({ by: 'SIGTERM', left: 0, last: 'tidy' });
    const killed = await ends(runs({ commands: [inAShell(two.command)], gracefulTimeout: 1500 }), [two], killGroup('SIGTERM'));
    expect({ by: killed.by, left: killed.left }).toEqual({ by: 'SIGTERM', left: 0 });
  }, 30_000);
});

describe.skipIf(process.platform === 'win32')('a program that listens itself', () => {
  test('ends when it is ready, and hears the signal once', async () => {
    const one = program(300);
    const script = flow(`let n = 0; process.on('SIGTERM', () => { n++; setTimeout(() => process.exit(40 + n), 3000); });
      try { await run({ commands: ['true', ${JSON.stringify(inAShell(one.command))}] }); console.error('went on'); } catch (error) { console.error(error.message, error.code); }`);
    const { by, ms, left, err } = await ends(script, [one], kill('SIGTERM'));
    expect({ by, left, err: err.trim(), heard: one.heard() }).toEqual({ by: 41, left: 0, err: 'The run was ended by SIGTERM. 143', heard: ['TERM', 'tidy'] });
    expect(ms).toBeGreaterThan(2800);
  }, 30_000);

  test('may stay, and start new runs', async () => {
    const one = program(200);
    const after = path.join(dir, 'after');
    const script = flow(`process.on('SIGINT', () => {});
      await run({ commands: [${JSON.stringify(inAShell(one.command))}, 'exit 9'], onError: 'continue' }).catch((error) => console.error(error.code));
      const { exitCode } = await run({ commands: ['touch "${after}"'] }); process.exit(exitCode);`);
    const { by, left, err } = await ends(script, [one], kill('SIGINT'));
    expect({ by, left, err: err.trim(), after: fs.existsSync(after) }).toEqual({ by: 0, left: 0, err: '130', after: true });
  }, 30_000);

  test('keeps its own way with an error nobody caught', async () => {
    const script = flow(`process.on('unhandledRejection', (error) => console.error('mine:', error.message));
      setTimeout(() => Promise.reject(new Error('x')), 200); await run({ commands: ['true', 'sleep 1'] }); process.exit(5);`);
    const { by, err } = await ends(script, [], () => {});
    expect({ by, err: err.trim() }).toEqual({ by: 5, err: 'mine: x' });
  }, 30_000);
});

describe.skipIf(process.platform === 'win32')('while a run ends', () => {
  test('steps without a shell do not start either', async () => {
    const one = program(900);
    const late = path.join(dir, 'late-file');
    const { by } = await ends(runs({ parallel: [inAShell(one.command), { steps: [{ sleep: 0.6 }, { 'file::write::x': { path: late, content: 'x' } }] }], onError: 'continue' }), [one], kill('SIGTERM'));
    expect({ by, late: fs.existsSync(late) }).toEqual({ by: 'SIGTERM', late: false });
  }, 30_000);

  test('nothing stays in the temporary folder, also when a run in it was killed', async () => {
    const one = program('ignores');
    const temp = fs.mkdtempSync(path.join(dir, 'temp-'));
    const file = path.join(dir, `inner-${++n}.mjs`);
    fs.writeFileSync(file, runs({ commands: [inAShell(one.command)] }));
    const { left } = await ends(runs({ commands: [inAShell(`"${process.execPath}" "${file}"`)] }), [one], async (child) => {
      child.kill('SIGINT');
      await Bun.sleep(700);
      child.kill('SIGINT');
    }, { TMPDIR: temp });
    expect({ left, temp: fs.readdirSync(temp) }).toEqual({ left: 0, temp: [] });
  }, 30_000);

  test('other code that never says it is done does not keep the program', async () => {
    const one = program(100);
    const script = flow(`globalThis[Symbol.for('@fnet/ending')].ending.add(new Promise(() => {})); await run({ commands: [${JSON.stringify(inAShell(one.command))}] });`);
    const { by, ms } = await ends(script, [one], kill('SIGTERM'));
    expect(by).toBe('SIGTERM');
    expect(ms).toBeLessThan(9000);
  }, 30_000);
});

describe.skipIf(process.platform === 'win32')('several runs in one program', () => {
  test('a run that begins while the program is leaving starts nothing', async () => {
    const one = program(1500);
    const late = path.join(dir, 'late-run');
    const script = flow(`await Promise.all([run({ commands: [${JSON.stringify(inAShell(one.command))}] }), Bun.sleep(1100).then(() => run({ commands: ['touch "${late}"'] }))]);`);
    const { by, left } = await ends(script, [one], kill('SIGTERM'));
    expect({ by, left, late: fs.existsSync(late) }).toEqual({ by: 'SIGTERM', left: 0, late: false });
  }, 30_000);

  test('with a shared manager: after an end that the program outlived, the next one runs; also after dispose()', async () => {
    const [one, two] = [program(200), program(200)];
    const script = flow(`process.on('SIGTERM', () => {}); const processManager = new ProcessManager();
      const say = (promise) => promise.then(({ exitCode }) => console.error('ran', exitCode), (error) => console.error(error.code));
      await say(run({ commands: [${JSON.stringify(inAShell(one.command))}], processManager }));
      await say(run({ commands: ['true'], processManager }));
      await processManager.dispose();
      await say(run({ commands: [${JSON.stringify(inAShell(two.command))}, 'echo went on >&2'], onError: 'continue', processManager }));
      process.exit(0);`);
    const { by, left, err } = await ends(script, [one], async (child) => {
      child.kill('SIGTERM');
      await two.up();
      child.kill('SIGTERM');
    });
    expect({ by, left, err: err.trim().split('\n'), two: alive(two.pid()) }).toEqual({ by: 0, left: 0, err: ['143', 'ran 0', '143'], two: false });
  }, 30_000);

  test('told to end in its last step, a run is not a success', async () => {
    const [one, two] = [program(200), program(200)];
    const script = (options) => flow(`process.on('SIGTERM', () => {}); await run(${JSON.stringify(options)}).then(() => console.error('success'), (error) => console.error(error.code));`);
    const parallel = await ends(script({ commands: [{ parallel: [inAShell(one.command)] }], onError: 'continue' }), [one], kill('SIGTERM'));
    const fork = await ends(script({ fork: [inAShell(two.command)] }), [two], kill('SIGTERM'));
    expect([parallel.err.trim(), fork.err.trim()]).toEqual(['143', '143']);
  }, 30_000);
});

describe.skipIf(process.platform === 'win32')('other code in the program', () => {
  // As signal-exit does it: it cleans up and raises the signal again, but only when nobody else listens.
  const SIGNAL_EXIT = `const emitter = globalThis[Symbol.for('signal-exit emitter')] = { count: 1 };
    const listener = () => { if (process.listeners('SIGTERM').length === emitter.count) { console.error('cleaned up'); process.off('SIGTERM', listener); process.kill(process.pid, 'SIGTERM'); } };
    process.on('SIGTERM', listener);`;
  test('a library that waits to be the last listener does not keep the program', async () => {
    const one = program(200);
    const script = flow(`${SIGNAL_EXIT} setInterval(() => {}, 1000); await run({ commands: ['true', ${JSON.stringify(inAShell(one.command))}] });`);
    const { by, left, err } = await ends(script, [one], kill('SIGTERM'));
    expect({ by, left, err: err.trim() }).toEqual({ by: 'SIGTERM', left: 0, err: 'cleaned up' });
  }, 30_000);

  test('a pipeline: of a flow built by an older CLI has its time as well', async () => {
    const [one, piped] = [program(200), program(2000)];
    // How such a flow ends its processes: a second signal kills, and it raises the signal when nobody else listens.
    const script = flow(`const { spawn } = await import('node:child_process'); let told = false;
      const child = spawn('/bin/sh', ['-c', ${JSON.stringify(`exec ${piped.command}`)}], { detached: true, stdio: 'ignore' });
      const onSigTerm = () => {
        if (told) { process.kill(-child.pid, 'SIGKILL'); process.off('SIGTERM', onSigTerm); return; }
        told = true; child.kill('SIGTERM');
        child.on('exit', () => { process.off('SIGTERM', onSigTerm); if (process.listenerCount('SIGTERM') === 0) process.kill(process.pid, 'SIGTERM'); });
      };
      process.on('SIGTERM', onSigTerm);
      await run({ commands: ['true', ${JSON.stringify(inAShell(one.command))}] });`);
    const { by, left } = await ends(script, [one, piped], kill('SIGTERM'));
    expect({ by, left, one: one.heard(), piped: piped.heard() }).toEqual({ by: 'SIGTERM', left: 0, one: ['TERM', 'tidy'], piped: ['TERM', 'tidy'] });
  }, 30_000);

  test('an error of a kind the program does not listen to is said', async () => {
    const script = flow(`process.on('unhandledRejection', () => {}); setTimeout(() => { throw new Error('said'); }, 300); await run({ commands: ['true', 'sleep 2'] });`);
    const { by, err } = await ends(script, [], () => {});
    expect(by).toBe(1);
    expect(err).toContain('said');
  }, 30_000);

  test('what the program started itself is not touched', async () => {
    const [one, own] = [program(200), program('ignores')];
    const script = flow(`process.on('SIGTERM', () => {}); const { spawnSync } = await import('node:child_process');
      await run({ commands: ['true'] });
      spawnSync('/bin/sh', ['-c', ${JSON.stringify(`nohup ${own.command} >/dev/null 2>&1 &`)}]);
      await run({ commands: [${JSON.stringify(inAShell(one.command))}] }).catch(() => {}); process.exit(0);`);
    const { by } = await ends(script, [own, one], kill('SIGTERM'));
    expect({ by, own: alive(own.pid()), heard: own.heard() }).toEqual({ by: 0, own: true, heard: [] });
  }, 30_000);
});

test.skipIf(process.platform === 'win32')('the end of a run is not slow because a fork had just ended', async () => {
  const one = program(100);
  const script = flow(`await run({ commands: [{ fork: ['sleep 0.8', ${JSON.stringify(inAShell(one.command))}] }, 'sleep 0.8'] }); process.exit(0);`);
  const { by, ms, left } = await ends(script, [one], () => {});
  expect({ by, left, heard: one.heard() }).toEqual({ by: 0, left: 0, heard: ['TERM', 'tidy'] });
  expect(ms).toBeLessThan(2300);
}, 30_000);

test.skipIf(process.platform === 'win32')('a run below a program that does not end leaves nothing in the temporary folder', async () => {
  const one = program(100);
  const temp = fs.mkdtempSync(path.join(dir, 'temp-'));
  await ends(runs({ commands: [inAShell(one.command)] }), [one], kill('SIGTERM'), { TMPDIR: temp, FNET_RUNS: 'a-mark-of-somebody-above' });
  expect(fs.readdirSync(temp)).toEqual([]);
}, 30_000);

test('a program that cannot be started says so to who started it', async () => {
  const script = flow(`const { spawn } = await import('node:child_process'); const child = spawn('there-is-no-such-program');
    new ProcessManager().track(child); process.on('uncaughtException', (error) => { console.error(error.code); process.exit(7); });`);
  const { by, err } = await ends(script, [], () => {});
  expect({ by, err: err.trim() }).toEqual({ by: 7, err: 'ENOENT' });
}, 30_000);

for (const [how, line] of [['does not answer', 'exec sleep 30'], ['is slow', `sleep 0.7; exec ${Bun.which('ps') ?? 'ps'} "$@"`]]) {
  test.skipIf(process.platform === 'win32' || (how === 'is slow' && !Bun.which('ps')))(`a machine whose ps ${how}: nobody is forgotten`, async () => {
    const bin = fs.mkdtempSync(path.join(dir, 'bin-'));
    fs.writeFileSync(path.join(bin, 'ps'), `#!/bin/sh\n${line}\n`, { mode: 0o755 });
    const one = program(300);
    // Without any answer a program below a shell cannot be found; the command itself can.
    const command = how === 'is slow' ? inAShell(one.command) : one.command;
    const { by, ms, left } = await ends(runs({ commands: [command] }), [one], kill('SIGTERM'), { PATH: `${bin}:${process.env.PATH}` });
    expect({ by, left, last: one.heard().at(-1) }).toEqual({ by: 'SIGTERM', left: 0, last: 'tidy' });
    expect(ms).toBeLessThan(8000);
  }, 30_000);
}
