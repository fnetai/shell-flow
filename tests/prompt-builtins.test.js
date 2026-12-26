import { describe, test, expect } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const PROMPT_BUILTINS = path.join(ROOT, 'src', 'executors', 'prompt-builtins.js');
const SHELL_FLOW_INDEX = path.join(ROOT, 'src', 'index.js');
const HAS_PYTHON = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0;

function runPipe(code, stdin) {
  return spawnSync('bun', ['-e', code], {
    cwd: ROOT,
    input: stdin,
    encoding: 'utf8',
    timeout: 5_000,
  });
}

function runPty(jsCode, inputs) {
  const py = `
import fcntl, json, os, pty, select, subprocess, sys, termios, time
master, slave = pty.openpty()
def setup_ctty():
    os.setsid()
    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
proc = subprocess.Popen(["bun", "-e", sys.argv[1]], stdin=slave, stdout=slave, stderr=slave, preexec_fn=setup_ctty)
os.close(slave)
steps = json.loads(sys.argv[2])
buf = b""
idx = 0
start = time.time()
next_at = start + 0.35
deadline = start + 6.0
while time.time() < deadline:
    r, _, _ = select.select([master], [], [], 0.05)
    if r:
        try:
            chunk = os.read(master, 4096)
            if not chunk: break
            buf += chunk
        except OSError:
            break
    if idx < len(steps) and time.time() >= next_at:
        data, delay = steps[idx]
        try:
            os.write(master, data.encode("latin1"))
        except OSError:
            pass
        idx += 1
        next_at = time.time() + delay
    if proc.poll() is not None:
        while True:
            r2, _, _ = select.select([master], [], [], 0.05)
            if not r2: break
            try:
                c = os.read(master, 4096)
                if not c: break
                buf += c
            except OSError:
                break
        break
os.close(master)
if proc.poll() is None:
    proc.kill(); proc.wait()
    print("TIMEOUT")
    sys.exit(99)
print(f"RC={proc.returncode}")
print(buf.decode("utf-8", "replace"))
`;
  return spawnSync('python3', ['-c', py, jsCode, JSON.stringify(inputs)], {
    cwd: ROOT,
    env: { ...process.env, TERM: 'xterm-256color' },
    encoding: 'utf8',
    timeout: 12_000,
  });
}

function isPidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === 'EPERM';
  }
}

describe('shell-flow prompt:: Ctrl+C, line editing, and pipe reading', () => {
  test('prompt::confirm fails cleanly with code 1 on empty pipe (EOF)', () => {
    const r = runPipe(
      `import { executePromptConfirm } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       try {
         await executePromptConfirm('Go?', 'ok', {}, ctx);
         console.log('\\n__JSON__:UNEXPECTED_OK');
       } catch (e) {
         console.log('\\n__JSON__:' + JSON.stringify({ code: e.code, command: e.command, message: e.message }));
       }`,
      ''
    );
    if (r.status !== 0) throw new Error(`r.status=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout.split('__JSON__:').pop().trim());
    expect(out.code).toBe(1);
    expect(out.command).toBe('prompt::confirm');
    expect(out.message).toContain('the input ended before an answer was given');
  });

  test('prompt::text fails cleanly with code 1 on empty pipe (EOF)', () => {
    const r = runPipe(
      `import { executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       try {
         await executePromptText({ message: 'Who?', default: 'anon' }, 'who', {}, ctx);
         console.log('\\n__JSON__:UNEXPECTED_OK');
       } catch (e) {
         console.log('\\n__JSON__:' + JSON.stringify({ code: e.code, command: e.command, message: e.message }));
       }`,
      ''
    );
    if (r.status !== 0) throw new Error(`r.status=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout.split('__JSON__:').pop().trim());
    expect(out.code).toBe(1);
    expect(out.command).toBe('prompt::text');
    expect(out.message).toContain('the input ended before an answer was given');
  });

  test('three questions from one pipe preserve every line', () => {
    const r = runPipe(
      `import { executePromptText, executePromptConfirm } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       await executePromptText('A?', 'a', {}, ctx);
       await executePromptText('B?', 'b', {}, ctx);
       await executePromptConfirm('C?', 'c', {}, ctx);
       console.log('\\n__JSON__:' + JSON.stringify(ctx));`,
      'one\ntwo\ny\n'
    );
    if (r.status !== 0) throw new Error(`r.status=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout.split('__JSON__:').pop().trim())).toEqual({ a: 'one', b: 'two', c: true });
  });

  test('last line without trailing newline preserves leading spaces and backslashes', () => {
    const r = runPipe(
      `import { executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       await executePromptText('A?', 'a', {}, ctx);
       console.log('\\n__JSON__:' + JSON.stringify(ctx));`,
      '  a\\b'
    );
    if (r.status !== 0) throw new Error(`r.status=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout.split('__JSON__:').pop().trim())).toEqual({ a: '  a\\b' });
  });

  test('empty line in pipe uses default value without treating as EOF', () => {
    const r = runPipe(
      `import { executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       await executePromptText({ message: 'Who?', default: 'anon' }, 'who', {}, ctx);
       console.log('\\n__JSON__:' + JSON.stringify(ctx));`,
      '\n'
    );
    if (r.status !== 0) throw new Error(`r.status=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout.split('__JSON__:').pop().trim())).toEqual({ who: 'anon' });
  });

  test('prompt::confirm object without default stores false on empty answer, keeps defaults and y/n', () => {
    const r = runPipe(
      `import { executePromptConfirm } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       await executePromptConfirm({ message: 'A?' }, 'a', {}, ctx);
       await executePromptConfirm({ message: 'B?', default: true }, 'b', {}, ctx);
       await executePromptConfirm({ message: 'C?', default: false }, 'c', {}, ctx);
       await executePromptConfirm({ message: 'D?' }, 'd', {}, ctx);
       await executePromptConfirm({ message: 'E?' }, 'e', {}, ctx);
       console.log('\\n__JSON__:' + JSON.stringify(ctx));`,
      '\n\n\ny\nn\n'
    );
    if (r.status !== 0) throw new Error(`r.status=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout.split('__JSON__:').pop().trim())).toEqual({
      a: false,
      b: true,
      c: false,
      d: true,
      e: false,
    });
    expect(r.stdout).toContain('A? (y/n) ');
    expect(r.stdout).toContain('B? (Y/n) ');
    expect(r.stdout).toContain('C? (y/N) ');
  });

  test('prompt::text with default: null treats null as no default (no (null) hint, empty answer is "")', () => {
    const r = runPipe(
      `import { executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       await executePromptText({ message: 'Who?', default: null }, 'who', {}, ctx);
       console.log('\\n__JSON__:' + JSON.stringify(ctx));`,
      '\n'
    );
    if (r.status !== 0) throw new Error(`r.status=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Who? ');
    expect(r.stdout).not.toContain('(null)');
    expect(JSON.parse(r.stdout.split('__JSON__:').pop().trim())).toEqual({ who: '' });
  });

  test.skipIf(process.platform === 'win32')('pause: accepts an unfinished final line and still fails on empty EOF', () => {
    const rOk = runPipe(
      `import sf from ${JSON.stringify(SHELL_FLOW_INDEX)};
       await sf({ commands: [{ pause: 'Wait...' }] });
       console.log('__OK__');`,
      'ok'
    );
    expect(rOk.status, rOk.stderr).toBe(0);
    expect(rOk.stdout).toContain('__OK__');

    const rWs = runPipe(
      `import sf from ${JSON.stringify(SHELL_FLOW_INDEX)};
       await sf({ commands: [{ pause: 'Wait...' }] });
       console.log('__OK__');`,
      '   '
    );
    expect(rWs.status, rWs.stderr).toBe(0);
    expect(rWs.stdout).toContain('__OK__');

    const rEof = runPipe(
      `import sf from ${JSON.stringify(SHELL_FLOW_INDEX)};
       const res = await sf({ commands: [{ pause: 'Wait...' }] });
       console.log('__JSON__:' + JSON.stringify({ exitCode: res.exitCode, error: res.error }));`,
      ''
    );
    expect(rEof.status, rEof.stderr).toBe(1);
    const res = JSON.parse(rEof.stdout.split('__JSON__:').pop().trim());
    expect(res.exitCode).toBe(1);
    expect(res.error.code).toBe(1);
    expect(res.error.command).toBe('pause');
    expect(res.error.message).toContain('the input ended before Enter was pressed');
  });

  test.skipIf(process.platform === 'win32')('a question followed by cat from one pipe leaves remaining stdin intact', () => {
    const r = runPipe(
      `import { executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
       import { spawnSync } from 'node:child_process';
       const ctx = {};
       await executePromptText('Who?', 'who', {}, ctx);
       const rest = spawnSync('cat', [], { stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8' });
       console.log('\\n__JSON__:' + JSON.stringify({ who: ctx.who, rest: rest.stdout }));`,
      'Ada\nhello-after\n'
    );
    if (r.status !== 0) throw new Error(`r.status=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout.split('__JSON__:').pop().trim())).toEqual({
      who: 'Ada',
      rest: 'hello-after\n',
    });
  });

  test.skipIf(!HAS_PYTHON || process.platform === 'win32')('arrow editing in a PTY (abc, Left, X, Enter -> abXc)', () => {
    const r = runPty(
      `import { executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       await executePromptText('Text?', 't', {}, ctx);
       console.log('\\n__JSON__:' + JSON.stringify(ctx));`,
      [['abc', 0.15], ['\x1b[D', 0.15], ['X\r', 0.2]]
    );
    if (r.status !== 0) {
      throw new Error(`PTY arrow edit failed:\n${r.stdout}\n${r.stderr}`);
    }
    expect(JSON.parse(r.stdout.split('__JSON__:').pop().trim().split(/\r?\n/)[0])).toEqual({ t: 'abXc' });
  }, 15_000);

  test.skipIf(!HAS_PYTHON || process.platform === 'win32')('Ctrl+D in a PTY fails cleanly with code 1 (the input ended)', () => {
    const r = runPty(
      `import { executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       try {
         await executePromptText('Text?', 't', {}, ctx);
         console.log('\\n__JSON__:UNEXPECTED');
       } catch (e) {
         console.log('\\n__JSON__:' + JSON.stringify({ code: e.code, message: e.message }));
       }`,
      [['\x04', 0.2]]
    );
    if (r.status !== 0) {
      throw new Error(`PTY Ctrl+D failed:\n${r.stdout}\n${r.stderr}`);
    }
    const out = JSON.parse(r.stdout.split('__JSON__:').pop().trim().split(/\r?\n/)[0]);
    expect(out.code).toBe(1);
    expect(out.message).toContain('the input ended before an answer was given');
  }, 15_000);

  test.skipIf(!HAS_PYTHON || process.platform === 'win32')('Ctrl+C in a PTY through a full shell-flow run with a background step leaves nothing alive', async () => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sf-prompt-ctrlc-')));
    const pidFile = path.join(tmp, 'bg.pid');
    try {
      const r = runPty(
        `import sf from ${JSON.stringify(SHELL_FLOW_INDEX)};
         await sf({
           parallel: [
             { command: ${JSON.stringify(`sh -c 'echo $$ > "${pidFile}"; sleep 30'`)} },
             { 'prompt::text::a': 'A?' },
           ]
         });`,
        [['\x03', 0.4]]
      );
      if (r.status !== 0) {
        throw new Error(`PTY Ctrl+C flow failed:\n${r.stdout}\n${r.stderr}`);
      }
      const rcLine = r.stdout.split('\n').find((l) => l.startsWith('RC='));
      const rc = Number.parseInt(rcLine.slice(3), 10);
      expect(rc === -2 || rc === 130).toBe(true);
      if (fs.existsSync(pidFile)) {
        const bgPid = Number.parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
        const deadline = Date.now() + 3_000;
        while (Date.now() < deadline && isPidAlive(bgPid)) {
          await new Promise((res) => setTimeout(res, 25));
        }
        expect(isPidAlive(bgPid)).toBe(false);
      }
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  }, 20_000);

  test.skipIf(process.platform === 'win32')('SIGINT and SIGTERM to a flow waiting on a piped prompt::text leave no child alive', async () => {
    const py = `
import os, signal, subprocess, sys, time
def kids(p):
    out = subprocess.run(["ps", "-axo", "pid,ppid"], capture_output=True, text=True).stdout.splitlines()[1:]
    rows = [l.split() for l in out if len(l.split()) == 2]
    res, todo = [], [str(p)]
    while todo:
        q = todo.pop()
        for pid, ppid in rows:
            if ppid == q:
                res.append(int(pid)); todo.append(pid)
    return res
def alive(p):
    try: os.kill(p, 0); return True
    except OSError: return False
sig = signal.SIGINT if sys.argv[2] == "SIGINT" else signal.SIGTERM
code = f'import sf from "{sys.argv[1]}"; await sf({{ commands: [{{ "prompt::text::a": "A?" }}, "echo after"] }});'
p = subprocess.Popen(["bun", "-e", code], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
deadline = time.time() + 4.0
tracked = []
while time.time() < deadline:
    tracked = kids(p.pid)
    if tracked: break
    time.sleep(0.05)
assert tracked, "expected prompt read child to be running"
time.sleep(0.15)
p.send_signal(sig)
p.wait(timeout=8)
left_deadline = time.time() + 3.0
while time.time() < left_deadline:
    left = [x for x in tracked if alive(x)]
    if not left: break
    time.sleep(0.05)
left = [x for x in tracked if alive(x)]
out = p.stdout.read().decode("utf-8", "replace")
p.stdin.close()
assert not left, f"{sys.argv[2]} left children alive: {left}; out={out!r}"
`;
    for (const sigName of ['SIGINT', 'SIGTERM']) {
      const r = spawnSync('python3', ['-c', py, SHELL_FLOW_INDEX, sigName], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 15_000,
      });
      if (r.status !== 0) {
        throw new Error(`${sigName} piped prompt test failed:\n${r.stdout}\n${r.stderr}`);
      }
    }
  }, 30_000);

  test.skipIf(process.platform === 'win32')('SIGINT and SIGTERM inside parallel: with a piped prompt::text leave no child alive and print no question failure', async () => {
    const py = `
import os, signal, subprocess, sys, time
def kids(p):
    out = subprocess.run(["ps", "-axo", "pid,ppid"], capture_output=True, text=True).stdout.splitlines()[1:]
    rows = [l.split() for l in out if len(l.split()) == 2]
    res, todo = [], [str(p)]
    while todo:
        q = todo.pop()
        for pid, ppid in rows:
            if ppid == q:
                res.append(int(pid)); todo.append(pid)
    return res
def alive(p):
    try: os.kill(p, 0); return True
    except OSError: return False
sig = signal.SIGINT if sys.argv[2] == "SIGINT" else signal.SIGTERM
code = f'import sf from "{sys.argv[1]}"; await sf({{ commands: [{{ parallel: ["sleep 31", {{ "prompt::text::a": "A?" }}] }}, "echo after"] }});'
p = subprocess.Popen(["bun", "-e", code], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
deadline = time.time() + 4.0
tracked = []
while time.time() < deadline:
    tracked = kids(p.pid)
    if len(tracked) >= 2: break
    time.sleep(0.05)
assert len(tracked) >= 2, f"expected parallel children, got {tracked}"
time.sleep(0.15)
p.send_signal(sig)
p.wait(timeout=8)
left_deadline = time.time() + 3.0
while time.time() < left_deadline:
    left = [x for x in tracked if alive(x)]
    if not left: break
    time.sleep(0.05)
left = [x for x in tracked if alive(x)]
out = p.stdout.read().decode("utf-8", "replace")
p.stdin.close()
assert not left, f"{sys.argv[2]} parallel left children alive: {left}; out={out!r}"
assert "the input ended" not in out, f"unexpected question EOF error: {out!r}"
assert "prompt::text failed" not in out, f"unexpected question failure line: {out!r}"
`;
    for (const sigName of ['SIGINT', 'SIGTERM']) {
      const r = spawnSync('python3', ['-c', py, SHELL_FLOW_INDEX, sigName], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 15_000,
      });
      if (r.status !== 0) {
        throw new Error(`${sigName} parallel piped prompt test failed:\n${r.stdout}\n${r.stderr}`);
      }
    }
  }, 30_000);

  test('interactive: false rejects prompt::confirm, prompt::text, and pause: with PROMPT_NOT_ASKED across all onError modes without touching stdin, stdout, or process.exitCode', () => {
    const cases = [
      { label: 'prompt::confirm', step: { 'prompt::confirm::ok': 'Proceed?' }, command: 'prompt::confirm' },
      { label: 'prompt::shorthand', step: { 'prompt::ok': 'Proceed?' }, command: 'prompt::confirm' },
      { label: 'prompt::text', step: { 'prompt::text::name': 'Name?' }, command: 'prompt::text' },
      { label: 'pause', step: { pause: 'Press Enter...' }, command: 'pause' },
      { label: 'pipe::prompt::text', step: { 'pipe::p': ['echo ignored', 'prompt::text::name'] }, command: 'prompt::text' },
    ];
    for (const c of cases) {
      for (const onError of [undefined, 'stop', 'continue', 'throw']) {
        const opts = onError === undefined
          ? { interactive: false, commands: [c.step] }
          : { interactive: false, onError, commands: [c.step] };
        const label = `${c.label} (onError=${onError ?? 'default'})`;
        const r = runPipe(
          `import sf from ${JSON.stringify(SHELL_FLOW_INDEX)};
           import { spawnSync } from 'node:child_process';
           try {
             await sf(${JSON.stringify(opts)});
             console.log('__JSON__:UNEXPECTED_OK');
           } catch (e) {
             const rest = spawnSync('cat', [], { stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8' });
             console.log('__JSON__:' + JSON.stringify({ name: e.name, code: e.code, command: e.command, message: e.message, procExit: process.exitCode ?? 0, rest: rest.stdout }));
           }`,
          'still-here\n'
        );
        expect(r.status, `${label}: ${r.stderr}`).toBe(0);
        const beforeJson = r.stdout.split('__JSON__:')[0];
        expect(beforeJson, `${label} should not write prompt to stdout`).not.toContain('Proceed?');
        expect(beforeJson, `${label} should not write prompt to stdout`).not.toContain('Name?');
        expect(beforeJson, `${label} should not write prompt to stdout`).not.toContain('Press Enter...');
        const out = JSON.parse(r.stdout.split('__JSON__:').pop().trim());
        expect(out.name, label).toBe('ShellError');
        expect(out.code, label).toBe('PROMPT_NOT_ASKED');
        expect(out.command, label).toBe(c.command);
        expect(out.message, label).toBe(`Cannot ask '${c.command}' in a non-interactive mode; run the flow in a terminal.`);
        expect(out.procExit, label).toBe(0);
        expect(out.rest, label).toBe('still-here\n');
      }
    }
  });

  test('interactive: false rejects through parallel: (onError: continue) and top-level timeout', () => {
    const rParallel = runPipe(
      `import sf from ${JSON.stringify(SHELL_FLOW_INDEX)};
       try {
         await sf({
           interactive: false,
           onError: 'continue',
           parallel: [
             'true',
             { 'prompt::text::name': 'Name?' },
           ],
         });
         console.log('__JSON__:UNEXPECTED_OK');
       } catch (e) {
         console.log('__JSON__:' + JSON.stringify({ name: e.name, code: e.code, command: e.command, procExit: process.exitCode ?? 0 }));
       }`,
      'unused\n'
    );
    expect(rParallel.status, rParallel.stderr).toBe(0);
    expect(JSON.parse(rParallel.stdout.split('__JSON__:').pop().trim())).toEqual({
      name: 'ShellError',
      code: 'PROMPT_NOT_ASKED',
      command: 'prompt::text',
      procExit: 0,
    });

    const rTimeout = runPipe(
      `import sf from ${JSON.stringify(SHELL_FLOW_INDEX)};
       try {
         await sf({
           interactive: false,
           timeout: 5,
           commands: [{ pause: 'Wait...' }],
         });
         console.log('__JSON__:UNEXPECTED_OK');
       } catch (e) {
         console.log('__JSON__:' + JSON.stringify({ name: e.name, code: e.code, command: e.command, procExit: process.exitCode ?? 0 }));
       }`,
      'unused\n'
    );
    expect(rTimeout.status, rTimeout.stderr).toBe(0);
    expect(JSON.parse(rTimeout.stdout.split('__JSON__:').pop().trim())).toEqual({
      name: 'ShellError',
      code: 'PROMPT_NOT_ASKED',
      command: 'pause',
      procExit: 0,
    });
  });

  test('interactive: false in a nested fork: records PROMPT_NOT_ASKED like any other fork failure', () => {
    const r = runPipe(
      `import sf from ${JSON.stringify(SHELL_FLOW_INDEX)};
       const res = await sf({
         interactive: false,
         commands: [
           { fork: [{ 'prompt::text::name': 'Name?' }] },
           'sleep 0.3 && echo after',
         ],
       });
       console.log('__JSON__:' + JSON.stringify({ exitCode: res.exitCode, procExit: process.exitCode ?? 0, error: res.error, errors: res.errors }));`,
      'unused\n'
    );
    expect(r.status, r.stderr).toBe(1);
    const beforeJson = r.stdout.split('__JSON__:')[0];
    expect(beforeJson).toContain('after');
    expect(beforeJson).not.toContain('Name?');
    const out = JSON.parse(r.stdout.split('__JSON__:').pop().trim());
    expect(out.exitCode).toBe(1);
    expect(out.procExit).toBe(1);
    expect(out.error.code).toBe('PROMPT_NOT_ASKED');
    expect(out.error.command).toBe('prompt::text');
    expect(out.error.message).toBe("Cannot ask 'prompt::text' in a non-interactive mode; run the flow in a terminal.");
    expect(out.errors.map((e) => e.code)).toEqual(['PROMPT_NOT_ASKED']);
  });

  test('cancelled scope still wins over interactive: false', () => {
    const r = runPipe(
      `import { executePromptConfirm, executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
       import { executePause } from ${JSON.stringify(path.join(ROOT, 'src', 'executors', 'builtins.js'))};
       import { Scope, makeScopeCancel } from ${JSON.stringify(path.join(ROOT, 'src', 'core', 'index.js'))};
       const scope = new Scope();
       const reason = makeScopeCancel('stopped early');
       await scope.stop(reason);
       const caught = [];
       for (const fn of [
         () => executePromptConfirm('Go?', 'ok', {}, {}, scope, null, false),
         () => executePromptText('Name?', 'name', {}, {}, scope, null, false),
         () => executePause('Wait...', {}, ${JSON.stringify(ROOT)}, {}, null, scope, null, false),
       ]) {
         try {
           await fn();
           caught.push('UNEXPECTED_OK');
         } catch (e) {
           caught.push({ same: e === reason, message: e.message, code: e.code ?? null });
         }
       }
       console.log('__JSON__:' + JSON.stringify(caught));`,
      'unused\n'
    );
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout.split('__JSON__:').pop().trim())).toEqual([
      { same: true, message: 'stopped early', code: null },
      { same: true, message: 'stopped early', code: null },
      { same: true, message: 'stopped early', code: null },
    ]);
  });

  test.skipIf(process.platform === 'win32')('without interactive, a reading child ended by a signal still fails with code 1 and wrapped message', () => {
    const jsCode = `
import { executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
import { executePause } from ${JSON.stringify(path.join(ROOT, 'src', 'executors', 'builtins.js'))};
const results = {};
try {
  await executePromptText('Name?', 'name', {}, {});
  results.text = 'UNEXPECTED_OK';
} catch (e) {
  results.text = { code: e.code, command: e.command, message: e.message };
}
try {
  await executePause('Wait...', {}, process.cwd(), {});
  results.pause = 'UNEXPECTED_OK';
} catch (e) {
  results.pause = { code: e.code, command: e.command, message: e.message };
}
console.log('\\n__JSON__:' + JSON.stringify(results));
`;
    const py = `
import os, signal, subprocess, sys, time
def kids(p):
    out = subprocess.run(["ps", "-axo", "pid,ppid"], capture_output=True, text=True).stdout.splitlines()[1:]
    rows = [l.split() for l in out if len(l.split()) == 2]
    res, todo = [], [str(p)]
    while todo:
        q = todo.pop()
        for pid, ppid in rows:
            if ppid == q:
                res.append(int(pid)); todo.append(pid)
    return res
p = subprocess.Popen(["bun", "-e", sys.argv[1]], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
for label in ("text", "pause"):
    deadline = time.time() + 4.0
    child = None
    while time.time() < deadline:
        c = kids(p.pid)
        if c:
            child = c[-1]
            break
        time.sleep(0.03)
    if child is None:
        p.kill()
        out, _ = p.communicate(timeout=5)
        sys.stderr.write(f"no reading child for {label}; out={out.decode('utf-8', 'replace')!r}\\n")
        sys.exit(2)
    time.sleep(0.05)
    os.kill(child, signal.SIGTERM)
    if label == "text":
        gone = time.time() + 3.0
        while time.time() < gone and child in kids(p.pid):
            time.sleep(0.03)
        time.sleep(0.1)
out, _ = p.communicate(timeout=8)
p.stdin.close()
sys.stdout.write(out.decode("utf-8", "replace"))
`;
    const r = spawnSync('python3', ['-c', py, jsCode], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 15_000,
    });
    if (r.status !== 0) {
      throw new Error(`signal wrap test failed (status=${r.status}):\n${r.stdout}\n${r.stderr}`);
    }
    const out = JSON.parse(r.stdout.split('__JSON__:').pop().trim());
    expect(out.text.code).toBe(1);
    expect(out.text.command).toBe('prompt::text');
    expect(out.text.message).toContain('prompt::text failed:');
    expect(out.pause.code).toBe(1);
    expect(out.pause.command).toBe('pause');
    expect(out.pause.message).toContain('Pause operation failed:');
  }, 20_000);

  test('interactive: true and omitted preserve normal piped prompt behavior', () => {
    const r = runPipe(
      `import sf from ${JSON.stringify(SHELL_FLOW_INDEX)};
       const a = await sf({ commands: [{ 'prompt::text::who': 'Who?' }] });
       const b = await sf({ interactive: true, commands: [{ 'prompt::confirm::ok': 'Ok?' }] });
       console.log('\\n__JSON__:' + JSON.stringify({ a: a.$, b: b.$ }));`,
      'Ada\ny\n'
    );
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout.split('__JSON__:').pop().trim());
    expect(out).toEqual({ a: { who: 'Ada' }, b: { ok: true } });
  });
});
