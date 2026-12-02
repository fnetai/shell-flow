---
doc: shell-flow-failures
kind: answers

tags:
  - shell-flow
  - flownet
  - frun
  - troubleshooting
  - errors
  - exit-code
  - timeout
  - signals
  - known-issues

audience:
  - ai-agent
  - maintainer
  - flow-author

summary: |
  What `@fnet/shell-flow` 0.4.2 does when something goes wrong, measured case by case. A failing
  command stops only the list it is in; the code goes to `process.exitCode`, the first one wins,
  and it stays set for the rest of the process. `continue` goes on with exit code 0, `throw`
  re-throws to the parent list, which handles it with its own policy. `frun` prints nothing about
  a failure and exits with the code. A timeout records code 124 but does not stop the command, and
  a group's own `onError` does not apply to its timeout. A missing template variable becomes empty
  text; `{{name!}}` fails before the command runs. `exit` ends the whole process. A signal sent to
  the node process cleans up only while the first command is running: from the second command on,
  the child is left running. Ends with the guide examples that do not work and how to find the
  quiet cases.

queries:
  - what happens when a command fails in shell-flow
  - "frun exits with code 1 and prints nothing"
  - frun command failed but no error message
  - "how far does onError: stop reach"
  - "onError: stop does not stop the outer steps"
  - "onError: continue exit code"
  - "onError: throw inside frun prints no error"
  - why is exitCode 1 when the last command succeeded
  - "process.exitCode set by @fnet/shell-flow"
  - does a failing parallel command stop the other ones
  - "does each:: stop at the first failing item"
  - "Process finished with error."
  - "Command timed out after 2s"
  - "timeout with onError: continue does not continue"
  - does timeout kill the running command
  - frun waits for a timed-out command to finish
  - "retry does not retry exit code 3 or 124"
  - "Required template variable not found"
  - "Cannot use strict mode (!) with default value for template variable"
  - "Invalid exit code: NaN. Must be integer between 0 and 127."
  - "Exit command object must contain only the exit key"
  - "Echo command object must contain only the echo key"
  - "each:: path did not resolve to an array"
  - "Invalid command structure in steps."
  - "File copy failed: Copy requires: from, to"
  - "Time diff failed: Diff requires: from, to"
  - "time::add returns a long string instead of a number"
  - "exit: in shell-flow ends my Node process"
  - what happens on CTRL+C or SIGTERM during frun
  - child process still running after killing frun
  - how does shell-flow clean up child processes
  - are forked processes killed when shell-flow returns
  - captured output missing for a failed command
  - known issues of @fnet/shell-flow
  - which examples in the shell-flow how-to guide do not work
---

# What shell-flow does when a command fails, times out or is interrupted

Every case below was run against `@fnet/shell-flow` 0.4.2 on 2026-12-02, on macOS with Node
24.12.0, by calling the node directly and through `frun` of fnet CLI 1.26.1. Only harmless
commands were used: `echo`, `sleep`, `false`, `exit <n>`.

## The exit code

A command fails when its exit status is not 0. The node then does three things: it records
`{ message, command, code, onError }` in `error` and appends it to `errors`; it acts on the policy;
and under `stop` it writes the code to `process.exitCode` unless that is already set.

| Input | Printed | Result |
| --- | --- | --- |
| `["echo a", "false", "echo never"]` | `a` | `exitCode: 1`, `error.message: "Process finished with error."`, `command: "false"` |
| `["echo a", "exit 3", "echo never"]` | `a` | `exitCode: 3` |
| `["bad-command-xyz"]` | `/bin/sh: bad-command-xyz: command not found` | `exitCode: 127` |

Three things follow from using `process.exitCode`:

- **The process exits with that code.** The script above exited with status 3 although it caught
  nothing. Under `frun` the code becomes `frun`'s exit status.
- **The first code wins.** A later failure does not overwrite it.
- **It outlives the call.** The node reports `process.exitCode || 0` as `exitCode`. In a flow whose
  first shell step failed with code 1, a later `shell: "true"` returned `{ exitCode: 1 }`. Look at
  `error` and `errors` of the same result to know what failed in this call.

Failures that are not a command's exit status get code 1: a builtin that fails, a template error,
a `wdir` that does not exist (`ENOENT: no such file or directory, posix_spawn '/bin/sh'`). A timeout
gets 124.

## The policies, and how far they reach

| `onError` | What happens | `exitCode` |
| --- | --- | --- |
| `stop` (default) | the list the failure is in stops | the failing code |
| `continue` | the list goes on | `0`, unless set before |
| `throw` | the error is thrown to whoever called this list | not set |
| anything else, such as `log` | like `continue` | `0` |

**`stop` stops one list, not the run.** Each group runs its own list, and catches its own
failures:

```json
{"commands":[{"steps":["echo s1","exit 5","echo s2"]},"echo after-group"]}
```

printed `s1` and `after-group`, and returned `exitCode: 5`. Through `frun`, a group whose `steps:`
contain `- steps: [echo in, exit 4, echo never-in]` followed by `- echo after-nested` printed `in`
and `after-nested` and exited 4.

**`throw` only reaches the parent list.** A group with `onError: throw` inside a list with the
default policy: the group threw, the parent caught it as a `stop` failure, and `errors` held two
entries for the one failure (`onError: "throw"`, then `onError: "stop"`). At the top of a direct
call, `throw` rejects the call with a `ShellError` that has `message`, `command` and `code`. It has
no `onError` property, although the guide prints one.

**`parallel` does not stop its siblings.** `{ parallel: ["sleep 1; echo slow-done", "exit 2"] }`
followed by `echo after` printed `slow-done` and `after`, with `exitCode: 2`.

**`each::` runs every item.** With items 1, 2, 3 and a command that fails for 2, all three ran and
the command after the loop ran; `exitCode: 1`.

**`frun` says nothing.** The node keeps the error in its result, and `frun` does not print the
result. `frun fail`, with `steps: [echo before, exit 3, echo never]`, printed `before` and exited 3.
`onError: throw` on the group does not change that: the node wraps the group in a list of its own,
which catches the throw. The only output is what the commands themselves wrote.

## Retries

- Only codes listed in `retry.codes` are retried, default `[1]`. `retry::3::... exit 3` ran once, and
  so does a timeout (124) unless 124 is listed.
- `retry: 5` gives 3 attempts; use `retry: { attempts: 5 }` or `retry::5::<command>`.
- On a group, each command inside is retried on its own; the group does not start over.
- Default delays are 1 s, then 2 s, then 4 s, up to 30 s.

## Timeouts

```json
{"commands":[{"timeout":1,"steps":["sleep 3; echo late > to1.txt"]},"echo after"]}
```

returned `exitCode: 124` and `error.message: "Command timed out after 1s"`, `command: "timeout"`.
`echo after` did not run, because the top list has the default policy `stop`.

- **The timed-out command is not stopped when the time is up.** The node stops waiting for it and
  moves on. In a direct call the command is killed when the call returns, because the call disposes
  of its own process manager: `to1.txt` was never written. Under `frun` it runs to the end: with
  the same group, `late.txt` was written and `frun` exited 124 after 3 s, not 1.
- With `retry` on the same group, the limit covers all attempts together: with `timeout: 2` and
  attempts of one second each, two attempts ran before the 124.
- **A group's own `onError` does not cover its timeout.** The timeout is raised around the group,
  so the list that contains the group handles it. `{ timeout: 1, onError: continue, steps: [...] }`
  followed by `echo after` still ended with 124 and without `after`. Put the policy one level up:

```yaml
- onError: continue
  steps:
    - timeout: 2
      steps: [sleep 10]
- echo: Timeout exceeded was handled
```

This is how the repo's own `tests/control-10-timeout.fnet` does it, and it prints the second line.

## Templates

| Situation | What happens |
| --- | --- |
| `{{name}}` does not exist | empty text, no message |
| `{{name!}}` does not exist | `Required template variable not found: name`, code 1; that command does not run |
| `{{name! \|\| d}}` | `Cannot use strict mode (!) with default value for template variable: name` |
| `{{a ? 0 : 1}}` | the text `0 : 1`; there is no `else` |

The check happens when the item is filled in. In a list, the commands before it run. In a
`steps:` group the whole group is filled in at its start, so nothing in it runs:

```yaml
strict:
  steps:
    - echo before
    - echo "value={{args.nope!}}"
```

`frun strict` printed nothing at all and exited 1. The same commands as a list printed `before`
and then exited 1.

## Control objects that fail

| Input | Message |
| --- | --- |
| `{ exit: 200 }` | `Invalid exit code: 200. Must be integer between 0 and 127.` |
| `{ exit: "{{ok ? 0 : 1}}" }` | `Invalid exit code: NaN. Must be integer between 0 and 127.` |
| `{ when: "yes", exit: 3 }` | `Exit command object must contain only the "exit" key` |
| `{ when: "yes", echo: "hi" }` | `Echo command object must contain only the "echo" key` |
| `{ sleep: "abc" }` | `Sleep operation failed: Invalid sleep duration: NaN. Must be a non-negative number.` |
| `{ "each::s::$.nope": [...] }` | `each:: path "$.nope" did not resolve to an array. Got: undefined` |
| `useScript` with `{ echo: hi }` inside | `Invalid command structure in steps.` |
| `{ "prompt::confirm::ok": { message: "Delete?", abort: true } }`, answer `n` | `Aborted by user`, and `$.ok` is `false` |

A `{ when: "false", exit: 3 }` does not fail: `when` is checked first and the object is skipped.

**`exit` ends the process.** `{ exit: 42 }` stops everything the process manager tracks (it waits
up to 2 s, then kills) and calls `process.exit(42)`. The call never returns, so there is no result
to read: the test script printed `a` and exited 42. In a flow the remaining steps and the `return`
never run. Under `frun`, a forked `sleep 30` started earlier in the group was gone after `exit: 3`.

**`pause` without a terminal.** With standard input closed, `{ pause: true }` printed
`Press Enter to continue...` twice and the run ended there; the next command never ran.

## Signals and child processes

The process manager kills whole process trees. A direct call that forked
`sh -c 'sleep 30 & echo $! > gc.pid; wait'` and returned two seconds later left no `sleep` behind:
the grandchild was gone too.

A signal is handled by the manager's own handlers: it sends `SIGTERM` to every tracked tree, waits
up to `gracefulTimeout` (1500 ms by default), sends `SIGKILL` to what is left, and re-sends the
signal to itself.

| Signal sent to the node process alone | While the first command runs | While a later command runs |
| --- | --- | --- |
| `SIGTERM`, direct call | exit 143, child gone | exit 143, **child still running, parent PID 1** |
| `SIGTERM`, `frun` | exit 143, child gone | exit 143, **child still running, parent PID 1** |
| `SIGINT`, direct call | exit 130, child gone | not measured |

The cause is in `src/core/ProcessManager.js`: when the set of tracked processes becomes empty,
`track()` calls `dispose()`, and `dispose()` removes the signal handlers. After the first command of
a run has finished, nothing is listening for the signal any more, and the node process dies without
touching its children. `frun`'s shared manager is affected the same way. The test was:

```yaml
sig-second:
  steps:
    - "true"
    - echo $$ > child.pid; exec sleep 30
```

then `kill -TERM <frun pid>`. Three seconds later the `sleep` was still alive with parent PID 1 and
was stopped by its PID. Not measured: CTRL+C in a terminal, which the terminal sends to the whole
foreground process group, children included.

Two more effects of who owns the manager:

- **Forked processes.** In a direct call they are killed when the call returns. Under `frun` they
  keep running, and `frun` does not exit until they have finished.
- **Timed-out commands.** Same rule, as described above.

## The guide examples that do not work

`fnet/how-to.md` in this repo shows these; each was run as written, or with harmless commands in
place of `npm` and `curl`.

| Guide example | What 0.4.2 does |
| --- | --- |
| `file::copy` with `{ source, destination }` | `File copy failed: Copy requires: from, to`. The keys are `from` and `to`. |
| `time::diff` with `{ start, end }` | `Time diff failed: Diff requires: from, to`. The keys are `from` and `to`. |
| `time::add` with `timestamp: '{{$.timestamp}}'` | the template makes the timestamp text, and `+` joins text: `"17288640000003600000"`. A number literal works. |
| `{ exit: "{{testsPassed ? 0 : 1}}" }` | `Invalid exit code: NaN. Must be integer between 0 and 127.` |
| `{ exit: 42 }` then `console.log(result.exitCode)` | the call never returns; the process exits with 42 |
| `commands` and `fork` in one call ("Mixed Execution Modes") | `fork` is ignored |
| `retry::3` around `capture::logs`, then `{{logs.items[0].stdout}}` | empty; captures are read as `{{$.logs.items[0].stdout}}` |
| timeout with `onError: 'continue'` on the same group, then `echo: 'Continued after timeout'` | exit 124, the echo never runs |
| "Combined with retry, each attempt is time-limited" | the limit covers all attempts together, and 124 is not retried |
| `pipe::`: "each step's stdout feeds the next" | true for builtins only; a shell step does not get it on standard input |
| `catch (error) { error.onError }` | `undefined` |
| `exit` cleanup "with 5s timeout" | 2 s in the code (`terminateAll(2000)`) |

## Finding the quiet cases

These succeed with `exitCode: 0` and do something other than intended:

- `{{$.name}}` inside a `steps:` group is always empty, and `when: "{{$.name}}"` there always skips.
  Use a list group, or the top level of a direct call.
- `shell: [cmd1, cmd2]` in a flow runs nothing. Use `shell: { commands: [cmd1, cmd2] }`.
- A misspelled group key (`step:` for `steps:`) runs nothing.
- `- true` in YAML is a boolean and is skipped.
- A missing `{{name}}` becomes empty text in the command.
- `{{name ? text}}` gives `text` for `false` too.
- The output of a captured command that failed is dropped: `capture::c` with
  `echo partial; exit 2` left no `c` in the result.

To find them: print the result of a direct call and read `errors`; under `frun`, add
`echo` lines that show the values a step depends on; and for a flow, run the built program
directly (`cd .workspace && bun ./dist/cli/esm/index.js`) because `fnet cli` exits 0 whatever it
ran.
