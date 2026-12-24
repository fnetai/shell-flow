import { ShellError, makeScopeCancel } from '../core/index.js';

const MAX_TIMEOUT_MS = 2_147_483_647; // max 32-bit signed int for setTimeout

/**
 * Parses a shell-flow timeout value.
 * Bare numbers and numeric strings are SECONDS across all of shell: (reversing #512).
 * Explicit suffix strings (`ms`, `s`, `m`, `h`) are also accepted.
 * Returns null when unset, zero, negative, or invalid.
 *
 * @param {number|string|null|undefined} value
 * @returns {{ ms: number, label: string } | null}
 */
export function parseShellTimeout(value) {
  if (value === undefined || value === null || value === false) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    const ms = Math.min(Math.round(value * 1000), MAX_TIMEOUT_MS);
    if (ms <= 0) return null;
    return { ms, label: `${value}s` };
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const bareNum = Number(trimmed);
  if (/^\d+(?:\.\d+)?$/.test(trimmed) && Number.isFinite(bareNum)) {
    if (bareNum <= 0) return null;
    const ms = Math.min(Math.round(bareNum * 1000), MAX_TIMEOUT_MS);
    if (ms <= 0) return null;
    return { ms, label: `${trimmed}s` };
  }
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)$/i.exec(trimmed);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = match[2].toLowerCase();
  const mult = unit === 'ms' ? 1 : unit === 's' ? 1000 : unit === 'm' ? 60_000 : 3_600_000;
  const ms = Math.min(Math.round(amount * mult), MAX_TIMEOUT_MS);
  if (ms <= 0) return null;
  return { ms, label: trimmed };
}

/**
 * Runs `fn(timedScope)` under a cancellable child Scope with a bounded timeout wait.
 * On expiry:
 *  - cancels and stops `timedScope` (bounded by `grace`, sweeping ownMark + macOS starts),
 *  - does NOT hang forever awaiting `fnPromise` (non-abortable `filemap` or `setsid`-held pipes are cut),
 *  - parks on `run.mayGoOn()` if the program itself is ending in the same moment,
 *  - throws public `ShellError(..., 'timeout', 124)`.
 *
 * @param {import('../core/Scope.js').default} scope
 * @param {import('../core/Run.js').default} run
 * @param {{ ms: number, label: string } | number | string | null} timeoutSpec
 * @param {(timedScope: import('../core/Scope.js').default) => Promise<any>} fn
 */
export async function withTimeout(scope, run, timeoutSpec, fn) {
  const parsed = timeoutSpec && typeof timeoutSpec === 'object' && 'ms' in timeoutSpec
    ? timeoutSpec
    : parseShellTimeout(timeoutSpec);

  if (!parsed) {
    return fn(scope);
  }

  const timedScope = scope.child();
  const timeoutError = new ShellError(
    `Command timed out after ${parsed.label}`,
    'timeout',
    124
  );
  const cancelError = makeScopeCancel(`Command timed out after ${parsed.label}`, timeoutError);

  let timer = null;
  let timedOut = false;

  const fnPromise = (async () => fn(timedScope))();

  const expiredPromise = new Promise((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve(true);
    }, parsed.ms);
  });

  try {
    const outcome = await Promise.race([
      fnPromise.then(
        (value) => ({ ok: true, value }),
        (error) => ({ ok: false, error })
      ),
      expiredPromise.then(() => ({ expired: true })),
    ]);

    if (timer) clearTimeout(timer);

    if (outcome.expired || timedOut) {
      // Prevent unhandled rejection when cutting a non-abortable promise (filemap / setsid pipe).
      fnPromise.catch(() => {});
      await timedScope.stop(cancelError);
      // If a program signal arrived meanwhile, park here: no onError: continue and no next step runs.
      await run.mayGoOn();
      throw timeoutError;
    }

    if (outcome.ok) {
      timedScope.release();
      return outcome.value;
    }

    timedScope.release();
    throw outcome.error;
  } catch (error) {
    if (timer) clearTimeout(timer);
    throw error;
  }
}
