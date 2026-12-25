import { createInterface } from 'node:readline';
import { ShellError, isScopeCancel } from '../core/index.js';

function createRL() {
  // terminal: false keeps the terminal in cooked mode so Ctrl+C sends a real SIGINT
  // (ending the command with 130 like any other command), and avoids readline double-echo.
  return createInterface({ input: process.stdin, output: process.stdout, terminal: false });
}

function askQuestion(rl, prompt, transform, scope) {
  if (scope?.signal?.aborted) {
    rl.close();
    return Promise.reject(scope.reason);
  }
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
      const err = new Error('Interrupted');
      err.code = 'PROMPT_CANCELLED';
      done(reject, err);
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
export async function executePromptConfirm(input, contextName, context, runtimeContext, scope = null) {
  try {
    scope?.throwIfCancelled();

    let message;
    let defaultValue = null;
    let abort = false;

    if (typeof input === 'string') {
      message = input;
    } else if (typeof input === 'object' && input !== null) {
      message = input.message || 'Confirm?';
      defaultValue = input.default;
      abort = input.abort === true;
    } else {
      message = 'Confirm?';
    }

    const defaultHint = defaultValue === true ? ' (Y/n)' :
                         defaultValue === false ? ' (y/N)' : ' (y/n)';
    const prompt = `${message}${defaultHint} `;

    const rl = createRL();
    const answer = await askQuestion(rl, prompt, (ans) => ans.trim().toLowerCase(), scope);

    let result;
    if (answer === '') {
      result = defaultValue !== null ? defaultValue : false;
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
    if (error?.code === 'PROMPT_CANCELLED') throw new ShellError('Interrupted', 'prompt::confirm', 130);
    throw new ShellError(`prompt::confirm failed: ${error.message}`, 'prompt::confirm', 1);
  }
}

/**
 * Asks for text input and stores result in runtime context ($)
 */
export async function executePromptText(input, contextName, context, runtimeContext, scope = null) {
  try {
    scope?.throwIfCancelled();

    let message;
    let defaultValue = null;

    if (typeof input === 'string') {
      message = input;
    } else if (typeof input === 'object' && input !== null) {
      message = input.message || 'Input:';
      defaultValue = input.default !== undefined ? String(input.default) : null;
    } else {
      message = 'Input:';
    }

    const defaultHint = defaultValue !== null ? ` (${defaultValue})` : '';
    const prompt = `${message}${defaultHint} `;

    const rl = createRL();
    const answer = await askQuestion(rl, prompt, (ans) => ans, scope);

    const result = answer === '' && defaultValue !== null ? defaultValue : answer;
    runtimeContext[contextName] = result;
  } catch (error) {
    if (scope?.isCancelled || isScopeCancel(error)) throw scope?.reason ?? error;
    if (error?.code === 'PROMPT_CANCELLED') throw new ShellError('Interrupted', 'prompt::text', 130);
    throw new ShellError(`prompt::text failed: ${error.message}`, 'prompt::text', 1);
  }
}
