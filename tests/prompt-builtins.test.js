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
});
