import { spawn } from 'node:child_process';
import path from 'node:path';
import { ShellError, applyDeletedEnvKeys, childEnv, startIn } from '../core/index.js';

/**
 * Executes a single shell command and streams output to active stdout and stderr.
 *
 * @param {string} command - The shell command to execute.
 * @param {Object} env - Environment variables for the command.
 * @param {string} wdir - Working directory for the command.
 * @param {Object} [captureParent] - Where to keep the output instead of showing it.
 * @param {import('../core/Run.js').default} run - The run it belongs to.
 * @param {import('../core/Scope.js').default} [scope] - Active group cancellation scope.
 * @param {Set<string>|null} [deletedEnvKeys] - Keys deleted in the per-run env overlay.
 * @returns {Promise<void>} Resolves when the command completes.
 */
export default async function executeCommand(command, env, wdir, captureParent, run, scope = null, deletedEnvKeys = null) {
  scope?.throwIfCancelled();
  if (run.isHeld) await run.mayGoOn();
  scope?.throwIfCancelled();
  return new Promise((resolve, reject) => {
    let settled = false;
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const settleResolve = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    const spawnEnv = scope ? scope.env(env, deletedEnvKeys) : applyDeletedEnvKeys(childEnv(env), env, deletedEnvKeys);
    const pcs = startIn(
      scope ? scope.marks : null,
      {
        shell: true,
        stdio: captureParent
          ? (captureParent.stdoutOnly ? ['inherit', 'pipe', 'inherit'] : ['ignore', 'pipe', 'pipe'])
          : 'inherit',
        env: spawnEnv,
        cwd: wdir ? path.resolve(wdir) : process.cwd(),
        detached: false
      },
      (opts) => spawn(command, opts)
    );

    if (scope) {
      if (!scope.track(pcs, { ours: true })) {
        settleReject(scope.reason);
        return;
      }
    } else {
      run.track(pcs);
    }

    let capture;
    if (captureParent) {
      capture = { stdout: '', stderr: '' };

      pcs.stdout.on('data', (data) => {
        capture.stdout += data.toString();
      });

      if (!captureParent.stdoutOnly) {
        pcs.stderr.on('data', (data) => {
          capture.stderr += data.toString();
        });
      }
    }

    // If cancelled (e.g. timeout or dispose()) and a setsid survivor holds stdout/stderr open,
    // 'close' will never fire — settle cleanly on 'exit' without hanging.
    pcs.on('exit', () => {
      if (scope?.isCancelled) {
        settleReject(scope.reason);
      }
    });

    pcs.on('close', async (code, signal) => {
      if (settled) return;
      if (scope?.isCancelled) {
        settleReject(scope.reason);
        return;
      }
      try {
        await run.mayGoOn({ code, signal });
      } catch (error) {
        settleReject(error);
        return;
      }
      if (scope?.isCancelled) {
        settleReject(scope.reason);
        return;
      }
      if (capture) {
        capture.code = code;
        if (captureParent.stdoutOnly) captureParent.lastSignal = signal;
        captureParent.items.push(capture);
      }

      if (code === 0) {
        settleResolve();
      } else {
        settleReject(new ShellError('Process finished with error.', command, code));
      }
    });

    pcs.on('error', (error) => {
      if (scope?.isCancelled) {
        settleReject(scope.reason);
        return;
      }
      settleReject(new ShellError(error.message, command));
    });
  });
}
