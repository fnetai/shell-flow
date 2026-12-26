---
tags:
  - shell-flow
  - flownet
  - library
  - api
  - flow-step
  - process-manager
  - npm

summary: |
  Outside `commands:`, `@fnet/shell-flow` is one async function: give it `commands` (the same
  syntax as a command group) and get back `{ exitCode, $, error, ... }`. In a flow it is the
  built-in step `shell:`. A failing command does not throw; read `exitCode`.

queries:
  # Questions
  - "How do I run shell commands from a Flownet flow?"
  - "What does the shell step do in a flow?"
  - "How do I call @fnet/shell-flow from JavaScript?"
  - "What arguments does @fnet/shell-flow take?"
  - "What does @fnet/shell-flow return?"
  - "How do I get the captured output of a command in code?"
  - "Does @fnet/shell-flow throw when a command fails?"
  - "What is ProcessManager in @fnet/shell-flow?"
  - "How do I pass my own values to the templates of shell-flow?"
  - "Why did my process exit with a non-zero code after a shell step?"

  # Noun/keyword phrases
  - "@fnet/shell-flow API"
  - "shell step"
  - "shell: flow step"
  - "commands, parallel, context, env, wdir, onError, retry"
  - "exitCode, error, errors"
  - "ProcessManager"
  - "captureName"
  - "Node that runs shell commands"

  # Imperative/task forms
  - "Run shell commands from a flow"
  - "Run shell commands from JavaScript"
  - "Run a command and read its output in code"
  - "Pass my own values to the command templates"
  - "Check whether a shell step failed"
  - "Share one ProcessManager between several calls"

  # Symptoms
  - "My process exits with a non-zero code after a shell step"
  - "A failing command did not throw"
  - "The exit: step ended my whole process"
---

# Call `@fnet/shell-flow` from code or from a flow step

A command group is the input of a function. The same input works in a flow step and in code.

## As a flow step

```yaml
# fnet/flows.yaml
main:
  steps:
    - versions:
        shell:
          commands:
            - capture::ver::node --version
            - echo "from a flow step"
        assign:
          - out: e::result
    - done:
        return:
          exitCode: e::v.out.exitCode
```

- `shell:` with an object passes the arguments below. `shell: echo "hi"` is the short form for
  one command.
- The step's result is the returned object.
- `fnet build` adds `@fnet/shell-flow` to the generated `package.json`.

## From code

```js
import fnetShellFlow from '@fnet/shell-flow';

const result = await fnetShellFlow({
  commands: ['capture::ver::node --version', { echo: 'built {{name}}' }],
  context: { name: 'greet' },
});
```

In a node project the import is enough; the builder adds the dependency.

## Arguments

| Argument | Meaning |
| --- | --- |
| `commands` | a command, a list, or a group object; the syntax of a command group |
| `parallel` | a list to run at the same time; used only when `commands` is absent |
| `context` | your values for templates: `context: { name }` gives `{{name}}` |
| `env`, `wdir` | environment variables and working directory for all commands. `env::set` and `env::delete` stay inside the run and do not change the caller's `process.env` |
| `onError` | `stop` (default), `continue` or `throw` |
| `retry` | `true` or `{ attempts, delay, factor, maxDelay, codes }` for every command |
| `processManager` | a shared `ProcessManager`, see below |
| `interactive` | set to `false` to reject `prompt::` and `pause:` with `ShellError` (`code: "PROMPT_NOT_ASKED"`) regardless of `onError` without touching stdin or setting `process.exitCode` (default `true`) |

`frun` fills `context` with `args`, `argv` and `projectType`. In your own call the context is
whatever you pass.

## The result

```js
{
  exitCode: 3,                          // 0 when everything succeeded
  ver: { items: [{ stdout, stderr, code }] },   // each capture, by name
  $: { ver: {...}, cfg: {...} },        // the runtime context: captures and built-in results
  error: { message, command, code },    // the last failure, if any
  errors: [ ... ]                       // all failures
}
```

A block with `captureName: build` puts the output of its steps in `result.build`.

## Failures

- With `onError: stop` a failing command does not throw. The run stops, the function returns,
  and `exitCode` and `error` say what happened. Check them.
- It also sets the exit code of the current process if it is not set yet, so the process keeps the code of the first failed run. `result.exitCode` always belongs to its own run (a successful run after a failed one returns `0`).
- With `onError: throw` the function rejects with the error.
- An `exit:` step ends the whole process. Do not use it in a call whose result you need.

## ProcessManager

```js
import fnetShellFlow, { ProcessManager, childEnv } from '@fnet/shell-flow';

const processManager = new ProcessManager();
await fnetShellFlow({ commands: ['bun run build'], processManager });
await fnetShellFlow({ commands: ['bun run test'], processManager });
```

A `ProcessManager` tracks the processes that are started and ends them, with their children,
on Ctrl+C or a termination signal (`what-happens-to-the-programs-of-a-run-when-it-ends.md`).
All managers of a program end together. A process you start yourself can be given to it: start it
with the environment of `childEnv()` and call `processManager.track(child)`.

Each call creates its own unless you pass one. Pass one
shared instance when several calls belong to one program; `frun` does this.

It also watches for an error that nothing caught (an exception, a rejected promise) in the
program it lives in: it prints the error and its stack on standard error, ends the children
and exits with 1. Up to 0.4.2 it ended the children and stopped the program by SIGTERM (exit
143) without a word, so a program that created one hid such errors (fnetai/cli#128).

## Related

- The syntax of `commands`: `define-command-groups-and-run-them-with-frun.md`
- Captures and `$`: `use-the-output-of-one-step-in-a-later-step.md`
