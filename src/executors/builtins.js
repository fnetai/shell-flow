import { ProcessManager, Run, ShellError, isScopeCancel } from '../core/index.js';
import { processTemplates } from '../utils/index.js';
import executeCommand from './executeCommand.js';

/** Runs a builtin command under the active run and scope (never a detached ProcessManager). */
async function runAlone(command, env, wdir, run, scope) {
  if (run && scope) {
    await executeCommand(command, env, wdir, null, run, scope);
    return;
  }
  const processManager = new ProcessManager();
  try {
    await executeCommand(command, env, wdir, null, new Run(processManager), null);
  } finally {
    await processManager.dispose();
  }
}

/**
 * Executes a sleep command using the shell's sleep command
 */
export async function executeSleep(seconds, env, wdir, context, run = null, scope = null) {
  try {
    scope?.throwIfCancelled();
    const processedSeconds = Number(processTemplates(seconds, context));

    if (Number.isFinite(processedSeconds) && processedSeconds >= 0) {
      const command = `sleep ${processedSeconds}`;
      await runAlone(command, env, wdir, run, scope);
    } else {
      throw new Error(`Invalid sleep duration: ${processedSeconds}. Must be a non-negative number.`);
    }
  } catch (error) {
    if (scope?.isCancelled || isScopeCancel(error)) throw error;
    throw new ShellError(`Sleep operation failed: ${error.message}`, 'sleep', 1);
  }
}

/**
 * Executes an echo command using the shell's echo command
 */
export async function executeEcho(message, env, wdir, context, run = null, scope = null) {
  try {
    scope?.throwIfCancelled();
    const processedMessage = processTemplates(message, context);
    const safeMessage = String(processedMessage).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const command = `echo "${safeMessage}"`;
    await runAlone(command, env, wdir, run, scope);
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
    const processedConfig = processTemplates(config, context);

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

/**
 * Pauses execution and waits for the user to press Enter
 */
export async function executePause(message, env, wdir, context, run = null, scope = null) {
  try {
    scope?.throwIfCancelled();
    let displayMessage;

    if (message === true) {
      displayMessage = 'Press Enter to continue...';
    } else {
      displayMessage = processTemplates(message, context);
    }

    const msg = displayMessage || 'Press Enter to continue...';
    const safeMsg = String(msg).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const command = `echo "${safeMsg}" && read`;

    try {
      await runAlone(command, env, wdir, run, scope);
    } catch (err) {
      // Never enter the readline fallback after cancellation (would hang forever on timeout).
      if (scope?.isCancelled || isScopeCancel(err)) throw err;
      const rlModule = await import('node:readline');
      const rl = rlModule.createInterface({ input: process.stdin, output: process.stdout });
      await new Promise((resolve, reject) => {
        const onAbort = () => {
          rl.close();
          reject(scope.reason);
        };
        scope?.signal?.addEventListener('abort', onAbort, { once: true });
        rl.question(`${msg}\n`, () => {
          scope?.signal?.removeEventListener('abort', onAbort);
          rl.close();
          resolve();
        });
      });
    }
  } catch (error) {
    if (scope?.isCancelled || isScopeCancel(error)) throw error;
    throw new ShellError(`Pause operation failed: ${error.message}`, 'pause', 1);
  }
}
