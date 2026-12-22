import { spawn } from 'node:child_process';
import path from 'node:path';
import { ShellError, childEnv } from '../core/index.js';

/**
 * Executes a single shell command and streams output to active stdout and stderr.
 *
 * @param {string} command - The shell command to execute.
 * @param {Object} env - Environment variables for the command.
 * @param {string} wdir - Working directory for the command.
 * @param {Object} [captureParent] - Where to keep the output instead of showing it.
 * @param {import('../core/Run.js').Run} run - The run it belongs to.
 * @returns {Promise<void>} Resolves when the command completes.
 */
export default async function executeCommand(command, env, wdir, captureParent, run) {
  if (run.isHeld) await run.mayGoOn();
  return new Promise((resolve, reject) => {
    const pcs = spawn(command, {
      shell: true,
      stdio: captureParent ? 'pipe' : 'inherit',
      env: childEnv(env),
      cwd: wdir ? path.resolve(wdir) : process.cwd(),
      detached: false
    });

    run.track(pcs);
    let capture;

    if (captureParent) {
      capture = { stdout: '', stderr: '' };

      pcs.stdout.on('data', (data) => {
        capture.stdout += data.toString();
      });

      pcs.stderr.on('data', (data) => {
        capture.stderr += data.toString();
      });
    }

    pcs.on('close', async (code, signal) => {
      try {
        await run.mayGoOn({ code, signal });
      } catch (error) {
        reject(error);
        return;
      }
      if (capture) {
        capture.code = code;
        captureParent.items.push(capture);
      }

      if (code === 0) {
        resolve();
      } else {
        reject(new ShellError('Process finished with error.', command, code));
      }
    });

    pcs.on('error', (error) => {
      reject(new ShellError(error.message, command));
    });
  });
}

