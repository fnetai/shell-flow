import { ProcessManager, Run, ShellError, isScopeCancel } from '../core/index.js';
import executeCommand from './executeCommand.js';

let winReader = null;

class SharedLineReader {
  constructor(stream) {
    this.decoder = new TextDecoder('utf-8');
    this.buf = '';
    this.lines = [];
    this.waiters = [];
    this.ended = Boolean(stream.readableEnded || stream.destroyed);
    this.error = null;
    if (!this.ended) {
      stream.on('data', (chunk) => {
        this.buf += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
        this._drain();
      });
      const finish = () => {
        if (this.ended) return;
        this.ended = true;
        this.buf += this.decoder.decode();
        this._drain();
        if (this.buf.length > 0) {
          const tail = this.buf.endsWith('\r') ? this.buf.slice(0, -1) : this.buf;
          this.buf = '';
          this._push(tail);
        }
        while (this.waiters.length > 0) this.waiters.shift().resolve(null);
      };
      stream.once('end', finish);
      stream.once('close', finish);
      stream.once('error', (err) => {
        this.error = err;
        this.ended = true;
        while (this.waiters.length > 0) this.waiters.shift().reject(err);
      });
    }
  }

  _drain() {
    let idx;
    while ((idx = this.buf.indexOf('\n')) !== -1) {
      let line = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      this._push(line);
    }
  }

  _push(line) {
    if (this.waiters.length > 0) this.waiters.shift().resolve(line);
    else this.lines.push(line);
  }

  nextLine(scope) {
    if (scope?.signal?.aborted) return Promise.reject(scope.reason);
    if (this.lines.length > 0) return Promise.resolve(this.lines.shift());
    if (this.error) return Promise.reject(this.error);
    if (this.ended) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject };
      const onAbort = () => {
        const idx = this.waiters.indexOf(entry);
        if (idx !== -1) this.waiters.splice(idx, 1);
        reject(scope.reason);
      };
      entry.resolve = (val) => {
        scope?.signal?.removeEventListener('abort', onAbort);
        resolve(val);
      };
      entry.reject = (err) => {
        scope?.signal?.removeEventListener('abort', onAbort);
        reject(err);
      };
      scope?.signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(entry);
    });
  }
}

/**
 * Refuses `prompt::` or `pause:` before reading stdin or writing to stdout when `interactive === false`.
 * A cancelled scope still wins so cancellation is never reported as `PROMPT_NOT_ASKED`.
 */
export function refuseWhenNotInteractive(op, interactive, scope = null) {
  if (interactive !== false) return;
  scope?.throwIfCancelled();
  throw new ShellError(
    `Cannot ask '${op}' in a non-interactive mode; run the flow in a terminal.`,
    op,
    'PROMPT_NOT_ASKED'
  );
}

/**
 * Read exactly one line from non-TTY stdin without buffering bytes meant for later
 * questions, `pause:`, or subsequent shell commands. Returns `null` on true EOF.
 * - POSIX: runs `IFS= read -r line; st=$?; printf "%s" "$line"; exit $st` through
 *   `executeCommand` with inherited stdin/stderr and captured stdout so the child
 *   carries the tree mark, is tracked by `scope`/`run`, and waits on `run.mayGoOn`.
 *   A child ended by a signal is never reported as EOF.
 * - Windows: reuses one shared line reader across `prompt::` and `pause:`.
 */
export async function readNonTtyLine(scope = null, run = null) {
  if (scope?.signal?.aborted) throw scope.reason;

  if (process.platform === 'win32') {
    if (!winReader) winReader = new SharedLineReader(process.stdin);
    return winReader.nextLine(scope);
  }

  const activeRun = run ?? new Run(new ProcessManager());
  const captureParent = { items: [], stdoutOnly: true };
  let commandErr = null;
  try {
    await executeCommand(
      'IFS= read -r line; st=$?; printf "%s" "$line"; exit $st',
      {},
      null,
      captureParent,
      activeRun,
      scope
    );
  } catch (err) {
    if (scope?.isCancelled || isScopeCancel(err)) throw scope?.reason ?? err;
    commandErr = err;
  }

  const item = captureParent.items[0];
  if (!item) {
    throw commandErr ?? new ShellError('Reading input failed', 'read', 1);
  }
  if (captureParent.lastSignal) {
    throw commandErr ?? new ShellError(`Process ended by signal ${captureParent.lastSignal}`, 'read', 128);
  }
  const text = item.stdout;
  if (item.code !== 0 && text.length === 0) {
    return null;
  }
  return text.endsWith('\r') ? text.slice(0, -1) : text;
}
