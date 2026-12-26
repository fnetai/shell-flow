import { createInterface } from 'node:readline';
import { ShellError, isScopeCancel } from '../core/index.js';
import { readNonTtyLine, refuseWhenNotInteractive } from './stdin-lines.js';

function createRL() {
  return createInterface({ input: process.stdin, output: process.stdout });
}

async function askQuestion(prompt, transform, scope, run) {
  if (scope?.signal?.aborted) {
    throw scope.reason;
  }

  // Non-TTY stdin: read exactly one line via `executeCommand` (inherited stdin/stderr,
  // tracked under `scope`/`run`) on POSIX, or the shared line reader on Windows, so later
  // questions, `pause:`, and `cat` keep their lines and cancellation ends the child cleanly.
  if (!process.stdin.isTTY) {
    process.stdout.write(prompt);
    const line = await readNonTtyLine(scope, run);
    if (line === null) {
      throw new Error('the input ended before an answer was given');
    }
    return transform(line);
  }

  // Interactive terminal: keep default readline (arrow keys & line editing work),
  // turn readline's SIGINT into a real process SIGINT so the tree closes and exits 130.
  // Keep `onAbort` attached until the promise settles so an embedding host with its
  // own SIGINT handler that cancels `scope` does not leave the question hanging.
  const rl = createRL();
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, arg) => {
      if (settled) return;
      settled = true;
      scope?.signal?.removeEventListener('abort', onAbort);
      rl.removeListener('close', onClose);
      rl.removeListener('SIGINT', onSigint);
      rl.close();
      fn(arg);
    };
    const onAbort = () => done(reject, scope.reason);
    const onClose = () => done(reject, new Error('the input ended before an answer was given'));
    const onSigint = () => {
      if (settled) return;
      rl.removeListener('close', onClose);
      rl.removeListener('SIGINT', onSigint);
      rl.close();
      process.kill(process.pid, 'SIGINT');
    };
    scope?.signal?.addEventListener('abort', onAbort, { once: true });
    rl.once('close', onClose);
    rl.once('SIGINT', onSigint);
    rl.question(prompt, (ans) => done(resolve, transform(ans)));
  });
}

/**
 * Asks a yes/no confirmation question and stores result in runtime context ($)
 */
export async function executePromptConfirm(input, contextName, context, runtimeContext, scope = null, run = null, interactive = true) {
  refuseWhenNotInteractive('prompt::confirm', interactive, scope);
  try {
    scope?.throwIfCancelled();

    let message;
    let defaultValue = null;
    let abort = false;

    if (typeof input === 'string') {
      message = input;
    } else if (typeof input === 'object' && input !== null) {
      message = input.message || 'Confirm?';
      defaultValue = input.default ?? null;
      abort = input.abort === true;
    } else {
      message = 'Confirm?';
    }

    const defaultHint = defaultValue === true ? ' (Y/n)' :
                         defaultValue === false ? ' (y/N)' : ' (y/n)';
    const prompt = `${message}${defaultHint} `;

    const answer = await askQuestion(prompt, (ans) => ans.trim().toLowerCase(), scope, run);

    let result;
    if (answer === '') {
      result = defaultValue != null ? defaultValue : false;
    } else {
      result = answer === 'y' || answer === 'yes';
    }

    runtimeContext[contextName] = result;

    if (abort && !result) {
      throw new ShellError('Aborted by user', 'prompt::confirm', 1);
    }
  } catch (error) {
    if (scope?.isCancelled || isScopeCancel(error)) throw scope?.reason ?? error;
    if (error instanceof ShellError) throw error;
    throw new ShellError(`prompt::confirm failed: ${error.message}`, 'prompt::confirm', 1);
  }
}

/**
 * Asks for text input and stores result in runtime context ($)
 */
export async function executePromptText(input, contextName, context, runtimeContext, scope = null, run = null, interactive = true) {
  refuseWhenNotInteractive('prompt::text', interactive, scope);
  try {
    scope?.throwIfCancelled();

    let message;
    let defaultValue = null;

    if (typeof input === 'string') {
      message = input;
    } else if (typeof input === 'object' && input !== null) {
      message = input.message || 'Input:';
      defaultValue = input.default !== undefined && input.default !== null ? String(input.default) : null;
    } else {
      message = 'Input:';
    }

    const defaultHint = defaultValue !== null ? ` (${defaultValue})` : '';
    const prompt = `${message}${defaultHint} `;

    const answer = await askQuestion(prompt, (ans) => ans, scope, run);

    const result = answer === '' && defaultValue !== null ? defaultValue : answer;
    runtimeContext[contextName] = result;
  } catch (error) {
    if (scope?.isCancelled || isScopeCancel(error)) throw scope?.reason ?? error;
    throw new ShellError(`prompt::text failed: ${error.message}`, 'prompt::text', 1);
  }
}
