import { spawn } from 'node:child_process';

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
 * Read exactly one line from non-TTY stdin without buffering bytes meant for later
 * questions, `pause:`, or subsequent shell commands. Returns `null` on true EOF.
 * - POSIX: spawns `sh -c 'IFS= read -r line; st=$?; printf "%s" "$line"; exit $st'`
 *   with inherited stdin (preserves leading spaces, backslashes, and a final line
 *   without a trailing newline).
 * - Windows: reuses one shared line reader across `prompt::` and `pause:`.
 */
export async function readNonTtyLine(scope = null) {
  if (scope?.signal?.aborted) throw scope.reason;

  if (process.platform === 'win32') {
    if (!winReader) winReader = new SharedLineReader(process.stdin);
    return winReader.nextLine(scope);
  }

  return new Promise((resolve, reject) => {
    const child = spawn(
      'sh',
      ['-c', 'IFS= read -r line; st=$?; printf "%s" "$line"; exit $st'],
      { stdio: ['inherit', 'pipe', 'inherit'] }
    );
    const chunks = [];
    let settled = false;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      scope?.signal?.removeEventListener('abort', onAbort);
      fn(arg);
    };
    const onAbort = () => {
      try { child.kill('SIGTERM'); } catch {}
      finish(reject, scope.reason);
    };
    scope?.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.once('error', (err) => finish(reject, err));
    child.once('close', (code) => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (code !== 0 && text.length === 0) {
        finish(resolve, null);
        return;
      }
      finish(resolve, text.endsWith('\r') ? text.slice(0, -1) : text);
    });
  });
}
