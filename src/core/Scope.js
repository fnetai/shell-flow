import { childEnv, endChildren, newMark } from '@fnet/end-tree';
import { applyDeletedEnvKeys } from './envOverlay.js';

const MAX_STARTS = 10_000;

function mergeStarts(target, source) {
  for (const started of source) target.add(started);
  for (const oldest of target) {
    if (target.size <= MAX_STARTS) return;
    target.delete(oldest);
  }
}

/** Creates an internal cancellation sentinel error (NOT a command error). */
export function makeScopeCancel(message = 'Scope cancelled', cause = null) {
  const err = new Error(message);
  err.name = 'ScopeCancelError';
  err.isScopeCancel = true;
  if (cause !== null) err.cause = cause;
  return err;
}

export const isScopeCancel = (error) => Boolean(error && error.isScopeCancel === true);

/**
 * Returns true when a `prompt::` or `pause:` step was refused because `interactive` is `false`.
 * Callers rethrow this past `onError` (except inside a nested `fork:`, which records it because
 * nothing awaits a fork) so a flow's `except:` block catches `code: "PROMPT_NOT_ASKED"`.
 */
export const isRefusedQuestion = (error) => Boolean(error && error.code === 'PROMPT_NOT_ASKED');

/**
 * First-class cancellation, mark, and macOS `starts` scope for a shell-flow run or timed block.
 * Stopping a scope cancels everything inside it (loop, retry sleep, runAlone, nested parallel/steps/fork)
 * and sweeps all live children + `ownMark` carriers + macOS exited-command `starts` in one tree and one grace.
 */
export default class Scope {
  #parent;
  #isRoot;
  #children = new Set();
  #subScopes = new Set();
  #forks = 0;
  #released = false;
  #marks;
  #starts = new Set();
  #grace;
  #pm;
  #cancelled = false;
  #reason = null;
  #stopping = null;
  #abort = new AbortController();

  /**
   * @param {object} [options]
   * @param {Scope | null} [options.parent]
   * @param {any} [options.processManager]
   * @param {number} [options.grace]
   */
  constructor({ parent = null, processManager, grace } = {}) {
    this.#parent = parent;
    this.#isRoot = parent === null;
    this.#pm = processManager ?? (parent ? parent.#pm : undefined);
    this.#grace = Number.isFinite(Number(grace)) && Number(grace) > 0
      ? Number(grace)
      : (parent ? parent.#grace : this.#pm?.gracefulTimeout);
    const own = newMark();
    this.#marks = parent ? [...parent.#marks, own] : [own];
    if (parent) {
      parent.#subScopes.add(this);
      if (parent.#cancelled) {
        this.#cancelled = true;
        this.#reason = parent.#reason;
        this.#abort.abort(parent.#reason);
      }
    }
  }

  child({ grace } = {}) {
    return new Scope({ parent: this, grace });
  }

  enterFork() {
    this.#forks += 1;
  }

  leaveFork() {
    if (this.#forks > 0) this.#forks -= 1;
    this.#tryDetach();
  }

  get isIdle() {
    return this.#children.size === 0 && this.#forks === 0 && this.#subScopes.size === 0;
  }

  get hasActiveWork() {
    return !this.isIdle;
  }

  collectStarts() {
    return this.#collectStarts();
  }

  #tryDetach() {
    if (!this.#released || !this.isIdle) return;
    if (this.#isRoot) {
      this.#pm?.unregisterScope?.(this);
      return;
    }
    if (!this.#parent) return;
    const parent = this.#parent;
    mergeStarts(parent.#starts, this.#starts);
    parent.#subScopes.delete(this);
    this.#parent = null;
    parent.#tryDetach();
  }

  get ownMark() {
    return this.#marks[this.#marks.length - 1];
  }

  get marks() {
    return [...this.#marks];
  }

  get starts() {
    return this.#starts;
  }

  get grace() {
    return this.#grace;
  }

  get signal() {
    return this.#abort.signal;
  }

  get isCancelled() {
    return this.#cancelled;
  }

  get reason() {
    return this.#reason;
  }

  get stopping() {
    return this.#stopping;
  }

  env(baseEnv, deletedKeys = null) {
    return applyDeletedEnvKeys(childEnv(baseEnv, this.#marks), baseEnv, deletedKeys);
  }

  throwIfCancelled() {
    if (this.#cancelled) throw this.#reason ?? makeScopeCancel();
  }

  /** Synchronously marks this scope and all sub-scopes cancelled and aborts their AbortSignals. */
  cancelOnly(reason = makeScopeCancel()) {
    if (!this.#cancelled) {
      this.#cancelled = true;
      this.#reason = isScopeCancel(reason) ? reason : makeScopeCancel(reason?.message || String(reason), reason);
      try {
        this.#abort.abort(this.#reason);
      } catch {
        // Ignore abort listener errors
      }
    }
    for (const sub of this.#subScopes) sub.cancelOnly(this.#reason);
  }

  /** Live child processes tracked in this scope and all nested sub-scopes. */
  liveChildren() {
    const out = [];
    for (const child of this.#children) if (child.pid) out.push(child);
    for (const sub of this.#subScopes) out.push(...sub.liveChildren());
    return out;
  }

  #collectStarts(into = new Set()) {
    mergeStarts(into, this.#starts);
    for (const sub of this.#subScopes) sub.#collectStarts(into);
    return into;
  }

  /**
   * Tracks a spawned child in this scope.
   * If already cancelled synchronously before tracking, ends it right away and returns `false`.
   */
  track(childProcess, options = {}) {
    if (!childProcess?.pid) return !this.#cancelled;
    const onDone = () => {
      this.#children.delete(childProcess);
      this.#tryDetach();
    };
    this.#children.add(childProcess);
    childProcess.once('exit', onDone);
    childProcess.once('error', onDone);
    this.#pm.track(childProcess, {
      ...options,
      mark: this.ownMark,
      marks: this.#marks,
      starts: this.#starts,
      grace: this.#grace,
    });
    if (this.#cancelled) {
      endChildren([childProcess], {
        mark: this.ownMark,
        starts: this.#starts,
        grace: this.#grace,
        silent: false,
      }).catch(() => {}).finally(() => {
        this.#children.delete(childProcess);
        this.#tryDetach();
      });
      return false;
    }
    return true;
  }

  /**
   * Single-flight stop: cancels this scope and sub-scopes synchronously, waits for any in-flight
   * sub-scope stops, and always runs one `endChildren` pass covering live children, `ownMark`,
   * and macOS exited-command `starts` (even when `children.length === 0`).
   */
  stop(reason = makeScopeCancel()) {
    if (this.#stopping) return this.#stopping;
    this.cancelOnly(reason);
    const subStops = [];
    for (const sub of this.#subScopes) {
      if (sub.#stopping) subStops.push(sub.#stopping);
    }
    const children = [...new Set(this.liveChildren())];
    const mergedStarts = this.#collectStarts();
    this.#stopping = (async () => {
      const ended = endChildren(children, {
        mark: this.ownMark,
        starts: mergedStarts,
        grace: this.#grace,
        silent: false,
      }).catch(() => {});
      await Promise.all([ended, ...subStops]);
      for (const child of children) this.#children.delete(child);
      this.#tryDetach();
    })();
    return this.#stopping;
  }

  /** Detaches from its owner (parent scope, or manager for root) only once idle. */
  release() {
    if (this.#parent) mergeStarts(this.#parent.#starts, this.#starts);
    this.#released = true;
    this.#tryDetach();
  }
}
