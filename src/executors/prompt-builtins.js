import { createInterface } from 'node:readline';
import { ShellError, isScopeCancel } from '../core/index.js';
import { processTemplates } from '../utils/index.js';

function createRL() {
  return createInterface({ input: process.stdin, output: process.stdout });
}

function askQuestion(rl, prompt, transform, scope) {
  if (scope?.signal?.aborted) {
    rl.close();
    return Promise.reject(scope.reason);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      rl.close();
      reject(scope.reason);
    };
    scope?.signal?.addEventListener('abort', onAbort, { once: true });
    rl.question(prompt, (ans) => {
      scope?.signal?.removeEventListener('abort', onAbort);
      rl.close();
      resolve(transform(ans));
    });
  });
}

/**
 * Asks a yes/no confirmation question and stores result in runtime context ($)
 */
export async function executePromptConfirm(input, contextName, context, runtimeContext, scope = null) {
  try {
    scope?.throwIfCancelled();
    const processedInput = processTemplates(input, context);

    let message;
    let defaultValue = null;
    let abort = false;

    if (typeof processedInput === 'string') {
      message = processedInput;
    } else if (typeof processedInput === 'object' && processedInput !== null) {
      message = processedInput.message || 'Confirm?';
      defaultValue = processedInput.default;
      abort = processedInput.abort === true;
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
    throw new ShellError(`prompt::confirm failed: ${error.message}`, 'prompt::confirm', 1);
  }
}

/**
 * Asks for text input and stores result in runtime context ($)
 */
export async function executePromptText(input, contextName, context, runtimeContext, scope = null) {
  try {
    scope?.throwIfCancelled();
    const processedInput = processTemplates(input, context);

    let message;
    let defaultValue = null;

    if (typeof processedInput === 'string') {
      message = processedInput;
    } else if (typeof processedInput === 'object' && processedInput !== null) {
      message = processedInput.message || 'Input:';
      defaultValue = processedInput.default !== undefined ? String(processedInput.default) : null;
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
    throw new ShellError(`prompt::text failed: ${error.message}`, 'prompt::text', 1);
  }
}
