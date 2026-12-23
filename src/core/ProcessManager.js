import { GRACE, endChildren, follow, guard, guardNoMore } from '@fnet/end-tree';
import { makeScopeCancel } from './Scope.js';

/**
 * The processes of one run, or of several that share it. It ends them, with everything below them, when it is
 * disposed of. When the program is told to end (Ctrl+C, SIGTERM), all managers end together: `@fnet/end-tree`.
 *
 * - `gracefulTimeout`: how long the processes have to end, in milliseconds, before they are killed.
 * - `leaves`: the program always ends with its runs at a signal, also when other code listens to that signal.
 */
export default class ProcessManager {
  #processes = new Set();
  #scopes = new Set();
  #keepListeners = new WeakSet();
  #ending = null;
  #gracefulTimeout;

  constructor({ gracefulTimeout = GRACE, leaves = false } = {}) {
    this.#gracefulTimeout = gracefulTimeout;
    this.leaves = leaves;
    guard(this);
  }

  get gracefulTimeout() {
    return this.#gracefulTimeout;
  }

  registerScope(scope) {
    this.#scopes.add(scope);
  }

  unregisterScope(scope) {
    this.#scopes.delete(scope);
  }

  track(childProcess, options) {
    this.#processes.add(childProcess);
    const { silent, ...followOptions } = options || {};
    if (silent === false) this.#keepListeners.add(childProcess);
    childProcess.once('exit', () => this.#processes.delete(childProcess));
    // Caller-supplied options (such as per-scope gracefulTimeout) win over the manager default.
    follow(childProcess, { grace: this.#gracefulTimeout, ...followOptions });
  }

  /** Ends the processes and stops watching for errors nobody caught. */
  dispose() {
    guardNoMore(this);
    return this.terminateAll();
  }

  /** Ends the processes. A call while they are ending waits for the same end. */
  async terminateAll(timeout = this.#gracefulTimeout) {
    const cancelErr = makeScopeCancel('ProcessManager disposed');
    // Cancel registered scopes synchronously BEFORE ending children so their close/exit listeners
    // settle cleanly as cancelled instead of reporting exit code 143 on a normal dispose().
    const scopes = [...this.#scopes];
    for (const scope of scopes) scope.cancelOnly(cancelErr);
    const inFlightStops = scopes.map((s) => s.stopping).filter(Boolean);

    while (this.#ending) await this.#ending;

    const scopedChildren = new Set();
    for (const scope of scopes) for (const child of scope.liveChildren()) scopedChildren.add(child);
    const children = [...this.#processes].filter((child) => child.pid);
    if (children.length === 0) {
      if (inFlightStops.length > 0) await Promise.all(inFlightStops);
      return;
    }

    // Legacy callers tracking children without a Scope keep silent: true behavior on dispose();
    // scoped children and callers passing silent: false at track() keep listeners so they settle cleanly.
    // Signal ends (endAll) still strip non-OURS listeners inside @fnet/end-tree.
    for (const child of children) {
      if (!scopedChildren.has(child) && !this.#keepListeners.has(child)) child.removeAllListeners();
    }

    // At dispose/normal end, do NOT sweep by mark or starts: background processes (`server &`)
    // live on for later steps and belong to the program root. The mark/starts sweep stays in Scope.stop().
    this.#ending = endChildren(children, {
      grace: timeout,
      silent: false,
    }).finally(() => {
      for (const child of children) this.#processes.delete(child);
      this.#ending = null;
    });
    await Promise.all([this.#ending, ...inFlightStops]);
  }
}
