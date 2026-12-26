import { ProcessManager, Run, ShellError, isScopeCancel } from '../core/index.js';
import executeCommand from './executeCommand.js';
import { readNonTtyLine, refuseWhenNotInteractive } from './stdin-lines.js';

/** Runs a builtin command under the active run and scope (never a detached ProcessManager). */
async function runAlone(command, env, wdir, run, scope, deletedEnvKeys = null) {
  if (run && scope) {
    await executeCommand(command, env, wdir, null, run, scope, deletedEnvKeys);
    return;
  }
  const processManager = new ProcessManager();
  try {
    await executeCommand(command, env, wdir, null, new Run(processManager), null, deletedEnvKeys);
  } finally {
    await processManager.dispose();
  }
}

const MAX_TIMER_MS = 2_147_483_647;

/**
 * Executes a sleep command using a scope-cancellable JS timer on all platforms.
 * Splits durations exceeding 2^31-1 ms (~24.8 days) into chunks to avoid TimeoutOverflowWarning.
 */
export async function executeSleep(seconds, _env, _wdir, context, _run = null, scope = null) {
  try {
    scope?.throwIfCancelled();
    const processedSeconds = Number(seconds);

    if (!Number.isFinite(processedSeconds) || processedSeconds < 0) {
      throw new Error(`Invalid sleep duration: ${processedSeconds}. Must be a non-negative number.`);
    }

    let remaining = processedSeconds * 1000;
    while (remaining > 0) {
      const chunk = Math.min(remaining, MAX_TIMER_MS);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          scope?.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, chunk);
        const onAbort = () => {
          clearTimeout(timer);
          reject(scope.reason);
        };
        if (scope?.signal) {
          if (scope.signal.aborted) {
            onAbort();
            return;
          }
          scope.signal.addEventListener('abort', onAbort, { once: true });
        }
      });
      remaining -= chunk;
    }
  } catch (error) {
    if (scope?.isCancelled || isScopeCancel(error)) throw error;
    throw new ShellError(`Sleep operation failed: ${error.message}`, 'sleep', 1);
  }
}

/**
 * Executes an echo command: shell-executed on POSIX so shell expansions ($USER, $((2+3)))
 * continue working, and written directly to stdout (awaiting completion) on Windows.
 */
export async function executeEcho(message, env, wdir, context, run = null, scope = null, deletedEnvKeys = null) {
  try {
    scope?.throwIfCancelled();
    const processedMessage = message;
    if (process.platform === 'win32') {
      await new Promise((resolve, reject) => {
        process.stdout.write(`${processedMessage}\n`, (err) => (err ? reject(err) : resolve()));
      });
      return;
    }
    const safeMessage = String(processedMessage).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const command = `echo "${safeMessage}"`;
    await runAlone(command, env, wdir, run, scope, deletedEnvKeys);
  } catch (error) {
    if (scope?.isCancelled || isScopeCancel(error)) throw error;
    throw new ShellError(`Echo operation failed: ${error.message}`, 'echo', 1);
  }
}

/**
 * Executes a filemap operation using the @fnet/filemap package.
 * NOTE: @fnet/filemap has no abort signal today; this is the one explicit G6 exception.
 */
export async function executeFilemap(config, _env, wdir, context, scope = null) {
  try {
    scope?.throwIfCancelled();
    const processedConfig = config;

    if (processedConfig === null || typeof processedConfig !== 'object') {
      throw new Error('Filemap config must be an object with { target, sources, ... }');
    }

    if (wdir && !processedConfig.wdir) {
      processedConfig.wdir = wdir;
    }

    const { default: filemap } = await import('@fnet/filemap');
    scope?.throwIfCancelled();
    await filemap(processedConfig);
  } catch (error) {
    if (scope?.isCancelled || isScopeCancel(error)) throw error;
    console.error(`Filemap error: ${error.message}`);
    throw new ShellError(`Filemap operation failed: ${error.message}`, 'filemap', 1);
  }
}

async function pauseWithReadline(msg, scope, run) {
  if (!process.stdin.isTTY) {
    process.stdout.write(`${msg}\n`);
    const line = await readNonTtyLine(scope, run);
    if (line === null) throw new Error('the input ended before Enter was pressed');
    return;
  }
  const rlModule = await import('node:readline');
  const rl = rlModule.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false,
  });
  await new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, arg) => {
      if (settled) return;
      settled = true;
      scope?.signal?.removeEventListener('abort', onAbort);
      rl.removeListener('close', onClose);
      rl.close();
      fn(arg);
    };
    const onAbort = () => done(reject, scope.reason);
    const onClose = () => done(reject, new Error('the input ended before Enter was pressed'));
    scope?.signal?.addEventListener('abort', onAbort, { once: true });
    rl.once('close', onClose);
    rl.question(`${msg}\n`, () => done(resolve));
  });
}

/**
 * Pauses execution and waits for the user to press Enter.
 * - POSIX: runs `echo "..." && { IFS= read -r REPLY || [ -n "$REPLY" ]; }` in the shell
 *   (preserves `$VAR` expansion, leaves the terminal in cooked mode so Ctrl+C sends SIGINT,
 *   leaves remaining stdin lines for later steps, accepts an unfinished final line without `\n`,
 *   and still fails on empty EOF). Never falls back to readline on EOF.
 * - Windows: uses cancellable readline with `terminal: false` so Ctrl+C stays a
 *   console event, and fails cleanly when input closes before Enter.
 */
export async function executePause(message, env, wdir, context, run = null, scope = null, deletedEnvKeys = null, interactive = true) {
  refuseWhenNotInteractive('pause', interactive, scope);
  try {
    scope?.throwIfCancelled();
    let displayMessage;

    if (message === true) {
      displayMessage = 'Press Enter to continue...';
    } else {
      displayMessage = message;
    }

    const msg = displayMessage || 'Press Enter to continue...';
    if (process.platform === 'win32') {
      await pauseWithReadline(msg, scope, run);
      return;
    }

    const safeMsg = String(msg).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const command = `echo "${safeMsg}" && { IFS= read -r REPLY || [ -n "$REPLY" ]; }`;

    try {
      await runAlone(command, env, wdir, run, scope, deletedEnvKeys);
    } catch (err) {
      if (scope?.isCancelled || isScopeCancel(err)) throw err;
      throw new Error('the input ended before Enter was pressed');
    }
  } catch (error) {
    if (scope?.isCancelled || isScopeCancel(error)) throw error;
    throw new ShellError(`Pause operation failed: ${error.message}`, 'pause', 1);
  }
}
