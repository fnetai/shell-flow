// Import core modules
import { ProcessManager, Run, Scope, ShellError, StepFormError, childEnv, createEnvOverlay, deletedEnvKeys, isRefusedQuestion, isScopeCancel, leave, makeScopeCancel, mergeStepEnv } from './core/index.js';

const IDENT_KEY_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

const KNOWN_STEP_KEYS = new Set([
  'command', 'steps', 'parallel', 'fork', 'env', 'wdir', 'onError',
  'captureName', 'useScript', 'retry', 'timeout', 'when', 'exit',
  'sleep', 'echo', 'filemap', 'pause', 'context',
]);

// Import utility modules
import { processTemplates, withRetry, normalizeRetryConfig, withTimeout, parseShellTimeout } from './utils/index.js';

// Import executor modules
import {
  executeCommand,
  executeStepsWithScript,
  executeSleep,
  executeEcho,
  executeFilemap,
  executePause,
  executeJsonParse,
  executeJsonStringify,
  executeJsonGet,
  executeTxtUppercase,
  executeTxtLowercase,
  executeTxtTrim,
  executeTxtReplace,
  executeTxtSplit,
  executeTxtJoin,
  executeFileRead,
  executeFileWrite,
  executeFileExists,
  executeFileDelete,
  executeFileCopy,
  executeFileList,
  executeHttpGet,
  executeHttpPost,
  executeHttpPut,
  executeHttpDelete,
  executeEncodeBase64,
  executeDecodeBase64,
  executeEncodeUrl,
  executeDecodeUrl,
  executeHashSha256,
  executeHashMd5,
  executeTimeNow,
  executeTimeFormat,
  executeTimeParse,
  executeTimeAdd,
  executeTimeDiff,
  executeAssertEqual,
  executeAssertNotEqual,
  executeAssertContains,
  executeAssertExists,
  executeAssertTruthy,
  executeAssertGt,
  executeAssertGte,
  executeAssertLt,
  executeAssertLte,
  executeEnvGet,
  executeEnvSet,
  executeEnvExists,
  executeEnvList,
  executeEnvDelete,
  executePromptConfirm,
  executePromptText
} from './executors/index.js';

// Import expression parser
import parseExpression from '@fnet/expression';

// --- Builtin processor dispatch ---

const BUILTIN_PROCESSORS = new Set(['json', 'txt', 'file', 'http', 'encode', 'decode', 'hash', 'time', 'assert', 'env', 'prompt']);

function parseStatement(processor, statement) {
  const colonIndex = statement.indexOf('::');
  if (colonIndex === -1) {
    throw new Error(`Invalid ${processor} expression format. Expected: ${processor}::<operation>::<contextName>`);
  }
  return {
    operation: statement.substring(0, colonIndex).trim(),
    contextName: statement.substring(colonIndex + 2).trim(),
  };
}

async function dispatchBuiltin(processor, statement, input, originalInput, fullContext, runtimeContext, scope = null, envOverlay = null, stepEnv = null, fromPipe = false, run = null, interactive = true) {
  // For prompt::, allow shorthand: prompt::<contextName> defaults to confirm operation
  let operation, contextName;
  if (processor === 'prompt' && !statement.includes('::')) {
    operation = 'confirm';
    contextName = statement.trim();
  } else {
    ({ operation, contextName } = parseStatement(processor, statement));
  }
  switch (processor) {
    case 'json': await dispatchJson(operation, contextName, input, originalInput, fullContext, runtimeContext, fromPipe); break;
    case 'txt': await dispatchTxt(operation, contextName, input, originalInput, fullContext, runtimeContext, fromPipe); break;
    case 'file': await dispatchFile(operation, contextName, input, fullContext, runtimeContext); break;
    case 'http': await dispatchHttp(operation, contextName, input, fullContext, runtimeContext, scope); break;
    case 'encode': await dispatchEncode(operation, contextName, input, fullContext, runtimeContext); break;
    case 'decode': await dispatchDecode(operation, contextName, input, fullContext, runtimeContext); break;
    case 'hash': await dispatchHash(operation, contextName, input, fullContext, runtimeContext); break;
    case 'time': await dispatchTime(operation, contextName, input, fullContext, runtimeContext); break;
    case 'assert': await dispatchAssert(operation, contextName, input, fullContext, runtimeContext); break;
    case 'env': await dispatchEnv(operation, contextName, input, fullContext, runtimeContext, envOverlay, stepEnv); break;
    case 'prompt': await dispatchPrompt(operation, contextName, input, fullContext, runtimeContext, scope, run, interactive); break;
  }
}

async function dispatchJson(operation, contextName, input, originalInput, fullContext, runtimeContext, fromPipe = false) {
  switch (operation) {
    case 'parse': await executeJsonParse(input, contextName, fullContext, runtimeContext); break;
    case 'stringify': await executeJsonStringify(input, contextName, fullContext, runtimeContext, originalInput, fromPipe); break;
    case 'get': await executeJsonGet(input, contextName, fullContext, runtimeContext); break;
    default: throw new Error(`Unknown json operation: ${operation}. Supported: parse, stringify, get`);
  }
}

async function dispatchTxt(operation, contextName, input, originalInput, fullContext, runtimeContext, fromPipe = false) {
  switch (operation) {
    case 'upper':
    case 'uppercase': await executeTxtUppercase(input, contextName, fullContext, runtimeContext); break;
    case 'lower':
    case 'lowercase': await executeTxtLowercase(input, contextName, fullContext, runtimeContext); break;
    case 'trim': await executeTxtTrim(input, contextName, fullContext, runtimeContext); break;
    case 'replace': await executeTxtReplace(input, contextName, fullContext, runtimeContext); break;
    case 'split': await executeTxtSplit(input, contextName, fullContext, runtimeContext); break;
    case 'join': await executeTxtJoin(input, contextName, fullContext, runtimeContext, originalInput, fromPipe); break;
    default: throw new Error(`Unknown txt operation: ${operation}. Supported: upper, lower, trim, replace, split, join`);
  }
}

async function dispatchFile(operation, contextName, input, fullContext, runtimeContext) {
  switch (operation) {
    case 'read': await executeFileRead(input, contextName, fullContext, runtimeContext); break;
    case 'write': await executeFileWrite(input, contextName, fullContext, runtimeContext); break;
    case 'exists': await executeFileExists(input, contextName, fullContext, runtimeContext); break;
    case 'delete': await executeFileDelete(input, contextName, fullContext, runtimeContext); break;
    case 'copy': await executeFileCopy(input, contextName, fullContext, runtimeContext); break;
    case 'list': await executeFileList(input, contextName, fullContext, runtimeContext); break;
    default: throw new Error(`Unknown file operation: ${operation}. Supported: read, write, exists, delete, copy, list`);
  }
}

async function dispatchHttp(operation, contextName, input, fullContext, runtimeContext, scope = null) {
  switch (operation) {
    case 'get': await executeHttpGet(input, contextName, fullContext, runtimeContext, scope); break;
    case 'post': await executeHttpPost(input, contextName, fullContext, runtimeContext, scope); break;
    case 'put': await executeHttpPut(input, contextName, fullContext, runtimeContext, scope); break;
    case 'delete': await executeHttpDelete(input, contextName, fullContext, runtimeContext, scope); break;
    default: throw new Error(`Unknown http operation: ${operation}. Supported: get, post, put, delete`);
  }
}

async function dispatchEncode(operation, contextName, input, fullContext, runtimeContext) {
  switch (operation) {
    case 'base64': await executeEncodeBase64(input, contextName, fullContext, runtimeContext); break;
    case 'url': await executeEncodeUrl(input, contextName, fullContext, runtimeContext); break;
    default: throw new Error(`Unknown encode operation: ${operation}. Supported: base64, url`);
  }
}

async function dispatchDecode(operation, contextName, input, fullContext, runtimeContext) {
  switch (operation) {
    case 'base64': await executeDecodeBase64(input, contextName, fullContext, runtimeContext); break;
    case 'url': await executeDecodeUrl(input, contextName, fullContext, runtimeContext); break;
    default: throw new Error(`Unknown decode operation: ${operation}. Supported: base64, url`);
  }
}

async function dispatchHash(operation, contextName, input, fullContext, runtimeContext) {
  switch (operation) {
    case 'sha256': await executeHashSha256(input, contextName, fullContext, runtimeContext); break;
    case 'md5': await executeHashMd5(input, contextName, fullContext, runtimeContext); break;
    default: throw new Error(`Unknown hash operation: ${operation}. Supported: sha256, md5`);
  }
}

async function dispatchTime(operation, contextName, input, fullContext, runtimeContext) {
  switch (operation) {
    case 'now': await executeTimeNow(input, contextName, fullContext, runtimeContext); break;
    case 'format': await executeTimeFormat(input, contextName, fullContext, runtimeContext); break;
    case 'parse': await executeTimeParse(input, contextName, fullContext, runtimeContext); break;
    case 'add': await executeTimeAdd(input, contextName, fullContext, runtimeContext); break;
    case 'diff': await executeTimeDiff(input, contextName, fullContext, runtimeContext); break;
    default: throw new Error(`Unknown time operation: ${operation}. Supported: now, format, parse, add, diff`);
  }
}

async function dispatchAssert(operation, contextName, input, fullContext, runtimeContext) {
  switch (operation) {
    case 'equal': await executeAssertEqual(input, contextName, fullContext, runtimeContext); break;
    case 'not_equal': await executeAssertNotEqual(input, contextName, fullContext, runtimeContext); break;
    case 'contains': await executeAssertContains(input, contextName, fullContext, runtimeContext); break;
    case 'exists': await executeAssertExists(input, contextName, fullContext, runtimeContext); break;
    case 'truthy': await executeAssertTruthy(input, contextName, fullContext, runtimeContext); break;
    case 'gt': await executeAssertGt(input, contextName, fullContext, runtimeContext); break;
    case 'gte': await executeAssertGte(input, contextName, fullContext, runtimeContext); break;
    case 'lt': await executeAssertLt(input, contextName, fullContext, runtimeContext); break;
    case 'lte': await executeAssertLte(input, contextName, fullContext, runtimeContext); break;
    default: throw new Error(`Unknown assert operation: ${operation}. Supported: equal, not_equal, contains, exists, truthy, gt, gte, lt, lte`);
  }
}

async function dispatchEnv(operation, contextName, input, fullContext, runtimeContext, envOverlay = null, stepEnv = null) {
  switch (operation) {
    case 'get': await executeEnvGet(input, contextName, fullContext, runtimeContext, envOverlay, stepEnv); break;
    case 'set': await executeEnvSet(input, contextName, fullContext, runtimeContext, envOverlay, stepEnv); break;
    case 'exists': await executeEnvExists(input, contextName, fullContext, runtimeContext, envOverlay, stepEnv); break;
    case 'list': await executeEnvList(input, contextName, fullContext, runtimeContext, envOverlay, stepEnv); break;
    case 'delete': await executeEnvDelete(input, contextName, fullContext, runtimeContext, envOverlay, stepEnv); break;
    default: throw new Error(`Unknown env operation: ${operation}. Supported: get, set, exists, list, delete`);
  }
}

async function dispatchPrompt(operation, contextName, input, fullContext, runtimeContext, scope = null, run = null, interactive = true) {
  switch (operation) {
    case 'confirm': await executePromptConfirm(input, contextName, fullContext, runtimeContext, scope, run, interactive); break;
    case 'text': await executePromptText(input, contextName, fullContext, runtimeContext, scope, run, interactive); break;
    default: throw new Error(`Unknown prompt operation: ${operation}. Supported: confirm, text`);
  }
}

// --- Condition evaluation for `when` ---

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Evaluates a `when` condition. Returns true if the step should execute.
 *
 * Supports:
 * - String: truthy check (treats "false", "0", "", "null", "undefined" as falsy)
 * - Boolean/Number: standard JS truthiness
 * - Object with condition key:
 *   - { equal: [a, b] }
 *   - { not: value }
 *   - { contains: [haystack, needle] }
 *   - { gt: [a, b] }, { gte: [a, b] }, { lt: [a, b] }, { lte: [a, b] }
 *   - { exists: "filepath" }
 *
 * @param {any} condition - The when condition value (already template-processed)
 * @returns {boolean}
 */
const KNOWN_WHEN_KEYS = ['equal', 'not', 'contains', 'gt', 'gte', 'lt', 'lte', 'exists'];
const KNOWN_WHEN_KEY_SET = new Set(KNOWN_WHEN_KEYS);
const KNOWN_WHEN_LIST = KNOWN_WHEN_KEYS.join(', ');

function formatSafeWhenKey(key) {
  return IDENT_KEY_RE.test(key) ? `"${key}"` : '<non-identifier key>';
}

function warnInvalidWhen(condition, warn = console.warn) {
  if (Array.isArray(condition)) {
    const outcome = condition.length === 0 ? 'skips' : 'runs';
    warn(`Warning: when: does not take a list, so the step ${outcome}. Known: ${KNOWN_WHEN_LIST}.`);
    return;
  }
  if (!condition || typeof condition !== 'object') return;
  const wkeys = Object.keys(condition);
  for (const k of wkeys) {
    if (!KNOWN_WHEN_KEY_SET.has(k)) {
      const outcome = wkeys.some((x) => KNOWN_WHEN_KEY_SET.has(x)) ? 'is ignored' : 'runs';
      warn(`Warning: when: does not know ${formatSafeWhenKey(k)}, so the step ${outcome}. Known: ${KNOWN_WHEN_LIST}.`);
    }
  }
  if (wkeys.length > 1) {
    warn(`Warning: when: has multiple keys (${wkeys.map(formatSafeWhenKey).join(', ')}); only the first known key is checked. Known: ${KNOWN_WHEN_LIST}.`);
  }
  if ('not' in condition && condition.not !== null && typeof condition.not === 'object') {
    warn(`Warning: when: "not" does not take an object or list, so the step never runs. Known: ${KNOWN_WHEN_LIST}.`);
  }
}

function evaluateWhen(condition) {
  if (condition === null || condition === undefined) return false;

  // String: truthy check
  if (typeof condition === 'string') {
    const falsyStrings = ['false', '0', '', 'null', 'undefined'];
    return !falsyStrings.includes(condition.trim().toLowerCase());
  }

  // Boolean or number
  if (typeof condition === 'boolean' || typeof condition === 'number') {
    return !!condition;
  }

  // Object: condition type
  if (typeof condition === 'object') {
    if ('equal' in condition) {
      const [a, b] = Array.isArray(condition.equal) ? condition.equal : [];
      return String(a) === String(b);
    }
    if ('not' in condition) {
      const val = condition.not;
      if (typeof val === 'string') {
        const falsyStrings = ['false', '0', '', 'null', 'undefined'];
        return falsyStrings.includes(val.trim().toLowerCase());
      }
      return !val;
    }
    if ('contains' in condition) {
      const [haystack, needle] = Array.isArray(condition.contains) ? condition.contains : [];
      if (Array.isArray(haystack)) return haystack.includes(needle);
      return String(haystack).includes(String(needle));
    }
    if ('gt' in condition) {
      const [a, b] = Array.isArray(condition.gt) ? condition.gt.map(Number) : [];
      return a > b;
    }
    if ('gte' in condition) {
      const [a, b] = Array.isArray(condition.gte) ? condition.gte.map(Number) : [];
      return a >= b;
    }
    if ('lt' in condition) {
      const [a, b] = Array.isArray(condition.lt) ? condition.lt.map(Number) : [];
      return a < b;
    }
    if ('lte' in condition) {
      const [a, b] = Array.isArray(condition.lte) ? condition.lte.map(Number) : [];
      return a <= b;
    }
    if ('exists' in condition) {
      const filePath = String(condition.exists).trim();
      return existsSync(resolve(filePath));
    }

    // Unknown condition object — treat as truthy (has keys)
    return Object.keys(condition).length > 0;
  }

  return !!condition;
}

/**
 * @typedef {Object} RetryConfig
 * @property {number} [attempts=3] - Maximum number of retry attempts
 * @property {number} [delay=1000] - Initial delay between retries in milliseconds
 * @property {number} [factor=2] - Exponential backoff factor
 * @property {number} [maxDelay=30000] - Maximum delay between retries in milliseconds
 * @property {number[]} [codes=[1]] - Exit codes to retry on
 */

/**
 * @typedef {Object} CommandGroup
 * @property {string[]} [steps] - Array of sequential commands
 * @property {string[]} [parallel] - Array of parallel commands
 * @property {string[]} [fork] - Array of background commands
 * @property {string|Object} [filemap] - Filemap configuration (path to config file or inline config)
 * @property {string} [onError="stop"] - Error handling policy: "stop", "continue", "log", or "throw"
 * @property {Object} [env] - Environment variables for the commands
 * @property {string} [wdir] - Working directory for the commands
 * @property {string} [captureName] - Name to capture command output
 * @property {boolean} [useScript=false] - Whether to execute commands in a script file
 * @property {boolean|RetryConfig} [retry=false] - Retry configuration
 */

/**
 * @typedef {Object} Input
 * @property {(string|string[]|CommandGroup)[]} [commands] - Sequential commands to execute
 * @property {(string|CommandGroup)[]} [parallel] - Commands to execute in parallel
 * @property {(string|CommandGroup)[]} [fork] - Commands to execute in background
 * @property {string} [onError="stop"] - Global error handling policy
 * @property {Object} [env] - Global environment variables
 * @property {string} [wdir=process.cwd()] - Global working directory
 * @property {Object} [context] - Template context object
 * @property {boolean|RetryConfig} [retry=false] - Global retry configuration
 * @property {number} [gracefulTimeout=5000] - Graceful termination window in milliseconds before SIGKILL
 * @property {ProcessManager} [processManager] - External ProcessManager shared across runs
 * @property {AbortSignal} [signal] - Optional AbortSignal to cancel this run and stop its process tree
 * @property {boolean} [interactive=true] - When false, prompt:: and pause: fail immediately with code "PROMPT_NOT_ASKED" without touching stdin
 */

/**
 * @typedef {Object} CaptureResult
 * @property {string} stdout - Command's standard output
 * @property {string} stderr - Command's standard error
 * @property {number} code - Exit code
 */

/**
 * @typedef {Object} Output
 * @property {number} exitCode - Final exit code (0 = success, non-zero = error or manual exit)
 * @property {Object.<string, CaptureResult>} [captures] - Captured outputs by captureName
 * @property {Object} [$] - Runtime context containing builtin operation results
 * @property {Object} [error] - Last error details if any occurred
 * @property {Object[]} [errors] - Array of all errors that occurred
 */

/**
 * Executes shell commands with flexible execution modes and error handling.
 * @param {Input} args - The configuration object
 * @returns {Promise<Output>} Command execution results including exitCode, captures, and runtime context ($)
 * @throws {Error} When command execution fails and onError is "throw"
 */
export default async function ({
  commands,
  fork,
  parallel,
  env,
  wdir,
  onError = "stop",
  context = {},
  retry = false,
  timeout,
  gracefulTimeout,
  processManager: externalProcessManager,
  signal,
  interactive = true
}) {
  if (signal?.aborted) {
    throw new ShellError('Shell command cancelled', undefined, 'CANCELLED');
  }

  wdir = wdir || process.cwd();

  // Create runtime context namespace ($)
  const runtimeContext = {};

  // Per-run environment overlay seeded from process.env and top-level env
  const envOverlay = createEnvOverlay(env);

  // Per-run exit code (process.exitCode keeps the first non-zero failure)
  let runExitCode = 0;
  const recordStopExitCode = (code) => {
    const exitCode = typeof code === 'number' ? (code || 1) : 1;
    if (!runExitCode) runExitCode = exitCode;
    if (!process.exitCode) process.exitCode = exitCode;
  };

  // Merge contexts: user context + runtime context ($)
  const fullContext = {
    ...context,
    $: runtimeContext
  };

  // Use external ProcessManager if provided, otherwise create a local one
  const isExternalPM = !!externalProcessManager;
  // A number of milliseconds, also written as text. Anything else says nothing, and the five seconds count.
  const parsedGrace = typeof gracefulTimeout === 'boolean' ? NaN : Number(gracefulTimeout);
  const hasExplicitGrace = parsedGrace > 0 && Number.isFinite(parsedGrace);
  const pmOptions = hasExplicitGrace ? { gracefulTimeout: parsedGrace } : undefined;
  const processManager = externalProcessManager || new ProcessManager(pmOptions);
  const effectiveGrace = hasExplicitGrace ? parsedGrace : processManager.gracefulTimeout;
  const capture = {};
  const processPromises = [];
  const globalRetryConfig = normalizeRetryConfig(retry);
  const seenWarnings = new Set();
  const warnOnce = (msg) => {
    if (seenWarnings.has(msg)) return;
    seenWarnings.add(msg);
    console.warn(msg);
  };

  // Create a CommandRunner that provides methods
  const run = new Run(processManager);
  const rootScope = new Scope({ processManager, grace: effectiveGrace });
  processManager.registerScope(rootScope);

  const cancelError = new ShellError('Shell command cancelled', undefined, 'CANCELLED');
  const scopeCancel = makeScopeCancel('Shell command cancelled', cancelError);
  let signalAborted = false;
  let stopPromise = null;
  let onSignalAbort = null;
  let abortRacePromise = null;

  if (signal) {
    let resolveAbort;
    abortRacePromise = new Promise((resolve) => {
      resolveAbort = resolve;
    });
    onSignalAbort = () => {
      signalAborted = true;
      stopPromise = rootScope.stop(scopeCancel);
      stopPromise.then(
        () => resolveAbort({ aborted: true }),
        () => resolveAbort({ aborted: true })
      );
    };
    signal.addEventListener('abort', onSignalAbort, { once: true });
  }

  const runner = {
    async processCommands(commands, onError, env, wdir, captureName, captureRoot, retryConfig = globalRetryConfig, loopContext = {}, scope = rootScope, listLabel = 'commands', stepEnv = null, filled = false, rawCommands = null) {
      const capture = captureName ? { items: [] } : undefined;

      // Merge loop variables (if any) into the shared context for this invocation
      const effectiveContext = Object.keys(loopContext).length > 0
        ? { ...fullContext, ...loopContext }
        : fullContext;

      for (let idx = 0; idx < commands.length; idx++) {
        let cmd = commands[idx];
        scope.throwIfCancelled();
        if (run.isHeld) await run.mayGoOn();
        scope.throwIfCancelled();
        try {
          // Store original command before template processing (needed for json::stringify / txt::join)
          const originalCmd = rawCommands ? rawCommands[idx] : cmd;

          // Process templates once with current context (includes runtime $ context).
          // `each::` and `pipe::` bodies are kept raw at every depth by processTemplates.
          if (!filled) {
            cmd = processTemplates(cmd, effectiveContext);
          }
          const cmdLoopContext = (cmd && typeof cmd === 'object' && cmd.context && typeof cmd.context === 'object')
            ? { ...loopContext, ...cmd.context }
            : loopContext;
          const eachLookupContext = (cmd && typeof cmd === 'object' && cmd.context && typeof cmd.context === 'object')
            ? { ...effectiveContext, ...cmd.context }
            : effectiveContext;

          if (typeof cmd === 'string') {
            // Check if command uses expression syntax (processor::statement)
            // Support composable expressions: retry::3::capture::logs::command
            let actualCommand = cmd;
            let expressionCaptureName = null;
            let expressionRetryConfig = null;

            // Process expressions in a loop to support composition
            let currentExpression = cmd;
            while (currentExpression.includes('::')) {
              const parsed = parseExpression({ expression: currentExpression });

              if (!parsed || !parsed.processor) {
                // No more processors, treat as command
                actualCommand = currentExpression;
                break;
              }

              if (parsed.processor === 'capture') {
                // Format: capture::<name>::<rest>
                const colonIndex = parsed.statement.indexOf('::');
                if (colonIndex !== -1) {
                  expressionCaptureName = parsed.statement.substring(0, colonIndex).trim();
                  currentExpression = parsed.statement.substring(colonIndex + 2).trim();
                } else {
                  throw new StepFormError(`Invalid capture expression format. Expected: capture::<name>::<command>`);
                }
              }
              else if (parsed.processor === 'retry') {
                // Format: retry::<attempts>::<rest>
                const colonIndex = parsed.statement.indexOf('::');
                if (colonIndex !== -1) {
                  const attempts = parseInt(parsed.statement.substring(0, colonIndex).trim(), 10);
                  currentExpression = parsed.statement.substring(colonIndex + 2).trim();

                  if (Number.isInteger(attempts) && attempts > 0) {
                    expressionRetryConfig = normalizeRetryConfig({
                      attempts,
                      delay: 1000,
                      factor: 2,
                      maxDelay: 30000,
                      codes: [1]
                    });
                  } else {
                    throw new StepFormError(`Invalid retry attempts: ${attempts}. Must be a positive integer.`);
                  }
                } else {
                  throw new StepFormError(`Invalid retry expression format. Expected: retry::<attempts>::<command>`);
                }
              }
              else {
                // Unknown processor, treat rest as command
                actualCommand = currentExpression;
                break;
              }
            }

            // If no more :: found, use current expression as command
            if (!currentExpression.includes('::') && currentExpression !== cmd) {
              actualCommand = currentExpression;
            }

            // Get the retry config for this command
            // Priority: expression > parent config
            const cmdRetryConfig = expressionRetryConfig || retryConfig;

            // Determine capture target
            const captureTarget = expressionCaptureName
              ? { items: [] }
              : capture;

            const cmdEnv = mergeStepEnv(envOverlay, stepEnv);
            const cmdDeleted = deletedEnvKeys(envOverlay, stepEnv);
            if (cmdRetryConfig) {
              await withRetry(
                () => executeCommand(actualCommand, cmdEnv, wdir, captureTarget, run, scope, cmdDeleted),
                cmdRetryConfig,
                scope,
                run
              );
            } else {
              await executeCommand(actualCommand, cmdEnv, wdir, captureTarget, run, scope, cmdDeleted);
            }

            // If expression capture was used, store it in captureRoot AND $ context
            if (expressionCaptureName && captureTarget) {
              captureRoot[expressionCaptureName] = captureTarget;
              runtimeContext[expressionCaptureName] = captureTarget; // Also add to $ context
            }
          } else if (cmd && typeof cmd === 'object') {
            const keys = Object.keys(cmd);
            let warnedMap = false;
            for (const k of keys) {
              if (!KNOWN_STEP_KEYS.has(k) && !k.includes('::')) {
                if (IDENT_KEY_RE.test(k)) {
                  warnOnce(`Warning: Unknown step key "${k}" is ignored.`);
                } else if (!warnedMap) {
                  warnedMap = true;
                  warnOnce(`Warning: step ${idx + 1} of ${listLabel} is a map, not a command, and is ignored. A command that contains ": " must be quoted.`);
                }
              }
            }

            // Check if any key uses expression syntax (processor::statement)
            const expressionKey = keys.find(k => k.includes('::'));

            if (expressionKey) {
              // Handle expression-based object commands
              // Format: { "capture::name": "command" } or { "retry::3": "command" }
              const commandValue = cmd[expressionKey];

              // Parse the expression key
              let expressionCaptureName = null;
              let expressionRetryConfig = null;
              let nestedCommand = commandValue;

              // Process expression key
              let currentExpression = expressionKey;
              while (currentExpression.includes('::')) {
                const parsed = parseExpression({ expression: currentExpression });

                if (!parsed || !parsed.processor) break;

                if (parsed.processor === 'capture') {
                  expressionCaptureName = parsed.statement.trim();
                  break;
                } else if (parsed.processor === 'retry') {
                  const attempts = parseInt(parsed.statement.trim(), 10);
                  if (Number.isInteger(attempts) && attempts > 0) {
                    expressionRetryConfig = normalizeRetryConfig({ attempts, delay: 1000, factor: 2, maxDelay: 30000, codes: [1] });
                  } else {
                    throw new StepFormError(`Invalid retry attempts: ${attempts}. Must be a positive integer.`);
                  }
                  break;
                } else if (parsed.processor === 'each') {
                  // Format: each::<itemName>::<arrayPath>
                  const colonIndex = parsed.statement.indexOf('::');
                  if (colonIndex === -1) {
                    throw new StepFormError(`Invalid each expression format. Expected: each::<itemName>::<arrayPath>`);
                  }
                  const itemName = parsed.statement.substring(0, colonIndex).trim();
                  const arrayPath = parsed.statement.substring(colonIndex + 2).trim();

                  // Resolve the array by traversing the path in eachLookupContext
                  const pathParts = arrayPath.split('.');
                  let array = eachLookupContext;
                  for (const part of pathParts) {
                    if (array == null) break;
                    array = array[part];
                  }

                  if (!Array.isArray(array)) {
                    throw new Error(`each:: path "${arrayPath}" did not resolve to an array. Got: ${typeof array}`);
                  }

                  // `processTemplates` leaves `each::` bodies raw at every depth, so templates resolve per item.
                  const bodyCommands = Array.isArray(nestedCommand) ? nestedCommand : [nestedCommand];
                  for (const item of array) {
                    scope.throwIfCancelled();
                    await this.processCommands(bodyCommands, onError, env, wdir, captureName, captureRoot, retryConfig, { ...cmdLoopContext, [itemName]: item }, scope, 'commands', stepEnv);
                  }
                  nestedCommand = null;
                  break;
                } else if (parsed.processor === 'pipe') {
                  // Format: pipe::<contextName>
                  const pipeName = parsed.statement.trim();
                  const pipeSteps = Array.isArray(nestedCommand) ? nestedCommand : [nestedCommand];

                  // Internal pipe state — flows from step to step
                  let pipeValue = null;
                  let hasPipeValue = false;

                  for (const pipeStep of pipeSteps) {
                    scope.throwIfCancelled();
                    // Already filled once when the command/block started; do not re-expand pipe steps.
                    const processedStep = pipeStep;

                    if (typeof processedStep === 'string' && processedStep.includes('::')) {
                      // Check if it's a builtin expression
                      const parsedPipe = parseExpression({ expression: processedStep });
                      if (parsedPipe && parsedPipe.processor && BUILTIN_PROCESSORS.has(parsedPipe.processor)) {
                        // Builtin: use pipeValue as input (preserving null/undefined after first step)
                        const { operation, contextName } = parseStatement(parsedPipe.processor, parsedPipe.statement);
                        const builtinInput = hasPipeValue ? pipeValue : processedStep;
                        await dispatchBuiltin(parsedPipe.processor, parsedPipe.statement, builtinInput, builtinInput, effectiveContext, runtimeContext, scope, envOverlay, stepEnv, hasPipeValue, run, interactive);
                        // Read back the result from runtimeContext
                        pipeValue = runtimeContext[contextName];
                        hasPipeValue = true;
                        continue;
                      }
                    }

                    if (typeof processedStep === 'string') {
                      // Shell command: capture stdout, use as next pipeValue
                      const pipeCapture = { items: [] };
                      await executeCommand(processedStep, mergeStepEnv(envOverlay, stepEnv), wdir, pipeCapture, run, scope, deletedEnvKeys(envOverlay, stepEnv));
                      if (pipeCapture.items.length > 0) {
                        pipeValue = pipeCapture.items[pipeCapture.items.length - 1].stdout;
                        if (typeof pipeValue === 'string') {
                          pipeValue = pipeValue.trimEnd();
                        }
                        hasPipeValue = true;
                      }
                    }
                  }

                  // Store final pipe result in $ context
                  runtimeContext[pipeName] = pipeValue;
                  nestedCommand = null;
                  break;
                } else if (BUILTIN_PROCESSORS.has(parsed.processor)) {
                  const originalInput = typeof originalCmd === 'object' && originalCmd[expressionKey]
                    ? originalCmd[expressionKey]
                    : nestedCommand;
                  await dispatchBuiltin(parsed.processor, parsed.statement, nestedCommand, originalInput, effectiveContext, runtimeContext, scope, envOverlay, stepEnv, false, run, interactive);
                  nestedCommand = null;
                  break;
                } else {
                  break;
                }
              }

              // Handle nested command (could be string, object, or null if already handled)
              if (nestedCommand === null) {
                // Command was already handled by builtin (e.g., json::parse)
                // Skip to next command
              } else if (typeof nestedCommand === 'string') {
                const cmdRetryConfig = expressionRetryConfig || retryConfig;
                const captureTarget = expressionCaptureName ? { items: [] } : capture;

                const cmdEnv = mergeStepEnv(envOverlay, stepEnv);
                const cmdDeleted = deletedEnvKeys(envOverlay, stepEnv);
                if (cmdRetryConfig) {
                  await withRetry(
                    () => executeCommand(nestedCommand, cmdEnv, wdir, captureTarget, run, scope, cmdDeleted),
                    cmdRetryConfig,
                    scope,
                    run
                  );
                } else {
                  await executeCommand(nestedCommand, cmdEnv, wdir, captureTarget, run, scope, cmdDeleted);
                }

                if (expressionCaptureName && captureTarget) {
                  captureRoot[expressionCaptureName] = captureTarget;
                  runtimeContext[expressionCaptureName] = captureTarget; // Also add to $ context
                }
              } else if (typeof nestedCommand === 'object') {
                // Nested expression object: { "retry::3": { "capture::logs": "command" } }
                // Already filled once above; forward raw entry so json::stringify / txt::join still see {{$.path}}.
                const rawNested = originalCmd && typeof originalCmd === 'object' ? originalCmd[expressionKey] : nestedCommand;
                await this.processCommands([nestedCommand], onError, env, wdir, captureName, captureRoot, expressionRetryConfig || retryConfig, loopContext, scope, listLabel, stepEnv, true, [rawNested]);
              }

              continue; // Skip to next command
            }

            // Get the command-specific retry config, falling back to parent config
            const cmdRetryConfig = cmd.retry !== undefined ? normalizeRetryConfig(cmd.retry) : retryConfig;

            // Evaluate `when` condition — skip step if falsy
            if ('when' in cmd) {
              warnInvalidWhen(cmd.when, warnOnce);
              const shouldRun = evaluateWhen(cmd.when);
              if (!shouldRun) {
                continue; // Skip this step silently
              }
            }

            if ('exit' in cmd) {
              if (keys.length !== 1) {
                throw new StepFormError('Exit command object must contain only the "exit" key');
              }
              const exitCode = Number(cmd.exit); // Already processed by template above
              if (Number.isInteger(exitCode) && exitCode >= 0 && exitCode <= 127) {
                // Begin leaving via @fnet/end-tree so sibling fork/parallel branches park
                // instead of rejecting with "ProcessManager disposed", and every copy of
                // end-tree (e.g. pipeline:, call: bin:) sees shared.exiting.
                await leave(exitCode);
              } else {
                throw new StepFormError(`Invalid exit code: ${exitCode}. Must be integer between 0 and 127.`);
              }
            } else if ('sleep' in cmd) {
              if (keys.length !== 1) {
                throw new StepFormError('Sleep command object must contain only the "sleep" key');
              }
              await executeSleep(cmd.sleep, env, wdir, context, run, scope);
            } else if ('echo' in cmd) {
              if (keys.length !== 1) {
                throw new StepFormError('Echo command object must contain only the "echo" key');
              }
              await executeEcho(cmd.echo, mergeStepEnv(envOverlay, stepEnv), wdir, context, run, scope, deletedEnvKeys(envOverlay, stepEnv));
            } else if ('filemap' in cmd) {
              // Process the filemap command
              await executeFilemap(cmd.filemap, env, wdir, context, scope);
            } else if ('pause' in cmd) {
              // Process the pause command
              await executePause(cmd.pause, mergeStepEnv(envOverlay, stepEnv), wdir, context, run, scope, deletedEnvKeys(envOverlay, stepEnv), interactive);
            } else if (cmd.steps) {
              const nextStepEnv = cmd.env ? { ...(stepEnv || {}), ...cmd.env } : stepEnv;
              const runSteps = async (activeScope) => {
                const executeSteps = async () => {
                  if (cmd.useScript) {
                    await executeStepsWithScript(cmd.steps, mergeStepEnv(envOverlay, nextStepEnv), cmd.wdir || wdir, cmd.captureName, captureRoot, run, activeScope, deletedEnvKeys(envOverlay, nextStepEnv));
                  } else {
                    const rawSteps = originalCmd && typeof originalCmd === 'object' && Array.isArray(originalCmd.steps) ? originalCmd.steps : null;
                    await this.processCommands(cmd.steps, cmd.onError || onError, cmd.env || env, cmd.wdir || wdir, cmd.captureName, captureRoot, cmdRetryConfig, cmdLoopContext, activeScope, 'steps', nextStepEnv, true, rawSteps);
                  }
                };
                if (cmdRetryConfig) {
                  await withRetry(executeSteps, cmdRetryConfig, activeScope, run);
                } else {
                  await executeSteps();
                }
              };

              if (cmd.timeout !== undefined && cmd.timeout !== null) {
                await withTimeout(scope, run, parseShellTimeout(cmd.timeout), runSteps);
              } else {
                await runSteps(scope);
              }
            } else if (cmd.parallel) {
              const nextStepEnv = cmd.env ? { ...(stepEnv || {}), ...cmd.env } : stepEnv;
              const runParallel = async (activeScope) => {
                const executeParallel = async () => {
                  const rawPar = originalCmd && typeof originalCmd === 'object' && Array.isArray(originalCmd.parallel) ? originalCmd.parallel : null;
                  await this.handleParallel(cmd.parallel, cmd.onError || onError, cmd.env || env, cmd.wdir || wdir, captureRoot, cmdRetryConfig, cmdLoopContext, activeScope, nextStepEnv, true, rawPar);
                };
                if (cmdRetryConfig) {
                  await withRetry(executeParallel, cmdRetryConfig, activeScope, run);
                } else {
                  await executeParallel();
                }
              };

              if (cmd.timeout !== undefined && cmd.timeout !== null) {
                await withTimeout(scope, run, parseShellTimeout(cmd.timeout), runParallel);
              } else {
                await runParallel(scope);
              }
            } else if (cmd.fork) {
              const nextStepEnv = cmd.env ? { ...(stepEnv || {}), ...cmd.env } : stepEnv;
              if (cmd.timeout !== undefined && cmd.timeout !== null && parseShellTimeout(cmd.timeout)) {
                console.warn(`Warning: timeout: ${cmd.timeout} on fork: has no effect because fork: does not wait.`);
              }
              const executeFork = async () => {
                const rawFork = originalCmd && typeof originalCmd === 'object' ? originalCmd.fork : null;
                await this.handleFork(cmd.fork, cmd.onError || onError, cmd.env || env, cmd.wdir || wdir, captureRoot, cmdRetryConfig, cmdLoopContext, scope, nextStepEnv, true, rawFork);
              };

              if (cmdRetryConfig) {
                await withRetry(executeFork, cmdRetryConfig, scope, run);
              } else {
                await executeFork();
              }
            } else if (typeof cmd.command === 'string') {
              const nextStepEnv = cmd.env ? { ...(stepEnv || {}), ...cmd.env } : stepEnv;
              const cmdEnv = mergeStepEnv(envOverlay, nextStepEnv);
              const cmdDeleted = deletedEnvKeys(envOverlay, nextStepEnv);
              const cmdWdir = cmd.wdir || wdir;
              const cmdCapture = cmd.captureName ? { items: [] } : capture;
              const runSingle = async (activeScope) => {
                const execOne = () => executeCommand(cmd.command, cmdEnv, cmdWdir, cmdCapture, run, activeScope, cmdDeleted);
                if (cmdRetryConfig) {
                  await withRetry(execOne, cmdRetryConfig, activeScope, run);
                } else {
                  await execOne();
                }
              };

              if (cmd.timeout !== undefined && cmd.timeout !== null) {
                await withTimeout(scope, run, parseShellTimeout(cmd.timeout), runSingle);
              } else {
                await runSingle(scope);
              }
              if (cmd.captureName && cmdCapture) {
                captureRoot[cmd.captureName] = cmdCapture;
                runtimeContext[cmd.captureName] = cmdCapture;
              }
            }
          }
        } catch (error) {
          // Told to end or cancelled by enclosing scope: NOT a command error.
          if (run.isOver || scope.isCancelled || isScopeCancel(error)) throw error;
          // A refused question skips onError so callers catch PROMPT_NOT_ASKED;
          // a nested fork: has no waiter, so it records the failure like any other fork error.
          if (isRefusedQuestion(error) && listLabel !== 'fork') throw error;

          // Step-form mistakes (never carrying command output or parsed data) are always printed.
          if (error instanceof StepFormError) {
            console.error(error.message);
          }

          // Collect error information
          const lastError = { message: error.message, command: error.command, code: error.code, onError };
          captureRoot.error = lastError;
          captureRoot.errors = captureRoot.errors || [];
          captureRoot.errors.push(lastError);

          // TODO: Add a custom formatter and more options for errors
          captureRoot.errors.format = captureRoot.errors.format || (() => JSON.stringify(captureRoot.errors, null, 2));

          // Handle error based on policy
          if (onError === "stop") {
            // Set exit code and stop execution
            recordStopExitCode(error.code);
            break;
          }
          else if (onError === 'continue') {
            // Continue without setting exit code ("I don't care")
            continue;
          }
          else if (onError === 'throw') {
            // Re-throw for parent to handle
            throw error;
          }
        }
      }

      if (capture) {
        captureRoot[captureName] = capture;
      }
    },

    async handleParallel(parallelCommands, onError, env, wdir, captureRoot, retryConfig, loopContext = {}, parentScope = rootScope, stepEnv = null, filled = false, rawCommands = null) {
      const branches = parallelCommands.map((cmd, i) => {
        const branchScope = parentScope.child();
        const branchStepEnv = stepEnv ? { ...stepEnv } : null;
        const rawOne = Array.isArray(rawCommands) ? [rawCommands[i]] : null;
        const task = this.processCommands([cmd], onError, env, wdir, undefined, captureRoot, retryConfig, loopContext, branchScope, 'parallel', branchStepEnv, filled, rawOne)
          .finally(() => branchScope.release());
        return task;
      });
      if (onError === 'stop') {
        await Promise.all(branches);
      } else {
        const results = await Promise.allSettled(branches);
        const promptNotAsked = results.find(
          (r) => r.status === 'rejected' && isRefusedQuestion(r.reason)
        );
        if (promptNotAsked) throw promptNotAsked.reason;
      }
    },

    async handleFork(forkCommands, onError, env, wdir, captureRoot, retryConfig, loopContext = {}, scope = rootScope, stepEnv = null, filled = false, rawCommands = null) {
      // Handle both string and array inputs
      const commands = typeof forkCommands === 'string' ? [forkCommands] : forkCommands;
      const rawList = typeof rawCommands === 'string' ? [rawCommands] : (Array.isArray(rawCommands) ? rawCommands : null);

      // Don't await the promises, just start them and continue; keep scope attached until each fork settles.
      commands.forEach((cmd, i) => {
        const forkStepEnv = stepEnv ? { ...stepEnv } : null;
        const rawOne = rawList ? [rawList[i]] : null;
        scope.enterFork();
        this.processCommands([cmd], onError, env, wdir, undefined, captureRoot, retryConfig, loopContext, scope, 'fork', forkStepEnv, filled, rawOne)
          .catch(_error => {
            // console.error(`Fork error (log): ${_error}`);
          })
          .finally(() => {
            scope.leaveFork();
          });
      });
    }
  };

  try {
    const runRoot = async (activeScope) => {
      if (commands) {
        const cmds = Array.isArray(commands) ? commands : [commands];
        processPromises.push(runner.processCommands(cmds, onError, env, wdir, undefined, capture, globalRetryConfig, {}, activeScope));
      }
      else if (parallel) {
        processPromises.push(runner.handleParallel(parallel, onError, env, wdir, capture, globalRetryConfig, {}, activeScope));
      }
      else if (fork) {
        processPromises.push(...fork.map(cmd =>
          runner.processCommands([cmd], onError, env, wdir, undefined, capture, globalRetryConfig, {}, activeScope)
            .catch(error => {
              if (onError === 'throw' || isScopeCancel(error) || activeScope.isCancelled || signalAborted || isRefusedQuestion(error)) throw error;
            })
        ));
      }
      await Promise.all(processPromises);
    };

    const runExecution = async () => {
      const parsedTopTimeout = parseShellTimeout(timeout);
      if (parsedTopTimeout) {
        try {
          await withTimeout(rootScope, run, parsedTopTimeout, runRoot);
        } catch (error) {
          if (run.isOver || isScopeCancel(error) || signalAborted || isRefusedQuestion(error)) throw error;
          const lastError = { message: error.message, command: error.command, code: error.code, onError };
          capture.error = lastError;
          capture.errors = capture.errors || [];
          capture.errors.push(lastError);
          if (onError === 'stop') {
            recordStopExitCode(error.code);
          } else if (onError === 'throw') {
            throw error;
          }
        }
      } else {
        await runRoot(rootScope);
      }

      // Told to end in its last step, it is not a success
      await run.mayGoOn();
    };

    if (abortRacePromise) {
      const execPromise = runExecution();
      execPromise.catch(() => {});
      const outcome = await Promise.race([
        execPromise.then(
          () => ({ aborted: false, ok: true }),
          (error) => ({ aborted: false, ok: false, error })
        ),
        abortRacePromise,
      ]);
      if (outcome.aborted || signalAborted) {
        if (stopPromise) await stopPromise;
        await run.mayGoOn();
        throw cancelError;
      }
      if (!outcome.ok) throw outcome.error;
    } else {
      await runExecution();
    }

    // Return capture data + runtime context ($) + exit code
    const result = {
      exitCode: runExitCode
    };

    // Add capture data if any
    if (Object.keys(capture).length > 0) {
      Object.assign(result, capture);
    }

    // Always include runtime context ($) if it has data
    if (Object.keys(runtimeContext).length > 0) {
      result.$ = runtimeContext;
    }

    return result;
  } catch (error) {
    if (error === cancelError) throw error;
    if (signalAborted && !run.isOver) {
      if (stopPromise) await stopPromise;
      await run.mayGoOn();
      throw cancelError;
    }
    // Make sure to terminate all processes even if an error occurs
    if (!isExternalPM) {
      await processManager.terminateAll();
    }
    throw error;
  } finally {
    if (signal && onSignalAbort) {
      signal.removeEventListener('abort', onSignalAbort);
    }
    // One release mechanism for both local and external ProcessManagers:
    // - Local PM: dispose() cancels + ends registered scopes, then releases rootScope.
    // - External PM (e.g. frun): do NOT stop rootScope; it stays registered until idle and
    //   unregisters itself then (so caller dispose() or a signal still cancels its fork loops).
    if (!isExternalPM) {
      try {
        await processManager.dispose();
      } finally {
        rootScope.release();
      }
    } else {
      rootScope.release();
    }
  }
}

export { ProcessManager, childEnv, parseShellTimeout };