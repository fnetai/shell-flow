import { Run as AnyRun } from '@fnet/end-tree';
import ShellError from './ShellError.js';

/** One run: the processes of a manager, which other runs may share, and when it began. */
export default class Run extends AnyRun {
  #manager;

  constructor(manager) {
    super((message, code) => new ShellError(message, undefined, code));
    this.#manager = manager;
  }

  track(child) {
    this.#manager.track(child, { ours: true });
  }

  terminateAll() {
    return this.#manager.terminateAll();
  }
}
