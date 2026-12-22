import { childEnv, endChildren, newMark } from '@fnet/end-tree';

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
 * First-class cancellation, mark, and macOS `starts` scope for a shell-flow run or timed block.
 * Stopping a scope cancels everything inside it (loop, retry sleep, runAlone, nested parallel/steps/fork)
 * and sweeps all live children + `ownMark` carriers + macOS exited-command `starts` in one tree and one grace.
 */
export default class Scope {
  #parent;
  #children = new Set();
  #subScopes = new Set();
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

  env(baseEnv) {
    return childEnv(baseEnv, this.#marks);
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
    };
    this.#children.add(childProcess);
    childProcess.once('exit', onDone);
    childProcess.once('error', onDone);
    this.#pm.track(childProcess, {
      ...options,
      mark: this.ownMark,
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
    })();
    return this.#stopping;
  }

  /** Detaches on normal completion and preserves `starts` for enclosing timed scopes. */
  release() {
    if (!this.#parent) return;
    mergeStarts(this.#parent.#starts, this.#starts);
    this.#parent.#subScopes.delete(this);
  }
}
