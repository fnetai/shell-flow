import { spawn } from 'node:child_process';
import { unlinkSync } from 'node:fs';
import { writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ShellError, applyDeletedEnvKeys, atEnd, childEnv, startIn } from '../core/index.js';

/**
 * Executes a sequence of shell commands using a temporary script file.
 * Handles nested command groups (parallel, fork, or steps) within the steps.
 *
 * @param {Array} steps - Array of shell commands or nested command groups to execute sequentially.
 * @param {Object} env - Environment variables for the commands.
 * @param {string} wdir - Working directory for the commands.
 * @param {string} [captureName] - Name to capture command output.
 * @param {Object} captureRoot - Root object to store captured output.
 * @param {import('../core/Run.js').default} run - The run it belongs to.
 * @param {import('../core/Scope.js').default} [scope] - Active group cancellation scope.
 * @param {Set<string>|null} [deletedEnvKeys] - Keys deleted in the per-run env overlay.
 * @returns {Promise<void>} Resolves when all commands complete.
 */
export default async function executeStepsWithScript(steps, env, wdir, captureName, captureRoot, run, scope = null, deletedEnvKeys = null) {
  scope?.throwIfCancelled();
  const { nanoid } = await import('nanoid');
  const cwd = wdir ? path.resolve(wdir) : process.cwd();
  const tmpFileName = path.join(tmpdir(), `${nanoid()}`);
  const isWindows = process.platform === 'win32';

  const scriptExtension = isWindows ? '.bat' : '.sh';
  const scriptPath = `${tmpFileName}${scriptExtension}`;
  const interpreter = isWindows ? 'cmd.exe' : 'sh';

  let scriptContent = isWindows ? '@echo off\r\n' : '#!/bin/sh\n\n';

  for (const step of steps) {
    if (typeof step === 'string') {
      scriptContent += isWindows ? `${step} && ` : `${step}\n`;
    } else if (step.parallel) {
      const parallelCommands = step.parallel.map((cmd) => {
        if (typeof cmd === 'string') {
          return `${cmd} &`;
        } else {
          throw new Error('Nested groups are not supported inside parallel in script mode.');
        }
      });
      scriptContent += parallelCommands.join(' ') + (isWindows ? '' : '\nwait\n');
    } else if (step.fork) {
      const forkCommands = step.fork.map((cmd) => {
        if (typeof cmd === 'string') {
          return `${cmd} &`;
        } else {
          throw new Error('Nested groups are not supported inside fork in script mode.');
        }
      });
      scriptContent += forkCommands.join(' ') + (isWindows ? '' : '\n');
    } else if (step.steps) {
      throw new Error('Nested steps are not supported in script mode. Use useScript: false for nested steps.');
    } else {
      throw new Error('Invalid command structure in steps.');
    }
  }

  if (isWindows) {
    scriptContent = scriptContent.trimEnd().replace(/&&$/, '');
  }

  let forget = () => {};
  try {
    await writeFile(scriptPath, scriptContent, { mode: 0o755, encoding: 'utf8' });
    // Told to end while the script runs, the program does not come back here.
    forget = atEnd(() => { try { unlinkSync(scriptPath); } catch { /* it is gone */ } });

    scope?.throwIfCancelled();
    await run.mayGoOn();
    scope?.throwIfCancelled();

    await new Promise((resolve, reject) => {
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
      const stepMarks = scope ? scope.marks : null;
      const pcs = isWindows
        ? startIn(
            stepMarks,
            {
              shell: false,
              windowsVerbatimArguments: true,
              stdio: captureName ? 'pipe' : 'inherit',
              env: spawnEnv,
              cwd,
              detached: false,
            },
            (opts) => spawn(process.env.COMSPEC || 'cmd.exe', ['/d', '/s', '/c', `""${scriptPath}""`], opts)
          )
        : startIn(
            stepMarks,
            {
              shell: false,
              stdio: captureName ? 'pipe' : 'inherit',
              env: spawnEnv,
              cwd,
              detached: false,
            },
            (opts) => spawn(interpreter, [scriptPath], opts)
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
      if (captureName) {
        capture = { stdout: '', stderr: '' };

        pcs.stdout.on('data', (data) => {
          capture.stdout += data.toString();
        });

        pcs.stderr.on('data', (data) => {
          capture.stderr += data.toString();
        });
      }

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
        if (captureName) {
          capture.code = code;
          captureRoot[captureName] = capture;
        }

        if (code === 0) {
          settleResolve();
        } else {
          settleReject(new ShellError('Script process finished with error.', scriptPath, code));
        }
      });

      pcs.on('error', (error) => {
        if (scope?.isCancelled) {
          settleReject(scope.reason);
          return;
        }
        settleReject(new ShellError(error.message, scriptPath));
      });
    });
  } finally {
    forget();
    await unlink(scriptPath).catch(() => {});
  }
}
