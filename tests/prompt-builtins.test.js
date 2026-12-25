import { describe, test, expect } from 'bun:test';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const PROMPT_BUILTINS = path.join(ROOT, 'src', 'executors', 'prompt-builtins.js');
const HAS_PYTHON = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0;

function runPipe(code, stdin) {
  return spawnSync('bun', ['-e', code], {
    cwd: ROOT,
    input: stdin,
    encoding: 'utf8',
    timeout: 5_000,
  });
}

function runPty(jsCode, inputBytes) {
  const py = `
import fcntl, os, pty, select, subprocess, sys, termios, time, signal
master, slave = pty.openpty()
def setup_ctty():
    os.setsid()
    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
proc = subprocess.Popen(["bun", "-e", sys.argv[1]], stdin=slave, stdout=slave, stderr=slave, preexec_fn=setup_ctty)
os.close(slave)
buf = b""
sent = False
start = time.time()
deadline = start + 5.0
while time.time() < deadline:
    r, _, _ = select.select([master], [], [], 0.05)
    if r:
        try:
            chunk = os.read(master, 4096)
            if not chunk: break
            buf += chunk
        except OSError:
            break
    if not sent and (b"?" in buf or b":" in buf or time.time() - start > 0.4):
        try:
            os.write(master, sys.argv[2].encode("latin1"))
        except OSError:
            pass
        sent = True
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
rc = proc.returncode
print(f"RC={rc}")
print(buf.decode("utf-8", "replace"))
`;
  return spawnSync('python3', ['-c', py, jsCode, inputBytes], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 10_000,
  });
}

describe('shell-flow prompt:: Ctrl+C and EOF handling', () => {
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
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout.split('__JSON__:').pop().trim());
    expect(out.code).toBe(1);
    expect(out.command).toBe('prompt::text');
    expect(out.message).toContain('the input ended before an answer was given');
  });

  test('prompt::confirm and prompt::text accept piped answers (including default and abort)', () => {
    const c = runPipe(
      `import { executePromptConfirm } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       await executePromptConfirm('Go?', 'ok', {}, ctx);
       console.log('\\n__JSON__:' + JSON.stringify(ctx));`,
      'yes\n'
    );
    expect(c.status).toBe(0);
    expect(JSON.parse(c.stdout.split('__JSON__:').pop().trim())).toEqual({ ok: true });

    const t = runPipe(
      `import { executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       await executePromptText({ message: 'Who?', default: 'anon' }, 'who', {}, ctx);
       console.log('\\n__JSON__:' + JSON.stringify(ctx));`,
      'Ada\n'
    );
    expect(t.status).toBe(0);
    expect(JSON.parse(t.stdout.split('__JSON__:').pop().trim())).toEqual({ who: 'Ada' });

    const d = runPipe(
      `import { executePromptText } from ${JSON.stringify(PROMPT_BUILTINS)};
       const ctx = {};
       await executePromptText({ message: 'Who?', default: 'anon' }, 'who', {}, ctx);
       console.log('\\n__JSON__:' + JSON.stringify(ctx));`,
      '\n'
    );
    expect(d.status).toBe(0);
    expect(JSON.parse(d.stdout.split('__JSON__:').pop().trim())).toEqual({ who: 'anon' });
  });

  test.skipIf(!HAS_PYTHON || process.platform === 'win32')('prompt::confirm and prompt::text end on Ctrl+C in a real PTY (SIGINT / 130)', () => {
    for (const [fn, call] of [
      ['executePromptConfirm', `await executePromptConfirm('Go?', 'ok', {}, ctx);`],
      ['executePromptText', `await executePromptText('Who?', 'who', {}, ctx);`],
    ]) {
      const r = runPty(
        `import { ${fn} } from ${JSON.stringify(PROMPT_BUILTINS)};
         const ctx = {};
         try {
           ${call}
           console.log('UNEXPECTED_OK');
         } catch (e) {
           process.exit(e.code ?? 1);
         }`,
        '\x03'
      );
      if (r.status !== 0) {
        throw new Error(`PTY ${fn} failed (status=${r.status}):\nstdout=${r.stdout}\nstderr=${r.stderr}`);
      }
      const rcLine = r.stdout.split('\n').find((l) => l.startsWith('RC='));
      const rc = Number.parseInt(rcLine.slice(3), 10);
      // Killed by SIGINT (-2 in Python) or exited with 130
      expect(rc === -2 || rc === 130).toBe(true);
    }
  }, 20_000);
});
