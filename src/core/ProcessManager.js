import { GRACE } from './end-trees.js';
import { endChildren, follow, guard, guardNoMore } from './run-end.js';

/**
 * The processes of one run, or of several that share it. It ends them, with everything below them, when it is
 * disposed of. When the program is told to end (Ctrl+C, SIGTERM), all managers end together: run-end.js.
 *
 * - `gracefulTimeout`: how long the processes have to end, in milliseconds, before they are killed.
 * - `leaves`: the program always ends with its runs at a signal, also when other code listens to that signal.
 */
export default class ProcessManager {
  #processes = new Set();
  #ending = null;
  #gracefulTimeout;

  constructor({ gracefulTimeout = GRACE, leaves = false } = {}) {
    this.#gracefulTimeout = gracefulTimeout;
    this.leaves = leaves;
    guard(this);
  }

  track(childProcess, options) {
    this.#processes.add(childProcess);
    childProcess.once('exit', () => this.#processes.delete(childProcess));
    follow(childProcess, this.#gracefulTimeout, options);
  }

  /** Ends the processes and stops watching for errors nobody caught. */
  dispose() {
    guardNoMore(this);
    return this.terminateAll();
  }

  /** Ends the processes. A call while they are ending waits for the same end. */
  async terminateAll(timeout = this.#gracefulTimeout) {
    while (this.#ending) await this.#ending;
    const children = [...this.#processes].filter((child) => child.pid);
    if (children.length === 0) return;
    this.#ending = endChildren(children, timeout).finally(() => {
      for (const child of children) this.#processes.delete(child);
      this.#ending = null;
    });
    await this.#ending;
  }
}
