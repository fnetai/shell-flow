// Not used. A flow with a `shell:` step gets no page unless it asks for one: the Flownet CLI up to 1.71.0 knows
// that a page cannot be built from the words of the bundler, "Node.js builtin", and only a package that asks for
// `child_process` by `require` makes it say them. Without this line such a flow does not build at all (0.6.0).
import 'tree-kill';

export { atEnd, childEnv, leave, startIn } from '@fnet/end-tree';
export {
  applyDeletedEnvKeys,
  createEnvOverlay,
  deletedEnvKeys,
  deleteEnvValue,
  getEnvValue,
  hasEnvKey,
  mergeStepEnv,
  setEnvValue,
} from './envOverlay.js';
export { default as ProcessManager } from './ProcessManager.js';
export { default as Run } from './Run.js';
export { default as Scope, isRefusedQuestion, isScopeCancel, makeScopeCancel } from './Scope.js';
export { default as ShellError, StepFormError } from './ShellError.js';
